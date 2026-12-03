import os
import tempfile
import threading
import time
import unittest

from mock_server import Estado, crear_servidor
from senderos_detector import Cola, Enviador


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, "cola.db")
        self.est = Estado(key="k", puntos=["P-01"])
        self.srv = crear_servidor(self.est)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.port}/api/v1/detections"
        self.cola = Cola(self.db)

    def tearDown(self):
        try:
            self.srv.shutdown()
        except Exception:
            pass
        self.srv.server_close()
        self.cola.cerrar()
        self.tmp.cleanup()

    def env(self, key="k", url=None):
        return Enviador(self.cola, url or self.url, key, timeout=2)

    def vaciar(self, env, veces=20, paso=1000):
        """Avanza un reloj falso para saltar las esperas de reintento."""
        t = time.time()
        for _ in range(veces):
            t += paso
            if env.procesar_uno(ahora=t) is None:
                break


class Pruebas(Base):
    def test_paso_normal_201(self):
        self.cola.agregar("P-01", "pi-demo-01")
        self.assertEqual(self.env().procesar_uno(), "enviado")
        self.assertEqual(len(self.est.eventos), 1)
        self.assertEqual(self.cola.conteo(), {"enviado": 1})

    def test_un_evento_por_paso_y_campos_del_contrato(self):
        for _ in range(5):
            self.cola.agregar("P-01", "pi-demo-01")
        self.vaciar(self.env())
        self.assertEqual(len(self.est.eventos), 5)
        ev = next(iter(self.est.eventos.values()))
        self.assertEqual(set(ev), {"event_id", "point_id", "device_id", "timestamp", "count"})
        self.assertTrue(ev["timestamp"].endswith("Z"))
        self.assertEqual(ev["count"], 1)

    def test_red_caida_y_luego_vuelve(self):
        # apuntar a un puerto cerrado = sin conexión
        env = self.env(url="http://127.0.0.1:1/api/v1/detections")
        for _ in range(3):
            self.cola.agregar("P-01", "pi-demo-01")
        self.assertEqual(env.procesar_uno(), "reintento")
        self.assertEqual(self.cola.conteo(), {"pendiente": 3})
        self.assertEqual(len(self.est.eventos), 0)
        # vuelve la red: mismo contenido, ahora al servidor bueno
        self.vaciar(self.env())
        self.assertEqual(len(self.est.eventos), 3)
        self.assertEqual(self.cola.conteo(), {"enviado": 3})

    def test_backend_500_reintenta_y_no_duplica(self):
        self.est.modo = "500"
        self.cola.agregar("P-01", "pi-demo-01")
        env = self.env()
        self.assertEqual(env.procesar_uno(), "reintento")
        self.est.modo = "ok"
        self.vaciar(env)
        self.assertEqual(len(self.est.eventos), 1)
        self.assertEqual(self.cola.conteo(), {"enviado": 1})

    def test_respuesta_perdida_no_cuenta_doble(self):
        # el servidor guarda el evento pero la respuesta falla: el reintento recibe 200
        self.est.modo = "perder-respuesta"
        self.cola.agregar("P-01", "pi-demo-01")
        env = self.env()
        self.assertEqual(env.procesar_uno(), "reintento")
        self.assertEqual(len(self.est.eventos), 1)
        self.est.modo = "ok"
        self.vaciar(env)
        self.assertEqual(len(self.est.eventos), 1)  # sigue siendo 1
        self.assertEqual(self.cola.conteo(), {"enviado": 1})

    def test_event_id_repetido_devuelve_200(self):
        ev = self.cola.agregar("P-01", "pi-demo-01")
        self.env().procesar_uno()
        # reenvío manual del mismo evento
        import requests
        r = requests.post(self.url, json=ev, headers={"X-Device-Key": "k"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(self.est.eventos), 1)

    def test_llave_incorrecta_401_sigue_pendiente(self):
        self.cola.agregar("P-01", "pi-demo-01")
        env = self.env(key="mala")
        self.assertEqual(env.procesar_uno(), "reintento")
        self.assertEqual(self.cola.conteo(), {"pendiente": 1})
        # al corregir la llave, se envía
        self.vaciar(self.env(key="k"))
        self.assertEqual(self.cola.conteo(), {"enviado": 1})

    def test_punto_desconocido_404_se_rechaza(self):
        self.cola.agregar("P-99", "pi-demo-01")
        self.assertEqual(self.env().procesar_uno(), "rechazado")
        self.assertEqual(self.cola.conteo(), {"rechazado": 1})
        self.assertIsNone(self.env().procesar_uno(ahora=time.time() + 9999))

    def test_cuerpo_invalido_400_se_rechaza(self):
        import requests
        r = requests.post(self.url, data="no es json", headers={"X-Device-Key": "k"})
        self.assertEqual(r.status_code, 400)
        r = requests.post(self.url, json={"event_id": "x"}, headers={"X-Device-Key": "k"})
        self.assertEqual(r.status_code, 400)

    def test_cola_sobrevive_a_reinicio(self):
        self.cola.agregar("P-01", "pi-demo-01")
        self.cola.agregar("P-01", "pi-demo-01")
        self.cola.cerrar()
        self.cola = Cola(self.db)  # "reinicio" de la Pi
        self.assertEqual(self.cola.conteo(), {"pendiente": 2})
        self.vaciar(self.env())
        self.assertEqual(len(self.est.eventos), 2)

    def test_orden_por_timestamp(self):
        self.cola.agregar("P-01", "d", timestamp="2026-01-01T00:00:02.000Z")
        self.cola.agregar("P-01", "d", timestamp="2026-01-01T00:00:01.000Z")
        sig, _, _ = self.cola.siguiente(time.time())
        self.assertEqual(sig["timestamp"], "2026-01-01T00:00:01.000Z")

    def test_ayuda_va_a_su_url(self):
        self.cola.agregar("P-01", "d", tipo="ayuda")
        env = Enviador(self.cola, self.url, "k", timeout=2,
                       urls_extra={"ayuda": self.url})
        self.assertEqual(env.procesar_uno(), "enviado")
        self.assertEqual(len(self.est.eventos), 1)

    def test_ayuda_sin_url_queda_en_cola(self):
        self.cola.agregar("P-01", "d", tipo="ayuda")
        self.assertEqual(self.env().procesar_uno(), "reintento")
        self.assertEqual(self.cola.conteo(), {"pendiente": 1})
        self.assertEqual(len(self.est.eventos), 0)

    def test_migracion_cola_vieja(self):
        import sqlite3
        ruta = os.path.join(self.tmp.name, "vieja.db")
        db = sqlite3.connect(ruta)
        db.execute("CREATE TABLE eventos (event_id TEXT PRIMARY KEY, point_id TEXT NOT NULL, "
                   "device_id TEXT NOT NULL, timestamp TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, "
                   "estado TEXT NOT NULL DEFAULT 'pendiente', intentos INTEGER NOT NULL DEFAULT 0, "
                   "proximo_intento REAL NOT NULL DEFAULT 0, ultimo_error TEXT)")
        db.execute("INSERT INTO eventos (event_id,point_id,device_id,timestamp) VALUES "
                   "('6f9619ff-8b86-d011-b42d-00c04fc964ff','P-01','d','2026-01-01T00:00:00Z')")
        db.commit(); db.close()
        c = Cola(ruta)
        sig, _, tipo = c.siguiente(time.time())
        self.assertEqual(tipo, "paso")
        c.cerrar()

    def test_temperatura_lleva_campos_y_sin_count(self):
        self.cola.agregar("P-01", "d", tipo="temperatura",
                          datos={"temperature_c": 23.4, "humidity_pct": 55.0})
        sig, _, tipo = self.cola.siguiente(time.time())
        self.assertEqual(tipo, "temperatura")
        self.assertNotIn("count", sig)
        self.assertEqual(sig["temperature_c"], 23.4)
        url = self.url.replace("/detections", "/readings")
        env = Enviador(self.cola, self.url, "k", timeout=2, urls_extra={"temperatura": url})
        self.assertEqual(env.procesar_uno(), "enviado")
        self.assertEqual(len(self.est.eventos), 1)

    def test_ciclo_temperatura_guarda_lecturas_y_tolera_fallas(self):
        from senderos_detector import ciclo_temperatura
        lecturas = iter([None, (22.0, 50.0), RuntimeError("falla")])

        def lector():
            v = next(lecturas)
            if isinstance(v, Exception):
                raise v
            return v

        parar = threading.Event()
        hilo = threading.Thread(target=ciclo_temperatura, args=(self.cola, "P-01", "d", lector, 0.05, parar))
        hilo.start()
        time.sleep(0.5)
        parar.set(); hilo.join(timeout=2)
        self.assertEqual(self.cola.conteo().get("pendiente"), 1)  # solo la lectura válida

    def test_parsear_sensores(self):
        from senderos_detector import parsear_sensores
        self.assertEqual(parsear_sensores("", "P-01", 17), [("P-01", 17)])
        self.assertEqual(parsear_sensores("P-01:17, P-02:22,P-03:23", "x", 1),
                         [("P-01", 17), ("P-02", 22), ("P-03", 23)])
        for malo in ("P-01", "P-01:abc", ":17", "P-01:17,P-02:17"):
            with self.assertRaises(ValueError):
                parsear_sensores(malo, "x", 1)

    def test_tres_puntos_se_envian_con_su_punto(self):
        self.est.puntos = {"P-01", "P-02", "P-03"}
        for p in ("P-01", "P-02", "P-03", "P-02"):
            self.cola.agregar(p, "d")
        self.vaciar(self.env())
        self.assertEqual(len(self.est.eventos), 4)
        puntos = sorted(e["point_id"] for e in self.est.eventos.values())
        self.assertEqual(puntos, ["P-01", "P-02", "P-02", "P-03"])

    def test_lectura_dht_por_kernel(self):
        from senderos_detector import leer_dht_kernel
        raiz = os.path.join(self.tmp.name, "iio")
        os.makedirs(os.path.join(raiz, "iio:device0"))
        with self.assertRaises(FileNotFoundError):  # carpeta sin sensor
            leer_dht_kernel(raiz)
        d = os.path.join(raiz, "iio:device0")
        for nombre, valor in (("name", "dht11@4"), ("in_temp_input", "24000"),
                              ("in_humidityrelative_input", "56000")):
            with open(os.path.join(d, nombre), "w") as f:
                f.write(valor + "\n")
        self.assertEqual(leer_dht_kernel(raiz), (24.0, 56.0))
        os.remove(os.path.join(d, "in_temp_input"))  # lectura que falla
        self.assertIsNone(leer_dht_kernel(raiz))


if __name__ == "__main__":
    unittest.main(verbosity=2)
