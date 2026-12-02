#!/usr/bin/env python3
"""
NEXUS-LPR — Puente del dron térmico.

Corre en el computador de la estación del dron (notebook del piloto o mini PC en el vehículo).
Toma el video térmico (RTSP/RTMP desde el control remoto, o un archivo), detecta puntos de
calor con forma de persona, vehículo o fuego, calcula sus coordenadas en el suelo con la
posición, altura y rumbo del dron, y los envía al servidor NEXUS:

  - telemetría del dron cada 2 s   → POST /api/drones/telemetria
  - cada detección nueva           → POST /api/drones/deteccion (+ imagen térmica)

No identifica personas: la cámara térmica solo ve una silueta tibia.

Uso:
  python dron_puente.py --url https://demo.nexuslpr.com --api-key nxd_... --fuente rtsp://192.168.1.20:8554/termica \
      --telemetria /ruta/telemetria.json
  python dron_puente.py --url http://localhost:3000 --api-key nxd_... --simular

--telemetria apunta a un JSON que la app del control remoto (DJI MSDK, MAVLink, etc.) actualiza
con {"lat":..,"lng":..,"altitud":..,"rumbo":..,"bateria":..}. Sin él se usan --lat/--lng/--alt.
Requiere: numpy (y opencv-python para leer video). Ley y DGAC: ver docs/DRONES.md.
"""
import argparse
import json
import math
import random
import sys
import time
import urllib.request
from dataclasses import dataclass

import numpy as np

R_TIERRA = 6378137.0

# Rangos de tamaño en el suelo (m²) y temperatura (°C) para clasificar un punto de calor
TAM_PERSONA = (0.08, 1.6)
TAM_VEHICULO = (3.0, 14.0)
TEMP_FUEGO = 90.0


@dataclass
class Blob:
    cx: float      # centroide en píxeles
    cy: float
    area_px: int
    temp_max: float


def detectar_calor(temps, umbral=30.0, area_min=4):
    """Puntos de calor en una matriz de temperaturas (°C) o intensidades. Componentes conexas (4-vecinos)."""
    caliente = temps >= umbral
    vistos = np.zeros_like(caliente, dtype=bool)
    alto, ancho = caliente.shape
    blobs = []
    for y0, x0 in zip(*np.nonzero(caliente)):
        if vistos[y0, x0]:
            continue
        pila, pts = [(y0, x0)], []
        vistos[y0, x0] = True
        while pila:
            y, x = pila.pop()
            pts.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < alto and 0 <= xx < ancho and caliente[yy, xx] and not vistos[yy, xx]:
                    vistos[yy, xx] = True
                    pila.append((yy, xx))
        if len(pts) >= area_min:
            ys, xs = zip(*pts)
            blobs.append(Blob(float(np.mean(xs)), float(np.mean(ys)), len(pts), float(max(temps[y, x] for y, x in pts))))
    return blobs


def metros_por_pixel(alt, hfov_deg, ancho_px):
    """Huella de un píxel en el suelo con la cámara mirando hacia abajo (nadir)."""
    return 2 * alt * math.tan(math.radians(hfov_deg) / 2) / ancho_px


def proyectar(px, py, ancho, alto, lat, lng, alt, rumbo, hfov=50.0):
    """Coordenadas en el suelo de un píxel. Cámara a nadir; la parte de arriba de la imagen apunta al rumbo."""
    m = metros_por_pixel(alt, hfov, ancho)
    dx, dy = (px - ancho / 2) * m, (alto / 2 - py) * m          # derecha / adelante, en metros
    r = math.radians(rumbo or 0)
    este, norte = dx * math.cos(r) + dy * math.sin(r), -dx * math.sin(r) + dy * math.cos(r)
    dlat = norte / R_TIERRA
    dlng = este / (R_TIERRA * math.cos(math.radians(lat)))
    return lat + math.degrees(dlat), lng + math.degrees(dlng)


def clasificar(blob, m_px):
    area = blob.area_px * m_px * m_px
    if blob.temp_max >= TEMP_FUEGO:
        return 'fuego'
    if TAM_PERSONA[0] <= area <= TAM_PERSONA[1]:
        return 'persona'
    if TAM_VEHICULO[0] <= area <= TAM_VEHICULO[1]:
        return 'vehiculo'
    return 'calor'


def distancia_m(a, b):
    dlat = math.radians(b[0] - a[0])
    dlng = math.radians(b[1] - a[1]) * math.cos(math.radians(a[0]))
    return R_TIERRA * math.hypot(dlat, dlng)


class Antirrepeticion:
    """No informar la misma persona en cada cuadro: 20 m y 120 s por tipo."""

    def __init__(self, metros=20.0, segundos=120.0):
        self.metros, self.segundos, self.vistos = metros, segundos, []

    def nueva(self, tipo, lat, lng, ahora=None):
        ahora = time.time() if ahora is None else ahora
        self.vistos = [v for v in self.vistos if ahora - v[3] < self.segundos]
        for t, la, ln, _ in self.vistos:
            if t == tipo and distancia_m((la, ln), (lat, lng)) < self.metros:
                return False
        self.vistos.append((tipo, lat, lng, ahora))
        return True


# ------------------------------------------------------------------ servidor
class Nexus:
    def __init__(self, url, api_key):
        if url.startswith('http://') and not any(h in url for h in ('localhost', '127.0.0.1', '[::1]')):
            sys.exit('Use https:// para un servidor público (la clave viajaría sin cifrar)')
        self.url, self.key = url.rstrip('/'), api_key

    def _post(self, ruta, cuerpo, tipo='application/json', metodo='POST'):
        datos = cuerpo if isinstance(cuerpo, bytes) else json.dumps(cuerpo).encode()
        req = urllib.request.Request(self.url + ruta, data=datos, method=metodo,
                                     headers={'Content-Type': tipo, 'X-API-Key': self.key})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read() or b'{}')
        except Exception as e:  # sin red: se reintenta en el próximo ciclo
            print(f'[NEXUS] {ruta}: {e}', file=sys.stderr)
            return None

    def telemetria(self, t):
        return self._post('/api/drones/telemetria', t)

    def deteccion(self, d, jpeg=None):
        r = self._post('/api/drones/deteccion', d)
        if r and r.get('pedir_foto') and jpeg:
            self._post(f"/api/drones/deteccion/{r['id']}/foto", jpeg, 'image/jpeg', 'PUT')
        return r


def leer_telemetria(args):
    if args.telemetria:
        try:
            with open(args.telemetria) as f:
                return json.load(f)
        except (OSError, ValueError):
            pass
    return {'lat': args.lat, 'lng': args.lng, 'altitud': args.alt, 'rumbo': args.rumbo, 'bateria': None}


def a_temperaturas(gris, t_min, t_max):
    """Video térmico en escala de grises (blanco = caliente) → °C aproximados según la escala de la cámara."""
    return t_min + (gris.astype(float) / 255.0) * (t_max - t_min)


def procesar_cuadro(temps, tel, args, anti, jpeg=None, nexus=None):
    alto, ancho = temps.shape
    m_px = metros_por_pixel(tel['altitud'], args.hfov, ancho)
    enviadas = []
    for b in detectar_calor(temps, args.umbral):
        tipo = clasificar(b, m_px)
        if tipo == 'calor' and not args.todo_calor:
            continue
        lat, lng = proyectar(b.cx, b.cy, ancho, alto, tel['lat'], tel['lng'], tel['altitud'], tel.get('rumbo'), args.hfov)
        if not anti.nueva(tipo, lat, lng):
            continue
        d = {'tipo': tipo, 'lat': round(lat, 6), 'lng': round(lng, 6), 'temp_c': round(b.temp_max, 1), 'confianza': 0.85}
        enviadas.append(d)
        if nexus:
            r = nexus.deteccion(d, jpeg)
            print(f"[DRON] {tipo} en {d['lat']}, {d['lng']} ({d['temp_c']} °C) → #{r and r.get('id')}")
    return enviadas


def simular(args, nexus):
    """Vuelo en círculo con personas que aparecen al azar: para probar sin dron."""
    print('Simulación: el dron orbita y cada tanto ve a alguien (Ctrl+C para terminar)')
    anti, ang, ultimo = Antirrepeticion(), 0.0, 0.0
    while True:
        ang += 0.05
        tel = {'lat': args.lat + 0.01 * math.sin(ang), 'lng': args.lng + 0.013 * math.cos(ang), 'altitud': args.alt,
               'rumbo': (math.degrees(-ang) + 360) % 360, 'bateria': max(20, 95 - int(ang * 2)), 'enVuelo': True}
        if time.time() - ultimo >= 2:
            nexus.telemetria(tel)
            ultimo = time.time()
        temps = np.random.normal(8, 1.5, (128, 160))                 # campo de noche
        if random.random() < 0.04:
            y, x = random.randint(20, 100), random.randint(20, 140)
            temps[y:y + 2, x:x + 2] = 34                                # una persona a 100 m de altura
        procesar_cuadro(temps, tel, args, anti, nexus=nexus)
        time.sleep(1)


def main():
    ap = argparse.ArgumentParser(description='Puente del dron térmico hacia NEXUS-LPR')
    ap.add_argument('--url', required=True)
    ap.add_argument('--api-key', required=True)
    ap.add_argument('--fuente', help='rtsp://, rtmp:// o archivo de video térmico')
    ap.add_argument('--telemetria', help='JSON con lat, lng, altitud, rumbo, bateria (lo escribe la app del control)')
    ap.add_argument('--lat', type=float, default=-35.8440)
    ap.add_argument('--lng', type=float, default=-71.6260)
    ap.add_argument('--alt', type=float, default=100.0, help='altura sobre el suelo, en metros')
    ap.add_argument('--rumbo', type=float, default=0.0)
    ap.add_argument('--hfov', type=float, default=50.0, help='campo de visión horizontal de la cámara térmica')
    ap.add_argument('--escala', default='-10,50', help='°C del negro y del blanco en el video (ej. -10,50)')
    ap.add_argument('--umbral', type=float, default=30.0, help='°C mínimos para considerar un punto de calor')
    ap.add_argument('--todo-calor', action='store_true', help='informar también puntos de calor sin clasificar')
    ap.add_argument('--simular', action='store_true')
    args = ap.parse_args()
    nexus = Nexus(args.url, args.api_key)
    if args.simular:
        return simular(args, nexus)
    if not args.fuente:
        sys.exit('Indique --fuente o --simular')

    import cv2  # solo para leer video
    t_min, t_max = (float(v) for v in args.escala.split(','))
    cap, anti, ultimo = cv2.VideoCapture(args.fuente), Antirrepeticion(), 0.0
    while True:
        ok, cuadro = cap.read()
        if not ok:
            time.sleep(1)
            cap = cv2.VideoCapture(args.fuente)
            continue
        tel = leer_telemetria(args)
        if time.time() - ultimo >= 2:
            nexus.telemetria({**tel, 'enVuelo': True})
            ultimo = time.time()
        gris = cv2.cvtColor(cuadro, cv2.COLOR_BGR2GRAY)
        pequeno = cv2.resize(gris, (160, int(160 * gris.shape[0] / gris.shape[1])))
        jpeg = cv2.imencode('.jpg', cuadro, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()
        procesar_cuadro(a_temperaturas(pequeno, t_min, t_max), tel, args, anti, jpeg, nexus)


if __name__ == '__main__':
    main()
