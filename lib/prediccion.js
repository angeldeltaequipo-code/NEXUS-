/**
 * NEXUS-LPR — Predicción de próximas cámaras.
 *
 * Con el historial de la red (30 días) se aprende cómo se mueve el tránsito entre cámaras:
 * de cada lectura se toma la siguiente lectura del mismo vehículo, si ocurrió dentro de 90 min
 * en otra cámara. Así se obtiene, para cada cámara, a qué cámaras suelen llegar los vehículos
 * después y en cuánto tiempo (mediana).
 *
 * Cuando un vehículo buscado pasa por una cámara, NEXUS muestra las próximas cámaras más
 * probables para que el operador ubique una unidad antes de que llegue. Solo usa conteos
 * agregados entre cámaras: el modelo no guarda ninguna patente.
 */
const CACHE_MS = 10 * 60e3;
const VENTANA_MIN = 90;
const MIN_CASOS = 2;

function crearPrediccion(db) {
  let cache = { t: 0, modelo: new Map() };

  function entrenar() {
    const desde = new Date(Date.now() - 30 * 86400e3).toISOString();
    const filas = db.prepare(`
      SELECT camara de, sig, (julianday(sig_ts) - julianday(timestamp)) * 1440 AS minutos FROM (
        SELECT camara, timestamp,
          LEAD(camara) OVER (PARTITION BY patente ORDER BY timestamp) AS sig,
          LEAD(timestamp) OVER (PARTITION BY patente ORDER BY timestamp) AS sig_ts
        FROM eventos WHERE timestamp >= ?
      ) WHERE sig IS NOT NULL AND sig != camara AND (julianday(sig_ts) - julianday(timestamp)) * 1440 <= ?`).all(desde, VENTANA_MIN);
    const modelo = new Map();
    for (const f of filas) {
      if (!modelo.has(f.de)) modelo.set(f.de, new Map());
      const destinos = modelo.get(f.de);
      if (!destinos.has(f.sig)) destinos.set(f.sig, []);
      destinos.get(f.sig).push(f.minutos);
    }
    cache = { t: Date.now(), modelo };
  }

  /** Próximas cámaras desde `camara`: [{ camara, probabilidad, minutos, casos }] */
  function siguientes(camara, limite = 3) {
    if (Date.now() - cache.t > CACHE_MS) entrenar();
    const destinos = cache.modelo.get(camara);
    if (!destinos) return [];
    const total = [...destinos.values()].reduce((s, l) => s + l.length, 0);
    return [...destinos.entries()]
      .filter(([, l]) => l.length >= MIN_CASOS)
      .map(([c, l]) => {
        const o = [...l].sort((a, b) => a - b);
        return { camara: c, probabilidad: Math.round((l.length / total) * 100), minutos: Math.max(1, Math.round(o[Math.floor(o.length / 2)])), casos: l.length };
      })
      .sort((a, b) => b.probabilidad - a.probabilidad).slice(0, limite);
  }

  return { siguientes, entrenar };
}

module.exports = { crearPrediccion };
