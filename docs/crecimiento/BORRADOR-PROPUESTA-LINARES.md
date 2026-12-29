# BORRADOR — Propuesta de piloto LPR para la Municipalidad de Linares

> 🔶 **BORRADOR INTERNO. No enviado.** Requiere la revisión y aprobación de Angel
> antes de usarse o entregarse. Los valores entre corchetes `[ ]` los define
> Angel; no se han inventado precios.

**De:** NEXUS LPR — Linares, Región del Maule
**Para:** Ilustre Municipalidad de Linares — Dirección de Seguridad Pública / SECPLAN
**Asunto:** Piloto de bajo costo de lectura automática de patentes (LPR)

---

## El problema
El robo y uso de vehículos con encargo es un dolor concreto en la comuna, y hoy
la detección depende de que un funcionario reconozca una patente a simple vista.
Un sistema de lectura automática de patentes (LPR) alerta en segundos cuando un
vehículo con encargo cruza un punto vigilado — pero los proyectos tradicionales
parten en decenas de millones con pórticos y cámaras LPR dedicadas.

## La propuesta: empezar pequeño, con una cámara
NEXUS LPR lee patentes chilenas desde **cualquier cámara IP con RTSP**, sin
necesidad de cámaras LPR dedicadas ni pórticos. Eso permite un **piloto de bajo
costo** en un solo punto estratégico:

- **1 cámara de calidad** en un acceso clave (p. ej. una entrada principal a la
  ciudad o un sector con alta incidencia, a definir con la Dirección de
  Seguridad).
- **1 mini PC** con el software NEXUS junto a la cámara.
- El mismo software escala después de 1 cámara a toda la comuna y a una red
  regional, sin cambiar de plataforma.

## Qué hace, desde el primer día
- Lee patentes de autos y motos chilenas y las cruza en tiempo real con una
  **hotlist** (encargos por robo de fuente oficial / aseguradoras).
- **Alerta inmediata** en un panel con sonido y por **Telegram**, con **foto de
  evidencia**.
- **Funciona sin internet** (cola offline, respaldo diario).
- Historial, exportación CSV y **bitácora de auditoría** firmada.

## Cumple la Ley 21.719 (vigente desde el 1-dic-2026)
Una patente es dato personal: todo LPR queda bajo la ley, y el municipio es el
responsable del tratamiento. NEXUS viene **preparado por diseño**:
- Minimización: guarda patente, hora, cámara y confianza. **Sin video continuo,
  sin rostros.** Foto solo ante una alerta.
- **Purga automática**: lecturas 30 días, alertas 365 (configurable).
- Cifrado, control de usuarios, 2FA para administradores y auditoría de accesos,
  búsquedas y exportaciones.
- Entregamos modelo de señalética, de finalidad y de registro de actividades de
  tratamiento para que el municipio cierre el cumplimiento sin partir de cero.

## Caso comparable
San Fernando recuperó 4 vehículos en menos de una semana tras sumar lectura de
patentes integrada a la base nacional de encargos (SITIA / Carabineros). NEXUS
apunta al mismo resultado, partiendo con una inversión mínima.

## Alcance del piloto (propuesto)
| Punto | Detalle |
| --- | --- |
| Duración | [60–90] días |
| Cobertura | 1 punto / 1 cámara |
| Costo del piloto | [a definir por Angel — bajo costo; sin cámaras LPR dedicadas] |
| Entregables | Panel en vivo, alertas Telegram, informe de resultados al cierre |
| Métrica de éxito | N° de patentes con encargo detectadas y vehículos accionados |

## Próximo paso (sujeto a aprobación de Angel)
Coordinar una demostración de 20 minutos del panel en vivo y definir juntos el
punto del piloto. En paralelo, NEXUS puede quedar como alternativa técnica para
la postulación de Linares al **FNDR 8% (Plan Maule Seguro)**, fondo regional que
ya financia pórticos de televigilancia con LPR.

---

*Este documento es un borrador preparado para revisión interna. No constituye
asesoría legal. Antes de operar LPR en espacio público, validar la base de
licitud y la Ley 21.659 (seguridad privada) con un abogado.*
