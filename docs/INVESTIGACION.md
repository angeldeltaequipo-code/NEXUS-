# Herramientas de investigación — NEXUS-LPR

Inspiradas en las funciones que más usan los investigadores en plataformas como
Flock Safety, con los resguardos de la Ley 21.719.

## Motivo obligatorio

Toda búsqueda de patentes (historial, rastreo, búsqueda avanzada, varios lugares,
convoy, exportación) exige un **motivo**: N° de causa (RUC), parte policial o
denuncia. Se registra en la auditoría junto al usuario, la hora y los filtros usados.
Se desactiva solo con `REQUIRE_SEARCH_REASON=false` (no recomendado).

## Búsqueda de vehículos

- **Patente parcial**: `*` reemplaza varios caracteres y `?` uno. Ej.: `RJ*83`
  (el testigo recordó el inicio y el final), `?JKT8?`.
- **Color** de la carrocería (detectado automáticamente por la cámara).
- Comuna, cámara, rango de fecha y hora, solo alertas.

Clic en una patente del resultado → la rastrea en el mapa.

## Color del vehículo

El nodo de cámara estima el color de la carrocería mirando el frente del auto
alrededor de la patente (parrilla, capó, parachoques) y vota entre varios cuadros.
Colores: blanco, gris, negro, rojo, azul, verde, amarillo, naranjo, café, morado.
Es aproximado: de noche con luz infrarroja la imagen es en blanco y negro y el
color puede salir gris o no informarse. Debe validarse en terreno.

## Vehículos en varios lugares

Para hechos repetidos (robos en serie, portonazos): indique 2 a 6 lugares
(comuna o cámara) con su horario. El sistema muestra las patentes que pasaron
por **todos** ellos. Ventana máxima de 7 días por lugar.

## Convoy

Vehículos que pasaron por las mismas cámaras que el vehículo buscado, pocos
minutos antes o después (±1, 2 o 5 min), en al menos N cámaras distintas.
Sirve para identificar al auto de apoyo o "puntero" de una banda.

## Fotos de todas las lecturas (opcional)

Por defecto solo se guarda foto de las **alertas** (máxima minimización).
Con `SAVE_ALL_PHOTOS=true` se guarda foto de cada lectura, borrada a los
`PHOTO_RETENTION_DAYS` días (7 por defecto). Actívelo solo con base legal y
regístrelo en la política de datos: el portal de transparencia lo informa.

## Portal de transparencia

`/transparencia.html` es **público** (no requiere login) y muestra cifras
agregadas, sin patentes ni datos personales: cámaras, comunas, lecturas y
alertas de 30 días, búsquedas por mes, plazos de retención y lo que el sistema
no recolecta. Está enlazado desde la pantalla de ingreso y se puede publicar en
el sitio del municipio.
