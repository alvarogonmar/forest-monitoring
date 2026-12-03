"""Pruebas del destino Supabase contra un PostgREST simulado (no toca la BD real)."""
import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import requests
import senderos_detector as sd

DEV = "11111111-1111-1111-1111-111111111111"

class R:
    def __init__(s, c, body=None): s.status_code = c; s._b = body; s.text = json.dumps(body)
    def json(s): return s._b

class FakeSB:
    """Imita PostgREST: tablas con PK id, FK a device y fallos programables. 'filas' = detections."""
    def __init__(s):
        s.tablas = {"detections": {}, "environment_readings": {}, "help_requests": {}}
        s.filas = s.tablas["detections"]; s.fallos = []; s.posts = 0
        s.devices = [{"id": DEV, "name": "pi", "active": True}]
    def post(s, url, data=None, timeout=0, headers=None):
        s.posts += 1
        tabla = url.split("/rest/v1/")[1].split("?")[0]; filas = json.loads(data); T_ = s.tablas[tabla]
        if s.fallos:
            f = s.fallos.pop(0)
            if f == "red": raise requests.ConnectionError("caído")
            if f == "perder":  # se guarda pero la respuesta se pierde
                for b in filas: T_.setdefault(b["id"], dict(b, received_at="2026-11-22T18:00:01.123456+00:00"))
                raise requests.Timeout("sin respuesta")
            return R(f, {"code": "XX"})
        if any(b["id"] in T_ for b in filas): return R(409, {"code": "23505"})
        if any(b["device_id"] != DEV for b in filas): return R(409, {"code": "23503"})
        for b in filas: T_[b["id"]] = dict(b, received_at="2026-11-22T18:00:01.123456+00:00")
        return R(201, [T_[b["id"]] for b in filas])
    def get(s, url, headers=None, timeout=0):
        if "?id=in.(" in url:
            tabla = url.split("/rest/v1/")[1].split("?")[0]
            ids = url.split("in.(")[1].split(")")[0].split(",")
            return R(200, [s.tablas[tabla][i] for i in ids if i in s.tablas[tabla]])
        if "devices?" in url: return R(200, s.devices)
        if "device_sensor_points" in url: return R(200, [{"sensor_point_id": "P-01"}, {"sensor_point_id": "P-02"}])
        if "sensor_points" in url:
            return R(200, [{"id": "P-01", "route_id": "pino", "occupancy_role": "entry"},
                           {"id": "P-02", "route_id": "pino", "occupancy_role": "exit"},
                           {"id": "P-03", "route_id": "encino", "occupancy_role": "unassigned"}])

class T(unittest.TestCase):
    def mk(self):
        c = sd.Cola(os.path.join(tempfile.mkdtemp(), "c.db")); sb = FakeSB()
        e = sd.Enviador(c, "x", "sb_k", sesion=sb, supabase_url="https://x.supabase.co/",
                        catalogo={"P-01": ("pino", "entry"), "P-02": ("pino", "exit")})
        return c, e, sb
    def test_entry_y_exit(self):
        c, e, sb = self.mk(); a = c.agregar("P-01", DEV); b = c.agregar("P-02", DEV)
        self.assertEqual((e.procesar_uno(), e.procesar_uno()), ("enviado", "enviado"))
        self.assertEqual(sb.filas[a["event_id"]]["event_type"], "entry")
        self.assertEqual(sb.filas[b["event_id"]]["event_type"], "exit")
        self.assertEqual(sb.filas[a["event_id"]]["route_id"], "pino")
        self.assertEqual(sb.filas[a["event_id"]]["occurred_at"], a["timestamp"])
        self.assertNotIn("count", sb.filas[a["event_id"]])
    def test_respuesta_perdida_no_duplica(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV); sb.fallos = ["perder"]
        self.assertEqual(e.procesar_uno(), "reintento")
        self.assertEqual(e.procesar_uno(ahora=1e12), "enviado")  # mismo payload -> 23505 -> idéntico
        self.assertEqual(len(sb.filas), 1); self.assertEqual(sb.filas[ev["event_id"]]["received_at"][:19], "2026-11-22T18:00:01")
    def test_mismo_id_contenido_distinto_es_conflicto(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV)
        sb.filas[ev["event_id"]] = {"id": ev["event_id"], "device_id": DEV, "sensor_point_id": "P-01",
                                    "route_id": "pino", "event_type": "exit", "occurred_at": ev["timestamp"]}
        self.assertEqual(e.procesar_uno(), "rechazado")
        self.assertEqual(sb.filas[ev["event_id"]]["event_type"], "exit")  # no se tocó
    def test_hora_con_otro_formato_es_la_misma(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV, timestamp="2026-11-22T18:00:00.500Z")
        sb.filas[ev["event_id"]] = {"id": ev["event_id"], "device_id": DEV, "sensor_point_id": "P-01",
                                    "route_id": "pino", "event_type": "entry", "occurred_at": "2026-11-22T18:00:00.500000+00:00"}
        self.assertEqual(e.procesar_uno(), "enviado")
    def test_red_caida_conserva_id(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV); sb.fallos = ["red"]
        self.assertEqual(e.procesar_uno(), "reintento")
        self.assertEqual(e.procesar_uno(ahora=1e12), "enviado"); self.assertIn(ev["event_id"], sb.filas)
    def test_fk_no_se_cicla_rapido_ni_se_pierde(self):
        c, e, sb = self.mk(); c.agregar("P-01", "22222222-2222-2222-2222-222222222222")
        self.assertEqual(e.procesar_uno(), "reintento"); self.assertIsNone(e.procesar_uno())  # espera 300 s
        self.assertEqual(c.conteo().get("pendiente"), 1)
    def test_punto_no_validado_espera(self):
        c, e, sb = self.mk(); e.catalogo.clear(); c.agregar("P-01", DEV)
        self.assertEqual(e.procesar_uno(), "reintento"); self.assertEqual(sb.posts, 0)
    def test_catalogo_ok(self):
        sb = FakeSB(); cat, prob, av = sd.cargar_catalogo(sb, "https://x", "k", DEV, ["P-01", "P-02"])
        self.assertEqual(cat, {"P-01": ("pino", "entry"), "P-02": ("pino", "exit")}); self.assertEqual((prob, av), ([], []))
    def test_ir3_sin_aprovisionar_se_reporta(self):
        sb = FakeSB(); cat, prob, av = sd.cargar_catalogo(sb, "https://x", "k", DEV, ["P-01", "P-03"])
        self.assertEqual(list(cat), ["P-01"]); self.assertIn("P-03", prob[0])
    def test_catalogo_sin_dispositivo(self):
        sb = FakeSB(); sb.devices = []; cat, prob, _ = sd.cargar_catalogo(sb, "https://x", "k", DEV, ["P-01"])
        self.assertEqual(cat, {}); self.assertIn("devices", prob[0])

class TNuevas(unittest.TestCase):
    BOTON = {"id": "SOS-01", "lat": 20.67, "lon": -103.56, "capturada": "2026-12-01T10:00:00Z"}
    def mk(self, boton=BOTON):
        c = sd.Cola(os.path.join(tempfile.mkdtemp(), "c.db")); sb = FakeSB()
        e = sd.Enviador(c, "x", "k", sesion=sb, supabase_url="https://x", catalogo={}, boton=boton, source_id="dht11-gpio4")
        return c, e, sb
    def test_temperatura_dos_filas(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV, tipo="temperatura", datos={"temperature_c": 20.6, "humidity_pct": 65.0})
        self.assertEqual(e.procesar_uno(), "enviado")
        filas = sb.tablas["environment_readings"]; self.assertEqual(len(filas), 2)
        k = {f["reading_kind"]: f for f in filas.values()}
        self.assertEqual(k["temperature_celsius"]["value"], 20.6); self.assertEqual(k["relative_humidity_percent"]["value"], 65.0)
        self.assertEqual(k["temperature_celsius"]["id"], ev["event_id"]); self.assertEqual(k["temperature_celsius"]["source_id"], "dht11-gpio4")
        self.assertEqual({f["occurred_at"] for f in filas.values()}, {ev["timestamp"]})
    def test_temperatura_respuesta_perdida_no_duplica(self):
        c, e, sb = self.mk(); c.agregar("P-01", DEV, tipo="temperatura", datos={"temperature_c": 0.0, "humidity_pct": 0.0})
        sb.fallos = ["perder"]; self.assertEqual(e.procesar_uno(), "reintento")
        self.assertEqual(e.procesar_uno(ahora=1e12), "enviado"); self.assertEqual(len(sb.tablas["environment_readings"]), 2)  # 0 es lectura legítima
    def test_sos_campos(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV, tipo="ayuda")
        self.assertEqual(e.procesar_uno(), "enviado"); f = sb.tablas["help_requests"][ev["event_id"]]
        self.assertEqual((f["source"], f["button_id"], f["device_id"]), ("fixed_button", "SOS-01", DEV))
        self.assertEqual((f["latitude"], f["longitude"], f["location_captured_at"]), (20.67, -103.56, "2026-12-01T10:00:00Z"))
        self.assertEqual(f["created_at"], ev["timestamp"]); self.assertNotIn("accuracy", f)
    def test_sos_reenvio_identico(self):
        c, e, sb = self.mk(); c.agregar("P-01", DEV, tipo="ayuda"); sb.fallos = ["perder"]
        self.assertEqual(e.procesar_uno(), "reintento"); self.assertEqual(e.procesar_uno(ahora=1e12), "enviado")
        self.assertEqual(len(sb.tablas["help_requests"]), 1)
    def test_sos_sin_ubicacion_no_se_envia(self):
        c, e, sb = self.mk(boton=None); c.agregar("P-01", DEV, tipo="ayuda")
        self.assertEqual(e.procesar_uno(), "rechazado"); self.assertEqual(sb.posts, 0); self.assertEqual(c.conteo(), {"local": 1})
    def test_conflicto_en_temperatura(self):
        c, e, sb = self.mk(); ev = c.agregar("P-01", DEV, tipo="temperatura", datos={"temperature_c": 20.0, "humidity_pct": 50.0})
        sb.tablas["environment_readings"][ev["event_id"]] = {"id": ev["event_id"], "device_id": DEV, "source_id": "otro",
            "reading_kind": "temperature_celsius", "value": 99.0, "occurred_at": ev["timestamp"]}
        self.assertEqual(e.procesar_uno(), "rechazado"); self.assertEqual(sb.tablas["environment_readings"][ev["event_id"]]["value"], 99.0)

class TLocal(unittest.TestCase):
    def test_temperatura_local_no_se_envia(self):
        c = sd.Cola(os.path.join(tempfile.mkdtemp(), "c.db"))
        class UnaVuelta:
            n = 0
            def is_set(s): s.n += 1; return s.n > 1
            def wait(s, t): pass
        parar = UnaVuelta()
        sd.ciclo_temperatura(c, "P-01", DEV, lambda: (21.0, 60.0), 0, parar, local=True)
        self.assertEqual(c.conteo(), {"local": 1})
        e = sd.Enviador(c, "x", "k", sesion=FakeSB(), supabase_url="https://x")
        self.assertIsNone(e.procesar_uno())

if __name__ == "__main__":
    unittest.main()
