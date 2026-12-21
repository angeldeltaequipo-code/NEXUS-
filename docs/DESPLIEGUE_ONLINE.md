# Publicar NEXUS-LPR en internet

## Cómo funciona online

```
  Pasaje / condominio                         Nube (Render)
  ┌──────────────────────────┐   internet    ┌─────────────────────────────┐
  │ Cámara IP ──► mini PC     │ ── HTTPS ──► │ Centro de Comando NEXUS-LPR │ ◄── usted, desde el
  │ (solo lee patentes)       │   patentes,  │ (panel, mapa, alertas,      │     celular o PC,
  │ docker-compose.camaras.yml│   no video   │  base de datos)             │     en cualquier lugar
  └──────────────────────────┘               └─────────────────────────────┘
                                                        │
                                               nexus.su-dominio.cl (opcional)
```

- **En la nube** corre el Centro de Comando: ahí se gestiona todo, desde cualquier lugar.
- **En cada pasaje** solo va el mini PC con el lector de patentes. Envía patentes (no video)
  por internet. Si se corta la conexión, guarda las lecturas y las envía al volver.

## Paso 1 — Demostración pública (gratis, 5 minutos)

Para mostrarle el producto a vecinos, municipios o inversionistas:

1. Abra **https://render.com/deploy?repo=https://github.com/angeldeltaequipo-code/NEXUS-**
2. Inicie sesión en Render con su cuenta de GitHub y presione **Deploy Blueprint**.
3. En unos minutos tendrá un link del tipo `https://nexus-lpr-demo.onrender.com`.
   Ingreso: usuario `demo`, contraseña `demo-nexus-2026` (aparecen en la pantalla de ingreso).

La demo carga 39 cámaras ficticias de Arica a Punta Arenas y genera tránsito y alertas
en vivo. En el plan gratuito el servicio "se duerme" tras 15 minutos sin visitas: la
primera carga tarda cerca de un minuto y los datos ficticios se vuelven a generar.

## Paso 2 — Centro de Comando real (producción)

1. En Render: **New → Blueprint** → elija el repositorio → en *Blueprint path* escriba
   `deploy/render-produccion.yaml`.
2. Render crea el servicio `nexus-lpr-central` con un disco de 1 GB para la base de datos.
3. En el servicio → **Environment**, copie `ADMIN_PASSWORD` (generada al azar), entre al
   panel como `admin` y cámbiela.
   Al primer ingreso el sistema le pide activar la **verificación en dos pasos** (app Google
   Authenticator o similar) y le entrega 10 códigos de recuperación: guárdelos.
4. Complete `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` si quiere alertas al celular.
5. Copie también `NEXUS_MASTER_KEY` a un lugar seguro: sin ella no se pueden leer los respaldos.

Este es el sistema donde van los **clientes reales de NEXUS Hogar** (pestaña Hogar). La
demostración pública tiene clave conocida: nunca ingrese clientes reales ahí. En producción no
existe el usuario `demo` y las actualizaciones se publican a mano (**Manual Deploy**).

**Costo de referencia** (verifique en render.com/pricing): instancia Starter siempre
encendida (US$7/mes) + disco a US$0,25 por GB al mes.

> **Datos personales fuera de Chile.** Render no tiene servidores en Sudamérica; el
> blueprint usa Virginia (EE.UU.), la región más cercana. Bajo la Ley 21.719 eso es una
> transferencia internacional de datos y requiere garantías adecuadas. Para un piloto
> comunitario suele bastar con informarlo en la política de datos; un **municipio** puede
> exigir que los datos queden en Chile: en ese caso use un servidor propio o un proveedor
> con datacenter en Chile, con la misma instalación (`instalar.sh` o Docker).

## Paso 3 — Su propio dominio (opcional, recomendado para vender)

1. Compre el dominio en **NIC Chile** (nic.cl), por ejemplo `nexuslpr.cl`.
   Referencia: $9.940 + IVA al año; verifique disponibilidad y precio vigente en nic.cl.
2. En Render → su servicio → **Settings → Custom Domains** → agregue `nexus.nexuslpr.cl`
   (o el nombre que prefiera). Render le muestra un registro **CNAME**.
3. En nic.cl (o en Cloudflare, si delega el dominio ahí) cree ese CNAME.
4. Render emite el certificado HTTPS automáticamente.

Sugerencia de nombres: `app.nexuslpr.cl` (Centro de Comando), `demo.nexuslpr.cl`
(demostración) y `nexuslpr.cl` (sitio comercial, más adelante).

## Paso 4 — Conectar las cámaras del pasaje al centro online

En el panel online: **Cámaras → Registrar cámara** (con coordenadas) y copie la clave.
En el mini PC del pasaje:

```bash
git clone https://github.com/angeldeltaequipo-code/NEXUS- nexus-lpr && cd nexus-lpr
cp edge/camara.env.example edge/camaras/camara-01.env
# edite: NEXUS_API=https://app.nexuslpr.cl  NEXUS_API_KEY=nxk_...  RTSP_URL=rtsp://...
docker compose -f docker-compose.camaras.yml up -d --build
```

La cámara aparece "EN LÍNEA" en el panel en menos de un minuto.

## ¿Nube o servidor local?

| | Nube (Render) | Servidor local en el pasaje |
| --- | --- | --- |
| Acceso desde cualquier lugar | Sí, directo | Sí, con Cloudflare Tunnel |
| Sin internet | Las cámaras guardan y reenvían; el panel no está disponible en el pasaje | Todo sigue funcionando |
| Datos | En el proveedor (EE.UU. en Render) | En el equipo, en Chile |
| Mantención | Mínima | Usted cuida el equipo y los respaldos |
| Ideal para | Empezar rápido, varios pasajes, vender | Municipios con datos en Chile |

Puede empezar en la nube y migrar después: la base de datos es un archivo (`nexus.db`)
que se descarga y se copia al nuevo servidor.
