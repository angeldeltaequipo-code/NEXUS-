# Seguridad de NEXUS-LPR

NEXUS-LPR maneja datos personales sensibles: por dónde y cuándo circula cada vehículo.
Por eso la seguridad se aplica en capas: si una falla, la siguiente sigue protegiendo.

## 1. Quién puede entrar

| Control | Detalle |
| --- | --- |
| Contraseñas | bcrypt (costo 12). Mínimo 12 caracteres, al menos 3 tipos (o 16+ caracteres). Se rechazan las comunes, las predecibles y las que contienen el usuario |
| Verificación en dos pasos (2FA) | Códigos TOTP de 6 dígitos (Google/Microsoft Authenticator, Authy, 1Password). **Obligatoria para administradores** (`REQUIRE_2FA_ADMIN`). Un código no se puede usar dos veces. Incluye 10 códigos de recuperación de un solo uso |
| Bloqueo de cuenta | 5 intentos fallidos → 15 min; 10 → 30 min; luego se duplica (máx. 24 h). Funciona aunque el ataque venga de muchas IP |
| Límite por IP | 5 fallos en 15 min por IP, y 30 intentos de ingreso en 15 min por IP |
| Sin pistas | El mismo mensaje para "usuario no existe", "contraseña incorrecta" y "cuenta bloqueada", y el mismo tiempo de respuesta |
| Sesiones | Cookie `HttpOnly` + `SameSite=Strict` (+ `Secure` con HTTPS). Se cierran a las 30 min sin uso (`SESSION_IDLE_MIN`) y a las 12 h siempre. El token se guarda en la base solo como hash |
| Control de sesiones | Cada usuario ve sus sesiones (equipo, IP, último uso) y puede cerrarlas. Cambiar la contraseña o activar 2FA cierra las demás |
| Roles y alcance | Operador / administrador; usuarios comunales solo ven su comuna (también fotos, historial y mapa) |
| Motivo obligatorio | Cada búsqueda de datos personales exige N° de causa, parte o denuncia, y queda registrada |

## 2. Cómo se protegen los datos

| Control | Detalle |
| --- | --- |
| Clave maestra | `NEXUS_MASTER_KEY` (o `data/clave-maestra`, creada al primer arranque con permisos 600). De ella salen subclaves separadas (HKDF) para cada uso |
| Fotos de evidencia | Cifradas en disco con AES-256-GCM. Quien copie los archivos solo ve datos ilegibles |
| Secretos 2FA | Cifrados en la base de datos |
| Respaldos diarios | Cifrados (`nexus-AAAA-MM-DD.db.enc`). Se restauran con `node scripts/restaurar-respaldo.js` y la misma clave maestra |
| Claves de cámaras y nodos | Se muestran una sola vez; en la base solo queda su hash. Se pueden rotar desde el panel |
| Minimización | Por defecto solo se guardan fotos de alertas. Las lecturas se borran a los 30 días; las alertas al año (Ley 21.719) |
| Transporte | HTTPS (Render o Cloudflare Tunnel) con HSTS de 1 año. La cámara se niega a enviar su clave por `http://` hacia internet |

## 3. Bitácora a prueba de alteraciones

Cada acción (ingresos, búsquedas, fotos vistas, cambios de la lista de búsqueda, usuarios)
queda en la bitácora. Cada registro está **firmado con HMAC-SHA256 y encadenado con el
anterior**. Si alguien edita, borra o inserta un registro directamente en la base de datos,
la cadena se rompe. El botón **Verificar integridad** (pestaña Auditoría) lo detecta e
indica el registro exacto; si hay Telegram configurado, también envía una alerta.

## 4. Protección de la aplicación web

- **CSP estricta**: sin scripts ni estilos en línea y sin CDN; solo se contacta a los servidores de mapas configurados.
- **Anti-CSRF**: las acciones con sesión deben venir de la propia página (`Origin` / `Sec-Fetch-Site`).
- **Anti-clickjacking**: `frame-ancestors 'none'` y `X-Frame-Options: DENY`.
- **Otras cabeceras**: `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `COOP`/`CORP`, `Cache-Control: no-store` en toda la API.
- **Consultas parametrizadas**: no se arma SQL con texto del usuario.
- **Validación de entradas**: patentes, IDs, colores, fechas; JSON de hasta 32 KB y fotos de hasta 3 MB (solo JPEG).
- **Límite de peticiones**: 600 por minuto por IP (`RATE_LIMIT_PER_MIN`); 3.000 por minuto por cámara o nodo.

## 5. Infraestructura

| Capa | Medidas |
| --- | --- |
| Contenedores | Usuario sin privilegios, `no-new-privileges`, sin capacidades del kernel (`cap_drop: ALL`), sistema de archivos de solo lectura salvo los datos |
| Red del pasaje | No se abren puertos del router: el acceso remoto va por Cloudflare Tunnel (saliente). Las cámaras IP deben ir en una red o VLAN aparte |
| Nube (Render) | HTTPS automático. La clave maestra queda en variables secretas, separada del disco. Las actualizaciones de producción se publican a mano |
| Código | En cada cambio corren las pruebas automáticas (incluye 11 de seguridad), `npm audit`, búsqueda de secretos filtrados (gitleaks) y análisis CodeQL. Dependabot propone las actualizaciones de seguridad |

## 6. Puesta en marcha segura

1. Entre con `admin` y active la verificación en dos pasos (el sistema lo exige).
2. **Guarde la clave maestra fuera del servidor** (gestor de contraseñas o sobre sellado). Sin ella, los respaldos y las fotos no se pueden recuperar.
3. Guarde los 10 códigos de recuperación.
4. Cree un usuario por persona (nunca cuentas compartidas) y use el rol operador salvo que se necesite administrar.
5. Configure Telegram para recibir las alertas de seguridad.
6. Cambie las contraseñas de fábrica de las cámaras IP y actualice su firmware; deje las cámaras sin salida a internet.
7. Copie los respaldos cifrados fuera del equipo cada semana.
8. Una vez al mes: pulse **Verificar integridad** en Auditoría y revise los usuarios activos.

## 7. Ante un incidente

| Situación | Acción |
| --- | --- |
| Robaron o perdieron un celular con 2FA | Otro administrador → Usuarios → **Reiniciar 2FA** (también cierra sus sesiones) |
| Contraseña filtrada | Cambiarla; las demás sesiones se cierran solas |
| Robaron un mini PC de cámara | Panel → Cámaras → **Rotar clave** (la anterior deja de funcionar al instante) |
| Admin sin acceso | En el servidor: `node scripts/crear-usuario.js admin '<nueva>' admin --reiniciar-2fa` |
| Bitácora alterada | Aísle el equipo, conserve una copia del disco, revise accesos al servidor y avise al encargado de datos (Ley 21.719 exige notificar brechas) |

## 8. Lo que todavía no cubre

Para vender a un municipio o al Estado conviene sumar, cuando el proyecto crezca:

- Pruebas de penetración por una empresa externa.
- Certificación ISO 27001 y evaluación de impacto en protección de datos.
- Servidores en Chile si el cliente lo exige (Render usa EE.UU.).
- Inicio de sesión institucional (ClaveÚnica u otro SSO).
- Firma de las lecturas en la cámara con un chip seguro (TPM).
- Bitácora copiada en tiempo real a un servidor externo.
