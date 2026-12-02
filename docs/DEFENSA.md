# Autodefensa del sistema (Centinela)

NEXUS se defiende solo. Además del cifrado, la verificación en dos pasos y la auditoría encadenada,
el sistema tiene un **Centinela**: un "soldado" que vigila cada petición, reconoce comportamientos
de ataque y bloquea únicamente la IP atacante, sin molestar a los usuarios legítimos.

## Cómo decide

Trabaja por **puntos de amenaza**. Cada señal suma; al pasar el umbral, la IP queda vetada por un
tiempo que **crece con la reincidencia** (10 min → 1 h → 6 h → 24 h). Los puntos se enfrían a los
5 minutos, así que un error aislado de un usuario normal nunca lo bloquea.

| Señal | Qué es |
|---|---|
| Escaneo de rutas | Pide rutas que ningún cliente legítimo pide (`.env`, `wp-login`, `.git`) o muchas 404 |
| Fuerza bruta | Varios 401/403 seguidos (login u otros) |
| Inyección | Patrones de SQLi, XSS, traversal, plantillas o comandos en la ruta, la query o el cuerpo |
| Inundación | Demasiadas peticiones en poco tiempo |
| Cuerpo gigante | Envíos por sobre el límite de tamaño |

Dos payloads de inyección, o un puñado de rutas trampa, bastan para el veto inmediato.

## A quién nunca bloquea

- IPs de la **red local** y las de la **lista blanca** (`IP_CONFIABLES`).
- Una **sesión de administrador** en curso: aunque su IP acumule señales, no se la corta (evita
  dejar fuera al operador por error).

## Vigía de integridad

Cada 10 minutos (y a pedido) revisa que la **auditoría encadenada** no haya sido alterada. Si un
registro fue modificado, borrado o reordenado, lo detecta por la firma HMAC y avisa por Telegram.

## Tablero de defensa

Pestaña **Defensa** (solo administrador nacional): IPs bloqueadas ahora, total de ataques
bloqueados, IPs en vigilancia, estado de integridad de la auditoría, el detalle de cada bloqueo y
un botón para **levantar** un veto. Cada veto y cada verificación quedan en la auditoría.

## Capas de seguridad, en resumen

1. Cifrado (AES-256-GCM) de fotos, respaldos y secretos; solo HTTPS.
2. Acceso: contraseñas de 12+, verificación en dos pasos, bloqueo de cuenta por intentos.
3. Límite de peticiones por IP y por credencial.
4. Validación estricta de entradas (patentes, textos, archivos).
5. **Centinela**: veta automáticamente a quien ataca.
6. **Vigía**: comprueba que la auditoría no fue alterada.
7. Auditoría encadenada: todo queda registrado y firmado.
