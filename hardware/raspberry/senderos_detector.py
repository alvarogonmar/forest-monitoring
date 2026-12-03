#!/usr/bin/env python3
"""Detector de pasos para Más Bosque (etapa 1: Raspberry Pi + internet).

Cada cruce de la barrera genera UN evento con event_id único. El evento se guarda
primero en una cola local (SQLite) y un hilo aparte lo envía al backend con
reintentos. Si no hay internet, los eventos esperan y se envían después con el
mismo event_id, así el backend no los cuenta dos veces.

Uso:
  python3 senderos_detector.py                  # real, con la barrera en GPIO 17
  python3 senderos_detector.py --simulate 3     # sin barrera: un paso cada 3 s
  python3 senderos_detector.py --env otro.env   # otro archivo de configuración
"""
import argparse
import glob
import json
import logging
import os
import sqlite3
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

log = logging.getLogger("senderos")

# Códigos que NO se reintentan (el evento está mal o el punto no existe).
RECHAZO_DEFINITIVO = {400, 404, 422}
# Códigos de credenciales: se reintentan despacio (quizá corrigen la llave).
RECHAZO_CREDENCIALES = {401, 403}
BACKOFF_MAX_S = 60
BACKOFF_CREDENCIALES_S = 300


def cargar_env(ruta):
    """Lee un archivo KEY=VALOR. Las variables del sistema tienen prioridad."""
    cfg = {}
    if ruta and os.path.exists(ruta):
        with open(ruta, encoding="utf-8") as f:
            for linea in f:
                linea = linea.strip()
                if not linea or linea.startswith("#") or "=" not in linea:
                    continue
                k, v = linea.split("=", 1)
                cfg[k.strip()] = v.strip().strip('"').strip("'")
    for k in list(cfg):
        cfg[k] = os.environ.get(k, cfg[k])
    return cfg


def utc_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Cola:
    """Cola persistente de eventos en SQLite."""

    def __init__(self, ruta):
        self.ruta = ruta
        self.lock = threading.Lock()
        self.db = sqlite3.connect(ruta, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute(
            """CREATE TABLE IF NOT EXISTS eventos (
                 event_id TEXT PRIMARY KEY,
                 point_id TEXT NOT NULL,
                 device_id TEXT NOT NULL,
                 timestamp TEXT NOT NULL,
                 count INTEGER NOT NULL DEFAULT 1,
                 estado TEXT NOT NULL DEFAULT 'pendiente',
                 intentos INTEGER NOT NULL DEFAULT 0,
                 proximo_intento REAL NOT NULL DEFAULT 0,
                 ultimo_error TEXT,
                 tipo TEXT NOT NULL DEFAULT 'paso',
                 datos TEXT)"""
        )
        columnas = [c[1] for c in self.db.execute("PRAGMA table_info(eventos)")]
        if "tipo" not in columnas:  # cola creada con la versión anterior
            self.db.execute("ALTER TABLE eventos ADD COLUMN tipo TEXT NOT NULL DEFAULT 'paso'")
        if "datos" not in columnas:
            self.db.execute("ALTER TABLE eventos ADD COLUMN datos TEXT")
        self.db.commit()

    def agregar(self, point_id, device_id, timestamp=None, count=1, tipo="paso", datos=None):
        ev = {
            "event_id": str(uuid.uuid4()),
            "point_id": point_id,
            "device_id": device_id,
            "timestamp": timestamp or utc_iso(),
            "count": count,
        }
        with self.lock:
            self.db.execute(
                "INSERT INTO eventos (event_id, point_id, device_id, timestamp, count, tipo, datos) VALUES (?,?,?,?,?,?,?)",
                (ev["event_id"], ev["point_id"], ev["device_id"], ev["timestamp"], ev["count"], tipo,
                 json.dumps(datos) if datos else None),
            )
            self.db.commit()
        return ev

    def siguiente(self, ahora):
        with self.lock:
            fila = self.db.execute(
                "SELECT event_id, point_id, device_id, timestamp, count, intentos, tipo, datos FROM eventos "
                "WHERE estado='pendiente' AND proximo_intento<=? ORDER BY timestamp LIMIT 1",
                (ahora,),
            ).fetchone()
        if not fila:
            return None
        ev = {"event_id": fila[0], "point_id": fila[1], "device_id": fila[2],
              "timestamp": fila[3], "count": fila[4]}
        if fila[7]:
            ev.update(json.loads(fila[7]))  # p. ej. temperature_c y humidity_pct
        if fila[6] == "temperatura":
            ev.pop("count", None)  # una lectura no es un conteo
        return ev, fila[5], fila[6]

    def marcar(self, event_id, estado, error=None, proximo=0.0, sumar_intento=True):
        with self.lock:
            self.db.execute(
                "UPDATE eventos SET estado=?, ultimo_error=?, proximo_intento=?, "
                "intentos=intentos+? WHERE event_id=?",
                (estado, error, proximo, 1 if sumar_intento else 0, event_id),
            )
            self.db.commit()

    def conteo(self):
        with self.lock:
            filas = self.db.execute("SELECT estado, COUNT(*) FROM eventos GROUP BY estado").fetchall()
        return {e: n for e, n in filas}

    def cerrar(self):
        with self.lock:
            self.db.close()


class Enviador:
    """Envía los eventos pendientes al backend, uno por uno y en orden."""

    def __init__(self, cola, api_url, device_key, timeout=8, sesion=None, urls_extra=None,
                 supabase_url="", catalogo=None, boton=None, source_id="dht11"):
        import requests  # se importa aquí para que los tests puedan usar la cola sola

        self.cola = cola
        # Modo Supabase: los pasos se insertan en {supabase_url}/rest/v1/detections con el formato de la BD.
        # catalogo = {"P-01": ("pino", "entry"), ...} leído de sensor_points (solo entry/exit asignados a esta Pi).
        self.supabase_url = supabase_url.rstrip("/")
        self.boton = boton  # {"id", "lat", "lon", "capturada"} del botón fijo, o None si no está configurado
        self.source_id = source_id
        self.catalogo = catalogo or {}
        self.urls = {"paso": api_url}
        self.urls.update(urls_extra or {})  # p. ej. {"ayuda": "http://.../help-requests"}
        self.key = device_key
        self.timeout = timeout
        self.http = sesion or requests.Session()
        self._requests = requests

    def procesar_uno(self, ahora=None):
        """Intenta enviar un evento. Devuelve 'enviado', 'rechazado', 'reintento' o None (nada que enviar)."""
        ahora = time.time() if ahora is None else ahora
        sig = self.cola.siguiente(ahora)
        if not sig:
            return None
        ev, intentos, tipo = sig
        if self.supabase_url and tipo in ("paso", "temperatura", "ayuda"):
            return self._enviar_supabase(ev, intentos, ahora, tipo)
        url = self.urls.get(tipo)
        if not url:
            self.cola.marcar(ev["event_id"], "pendiente", f"sin URL para '{tipo}'", ahora + 300,
                             sumar_intento=False)
            log.error("no hay URL configurada para eventos '%s'; quedan en cola", tipo)
            return "reintento"
        headers = {"Content-Type": "application/json", "X-Device-Key": self.key}
        cuerpo = ev
        try:
            r = self.http.post(url, data=json.dumps(cuerpo), timeout=self.timeout, headers=headers)
        except self._requests.RequestException as e:
            espera = min(2 ** (intentos + 1), BACKOFF_MAX_S)
            self.cola.marcar(ev["event_id"], "pendiente", f"red: {type(e).__name__}", ahora + espera)
            log.warning("sin conexión (%s); reintento en %ss", type(e).__name__, espera)
            return "reintento"

        if r.status_code in (200, 201):
            self.cola.marcar(ev["event_id"], "enviado")
            log.info("enviado %s (HTTP %s)", ev["event_id"][:8], r.status_code)
            return "enviado"
        if r.status_code in RECHAZO_DEFINITIVO:
            self.cola.marcar(ev["event_id"], "rechazado", f"HTTP {r.status_code}: {r.text[:200]}")
            log.error("RECHAZADO %s (HTTP %s): %s", ev["event_id"][:8], r.status_code, r.text[:200])
            return "rechazado"
        if r.status_code in RECHAZO_CREDENCIALES:
            self.cola.marcar(ev["event_id"], "pendiente", f"HTTP {r.status_code}",
                             ahora + BACKOFF_CREDENCIALES_S)
            log.error("credenciales rechazadas (HTTP %s): revisar DEVICE_KEY; reintento en %ss",
                      r.status_code, BACKOFF_CREDENCIALES_S)
            return "reintento"
        # 5xx, 429, 408, etc.
        espera = min(2 ** (intentos + 1), BACKOFF_MAX_S)
        self.cola.marcar(ev["event_id"], "pendiente", f"HTTP {r.status_code}", ahora + espera)
        log.warning("backend respondió %s; reintento en %ss", r.status_code, espera)
        return "reintento"

    # ---------- destino Supabase (inserción directa en tablas de public) ----------
    def _hdr_sb(self, extra=None):
        h = {"Content-Type": "application/json", "apikey": self.key}  # llaves sb_* van solo en 'apikey'
        h.update(extra or {})
        return h

    @staticmethod
    def _instante(texto):
        return datetime.fromisoformat(str(texto).replace("Z", "+00:00")).astimezone(timezone.utc)

    def _enviar_supabase(self, ev, intentos, ahora, tipo="paso"):
        """Arma las filas según el tipo de evento y las inserta con _insertar."""
        eid = ev["event_id"]
        if tipo == "paso":
            ruta = self.catalogo.get(ev["point_id"])
            if not ruta:  # catálogo aún sin validar o falta aprovisionar: el evento espera en la cola
                self.cola.marcar(eid, "pendiente", "punto no validado contra la BD", ahora + 60, sumar_intento=False)
                log.warning("punto %s aún no validado contra la BD (¿Pi registrada y punto asignado?); evento en espera",
                            ev["point_id"])
                return "reintento"
            filas = [{"id": eid, "device_id": ev["device_id"], "sensor_point_id": ev["point_id"],
                      "route_id": ruta[0], "event_type": ruta[1], "occurred_at": ev["timestamp"]}]
            return self._insertar(eid, "detections", filas, intentos, ahora, f"{ruta[1]} en {ev['point_id']}")
        if tipo == "temperatura":
            hid = str(uuid.uuid5(uuid.UUID(eid), "humidity"))  # id estable para la 2.ª fila de la misma lectura
            base = {"device_id": ev["device_id"], "source_id": self.source_id, "occurred_at": ev["timestamp"]}
            filas = [dict(base, id=eid, reading_kind="temperature_celsius", value=ev["temperature_c"]),
                     dict(base, id=hid, reading_kind="relative_humidity_percent", value=ev["humidity_pct"])]
            return self._insertar(eid, "environment_readings", filas, intentos, ahora,
                                  f"{ev['temperature_c']} °C / {ev['humidity_pct']} %")
        if tipo == "ayuda":
            if not self.boton:  # sin ubicación configurada: nunca se envía una ubicación inventada
                self.cola.marcar(eid, "local", "falta configurar la ubicación del botón", sumar_intento=False)
                log.error("AYUDA %s no enviada: falta BUTTON_ID/BUTTON_LAT/BUTTON_LON/BUTTON_LOCATION_AT", eid[:8])
                return "rechazado"
            filas = [{"id": eid, "created_at": ev["timestamp"], "latitude": self.boton["lat"],
                      "longitude": self.boton["lon"], "location_captured_at": self.boton["capturada"],
                      "source": "fixed_button", "device_id": ev["device_id"], "button_id": self.boton["id"]}]
            return self._insertar(eid, "help_requests", filas, intentos, ahora, f"botón {self.boton['id']}")
        self.cola.marcar(eid, "pendiente", f"tipo '{tipo}' sin destino", ahora + 300, sumar_intento=False)
        return "reintento"

    def _insertar(self, eid, tabla, filas, intentos, ahora, etiqueta):
        url = f"{self.supabase_url}/rest/v1/{tabla}"
        espera = min(2 ** (intentos + 1), BACKOFF_MAX_S)
        try:
            r = self.http.post(url, data=json.dumps(filas), timeout=self.timeout,
                               headers=self._hdr_sb({"Prefer": "return=representation"}))
        except self._requests.RequestException as e:
            # puede que el insert sí se hizo: se reintenta el MISMO payload (mismos ids y horas)
            self.cola.marcar(eid, "pendiente", f"red: {type(e).__name__}", ahora + espera)
            log.warning("sin conexión (%s); resultado incierto, reintento en %ss", type(e).__name__, espera)
            return "reintento"
        if r.status_code in (200, 201):
            try:
                log.info("GUARDADO %s %s en %s (received_at=%s)", eid[:8], etiqueta, tabla, r.json()[0].get("received_at"))
            except Exception:
                log.info("GUARDADO %s en %s (HTTP %s)", eid[:8], tabla, r.status_code)
            self.cola.marcar(eid, "enviado")
            return "enviado"
        try:
            codigo = (r.json() or {}).get("code", "")
        except Exception:
            codigo = ""
        if r.status_code == 409 and codigo == "23505":  # ya existe ese id: comparar contenido
            return self._resolver_duplicado(eid, tabla, filas, ahora)
        if r.status_code in RECHAZO_CREDENCIALES:
            self.cola.marcar(eid, "pendiente", f"HTTP {r.status_code}", ahora + BACKOFF_CREDENCIALES_S)
            log.error("permiso denegado (HTTP %s): revisar la llave; reintento en %ss",
                      r.status_code, BACKOFF_CREDENCIALES_S)
            return "reintento"
        if r.status_code >= 500 or r.status_code in (408, 429):
            self.cola.marcar(eid, "pendiente", f"HTTP {r.status_code}", ahora + espera)
            log.warning("Supabase respondió %s; reintento en %ss", r.status_code, espera)
            return "reintento"
        # 23503 (falta device/punto en la BD), 23514, 400, 404...: requiere diagnóstico, no un ciclo rápido
        self.cola.marcar(eid, "pendiente", f"HTTP {r.status_code} {codigo}: {r.text[:160]}",
                         ahora + BACKOFF_CREDENCIALES_S)
        log.error("Supabase rechazó %s en %s (HTTP %s %s): %s", eid[:8], tabla, r.status_code, codigo, r.text[:200])
        return "reintento"

    def _iguales(self, a, b):
        for k, v in b.items():
            x = a.get(k)
            if k.endswith("_at"):
                if self._instante(x) != self._instante(v):
                    return False
            elif x != v:
                return False
        return True

    def _resolver_duplicado(self, eid, tabla, filas, ahora):
        ids = ",".join(f["id"] for f in filas)
        try:
            r = self.http.get(f"{self.supabase_url}/rest/v1/{tabla}?id=in.({ids})&select=*",
                              timeout=self.timeout, headers=self._hdr_sb())
            existentes = {x["id"]: x for x in r.json()} if r.status_code == 200 else None
        except (self._requests.RequestException, ValueError):
            existentes = None
        if existentes is None:
            self.cola.marcar(eid, "pendiente", "duplicado sin poder leerlo", ahora + 30)
            return "reintento"
        if len(existentes) == len(filas) and all(self._iguales(existentes[f["id"]], f) for f in filas):
            self.cola.marcar(eid, "enviado")
            log.info("%s ya estaba guardado idéntico en %s", eid[:8], tabla)
            return "enviado"
        self.cola.marcar(eid, "rechazado", "CONFLICTO: ese id existe con contenido distinto o incompleto")
        log.error("CONFLICTO con %s en %s: el id existe con contenido distinto; no se modifica nada", eid[:8], tabla)
        return "rechazado"

    def correr(self, parar):
        while not parar.is_set():
            res = self.procesar_uno()
            if res == "enviado" or res == "rechazado":
                continue  # hay que seguir vaciando la cola sin esperar
            parar.wait(1.0)


def cargar_catalogo(sesion, supabase_url, llave, device_id, puntos, timeout=8):
    """Lee la BD (solo SELECT) y valida: Pi registrada y activa, puntos asignados, rol entry/exit.
    Devuelve (catalogo, problemas, avisos). catalogo = {punto: (route_id, rol)} de los puntos listos."""
    base = supabase_url.rstrip("/") + "/rest/v1/"
    h = {"apikey": llave}
    problemas, avisos, catalogo = [], [], {}

    def get(q):
        r = sesion.get(base + q, headers=h, timeout=timeout)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code} leyendo {q.split('?')[0]}")
        return r.json()

    dev = get(f"devices?id=eq.{device_id}&select=id,name,active")
    if not dev:
        problemas.append(f"DEVICE_ID no existe en la tabla devices: el dueño de la BD debe registrar la Pi")
        return catalogo, problemas, avisos
    if not dev[0]["active"]:
        problemas.append(f"el dispositivo '{dev[0]['name']}' está active=false")
    asignados = {x["sensor_point_id"] for x in get(f"device_sensor_points?device_id=eq.{device_id}&select=sensor_point_id")}
    puntos_bd = {x["id"]: x for x in get("sensor_points?select=id,route_id,occupancy_role")}
    for p in puntos:
        if p not in puntos_bd:
            problemas.append(f"el punto {p} no existe en sensor_points")
        elif p not in asignados:
            problemas.append(f"el punto {p} no está asignado a esta Pi en device_sensor_points")
        elif puntos_bd[p]["occupancy_role"] not in ("entry", "exit"):
            avisos.append(f"el punto {p} está '{puntos_bd[p]['occupancy_role']}': no genera detecciones")
        else:
            catalogo[p] = (puntos_bd[p]["route_id"], puntos_bd[p]["occupancy_role"])
    return catalogo, problemas, avisos


def parsear_sensores(texto, punto_defecto, pin_defecto):
    """'P-01:17,P-02:22' -> [('P-01', 17), ('P-02', 22)]. Vacío = un sensor con los valores por defecto."""
    if not texto.strip():
        return [(punto_defecto, pin_defecto)]
    sensores, pines = [], set()
    for trozo in texto.split(","):
        punto, sep, pin = trozo.strip().partition(":")
        if not sep or not punto.strip() or not pin.strip().isdigit():
            raise ValueError(f"SENSORES mal escrito en '{trozo}': usa PUNTO:GPIO, por ejemplo P-01:17")
        if int(pin) in pines:
            raise ValueError(f"el GPIO {pin} está repetido en SENSORES")
        pines.add(int(pin))
        sensores.append((punto.strip(), int(pin)))
    return sensores


def leer_dht_kernel(raiz="/sys/bus/iio/devices"):
    """Lee el DHT11 a través del driver del kernel (overlay dht11).
    Devuelve (temperatura_c, humedad_pct), None si la lectura falló,
    o lanza FileNotFoundError si el overlay no está activado."""
    for d in sorted(glob.glob(os.path.join(raiz, "iio:device*"))):
        try:
            with open(os.path.join(d, "name"), encoding="utf-8") as f:
                nombre = f.read().strip()
        except OSError:
            continue  # no es un dispositivo con nombre: no es el DHT11
        if not nombre.startswith("dht11"):  # el kernel lo nombra "dht11@4" (con el pin)
            continue
        try:
            with open(os.path.join(d, "in_temp_input"), encoding="utf-8") as f:
                t = int(f.read().strip()) / 1000.0
            with open(os.path.join(d, "in_humidityrelative_input"), encoding="utf-8") as f:
                h = int(f.read().strip()) / 1000.0
            return t, h
        except OSError as e:  # el DHT11 falla a veces (EIO/timeout); se reintenta en el siguiente ciclo
            log.debug("lectura del DHT11 fallida: %s", e)
            return None
    raise FileNotFoundError("overlay dht11 no activado")


def leer_dht(modelo, pin):
    """Lee un DHT11/DHT22. Usa el driver del kernel si está activo; si no, la librería de Adafruit.
    Devuelve (temperatura_c, humedad_pct) o None si falló la lectura."""
    try:
        return leer_dht_kernel()
    except FileNotFoundError:
        pass
    import adafruit_dht  # solo en la Pi: pip install adafruit-circuitpython-dht
    import board

    if not hasattr(leer_dht, "disp"):
        clase = adafruit_dht.DHT22 if modelo.upper() == "DHT22" else adafruit_dht.DHT11
        leer_dht.disp = clase(getattr(board, f"D{pin}"), use_pulseio=False)
    try:
        return leer_dht.disp.temperature, leer_dht.disp.humidity
    except RuntimeError:  # los DHT fallan seguido; se reintenta en el siguiente ciclo
        return None


def ciclo_temperatura(cola, point, device, lector, intervalo, parar, local=False):
    """Cada 'intervalo' segundos guarda una lectura en la cola (se envía igual que los pasos).
    Con local=True solo se registra en la Pi (estado 'local'): no hay dónde enviarla todavía."""
    while not parar.is_set():
        lectura = None
        try:
            lectura = lector()
        except Exception as e:  # sensor desconectado, librería ausente, etc.
            log.warning("no se pudo leer la temperatura: %s", e)
        if not lectura:
            log.warning("lectura de temperatura fallida; se reintenta en el siguiente ciclo")
        if lectura and lectura[0] is not None and lectura[1] is not None:
            t, h = lectura
            ev = cola.agregar(point, device, tipo="temperatura",
                              datos={"temperature_c": round(float(t), 1), "humidity_pct": round(float(h), 1)})
            if local:
                cola.marcar(ev["event_id"], "local", sumar_intento=False)
            log.info("TEMPERATURA %.1f °C, humedad %.1f %%%s", t, h, " (solo local, no se envía)" if local else "")
        parar.wait(intervalo)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--env", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
    ap.add_argument("--simulate", nargs="?", const=3.0, type=float, metavar="SEG",
                    help="genera un paso cada SEG segundos (sin barrera)")
    ap.add_argument("--check", action="store_true",
                    help="valida configuración y BD (solo lectura) y sale; no envía nada")
    ap.add_argument("--enviar-prueba", metavar="PUNTO",
                    help="envía UN evento de prueba (ficticio) de ese punto y sale; anota su id")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = cargar_env(args.env)
    api_url = cfg.get("API_URL", "http://127.0.0.1:8000/api/v1/detections")
    key = cfg.get("SUPABASE_SECRET_KEY") or cfg.get("DEVICE_KEY", "")
    point = cfg.get("POINT_ID", "P-01")
    device = cfg.get("DEVICE_ID", "pi-demo-01")
    pin = int(cfg.get("GPIO_PIN", 17))
    sensores = parsear_sensores(cfg.get("SENSORES", ""), point, pin)
    rebote = float(cfg.get("BOUNCE_S", 0.05))
    base = os.path.dirname(os.path.abspath(__file__))
    db_ruta = cfg.get("DB_PATH", os.path.join(base, "cola.db"))

    help_url = cfg.get("HELP_API_URL", "")
    temp_url = cfg.get("TEMP_API_URL", "")
    dht_modelo = cfg.get("DHT_MODEL", "DHT11")
    dht_pin = int(cfg.get("DHT_PIN", 4))
    sb_url = cfg.get("SUPABASE_URL", "")
    # con base de datos se guarda cada 5 min por defecto (2 filas por lectura); sin ella, cada 60 s como antes
    temp_intervalo = float(cfg.get("TEMP_INTERVAL_S", 300 if sb_url else 60))
    temp_local = bool(sb_url) and not temp_url and cfg.get("TEMP_SEND", "1") == "0"  # TEMP_SEND=0: solo registrar
    boton = None  # ubicación fija del botón, topografiada: nunca se inventa
    try:
        if cfg.get("BUTTON_ID") and cfg.get("BUTTON_LAT") and cfg.get("BUTTON_LON") and cfg.get("BUTTON_LOCATION_AT"):
            lat, lon = float(cfg["BUTTON_LAT"]), float(cfg["BUTTON_LON"])
            capturada = datetime.fromisoformat(cfg["BUTTON_LOCATION_AT"].replace("Z", "+00:00"))
            if capturada.tzinfo is None:
                raise ValueError("BUTTON_LOCATION_AT debe llevar zona horaria, p. ej. 2026-12-01T10:00:00Z")
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError("BUTTON_LAT/BUTTON_LON fuera de rango")
            boton = {"id": cfg["BUTTON_ID"].strip(), "lat": lat, "lon": lon,
                     "capturada": capturada.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")}
    except ValueError as e:
        sys.exit(f"configuración del botón inválida: {e}")
    boton_pin = int(cfg.get("BUTTON_PIN", 27))
    cola = Cola(db_ruta)
    enviador = Enviador(cola, api_url, key, timeout=float(cfg.get("HTTP_TIMEOUT", 8)),
                        supabase_url=sb_url, catalogo={}, boton=boton,
                        source_id=f"{dht_modelo.lower()}-gpio{dht_pin}",
                        urls_extra={k: v for k, v in (("ayuda", help_url), ("temperatura", temp_url)) if v})
    parar = threading.Event()
    ignorados = set()  # puntos que la BD no acepta como entry/exit: no se encolan
    if sb_url:
        faltan = [k for k, v in (("SUPABASE_SECRET_KEY", key), ("DEVICE_ID", cfg.get("DEVICE_ID", ""))) if not v]
        if faltan:
            sys.exit(f"falta en .env: {', '.join(faltan)}")
        puntos_cfg = [p for p, _ in sensores]

        def validar():
            cat, prob, avisos = cargar_catalogo(enviador.http, sb_url, key, device, puntos_cfg, enviador.timeout)
            enviador.catalogo.clear()
            enviador.catalogo.update(cat)
            ignorados.clear()
            ignorados.update(x.split()[2] for x in avisos if x.startswith("el punto"))
            for a in avisos:
                log.warning(a)
            for pr in prob:
                log.error("BD NO LISTA: %s", pr)
            return cat, prob, avisos

        if args.check:
            try:
                cat, prob, avisos = validar()
            except Exception as e:
                sys.exit(f"no pude leer la BD: {type(e).__name__}: {e}")
            print("puntos listos para enviar:", cat or "ninguno")
            print("avisos:", avisos or "ninguno")
            print("problemas:", prob or "ninguno")
            for tabla in ("environment_readings", "help_requests"):
                try:
                    rr = enviador.http.get(f"{sb_url.rstrip('/')}/rest/v1/{tabla}?select=id&limit=1",
                                           headers={"apikey": key}, timeout=enviador.timeout)
                    print(f"tabla {tabla}:", "accesible" if rr.status_code == 200 else f"HTTP {rr.status_code}")
                except Exception as e:
                    print(f"tabla {tabla}: error {type(e).__name__}")
            print("botón de ayuda:", f"configurado como {boton['id']} ({boton['lat']}, {boton['lon']})" if boton
                  else "SIN ubicación configurada: las pulsaciones quedan solo en la Pi")
            print(f"temperatura/humedad: {'se envían' if not temp_local else 'solo local'} cada {temp_intervalo:.0f} s")
            sys.exit(1 if prob or not cat else 0)

        def vigilar_catalogo():
            while not parar.is_set():
                try:
                    cat, prob, _ = validar()
                    if cat and not prob:
                        log.info("BD lista: %s", cat)
                        return
                except Exception as e:
                    log.warning("no pude validar la BD (%s); reintento en 30 s", type(e).__name__)
                parar.wait(30)

        threading.Thread(target=vigilar_catalogo, daemon=True).start()
    hilo = threading.Thread(target=enviador.correr, args=(parar,), daemon=True)
    hilo.start()
    log.info("sensores=%s dispositivo=%s destino=%s pendientes=%s", sensores, device, api_url, cola.conteo())

    def paso(punto):
        if punto in ignorados:
            log.info("paso en %s ignorado: el punto no es entry/exit en la BD", punto)
            return
        ev = cola.agregar(punto, device)
        log.info("PASO en %s -> evento %s", punto, ev["event_id"][:8])

    def ayuda():
        ev = cola.agregar(point, device, tipo="ayuda")
        if not help_url and sb_url and not boton:  # sin ubicación fija configurada no se envía nada
            cola.marcar(ev["event_id"], "local", sumar_intento=False)
            log.warning("AYUDA presionada -> evento %s (solo local, NO se envía: configura BUTTON_ID, BUTTON_LAT, "
                        "BUTTON_LON y BUTTON_LOCATION_AT en .env)", ev["event_id"][:8])
            return
        log.info("AYUDA solicitada -> evento %s", ev["event_id"][:8])

    try:
        if args.enviar_prueba:
            if not sb_url:
                sys.exit("--enviar-prueba solo aplica con SUPABASE_URL")
            for _ in range(20):  # esperar a que el catálogo se valide
                if args.enviar_prueba in enviador.catalogo:
                    break
                time.sleep(1)
            else:
                sys.exit(f"{args.enviar_prueba} no está listo en la BD (corre --check para ver por qué)")
            ev = cola.agregar(args.enviar_prueba, device)
            print("evento de PRUEBA creado, id =", ev["event_id"])
            for _ in range(30):
                time.sleep(1)
                est = cola.db.execute("SELECT estado, ultimo_error FROM eventos WHERE event_id=?",
                                      (ev["event_id"],)).fetchone()
                if est[0] != "pendiente":
                    print("resultado:", est[0], est[1] or "")
                    break
            else:
                print("sin confirmar (sigue pendiente en la cola):", est[1])
            return
        if args.simulate is not None:
            log.info("modo simulado: un paso cada %.1f s, por turnos entre sensores (Ctrl+C para salir)",
                     args.simulate)
            turno = 0
            while True:
                time.sleep(args.simulate)
                paso(sensores[turno % len(sensores)][0])
                turno += 1
        else:
            from gpiozero import DigitalInputDevice  # solo en la Pi

            dispositivos = []
            for punto, gpio in sensores:
                d = DigitalInputDevice(gpio, pull_up=True, bounce_time=rebote)
                d.when_activated = (lambda punto=punto: paso(punto))  # bloqueo sostenido = un solo evento
                dispositivos.append(d)  # se guardan para que no los recoja el recolector de basura
                log.info("sensor %s listo en GPIO %s", punto, gpio)
            if help_url or sb_url:
                boton = DigitalInputDevice(boton_pin, pull_up=True, bounce_time=0.2)
                boton.when_activated = ayuda
                log.info("botón de ayuda listo en GPIO %s", boton_pin)
            else:
                log.info("botón de ayuda desactivado (falta HELP_API_URL en .env)")
            if temp_url or sb_url:
                threading.Thread(
                    target=ciclo_temperatura, daemon=True,
                    args=(cola, point, device, lambda: leer_dht(dht_modelo, dht_pin), temp_intervalo, parar,
                          temp_local),
                ).start()
                log.info("temperatura (%s) en GPIO %s cada %.0f s", dht_modelo, dht_pin, temp_intervalo)
            else:
                log.info("temperatura desactivada (falta TEMP_API_URL en .env)")
            parar.wait()
    except KeyboardInterrupt:
        pass
    finally:
        parar.set()
        hilo.join(timeout=3)
        log.info("resumen de cola: %s", cola.conteo())
        cola.cerrar()


if __name__ == "__main__":
    main()
