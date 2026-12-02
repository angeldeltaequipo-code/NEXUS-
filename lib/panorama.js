/**
 * NEXUS-LPR — Panorama: inteligencia agregada de la red.
 * Solo conteos (por día, hora, región, comuna, cámara y tipo de alerta). No entrega patentes:
 * para ver un vehículo hay que rastrearlo con motivo, como siempre.
 */
function registrarPanorama(app, { db, cfg, sesion, alcance }) {
  const TZ_OFFSET_H = () => {
    // Desfase de la zona horaria configurada respecto de UTC, para agrupar por día y hora locales
    const d = new Date();
    const local = new Date(d.toLocaleString('en-US', { timeZone: cfg.timezone || 'America/Santiago' }));
    return Math.round((local - new Date(d.toLocaleString('en-US', { timeZone: 'UTC' }))) / 3600e3);
  };

  app.get('/api/panorama', sesion, (req, res) => {
    const al = alcance(req);
    const dias = Math.min(Math.max(Number(req.query.dias) || 7, 1), 90);
    const desde = new Date(Date.now() - dias * 86400e3).toISOString();
    const off = `${TZ_OFFSET_H() >= 0 ? '+' : ''}${TZ_OFFSET_H()} hours`;
    const w = `timestamp >= ? AND ${al.sql}`, a = [desde, ...al.args];

    const porDia = db.prepare(`SELECT date(timestamp, ?) dia, COUNT(*) lecturas, SUM(nivel IS NOT NULL) alertas
      FROM eventos WHERE ${w} GROUP BY dia ORDER BY dia`).all(off, ...a);
    const porHora = Array.from({ length: 24 }, (_, h) => ({ hora: h, lecturas: 0, alertas: 0 }));
    for (const r of db.prepare(`SELECT CAST(strftime('%H', timestamp, ?) AS INTEGER) h, COUNT(*) n, SUM(nivel IS NOT NULL) al
      FROM eventos WHERE ${w} GROUP BY h`).all(off, ...a)) { porHora[r.h].lecturas = r.n; porHora[r.h].alertas = r.al; }
    const porRegion = db.prepare(`SELECT COALESCE(region, 'Sin región') region, COUNT(*) lecturas, SUM(nivel IS NOT NULL) alertas,
      COUNT(DISTINCT camara) camaras FROM eventos WHERE ${w} GROUP BY region ORDER BY lecturas DESC`).all(...a);
    const comunasAlertas = db.prepare(`SELECT comuna, region, COUNT(*) alertas, COUNT(DISTINCT patente) vehiculos FROM eventos
      WHERE ${w} AND nivel IS NOT NULL AND comuna IS NOT NULL GROUP BY comuna ORDER BY alertas DESC LIMIT 10`).all(...a);
    const camarasAlertas = db.prepare(`SELECT camara, pasaje lugar, comuna, COUNT(*) alertas FROM eventos
      WHERE ${w} AND nivel IS NOT NULL GROUP BY camara ORDER BY alertas DESC LIMIT 8`).all(...a);
    const tipos = db.prepare(`SELECT COALESCE(tipo_alerta, 'HOTLIST') tipo, nivel, COUNT(*) n FROM eventos WHERE ${w} AND nivel IS NOT NULL
      GROUP BY tipo, nivel`).all(...a);
    const tot = db.prepare(`SELECT COUNT(*) lecturas, SUM(nivel IS NOT NULL) alertas, COUNT(DISTINCT patente) vehiculos,
      COUNT(DISTINCT CASE WHEN nivel IS NOT NULL THEN patente END) buscados, COUNT(DISTINCT comuna) comunas FROM eventos WHERE ${w}`).get(...a);
    const inc = db.prepare(`SELECT origen, COUNT(*) total, SUM(estado = 'resuelto') resueltos FROM incidentes
      WHERE creado >= ? AND ${al.sql} GROUP BY origen`).all(desde, ...al.args);
    res.json({ dias, totales: { ...tot, alertas: tot.alertas || 0 }, porDia, porHora, porRegion, comunasAlertas, camarasAlertas, tipos, incidentes: inc });
  });
}
module.exports = { registrarPanorama };
