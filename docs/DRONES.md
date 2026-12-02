# Módulo aéreo: drones térmicos, búsqueda y rescate

NEXUS suma drones con cámara térmica a la red de cámaras de patentes. El dron patrulla predios,
cerros, quebradas y riberas; cuando ve una persona, un vehículo o un foco de fuego, NEXUS lo
muestra en el mapa, avisa al equipo y abre un flujo de rescate.

## Qué hace

| Función | Cómo |
|---|---|
| Encontrar personas de noche | La cámara térmica ve el calor del cuerpo (≈34 °C) contra el campo frío. `edge/dron_puente.py` detecta el punto caliente y calcula sus coordenadas con la posición, altura y rumbo del dron. |
| Avisar | Telegram con link de Google Maps; la detección aparece en la pestaña **Drones** y en el mapa (naranjo = persona, rojo = fuego). |
| Rescatar | Botones **Iniciar rescate** (quién va en camino, se reenvía la ubicación), **Registrar ayuda entregada** (botiquín, radio, manta, agua, salvavidas) y **Persona rescatada**. Todo queda con usuario y hora. |
| Cruzar con patentes | "Persona en el predio a las 3:10; una camioneta buscada pasó a 1 km a las 2:55". El cruce (3 km, ±30 min) exige motivo y queda auditado. |
| Incendios | Puntos sobre 90 °C se informan como posible fuego, para avisar a CONAF o Bomberos. |

**No identifica personas.** La imagen térmica muestra una silueta tibia, no una cara. No hay
reconocimiento facial (Ley 21.719 trata la biometría como dato sensible).

## Qué no hace

Ningún dron civil legal en Chile levanta o transporta personas. "Rescatar" aquí significa:
encontrar a la persona, llevarle ayuda colgando del dron (hasta ~1,5 kg por gancho con un
soltador de carga) y guiar al equipo de rescate hasta las coordenadas exactas.

## Equipo recomendado

- **DJI Matrice 4T** (térmica 640×512, zoom, ~49 min de vuelo, luz NIR) + soltador de carga de
  dos ganchos. Distribuidor oficial DJI Enterprise en Chile: Heliboss.
- Alternativa económica: Autel EVO Lite 640T Enterprise.
- Computador de estación (notebook) con `dron_puente.py`, que recibe el video del control
  remoto por RTSP/RTMP y la telemetría en un JSON.

## Instalación

1. En NEXUS, pestaña **Drones** → **Registrar dron**. Copie la clave (`nxd_…`), se muestra una vez.
2. En la estación:
   ```
   pip install numpy opencv-python
   python edge/dron_puente.py --url https://su-servidor --api-key nxd_... \
       --fuente rtsp://IP-DEL-CONTROL:8554/termica --telemetria telemetria.json --escala -10,50
   ```
   Para probar sin dron: `--simular`.
3. Ajuste `--hfov` al campo de visión de la cámara térmica y `--umbral` a la temperatura mínima.

## Reglas DGAC (resumen, verificar con la norma vigente)

- El piloto necesita credencial de operador de la DGAC y el dron debe estar registrado.
- Vuelos **nocturnos**, sobre **zonas urbanas o personas**, o **fuera de la vista** del piloto
  requieren autorización especial. Para patrullas nocturnas, tramitarla antes del piloto.
- Mantener distancia de aeródromos y respetar la altura máxima autorizada.
- Para emergencias, coordinar con Bomberos, Carabineros y la autoridad que dirige el rescate.

## Datos y privacidad

- Las imágenes térmicas se guardan cifradas (AES-256-GCM) y se borran según la retención de alertas.
- Ver una imagen, cruzar con patentes o cambiar el estado de un rescate queda en la auditoría encadenada.
- Un operador solo ve los drones y detecciones de su comuna.
