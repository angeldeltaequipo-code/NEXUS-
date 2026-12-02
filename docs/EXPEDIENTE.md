# Expediente de evidencia y panorama

## Expediente para Fiscalía

Cuando una autoridad (Fiscalía, Carabineros, PDI) pide por la vía formal las lecturas de una
patente, el operador la rastrea en **Mapa y rastreo** con el N° de causa como motivo y presiona
**Generar expediente para Fiscalía**.

El expediente incluye: folio, motivo, emisor, período, encargo vigente, resumen del recorrido,
esquema del trayecto, cada lectura (hora, cámara, lugar, coordenadas, confianza, color) con la
huella SHA-256 de su foto, las fotos, y el código de integridad. Se imprime o guarda en PDF.

**Integridad.** El contenido se congela en la base de datos. Se guarda su SHA-256 y una firma
HMAC del servidor. Cualquiera puede ir a `/verificar.html`, ingresar folio y código, y confirmar
que el documento es idéntico al emitido. La verificación no muestra datos personales.

**Control.** Sin motivo no hay expediente. Emitirlo y verlo queda en la auditoría encadenada.
Cada operador ve solo sus expedientes; el administrador nacional ve todos.

> NEXUS entrega información a quien investiga, por requerimiento formal. No investiga por su cuenta.

## Panorama nacional

Pestaña **Panorama**: lecturas, vehículos distintos, alertas y vehículos buscados por día y por
hora, tabla por región, comunas y cámaras con más alertas (24 h, 7 o 30 días). Solo conteos;
nunca lista patentes. Sirve para decidir turnos de patrullaje y dónde instalar nuevos puntos.
