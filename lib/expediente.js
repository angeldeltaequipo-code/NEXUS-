/**
 * NEXUS-LPR — Expediente de evidencia.
 *
 * Reúne en un documento todas las lecturas de una patente en un período (hora, cámara, lugar,
 * coordenadas, confianza, color y la huella SHA-256 de cada foto), el encargo si existe y el
 * recorrido calculado. El contenido se congela en la base de datos y se sella:
 *   hash  = SHA-256 del contenido
 *   firma = HMAC-SHA-256(hash) con la clave de auditoría del servidor
 * Cualquiera con el folio y el hash puede confirmar en /verificar.html que el documento impreso
 * es idéntico al emitido, sin ver ningún dato personal.
 *
 * Solo se emite con motivo (N° de causa o requerimiento), queda en la auditoría, y está pensado
 * para entregarse a la autoridad que lo pide por la vía formal.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const geo = require('./geo');

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

function registrarExpedientes(app, ctx) {
  const { db, cfg, sesion, alcance, conMotivo, auditar, seg, claves, normalizar, version } = ctx;
  const firmar = (hash) => crypto.createHmac('sha256', claves.auditoria).update(hash).digest('hex');
  const limiteVerif = new Map();

  function nuevoFolio() {
    const anio = new Date().getFullYear();
    const n = db.prepare('SELECT COUNT(*) n FROM expedientes WHERE folio LIKE ?').get(`NX-${anio}-%`).n + 1;
    return `NX-${anio}-${String(n).padStart(6, '0')}`;
  }

  app.post('/api/expedientes', sesion, conMotivo, (req, res) => {
    const patente = normalizar(req.body?.patente);
    if (!patente) return res.status(400).json({ error: 'Indique una patente válida' });
    if (!req.motivo) return res.status(400).json({ error: 'El expediente exige un motivo (N° de causa o requerimiento)' });
    const dias = Math.min(Math.max(Number(req.body?.dias) || 30, 1), 365);
    const hasta = new Date(), desde = new Date(Date.now() - dias * 86400e3);
    const al = alcance(req);
    const filas = db.prepare(`SELECT * FROM eventos WHERE patente = ? AND timestamp BETWEEN ? AND ? AND ${al.sql} ORDER BY timestamp ASC LIMIT 2000`)
      .all(patente, desde.toISOString(), hasta.toISOString(), ...al.args);
    if (!filas.length) return res.status(404).json({ error: `Sin lecturas de ${patente} en los últimos ${dias} días` });

    const lecturas = filas.map((e, i) => {
      let foto = null;
      if (e.foto) {
        try { foto = { sha256: sha256(seg.descifrar(claves.fotos, fs.readFileSync(path.join(cfg.fotosDir, path.basename(e.foto))))) }; }
        catch { foto = { sha256: null, nota: 'archivo no disponible' }; }
      }
      return { n: i + 1, evento: e.id, timestamp: e.timestamp, camara: e.camara, ubicacion: e.pasaje, comuna: e.comuna, region: e.region,
        lat: e.lat, lng: e.lng, confianza: e.confianza, color: e.color, estado: e.estado, lecturaCruda: e.lectura_cruda, foto };
    });
    const puntos = filas.map((e) => ({ id: e.id, timestamp: e.timestamp, lat: e.lat, lng: e.lng, comuna: e.comuna }));
    const segmentos = geo.segmentosRuta(puntos);
    const hot = db.prepare('SELECT motivo, nivel, origen, creado FROM hotlist WHERE patente = ?').get(patente) || null;
    const folio = nuevoFolio();
    const contenido = {
      folio, emitido: new Date().toISOString(), sistema: `NEXUS-LPR ${version}`, nodo: cfg.nodoNombre || null,
      emisor: { usuario: req.usuario.usuario, rol: req.usuario.rol, alcance: req.usuario.comuna || 'nacional' },
      motivo: req.motivo, patente, periodo: { desde: desde.toISOString(), hasta: hasta.toISOString(), dias },
      encargo: hot,
      resumen: {
        lecturas: lecturas.length, conFoto: lecturas.filter((l) => l.foto).length,
        comunas: [...new Set(filas.map((e) => e.comuna).filter(Boolean))],
        primera: filas[0].timestamp, ultima: filas[filas.length - 1].timestamp,
        kmTotal: Math.round(segmentos.reduce((s, x) => s + x.km, 0)),
        tramosImposibles: segmentos.filter((x) => x.imposible).length,
      },
      lecturas, segmentos,
    };
    const texto = JSON.stringify(contenido);
    const hash = sha256(texto);
    db.prepare(`INSERT INTO expedientes (folio, creado, usuario, comuna, motivo, patente, lecturas, hash, firma, contenido)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(folio, contenido.emitido, req.usuario.usuario, req.usuario.comuna || null,
      req.motivo, patente, lecturas.length, hash, firmar(hash), texto);
    auditar(req, 'EXPEDIENTE_EMITIR', { folio, patente, lecturas: lecturas.length, motivo: req.motivo, hash });
    res.status(201).json({ folio, hash });
  });

  app.get('/api/expedientes', sesion, (req, res) => {
    const propios = req.usuario.rol === 'admin' && !req.usuario.comuna ? '1=1' : 'usuario = ?';
    res.json(db.prepare(`SELECT folio, creado, usuario, motivo, patente, lecturas, hash FROM expedientes WHERE ${propios} ORDER BY creado DESC LIMIT 100`)
      .all(...(propios === '1=1' ? [] : [req.usuario.usuario])));
  });

  app.get('/api/expedientes/:folio', sesion, (req, res) => {
    const x = db.prepare('SELECT * FROM expedientes WHERE folio = ?').get(String(req.params.folio));
    const puede = x && (x.usuario === req.usuario.usuario || (req.usuario.rol === 'admin' && (!req.usuario.comuna || req.usuario.comuna === x.comuna)));
    if (!puede) return res.status(404).json({ error: 'Expediente no encontrado' });
    const integro = sha256(x.contenido) === x.hash && crypto.timingSafeEqual(Buffer.from(firmar(x.hash)), Buffer.from(x.firma));
    auditar(req, 'EXPEDIENTE_VER', { folio: x.folio });
    res.set('Cache-Control', 'private, no-store');
    res.json({ contenido: JSON.parse(x.contenido), hash: x.hash, integro });
  });

  /** Verificación pública: solo confirma si el folio y el hash corresponden. No entrega datos. */
  app.get('/api/verificar', (req, res) => {
    const ip = req.ip, ahora = Date.now();
    const v = (limiteVerif.get(ip) || []).filter((t) => ahora - t < 60e3);
    if (v.length >= 20) return res.status(429).json({ error: 'Demasiadas consultas, espere un minuto' });
    v.push(ahora); limiteVerif.set(ip, v);
    if (limiteVerif.size > 5000) limiteVerif.clear();
    const folio = String(req.query.folio || '').trim().toUpperCase();
    const hash = String(req.query.hash || '').trim().toLowerCase();
    if (!/^NX-\d{4}-\d{6}$/.test(folio) || !/^[0-9a-f]{64}$/.test(hash)) return res.status(400).json({ error: 'Folio o código de integridad con formato inválido' });
    const x = db.prepare('SELECT folio, creado, lecturas, hash, firma, contenido FROM expedientes WHERE folio = ?').get(folio);
    if (!x) return res.json({ valido: false, razon: 'No existe un expediente con ese folio' });
    const integro = sha256(x.contenido) === x.hash && crypto.timingSafeEqual(Buffer.from(firmar(x.hash)), Buffer.from(x.firma));
    if (!integro) return res.json({ valido: false, razon: 'El registro del servidor no supera la verificación de integridad' });
    if (x.hash !== hash) return res.json({ valido: false, razon: 'El código no coincide: el documento fue modificado o no corresponde a este folio' });
    res.json({ valido: true, folio: x.folio, emitido: x.creado, lecturas: x.lecturas });
  });
}

module.exports = { registrarExpedientes };
