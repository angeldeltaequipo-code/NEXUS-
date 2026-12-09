/** NEXUS-LPR — Autenticación: usuarios (sesiones) y cámaras (API keys) */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const seg = require('./seguridad');

const COOKIE = 'nexus_sesion';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const nuevoSecreto = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

/**
 * @param claveSecretos clave AES para cifrar los secretos 2FA guardados en la base de datos
 */
function crearAuth(db, cfg, claveSecretos = crypto.randomBytes(32)) {
  const HASH_FICTICIO = bcrypt.hashSync(nuevoSecreto(), 12);
  const inactividadMs = (cfg.sesionInactividadMin ?? 30) * 60e3;
  const exigir2fa = (u) => Boolean(cfg.exigir2faAdmin) && u.rol === 'admin';
  const ahoraISO = () => new Date().toISOString();

  // ---------------------------------------------------------------- usuarios
  function crearUsuario(usuario, password, rol = 'operador', comuna = null, { omitirPolitica = false } = {}) {
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(usuario || '')) throw new Error('Usuario inválido (3–32 caracteres: letras, números, . _ -)');
    const problema = seg.problemaPassword(password, usuario);
    if (problema && !omitirPolitica) throw new Error(problema);
    if (typeof password !== 'string' || password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
    if (!['admin', 'operador'].includes(rol)) throw new Error('Rol inválido');
    const hash = bcrypt.hashSync(password, 12);
    const c = typeof comuna === 'string' && comuna.trim() ? comuna.trim().slice(0, 60) : null;
    return db.prepare('INSERT INTO usuarios (usuario, hash, rol, comuna, password_cambiada) VALUES (?, ?, ?, ?, ?)').run(usuario, hash, rol, c, ahoraISO());
  }

  function cambiarPassword(usuarioId, nueva, usuario) {
    const problema = seg.problemaPassword(nueva, usuario);
    if (problema) throw new Error(problema);
    db.prepare('UPDATE usuarios SET hash = ?, password_cambiada = ? WHERE id = ?').run(bcrypt.hashSync(nueva, 12), ahoraISO(), usuarioId);
  }

  // ------------------------------------------------- login con bloqueo por cuenta y 2FA
  /** Bloqueo progresivo: 5 fallos → 15 min, 10 → 30 min, 15 → 60 min… (máx. 24 h) */
  function registrarFalloCuenta(u) {
    if (!u) return { bloqueada: false };
    const fallos = u.fallos + 1;
    let hasta = null;
    if (fallos % 5 === 0) hasta = new Date(Date.now() + Math.min(15 * 2 ** (fallos / 5 - 1), 1440) * 60e3).toISOString();
    db.prepare('UPDATE usuarios SET fallos = ?, bloqueado_hasta = COALESCE(?, bloqueado_hasta) WHERE id = ?').run(fallos, hasta, u.id);
    return { bloqueada: Boolean(hasta), hasta, fallos };
  }

  function validarSegundoFactor(u, codigo) {
    const secreto = seg.descifrarTexto(claveSecretos, u.totp_secreto);
    const paso = seg.verificarTotp(secreto, String(codigo || '').replace(/\s/g, ''), u.totp_paso);
    if (paso !== null) { db.prepare('UPDATE usuarios SET totp_paso = ? WHERE id = ?').run(paso, u.id); return 'totp'; }
    // Código de recuperación (un solo uso)
    const norm = seg.normCodigoRec(codigo);
    if (norm.length !== 8) return null;
    const lista = JSON.parse(u.recuperacion || '[]');
    const h = sha256(norm);
    const i = lista.indexOf(h);
    if (i < 0) return null;
    lista.splice(i, 1);
    db.prepare('UPDATE usuarios SET recuperacion = ? WHERE id = ?').run(JSON.stringify(lista), u.id);
    return 'recuperacion';
  }

  /**
   * Resultado: { ok, u, requiere2fa, bloqueadaAhora, factor }. Mismo mensaje de error para
   * usuario inexistente, contraseña errónea o cuenta bloqueada (no revela qué cuentas existen).
   */
  function intentarLogin({ usuario, password, codigo, ip }) {
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ? AND activo = 1').get(String(usuario || ''));
    const passOk = bcrypt.compareSync(String(password || ''), u ? u.hash : HASH_FICTICIO);
    if (u && u.bloqueado_hasta && u.bloqueado_hasta > ahoraISO()) return { ok: false, bloqueada: true, u };
    if (!u || !passOk) return { ok: false, u: u || null, ...falloInfo(u) };
    if (u.totp_activo) {
      if (!codigo) return { ok: false, requiere2fa: true, u };
      const factor = validarSegundoFactor(u, codigo);
      if (!factor) return { ok: false, requiere2fa: true, codigoMalo: true, u, ...falloInfo(u) };
      return exito(u, ip, factor);
    }
    return exito(u, ip, 'password');
  }
  function falloInfo(u) {
    const r = registrarFalloCuenta(u);
    return { bloqueadaAhora: r.bloqueada, hasta: r.hasta };
  }
  function exito(u, ip, factor) {
    db.prepare('UPDATE usuarios SET fallos = 0, bloqueado_hasta = NULL, ultimo_login = ?, ultimo_ip = ? WHERE id = ?').run(ahoraISO(), ip || null, u.id);
    return { ok: true, u, factor, ipAnterior: u.ultimo_ip, ipNueva: Boolean(u.ultimo_ip && ip && u.ultimo_ip !== ip) };
  }

  function verificar(usuario, password) {
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ? AND activo = 1').get(usuario || '');
    // Comparación siempre ejecutada para no filtrar qué usuarios existen por tiempo de respuesta
    const ok = bcrypt.compareSync(String(password || ''), u ? u.hash : HASH_FICTICIO);
    return ok && u ? u : null;
  }

  function iniciarSesion(usuarioId, { ip = null, agente = null } = {}) {
    const token = nuevoSecreto();
    const expira = new Date(Date.now() + cfg.sessionHours * 3600e3).toISOString();
    db.prepare('INSERT INTO sesiones (token_hash, usuario_id, expira, creada, ultimo_uso, ip, agente) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(sha256(token), usuarioId, expira, ahoraISO(), ahoraISO(), ip, agente ? String(agente).slice(0, 200) : null);
    return { token, expira };
  }

  function sesionesDe(usuarioId, tokenActual) {
    const actual = tokenActual ? sha256(tokenActual) : '';
    return db.prepare('SELECT rowid id, token_hash, creada, ultimo_uso, ip, agente, expira FROM sesiones WHERE usuario_id = ? ORDER BY ultimo_uso DESC')
      .all(usuarioId).map(({ token_hash, ...s }) => ({ ...s, actual: token_hash === actual }));
  }
  const revocarSesion = (usuarioId, id) => db.prepare('DELETE FROM sesiones WHERE usuario_id = ? AND rowid = ?').run(usuarioId, id).changes;
  const revocarOtras = (usuarioId, tokenActual) =>
    db.prepare('DELETE FROM sesiones WHERE usuario_id = ? AND token_hash != ?').run(usuarioId, sha256(tokenActual || '')).changes;
  const revocarTodas = (usuarioId) => db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(usuarioId).changes;

  // ------------------------------------------------------------ segundo factor (TOTP)
  function iniciar2fa(usuarioId, usuario) {
    const secreto = seg.nuevoSecretoTotp();
    db.prepare('UPDATE usuarios SET totp_pendiente = ? WHERE id = ?').run(seg.cifrarTexto(claveSecretos, secreto), usuarioId);
    return { secreto, uri: seg.uriTotp(secreto, usuario, cfg.nodoNombre || 'NEXUS-LPR') };
  }
  function activar2fa(usuarioId, codigo) {
    const u = db.prepare('SELECT totp_pendiente FROM usuarios WHERE id = ?').get(usuarioId);
    if (!u?.totp_pendiente) throw new Error('Primero genere el código QR');
    const secreto = seg.descifrarTexto(claveSecretos, u.totp_pendiente);
    const paso = seg.verificarTotp(secreto, codigo);
    if (paso === null) throw new Error('Código incorrecto. Revise que la hora del celular sea automática.');
    const codigos = seg.codigosRecuperacion();
    db.prepare(`UPDATE usuarios SET totp_secreto = totp_pendiente, totp_pendiente = NULL, totp_activo = 1, totp_paso = ?,
                recuperacion = ? WHERE id = ?`).run(paso, JSON.stringify(codigos.map((c) => sha256(seg.normCodigoRec(c)))), usuarioId);
    return codigos; // se muestran UNA sola vez
  }
  function desactivar2fa(usuarioId) {
    db.prepare(`UPDATE usuarios SET totp_secreto = NULL, totp_pendiente = NULL, totp_activo = 0, totp_paso = -1, recuperacion = NULL
                WHERE id = ?`).run(usuarioId);
  }
  const desbloquear = (usuarioId) => db.prepare('UPDATE usuarios SET fallos = 0, bloqueado_hasta = NULL WHERE id = ?').run(usuarioId);
  function estadoSeguridad(usuarioId) {
    const u = db.prepare('SELECT rol, totp_activo, recuperacion, ultimo_login, ultimo_ip, password_cambiada FROM usuarios WHERE id = ?').get(usuarioId);
    return {
      dosFactores: Boolean(u.totp_activo), dosFactoresObligatorio: exigir2fa(u),
      codigosRestantes: JSON.parse(u.recuperacion || '[]').length,
      ultimoLogin: u.ultimo_login, ultimoIp: u.ultimo_ip, passwordCambiada: u.password_cambiada,
    };
  }

  function cerrarSesion(token) {
    if (token) db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(sha256(token));
  }

  function leerCookie(req) {
    const raw = req.headers.cookie || '';
    for (const parte of raw.split(';')) {
      const [k, ...v] = parte.trim().split('=');
      if (k === COOKIE) return decodeURIComponent(v.join('='));
    }
    return null;
  }

  /** secure: true cuando la conexión llega por HTTPS (ej. Cloudflare Tunnel) */
  function cookieHeader(token, expira, secure = false) {
    const partes = [`${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
    if (cfg.cookieSecure || secure) partes.push('Secure');
    partes.push(token ? `Expires=${new Date(expira).toUTCString()}` : 'Max-Age=0');
    return partes.join('; ');
  }

  /** Middleware: exige sesión válida. Opcionalmente un rol. */
  function requiereSesion(rol) {
    return (req, res, next) => {
      const token = leerCookie(req);
      if (!token) return res.status(401).json({ error: 'No autenticado' });
      const fila = db.prepare(`
        SELECT u.id, u.usuario, u.rol, u.comuna, u.totp_activo, s.expira, s.ultimo_uso FROM sesiones s
        JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token_hash = ? AND u.activo = 1`).get(sha256(token));
      const ahora = Date.now();
      const inactiva = fila?.ultimo_uso && ahora - Date.parse(fila.ultimo_uso) > inactividadMs;
      if (!fila || fila.expira < new Date(ahora).toISOString() || inactiva) {
        if (fila) cerrarSesion(token);
        return res.status(401).json({ error: inactiva ? 'Sesión cerrada por inactividad' : 'Sesión expirada' });
      }
      if (!fila.ultimo_uso || ahora - Date.parse(fila.ultimo_uso) > 60e3) {
        db.prepare('UPDATE sesiones SET ultimo_uso = ? WHERE token_hash = ?').run(new Date(ahora).toISOString(), sha256(token));
      }
      // Administradores sin segundo factor: solo pueden configurarlo (o salir)
      const falta2fa = exigir2fa(fila) && !fila.totp_activo;
      if (falta2fa && !/^\/api\/(yo(\/|$)|logout$|config$)/.test(req.originalUrl.split('?')[0])) {
        return res.status(403).json({ error: 'Active la verificación en dos pasos para continuar', configurar2fa: true });
      }
      if (rol && fila.rol !== rol) return res.status(403).json({ error: 'Permiso insuficiente' });
      req.usuario = { id: fila.id, usuario: fila.usuario, rol: fila.rol, comuna: fila.comuna || null, falta2fa };
      req.sessionToken = token;
      next();
    };
  }

  // ---------------------------------------------------------------- cámaras
  function crearCamara(id, nombre, ubicacion, geo = {}) {
    if (!/^[A-Z0-9-]{3,32}$/.test(id || '')) throw new Error('ID de cámara inválido (ej. CAM-EDGE-01)');
    const apiKey = `nxk_${nuevoSecreto(24)}`;
    db.prepare(`INSERT INTO camaras (id, nombre, ubicacion, api_key_hash, region, comuna, lat, lng, conectividad, energia)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, (nombre || id).trim(), (ubicacion || 'Sin ubicación').trim(), sha256(apiKey),
        geo.region || null, geo.comuna || null, geo.lat ?? null, geo.lng ?? null,
        geo.conectividad || 'fibra', geo.energia || 'red');
    return apiKey; // se muestra UNA sola vez
  }

  // ------------------------------------------------- drones (módulo aéreo)
  function crearDron(id, nombre, datos = {}) {
    if (!/^[A-Z0-9-]{3,32}$/.test(id || '')) throw new Error('ID de dron inválido (ej. DRN-LINARES-01)');
    const apiKey = `nxd_${nuevoSecreto(24)}`;
    db.prepare('INSERT INTO drones (id, nombre, comuna, region, operador, api_key_hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, (nombre || id).trim(), datos.comuna || null, datos.region || null, datos.operador || null, sha256(apiKey));
    return apiKey; // se muestra UNA sola vez
  }
  function rotarClaveDron(id) {
    const apiKey = `nxd_${nuevoSecreto(24)}`;
    return db.prepare('UPDATE drones SET api_key_hash = ? WHERE id = ?').run(sha256(apiKey), id).changes ? apiKey : null;
  }
  /** Middleware: X-API-Key de un dron activo (las claves de dron empiezan con nxd_) */
  function requiereDron(req, res, next) {
    const key = req.get('X-API-Key');
    if (!key) return res.status(401).json({ error: 'Falta X-API-Key' });
    const dron = db.prepare('SELECT * FROM drones WHERE api_key_hash = ? AND activo = 1').get(sha256(key));
    if (!dron) return res.status(401).json({ error: 'Clave de dron inválida o dron desactivado' });
    db.prepare('UPDATE drones SET ultimo_contacto = ? WHERE id = ?').run(new Date().toISOString(), dron.id);
    req.dron = dron;
    next();
  }

  // ------------------------------------------------- nodos federados (hub)
  function crearNodo(id, nombre, region, comuna) {
    if (!/^[A-Z0-9-]{3,40}$/.test(id || '')) throw new Error('ID de nodo inválido (ej. MUNI-LINARES)');
    const apiKey = `nxn_${nuevoSecreto(24)}`;
    db.prepare('INSERT INTO nodos (id, nombre, region, comuna, api_key_hash) VALUES (?, ?, ?, ?, ?)')
      .run(id, (nombre || id).trim(), region || null, comuna || null, sha256(apiKey));
    return apiKey;
  }

  function requiereNodo(req, res, next) {
    const key = req.get('X-Node-Key');
    if (!key) return res.status(401).json({ error: 'Falta X-Node-Key' });
    const nodo = db.prepare('SELECT * FROM nodos WHERE api_key_hash = ? AND activo = 1').get(sha256(key));
    if (!nodo) return res.status(401).json({ error: 'Clave de nodo inválida o nodo desactivado' });
    db.prepare('UPDATE nodos SET ultimo_contacto = ? WHERE id = ?').run(new Date().toISOString(), nodo.id);
    req.nodo = nodo;
    next();
  }

  function rotarClave(id) {
    const apiKey = `nxk_${nuevoSecreto(24)}`;
    const r = db.prepare('UPDATE camaras SET api_key_hash = ? WHERE id = ?').run(sha256(apiKey), id);
    return r.changes ? apiKey : null;
  }

  /** Middleware: exige header X-API-Key de una cámara activa. */
  function requiereCamara(req, res, next) {
    const key = req.get('X-API-Key');
    if (!key) return res.status(401).json({ error: 'Falta X-API-Key' });
    const cam = db.prepare('SELECT * FROM camaras WHERE api_key_hash = ? AND activa = 1').get(sha256(key));
    if (!cam) return res.status(401).json({ error: 'API key inválida o cámara desactivada' });
    db.prepare('UPDATE camaras SET ultimo_contacto = ? WHERE id = ?').run(new Date().toISOString(), cam.id);
    req.camara = cam;
    next();
  }

  // --------------------------------------------- límite de intentos de login
  // ip -> { n, hasta }. Solo las IP que fallan y nunca aciertan se acumulan
  // (una IP que ingresa bien se limpia con limpiarFallos). Para que un escaneo
  // de bots no haga crecer el mapa sin límite, se barren las entradas vencidas.
  const intentos = new Map();
  const MAX_IPS = 10000;
  /** Quita las entradas cuya ventana de 15 min ya venció (son inertes: ni cuentan ni bloquean). */
  function podarIntentos(ahora = Date.now()) {
    for (const [ip, r] of intentos) if (r.hasta <= ahora) intentos.delete(ip);
  }
  function limiteLogin(req, res, next) {
    const ip = req.ip;
    const r = intentos.get(ip);
    if (r && r.hasta > Date.now() && r.n >= 5) {
      return res.status(429).json({ error: 'Demasiados intentos. Espere 15 minutos.' });
    }
    next();
  }
  function registrarFallo(ip, ahora = Date.now()) {
    const r = intentos.get(ip);
    if (!r || r.hasta < ahora) intentos.set(ip, { n: 1, hasta: ahora + 15 * 60e3 });
    else r.n++;
    if (intentos.size > MAX_IPS) podarIntentos(ahora); // cota de memoria ante escaneos
  }
  function limpiarFallos(ip) { intentos.delete(ip); }
  const intentosActivos = () => intentos.size;

  return {
    crearUsuario, cambiarPassword, intentarLogin, sesionesDe, revocarSesion, revocarOtras, revocarTodas,
    iniciar2fa, activar2fa, desactivar2fa, desbloquear, estadoSeguridad, validarSegundoFactor,
    verificar, iniciarSesion, cerrarSesion, leerCookie, cookieHeader,
    requiereSesion, crearCamara, rotarClave, requiereCamara, crearNodo, requiereNodo, crearDron, rotarClaveDron, requiereDron,
    limiteLogin, registrarFallo, limpiarFallos, podarIntentos, intentosActivos, nuevoSecreto,
  };
}

module.exports = { crearAuth, sha256 };
