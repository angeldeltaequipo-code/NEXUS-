/**
 * NEXUS-LPR — Enterprise License Plate Recognition Platform
 * Backend Engine: Node.js + Express + SQLite
 * Linares, Región del Maule, Chile
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const { leerConfig } = require('./lib/config');
const { abrir } = require('./lib/db');
const { crearAuth, sha256 } = require('./lib/auth');
const { analizar, normalizar } = require('./lib/plates');
const { crearNotificador } = require('./lib/notify');
const retencion = require('./lib/retention');
const respaldo = require('./lib/backup');
const geo = require('./lib/geo');
const { crearFederacion } = require('./lib/federacion');
const seg = require('./lib/seguridad');
const { registrarDrones } = require('./lib/drones');
const { crearMando } = require('./lib/mando');
const { registrarHogar } = require('./lib/hogar');
const { crearPrediccion } = require('./lib/prediccion');
const { crearCentinela } = require('./lib/centinela');
const { registrarExpedientes } = require('./lib/expediente');
const { registrarPanorama, registrarInforme } = require('./lib/panorama');
const { version } = require('./package.json');
const DEMO_TERRENO = 'nxu_demostracion-publica-visitante'; // solo existe en modo demostración

function crearApp(cfg, log = console) {
  const db = abrir(cfg.dbPath);
  fs.mkdirSync(cfg.fotosDir, { recursive: true });
  // Clave maestra → subclaves independientes por uso
  const maestra = seg.claveMaestra(cfg, log);
  const claves = { fotos: seg.derivar(maestra, 'fotos'), secretos: seg.derivar(maestra, 'secretos-2fa'), auditoria: seg.derivar(maestra, 'auditoria'), respaldos: seg.derivar(maestra, 'respaldos') };
  const bitacora = seg.crearBitacora(db, claves.auditoria);
  const auth = crearAuth(db, cfg, claves.secretos);
  const notificador = crearNotificador(cfg, log);
  const mando = crearMando({ db, notificador, prediccion: crearPrediccion(db), demo: Boolean(cfg.demo) });
  const centinela = crearCentinela({
    listaBlanca: (process.env.IP_CONFIABLES || '').split(',').map((x) => x.trim()).filter(Boolean),
    alHaberVeto: (ev) => { try { bitacora.registrar({ accion: 'CENTINELA_VETO', detalle: JSON.stringify(ev), ip: ev.ip }); } catch { /* */ } notificador.seguridad(`🛡️ Centinela bloqueó la IP ${ev.ip} (${ev.razones.join(', ')}).`); },
  });
  const federacion = crearFederacion(cfg, db, log);

  // Primer arranque: crear administrador si no hay usuarios
  if (db.prepare('SELECT COUNT(*) n FROM usuarios').get().n === 0) {
    const pass = cfg.adminPasswordInicial || auth.nuevoSecreto(18);
    const problema = seg.problemaPassword(pass, 'admin');
    if (problema && cfg.adminPasswordInicial) log.log(`[SEGURIDAD] ADVERTENCIA: ADMIN_PASSWORD es débil (${problema}). Cámbiela al ingresar.`);
    auth.crearUsuario('admin', pass, 'admin', null, { omitirPolitica: true });
    if (!cfg.adminPasswordInicial) {
      log.log('='.repeat(64));
      log.log('[NEXUS-LPR] Usuario administrador creado');
      log.log(`            usuario: admin   contraseña: ${pass}`);
      log.log('            Guárdela y cámbiela desde el panel de Usuarios.');
      log.log('='.repeat(64));
    }
  }

  // Bitácora encadenada con HMAC: alterar o borrar un registro rompe la cadena
  const auditar = (req, accion, detalle) => bitacora.registrar({
    usuario: req.usuario?.usuario || req.unidad?.id || req.dron?.id || req.camara?.id || req.nodo?.id || 'anónimo', accion, detalle, ip: req.ip,
  });

  const app = express();
  app.set('trust proxy', cfg.trustProxy); // Cloudflare Tunnel / proxy local (IP real y HTTPS)
  app.disable('x-powered-by');

  // Cabeceras de seguridad. Solo se permite contactar a los servidores de mapas configurados.
  const origenesMapa = cfg.mapaEnLinea
    ? [...new Set([cfg.mapaEstilo, cfg.mapaSatelite].map((u) => { try { return new URL(u.replace(/\{[a-z]\}/g, '0')).origin; } catch { return null; } }).filter(Boolean))].join(' ')
    : '';
  // El sitio público (nexuslpr.com, /sitio/…) muestra fotos de Linares alojadas en Wikimedia Commons.
  const FOTOS_SITIO = 'https://upload.wikimedia.org';
  const cspPara = (extra) => [
    "default-src 'self'", `img-src 'self' data: blob: ${origenesMapa} ${extra}`.trim(), "style-src 'self'", "script-src 'self'",
    `media-src 'self' ${extra}`.trim(),
    "worker-src 'self' blob:", `connect-src 'self' ${origenesMapa}`.trim(), "frame-ancestors 'none'",
    "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; ');
  const cspApp = cspPara('');
  const cspSitio = cspPara(FOTOS_SITIO);
  const esPaginaSitio = (req) => req.path === '/' || req.path.startsWith('/sitio/');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': esPaginaSitio(req) ? cspSitio : cspApp,
      // Solo la app de terreno puede pedir la ubicación del celular
      'Permissions-Policy': `camera=(), microphone=(), geolocation=(${req.path === '/terreno.html' ? 'self' : ''}), payment=(), usb=(), interest-cohort=()`,
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Permitted-Cross-Domain-Policies': 'none',
    });
    // HTTPS: el navegador no volverá a usar HTTP con este dominio durante 1 año
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    // Datos personales: nunca en la caché del navegador ni de proxies
    if (req.path.startsWith('/api/')) res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
    next();
  });

  // Protección CSRF: una acción con la sesión del navegador debe venir de esta misma página.
  // (Las cámaras y nodos usan claves en cabeceras, que un sitio ajeno no puede enviar.)
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('X-API-Key') || req.get('X-Node-Key')) return next();
    const sitio = req.get('Sec-Fetch-Site');
    const origen = req.get('Origin');
    let ajeno = sitio && !['same-origin', 'none'].includes(sitio);
    if (!ajeno && origen && origen !== 'null') { try { ajeno = new URL(origen).host !== req.get('host'); } catch { ajeno = true; } }
    if (ajeno || origen === 'null') return res.status(403).json({ error: 'Solicitud de origen no permitido' });
    next();
  });

  // Centinela: autodefensa activa (veta IPs atacantes). Va temprano para cortar antes de trabajar.
  app.use(centinela.middleware());

  // Límite de peticiones: por IP para personas; por credencial para cámaras y nodos
  app.use('/api/', seg.limitador({
    max: cfg.limitePeticionesMin ?? 600,
    clave: (req) => (req.get('X-API-Key') || req.get('X-Node-Key') ? null : req.ip),
  }));
  app.use('/api/', seg.limitador({
    max: 3000, mensaje: 'Demasiadas lecturas desde esta credencial',
    clave: (req) => { const k = req.get('X-API-Key') || req.get('X-Node-Key'); return k ? sha256(k).slice(0, 16) : null; },
  }));
  const limiteLoginIp = seg.limitador({ ventanaMs: 15 * 60e3, max: 30, mensaje: 'Demasiados intentos de ingreso. Espere 15 minutos.' });

  app.use(express.json({ limit: '32kb' }));
  // JSON malformado → 400 en vez de caída
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
    if (err.type === 'entity.too.large') { if (req.ip) centinela.señal(req.ip, 'cuerpo'); return res.status(413).json({ error: 'La solicitud es demasiado grande.' }); }
    next(err);
  });

  // Sitio público de la empresa en el dominio principal (nexuslpr.com); el sistema sigue en su subdominio
  const hostsSitio = new Set((process.env.SITIO_HOSTS || 'nexuslpr.com,www.nexuslpr.com').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
  const esSitio = (req) => hostsSitio.has(String(req.hostname || '').toLowerCase());
  // Buscadores: el sitio público se indexa; el sistema (y la demostración) no
  app.get('/robots.txt', (req, res) => res.type('text/plain').send(esSitio(req)
    ? `User-agent: *\nAllow: /$\nAllow: /sitio/\nAllow: /verificar.html\nDisallow: /\nSitemap: https://${req.hostname}/sitemap.xml\n`
    : 'User-agent: *\nDisallow: /\n'));
  app.get('/sitemap.xml', (req, res) => (esSitio(req)
    ? res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://${req.hostname}/</loc></url><url><loc>https://${req.hostname}/verificar.html</loc></url></urlset>`)
    : res.status(404).end()));
  // Sesión válida sin usar el middleware (para decidir qué HTML servir y evitar el parpadeo del panel antes del login).
  const sesionValida = (req) => {
    const token = auth.leerCookie(req);
    if (!token) return false;
    const fila = db.prepare('SELECT s.expira FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ? AND u.activo = 1').get(sha256(token));
    return Boolean(fila && fila.expira >= new Date().toISOString());
  };
  // El panel (app) solo se entrega con sesión; sin ella, redirige al login ANTES de dibujar nada.
  const servirApp = (req, res) => (sesionValida(req)
    ? res.sendFile(path.join(__dirname, 'public', 'index.html'))
    : res.redirect('/login.html'));
  app.get('/', (req, res) => (hostsSitio.has(String(req.hostname || '').toLowerCase())
    ? res.sendFile(path.join(__dirname, 'public', 'sitio', 'index.html')) : servirApp(req, res)));
  app.get('/index.html', (req, res) => servirApp(req, res));
  app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));
  // Motor de mapas servido desde el propio equipo (sin CDN)
  // Tipografía Barlow (inspirada en la señalética vial), servida desde este mismo servidor
  app.use('/vendor/fuentes', express.static(path.join(__dirname, 'node_modules/@fontsource'), { maxAge: '30d' }));
  app.use('/vendor/maplibre', express.static(path.join(path.dirname(require.resolve('maplibre-gl/package.json')), 'dist'), { maxAge: '7d' }));

  // ================================================================ público
  app.get('/api/salud', (req, res) => res.json({ ok: true, version, demo: cfg.demo, ...(cfg.demo ? { demoUsuario: 'demo', demoPassword: cfg.demoPassword } : {}) }));

  /** Estado público: solo agregados, sin dato sensible. Para que un municipio o un
   *  monitor de uptime (UptimeRobot, etc.) verifique que el servicio está operativo. */
  app.get('/estado.json', (req, res) => {
    let activas = 0, online = 0;
    try {
      const limite = new Date(Date.now() - cfg.camaraOfflineMin * 60e3).toISOString();
      activas = db.prepare('SELECT COUNT(*) n FROM camaras WHERE activa = 1').get().n;
      online = db.prepare('SELECT COUNT(*) n FROM camaras WHERE activa = 1 AND ultimo_contacto IS NOT NULL AND ultimo_contacto >= ?').get(limite).n;
    } catch { /* la BD puede estar iniciando */ }
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ servicio: 'NEXUS Security', operativo: true, version, ts: new Date().toISOString(), camaras: { activas, online } });
  });

  app.post('/api/login', limiteLoginIp, auth.limiteLogin, (req, res) => {
    const { usuario, password, codigo } = req.body || {};
    const r = auth.intentarLogin({ usuario, password, codigo, ip: req.ip });
    if (!r.ok) {
      if (r.requiere2fa && !r.codigoMalo) return res.status(401).json({ requiere2fa: true, error: 'Ingrese el código de su app de autenticación' });
      auth.registrarFallo(req.ip);
      centinela.señal(req.ip, 'auth');
      req.usuario = null;
      auditar(req, r.codigoMalo ? 'LOGIN_2FA_FALLIDO' : 'LOGIN_FALLIDO', { usuario: String(usuario || '').slice(0, 32), bloqueada: Boolean(r.bloqueada || r.bloqueadaAhora) });
      if (r.bloqueadaAhora) {
        auditar(req, 'CUENTA_BLOQUEADA', { usuario: r.u.usuario, hasta: r.hasta });
        notificador.seguridad(`🔒 Cuenta *${r.u.usuario}* bloqueada por intentos fallidos (IP ${req.ip}).`);
      }
      return res.status(401).json(r.codigoMalo
        ? { requiere2fa: true, error: 'Código incorrecto' }
        : { error: 'Usuario o contraseña incorrectos, o cuenta bloqueada temporalmente por intentos fallidos' });
    }
    const u = r.u;
    auth.limpiarFallos(req.ip);
    const { token, expira } = auth.iniciarSesion(u.id, { ip: req.ip, agente: req.get('User-Agent') });
    req.usuario = u;
    auditar(req, 'LOGIN', { factor: r.factor });
    if (r.factor === 'recuperacion') notificador.seguridad(`⚠️ *${u.usuario}* ingresó con un código de recuperación (IP ${req.ip}).`);
    else if (u.rol === 'admin' && r.ipNueva) notificador.seguridad(`👤 Ingreso de administrador *${u.usuario}* desde una IP nueva: ${req.ip}`);
    res.set('Set-Cookie', auth.cookieHeader(token, expira, req.secure));
    res.json({ usuario: u.usuario, rol: u.rol, comuna: u.comuna || null, configurar2fa: Boolean(cfg.exigir2faAdmin && u.rol === 'admin' && !u.totp_activo) });
  });

  app.post('/api/logout', (req, res) => {
    auth.cerrarSesion(auth.leerCookie(req));
    res.set('Set-Cookie', auth.cookieHeader('', 0, req.secure));
    res.json({ ok: true });
  });

  /** Portal de transparencia: cifras agregadas, sin patentes ni datos personales */
  const ACCIONES_BUSQUEDA = ['HISTORIAL_CONSULTA', 'HISTORIAL_EXPORTAR', 'RASTREO_PATENTE', 'BUSQUEDA', 'BUSQUEDA_LUGARES', 'BUSQUEDA_CONVOY', 'FOTO_VER'];
  let cacheTransparencia = { t: 0, datos: null };
  app.get('/api/transparencia', (req, res) => {
    if (Date.now() - cacheTransparencia.t < 5 * 60e3 && cacheTransparencia.datos) return res.json(cacheTransparencia.datos);
    const d30 = new Date(Date.now() - 30 * 86400e3).toISOString();
    const lect = db.prepare('SELECT COUNT(*) total, SUM(CASE WHEN nivel IS NOT NULL THEN 1 ELSE 0 END) alertas FROM eventos WHERE timestamp >= ?').get(d30);
    const ph = ACCIONES_BUSQUEDA.map(() => '?').join(',');
    const busq = db.prepare(`SELECT accion, COUNT(*) n FROM auditoria WHERE ts >= ? AND accion IN (${ph}) GROUP BY accion`).all(d30, ...ACCIONES_BUSQUEDA);
    const porMes = db.prepare(`SELECT substr(ts, 1, 7) mes, COUNT(*) n FROM auditoria WHERE accion IN (${ph}) AND ts >= ? GROUP BY 1 ORDER BY 1`)
      .all(...ACCIONES_BUSQUEDA, new Date(Date.now() - 365 * 86400e3).toISOString());
    const datos = {
      organizacion: cfg.nodoNombre,
      actualizado: new Date().toISOString(),
      camaras: db.prepare('SELECT COUNT(*) n FROM camaras WHERE activa = 1').get().n,
      comunas: db.prepare('SELECT COUNT(DISTINCT comuna) n FROM camaras WHERE activa = 1 AND comuna IS NOT NULL').get().n,
      lecturas30d: lect.total || 0,
      alertas30d: lect.alertas || 0,
      busquedas30d: busq.reduce((s, b) => s + b.n, 0),
      busquedasPorTipo: Object.fromEntries(busq.map((b) => [b.accion, b.n])),
      busquedasPorMes: porMes,
      encargosVigentes: db.prepare("SELECT COUNT(*) n FROM hotlist WHERE vence IS NULL OR vence >= date('now')").get().n,
      usuariosActivos: db.prepare('SELECT COUNT(*) n FROM usuarios WHERE activo = 1').get().n,
      politica: {
        retencionLecturasDias: cfg.retentionDays, retencionAlertasDias: cfg.alertRetentionDays,
        fotosDeTodasLasLecturas: cfg.fotosTodas, retencionFotosDias: cfg.fotosTodas ? cfg.fotosDias : null,
        motivoObligatorio: cfg.exigirMotivo, auditoria: true,
        noSeRecolecta: ['Reconocimiento facial', 'Video continuo', 'Audio', 'Datos de tránsito normal hacia otras instituciones'],
      },
    };
    cacheTransparencia = { t: Date.now(), datos };
    res.json(datos);
  });

  // ============================================================== cámaras
  const formatoConfianza = (c) => {
    if (c == null || c === '') return 'N/D';
    const n = parseFloat(String(c).replace('%', ''));
    if (isNaN(n)) return 'N/D';
    return `${(n <= 1 ? n * 100 : n).toFixed(1)}%`;
  };

  /** Hora de captura enviada por el edge (cola offline): solo últimas 24 h, nunca futura */
  const horaCaptura = (valor) => {
    const cap = Date.parse(valor);
    const ahora = Date.now();
    // Un nodo puede entregar tarde lo que guardó sin conexión: hasta 24 h (8 días en la demostración, que carga una semana de historia)
    const maxH = cfg.demo ? 192 : 24;
    return !isNaN(cap) && cap <= ahora + 60e3 && cap >= ahora - maxH * 3600e3
      ? new Date(Math.min(cap, ahora)).toISOString() : new Date(ahora).toISOString();
  };

  /**
   * Flujo único de una lectura (local o recibida de un nodo federado):
   * cruce con hotlist → detección de clonación → registro → aviso → reenvío al hub.
   */
  function procesarLectura({ patente, lecturaCruda, confianza, ts, cam, nodo = null, alertaNodo = null, color = null }) {
    const hit = db.prepare("SELECT * FROM hotlist WHERE patente = ? AND (vence IS NULL OR vence >= date('now'))").get(patente);

    // Clonación: misma patente en otro lugar, imposible de alcanzar en ese tiempo
    let clon = null, clonRef = null;
    if (geo.coordValida(cam.lat, cam.lng)) {
      const ventana = geo.VENTANA_H * 3600e3, t = Date.parse(ts);
      const previas = db.prepare(`SELECT * FROM eventos WHERE patente = ? AND lat IS NOT NULL
        AND timestamp BETWEEN ? AND ? ORDER BY timestamp DESC LIMIT 50`)
        .all(patente, new Date(t - ventana).toISOString(), new Date(t + ventana).toISOString());
      for (const prev of previas) {
        const r = geo.evaluarClonacion(prev, { lat: cam.lat, lng: cam.lng, timestamp: ts });
        if (r && (!clon || r.kmh > clon.kmh)) { clon = r; clonRef = prev; }
      }
    }

    let estado = 'ACCESO AUTORIZADO', nivel = null, tipo = null, motivo = null;
    if (hit) {
      estado = `LISTA NEGRA: ${hit.motivo}`; nivel = hit.nivel; tipo = 'HOTLIST'; motivo = hit.motivo;
    } else if (alertaNodo && ['CRITICA', 'PRECAUCION'].includes(alertaNodo.nivel)) {
      estado = String(alertaNodo.estado || 'ALERTA DE RED').slice(0, 200); nivel = alertaNodo.nivel;
      tipo = alertaNodo.tipo_alerta === 'CLONACION' ? 'CLONACION' : 'HOTLIST';
      motivo = estado.replace(/^[^:]+:\s*/, '');
    } else if (clon) {
      const lugar = clonRef.comuna || clonRef.pasaje || 'otra cámara';
      motivo = `vista en ${lugar} hace ${clon.minutos} min, a ${clon.km} km (~${clon.kmh} km/h)`;
      estado = `POSIBLE CLONACIÓN: ${motivo}`; nivel = 'CRITICA'; tipo = 'CLONACION';
    }

    const info = db.prepare(`
      INSERT INTO eventos (pasaje, patente, estado, nivel, confianza, camara, timestamp, lectura_cruda,
                           region, comuna, lat, lng, tipo_alerta, nodo, color)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(cam.ubicacion, patente, estado, nivel, confianza, cam.id, ts, lecturaCruda || null,
      cam.region || null, cam.comuna || null, cam.lat ?? null, cam.lng ?? null, tipo, nodo,
      geo.COLORES.includes(color) ? color : null);

    if (nivel) {
      notificador.alerta({ patente, motivo: tipo === 'CLONACION' ? `Posible clonación: ${motivo}` : motivo,
        nivel, camara: cam.id, ubicacion: [cam.ubicacion, cam.comuna].filter(Boolean).join(', '), timestamp: ts });
      try { mando.desdeAlertaPatente({ patente, motivo, nivel, tipo, cam, ts }); } catch (e) { log.error(`[MANDO] ${e.message}`); }
      // Solo alertas generadas aquí suben al hub (evita bucles). Nunca lecturas normales.
      if (!nodo && federacion.activo) {
        federacion.enviarAlerta({
          patente, estado, nivel, tipo_alerta: tipo, confianza, timestamp: ts, color,
          camara: { id: cam.id, nombre: cam.nombre, ubicacion: cam.ubicacion, region: cam.region, comuna: cam.comuna, lat: cam.lat, lng: cam.lng },
        });
      }
    }
    return { id: info.lastInsertRowid, estado, nivel, tipo, alerta: Boolean(nivel) };
  }

  /** POST /api/alerta — Ingesta lectura OCR de una cámara de este servidor */
  app.post('/api/alerta', auth.requiereCamara, (req, res) => {
    const body = req.body || {};
    const lectura = typeof body.patente === 'string' ? body.patente : '';
    const a = analizar(lectura);
    if (!a) {
      return res.status(422).json({ error: 'Parámetro "patente" faltante o no corresponde a una patente chilena', lectura });
    }
    const r = procesarLectura({
      patente: a.patente, lecturaCruda: lectura.slice(0, 32), confianza: formatoConfianza(body.confianza),
      ts: horaCaptura(body.capturado), cam: req.camara, color: body.color,
    });
    res.status(201).json({
      id: r.id, patente: a.patente, estado: r.estado, alerta: r.alerta, nivel: r.nivel, tipo: r.tipo, corregida: a.corregida,
      pedir_foto: r.alerta || cfg.fotosTodas, // el nodo sube la foto solo si se la piden
    });
  });

  /** Latido de la cámara, con telemetría opcional del nodo (batería, solar, enlace Starlink…) */
  const CAMPOS_TELEMETRIA = {
    bateria_pct: [0, 100], solar_w: [0, 5000], consumo_w: [0, 5000], latencia_ms: [0, 60000],
    bajada_mbps: [0, 10000], subida_mbps: [0, 10000], temp_c: [-50, 120], cpu_pct: [0, 100], disco_pct: [0, 100],
  };
  app.post('/api/heartbeat', auth.requiereCamara, (req, res) => {
    const t = (req.body && req.body.telemetria) || null;
    if (t && typeof t === 'object') {
      const limpia = {};
      for (const [k, [min, max]] of Object.entries(CAMPOS_TELEMETRIA)) {
        const v = Number(t[k]);
        if (t[k] != null && Number.isFinite(v) && v >= min && v <= max) limpia[k] = Math.round(v * 10) / 10;
      }
      if (typeof t.enlace === 'string') limpia.enlace = t.enlace.slice(0, 20);
      if (typeof t.cargando === 'boolean') limpia.cargando = t.cargando;
      db.prepare('UPDATE camaras SET telemetria = ?, telemetria_ts = ? WHERE id = ?')
        .run(JSON.stringify(limpia), new Date().toISOString(), req.camara.id);
    }
    res.json({ ok: true, camara: req.camara.id, hora: new Date().toISOString() });
  });

  // ============================================ adaptadores de cámaras reales
  // Las cámaras ANPR comerciales (Plate Recognizer, Hikvision) envían su propio
  // formato de webhook. Estos adaptadores lo traducen al flujo interno de NEXUS
  // sin que el cliente tenga que programar nada en la cámara.

  /** Resuelve la cámara por su API key (header X-API-Key o ?key= en la URL). */
  function camaraPorKey(key) {
    if (!key) return null;
    const cam = db.prepare('SELECT * FROM camaras WHERE api_key_hash = ? AND activa = 1').get(sha256(String(key)));
    if (cam) db.prepare('UPDATE camaras SET ultimo_contacto = ? WHERE id = ?').run(new Date().toISOString(), cam.id);
    return cam || null;
  }

  /** Plate Recognizer Stream — webhook JSON. Config: Webhook target con URL
   *  https://<host>/api/webhook/platerecognizer?key=<API_KEY_DE_LA_CAMARA> */
  app.post('/api/webhook/platerecognizer', (req, res) => {
    const cam = camaraPorKey(req.get('X-API-Key') || req.query.key);
    if (!cam) return res.status(401).json({ error: 'API key inválida (use X-API-Key o ?key=)' });
    let data = req.body || {};
    if (typeof data.json === 'string') { try { data = JSON.parse(data.json); } catch { /* se ignora */ } }
    const d = (data && typeof data.data === 'object') ? data.data : data;
    const results = Array.isArray(d.results) ? d.results : [];
    if (!results.length) return res.status(422).json({ error: 'El webhook no trae resultados de patente' });
    const lecturas = [];
    for (const r of results.slice(0, 10)) {
      const a = analizar(typeof r.plate === 'string' ? r.plate : '');
      if (!a) continue;
      const color = (r.vehicle && typeof r.vehicle.color === 'string') ? r.vehicle.color : (typeof r.color === 'string' ? r.color : null);
      const pr = procesarLectura({
        patente: a.patente, lecturaCruda: String(r.plate || '').slice(0, 32),
        confianza: formatoConfianza(r.score), ts: horaCaptura(d.timestamp || r.timestamp), cam, color,
      });
      lecturas.push({ id: pr.id, patente: a.patente, estado: pr.estado, nivel: pr.nivel, alerta: pr.alerta });
    }
    if (!lecturas.length) return res.status(422).json({ error: 'Ninguna lectura correspondió a una patente chilena' });
    res.status(201).json({ ok: true, camara: cam.id, lecturas });
  });

  /** Hikvision ISAPI — evento de "HTTP Listening" (ANPR). Acepta JSON o XML.
   *  URL del listener: https://<host>/api/webhook/hikvision?key=<API_KEY> */
  const extraerPatenteHik = (body, texto) => {
    const b = body || {};
    const cand = b?.ANPR?.licensePlate || b?.Plate?.plateNumber || b?.plateNumber
      || b?.AccessControllerEvent?.cardNo || b?.licensePlate;
    if (typeof cand === 'string' && cand.trim()) return cand;
    if (typeof texto === 'string') {
      const m = texto.match(/<(?:licensePlate|plateNumber)>\s*([^<]+?)\s*<\/(?:licensePlate|plateNumber)>/i);
      if (m) return m[1];
    }
    return '';
  };
  app.post('/api/webhook/hikvision',
    express.text({ type: ['application/xml', 'text/xml', 'text/plain', 'application/octet-stream'], limit: '64kb' }),
    (req, res) => {
      const cam = camaraPorKey(req.get('X-API-Key') || req.query.key);
      if (!cam) return res.status(401).json({ error: 'API key inválida (use X-API-Key o ?key=)' });
      const texto = typeof req.body === 'string' ? req.body : '';
      const bodyObj = (req.body && typeof req.body === 'object') ? req.body : {};
      const cruda = extraerPatenteHik(bodyObj, texto);
      const a = analizar(cruda);
      if (!a) return res.status(422).json({ error: 'No se encontró una patente chilena en el evento', lectura: String(cruda).slice(0, 32) });
      const conf = bodyObj?.ANPR?.confidenceLevel ?? bodyObj?.confidenceLevel;
      const pr = procesarLectura({
        patente: a.patente, lecturaCruda: String(cruda).slice(0, 32),
        confianza: formatoConfianza(conf), ts: horaCaptura(bodyObj?.dateTime || bodyObj?.ANPR?.captureTime), cam,
      });
      res.status(201).json({ ok: true, camara: cam.id, id: pr.id, patente: a.patente, estado: pr.estado, nivel: pr.nivel, alerta: pr.alerta });
    });

  // ======================================================== federación (hub)
  /** Un nodo comunal reporta una alerta (solo alertas, nunca tránsito normal) */
  app.post('/api/federacion/eventos', auth.requiereNodo, (req, res) => {
    const b = req.body || {};
    const a = analizar(typeof b.patente === 'string' ? b.patente : '', { corregirOCR: false });
    if (!a || !['CRITICA', 'PRECAUCION'].includes(b.nivel)) return res.status(422).json({ error: 'Evento federado inválido' });
    const c = b.camara || {};
    const lat = Number(c.lat), lng = Number(c.lng);
    const cam = {
      id: `${req.nodo.id}/${String(c.id || 'CAM').slice(0, 32)}`, nombre: String(c.nombre || '').slice(0, 60),
      ubicacion: String(c.ubicacion || req.nodo.nombre).slice(0, 80),
      region: String(c.region || req.nodo.region || '').slice(0, 40) || null,
      comuna: String(c.comuna || req.nodo.comuna || '').slice(0, 60) || null,
      lat: geo.coordValida(lat, lng) ? lat : null, lng: geo.coordValida(lat, lng) ? lng : null,
    };
    const r = procesarLectura({
      patente: a.patente, confianza: formatoConfianza(b.confianza), ts: horaCaptura(b.timestamp),
      cam, nodo: req.nodo.id, alertaNodo: { estado: b.estado, nivel: b.nivel, tipo_alerta: b.tipo_alerta }, color: b.color,
    });
    res.status(201).json({ id: r.id, estado: r.estado });
  });

  /** Hotlist nacional que los nodos descargan (solo encargos creados en este hub) */
  app.get('/api/federacion/hotlist', auth.requiereNodo, (req, res) => {
    res.json(db.prepare(`SELECT patente, motivo, nivel, vence FROM hotlist
      WHERE origen = 'local' AND (vence IS NULL OR vence >= date('now'))`).all());
  });

  /** Foto de evidencia: solo para alertas, de la misma cámara, dentro de 10 min */
  app.put('/api/eventos/:id/foto', auth.requiereCamara,
    express.raw({ type: ['image/jpeg', 'image/jpg'], limit: '3mb' }), (req, res) => {
      const ev = db.prepare('SELECT * FROM eventos WHERE id = ?').get(Number(req.params.id));
      if (!ev || ev.camara !== req.camara.id) return res.status(404).json({ error: 'Evento no encontrado' });
      if (!ev.nivel && !cfg.fotosTodas) return res.status(409).json({ error: 'Solo se guardan fotos de alertas (minimización de datos)' });
      if (Date.now() - Date.parse(ev.timestamp) > 10 * 60e3) return res.status(409).json({ error: 'Plazo vencido' });
      if (!Buffer.isBuffer(req.body) || req.body.length < 100 || req.body[0] !== 0xff || req.body[1] !== 0xd8) {
        return res.status(400).json({ error: 'Se espera una imagen JPEG' });
      }
      const archivo = `ev-${ev.id}.jpg`;
      fs.writeFileSync(path.join(cfg.fotosDir, archivo), seg.cifrar(claves.fotos, req.body), { mode: 0o600 }); // cifrada en disco
      db.prepare('UPDATE eventos SET foto = ? WHERE id = ?').run(archivo, ev.id);
      res.status(201).json({ ok: true });
    });

  // ========================================================= operadores
  const sesion = auth.requiereSesion();
  const soloAdmin = auth.requiereSesion('admin');
  /** En la demostración pública, el usuario "demo" no puede alterar lo que ven los demás visitantes */
  const noEnDemo = (req, res, next) => (cfg.demo && req.usuario.usuario === 'demo'
    ? res.status(403).json({ error: 'No disponible en la demostración' }) : next());
  /** Administración de toda la red: admin sin comuna asignada */
  const soloAdminNacional = (req, res, next) => soloAdmin(req, res, () => {
    if (req.usuario.comuna) return res.status(403).json({ error: 'Requiere administrador de alcance nacional' });
    next();
  });
  /**
   * Motivo obligatorio en búsquedas de datos personales (como exige Flock):
   * N° de causa, parte o denuncia. Queda en la auditoría junto a la búsqueda.
   */
  const conMotivo = (req, res, next) => {
    const m = String((req.body && req.body.motivo) || req.query.motivo || '').trim().slice(0, 120);
    if (cfg.exigirMotivo && m.length < 4) {
      return res.status(400).json({ error: 'Indique el motivo de la búsqueda (N° de causa, parte o denuncia)' });
    }
    req.motivo = m || null;
    next();
  };
  /** Usuarios asignados a una comuna solo ven datos de su comuna */
  const alcance = (req, col = 'comuna') => (req.usuario.comuna
    ? { sql: `${col} = ?`, args: [req.usuario.comuna] } : { sql: '1=1', args: [] });

  app.get('/api/yo', sesion, (req, res) => res.json(req.usuario));

  // ---- seguridad de la propia cuenta: 2FA y sesiones
  app.get('/api/yo/seguridad', sesion, (req, res) => {
    res.json({ ...auth.estadoSeguridad(req.usuario.id), sesiones: auth.sesionesDe(req.usuario.id, req.sessionToken), inactividadMin: cfg.sesionInactividadMin ?? 30 });
  });
  app.post('/api/yo/2fa/iniciar', sesion, noEnDemo, async (req, res) => {
    if (!auth.verificar(req.usuario.usuario, (req.body || {}).password)) return res.status(400).json({ error: 'Contraseña incorrecta' });
    const { secreto, uri } = auth.iniciar2fa(req.usuario.id, req.usuario.usuario);
    const svg = await require('qrcode').toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.json({ secreto, qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` });
  });
  app.post('/api/yo/2fa/activar', sesion, noEnDemo, (req, res) => {
    try {
      const codigos = auth.activar2fa(req.usuario.id, String((req.body || {}).codigo || '').replace(/\s/g, ''));
      auth.revocarOtras(req.usuario.id, req.sessionToken);
      auditar(req, '2FA_ACTIVAR');
      res.json({ ok: true, codigosRecuperacion: codigos });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/yo/2fa/desactivar', sesion, noEnDemo, (req, res) => {
    const est = auth.estadoSeguridad(req.usuario.id);
    if (est.dosFactoresObligatorio) return res.status(400).json({ error: 'La verificación en dos pasos es obligatoria para administradores' });
    const { password, codigo } = req.body || {};
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(req.usuario.id);
    if (!auth.verificar(req.usuario.usuario, password) || !u.totp_activo || !auth.validarSegundoFactor(u, codigo)) {
      return res.status(400).json({ error: 'Contraseña o código incorrectos' });
    }
    auth.desactivar2fa(req.usuario.id);
    auditar(req, '2FA_DESACTIVAR');
    res.json({ ok: true });
  });
  app.delete('/api/yo/sesiones/:id', sesion, (req, res) => {
    const n = auth.revocarSesion(req.usuario.id, Number(req.params.id));
    if (!n) return res.status(404).json({ error: 'Sesión no encontrada' });
    auditar(req, 'SESION_REVOCAR', { sesion: Number(req.params.id) });
    res.json({ ok: true });
  });
  app.post('/api/yo/sesiones/cerrar-otras', sesion, noEnDemo, (req, res) => {
    const n = auth.revocarOtras(req.usuario.id, req.sessionToken);
    auditar(req, 'SESIONES_CERRAR_OTRAS', { cerradas: n });
    res.json({ ok: true, cerradas: n });
  });

  const filaEvento = (e) => ({
    id: e.id, pasaje: e.pasaje, patente: e.patente, estado: e.estado, nivel: e.nivel,
    confianza: e.confianza, camara: e.camara, timestamp: e.timestamp, foto: Boolean(e.foto),
    region: e.region, comuna: e.comuna, lat: e.lat, lng: e.lng, tipo_alerta: e.tipo_alerta, nodo: e.nodo, color: e.color,
  });

  /** GET /api/eventos — Últimos 50 eventos (o desde un id) */
  app.get('/api/eventos', sesion, (req, res) => {
    const limite = Math.min(Number(req.query.limit) || 50, 200);
    const al = alcance(req);
    // Lo más reciente según la hora de captura (una lectura entregada tarde no salta al inicio del feed)
    const desde = new Date(Date.now() - 6 * 3600e3).toISOString();
    let rows = db.prepare(`SELECT * FROM eventos WHERE timestamp >= ? AND ${al.sql} ORDER BY timestamp DESC LIMIT ?`).all(desde, ...al.args, limite);
    if (!rows.length) rows = db.prepare(`SELECT * FROM eventos WHERE ${al.sql} ORDER BY timestamp DESC LIMIT ?`).all(...al.args, limite);
    res.json(rows.map(filaEvento));
  });

  app.get('/api/resumen', sesion, (req, res) => {
    const desde = new Date(Date.now() - 24 * 3600e3).toISOString();
    const r = db.prepare(`
      SELECT COUNT(*) lecturas,
             SUM(CASE WHEN nivel IS NOT NULL THEN 1 ELSE 0 END) alertas,
             AVG(CAST(REPLACE(confianza, '%', '') AS REAL)) confianza
      FROM eventos WHERE timestamp >= ? AND ${alcance(req).sql}`).get(desde, ...alcance(req).args);
    const hotlist = db.prepare("SELECT COUNT(*) n FROM hotlist WHERE vence IS NULL OR vence >= date('now')").get().n;
    const limiteOnline = new Date(Date.now() - cfg.camaraOfflineMin * 60e3).toISOString();
    const al = alcance(req);
    const cams = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN ultimo_contacto >= ? THEN 1 ELSE 0 END) online FROM camaras WHERE activa = 1 AND ${al.sql}`).get(limiteOnline, ...al.args);
    const comunas = db.prepare(`SELECT COUNT(DISTINCT comuna) n FROM camaras WHERE activa = 1 AND comuna IS NOT NULL AND ${al.sql}`).get(...al.args).n;
    res.json({
      lecturas24h: r.lecturas || 0, alertas24h: r.alertas || 0,
      confianzaPromedio: r.confianza ? Number(r.confianza.toFixed(1)) : null,
      hotlist, camarasOnline: cams.online || 0, camarasTotal: cams.total || 0, comunas,
    });
  });

  // ---- hotlist
  app.get('/api/hotlist', sesion, (req, res) => {
    res.json(db.prepare("SELECT * FROM hotlist WHERE vence IS NULL OR vence >= date('now') ORDER BY id DESC").all());
  });

  // ---- Laboratorio de agentes: consultas auditadas que devuelven un caso ya sintetizado.
  // Determinista y trazable (cada corrida queda en bitácora): apto como evidencia (Ley 21.719).
  const kmEntre = (a, b) => { // haversine, km
    const R = 6371, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  };

  // Ejecuta una misión y devuelve el caso. comunaUsuario (si el operador es comunal) tiene prioridad.
  function ejecutarMision({ comunaUsuario, mision, comuna, horas }) {
    const km = kmEntre;
    horas = Math.min(Math.max(Number(horas) || 24, 1), 168);
    const comunaFiltro = comunaUsuario || (typeof comuna === 'string' && comuna.trim() ? comuna.trim().slice(0, 80) : null);
    const ambito = comunaFiltro || 'toda la red';
    const desde = new Date(Date.now() - horas * 3600e3).toISOString();
    let out;

    if (mision === 'encargos_comuna') {
      const where = ['e.timestamp >= ?', "(h.vence IS NULL OR h.vence >= date('now'))"];
      const args = [desde];
      if (comunaFiltro) { where.push('e.comuna = ?'); args.push(comunaFiltro); }
      const rows = db.prepare(`SELECT e.patente, e.camara, e.comuna, e.timestamp, h.motivo, h.nivel
        FROM eventos e JOIN hotlist h ON h.patente = e.patente
        WHERE ${where.join(' AND ')} ORDER BY e.timestamp DESC LIMIT 400`).all(...args);
      const vistos = new Map();
      for (const r of rows) if (!vistos.has(r.patente)) vistos.set(r.patente, r); // la más reciente por patente
      const items = [...vistos.values()].map((r) => ({
        patente: r.patente, motivo: r.motivo, nivel: r.nivel,
        detalle: `${r.camara} · ${r.comuna || '—'}`, timestamp: r.timestamp,
      }));
      const criticas = items.filter((i) => i.nivel === 'CRITICA').length;
      out = {
        titulo: `Vehículos con encargo vigente en ${ambito}`,
        nivel: criticas ? 'alta' : (items.length ? 'media' : 'baja'),
        resumen: items.length
          ? `${items.length} vehículo(s) con encargo vigente vistos en ${ambito} en las últimas ${horas} h${criticas ? `, ${criticas} crítico(s)` : ''}.`
          : `Sin vehículos con encargo vigente en ${ambito} en las últimas ${horas} h.`,
        recomendacion: criticas ? 'Emitir expediente y alertar a Carabineros.' : 'Vigilancia dirigida en el sector.',
        items,
      };
    } else if (mision === 'clonacion') {
      const where = ['timestamp >= ?', 'lat IS NOT NULL', 'lng IS NOT NULL'];
      const args = [new Date(Date.now() - Math.min(horas, 48) * 3600e3).toISOString()];
      if (comunaFiltro) { where.push('comuna = ?'); args.push(comunaFiltro); }
      const rows = db.prepare(`SELECT patente, camara, comuna, timestamp, lat, lng FROM eventos
        WHERE ${where.join(' AND ')} ORDER BY patente, timestamp`).all(...args);
      const porPatente = new Map();
      for (const r of rows) { if (!porPatente.has(r.patente)) porPatente.set(r.patente, []); porPatente.get(r.patente).push(r); }
      const items = [];
      for (const [patente, ev] of porPatente) {
        for (let i = 1; i < ev.length; i++) {
          const a = ev[i - 1], b = ev[i];
          const dt = (Date.parse(b.timestamp) - Date.parse(a.timestamp)) / 3600e3; // h
          if (dt <= 0) continue;
          const d = km(a, b);
          const vel = d / dt;
          if (d > 15 && vel > 160) { // salto físicamente imposible
            items.push({ patente, nivel: 'CRITICA',
              detalle: `${Math.round(d)} km en ${Math.round(dt * 60)} min (${Math.round(vel)} km/h)`,
              timestamp: b.timestamp });
            break;
          }
        }
      }
      out = {
        titulo: `Posible clonación de patente en ${ambito}`,
        nivel: items.length ? 'alta' : 'baja',
        resumen: items.length
          ? `${items.length} patente(s) leídas en puntos a velocidad imposible — alta probabilidad de clonación.`
          : `Sin indicios de clonación en ${ambito} en las últimas ${Math.min(horas, 48)} h.`,
        recomendacion: 'Verificar inscripción del vehículo original y seguir el duplicado.',
        items,
      };
    } else if (mision === 'red') {
      const cams = (comunaFiltro
        ? db.prepare('SELECT * FROM camaras WHERE activa = 1 AND comuna = ?').all(comunaFiltro)
        : db.prepare('SELECT * FROM camaras WHERE activa = 1').all()).map(filaCamara);
      const items = cams.filter((c) => !c.online || c.bateria_baja).map((c) => ({
        patente: c.id, nivel: !c.online ? 'CRITICA' : 'PRECAUCION',
        detalle: `${c.nombre} · ${c.comuna || '—'} · ${!c.online ? 'sin señal' : `batería ${c.telemetria?.bateria_pct ?? '?'}%`}`,
        timestamp: c.ultimo_contacto,
      }));
      out = {
        titulo: `Estado de la red en ${ambito}`,
        nivel: items.some((i) => i.nivel === 'CRITICA') ? 'alta' : (items.length ? 'media' : 'baja'),
        resumen: items.length
          ? `${items.length} cámara(s) requieren atención en ${ambito}: ${items.filter((i) => i.nivel === 'CRITICA').length} sin señal.`
          : `Red operativa en ${ambito}: sin cámaras caídas ni batería baja.`,
        recomendacion: 'Enviar técnico a las cámaras sin señal; revisar puntos ciegos.',
        items,
      };
    } else {
      const e = new Error('Misión no reconocida'); e.code = 400; throw e;
    }

    return { mision, comuna: ambito, horas, generado: new Date().toISOString(), ...out };
  }

  // Consulta ad-hoc (sin guardar)
  app.post('/api/agentes/consulta', sesion, (req, res) => {
    try {
      const b = req.body || {};
      const data = ejecutarMision({ comunaUsuario: req.usuario.comuna, mision: b.mision, comuna: b.comuna, horas: b.horas });
      auditar(req, 'AGENTE_CONSULTA', { mision: data.mision, comuna: data.comuna, horas: data.horas, resultados: data.items.length });
      res.json(data);
    } catch (e) { res.status(e.code === 400 ? 400 : 500).json({ error: e.message }); }
  });

  // CRUD de agentes guardados (compartidos entre operadores)
  app.get('/api/agentes', sesion, (req, res) => {
    const rows = db.prepare('SELECT * FROM agentes ORDER BY id DESC').all();
    res.json(rows.map((a) => ({
      id: a.id, nombre: a.nombre, mision: a.mision, comuna: a.comuna, horas: a.horas, cadencia: a.cadencia,
      creado_por: a.creado_por, creado: a.creado, ultima_corrida: a.ultima_corrida,
      ultimo_resultado: a.ultimo_resultado ? JSON.parse(a.ultimo_resultado) : null,
    })));
  });
  app.post('/api/agentes', sesion, (req, res) => {
    const b = req.body || {};
    const nombre = String(b.nombre || '').trim().slice(0, 40) || 'SIN NOMBRE';
    const mision = String(b.mision || '').trim();
    if (!['encargos_comuna', 'clonacion', 'red'].includes(mision)) return res.status(400).json({ error: 'Misión inválida' });
    const comuna = typeof b.comuna === 'string' && b.comuna.trim() ? b.comuna.trim().slice(0, 80) : null;
    const horas = Math.min(Math.max(Number(b.horas) || 24, 1), 168);
    const cadencia = ['manual', '6h', 'diario'].includes(b.cadencia) ? b.cadencia : 'manual';
    const info = db.prepare('INSERT INTO agentes (nombre,mision,comuna,horas,cadencia,creado_por) VALUES (?,?,?,?,?,?)')
      .run(nombre, mision, comuna, horas, cadencia, req.usuario.usuario);
    auditar(req, 'AGENTE_CREAR', { id: info.lastInsertRowid, nombre, mision, comuna: comuna || 'toda la red', cadencia });
    res.status(201).json({ id: info.lastInsertRowid, nombre, mision, comuna, horas, cadencia, creado_por: req.usuario.usuario, ultima_corrida: null, ultimo_resultado: null });
  });
  app.delete('/api/agentes/:id', sesion, (req, res) => {
    db.prepare('DELETE FROM agentes WHERE id = ?').run(req.params.id);
    auditar(req, 'AGENTE_ELIMINAR', { id: req.params.id });
    res.json({ ok: true });
  });
  app.post('/api/agentes/:id/ejecutar', sesion, (req, res) => {
    const a = db.prepare('SELECT * FROM agentes WHERE id = ?').get(req.params.id);
    if (!a) return res.status(404).json({ error: 'Agente no encontrado' });
    try {
      const data = ejecutarMision({ comunaUsuario: req.usuario.comuna, mision: a.mision, comuna: a.comuna, horas: a.horas });
      db.prepare('UPDATE agentes SET ultima_corrida = ?, ultimo_resultado = ? WHERE id = ?').run(data.generado, JSON.stringify(data), a.id);
      auditar(req, 'AGENTE_EJECUTAR', { id: a.id, nombre: a.nombre, resultados: data.items.length });
      res.json(data);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Scheduler: corre los agentes programados cuando vencen y cachea el último caso.
  const VENCE = { '6h': 6 * 3600e3, diario: 24 * 3600e3 };
  function correrAgentesProgramados() {
    try {
      const ags = db.prepare("SELECT * FROM agentes WHERE cadencia IN ('6h','diario')").all();
      for (const a of ags) {
        const venc = VENCE[a.cadencia];
        if (a.ultima_corrida && (Date.now() - Date.parse(a.ultima_corrida)) < venc) continue;
        try {
          const data = ejecutarMision({ comunaUsuario: null, mision: a.mision, comuna: a.comuna, horas: a.horas });
          db.prepare('UPDATE agentes SET ultima_corrida = ?, ultimo_resultado = ? WHERE id = ?').run(data.generado, JSON.stringify(data), a.id);
          bitacora.registrar({ usuario: 'sistema', accion: 'AGENTE_PROGRAMADO', detalle: { id: a.id, nombre: a.nombre, resultados: data.items.length }, ip: null });
        } catch (_) { /* una misión que falla no frena a las demás */ }
      }
    } catch (_) { /* tabla aún no lista */ }
  }
  setInterval(correrAgentesProgramados, 5 * 60e3).unref?.();
  setTimeout(correrAgentesProgramados, 8000).unref?.();

  /** POST /api/hotlist — Agrega o actualiza un encargo */
  app.post('/api/hotlist', sesion, (req, res) => {
    const body = req.body || {};
    const patente = normalizar(body.patente);
    if (!patente) return res.status(400).json({ error: 'Parámetro "patente" faltante o inválido' });
    const motivo = typeof body.motivo === 'string' && body.motivo.trim() ? body.motivo.trim().slice(0, 120) : 'Sin motivo especificado';
    const nivel = ['CRITICA', 'PRECAUCION'].includes(String(body.nivel || '').toUpperCase()) ? String(body.nivel).toUpperCase() : 'PRECAUCION';
    const vence = /^\d{4}-\d{2}-\d{2}$/.test(body.vence || '') ? body.vence : null;
    db.prepare(`
      INSERT INTO hotlist (patente, motivo, nivel, vence, creado_por) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(patente) DO UPDATE SET motivo = excluded.motivo, nivel = excluded.nivel,
        vence = excluded.vence, creado_por = excluded.creado_por
    `).run(patente, motivo, nivel, vence, req.usuario.usuario);
    auditar(req, 'HOTLIST_GUARDAR', { patente, motivo, nivel, vence });
    res.status(201).json({ patente, motivo, nivel, vence });
  });

  /**
   * POST /api/hotlist/importar — Carga una lista de encargos (por ejemplo, la que entrega Carabineros
   * o la Fiscalía). Una línea por vehículo: PATENTE; motivo; CRITICA|PRECAUCION; AAAA-MM-DD (opcional).
   */
  app.post('/api/hotlist/importar', auth.requiereSesion('admin'), noEnDemo, (req, res) => {
    const lineas = String(req.body?.texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lineas.length) return res.status(400).json({ error: 'Pegue al menos una línea' });
    if (lineas.length > 5000) return res.status(400).json({ error: 'Máximo 5.000 líneas por carga' });
    const ins = db.prepare(`INSERT INTO hotlist (patente, motivo, nivel, vence, creado_por) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(patente) DO UPDATE SET motivo = excluded.motivo, nivel = excluded.nivel, vence = excluded.vence, creado_por = excluded.creado_por`);
    const invalidas = [];
    let agregadas = 0;
    db.transaction(() => {
      lineas.forEach((l, i) => {
        const [p, motivo, nivel, vence] = l.split(/[;\t]|,(?=\s*\S)/).map((x) => (x || '').trim());
        const patente = normalizar(p);
        // Formato chileno estricto: BBCC-12 (nuevo) o AB-1234 (antiguo)
        if (!patente || !/^([A-Z]{4}\d{2}|[A-Z]{2}\d{4})$/.test(patente.replace(/-/g, ''))) { invalidas.push(i + 1); return; }
        const niv = String(nivel || '').toUpperCase().replace('Í', 'I');
        ins.run(patente, (motivo || 'Encargo importado').slice(0, 120), ['CRITICA', 'PRECAUCION'].includes(niv) ? niv : 'CRITICA',
          /^\d{4}-\d{2}-\d{2}$/.test(vence || '') ? vence : null, req.usuario.usuario);
        agregadas++;
      });
    })();
    auditar(req, 'HOTLIST_IMPORTAR', { agregadas, invalidas: invalidas.length });
    res.json({ agregadas, invalidas });
  });

  app.delete('/api/hotlist/:patente', sesion, noEnDemo, (req, res) => {
    const patente = normalizar(req.params.patente);
    const r = db.prepare('DELETE FROM hotlist WHERE patente = ?').run(patente);
    if (!r.changes) return res.status(404).json({ error: 'No está en la hotlist' });
    auditar(req, 'HOTLIST_ELIMINAR', { patente });
    res.json({ ok: true });
  });

  // ---- historial (acceso a datos personales: siempre auditado)
  function consultarHistorial(q, req) {
    const al = alcance(req);
    const where = [al.sql], args = [...al.args];
    if (q.patente) {
      const p = normalizar(q.patente);
      if (p) { where.push('patente = ?'); args.push(p); }
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(q.desde || '')) { where.push('timestamp >= ?'); args.push(new Date(q.desde).toISOString()); }
    if (/^\d{4}-\d{2}-\d{2}/.test(q.hasta || '')) {
      const h = new Date(q.hasta); if (q.hasta.length === 10) h.setUTCDate(h.getUTCDate() + 1);
      where.push('timestamp < ?'); args.push(h.toISOString());
    }
    if (q.camara) { where.push('camara = ?'); args.push(String(q.camara)); }
    if (q.region) { where.push('region = ?'); args.push(String(q.region)); }
    if (q.solo_alertas === '1' || q.solo_alertas === 'true') where.push('nivel IS NOT NULL');
    const limite = Math.min(Number(q.limit) || 500, 5000);
    const sql = `SELECT * FROM eventos ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
    return db.prepare(sql).all(...args, limite);
  }

  app.get('/api/historial', sesion, conMotivo, (req, res) => {
    const filas = consultarHistorial(req.query, req);
    auditar(req, 'HISTORIAL_CONSULTA', { ...req.query, resultados: filas.length });
    res.json(filas.map(filaEvento));
  });

  app.get('/api/historial.csv', sesion, conMotivo, (req, res) => {
    const filas = consultarHistorial(req.query, req);
    auditar(req, 'HISTORIAL_EXPORTAR', { ...req.query, resultados: filas.length });
    // Neutraliza la inyección de fórmulas en planillas (Excel/Sheets/LibreOffice):
    // un valor que empieza con = + - @ o un control (tab/CR) se interpretaría como
    // fórmula al abrir el CSV. Datos de origen externo (motivo de la hotlist, OCR,
    // nombres de cámara de nodos federados) llegan a estas columnas, así que se
    // antepone una comilla simple para forzar que la celda sea texto.
    const esc = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csv = ['id,fecha_hora_local,patente,estado,nivel,confianza,camara,ubicacion']
      .concat(filas.map((e) => [e.id, new Date(e.timestamp).toLocaleString('es-CL', { timeZone: cfg.timezone }),
        e.patente, e.estado, e.nivel, e.confianza, e.camara, e.pasaje].map(esc).join(',')))
      .join('\n');
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="nexus-historial.csv"' });
    res.send('﻿' + csv);
  });

  /** Derecho de supresión (Ley 21.719): borra todos los registros de una patente */
  app.delete('/api/historial', soloAdminNacional, (req, res) => {
    const patente = normalizar(req.query.patente);
    if (!patente) return res.status(400).json({ error: 'Indique la patente a suprimir' });
    const fotos = db.prepare('SELECT foto FROM eventos WHERE patente = ? AND foto IS NOT NULL').all(patente);
    for (const { foto } of fotos) { try { fs.unlinkSync(path.join(cfg.fotosDir, path.basename(foto))); } catch { /* ok */ } }
    const r = db.prepare('DELETE FROM eventos WHERE patente = ?').run(patente);
    auditar(req, 'SUPRESION_DATOS', { patente, registros: r.changes, motivo: String(req.query.motivo || '').slice(0, 200) });
    res.json({ patente, eliminados: r.changes });
  });

  app.get('/api/eventos/:id/foto', sesion, (req, res) => {
    const al = alcance(req); // un operador comunal solo ve fotos de su comuna
    const ev = db.prepare(`SELECT id, foto, patente FROM eventos WHERE id = ? AND ${al.sql}`).get(Number(req.params.id), ...al.args);
    if (!ev || !ev.foto) return res.status(404).json({ error: 'Sin foto' });
    let img;
    try { img = seg.descifrar(claves.fotos, fs.readFileSync(path.join(cfg.fotosDir, path.basename(ev.foto)))); }
    catch { return res.status(404).json({ error: 'Foto no disponible' }); }
    auditar(req, 'FOTO_VER', { evento: ev.id, patente: ev.patente });
    res.set('Cache-Control', 'private, no-store');
    res.type('image/jpeg').send(img);
  });

  // ---- cámaras
  const limiteOnline = () => new Date(Date.now() - cfg.camaraOfflineMin * 60e3).toISOString();
  const filaCamara = (c) => {
    let tel = null;
    try { tel = c.telemetria ? JSON.parse(c.telemetria) : null; } catch { tel = null; }
    const online = Boolean(c.activa && c.ultimo_contacto && c.ultimo_contacto >= limiteOnline());
    return {
      id: c.id, nombre: c.nombre, ubicacion: c.ubicacion, activa: Boolean(c.activa), online,
      ultimo_contacto: c.ultimo_contacto, creada: c.creada, region: c.region, comuna: c.comuna,
      lat: c.lat, lng: c.lng, conectividad: c.conectividad, energia: c.energia,
      telemetria: tel, telemetria_ts: c.telemetria_ts,
      bateria_baja: Boolean(tel && tel.bateria_pct != null && tel.bateria_pct < cfg.bateriaMinima),
    };
  };

  /** Valida y normaliza los campos geográficos/técnicos de una cámara */
  function leerGeo(body, req) {
    const g = {};
    const lat = body.lat === '' || body.lat == null ? null : Number(body.lat);
    const lng = body.lng === '' || body.lng == null ? null : Number(body.lng);
    if (lat != null || lng != null) {
      if (!geo.coordValida(lat, lng)) throw new Error('Coordenadas fuera de Chile (lat entre -17 y -56, lng entre -66 y -110)');
      g.lat = lat; g.lng = lng;
    }
    if (body.region) {
      if (!geo.REGIONES.includes(body.region)) throw new Error('Región inválida');
      g.region = body.region;
    }
    if (typeof body.comuna === 'string' && body.comuna.trim()) g.comuna = body.comuna.trim().slice(0, 60);
    if (req.usuario.comuna) g.comuna = req.usuario.comuna; // admin comunal: siempre su comuna
    if (body.conectividad) {
      if (!geo.CONECTIVIDADES.includes(body.conectividad)) throw new Error('Conectividad inválida');
      g.conectividad = body.conectividad;
    }
    if (body.energia) {
      if (!geo.ENERGIAS.includes(body.energia)) throw new Error('Energía inválida');
      g.energia = body.energia;
    }
    return g;
  }

  app.get('/api/camaras', sesion, (req, res) => {
    const al = alcance(req);
    res.json(db.prepare(`SELECT * FROM camaras WHERE ${al.sql} ORDER BY region, comuna, id`).all(...al.args).map(filaCamara));
  });

  /** Resumen de salud de la flota: totales y la lista de cámaras que necesitan atención. */
  app.get('/api/camaras/salud', sesion, (req, res) => {
    const al = alcance(req);
    const camaras = db.prepare(`SELECT * FROM camaras WHERE ${al.sql}`).all(...al.args).map(filaCamara);
    const activas = camaras.filter((c) => c.activa);
    const staleMs = Math.max(cfg.camaraOfflineMin * 3, 30) * 60e3; // telemetría vieja: 3x el umbral offline, mín 30 min
    const atencion = [];
    for (const c of activas) {
      const motivos = [];
      if (!c.online) motivos.push('sin señal');
      if (c.bateria_baja) motivos.push(`batería ${c.telemetria.bateria_pct}%`);
      if (c.telemetria_ts && Date.parse(c.telemetria_ts) < Date.now() - staleMs) motivos.push('telemetría atrasada');
      if (motivos.length) atencion.push({
        id: c.id, nombre: c.nombre, comuna: c.comuna, ubicacion: c.ubicacion,
        motivo: motivos.join(', '), ultimo_contacto: c.ultimo_contacto,
        bateria_pct: c.telemetria ? c.telemetria.bateria_pct ?? null : null,
      });
    }
    const online = activas.filter((c) => c.online).length;
    res.json({
      total: camaras.length,
      activas: activas.length,
      online,
      offline: activas.length - online,
      bateria_baja: activas.filter((c) => c.bateria_baja).length,
      disponibilidad_pct: activas.length ? Math.round((online / activas.length) * 1000) / 10 : null,
      atencion,
      ts: new Date().toISOString(),
    });
  });

  app.post('/api/camaras', soloAdmin, (req, res) => {
    const { id, nombre, ubicacion } = req.body || {};
    try {
      const g = leerGeo(req.body || {}, req);
      const apiKey = auth.crearCamara(String(id || '').toUpperCase().trim(), nombre, ubicacion, g);
      auditar(req, 'CAMARA_CREAR', { id, nombre, ubicacion, ...g });
      res.status(201).json({ id: String(id).toUpperCase().trim(), apiKey });
    } catch (e) {
      res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'Ya existe una cámara con ese ID' : e.message });
    }
  });

  /** Una cámara solo la administra un admin nacional o el admin de su comuna */
  const camaraDeAlcance = (req, id) => {
    const c = db.prepare('SELECT * FROM camaras WHERE id = ?').get(id);
    if (!c) return null;
    if (req.usuario.comuna && c.comuna !== req.usuario.comuna) return null;
    return c;
  };

  app.post('/api/camaras/:id/rotar', soloAdmin, (req, res) => {
    if (!camaraDeAlcance(req, req.params.id)) return res.status(404).json({ error: 'Cámara no encontrada' });
    const apiKey = auth.rotarClave(req.params.id);
    if (!apiKey) return res.status(404).json({ error: 'Cámara no encontrada' });
    auditar(req, 'CAMARA_ROTAR_CLAVE', { id: req.params.id });
    res.json({ id: req.params.id, apiKey });
  });

  app.patch('/api/camaras/:id', soloAdmin, (req, res) => {
    const c = camaraDeAlcance(req, req.params.id);
    if (!c) return res.status(404).json({ error: 'Cámara no encontrada' });
    const b = req.body || {};
    try {
      const g = leerGeo(b, req);
      const campos = { ...g };
      if (typeof b.activa === 'boolean') campos.activa = b.activa ? 1 : 0;
      if (typeof b.nombre === 'string' && b.nombre.trim()) campos.nombre = b.nombre.trim().slice(0, 60);
      if (typeof b.ubicacion === 'string' && b.ubicacion.trim()) campos.ubicacion = b.ubicacion.trim().slice(0, 80);
      const keys = Object.keys(campos);
      if (!keys.length) return res.status(400).json({ error: 'Nada que actualizar' });
      db.prepare(`UPDATE camaras SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => campos[k]), c.id);
      auditar(req, 'CAMARA_ACTUALIZAR', { id: c.id, ...campos });
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // ---- mapa y rastreo
  /** Mapa: cámaras con coordenadas y alertas recientes (por defecto últimas 2 h) */
  app.get('/api/mapa', sesion, (req, res) => {
    const al = alcance(req);
    const horas = Math.min(Math.max(Number(req.query.horas) || 2, 0.1), 72);
    const desde = new Date(Date.now() - horas * 3600e3).toISOString();
    const camaras = db.prepare(`SELECT * FROM camaras WHERE lat IS NOT NULL AND ${al.sql}`).all(...al.args).map(filaCamara);
    const alertas = db.prepare(`SELECT * FROM eventos WHERE nivel IS NOT NULL AND lat IS NOT NULL AND timestamp >= ? AND ${al.sql}
      ORDER BY timestamp DESC LIMIT 300`).all(desde, ...al.args).map(filaEvento);
    const porRegion = db.prepare(`SELECT COALESCE(region, 'Sin región') region, COUNT(*) camaras,
      SUM(CASE WHEN ultimo_contacto >= ? AND activa = 1 THEN 1 ELSE 0 END) online
      FROM camaras WHERE ${al.sql} GROUP BY 1 ORDER BY 1`).all(limiteOnline(), ...al.args);
    res.json({ camaras, alertas, porRegion });
  });

  // ---- módulo aéreo (drones térmicos y rescate)
  registrarDrones(app, { db, cfg, auth, sesion, alcance, auditar, conMotivo, notificador, seg, claves, express, mando });
  // ---- mando: incidentes, unidades en terreno y despacho
  mando.registrarRutas(app, { auth, sesion, alcance, auditar });
  // ---- NEXUS Hogar: clientes residenciales y su panel privado
  registrarHogar(app, { db, cfg, sesion, auditar });

  // ---- Vigía de integridad: revisa periódicamente que la auditoría no haya sido alterada
  let integridadActual = { ok: true, registros: 0, revisado: null };
  function revisarIntegridad() {
    const r = bitacora.verificar();
    integridadActual = { ...r, revisado: new Date().toISOString() };
    if (!r.ok) notificador.seguridad(`🚨 Vigía: la bitácora de auditoría no supera la verificación (registro #${r.rotoEn}: ${r.razon}).`);
    return integridadActual;
  }
  revisarIntegridad();
  { const tmp = setInterval(revisarIntegridad, 10 * 60e3); tmp.unref(); }
  // ---- expedientes de evidencia (Fiscalía) y su verificación pública
  registrarExpedientes(app, { db, cfg, sesion, alcance, conMotivo, auditar, seg, claves, normalizar, version });
  registrarPanorama(app, { db, cfg, sesion, alcance });
  registrarInforme(app, { db, cfg, sesion, alcance, auditar });

  /** Rastreo: recorrido de una patente, con distancias, velocidades y tramos imposibles */
  app.get('/api/ruta', sesion, conMotivo, (req, res) => {
    const patente = normalizar(req.query.patente);
    if (!patente) return res.status(400).json({ error: 'Indique una patente' });
    const al = alcance(req);
    const dias = Math.min(Math.max(Number(req.query.dias) || 7, 1), 30);
    const desde = new Date(Date.now() - dias * 86400e3).toISOString();
    const puntos = db.prepare(`SELECT * FROM eventos WHERE patente = ? AND timestamp >= ? AND ${al.sql}
      ORDER BY timestamp ASC LIMIT 1000`).all(patente, desde, ...al.args).map(filaEvento);
    const hot = db.prepare('SELECT motivo, nivel, origen FROM hotlist WHERE patente = ?').get(patente) || null;
    auditar(req, 'RASTREO_PATENTE', { patente, dias, puntos: puntos.length, motivo: req.motivo });
    const segmentos = geo.segmentosRuta(puntos);
    res.json({
      patente, hotlist: hot, puntos, segmentos,
      comunas: [...new Set(puntos.map((p) => p.comuna).filter(Boolean))],
      kmTotal: Math.round(segmentos.reduce((s, x) => s + x.km, 0)),
      clonacionSospechada: segmentos.some((x) => x.imposible),
    });
  });

  // ---- usuarios
  app.get('/api/usuarios', soloAdminNacional, (req, res) => {
    const ahora = new Date().toISOString();
    res.json(db.prepare('SELECT id, usuario, rol, comuna, activo, creado, totp_activo, bloqueado_hasta, ultimo_login FROM usuarios ORDER BY id').all()
      .map(({ totp_activo, bloqueado_hasta, ...u }) => ({ ...u, activo: Boolean(u.activo), dosFactores: Boolean(totp_activo), bloqueado: Boolean(bloqueado_hasta && bloqueado_hasta > ahora) })));
  });

  app.post('/api/usuarios', soloAdminNacional, (req, res) => {
    const { usuario, password, rol, comuna } = req.body || {};
    try {
      auth.crearUsuario(usuario, password, rol || 'operador', comuna);
      auditar(req, 'USUARIO_CREAR', { usuario, rol: rol || 'operador', comuna: comuna || 'nacional' });
      res.status(201).json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'Ese usuario ya existe' : e.message });
    }
  });

  app.patch('/api/usuarios/:id', soloAdminNacional, (req, res) => {
    const id = Number(req.params.id);
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
    if (!u) return res.status(404).json({ error: 'Usuario no encontrado' });
    const { activo, desbloquear, reiniciar2fa, cerrarSesiones } = req.body || {};
    if (desbloquear) { auth.desbloquear(id); auditar(req, 'USUARIO_DESBLOQUEAR', { usuario: u.usuario }); }
    if (reiniciar2fa) {
      if (u.id === req.usuario.id) return res.status(400).json({ error: 'Otro administrador debe reiniciar su verificación en dos pasos' });
      auth.desactivar2fa(id); auth.revocarTodas(id); auditar(req, 'USUARIO_2FA_REINICIAR', { usuario: u.usuario });
    }
    if (cerrarSesiones) { auth.revocarTodas(id); auditar(req, 'USUARIO_CERRAR_SESIONES', { usuario: u.usuario }); }
    if (typeof activo === 'boolean') {
      if (!activo && u.id === req.usuario.id) return res.status(400).json({ error: 'No puede desactivarse a sí mismo' });
      db.prepare('UPDATE usuarios SET activo = ? WHERE id = ?').run(activo ? 1 : 0, id);
      if (!activo) db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(id);
      auditar(req, activo ? 'USUARIO_ACTIVAR' : 'USUARIO_DESACTIVAR', { usuario: u.usuario });
    }
    res.json({ ok: true });
  });

  /** Cambiar la propia contraseña */
  app.post('/api/yo/password', sesion, noEnDemo, (req, res) => {
    const { actual, nueva } = req.body || {};
    if (!auth.verificar(req.usuario.usuario, actual)) return res.status(400).json({ error: 'Contraseña actual incorrecta' });
    if (nueva === actual) return res.status(400).json({ error: 'La nueva contraseña debe ser distinta' });
    try { auth.cambiarPassword(req.usuario.id, nueva, req.usuario.usuario); } catch (e) { return res.status(400).json({ error: e.message }); }
    auth.revocarOtras(req.usuario.id, req.sessionToken); // cierra la sesión en los demás equipos
    auditar(req, 'PASSWORD_CAMBIO');
    res.json({ ok: true });
  });

  // ---- Tablero de defensa: estado del centinela + integridad de la auditoría
  app.get('/api/seguridad/defensa', soloAdminNacional, (req, res) => {
    res.json({ centinela: centinela.estado(), integridad: integridadActual });
  });
  app.post('/api/seguridad/verificar', soloAdminNacional, (req, res) => {
    const r = revisarIntegridad();
    auditar(req, 'INTEGRIDAD_VERIFICAR', { ok: r.ok, registros: r.registros });
    res.json(r);
  });
  app.post('/api/seguridad/levantar-veto', soloAdminNacional, (req, res) => {
    const ip = String(req.body?.ip || '');
    const ok = centinela.levantarVeto(ip);
    if (ok) auditar(req, 'CENTINELA_LEVANTAR_VETO', { ip });
    res.json({ ok });
  });

  /** Verifica que la bitácora no haya sido alterada (cadena HMAC completa) */
  app.get('/api/auditoria/verificar', soloAdminNacional, (req, res) => {
    const r = bitacora.verificar();
    if (!r.ok) notificador.seguridad(`🚨 La bitácora de auditoría fue ALTERADA (registro #${r.rotoEn}: ${r.razon}).`);
    auditar(req, 'AUDITORIA_VERIFICAR', { ok: r.ok, registros: r.registros });
    res.json(r);
  });

  app.get('/api/auditoria', soloAdminNacional, (req, res) => {
    const limite = Math.min(Number(req.query.limit) || 200, 2000);
    res.json(db.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT ?').all(limite));
  });

  // ---- investigación (inspirado en Flock): patente parcial, color, varios lugares, convoy
  const fechaISO = (v) => { const t = Date.parse(v); return isNaN(t) ? null : new Date(t).toISOString(); };

  /** Convierte "RJ*83" / "?JKT8?" en patrón LIKE sobre la patente sin guion */
  function patronParcial(texto) {
    const t = String(texto || '').toUpperCase().replace(/[^A-Z0-9*?]/g, '');
    if (!t || t.replace(/[*?]/g, '').length < 2) return null;
    return t.replace(/\*/g, '%').replace(/\?/g, '_');
  }

  app.get('/api/busqueda', sesion, conMotivo, (req, res) => {
    const q = req.query;
    const al = alcance(req);
    const where = [al.sql], args = [...al.args];
    if (q.patente) {
      const pat = patronParcial(q.patente);
      if (!pat) return res.status(400).json({ error: 'Patente: al menos 2 caracteres conocidos (use * y ? para los desconocidos)' });
      where.push("REPLACE(patente, '-', '') LIKE ?"); args.push(pat);
    }
    if (q.color) {
      if (!geo.COLORES.includes(q.color)) return res.status(400).json({ error: 'Color inválido' });
      where.push('color = ?'); args.push(q.color);
    }
    if (q.comuna) { where.push('comuna = ?'); args.push(String(q.comuna)); }
    if (q.camara) { where.push('camara = ?'); args.push(String(q.camara)); }
    const desde = fechaISO(q.desde), hasta = fechaISO(q.hasta);
    if (desde) { where.push('timestamp >= ?'); args.push(desde); }
    if (hasta) { where.push('timestamp <= ?'); args.push(hasta); }
    if (q.solo_alertas === '1' || q.solo_alertas === 'true') where.push('nivel IS NOT NULL');
    if (where.length - (req.usuario.comuna ? 1 : 0) <= 1 && !q.patente && !q.color) {
      return res.status(400).json({ error: 'Indique al menos patente o color, o acote cámara/fechas' });
    }
    const filas = db.prepare(`SELECT * FROM eventos WHERE ${where.join(' AND ')} ORDER BY timestamp DESC LIMIT 1000`).all(...args);
    auditar(req, 'BUSQUEDA', { patente: q.patente || null, color: q.color || null, comuna: q.comuna || null, camara: q.camara || null,
      desde, hasta, resultados: filas.length, motivo: req.motivo });
    res.json({ resultados: filas.map(filaEvento), patentes: new Set(filas.map((f) => f.patente)).size, limite: filas.length === 1000 });
  });

  /** Patentes presentes en TODOS los lugares/horarios indicados */
  app.post('/api/busqueda/lugares', sesion, conMotivo, (req, res) => {
    const lugares = Array.isArray(req.body && req.body.lugares) ? req.body.lugares : [];
    if (lugares.length < 2 || lugares.length > 6) return res.status(400).json({ error: 'Indique entre 2 y 6 lugares' });
    const al = alcance(req);
    const conjuntos = [];
    const detalle = {};
    for (const [i, l] of lugares.entries()) {
      const desde = fechaISO(l.desde), hasta = fechaISO(l.hasta);
      if (!desde || !hasta || desde >= hasta) return res.status(400).json({ error: `Lugar ${i + 1}: indique desde y hasta` });
      if (Date.parse(hasta) - Date.parse(desde) > 7 * 86400e3) return res.status(400).json({ error: `Lugar ${i + 1}: ventana máxima de 7 días` });
      if (!l.camara && !l.comuna) return res.status(400).json({ error: `Lugar ${i + 1}: indique cámara o comuna` });
      const filtro = l.camara ? 'camara = ?' : 'comuna = ?';
      const filas = db.prepare(`SELECT id, patente, camara, comuna, timestamp, color FROM eventos
        WHERE ${filtro} AND timestamp BETWEEN ? AND ? AND ${al.sql}`).all(String(l.camara || l.comuna), desde, hasta, ...al.args);
      conjuntos.push(new Set(filas.map((f) => f.patente)));
      for (const f of filas) (detalle[f.patente] ||= []).push({ lugar: i + 1, ...f });
    }
    const comunes = [...conjuntos[0]].filter((p) => conjuntos.every((c) => c.has(p)));
    const resultado = comunes.map((p) => ({
      patente: p, avistamientos: detalle[p].sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    }));
    auditar(req, 'BUSQUEDA_LUGARES', { lugares: lugares.map((l) => ({ camara: l.camara, comuna: l.comuna, desde: l.desde, hasta: l.hasta })),
      resultados: resultado.length, motivo: req.motivo });
    res.json({ resultado });
  });

  /** Convoy: patentes vistas en las mismas cámaras, pocos minutos antes/después del objetivo */
  app.get('/api/busqueda/convoy', sesion, conMotivo, (req, res) => {
    const patente = normalizar(req.query.patente);
    if (!patente) return res.status(400).json({ error: 'Indique la patente' });
    const ventana = Math.min(Math.max(Number(req.query.ventana) || 2, 0.5), 15) * 60e3;
    const minimo = Math.min(Math.max(Number(req.query.minimo) || 3, 2), 20);
    const dias = Math.min(Math.max(Number(req.query.dias) || 7, 1), 30);
    const al = alcance(req);
    const objetivo = db.prepare(`SELECT * FROM eventos WHERE patente = ? AND timestamp >= ? AND ${al.sql} ORDER BY timestamp`)
      .all(patente, new Date(Date.now() - dias * 86400e3).toISOString(), ...al.args);
    const acompa = {};
    const cerca = db.prepare(`SELECT patente, camara, comuna, timestamp, color FROM eventos
      WHERE camara = ? AND patente != ? AND timestamp BETWEEN ? AND ?`);
    for (const o of objetivo) {
      const t = Date.parse(o.timestamp);
      for (const f of cerca.all(o.camara, patente, new Date(t - ventana).toISOString(), new Date(t + ventana).toISOString())) {
        const a = (acompa[f.patente] ||= { patente: f.patente, camaras: new Set(), avistamientos: [], color: f.color });
        if (!a.camaras.has(o.camara)) {
          a.camaras.add(o.camara);
          a.avistamientos.push({ camara: o.camara, comuna: f.comuna, timestamp: f.timestamp,
            diferenciaSeg: Math.round((Date.parse(f.timestamp) - t) / 1000) });
        }
      }
    }
    const resultado = Object.values(acompa).filter((a) => a.camaras.size >= minimo)
      .map((a) => ({ patente: a.patente, color: a.color, coincidencias: a.camaras.size, avistamientos: a.avistamientos }))
      .sort((a, b) => b.coincidencias - a.coincidencias);
    auditar(req, 'BUSQUEDA_CONVOY', { patente, ventanaMin: ventana / 60e3, minimo, dias, resultados: resultado.length, motivo: req.motivo });
    res.json({ patente, lecturasObjetivo: objetivo.length, resultado });
  });

  // ---- red nacional: nodos comunales federados a este hub
  app.get('/api/nodos', soloAdminNacional, (req, res) => {
    const limite = new Date(Date.now() - 10 * 60e3).toISOString();
    res.json(db.prepare('SELECT id, nombre, region, comuna, activo, ultimo_contacto, creado FROM nodos ORDER BY id').all()
      .map((n) => ({ ...n, activo: Boolean(n.activo), online: Boolean(n.activo && n.ultimo_contacto >= limite) })));
  });

  app.post('/api/nodos', soloAdminNacional, (req, res) => {
    const { id, nombre, region, comuna } = req.body || {};
    try {
      if (region && !geo.REGIONES.includes(region)) throw new Error('Región inválida');
      const nid = String(id || '').toUpperCase().trim();
      const apiKey = auth.crearNodo(nid, nombre, region, comuna);
      auditar(req, 'NODO_CREAR', { id: nid, nombre, region, comuna });
      res.status(201).json({ id: nid, apiKey });
    } catch (e) {
      res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'Ya existe un nodo con ese ID' : e.message });
    }
  });

  app.patch('/api/nodos/:id', soloAdminNacional, (req, res) => {
    if (typeof (req.body || {}).activo !== 'boolean') return res.status(400).json({ error: 'Se espera { activo: true|false }' });
    const r = db.prepare('UPDATE nodos SET activo = ? WHERE id = ?').run(req.body.activo ? 1 : 0, req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'Nodo no encontrado' });
    auditar(req, req.body.activo ? 'NODO_ACTIVAR' : 'NODO_DESACTIVAR', { id: req.params.id });
    res.json({ ok: true });
  });

  app.get('/api/config', sesion, (req, res) => {
    res.json({
      retencionDias: cfg.retentionDays, retencionAlertasDias: cfg.alertRetentionDays,
      telegram: Boolean(cfg.telegramToken && cfg.telegramChatId), zonaHoraria: cfg.timezone, version,
      seguridad: { exigir2faAdmin: Boolean(cfg.exigir2faAdmin), inactividadMin: cfg.sesionInactividadMin ?? 30 },
      nodo: cfg.nodoNombre, regiones: geo.REGIONES, conectividades: geo.CONECTIVIDADES, energias: geo.ENERGIAS,
      federacion: federacion.info(), bateriaMinima: cfg.bateriaMinima,
      mapa: cfg.mapaEnLinea ? { estilo: cfg.mapaEstilo, satelite: cfg.mapaSatelite } : null,
      demo: cfg.demo, demoTerreno: cfg.demo ? DEMO_TERRENO : undefined, colores: geo.COLORES, exigirMotivo: cfg.exigirMotivo, fotosTodas: cfg.fotosTodas, fotosDias: cfg.fotosDias,
    });
  });

  // 404 API
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

  // Error genérico: nunca botar el proceso
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    log.error('[NEXUS-LPR] Error:', err);
    res.status(500).json({ error: 'Error interno' });
  });

  return { app, db, auth, federacion, bitacora, claves, mando, centinela };
}

if (require.main === module) {
  const cfg = leerConfig();
  // Demo: la clave de admin la conoce solo el proceso (los visitantes entran como "demo")
  if (cfg.demo && !cfg.adminPasswordInicial) cfg.adminPasswordInicial = require('crypto').randomBytes(16).toString('base64url');
  const { app, db, federacion, auth, bitacora, claves } = crearApp(cfg);
  // Demostración: una unidad pública para que el visitante pruebe la app de terreno en su celular
  if (cfg.demo && !db.prepare("SELECT 1 FROM unidades WHERE id = 'DEMO-VISITA'").get()) {
    db.prepare("INSERT INTO unidades (id, nombre, tipo, comuna, region, api_key_hash) VALUES ('DEMO-VISITA', 'Su celular (visita)', 'guardia', 'Linares', 'Maule', ?)")
      .run(require('crypto').createHash('sha256').update(DEMO_TERRENO).digest('hex'));
  }
  // Demostración: la clave del administrador se renueva en cada arranque (el generador de datos la usa)
  if (cfg.demo) {
    const adm = db.prepare("SELECT id FROM usuarios WHERE usuario = 'admin'").get();
    if (adm) { auth.cambiarPassword(adm.id, cfg.adminPasswordInicial, 'admin'); db.prepare('UPDATE usuarios SET fallos = 0, bloqueado_hasta = NULL WHERE id = ?').run(adm.id); }
  }
  if (cfg.demo && !db.prepare("SELECT 1 FROM usuarios WHERE usuario = 'demo'").get()) {
    auth.crearUsuario('demo', cfg.demoPassword, 'operador', null, { omitirPolitica: true });
  }
  retencion.programar(db, cfg, console, bitacora);
  federacion.programar();
  respaldo.programar(db, cfg, console, claves.respaldos);
  const server = app.listen(cfg.port, cfg.host, () => {
    console.log(`[NEXUS-LPR] v${version} operativo en http://${cfg.host}:${cfg.port}`);
    console.log(`[NEXUS-LPR] Datos en ${cfg.dataDir} · retención ${cfg.retentionDays} días (alertas ${cfg.alertRetentionDays})`);
    if (cfg.demo) {
      console.log('[NEXUS-LPR] MODO DEMOSTRACIÓN: red ficticia y tránsito simulado. Ingreso: demo / ' + cfg.demoPassword);
      const demo = require('child_process').fork(path.join(__dirname, 'scripts', 'demo-nacional.js'),
        ['--url', `http://127.0.0.1:${server.address().port}`, '--password', cfg.adminPasswordInicial, '--vivo'], { stdio: 'inherit' });
      process.on('exit', () => demo.kill());
    }
  });
  const cerrar = () => { server.close(() => { db.close(); process.exit(0); }); };
  process.on('SIGTERM', cerrar);
  process.on('SIGINT', cerrar);
}

module.exports = { crearApp };
