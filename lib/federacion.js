/**
 * NEXUS-LPR — Federación: nodo comunal ↔ hub nacional.
 *
 * Cada municipio (nodo) guarda TODOS sus datos localmente. Al hub nacional solo
 * viajan las ALERTAS (vehículos en la hotlist o con patente clonada): la red
 * nacional nunca ve el tránsito normal de nadie (minimización, Ley 21.719).
 *
 * En sentido inverso, el nodo descarga la hotlist nacional (encargos que el
 * hub publica) para detectar en su comuna vehículos buscados en todo Chile.
 *
 * Se activa con HUB_URL y HUB_NODE_KEY en .env. Sin ellos, no hace nada.
 */
function crearFederacion(cfg, db, log = console) {
  const activo = Boolean(cfg.hubUrl && cfg.hubNodeKey);
  const estado = { activo, ultimoEnvio: null, ultimaSync: null, error: null, hotlistNacional: 0 };

  async function llamar(metodo, ruta, cuerpo) {
    const r = await fetch(cfg.hubUrl.replace(/\/$/, '') + ruta, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'X-Node-Key': cfg.hubNodeKey },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`hub respondió HTTP ${r.status}`);
    return r.json();
  }

  /** Envía una alerta al hub; si falla queda en cola persistente. */
  async function enviarAlerta(evento) {
    if (!activo) return false;
    try {
      await llamar('POST', '/api/federacion/eventos', evento);
      estado.ultimoEnvio = new Date().toISOString();
      estado.error = null;
      return true;
    } catch (e) {
      db.prepare('INSERT INTO federacion_cola (payload) VALUES (?)').run(JSON.stringify(evento));
      estado.error = e.message;
      log.error(`[FEDERACION] Alerta en cola (${e.message})`);
      return false;
    }
  }

  async function vaciarCola() {
    if (!activo) return 0;
    const filas = db.prepare('SELECT * FROM federacion_cola ORDER BY id LIMIT 200').all();
    let enviados = 0;
    for (const f of filas) {
      try {
        await llamar('POST', '/api/federacion/eventos', JSON.parse(f.payload));
        db.prepare('DELETE FROM federacion_cola WHERE id = ?').run(f.id);
        enviados++;
      } catch (e) {
        db.prepare('UPDATE federacion_cola SET intentos = intentos + 1 WHERE id = ?').run(f.id);
        estado.error = e.message;
        break; // hub caído: reintentar en el próximo ciclo
      }
    }
    // Las alertas no se acumulan para siempre: descartar las de más de 7 días
    db.prepare("DELETE FROM federacion_cola WHERE creado < strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')").run();
    if (enviados) estado.ultimoEnvio = new Date().toISOString();
    return enviados;
  }

  /** Descarga la hotlist nacional. Los encargos locales tienen prioridad. */
  async function sincronizarHotlist() {
    if (!activo) return null;
    try {
      const lista = await llamar('GET', '/api/federacion/hotlist');
      const tx = db.transaction(() => {
        const upsert = db.prepare(`
          INSERT INTO hotlist (patente, motivo, nivel, vence, creado_por, origen) VALUES (?, ?, ?, ?, 'hub-nacional', 'nacional')
          ON CONFLICT(patente) DO UPDATE SET motivo = excluded.motivo, nivel = excluded.nivel, vence = excluded.vence
          WHERE hotlist.origen = 'nacional'`);
        const vigentes = new Set();
        for (const h of lista) {
          if (!h || typeof h.patente !== 'string' || !['CRITICA', 'PRECAUCION'].includes(h.nivel)) continue;
          upsert.run(h.patente, String(h.motivo || 'Encargo nacional').slice(0, 120), h.nivel, h.vence || null);
          vigentes.add(h.patente);
        }
        // Quitar encargos nacionales que el hub ya no publica (vehículo recuperado)
        for (const { patente } of db.prepare("SELECT patente FROM hotlist WHERE origen = 'nacional'").all()) {
          if (!vigentes.has(patente)) db.prepare("DELETE FROM hotlist WHERE patente = ? AND origen = 'nacional'").run(patente);
        }
        return vigentes.size;
      });
      estado.hotlistNacional = tx();
      estado.ultimaSync = new Date().toISOString();
      estado.error = null;
      return estado.hotlistNacional;
    } catch (e) {
      estado.error = e.message;
      log.error(`[FEDERACION] No se pudo sincronizar hotlist nacional: ${e.message}`);
      return null;
    }
  }

  function programar() {
    if (!activo) return null;
    log.log(`[FEDERACION] Conectado al hub nacional ${cfg.hubUrl}`);
    const ciclo = async () => { await vaciarCola(); await sincronizarHotlist(); };
    setTimeout(ciclo, 5e3).unref();
    return setInterval(ciclo, cfg.hubSyncSeg * 1000).unref();
  }

  function info() {
    return { ...estado, pendientes: db.prepare('SELECT COUNT(*) n FROM federacion_cola').get().n, hub: activo ? cfg.hubUrl : null };
  }

  return { activo, enviarAlerta, vaciarCola, sincronizarHotlist, programar, info };
}

module.exports = { crearFederacion };
