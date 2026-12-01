# NEXUS-LPR — Red Nacional

NEXUS-LPR crece por etapas **sin cambiar de software**: el mismo programa que
corre con una cámara en un pasaje se convierte en nodo de una red comunal,
regional o nacional. Cada etapa se activa cuando la anterior ya funciona.

| Etapa | Qué es | Qué se activa |
| --- | --- | --- |
| 1. Pasaje / condominio | 1–4 cámaras, un mini PC | Nada extra. Es la instalación normal. |
| 2. Comuna | Decenas de cámaras de un municipio en un servidor | Coordenadas en cada cámara → mapa, rastreo y detección de clonación. Usuarios por comuna. |
| 3. Red de comunas | Varios municipios, cada uno con su servidor | Un servidor actúa de **hub**; los municipios se conectan como **nodos** (`HUB_URL`). |
| 4. Rutas y fronteras | Carreteras, pasos fronterizos, zonas rurales sin red | **Nodos off-grid**: Starlink + energía solar, con telemetría en el panel. |

## Capacidades de la red

**Mapa nacional.** Todas las cámaras con su estado (en línea / sin señal), tipo de
enlace, energía y batería. Las alertas de los últimos 30 minutos laten sobre el mapa.
El mapa viene incluido en el programa (Natural Earth, dominio público): no depende
de Google Maps ni de internet.

**Rastreo de patente.** El recorrido de un vehículo en los últimos 7 días, con la
distancia y velocidad de cada tramo. Cada consulta queda en la auditoría.

**Detección automática de patentes clonadas.** Si la misma patente aparece en dos
lugares a más de 40 km, separados por un tiempo en que habría que viajar a más de
220 km/h, el sistema genera una alerta **CRÍTICA**: hay dos vehículos con la misma
patente. Funciona dentro de una comuna, entre comunas y entre nodos federados.

**Alcance por comuna.** Un operador o administrador asignado a una comuna solo ve las
cámaras, lecturas y recorridos de su comuna. Los administradores sin comuna (nacionales)
gestionan usuarios, auditoría y la red.

## Federación: soberanía municipal

```
          Municipio A (nodo)                 Hub (región / país)
  cámaras → servidor A: TODAS sus lecturas    ┌──────────────────────┐
            │  solo ALERTAS  ───────────────► │ alertas de la red     │
            │  ◄── hotlist nacional ───────── │ encargos nacionales   │
          Municipio B (nodo) ─── alertas ───► │ mapa y rastreo        │
                             ◄── hotlist ──── └──────────────────────┘
```

- Cada municipio **es dueño de sus datos**: el tránsito normal nunca sale de su servidor.
- Al hub solo suben las **alertas** (vehículos en la hotlist o con patente clonada).
- Los encargos que se registran en el hub se **distribuyen a todos los nodos**, para
  detectar en cualquier comuna un vehículo buscado en todo Chile.
- Los encargos locales de cada municipio tienen prioridad y no suben al hub.
- Si se corta internet, las alertas quedan en cola en el nodo y se reenvían solas.

Este diseño cumple la minimización de la Ley 21.719 por construcción: la red nacional
no puede ver el movimiento de quien no es buscado, porque esos datos nunca le llegan.

### Conectar un municipio

1. En el **hub**: pestaña *Red nacional* → *Conectar municipio* → copie la clave.
2. En el **servidor del municipio**, archivo `.env`:
   ```ini
   NODE_NAME=Municipalidad de Linares
   HUB_URL=https://hub.su-dominio.cl
   HUB_NODE_KEY=nxn_...
   ```
3. Reinicie: `docker compose up -d nexus-server`. En su pestaña *Red nacional* verá el
   estado de la conexión y los encargos nacionales recibidos.

El hub debe ser accesible por HTTPS (por ejemplo con Cloudflare Tunnel, ver
`GUIA_INSTALACION.md`). La clave de nodo se guarda cifrada (hash) y se puede desactivar
en cualquier momento.

## Nodo off-grid: Starlink + solar

Para puntos sin red eléctrica ni internet: carreteras, pasos fronterizos, caminos rurales.

| Componente | Función |
| --- | --- |
| Cámara IP 4 MP varifocal (PoE) | Lectura de patentes |
| Mini PC N100 o Raspberry Pi 5 | OCR en el mismo punto (solo viajan datos, no video) |
| Antena Starlink (modelo de bajo consumo) | Enlace satelital al servidor |
| Panel solar + controlador MPPT + batería LiFePO4 | Energía 24/7 |
| Gabinete IP65 con ventilación, en poste | Protección |

**Dimensionamiento de energía** (calcúlelo con las fichas técnicas reales de cada equipo):

```
consumo diario (Wh)   = (W cámara + W computador + W antena + W switch) × 24
batería útil (Wh)     ≥ consumo diario × días de autonomía (3 en el sur, 2 en el norte)
panel (W)             ≥ consumo diario ÷ horas de sol pico del lugar en invierno × 1,3
```

Como el OCR se hace en el poste y solo se envían patentes (bytes, no video), el
consumo de datos satelitales es mínimo.

**Telemetría en el panel.** El nodo informa batería, carga solar, consumo, latencia
y velocidad del enlace, temperatura, CPU y disco. Si la batería baja del 25 %
(`BATTERY_LOW_PCT`), la cámara se marca en el mapa. En `edge/camaras/<camara>.env`:

```ini
CONECTIVIDAD=starlink
# JSON que actualiza otro programa (p. ej. lector del controlador solar):
TELEMETRY_FILE=/var/lib/nexus/solar.json
# o un comando que imprima JSON (p. ej. un script que consulta la antena):
TELEMETRY_CMD=python3 /opt/nexus/starlink_estado.py
```

Formato esperado (todas las claves son opcionales):

```json
{"bateria_pct": 82, "cargando": true, "solar_w": 210, "consumo_w": 41,
 "latencia_ms": 38, "bajada_mbps": 160, "subida_mbps": 18}
```

Para leer la antena Starlink existe el proyecto abierto *starlink-grpc-tools*; su
salida se puede adaptar a este formato con un script corto. Esa integración debe
probarse en terreno con el equipo real.

## Demostración

Con un servidor de prueba (nunca uno con datos reales):

```bash
DATA_DIR=/tmp/demo ADMIN_PASSWORD=ClaveDemo2026 node server.js
node scripts/demo-nacional.js --password ClaveDemo2026          # carga la red
node scripts/demo-nacional.js --password ClaveDemo2026 --vivo   # + tránsito continuo
```

Crea 39 cámaras de Arica a Punta Arenas (incluidos pasos fronterizos con Starlink),
un auto robado que viaja por la Ruta 5 de Santiago a Linares (`RJKT-83`) y una
patente clonada vista en Las Condes y Antofagasta (`BCFG-21`). Rastree ambas en la
pestaña **Mapa y rastreo**.
