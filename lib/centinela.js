/**
 * NEXUS-LPR — Centinela: autodefensa activa del sistema.
 *
 * Un "soldado" que vigila cada petición, reconoce comportamientos de ataque y bloquea solo la IP
 * atacante, sin molestar a los usuarios legítimos. Trabaja por puntos de amenaza: cada señal suma,
 * y al pasar el umbral la IP queda vetada por un tiempo que crece con la reincidencia.
 *
 * Señales que reconoce:
 *   - escaneo de rutas: muchas 404 o rutas típicas de ataque (.env, wp-login, /../)
 *   - fuerza bruta: 401/403 repetidos (login u otros)
 *   - inyección: patrones SQLi/XSS/traversal en la ruta, la query o el cuerpo
 *   - inundación: demasiadas peticiones por segundo
 *   - cuerpos enormes o tipos raros
 *
 * No depende de reconocer al usuario: aunque falle todo lo demás, el Centinela corta el ataque.
 * Nunca veta una sesión de administrador en curso ni las IP de la lista blanca (red local).
 * Todo lo que bloquea queda registrado para el tablero de defensa y la auditoría.
 */
const PATRONES = [
  [/\b(union\s+select|select\s+.*\s+from|insert\s+into|drop\s+table|or\s+1\s*=\s*1|';|--\s|\/\*|xp_cmdshell)\b/i, 'sqli'],
  [/<script|javascript:|onerror\s*=|onload\s*=|<iframe|document\.cookie/i, 'xss'],
  [/\.\.\/|\.\.\\|%2e%2e%2f|\/etc\/passwd|\/proc\/self|boot\.ini/i, 'traversal'],
  [/\$\{.*\}|\{\{.*\}\}|__proto__|constructor\s*\[/i, 'plantilla'],
  [/;\s*(cat|ls|rm|wget|curl|nc|bash|sh)\s|\|\s*(cat|ls|bash|sh)\b|`.*`/i, 'comando'],
];
// Rutas que ningún cliente legítimo pide: pedirlas es, por sí solo, señal de escaneo
const TRAMPAS = /^\/(\.env|\.git|wp-login|wp-admin|xmlrpc|phpmyadmin|\.aws|\.ssh|config\.php|admin\.php|vendor\/|\.vscode)/i;

// Pesos de cada señal y umbral de veto
const PESO = { ruta404: 2, auth: 3, trampa: 6, inyeccion: 5, cuerpo: 4, flood: 4, tipo: 2 };
const UMBRAL = 10;                 // puntos acumulados para vetar
const VENTANA_MS = 5 * 60e3;       // los puntos se enfrían en 5 minutos
const VETOS_MS = [10 * 60e3, 60 * 60e3, 6 * 3600e3, 24 * 3600e3]; // progresivo
const MAX_IPS = 20000;

function esPrivada(ip) {
  if (!ip) return true;
  return /^(127\.|::1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fc|fd)/i.test(ip) || ip === '::ffff:127.0.0.1';
}

function huelePayload(obj, prof = 0) {
  if (prof > 4 || obj == null) return null;
  if (typeof obj === 'string') { for (const [re, t] of PATRONES) if (re.test(obj)) return t; return null; }
  if (typeof obj === 'object') { for (const v of Object.values(obj)) { const h = huelePayload(v, prof + 1); if (h) return h; } }
  return null;
}

function crearCentinela({ listaBlanca = [], alHaberVeto = null, ahora = () => Date.now() } = {}) {
  const ips = new Map();           // ip -> { puntos, exp, vetadoHasta, vetos, razones:Set, ultima }
  const blanca = new Set(['127.0.0.1', '::1', ...listaBlanca]);
  const registro = [];             // últimos ataques bloqueados (para el tablero)
  let totalBloqueados = 0;

  const estadoIp = (ip) => {
    let s = ips.get(ip);
    if (!s) { s = { puntos: 0, exp: 0, vetadoHasta: 0, vetos: 0, razones: new Set(), ultima: 0, golpes: 0 }; ips.set(ip, s); }
    return s;
  };

  function anota(ip, razon, peso) {
    if (blanca.has(ip) || esPrivada(ip)) return { vetado: false };
    const t = ahora();
    if (ips.size > MAX_IPS) for (const [k, v] of ips) { if (v.vetadoHasta < t && v.exp < t) ips.delete(k); if (ips.size <= MAX_IPS) break; }
    const s = estadoIp(ip);
    if (s.exp < t) { s.puntos = 0; s.razones = new Set(); }
    s.puntos += peso; s.exp = t + VENTANA_MS; s.razones.add(razon); s.ultima = t; s.golpes++;
    if (s.puntos >= UMBRAL && s.vetadoHasta < t) {
      const dur = VETOS_MS[Math.min(s.vetos, VETOS_MS.length - 1)];
      s.vetadoHasta = t + dur; s.vetos++;
      const ev = { ip, desde: new Date(t).toISOString(), hasta: new Date(t + dur).toISOString(), razones: [...s.razones], golpes: s.golpes };
      registro.unshift(ev); if (registro.length > 200) registro.pop();
      totalBloqueados++;
      if (alHaberVeto) try { alHaberVeto(ev); } catch { /* no interrumpe */ }
      return { vetado: true, ev };
    }
    return { vetado: false };
  }

  const vetada = (ip) => { const s = ips.get(ip); return Boolean(s && s.vetadoHasta > ahora()); };

  /** Middleware: corta al que ya está vetado y analiza la petición. req.usuario (si existe) lo exime del veto. */
  function middleware() {
    return (req, res, next) => {
      const ip = req.ip;
      if (blanca.has(ip) || esPrivada(ip)) return next();
      if (vetada(ip) && !(req.usuario && req.usuario.rol)) {
        const s = ips.get(ip);
        res.set('Retry-After', String(Math.ceil((s.vetadoHasta - ahora()) / 1000)));
        return res.status(403).json({ error: 'Acceso bloqueado temporalmente por actividad sospechosa.' });
      }
      // Señales que se ven en la propia petición (antes de procesarla)
      if (TRAMPAS.test(req.path)) anota(ip, 'trampa', PESO.trampa);
      const h = huelePayload(req.path) || huelePayload(req.query) || (req.body && typeof req.body === 'object' ? huelePayload(req.body) : null);
      if (h) {
        const r = anota(ip, `inyeccion:${h}`, PESO.inyeccion);
        if (r.vetado) return res.status(403).json({ error: 'Solicitud rechazada.' });
      }
      // Señales que dependen del resultado
      res.on('finish', () => {
        if (res.statusCode === 404 && req.path.startsWith('/api')) anota(ip, 'ruta404', PESO.ruta404);
        else if (res.statusCode === 404) anota(ip, 'ruta404', 1);
        if (res.statusCode === 401 || res.statusCode === 403) anota(ip, 'auth', PESO.auth);
        if (res.statusCode === 413) anota(ip, 'cuerpo', PESO.cuerpo);
      });
      next();
    };
  }

  // API para otras partes del sistema (login, detector de flood)
  const señal = (ip, tipo) => anota(ip, tipo, PESO[tipo] || 3);

  function estado() {
    const t = ahora();
    const activos = [...ips.entries()].filter(([, s]) => s.vetadoHasta > t)
      .map(([ip, s]) => ({ ip, hasta: new Date(s.vetadoHasta).toISOString(), vetos: s.vetos, razones: [...s.razones], golpes: s.golpes }))
      .sort((a, b) => b.golpes - a.golpes);
    const sospechosos = [...ips.entries()].filter(([, s]) => s.vetadoHasta <= t && s.exp > t && s.puntos > 0)
      .map(([ip, s]) => ({ ip, puntos: s.puntos, razones: [...s.razones] })).sort((a, b) => b.puntos - a.puntos).slice(0, 20);
    return { vetadasAhora: activos.length, totalBloqueados, umbral: UMBRAL, vetadas: activos.slice(0, 50), sospechosos, recientes: registro.slice(0, 30) };
  }

  function levantarVeto(ip) {
    const s = ips.get(ip);
    if (!s) return false;
    s.vetadoHasta = 0; s.puntos = 0; s.razones = new Set();
    return true;
  }

  return { middleware, señal, vetada, estado, levantarVeto, _anota: anota };
}

module.exports = { crearCentinela, esPrivada };
