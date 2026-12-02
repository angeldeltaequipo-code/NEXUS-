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

/**
 * Informe mensual (para el concejo municipal o el directorio): resultados del mes, en cifras.
 * Solo conteos y tiempos; ninguna patente.
 */
function registrarInforme(app, { db, cfg, sesion, alcance, auditar }) {
  app.get('/api/informe', sesion, (req, res) => {
    const al = alcance(req);
    const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : new Date().toISOString().slice(0, 7);
    const [a, m] = mes.split('-').map(Number);
    // Límites del mes en hora local (Chile), no en UTC
    const tz = cfg.timezone || 'America/Santiago';
    const offH = (fecha) => Math.round((new Date(fecha.toLocaleString('en-US', { timeZone: 'UTC' })) - new Date(fecha.toLocaleString('en-US', { timeZone: tz }))) / 3600e3);
    const ini = new Date(Date.UTC(a, m - 1, 1)), fin = new Date(Date.UTC(a, m, 1));
    const desde = new Date(ini.getTime() + offH(ini) * 3600e3).toISOString(), hasta = new Date(fin.getTime() + offH(fin) * 3600e3).toISOString();
    const w = `timestamp >= ? AND timestamp < ? AND ${al.sql}`, args = [desde, hasta, ...al.args];
    const lect = db.prepare(`SELECT COUNT(*) lecturas, COUNT(DISTINCT patente) vehiculos, SUM(nivel = 'CRITICA') criticas,
      SUM(nivel = 'PRECAUCION') precaucion, SUM(tipo_alerta = 'CLONACION') clonaciones,
      COUNT(DISTINCT CASE WHEN nivel IS NOT NULL THEN patente END) buscados FROM eventos WHERE ${w}`).get(...args);
    const wi = `creado >= ? AND creado < ? AND ${al.sql}`;
    const inc = db.prepare(`SELECT origen, COUNT(*) total, SUM(estado = 'resuelto') resueltos, SUM(estado = 'descartado') descartados
      FROM incidentes WHERE ${wi} GROUP BY origen`).all(...args);
    const tiempos = db.prepare(`SELECT MAX(CASE WHEN b.accion = 'Asignado' THEN b.ts END) asignado, MIN(CASE WHEN b.accion = 'En el lugar' THEN b.ts END) llegada
      FROM incidentes i JOIN incidentes_bitacora b ON b.incidente = i.id WHERE i.creado >= ? AND i.creado < ? AND ${al.sql.replace(/comuna/g, 'i.comuna')}
      GROUP BY i.id HAVING llegada IS NOT NULL AND asignado IS NOT NULL`).all(...args)
      .map((r) => Math.max(0, (Date.parse(r.llegada) - Date.parse(r.asignado)) / 60e3)).sort((x, y) => x - y);
    const mediana = tiempos.length ? tiempos[Math.floor(tiempos.length / 2)] : null;
    const camaras = db.prepare(`SELECT COUNT(*) total, SUM(ultimo_contacto >= ?) online FROM camaras WHERE activa = 1 AND ${al.sql}`)
      .get(new Date(Date.now() - (cfg.camaraOfflineMin || 3) * 60e3).toISOString(), ...al.args);
    const busquedas = db.prepare(`SELECT COUNT(*) n FROM auditoria WHERE ts >= ? AND ts < ? AND accion IN ('RASTREO_PATENTE','BUSQUEDA','BUSQUEDA_LUGARES','BUSQUEDA_CONVOY','HISTORIAL_CONSULTA')`).get(desde, hasta).n;
    const expedientes = db.prepare('SELECT COUNT(*) n FROM expedientes WHERE creado >= ? AND creado < ?').get(desde, hasta).n;
    const comunas = db.prepare(`SELECT comuna, COUNT(*) lecturas, SUM(nivel IS NOT NULL) alertas FROM eventos WHERE ${w} AND comuna IS NOT NULL
      GROUP BY comuna ORDER BY alertas DESC, lecturas DESC LIMIT 10`).all(...args);
    const aereo = db.prepare(`SELECT SUM(tipo = 'persona') personas, SUM(tipo = 'fuego') fuegos, SUM(estado = 'rescatada') rescatadas
      FROM detecciones_aereas WHERE ${w}`).get(...args);
    auditar(req, 'INFORME_MENSUAL', { mes });
    res.json({
      mes, organizacion: cfg.nodoNombre, alcance: req.usuario.comuna || 'nacional', emitido: new Date().toISOString(),
      lecturas: { ...lect, criticas: lect.criticas || 0, precaucion: lect.precaucion || 0, clonaciones: lect.clonaciones || 0 },
      incidentes: inc, respuesta: { casos: tiempos.length, promedioMin: tiempos.length ? Math.round(tiempos.reduce((x, y) => x + y, 0) / tiempos.length) : null,
        medianaMin: mediana == null ? null : Math.round(mediana) },
      camaras: { total: camaras.total, online: camaras.online || 0 }, busquedas, expedientes, comunas,
      aereo: { personas: aereo.personas || 0, fuegos: aereo.fuegos || 0, rescatadas: aereo.rescatadas || 0 },
    });
  });
}
module.exports.registrarInforme = registrarInforme;
