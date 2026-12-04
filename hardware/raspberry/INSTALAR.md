# Raspberry Pi: instalación y ejecución

Programa que lee los sensores infrarrojos (entrada/salida), el DHT11 y el botón SOS,
y los guarda en Supabase. Cada evento se guarda primero en una cola local (SQLite)
y se reenvía con el mismo `event_id` si falla la red, así no se duplica.

Estado: probado con la base real (detecciones y temperatura/humedad). El botón SOS
está probado solo con pruebas automáticas; falta una pulsación real.

## 1. Requisitos en la base de datos
- Migraciones `009` y `010` aplicadas (`backend/migrations/`).
- La Pi existe en `devices`, con sus puntos en `device_sensor_points`. El rol
  (`entry`/`exit`) y la ruta salen de `sensor_points`.
- La llave privada la maneja el dueño de la base. No se sube a Git.

## 2. Copiar los archivos a la Pi
Desde la carpeta `hardware/raspberry/` de tu computadora:

    scp senderos_detector.py test_senderos.py test_supabase.py mock_server.py requirements.txt .env.example senderos.service USUARIO@IP_DE_LA_PI:~/senderos/

## 3. En la Pi
    cd ~/senderos
    python3 -m venv --system-site-packages venv
    ./venv/bin/pip install -r requirements.txt
    cp .env.example .env && chmod 600 .env && nano .env

Pruebas automáticas (no necesitan sensores ni internet):

    ./venv/bin/python test_supabase.py
    ./venv/bin/python -m unittest test_senderos

Comprobar la configuración sin enviar nada:

    ./venv/bin/python senderos_detector.py --check

Un evento ficticio de prueba (anota el id que imprime, para borrarlo después):

    ./venv/bin/python senderos_detector.py --enviar-prueba P-01

Simular pasos sin barrera (uno cada 3 s):

    ./venv/bin/python senderos_detector.py --simulate 3

## 4. Dejarlo como servicio
    sudo cp senderos.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now senderos
    journalctl -u senderos -f       # registro en vivo

Para detenerlo: `sudo systemctl stop senderos`. Tras cambiar `.env`: `sudo systemctl restart senderos`.

## 5. Conexiones (todo a 3.3 V; apaga la Pi antes de cablear)
| Componente | Cable | Pin de la Pi |
|---|---|---|
| IR entrada (P-01) | VCC / GND / OUT | pin 1 (3.3 V) / pin 9 (GND) / pin 11 (GPIO 17) |
| IR salida (P-02) | VCC / GND / OUT | 3.3 V / GND / pin 15 (GPIO 22) |
| Botón SOS | un lado / otro lado | pin 13 (GPIO 27) / pin 14 (GND) |
| DHT11 | VCC / GND / DATA | pin 17 (3.3 V) / pin 20 (GND) / pin 7 (GPIO 4) |

- Si el DHT es de 4 patas sueltas, pon una resistencia de 10 kΩ entre VCC y DATA.
- Reparte 3.3 V y tierra con una protoboard.
- Un tercer IR no está en uso: su función todavía no está definida.

## 6. DHT11 con el driver del kernel (más fiable)
    echo "dtoverlay=dht11,gpiopin=4" | sudo tee -a /boot/firmware/config.txt
    sudo reboot
Comprobar: `for d in /sys/bus/iio/devices/iio:device*; do cat $d/name; cat $d/in_temp_input $d/in_humidityrelative_input; done`
Debe salir `dht11` y dos números. Algún "Input/output error" suelto es normal. Sin el driver, el
programa usa la librería de Adafruit (descomenta `adafruit-circuitpython-dht` en `requirements.txt`).

## 7. Botón SOS
Define `BUTTON_ID`, `BUTTON_LAT`, `BUTTON_LON` y `BUTTON_LOCATION_AT` en `.env` con la ubicación
medida en el sitio. Sin ellos las pulsaciones se guardan solo en la Pi y no se envían.
**Cada pulsación crea una solicitud de ayuda real**: avisa antes de probarla.

## 8. Ver la cola local
    sqlite3 ~/senderos/cola.db "select estado,count(*) from eventos group by estado"
Estados: `pendiente`, `enviado`, `rechazado`, `local`.
