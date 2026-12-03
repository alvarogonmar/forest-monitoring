#!/usr/bin/env python3
"""Servidor de pruebas que imita el contrato de POST /api/v1/detections.

  201 evento nuevo | 200 event_id repetido (idempotente) | 400 JSON inválido
  401 llave incorrecta | 404 punto desconocido

Uso:  python3 mock_server.py [--port 8000] [--key llave-de-prueba] [--points P-01,P-02]
Modo de falla (para probar reintentos):  --modo ok | 500 | perder-respuesta
"""
import argparse
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CAMPOS = ("event_id", "point_id", "device_id", "timestamp")


class Estado:
    def __init__(self, key="llave-de-prueba", puntos=("P-01",), modo="ok"):
        self.key = key
        self.puntos = set(puntos)
        self.modo = modo  # ok | 500 | perder-respuesta
        self.eventos = {}
        self.solicitudes = 0
        self.lock = threading.Lock()


def crear_servidor(estado, host="127.0.0.1", port=0):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _resp(self, code, cuerpo):
            data = json.dumps(cuerpo).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            if not self.path.startswith("/api/v1/"):
                return self._resp(404, {"error": "ruta"})
            es_paso = self.path == "/api/v1/detections"
            largo = int(self.headers.get("Content-Length", 0))
            crudo = self.rfile.read(largo)
            with estado.lock:
                estado.solicitudes += 1
                if estado.modo == "500":
                    return self._resp(500, {"error": "falla simulada"})
                if self.headers.get("X-Device-Key") != estado.key:
                    return self._resp(401, {"error": "llave inválida"})
                try:
                    ev = json.loads(crudo)
                    assert all(c in ev for c in CAMPOS)
                    uuid.UUID(ev["event_id"])
                    if es_paso:
                        assert isinstance(ev["count"], int) and ev["count"] >= 1
                    if self.path == "/api/v1/readings":
                        assert isinstance(ev["temperature_c"], (int, float))
                        assert isinstance(ev["humidity_pct"], (int, float))
                except Exception:
                    return self._resp(400, {"error": "cuerpo inválido"})
                if ev["point_id"] not in estado.puntos:
                    return self._resp(404, {"error": "punto desconocido"})
                nuevo = ev["event_id"] not in estado.eventos
                if nuevo:
                    estado.eventos[ev["event_id"]] = ev
                if estado.modo == "perder-respuesta":
                    # guardó el evento pero la respuesta no llega al cliente
                    return self._resp(500, {"error": "respuesta perdida (simulado)"})
                return self._resp(201 if nuevo else 200, {"event_id": ev["event_id"]})

    return ThreadingHTTPServer((host, port), H)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--key", default="llave-de-prueba")
    ap.add_argument("--points", default="P-01")
    ap.add_argument("--modo", default="ok", choices=["ok", "500", "perder-respuesta"])
    a = ap.parse_args()
    est = Estado(a.key, a.points.split(","), a.modo)
    srv = crear_servidor(est, a.host, a.port)
    print(f"Servidor de pruebas en http://{a.host}:{a.port}/api/v1/detections  llave={a.key}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print(f"\nEventos únicos recibidos: {len(est.eventos)}")
