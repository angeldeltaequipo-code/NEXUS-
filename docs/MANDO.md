# Centro de mando: de la detección a la acción

NEXUS no solo ve: coordina la respuesta. Todo lo que la red detecta se convierte en un
**incidente** con ubicación y prioridad, el sistema **propone la unidad más cercana**, una persona
la **asigna**, y la unidad lo atiende desde su **celular**. Cada paso queda en la bitácora.

```
SENSORES                      MENTE (NEXUS)                         ACCIÓN
cámaras de patentes  ─┐                                          ┌─ patrullas
drones térmicos      ─┼─→  incidente → unidad sugerida → asignar ─┼─ guardias
alarmas / pánico     ─┤      (mapa, prioridad, bitácora)          ├─ brigadas
aviso del operador   ─┘                                          └─ bomberos / rescate
```

## De dónde salen los incidentes

| Origen | Cuándo | Prioridad |
|---|---|---|
| Patente | Alerta **crítica** (vehículo buscado o posible clonación). Si la misma patente vuelve a verse dentro de 2 h, el incidente se mueve a la nueva posición en vez de abrir otro. | Alta |
| Dron | Persona o fuego detectado por la cámara térmica. | Alta |
| Sensor | Alarma, botón de pánico, intrusión o incendio enviado por un equipo registrado (`POST /api/sensores/evento`). | Alta (pánico, intrusión, incendio) o media |
| Manual | El operador abre un aviso con su ubicación. | La que elija |

## Despacho

- La pestaña **Mando** muestra los incidentes abiertos ordenados por prioridad y las unidades.
- Para cada incidente sin asignar, NEXUS sugiere las unidades **disponibles y en línea** de esa
  comuna, ordenadas por tiempo estimado de llegada (distancia × factor de ruta / velocidad por tipo).
- **La asignación la decide siempre una persona.** Una unidad atiende un incidente a la vez.
- Indicador clave: **tiempo de respuesta** = desde la asignación hasta que la unidad marca "En el lugar".

## App de terreno (`/terreno.html`)

1. El administrador registra la unidad en **Mando → Registrar unidad** y envía el link al celular.
2. El guardia abre el link: el celular queda vinculado y comparte su ubicación mientras la pantalla está abierta.
3. Al recibir una misión suena y vibra. Botones: **Navegar al lugar**, **Voy en camino**,
   **Llegué al lugar**, **Resuelto**, **Pedir apoyo** (avisa por Telegram con su ubicación) y **Agregar nota**.
4. Puede pasar a "fuera de servicio" para no recibir sugerencias.

## Integrar un sensor

Registre el equipo como cámara (Cámaras → Registrar) para obtener su clave y envíe:

```
POST /api/sensores/evento
X-API-Key: <clave del equipo>
{"tipo": "panico", "detalle": "Portería colegio"}      // tipo: panico | intrusion | alarma | incendio | otro
```

Si no envía `lat`/`lng`, se usa la ubicación registrada del equipo.

## Seguridad y datos

- Cada operador ve solo los incidentes y unidades de su comuna.
- Asignar, cerrar y cada acción desde el celular quedan en la auditoría encadenada.
- La ubicación del celular solo se pide en la app de terreno (la política del navegador la bloquea en el resto del sistema).
- Incidentes cerrados se borran según la retención de alertas.

## Predicción de próximas cámaras

Para un vehículo buscado en seguimiento, el incidente muestra las cámaras a las que suelen llegar
los vehículos que pasan por la última cámara que lo vio, con su porcentaje y el tiempo típico
de llegada. El modelo se recalcula cada 10 minutos con el tránsito de los últimos 30 días
(lectura siguiente del mismo vehículo, en otra cámara, dentro de 90 minutos) y guarda solo
conteos entre cámaras, nunca patentes. Sirve para ubicar una unidad antes de que el vehículo llegue.

## Mantención automática

Cada 2 minutos NEXUS revisa las cámaras. Una cámara sin señal por más de 15 minutos abre un
incidente técnico de prioridad baja (se puede asignar a una unidad de tipo "Técnico de mantención").
Cuando la cámara vuelve a transmitir, el incidente se cierra solo con esa nota.
