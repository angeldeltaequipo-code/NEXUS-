/**
 * NEXUS-LPR — Mando: de la detección a la acción.
 *
 * Todo lo que la red detecta se convierte en un INCIDENTE con ubicación y prioridad:
 *   - una patente buscada (alerta crítica) leída por una cámara
 *   - una persona o un fuego visto por un dron térmico
 *   - un evento de un sensor (alarma, botón de pánico, intrusión)
 *   - un aviso ingresado a mano por un operador
 *
 * El centro de mando ve la cola de incidentes, el sistema propone la UNIDAD disponible más cercana
 * (guardia, patrulla, brigada, bomberos), el operador la asigna y la unidad lo recibe en su celular
 * (/terreno). La unidad comparte su posición y marca "en camino", "en el lugar" y "resuelto".
 * Cada paso queda en la bitácora del incidente y en la auditoría.
 *
 * Una misma patente buscada vista en varias cámaras no abre varios incidentes: se sigue en el mismo,
 * que se mueve a la última posición (el objetivo se "rastrea").
 *
 * La decisión siempre es humana: NEXUS propone, el operador asigna.
 */
const crypto = require('crypto');
const geo = require('./geo');

const ORIGENES = ['patente', 'dron', 'sensor', 'manual'];
const PRIORIDADES = ['alta', 'media', 'baja'];
const ESTADOS = ['abierto', 'asignado', 'en_camino', 'en_lugar', 'resuelto', 'descartado'];
const CERRADOS = ['resuelto', 'descartado'];
const TIPOS_UNIDAD = ['guardia', 'patrulla', 'brigada', 'bomberos', 'rescate', 'tecnico'];
const NOMBRE_ESTADO = { abierto: 'Sin asignar', asignado: 'Asignado', en_camino: 'En camino', en_lugar: 'En el lugar', resuelto: 'Resuelto', descartado: 'Descartado' };
// Velocidad media estimada en ciudad o camino rural (km/h) y factor de ruta sobre la línea recta
const VELOCIDAD = { patrulla: 45, bomberos: 45, rescate: 40, brigada: 30, guardia: 25, tecnico: 35 };
const FACTOR_RUTA = 1.35;
const SEGUIMIENTO_H = 2;          // una patente vista otra vez dentro de 2 h sigue en el mismo incidente
const EN_LINEA_MIN = 5;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ahora = () => new Date().toISOString();
const mapa = (lat, lng) => (lat != null ? `https://www.google.com/maps?q=${lat},${lng}` : null);

function crearMando({ db, notificador, prediccion = null, demo = false }) {
  const enLinea = () => new Date(Date.now() - EN_LINEA_MIN * 60e3).toISOString();

  function bitacora(incidente, quien, accion, nota = null, lat = null, lng = null) {
    db.prepare('INSERT INTO incidentes_bitacora (incidente, ts, quien, accion, nota, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(incidente, ahora(), quien || 'sistema', accion, nota, lat, lng);
  }

  function crear(d, quien = 'sistema') {
    const t = d.ts || ahora();
    const r = db.prepare(`INSERT INTO incidentes (creado, actualizado, origen, ref, tipo, titulo, detalle, prioridad, lat, lng, comuna, region, creado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(t, t, d.origen, d.ref ?? null, d.tipo, String(d.titulo).slice(0, 160),
      d.detalle ? String(d.detalle).slice(0, 500) : null, PRIORIDADES.includes(d.prioridad) ? d.prioridad : 'media',
      d.lat ?? null, d.lng ?? null, d.comuna ?? null, d.region ?? null, quien);
    bitacora(r.lastInsertRowid, quien, 'Incidente abierto', d.detalle || null, d.lat ?? null, d.lng ?? null);
    return db.prepare('SELECT * FROM incidentes WHERE id = ?').get(r.lastInsertRowid);
  }

  /** Unidades disponibles y en línea, de la más cercana a la más lejana, con tiempo estimado de llegada */
  function sugerir(inc, limite = 5) {
    if (inc.lat == null) return [];
    const filtro = inc.comuna ? ' AND (comuna = ? OR comuna IS NULL)' : '';
    return db.prepare(`SELECT * FROM unidades WHERE activo = 1 AND estado = 'disponible' AND lat IS NOT NULL
      AND ultimo_contacto >= ?${filtro}`).all(enLinea(), ...(inc.comuna ? [inc.comuna] : []))
      .map((u) => {
        const km = geo.distanciaKm(inc.lat, inc.lng, u.lat, u.lng);
        return { id: u.id, nombre: u.nombre, tipo: u.tipo, km: Math.round(km * 10) / 10,
          etaMin: Math.max(1, Math.round((km * FACTOR_RUTA / (VELOCIDAD[u.tipo] || 30)) * 60)) };
      })
      .sort((a, b) => a.etaMin - b.etaMin).slice(0, limite);
  }

  /** Alerta crítica de patente → incidente nuevo, o seguimiento del que ya está abierto */
  function desdeAlertaPatente({ patente, motivo, nivel, tipo, cam, ts }) {
    if (nivel !== 'CRITICA') return null;
    const lugar = [cam.ubicacion, cam.comuna].filter(Boolean).join(', ');
    const desde = new Date(Date.parse(ts) - SEGUIMIENTO_H * 3600e3).toISOString();
    const abierto = db.prepare(`SELECT * FROM incidentes WHERE origen = 'patente' AND ref = ? AND estado NOT IN ('resuelto','descartado')
      AND actualizado >= ? ORDER BY id DESC LIMIT 1`).get(patente, desde);
    if (abierto && Date.parse(ts) < Date.parse(abierto.actualizado)) return abierto.id; // lectura atrasada: no mueve el incidente
    if (abierto) {
      db.prepare(`UPDATE incidentes SET lat = COALESCE(?, lat), lng = COALESCE(?, lng), comuna = COALESCE(?, comuna), region = COALESCE(?, region),
        detalle = ?, actualizado = ? WHERE id = ?`).run(cam.lat ?? null, cam.lng ?? null, cam.comuna ?? null, cam.region ?? null,
        `Última lectura en ${lugar} (${cam.id})`, ts, abierto.id);
      bitacora(abierto.id, cam.id, 'Vista nuevamente', lugar, cam.lat ?? null, cam.lng ?? null);
      return abierto.id;
    }
    // Una lectura antigua (cargada tarde por un nodo sin conexión) no abre un incidente nuevo
    if (Date.now() - Date.parse(ts) > 30 * 60e3) return null;
    return crear({
      origen: 'patente', ref: patente, tipo: tipo === 'CLONACION' ? 'clonacion' : 'vehiculo_buscado', prioridad: 'alta',
      titulo: `${patente}: ${tipo === 'CLONACION' ? 'posible patente clonada' : motivo}`, detalle: `Leída en ${lugar} (${cam.id})`,
      lat: cam.lat, lng: cam.lng, comuna: cam.comuna, region: cam.region, ts,
    }, cam.id).id;
  }

  /** Persona o fuego visto por un dron → incidente */
  function desdeDeteccion(det, dron) {
    if (!['persona', 'fuego'].includes(det.tipo)) return null;
    if (Date.now() - Date.parse(det.timestamp) > 30 * 60e3) return null; // detección antigua cargada tarde
    return crear({
      origen: 'dron', ref: String(det.id), tipo: det.tipo === 'fuego' ? 'incendio' : 'persona_detectada', prioridad: 'alta',
      titulo: det.tipo === 'fuego' ? 'Posible foco de fuego' : 'Persona detectada por dron',
      detalle: `${dron.nombre} (${dron.id})${det.temp_c != null ? `, ${det.temp_c} °C` : ''}`,
      lat: det.lat, lng: det.lng, comuna: det.comuna, region: det.region, ts: det.timestamp,
    }, dron.id).id;
  }

  /** Para un vehículo buscado en seguimiento: próximas cámaras probables según el historial de la red */
  function predecir(inc) {
    if (!prediccion || inc.origen !== 'patente' || CERRADOS.includes(inc.estado) || !inc.ref) return undefined;
    const ultima = db.prepare('SELECT camara, timestamp FROM eventos WHERE patente = ? ORDER BY timestamp DESC LIMIT 1').get(inc.ref);
    if (!ultima) return undefined;
    const cam = db.prepare('SELECT id, nombre, ubicacion, comuna, lat, lng FROM camaras WHERE id = ?');
    return {
      desde: ultima.camara, vistaHaceMin: Math.round((Date.now() - Date.parse(ultima.timestamp)) / 60e3),
      siguientes: prediccion.siguientes(ultima.camara).map((p) => {
        const c = cam.get(p.camara) || {};
        // ¿Hay una unidad que llegue a esa cámara antes que el vehículo?
        const u = c.lat != null ? sugerir({ lat: c.lat, lng: c.lng, comuna: c.comuna }, 1)[0] : null;
        const restante = Math.max(0, p.minutos - Math.round((Date.now() - Date.parse(ultima.timestamp)) / 60e3));
        return { ...p, lugar: c.ubicacion || c.nombre || p.camara, comuna: c.comuna || null, lat: c.lat, lng: c.lng,
          intercepta: u ? { id: u.id, nombre: u.nombre, etaMin: u.etaMin, aTiempo: u.etaMin <= restante } : null };
      }),
    };
  }

  function fila(inc, { conSugerencias = false, conPrediccion = false } = {}) {
    const u = inc.unidad ? db.prepare('SELECT id, nombre, tipo, lat, lng, ultimo_contacto FROM unidades WHERE id = ?').get(inc.unidad) : null;
    const fin = CERRADOS.includes(inc.estado) ? Date.parse(inc.actualizado) : Date.now();
    return {
      id: inc.id, creado: inc.creado, actualizado: inc.actualizado, origen: inc.origen, ref: inc.ref, tipo: inc.tipo,
      titulo: inc.titulo, detalle: inc.detalle, prioridad: inc.prioridad, lat: inc.lat, lng: inc.lng, comuna: inc.comuna,
      estado: inc.estado, nombreEstado: NOMBRE_ESTADO[inc.estado] || inc.estado, cierre: inc.cierre,
      minutos: Math.max(0, Math.round((fin - Date.parse(inc.creado)) / 60e3)), mapa: mapa(inc.lat, inc.lng),
      unidad: u ? { id: u.id, nombre: u.nombre, tipo: u.tipo, km: inc.lat != null && u.lat != null ? Math.round(geo.distanciaKm(inc.lat, inc.lng, u.lat, u.lng) * 10) / 10 : null } : null,
      sugeridas: conSugerencias && !CERRADOS.includes(inc.estado) ? sugerir(inc) : undefined,
      prediccion: conSugerencias || conPrediccion ? predecir(inc) : undefined,
    };
  }

  function cambiarEstado(inc, estado, quien, nota, lat = null, lng = null) {
    const cierre = CERRADOS.includes(estado) ? (nota || null) : inc.cierre;
    db.prepare('UPDATE incidentes SET estado = ?, actualizado = ?, cierre = ? WHERE id = ?').run(estado, ahora(), cierre, inc.id);
    if (CERRADOS.includes(estado) && inc.unidad) {
      db.prepare("UPDATE unidades SET estado = 'disponible' WHERE id = ? AND estado = 'ocupada'").run(inc.unidad);
    }
    bitacora(inc.id, quien, NOMBRE_ESTADO[estado], nota, lat, lng);
  }

  // -------------------------------------------------------------- rutas HTTP
  function registrarRutas(app, { auth, sesion, alcance, auditar }) {
    const soloAdmin = auth.requiereSesion('admin');

    function requiereUnidad(req, res, next) {
      const key = req.get('X-API-Key');
      if (!key || !key.startsWith('nxu_')) return res.status(401).json({ error: 'Falta la clave de la unidad' });
      const u = db.prepare('SELECT * FROM unidades WHERE api_key_hash = ? AND activo = 1').get(sha256(key));
      if (!u) return res.status(401).json({ error: 'Clave de unidad inválida o unidad desactivada' });
      db.prepare('UPDATE unidades SET ultimo_contacto = ? WHERE id = ?').run(ahora(), u.id);
      req.unidad = u;
      next();
    }
    const incidenteVisible = (req) => {
      const al = alcance(req);
      return db.prepare(`SELECT * FROM incidentes WHERE id = ? AND ${al.sql}`).get(Number(req.params.id), ...al.args);
    };
    const filaUnidad = (u) => ({
      id: u.id, nombre: u.nombre, tipo: u.tipo, comuna: u.comuna, estado: u.estado, activo: Boolean(u.activo),
      lat: u.lat, lng: u.lng, online: Boolean(u.ultimo_contacto && u.ultimo_contacto >= enLinea()), ultimo_contacto: u.ultimo_contacto,
      incidente: db.prepare("SELECT id FROM incidentes WHERE unidad = ? AND estado NOT IN ('resuelto','descartado') ORDER BY id DESC LIMIT 1").get(u.id)?.id ?? null,
    });

    // ---- unidades (administración)
    app.get('/api/unidades', sesion, (req, res) => {
      const al = alcance(req);
      res.json(db.prepare(`SELECT * FROM unidades WHERE ${al.sql} ORDER BY tipo, id`).all(...al.args).map(filaUnidad));
    });
    app.post('/api/unidades', soloAdmin, (req, res) => {
      const { id, nombre, tipo, comuna, region } = req.body || {};
      const idN = String(id || '').trim().toUpperCase();
      if (!/^[A-Z0-9-]{3,32}$/.test(idN)) return res.status(400).json({ error: 'ID inválido (ej. PAT-LINARES-01)' });
      const apiKey = `nxu_${crypto.randomBytes(24).toString('base64url')}`;
      try {
        db.prepare('INSERT INTO unidades (id, nombre, tipo, comuna, region, api_key_hash) VALUES (?, ?, ?, ?, ?, ?)')
          .run(idN, String(nombre || idN).trim().slice(0, 60), TIPOS_UNIDAD.includes(tipo) ? tipo : 'guardia',
            req.usuario.comuna || comuna || null, region || null, sha256(apiKey));
      } catch (e) {
        return res.status(400).json({ error: /UNIQUE|PRIMARY/.test(e.message) ? 'Ya existe una unidad con ese ID' : e.message });
      }
      auditar(req, 'UNIDAD_CREAR', { id: idN, tipo });
      res.status(201).json({ id: idN, apiKey });
    });
    app.post('/api/unidades/:id/rotar', soloAdmin, (req, res) => {
      const apiKey = `nxu_${crypto.randomBytes(24).toString('base64url')}`;
      if (!db.prepare('UPDATE unidades SET api_key_hash = ? WHERE id = ?').run(sha256(apiKey), req.params.id).changes) {
        return res.status(404).json({ error: 'Unidad no encontrada' });
      }
      auditar(req, 'UNIDAD_ROTAR_CLAVE', { id: req.params.id });
      res.json({ id: req.params.id, apiKey });
    });

    // ---- incidentes (centro de mando)
    app.get('/api/mando/resumen', sesion, (req, res) => {
      const al = alcance(req);
      const desde = new Date(Date.now() - 86400e3).toISOString();
      const inc = db.prepare(`SELECT SUM(estado NOT IN ('resuelto','descartado')) abiertos, SUM(estado = 'abierto') sinAsignar,
        SUM(prioridad = 'alta' AND estado NOT IN ('resuelto','descartado')) altas, SUM(estado = 'resuelto' AND actualizado >= ?) resueltos24h
        FROM incidentes WHERE ${al.sql}`).get(desde, ...al.args);
      // Tiempo de respuesta: desde que se asigna la unidad hasta que marca "En el lugar"
      const tiempos = db.prepare(`SELECT MAX(CASE WHEN b.accion = 'Asignado' THEN b.ts END) asignado, MIN(CASE WHEN b.accion = 'En el lugar' THEN b.ts END) llegada
        FROM incidentes i JOIN incidentes_bitacora b ON b.incidente = i.id WHERE i.actualizado >= ? AND ${al.sql.replace(/comuna/g, 'i.comuna')}
        GROUP BY i.id HAVING llegada IS NOT NULL AND asignado IS NOT NULL`).all(desde, ...al.args)
        .map((r) => Math.max(0, (Date.parse(r.llegada) - Date.parse(r.asignado)) / 60e3));
      const u = db.prepare(`SELECT SUM(ultimo_contacto >= ? AND estado = 'disponible') disponibles, SUM(ultimo_contacto >= ? AND estado = 'ocupada') ocupadas
        FROM unidades WHERE activo = 1 AND ${al.sql}`).get(enLinea(), enLinea(), ...al.args);
      res.json({
        abiertos: inc.abiertos || 0, sinAsignar: inc.sinAsignar || 0, altas: inc.altas || 0, resueltos24h: inc.resueltos24h || 0,
        unidadesDisponibles: u.disponibles || 0, unidadesOcupadas: u.ocupadas || 0,
        llegadaPromedioMin: tiempos.length ? Math.round(tiempos.reduce((a, b) => a + b, 0) / tiempos.length) : null,
      });
    });

    app.get('/api/incidentes', sesion, (req, res) => {
      const al = alcance(req);
      const abiertos = req.query.todos !== '1';
      const filas = db.prepare(`SELECT * FROM incidentes WHERE ${al.sql} ${abiertos ? "AND estado NOT IN ('resuelto','descartado')" : 'AND actualizado >= ?'}
        ORDER BY CASE prioridad WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, CASE estado WHEN 'abierto' THEN 0 ELSE 1 END, actualizado DESC LIMIT 100`)
        .all(...al.args, ...(abiertos ? [] : [new Date(Date.now() - 86400e3).toISOString()]));
      res.json(filas.map((i) => fila(i, { conSugerencias: i.estado === 'abierto', conPrediccion: true })));
    });

    app.post('/api/incidentes', sesion, (req, res) => {
      const b = req.body || {};
      const lat = Number(b.lat), lng = Number(b.lng);
      if (!String(b.titulo || '').trim()) return res.status(400).json({ error: 'Indique qué ocurre' });
      if (!geo.coordValida(lat, lng)) return res.status(400).json({ error: 'Indique la ubicación (latitud y longitud)' });
      const inc = crear({ origen: 'manual', tipo: String(b.tipo || 'aviso').slice(0, 30), titulo: b.titulo, detalle: b.detalle,
        prioridad: b.prioridad, lat, lng, comuna: req.usuario.comuna || b.comuna || null }, req.usuario.usuario);
      auditar(req, 'INCIDENTE_CREAR', { id: inc.id, titulo: inc.titulo });
      res.status(201).json(fila(inc, { conSugerencias: true }));
    });

    app.get('/api/incidentes/:id', sesion, (req, res) => {
      const inc = incidenteVisible(req);
      if (!inc) return res.status(404).json({ error: 'Incidente no encontrado' });
      res.json({ ...fila(inc, { conSugerencias: true }),
        bitacora: db.prepare('SELECT ts, quien, accion, nota, lat, lng FROM incidentes_bitacora WHERE incidente = ? ORDER BY id').all(inc.id) });
    });

    app.post('/api/incidentes/:id/asignar', sesion, (req, res) => {
      const inc = incidenteVisible(req);
      if (!inc) return res.status(404).json({ error: 'Incidente no encontrado' });
      if (CERRADOS.includes(inc.estado)) return res.status(409).json({ error: 'El incidente ya está cerrado' });
      const al = alcance(req);
      const u = db.prepare(`SELECT * FROM unidades WHERE id = ? AND activo = 1 AND ${al.sql}`).get(String(req.body?.unidad || ''), ...al.args);
      if (!u) return res.status(404).json({ error: 'Unidad no encontrada' });
      const otro = db.prepare("SELECT id FROM incidentes WHERE unidad = ? AND id != ? AND estado NOT IN ('resuelto','descartado')").get(u.id, inc.id);
      if (otro) return res.status(409).json({ error: `${u.nombre} ya está en el incidente #${otro.id}` });
      if (inc.unidad && inc.unidad !== u.id) db.prepare("UPDATE unidades SET estado = 'disponible' WHERE id = ?").run(inc.unidad);
      db.prepare("UPDATE incidentes SET unidad = ?, estado = 'asignado', actualizado = ? WHERE id = ?").run(u.id, ahora(), inc.id);
      db.prepare("UPDATE unidades SET estado = 'ocupada' WHERE id = ?").run(u.id);
      bitacora(inc.id, req.usuario.usuario, 'Asignado', `${u.nombre} (${u.id})`);
      auditar(req, 'INCIDENTE_ASIGNAR', { id: inc.id, unidad: u.id });
      notificador.aviso(`📡 *Incidente #${inc.id} asignado a ${u.nombre}*\n${inc.titulo}${inc.lat != null ? `\nUbicación: ${mapa(inc.lat, inc.lng)}` : ''}`);
      res.json(fila(db.prepare('SELECT * FROM incidentes WHERE id = ?').get(inc.id)));
    });

    app.patch('/api/incidentes/:id', sesion, (req, res) => {
      const inc = incidenteVisible(req);
      if (!inc) return res.status(404).json({ error: 'Incidente no encontrado' });
      const { estado, nota, prioridad, encuentro } = req.body || {};
      // Punto de intercepción: la misión de la unidad pasa a ese lugar (por ejemplo, la próxima cámara probable)
      if (encuentro && geo.coordValida(Number(encuentro.lat), Number(encuentro.lng))) {
        db.prepare('UPDATE incidentes SET lat = ?, lng = ?, actualizado = ? WHERE id = ?').run(Number(encuentro.lat), Number(encuentro.lng), ahora(), inc.id);
        bitacora(inc.id, req.usuario.usuario, 'Punto de intercepción', String(encuentro.lugar || '').slice(0, 120) || null, Number(encuentro.lat), Number(encuentro.lng));
      }
      if (prioridad && PRIORIDADES.includes(prioridad)) {
        db.prepare('UPDATE incidentes SET prioridad = ?, actualizado = ? WHERE id = ?').run(prioridad, ahora(), inc.id);
        bitacora(inc.id, req.usuario.usuario, `Prioridad ${prioridad}`);
      }
      if (estado) {
        if (!ESTADOS.includes(estado)) return res.status(400).json({ error: 'Estado inválido' });
        cambiarEstado(inc, estado, req.usuario.usuario, nota ? String(nota).slice(0, 300) : null);
      } else if (nota) {
        bitacora(inc.id, req.usuario.usuario, 'Nota', String(nota).slice(0, 300));
      }
      auditar(req, 'INCIDENTE_ACTUALIZAR', { id: inc.id, estado, prioridad });
      res.json(fila(db.prepare('SELECT * FROM incidentes WHERE id = ?').get(inc.id)));
    });

    app.get('/api/mapa/mando', sesion, (req, res) => {
      const al = alcance(req);
      res.json({
        unidades: db.prepare(`SELECT * FROM unidades WHERE activo = 1 AND lat IS NOT NULL AND ${al.sql}`).all(...al.args).map(filaUnidad),
        incidentes: db.prepare(`SELECT * FROM incidentes WHERE estado NOT IN ('resuelto','descartado') AND lat IS NOT NULL AND ${al.sql}`)
          .all(...al.args).map((i) => fila(i)),
      });
    });

    // ---- dispositivos: alarmas, botones de pánico, sensores (con la clave de una cámara o equipo registrado)
    const ritmoSensor = new Map(); // equipo -> marcas de tiempo del último minuto
    app.post('/api/sensores/evento', auth.requiereCamara, (req, res) => {
      const ahoraMs = Date.now();
      const marcas = (ritmoSensor.get(req.camara.id) || []).filter((t) => ahoraMs - t < 60e3);
      if (marcas.length >= 6) return res.status(429).json({ error: 'Demasiados eventos de este equipo; revise el sensor' });
      marcas.push(ahoraMs); ritmoSensor.set(req.camara.id, marcas);
      if (ritmoSensor.size > 5000) ritmoSensor.clear();
      const b = req.body || {};
      const tipo = String(b.tipo || 'alarma').toLowerCase().replace(/[^a-z_]/g, '').slice(0, 30) || 'alarma';
      const lat = geo.coordValida(Number(b.lat), Number(b.lng)) ? Number(b.lat) : req.camara.lat;
      const lng = geo.coordValida(Number(b.lat), Number(b.lng)) ? Number(b.lng) : req.camara.lng;
      const titulos = { panico: 'Botón de pánico activado', intrusion: 'Intrusión detectada', alarma: 'Alarma activada', incendio: 'Alarma de incendio' };
      const inc = crear({ origen: 'sensor', ref: req.camara.id, tipo, titulo: titulos[tipo] || `Sensor: ${tipo}`,
        detalle: [b.detalle, `${req.camara.nombre} (${req.camara.id})`].filter(Boolean).join('. '),
        prioridad: ['panico', 'intrusion', 'incendio'].includes(tipo) ? 'alta' : 'media',
        lat, lng, comuna: req.camara.comuna, region: req.camara.region }, req.camara.id);
      auditar(req, 'SENSOR_EVENTO', { incidente: inc.id, tipo });
      notificador.aviso(`🚨 *${inc.titulo}*\n${inc.detalle}${lat != null ? `\nUbicación: ${mapa(lat, lng)}` : ''}`);
      res.status(201).json({ incidente: inc.id });
    });

    // ---- app de terreno (celular de la unidad)
    app.post('/api/terreno/posicion', requiereUnidad, (req, res) => {
      const b = req.body || {};
      let lat = Number(b.lat), lng = Number(b.lng);
      if (!geo.coordValida(lat, lng)) return res.status(400).json({ error: 'Posición inválida' });
      // En la demostración pública no se guarda la ubicación real del visitante: se lo ubica en Linares
      if (demo && req.unidad.id === 'DEMO-VISITA') { lat = -35.8462 + (Math.random() - 0.5) * 0.002; lng = -71.5948 + (Math.random() - 0.5) * 0.002; }
      const estado = ['disponible', 'fuera'].includes(b.estado) && req.unidad.estado !== 'ocupada' ? b.estado : req.unidad.estado;
      db.prepare('UPDATE unidades SET lat = ?, lng = ?, precision_m = ?, estado = ? WHERE id = ?')
        .run(lat, lng, Number.isFinite(Number(b.precision)) ? Number(b.precision) : null, estado, req.unidad.id);
      res.json({ ok: true, estado });
    });

    app.get('/api/terreno/mision', requiereUnidad, (req, res) => {
      const inc = db.prepare("SELECT * FROM incidentes WHERE unidad = ? AND estado NOT IN ('resuelto','descartado') ORDER BY id DESC LIMIT 1").get(req.unidad.id);
      const u = db.prepare('SELECT * FROM unidades WHERE id = ?').get(req.unidad.id);
      res.json({
        unidad: { id: u.id, nombre: u.nombre, tipo: u.tipo, estado: u.estado },
        mision: inc ? { ...fila(inc), bitacora: db.prepare('SELECT ts, quien, accion, nota FROM incidentes_bitacora WHERE incidente = ? ORDER BY id DESC LIMIT 8').all(inc.id) } : null,
      });
    });

    app.post('/api/terreno/mision/:id', requiereUnidad, (req, res) => {
      const inc = db.prepare('SELECT * FROM incidentes WHERE id = ? AND unidad = ?').get(Number(req.params.id), req.unidad.id);
      if (!inc) return res.status(404).json({ error: 'Esta misión no está asignada a su unidad' });
      if (CERRADOS.includes(inc.estado)) return res.status(409).json({ error: 'La misión ya está cerrada' });
      const { accion, nota } = req.body || {};
      const notaN = nota ? String(nota).slice(0, 300) : null;
      const lat = req.unidad.lat, lng = req.unidad.lng;
      if (accion === 'apoyo') {
        bitacora(inc.id, req.unidad.id, 'Pide apoyo', notaN, lat, lng);
        notificador.aviso(`🆘 *${req.unidad.nombre} pide apoyo* en incidente #${inc.id}\n${inc.titulo}${lat != null ? `\nUbicación: ${mapa(lat, lng)}` : ''}${notaN ? `\n${notaN}` : ''}`);
      } else if (accion === 'nota' && notaN) {
        bitacora(inc.id, req.unidad.id, 'Nota', notaN, lat, lng);
      } else if (['en_camino', 'en_lugar', 'resuelto'].includes(accion)) {
        cambiarEstado(inc, accion, req.unidad.id, notaN, lat, lng);
      } else {
        return res.status(400).json({ error: 'Acción inválida (en_camino, en_lugar, resuelto, apoyo, nota)' });
      }
      req.camara = { id: req.unidad.id };
      auditar(req, 'TERRENO_ACCION', { incidente: inc.id, accion });
      res.json(fila(db.prepare('SELECT * FROM incidentes WHERE id = ?').get(inc.id)));
    });

    // ---- comando de voz: el centro de mando transmite órdenes habladas a terreno ----
    const DESDE_ORDENES = () => new Date(Date.now() - 3 * 3600e3).toISOString(); // 3 h

    // Transmitir una orden a terreno (micrófono → texto → la lee el audífono en terreno)
    app.post('/api/comando/voz', sesion, (req, res) => {
      const b = req.body || {};
      const texto = String(b.texto || '').trim().slice(0, 500);
      if (!texto) return res.status(400).json({ error: 'Indique la orden a transmitir' });
      const destino = /^(todos|tipo:(guardia|patrulla|brigada|bomberos|rescate|tecnico)|[A-Z0-9-]{3,32})$/.test(String(b.destino || 'todos'))
        ? String(b.destino) : 'todos';
      const prioridad = b.prioridad === 'urgente' ? 'urgente' : 'normal';
      const r = db.prepare('INSERT INTO ordenes_voz (ts, emisor, texto, destino, prioridad, comuna, region) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(ahora(), req.usuario.usuario, texto, destino, prioridad, req.usuario.comuna || null, null);
      auditar(req, 'COMANDO_VOZ', { id: r.lastInsertRowid, destino, prioridad });
      res.status(201).json({ id: r.lastInsertRowid, ts: ahora(), destino, prioridad, texto });
    });

    // Historial de transmisiones + cuántas unidades acusaron recibo
    app.get('/api/comando/voz', sesion, (req, res) => {
      const al = alcance(req);
      const filas = db.prepare(`SELECT * FROM ordenes_voz WHERE ts >= ? AND (comuna IS NULL OR ${al.sql})
        ORDER BY id DESC LIMIT 30`).all(DESDE_ORDENES(), ...al.args);
      res.json(filas.map((o) => ({
        id: o.id, ts: o.ts, emisor: o.emisor, texto: o.texto, destino: o.destino, prioridad: o.prioridad, comuna: o.comuna,
        acuses: db.prepare('SELECT COUNT(*) n FROM ordenes_ack WHERE orden = ?').get(o.id).n,
      })));
    });

    // Terreno: órdenes vigentes para esta unidad (el audífono las lee)
    app.get('/api/terreno/ordenes', requiereUnidad, (req, res) => {
      const u = req.unidad;
      const filas = db.prepare(`SELECT * FROM ordenes_voz WHERE ts >= ?
        AND (destino = 'todos' OR destino = ? OR destino = ?)
        AND (comuna IS NULL OR comuna = ?)
        ORDER BY id DESC LIMIT 20`).all(DESDE_ORDENES(), u.id, 'tipo:' + u.tipo, u.comuna || '');
      const acks = new Set(db.prepare('SELECT orden FROM ordenes_ack WHERE unidad = ?').all(u.id).map((a) => a.orden));
      res.json(filas.map((o) => ({ id: o.id, ts: o.ts, emisor: o.emisor, texto: o.texto, prioridad: o.prioridad, acusada: acks.has(o.id) })));
    });

    // Terreno: acusar recibo de una orden ("enterado")
    app.post('/api/terreno/ordenes/:id/ack', requiereUnidad, (req, res) => {
      const id = Number(req.params.id);
      if (!db.prepare('SELECT id FROM ordenes_voz WHERE id = ?').get(id)) return res.status(404).json({ error: 'Orden no encontrada' });
      db.prepare('INSERT OR IGNORE INTO ordenes_ack (orden, unidad, ts) VALUES (?, ?, ?)').run(id, req.unidad.id, ahora());
      res.json({ ok: true });
    });

    // ---- chat de equipos: mensajería bidireccional mando <-> unidades ----
    const CANALES = ['general', 'patrullas', 'guardias', 'mando'];
    const canalOK = (c) => (CANALES.includes(String(c || 'general')) ? String(c || 'general') : 'general');
    const serialMsg = (m) => ({ id: m.id, ts: m.ts, canal: m.canal, autorTipo: m.autor_tipo, autorId: m.autor_id, autor: m.autor_nombre, texto: m.texto, lat: m.lat, lng: m.lng });
    const coord = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

    // Operador (centro de mando)
    app.get('/api/chat/mensajes', sesion, (req, res) => {
      const canal = canalOK(req.query.canal);
      const desde = Number(req.query.desde || 0) || 0;
      const al = alcance(req);
      const filas = db.prepare(`SELECT * FROM chat_mensajes WHERE canal = ? AND id > ? AND (comuna IS NULL OR ${al.sql}) ORDER BY id ASC LIMIT 200`)
        .all(canal, desde, ...al.args);
      res.json(filas.map(serialMsg));
    });
    app.post('/api/chat/mensajes', sesion, (req, res) => {
      const canal = canalOK(req.body && req.body.canal);
      const lat = coord(req.body && req.body.lat); const lng = coord(req.body && req.body.lng);
      const texto = String((req.body && req.body.texto) || '').trim().slice(0, 1000) || (lat != null ? '📍 Ubicación compartida' : '');
      if (!texto) return res.status(400).json({ error: 'Mensaje vacío' });
      const r = db.prepare('INSERT INTO chat_mensajes (ts, canal, autor_tipo, autor_id, autor_nombre, texto, lat, lng, comuna, region) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(ahora(), canal, 'operador', req.usuario.usuario, req.usuario.usuario, texto, lat, lng, req.usuario.comuna || null, null);
      auditar(req, 'CHAT_MSG', { canal, id: r.lastInsertRowid, ubic: lat != null });
      res.status(201).json({ id: r.lastInsertRowid });
    });

    // Terreno (unidad en el celular)
    app.get('/api/terreno/chat', requiereUnidad, (req, res) => {
      const canal = canalOK(req.query.canal);
      const desde = Number(req.query.desde || 0) || 0;
      const u = req.unidad;
      const filas = db.prepare('SELECT * FROM chat_mensajes WHERE canal = ? AND id > ? AND (comuna IS NULL OR comuna = ?) ORDER BY id ASC LIMIT 200')
        .all(canal, desde, u.comuna || '');
      res.json(filas.map(serialMsg));
    });
    app.post('/api/terreno/chat', requiereUnidad, (req, res) => {
      const canal = canalOK(req.body && req.body.canal);
      const lat = coord(req.body && req.body.lat); const lng = coord(req.body && req.body.lng);
      const texto = String((req.body && req.body.texto) || '').trim().slice(0, 1000) || (lat != null ? '📍 Mi ubicación' : '');
      if (!texto) return res.status(400).json({ error: 'Mensaje vacío' });
      const u = req.unidad;
      const r = db.prepare('INSERT INTO chat_mensajes (ts, canal, autor_tipo, autor_id, autor_nombre, texto, lat, lng, comuna, region) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(ahora(), canal, 'unidad', u.id, u.nombre || u.id, texto, lat, lng, u.comuna || null, null);
      res.status(201).json({ id: r.lastInsertRowid });
    });
  }

  /**
   * Mantención: una cámara sin señal por más de `minutos` abre un incidente técnico de prioridad baja;
   * cuando vuelve, se cierra solo. Así ninguna cámara queda ciega sin que alguien lo sepa.
   */
  function revisarCamaras(minutos = 15) {
    const limite = new Date(Date.now() - minutos * 60e3).toISOString();
    const caidas = db.prepare('SELECT * FROM camaras WHERE activa = 1 AND ultimo_contacto IS NOT NULL AND ultimo_contacto < ?').all(limite);
    const abiertos = new Map(db.prepare("SELECT id, ref, unidad FROM incidentes WHERE origen = 'sensor' AND tipo = 'camara_sin_senal' AND estado NOT IN ('resuelto','descartado')")
      .all().map((i) => [i.ref, i]));
    for (const c of caidas) {
      if (abiertos.has(c.id)) continue;
      crear({ origen: 'sensor', ref: c.id, tipo: 'camara_sin_senal', prioridad: 'baja', titulo: `Cámara sin señal: ${c.nombre || c.id}`,
        detalle: `${c.ubicacion || ''}${c.comuna ? `, ${c.comuna}` : ''} (${c.id}). Último contacto ${new Date(c.ultimo_contacto).toISOString().slice(11, 16)} UTC`,
        lat: c.lat, lng: c.lng, comuna: c.comuna, region: c.region }, 'sistema');
    }
    for (const [camId, inc] of abiertos) {
      const c = db.prepare('SELECT ultimo_contacto FROM camaras WHERE id = ?').get(camId);
      if (c && c.ultimo_contacto >= limite) {
        cambiarEstado({ ...db.prepare('SELECT * FROM incidentes WHERE id = ?').get(inc.id) }, 'resuelto', 'sistema', 'La cámara volvió a transmitir');
      }
    }
  }
  /**
   * Protocolo enjambre: un dron que iba EN VUELO y pierde el enlace por más de
   * `minutos` abre un incidente urgente de "posible ataque / dron caído" en su
   * última posición conocida, para converger sensores y unidades a recuperarlo
   * (NEXUS no pilota: el vuelo de apoyo lo ejecutan los pilotos). Si el dron
   * recupera enlace, se cierra solo.
   */
  function revisarDrones(minutos = 1.5) {
    const limite = new Date(Date.now() - minutos * 60e3).toISOString();
    const caidos = db.prepare('SELECT * FROM drones WHERE en_vuelo = 1 AND ultimo_contacto IS NOT NULL AND ultimo_contacto < ?').all(limite);
    const abiertos = new Map(db.prepare("SELECT id, ref FROM incidentes WHERE origen = 'sensor' AND tipo = 'dron_caido' AND estado NOT IN ('resuelto','descartado')")
      .all().map((i) => [i.ref, i]));
    for (const d of caidos) {
      if (abiertos.has(d.id)) continue;
      crear({ origen: 'sensor', ref: d.id, tipo: 'dron_caido', prioridad: 'alta',
        titulo: `Dron sin enlace en vuelo: ${d.nombre || d.id} — posible ataque`,
        detalle: `Enlace perdido en vuelo${d.altitud != null ? ` a ${Math.round(d.altitud)} m` : ''}. Última posición conocida. Protocolo enjambre: converger ISR y unidades a recuperarlo.`,
        lat: d.lat, lng: d.lng, comuna: d.comuna, region: d.region }, 'sistema');
    }
    for (const [dronId, inc] of abiertos) {
      const d = db.prepare('SELECT ultimo_contacto FROM drones WHERE id = ?').get(dronId);
      if (d && d.ultimo_contacto >= limite) {
        cambiarEstado({ ...db.prepare('SELECT * FROM incidentes WHERE id = ?').get(inc.id) }, 'resuelto', 'sistema', 'El dron recuperó el enlace');
      }
    }
  }

  const temporizador = setInterval(() => { try { revisarCamaras(); revisarDrones(); } catch { /* reintenta */ } }, 60e3);
  temporizador.unref();

  return { crear, desdeAlertaPatente, desdeDeteccion, sugerir, registrarRutas, revisarCamaras, revisarDrones };
}

module.exports = { crearMando, ESTADOS, TIPOS_UNIDAD };
