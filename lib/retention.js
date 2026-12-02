/**
 * NEXUS-LPR — Retención automática de datos (Ley 21.719: plazo limitado,
 * proporcional a la finalidad).
 *
 *  - Lecturas sin alerta:   RETENTION_DAYS        (por defecto 30 días)
 *  - Lecturas con alerta:   ALERT_RETENTION_DAYS  (por defecto 365 días)
 *  - Auditoría:             AUDIT_RETENTION_DAYS  (por defecto 730 días)
 *  - Sesiones expiradas y hotlist vencida se limpian siempre.
 */
const fs = require('fs');
const path = require('path');

function purgar(db, cfg, log = console, bitacora = null) {
  const ahora = Date.now();
  const antes = (dias) => new Date(ahora - dias * 86400e3).toISOString();

  // Fotos de evidencia de eventos que se van a borrar
  const conFoto = db.prepare(`
    SELECT foto FROM eventos WHERE foto IS NOT NULL AND (
      (nivel IS NULL AND timestamp < ?) OR (nivel IS NOT NULL AND timestamp < ?))
  `).all(antes(cfg.retentionDays), antes(cfg.alertRetentionDays));
  for (const { foto } of conFoto) {
    try { fs.unlinkSync(path.join(cfg.fotosDir, path.basename(foto))); } catch { /* ya no existe */ }
  }

  // Fotos de lecturas normales (solo si SAVE_ALL_PHOTOS): plazo propio, más corto
  let fotosNormales = 0;
  if (cfg.fotosDias != null) {
    const viejas = db.prepare('SELECT id, foto FROM eventos WHERE nivel IS NULL AND foto IS NOT NULL AND timestamp < ?').all(antes(cfg.fotosDias));
    for (const { id, foto } of viejas) {
      try { fs.unlinkSync(path.join(cfg.fotosDir, path.basename(foto))); } catch { /* ya no existe */ }
      db.prepare('UPDATE eventos SET foto = NULL WHERE id = ?').run(id);
    }
    fotosNormales = viejas.length;
  }

  const tx = db.transaction(() => ({
    normales: db.prepare('DELETE FROM eventos WHERE nivel IS NULL AND timestamp < ?').run(antes(cfg.retentionDays)).changes,
    alertas: db.prepare('DELETE FROM eventos WHERE nivel IS NOT NULL AND timestamp < ?').run(antes(cfg.alertRetentionDays)).changes,
    incidentes: db.prepare("DELETE FROM incidentes WHERE actualizado < ? AND estado IN ('resuelto','descartado')").run(antes(cfg.alertRetentionDays)).changes,
    bitacoraInc: db.prepare('DELETE FROM incidentes_bitacora WHERE incidente NOT IN (SELECT id FROM incidentes)').run().changes,
    aereas: db.prepare('DELETE FROM detecciones_aereas WHERE timestamp < ?').run(antes(cfg.alertRetentionDays)).changes,
    auditoria: db.prepare('DELETE FROM auditoria WHERE ts < ?').run(antes(cfg.auditRetentionDays)).changes,
    sesiones: db.prepare('DELETE FROM sesiones WHERE expira < ?').run(new Date(ahora).toISOString()).changes,
    hotlistVencida: db.prepare("DELETE FROM hotlist WHERE vence IS NOT NULL AND vence < date('now')").run().changes,
  }));
  const r = { ...tx(), fotosNormales };
  if (r.normales || r.alertas || r.hotlistVencida || r.fotosNormales) {
    if (bitacora) bitacora.registrar({ usuario: 'sistema', accion: 'RETENCION_PURGA', detalle: r });
    else db.prepare('INSERT INTO auditoria (usuario, accion, detalle) VALUES (?, ?, ?)').run('sistema', 'RETENCION_PURGA', JSON.stringify(r));
    log.log(`[RETENCION] Purga: ${JSON.stringify(r)}`);
  }
  return r;
}

function programar(db, cfg, log, bitacora) {
  purgar(db, cfg, log, bitacora);
  return setInterval(() => purgar(db, cfg, log, bitacora), 60 * 60e3).unref(); // cada hora
}

module.exports = { purgar, programar };
