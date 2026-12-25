/**
 * NEXUS-LPR — Núcleo de seguridad
 *
 *  - Clave maestra y cifrado AES-256-GCM (fotos de evidencia, secretos 2FA, respaldos)
 *  - Segundo factor TOTP (RFC 6238) compatible con Google Authenticator, Microsoft
 *    Authenticator, Authy, 1Password…, más códigos de recuperación de un solo uso
 *  - Política de contraseñas
 *  - Bitácora de auditoría encadenada con HMAC: cualquier registro alterado, borrado o
 *    insertado a mano rompe la cadena y se detecta con verificarAuditoria()
 *  - Límite de peticiones por IP / credencial
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ------------------------------------------------------------------ clave maestra
/**
 * Prioridad: variable NEXUS_MASTER_KEY (recomendado: guardada fuera del disco de datos,
 * p. ej. en las variables secretas de Render) → archivo DATA_DIR/clave-maestra (permisos 600),
 * creado automáticamente la primera vez.
 */
function claveMaestra(cfg, log = console) {
  if (cfg.claveMaestra) return crypto.createHash('sha256').update(String(cfg.claveMaestra)).digest();
  const archivo = path.join(cfg.dataDir, 'clave-maestra');
  if (!fs.existsSync(archivo)) {
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.writeFileSync(archivo, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
    log.log('[SEGURIDAD] Clave maestra generada en ' + archivo + ' — respáldela en un lugar seguro y separado de los datos.');
  }
  return crypto.createHash('sha256').update(fs.readFileSync(archivo, 'utf8').trim()).digest();
}

/** Subclaves independientes por uso (una filtración de una no compromete las demás) */
const derivar = (maestra, uso) => Buffer.from(crypto.hkdfSync('sha256', maestra, Buffer.alloc(0), `nexus-lpr/${uso}`, 32));

const MAGIA = Buffer.from('NXE1');
function cifrar(clave, datos) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const cuerpo = Buffer.concat([c.update(datos), c.final()]);
  return Buffer.concat([MAGIA, iv, c.getAuthTag(), cuerpo]);
}
// Un dato cifrado mide como mínimo 32 bytes: MAGIA(4) + IV(12) + tag(16) + cuerpo(≥0).
// El cuerpo vale 0 bytes al cifrar una cadena vacía, así que el mínimo válido es EXACTAMENTE 32.
// (Con '> 32' una cadena vacía cifrada se tomaba por texto plano y se devolvía corrupta.)
const estaCifrado = (buf) => Buffer.isBuffer(buf) && buf.length >= 32 && buf.subarray(0, 4).equals(MAGIA);
function descifrar(clave, buf) {
  if (!estaCifrado(buf)) return buf; // archivos anteriores al cifrado
  const d = crypto.createDecipheriv('aes-256-gcm', clave, buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  return Buffer.concat([d.update(buf.subarray(32)), d.final()]);
}
const cifrarTexto = (clave, s) => cifrar(clave, Buffer.from(s, 'utf8')).toString('base64');
const descifrarTexto = (clave, s) => descifrar(clave, Buffer.from(s, 'base64')).toString('utf8');

// ------------------------------------------------------------------ TOTP (RFC 6238)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = 0, valor = 0, out = '';
  for (const b of buf) {
    valor = (valor << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(valor >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(valor << (5 - bits)) & 31];
  return out;
}
function desdeBase32(s) {
  let bits = 0, valor = 0; const out = [];
  for (const ch of s.replace(/[\s=]/g, '').toUpperCase()) {
    const i = B32.indexOf(ch); if (i < 0) continue;
    valor = (valor << 5) | i; bits += 5;
    if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(secreto, contador) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(contador));
  const h = crypto.createHmac('sha1', desdeBase32(secreto)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const pasoActual = (ms = Date.now()) => Math.floor(ms / 30000);
const totp = (secreto, ms) => hotp(secreto, pasoActual(ms));
/** Devuelve el paso válido (±30 s de tolerancia de reloj) o null. Rechaza reutilizar un paso ya usado. */
function verificarTotp(secreto, codigo, ultimoPaso = -1, ms = Date.now()) {
  if (!/^\d{6}$/.test(String(codigo || ''))) return null;
  const p = pasoActual(ms);
  for (const paso of [p - 1, p, p + 1]) {
    if (paso <= ultimoPaso) continue;
    if (crypto.timingSafeEqual(Buffer.from(hotp(secreto, paso)), Buffer.from(String(codigo)))) return paso;
  }
  return null;
}
const nuevoSecretoTotp = () => base32(crypto.randomBytes(20));
const uriTotp = (secreto, usuario, emisor) =>
  `otpauth://totp/${encodeURIComponent(`${emisor}:${usuario}`)}?secret=${secreto}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=6&period=30`;
/** 10 códigos de recuperación XXXX-XXXX (sin caracteres ambiguos) */
function codigosRecuperacion(n = 10) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: n }, () => {
    const b = crypto.randomBytes(8); let s = '';
    for (let i = 0; i < 8; i++) s += A[b[i] % A.length] + (i === 3 ? '-' : '');
    return s;
  });
}
const normCodigoRec = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ------------------------------------------------------------- política de contraseñas
const COMUNES = new Set(['password', 'password1', 'password123', 'contrasena', 'contraseña', '123456789012', '1234567890',
  'qwertyuiop', 'qwerty123', 'admin', 'administrador', 'nexuslpr', 'nexus-lpr', 'carabineros', 'linares', 'chile',
  'iloveyou', 'abc123', 'letmein', 'welcome', 'bienvenido', 'seguridad', 'patentes']);
/** null si es aceptable; si no, el motivo */
function problemaPassword(pass, usuario = '') {
  if (typeof pass !== 'string' || pass.length < 12) return 'La contraseña debe tener al menos 12 caracteres';
  if (pass.length > 128) return 'La contraseña es demasiado larga (máx. 128)';
  const baja = pass.toLowerCase();
  if (COMUNES.has(baja) || [...COMUNES].some((c) => c.length >= 6 && baja.replace(/[^a-zñ]/g, '') === c)) return 'Esa contraseña es demasiado común';
  if (usuario && usuario.length >= 4 && baja.includes(usuario.toLowerCase())) return 'La contraseña no puede contener el nombre de usuario';
  if (/^(.)\1+$/.test(pass) || /^(0123456789|1234567890|abcdefghij)/i.test(pass)) return 'La contraseña es demasiado predecible';
  const clases = [/[a-zñ]/, /[A-ZÑ]/, /\d/, /[^A-Za-zñÑ0-9]/].filter((r) => r.test(pass)).length;
  if (pass.length < 16 && clases < 3) return 'Use 16+ caracteres, o combine al menos 3 de: minúsculas, mayúsculas, números y símbolos';
  return null;
}

// ------------------------------------------------- auditoría encadenada (a prueba de alteraciones)
function crearBitacora(db, claveHmac) {
  const firmar = (prev, f) => crypto.createHmac('sha256', claveHmac)
    .update([prev, f.ts, f.usuario ?? '', f.accion, f.detalle ?? '', f.ip ?? ''].join('␟')).digest('hex');
  const ultimo = db.prepare('SELECT hash FROM auditoria WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1');
  const insertar = db.prepare('INSERT INTO auditoria (ts, usuario, accion, detalle, ip, hash_prev, hash) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const registrar = db.transaction(({ usuario = null, accion, detalle = null, ip = null }) => {
    const f = {
      ts: new Date().toISOString(), usuario, accion,
      detalle: detalle == null ? null : (typeof detalle === 'string' ? detalle : JSON.stringify(detalle)).slice(0, 4000), ip,
    };
    const prev = ultimo.get()?.hash || 'GENESIS';
    const r = insertar.run(f.ts, f.usuario, f.accion, f.detalle, f.ip, prev, firmar(prev, f));
    return r.lastInsertRowid;
  });

  /**
   * Recorre toda la bitácora. Los registros más antiguos pueden haber sido purgados por la
   * retención legal: la cadena se valida desde el primer registro que queda.
   */
  function verificar() {
    let prev = null, n = 0, sinFirma = 0;
    for (const f of db.prepare('SELECT * FROM auditoria ORDER BY id').iterate()) {
      if (!f.hash) { sinFirma++; continue; } // registros de versiones anteriores a la cadena
      if (prev !== null && f.hash_prev !== prev) return { ok: false, registros: n, rotoEn: f.id, razon: 'Falta un registro o fue reordenado' };
      if (firmar(f.hash_prev, f) !== f.hash) return { ok: false, registros: n, rotoEn: f.id, razon: 'Registro modificado' };
      prev = f.hash; n++;
    }
    return { ok: true, registros: n, sinFirma };
  }
  return { registrar, verificar };
}

// --------------------------------------------------------------- límite de peticiones
/** Ventana deslizante simple en memoria. clave(req) → identificador; null = no limitar. */
function limitador({ ventanaMs = 60e3, max = 300, clave = (req) => req.ip, mensaje = 'Demasiadas solicitudes. Intente en un momento.' } = {}) {
  const cubos = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of cubos) if (v.reinicio < t) cubos.delete(k); }, ventanaMs).unref();
  return (req, res, next) => {
    const k = clave(req);
    if (k == null) return next();
    const t = Date.now();
    let c = cubos.get(k);
    if (!c || c.reinicio < t) { c = { n: 0, reinicio: t + ventanaMs }; cubos.set(k, c); }
    c.n++;
    res.set('RateLimit-Remaining', String(Math.max(0, max - c.n)));
    if (c.n > max) {
      res.set('Retry-After', String(Math.ceil((c.reinicio - t) / 1000)));
      return res.status(429).json({ error: mensaje });
    }
    next();
  };
}

/**
 * Clampa el "limit" de una consulta a un entero seguro en [1, maximo].
 *
 * Protege las consultas SQL paginadas de dos entradas problemáticas:
 *  - vacío / no numérico / cero → se usa `porDefecto` (nunca rompe la consulta);
 *  - negativo → se usa `porDefecto`, porque en SQLite `LIMIT -1` significa
 *    SIN TOPE y devolvería toda la tabla, burlando la paginación y el máximo.
 * Además descarta la parte decimal, así `?limit=1.9` no llega como real al SQL.
 */
function limiteSeguro(valor, porDefecto, maximo) {
  const n = Math.floor(Number(valor));
  if (!Number.isFinite(n) || n < 1) return Math.min(porDefecto, maximo);
  return Math.min(n, maximo);
}

/**
 * Escapa un valor como celda CSV, neutralizando la inyección de fórmulas en
 * planillas (Excel / Google Sheets / LibreOffice).
 *
 * Una celda que empieza con `= + - @` o con un carácter de control (tab, CR, LF)
 * se interpretaría como fórmula al abrir el archivo —desde robar datos con
 * `=HYPERLINK(...)` hasta ejecutar comandos vía DDE—. A estos valores se les
 * antepone una comilla simple para forzar que la celda sea TEXTO; luego el valor
 * se entrecomilla y se duplican las comillas internas (formato CSV estándar, para
 * que comas, comillas y saltos de línea no rompan las columnas).
 *
 * A estas celdas llegan datos de origen externo (OCR de patentes, motivos de la
 * hotlist, nombres de cámara de nodos federados), así que TODA exportación CSV debe
 * pasar cada valor por aquí.
 */
function celdaCsv(valor) {
  let s = String(valor == null ? '' : valor);
  // Se antepone comilla simple a cualquier celda que empiece con = + - @ o un carácter
  // de control, INCLUSO si viene precedida de espacios: varias planillas (Excel, Sheets,
  // LibreOffice) descartan los espacios iniciales —incluido el espacio no separable— antes
  // de evaluar, así que " =HYPERLINK(...)" seguía ejecutándose. (Ese hueco del espacio
  // inicial burlaba la comprobación de un solo carácter de la versión anterior.)
  if (/^[=+\-@\t\r\n]/.test(s) || /^\s+[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

module.exports = {
  claveMaestra, derivar, cifrar, descifrar, estaCifrado, cifrarTexto, descifrarTexto,
  base32, totp, hotp, verificarTotp, nuevoSecretoTotp, uriTotp, codigosRecuperacion, normCodigoRec,
  problemaPassword, crearBitacora, limitador, limiteSeguro, celdaCsv,
};
