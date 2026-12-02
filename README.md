# NEXUS-LPR

Plataforma de reconocimiento automático de patentes chilenas (LPR) que crece
**de un pasaje a una red nacional** con el mismo software. Empieza en un mini PC
junto a una cámara; escala a comunas, regiones y rutas sin red eléctrica.
Piloto: Linares, Región del Maule.

**Base (desde la primera cámara)**
- Lee patentes desde **cualquier cámara IP con RTSP** (no requiere cámaras LPR dedicadas).
- Formatos chilenos: autos `BBCC-12` / `AB-1234`, motos `BBC-12` / `AB-123`, con votación entre cuadros y corrección de errores del OCR.
- Cruce en tiempo real con la **hotlist** → alerta en el panel con sonido + **Telegram**, con **foto de evidencia**.
- Usuarios, historial, exportación CSV, auditoría y retención automática (**Ley 21.719**).
- Funciona sin internet; cola offline; respaldo diario.

**Investigación (v2.1, inspirado en Flock)** — ver [docs/INVESTIGACION.md](docs/INVESTIGACION.md)
- **Búsqueda por patente parcial** (`RJ*83`) y por **color del vehículo**, detectado automáticamente.
- **Vehículos en varios lugares**: qué patentes pasaron por todos los sitios de hechos en serie.
- **Convoy**: qué autos viajan junto al vehículo buscado.
- **Motivo obligatorio** (N° de causa, parte o denuncia) en cada búsqueda, registrado en la auditoría.
- **Portal público de transparencia** con cifras de uso y la política de datos.
- **Mapa realista** (calles, satélite, edificios 3D) con internet; contorno de Chile sin internet.

**Red nacional (v2, se activa cuando se necesita)** — ver [docs/RED_NACIONAL.md](docs/RED_NACIONAL.md)
- **Mapa de Chile** con todas las cámaras, su estado, enlace y energía (sin servicios externos).
- **Rastreo de patentes**: recorrido entre comunas con distancias y velocidades.
- **Detección automática de patentes clonadas**: misma patente en dos lugares imposibles de unir en ese tiempo.
- **Federación municipal**: cada municipio guarda sus datos; al hub solo suben alertas y baja la hotlist nacional.
- **Nodos off-grid** con Starlink + solar y telemetría (batería, carga, latencia) en el panel.
- **Alcance por comuna** para operadores y administradores municipales.

![Centro de Comando](docs/img/panel.png)

![Rastreo de un vehículo robado por la Ruta 5](docs/img/rastreo.png)

## Seguridad

Verificación en dos pasos obligatoria para administradores · bloqueo de cuentas ·
fotos y respaldos cifrados (AES-256-GCM) · bitácora firmada a prueba de alteraciones ·
protección CSRF/XSS/clickjacking · contenedores endurecidos · pruebas, CodeQL y
Dependabot en cada cambio. Detalle en [docs/SEGURIDAD.md](docs/SEGURIDAD.md);
reportes privados según [SECURITY.md](SECURITY.md).

## Probar online

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/angeldeltaequipo-code/NEXUS-)

Publica una **demostración** gratuita con una red ficticia de Chile y tránsito en vivo
(ingreso: `demo` / `demo-nexus-2026`). Para el sistema real, el dominio y la conexión de
cámaras al centro online, ver [docs/DESPLIEGUE_ONLINE.md](docs/DESPLIEGUE_ONLINE.md).

## Inicio rápido

**En el equipo del pasaje (producción):** ver [docs/GUIA_INSTALACION.md](docs/GUIA_INSTALACION.md).

```bash
git clone <este-repo> nexus-lpr && cd nexus-lpr && ./instalar.sh
```

**Desarrollo / demo local sin cámaras:**

```bash
npm install
node server.js                                  # muestra la contraseña de admin
node scripts/agregar-camara.js CAM-DEMO "Demo" "Pasaje Demo"
pip install -r edge/requirements.txt
NEXUS_API_KEY=<clave> python3 edge/edge_daemon.py --simulate
```

Abra http://localhost:3000.

**Probar el OCR con una foto o un video:**

```bash
python3 edge/edge_daemon.py --test-image foto-auto.jpg
NEXUS_API_KEY=<clave> RTSP_URL=video-pasaje.mp4 python3 edge/edge_daemon.py
```

## Documentación

- [docs/DEFENSA.md](docs/DEFENSA.md): autodefensa del sistema (Centinela que veta atacantes, vigía de integridad, tablero de defensa)
- [docs/EXPEDIENTE.md](docs/EXPEDIENTE.md): expediente de evidencia para Fiscalía con verificación pública, y panorama nacional
- [docs/MANDO.md](docs/MANDO.md): centro de mando (incidentes, despacho, app de terreno para guardias y patrullas)
- [docs/DRONES.md](docs/DRONES.md): módulo aéreo (drones térmicos, búsqueda y rescate, DGAC)

| Documento | Contenido |
| --- | --- |
| [GUIA_INSTALACION.md](docs/GUIA_INSTALACION.md) | Instalación en terreno, cámaras, Telegram, acceso remoto, respaldos |
| [GUIA_CAMARAS.md](docs/GUIA_CAMARAS.md) | Qué comprar, cómo instalar y configurar las cámaras |
| [LEY_21719.md](docs/LEY_21719.md) | Checklist de cumplimiento y modelo de cartel |
| [SEGURIDAD.md](docs/SEGURIDAD.md) | Controles de seguridad, puesta en marcha segura y respuesta a incidentes |
| [DESPLIEGUE_ONLINE.md](docs/DESPLIEGUE_ONLINE.md) | Publicar en internet (Render), dominio .cl, cámaras conectadas a la nube |
| [INVESTIGACION.md](docs/INVESTIGACION.md) | Búsqueda parcial y por color, varios lugares, convoy, motivo, transparencia |
| [RED_NACIONAL.md](docs/RED_NACIONAL.md) | Etapas de crecimiento, federación, nodos Starlink + solar, demo nacional |

## Estructura

```
server.js               API + panel (Express)
lib/                    base de datos, autenticación, patentes, retención, respaldos, Telegram
public/                 Centro de Comando (HTML + JS, Tailwind compilado, CSP estricta)
edge/edge_daemon.py     nodo de cámara: RTSP → OCR → confirmación → servidor
scripts/                alta de cámaras y usuarios por consola
deploy/systemd/         servicios para instalación sin Docker
docker-compose.yml      despliegue local (+ perfil "remoto" con Cloudflare Tunnel)
test/, edge/test_edge.py
```

## API

| Endpoint | Método | Auth | Descripción |
| --- | --- | --- | --- |
| `/api/alerta` | POST | API key cámara | Ingesta lectura `{patente, confianza, capturado?}`, cruza hotlist, registra evento |
| `/api/heartbeat` | POST | API key cámara | Latido de la cámara |
| `/api/eventos/:id/foto` | PUT | API key cámara | Foto JPEG de evidencia (solo alertas) |
| `/api/eventos` | GET | sesión | Últimos 50 eventos |
| `/api/resumen` | GET | sesión | KPIs de 24 h |
| `/api/hotlist` | GET / POST | sesión | Lista / agrega o actualiza `{patente, motivo, nivel, vence?}` |
| `/api/hotlist/:patente` | DELETE | sesión | Quita un encargo |
| `/api/historial` (`.csv`) | GET | sesión | Búsqueda por patente, fechas, cámara, solo alertas (auditado) |
| `/api/historial?patente=` | DELETE | admin | Supresión de datos de una patente (auditado) |
| `/api/camaras` | GET / POST | sesión / admin | Lista / registra cámara (devuelve API key) |
| `/api/usuarios` | GET / POST | admin | Usuarios del panel |
| `/api/auditoria` | GET | admin nacional | Registro de auditoría |
| `/api/mapa` | GET | sesión | Cámaras georreferenciadas, alertas recientes, cobertura por región |
| `/api/ruta?patente=` | GET | sesión | Recorrido de una patente con tramos y sospecha de clonación (auditado) |
| `/api/busqueda` | GET | sesión + motivo | Patente parcial (`*`, `?`), color, comuna, cámara, fechas |
| `/api/busqueda/lugares` | POST | sesión + motivo | Patentes presentes en todos los lugares/horarios indicados |
| `/api/busqueda/convoy` | GET | sesión + motivo | Vehículos que acompañan a una patente |
| `/api/transparencia` | GET | pública | Cifras agregadas y política de datos (sin datos personales) |
| `/api/nodos` | GET / POST | admin nacional | Municipios federados a este hub |
| `/api/federacion/eventos` | POST | clave de nodo | Un nodo reporta una alerta al hub |
| `/api/federacion/hotlist` | GET | clave de nodo | Hotlist nacional para los nodos |

Las cámaras envían el header `X-API-Key`. Niveles: `CRITICA`, `PRECAUCION`.
Estados: `ACCESO AUTORIZADO`, `LISTA NEGRA: <motivo>`, `POSIBLE CLONACIÓN: <detalle>`.

## Tests

```bash
npm test                              # API, patentes, red nacional, federación e investigación (25 tests)
python3 -m unittest edge/test_edge.py # nodo de cámara
```
