/**
 * NEXUS-LPR — Módulo aéreo
 *
 * Drones con cámara térmica que patrullan predios, quebradas y cerros. El puente del dron
 * (edge/dron_puente.py) detecta puntos de calor en el video y envía aquí:
 *   - su posición y estado (telemetría), cada pocos segundos
 *   - cada detección: persona, vehículo, fuego o calor, con coordenadas
 *
 * Una detección de una persona abre un flujo de RESCATE: el equipo recibe la ubicación exacta
 * (link de mapa), se registra quién la atiende, la entrega de ayuda y el cierre.
 * Además se CRUZA con las patentes leídas cerca (±30 min, 3 km): "persona en el predio a las
 * 3:10; una camioneta pasó por el camino de acceso a las 2:55". Ver ese cruce exige motivo y
 * queda auditado, igual que cualquier búsqueda de patentes.
 *
 * Sin reconocimiento facial: la cámara térmica indica que hay una persona, no quién es.
 */
const fs = require('fs');
const path = require('path');
const geo = require('./geo');

const TIPOS = ['persona', 'vehiculo', 'calor', 'fuego'];
const ESTADOS = ['nueva', 'revisada', 'rescate', 'rescatada', 'descartada'];
const NOMBRE_TIPO = { persona: 'Persona', vehiculo: 'Vehículo', calor: 'Punto de calor', fuego: 'Posible fuego' };
const CRUCE_KM = 3, CRUCE_MIN = 30;

function registrarDrones(app, ctx) {
  const { db, cfg, auth, sesion, alcance, auditar, conMotivo, notificador, seg, claves, express, mando } = ctx;
  const soloAdmin = auth.requiereSesion('admin');
  const ahoraISO = () => new Date().toISOString();
  const enLinea = () => new Date(Date.now() - 2 * 60e3).toISOString();

  const filaDron = (d) => ({
    id: d.id, nombre: d.nombre, comuna: d.comuna, region: d.region, operador: d.operador, activo: Boolean(d.activo),
    lat: d.lat, lng: d.lng, altitud: d.altitud, rumbo: d.rumbo, bateria: d.bateria,
    enVuelo: Boolean(d.en_vuelo), online: Boolean(d.ultimo_contacto && d.ultimo_contacto >= enLinea()), ultimo_contacto: d.ultimo_contacto,
  });

  /** Lecturas de patentes cerca de una detección: solo cuántas (el detalle exige motivo) */
  const cercanas = (det) => {
    const t = Date.parse(det.timestamp);
    const desde = new Date(t - CRUCE_MIN * 60e3).toISOString(), hasta = new Date(t + CRUCE_MIN * 60e3).toISOString();
    const dLat = CRUCE_KM / 111, dLng = CRUCE_KM / (111 * Math.cos((det.lat * Math.PI) / 180));
    return db.prepare(`SELECT * FROM eventos WHERE timestamp BETWEEN ? AND ? AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?
      ORDER BY timestamp`).all(desde, hasta, det.lat - dLat, det.lat + dLat, det.lng - dLng, det.lng + dLng)
      .filter((e) => geo.distanciaKm(det.lat, det.lng, e.lat, e.lng) <= CRUCE_KM);
  };
  const filaDeteccion = (d, conCruce = true) => {
    const cruce = conCruce ? cercanas(d) : [];
    return {
      id: d.id, dron: d.dron, timestamp: d.timestamp, tipo: d.tipo, nombreTipo: NOMBRE_TIPO[d.tipo] || d.tipo,
      lat: d.lat, lng: d.lng, confianza: d.confianza, temp_c: d.temp_c, comuna: d.comuna, region: d.region,
      foto: Boolean(d.foto), estado: d.estado, nota: d.nota, atendida_por: d.atendida_por, atendida_ts: d.atendida_ts,
      mapa: `https://www.google.com/maps?q=${d.lat},${d.lng}`,
      cruce: conCruce ? { lecturas: cruce.length, alertas: cruce.filter((e) => e.nivel).length } : undefined,
    };
  };

  // ------------------------------------------------------------ administración
  app.get('/api/drones', sesion, (req, res) => {
    const al = alcance(req);
    res.json(db.prepare(`SELECT * FROM drones WHERE ${al.sql} ORDER BY id`).all(...al.args).map(filaDron));
  });

  app.post('/api/drones', soloAdmin, (req, res) => {
    const { id, nombre, comuna, region, operador } = req.body || {};
    try {
      const idN = String(id || '').trim().toUpperCase();
      const apiKey = auth.crearDron(idN, nombre, { comuna: req.usuario.comuna || comuna, region, operador });
      auditar(req, 'DRON_CREAR', { id: idN, nombre, comuna });
      res.status(201).json({ id: idN, apiKey });
    } catch (e) {
      res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'Ya existe un dron con ese ID' : e.message });
    }
  });

  app.post('/api/drones/:id/rotar', soloAdmin, (req, res) => {
    const apiKey = auth.rotarClaveDron(req.params.id);
    if (!apiKey) return res.status(404).json({ error: 'Dron no encontrado' });
    auditar(req, 'DRON_ROTAR_CLAVE', { id: req.params.id });
    res.json({ id: req.params.id, apiKey });
  });

  // ------------------------------------------------------------ desde el dron
  app.post('/api/drones/telemetria', auth.requiereDron, (req, res) => {
    const b = req.body || {};
    const num = (v, min, max) => (Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : null);
    const lat = num(b.lat, -90, 90), lng = num(b.lng, -180, 180);
    if (lat == null || lng == null) return res.status(400).json({ error: 'Coordenadas inválidas' });
    db.prepare(`UPDATE drones SET lat = ?, lng = ?, altitud = ?, rumbo = ?, bateria = ?, en_vuelo = ?, ultimo_contacto = ? WHERE id = ?`)
      .run(lat, lng, num(b.altitud, -500, 10000), num(b.rumbo, 0, 360), num(b.bateria, 0, 100), b.enVuelo === false ? 0 : 1, ahoraISO(), req.dron.id);
    res.json({ ok: true });
  });

  app.post('/api/drones/deteccion', auth.requiereDron, (req, res) => {
    const b = req.body || {};
    const tipo = TIPOS.includes(b.tipo) ? b.tipo : null;
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!tipo) return res.status(400).json({ error: `Tipo inválido (${TIPOS.join(', ')})` });
    if (!geo.coordValida(lat, lng)) return res.status(400).json({ error: 'Coordenadas inválidas' });
    const ts = b.ts && !Number.isNaN(Date.parse(b.ts)) && Math.abs(Date.now() - Date.parse(b.ts)) < 86400e3 ? new Date(b.ts).toISOString() : ahoraISO();
    const conf = Number.isFinite(Number(b.confianza)) ? Math.max(0, Math.min(1, Number(b.confianza))) : null;
    const temp = Number.isFinite(Number(b.temp_c)) ? Number(b.temp_c) : null;
    // Evita duplicados: la misma persona vista en vuelos consecutivos (25 m, 2 min)
    const previa = db.prepare(`SELECT * FROM detecciones_aereas WHERE tipo = ? AND timestamp >= ? ORDER BY id DESC LIMIT 50`)
      .all(tipo, new Date(Date.parse(ts) - 120e3).toISOString())
      .find((d) => geo.distanciaKm(d.lat, d.lng, lat, lng) < 0.025);
    if (previa) return res.json({ id: previa.id, duplicada: true, pedir_foto: false });

    const r = db.prepare(`INSERT INTO detecciones_aereas (dron, timestamp, tipo, lat, lng, confianza, temp_c, comuna, region)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(req.dron.id, ts, tipo, lat, lng, conf, temp, req.dron.comuna, req.dron.region);
    const det = db.prepare('SELECT * FROM detecciones_aereas WHERE id = ?').get(r.lastInsertRowid);
    auditar(req, 'DETECCION_AEREA', { id: det.id, tipo, dron: req.dron.id });
    if (mando) { try { mando.desdeDeteccion(det, req.dron); } catch { /* el incidente es secundario a la detección */ } }
    if (tipo === 'persona' || tipo === 'fuego') {
      const c = cercanas(det);
      notificador.aviso([
        `${tipo === 'fuego' ? '🔥' : '🛰️'} *NEXUS — ${NOMBRE_TIPO[tipo]} detectado por dron*`,
        `Dron: ${req.dron.nombre} (${req.dron.id})`,
        `Ubicación: https://www.google.com/maps?q=${lat},${lng}`,
        temp != null ? `Temperatura: ${temp} °C` : null,
        c.length ? `Patentes leídas cerca (±${CRUCE_MIN} min): ${c.length}${c.some((e) => e.nivel) ? ', incluye vehículo buscado' : ''}` : null,
      ].filter(Boolean).join('\n'));
    }
    res.status(201).json({ id: det.id, pedir_foto: tipo !== 'calor' });
  });

  app.put('/api/drones/deteccion/:id/foto', auth.requiereDron, express.raw({ type: 'image/jpeg', limit: '3mb' }), (req, res) => {
    const det = db.prepare('SELECT * FROM detecciones_aereas WHERE id = ? AND dron = ?').get(Number(req.params.id), req.dron.id);
    if (!det) return res.status(404).json({ error: 'Detección no encontrada' });
    if (!Buffer.isBuffer(req.body) || req.body.length < 100 || req.body[0] !== 0xff || req.body[1] !== 0xd8) {
      return res.status(400).json({ error: 'Se espera una imagen JPEG' });
    }
    const archivo = `aereo-${det.id}-${Date.now()}.jpg`;
    fs.writeFileSync(path.join(cfg.fotosDir, archivo), seg.cifrar(claves.fotos, req.body), { mode: 0o600 });
    db.prepare('UPDATE detecciones_aereas SET foto = ? WHERE id = ?').run(archivo, det.id);
    res.status(201).json({ ok: true });
  });

  // ------------------------------------------------------------ centro de comando
  app.get('/api/drones/detecciones', sesion, (req, res) => {
    const al = alcance(req);
    const horas = Math.min(Math.max(Number(req.query.horas) || 24, 0.5), 720);
    const desde = new Date(Date.now() - horas * 3600e3).toISOString();
    const filas = db.prepare(`SELECT * FROM detecciones_aereas WHERE timestamp >= ? AND ${al.sql} ORDER BY timestamp DESC LIMIT 200`)
      .all(desde, ...al.args).map((d) => filaDeteccion(d));
    res.json(filas);
  });

  app.get('/api/drones/resumen', sesion, (req, res) => {
    const al = alcance(req);
    const desde = new Date(Date.now() - 86400e3).toISOString();
    const d = db.prepare(`SELECT COUNT(*) total, SUM(CASE WHEN en_vuelo = 1 AND ultimo_contacto >= ? THEN 1 ELSE 0 END) vuelo
      FROM drones WHERE activo = 1 AND ${al.sql}`).get(enLinea(), ...al.args);
    const det = db.prepare(`SELECT COUNT(*) total, SUM(tipo = 'persona') personas, SUM(estado = 'rescate') rescates,
      SUM(estado = 'rescatada') rescatadas FROM detecciones_aereas WHERE timestamp >= ? AND ${al.sql}`).get(desde, ...al.args);
    res.json({ drones: d.total, enVuelo: d.vuelo || 0, detecciones24h: det.total, personas24h: det.personas || 0,
      rescatesEnCurso: det.rescates || 0, rescatadas24h: det.rescatadas || 0 });
  });

  /** Cruce con patentes: datos personales → motivo obligatorio + auditoría */
  app.get('/api/drones/deteccion/:id/cruce', sesion, conMotivo, (req, res) => {
    const al = alcance(req);
    const det = db.prepare(`SELECT * FROM detecciones_aereas WHERE id = ? AND ${al.sql}`).get(Number(req.params.id), ...al.args);
    if (!det) return res.status(404).json({ error: 'Detección no encontrada' });
    const t = Date.parse(det.timestamp);
    const lecturas = cercanas(det).map((e) => ({
      patente: e.patente, timestamp: e.timestamp, minutos: Math.round((Date.parse(e.timestamp) - t) / 60e3),
      km: Math.round(geo.distanciaKm(det.lat, det.lng, e.lat, e.lng) * 10) / 10,
      camara: e.camara, pasaje: e.pasaje, nivel: e.nivel, estado: e.estado, color: e.color,
    }));
    auditar(req, 'CRUCE_AEREO_PATENTES', { deteccion: det.id, lecturas: lecturas.length, motivo: req.motivo });
    res.json({ deteccion: filaDeteccion(det, false), lecturas, criterio: { km: CRUCE_KM, minutos: CRUCE_MIN } });
  });

  /** Atención y rescate: revisada, rescate en curso (con quién y qué ayuda), rescatada, descartada */
  app.patch('/api/drones/deteccion/:id', sesion, (req, res) => {
    const al = alcance(req);
    const det = db.prepare(`SELECT * FROM detecciones_aereas WHERE id = ? AND ${al.sql}`).get(Number(req.params.id), ...al.args);
    if (!det) return res.status(404).json({ error: 'Detección no encontrada' });
    const { estado, nota } = req.body || {};
    if (!ESTADOS.includes(estado)) return res.status(400).json({ error: `Estado inválido (${ESTADOS.join(', ')})` });
    const notaN = nota == null ? det.nota : String(nota).slice(0, 300);
    db.prepare('UPDATE detecciones_aereas SET estado = ?, nota = ?, atendida_por = ?, atendida_ts = ? WHERE id = ?')
      .run(estado, notaN, req.usuario.usuario, ahoraISO(), det.id);
    auditar(req, 'DETECCION_AEREA_ESTADO', { id: det.id, estado, nota: notaN });
    if (estado === 'rescate') {
      notificador.aviso(`🚑 *Rescate en curso* (detección #${det.id}), a cargo de ${req.usuario.usuario}\nUbicación: https://www.google.com/maps?q=${det.lat},${det.lng}${notaN ? `\nNota: ${notaN}` : ''}`);
    }
    res.json(filaDeteccion(db.prepare('SELECT * FROM detecciones_aereas WHERE id = ?').get(det.id)));
  });

  app.get('/api/drones/deteccion/:id/foto', sesion, (req, res) => {
    const al = alcance(req);
    const det = db.prepare(`SELECT * FROM detecciones_aereas WHERE id = ? AND ${al.sql}`).get(Number(req.params.id), ...al.args);
    if (!det || !det.foto) return res.status(404).json({ error: 'Sin foto' });
    let img;
    try { img = seg.descifrar(claves.fotos, fs.readFileSync(path.join(cfg.fotosDir, path.basename(det.foto)))); }
    catch { return res.status(404).json({ error: 'Foto no disponible' }); }
    auditar(req, 'FOTO_AEREA_VER', { deteccion: det.id });
    res.set('Cache-Control', 'private, no-store');
    res.type('image/jpeg').send(img);
  });

  /** Capa aérea para el mapa: drones y detecciones de las últimas horas */
  app.get('/api/mapa/aereo', sesion, (req, res) => {
    const al = alcance(req);
    const desde = new Date(Date.now() - 12 * 3600e3).toISOString();
    res.json({
      drones: db.prepare(`SELECT * FROM drones WHERE activo = 1 AND lat IS NOT NULL AND ${al.sql}`).all(...al.args).map(filaDron),
      detecciones: db.prepare(`SELECT * FROM detecciones_aereas WHERE timestamp >= ? AND estado != 'descartada' AND ${al.sql}
        ORDER BY timestamp DESC LIMIT 200`).all(desde, ...al.args).map((d) => filaDeteccion(d, false)),
    });
  });
}

module.exports = { registrarDrones, TIPOS, ESTADOS };
