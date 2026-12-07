/** NEXUS-LPR — Geografía: regiones de Chile, distancias y detección de clonación */

const REGIONES = [
  'Arica y Parinacota', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso',
  'Metropolitana', "O'Higgins", 'Maule', 'Ñuble', 'Biobío', 'La Araucanía', 'Los Ríos',
  'Los Lagos', 'Aysén', 'Magallanes',
];

const COLORES = ['blanco', 'gris', 'negro', 'rojo', 'azul', 'verde', 'amarillo', 'naranjo', 'cafe', 'morado'];
const CONECTIVIDADES = ['fibra', '4g', 'starlink', 'radio'];
const ENERGIAS = ['red', 'solar'];

/** Coordenadas válidas dentro del territorio chileno (incluye Isla de Pascua y Juan Fernández). */
function coordValida(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat <= -17 && lat >= -56.5 && lng <= -66 && lng >= -110;
}

/** Distancia en km entre dos puntos (fórmula de haversine). */
function distanciaKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Detecta una posible patente clonada: la misma patente leída en dos lugares
 * tan lejanos que ningún vehículo pudo recorrer la distancia en ese tiempo.
 *
 * Reglas (conservadoras para evitar falsas alarmas):
 *  - lecturas separadas por menos de VENTANA_H horas
 *  - distancia mayor a DIST_MIN_KM (descarta error de GPS / cámaras vecinas)
 *  - velocidad implícita mayor a VEL_MAX_KMH (ni por autopista es posible)
 */
const VENTANA_H = 6, DIST_MIN_KM = 40, VEL_MAX_KMH = 220;

/** Instante en milisegundos de un timestamp, o null si no es una fecha válida. */
function msValido(ts) {
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

function evaluarClonacion(anterior, actual) {
  if (!anterior || !coordValida(anterior.lat, anterior.lng) || !coordValida(actual.lat, actual.lng)) return null;
  // Sin dos timestamps válidos no se puede estimar la velocidad: no se alarma (conservador).
  const msA = msValido(anterior.timestamp), msB = msValido(actual.timestamp);
  if (msA == null || msB == null) return null;
  const horas = Math.abs(msB - msA) / 3600e3;
  if (horas > VENTANA_H) return null;
  const km = distanciaKm(anterior.lat, anterior.lng, actual.lat, actual.lng);
  if (km < DIST_MIN_KM) return null;
  const kmh = km / Math.max(horas, 1 / 60);
  if (kmh < VEL_MAX_KMH) return null;
  return { km: Math.round(km), minutos: Math.round(horas * 60), kmh: Math.round(kmh) };
}

/** Segmentos de una ruta ordenada en el tiempo, con distancia y velocidad. */
function segmentosRuta(puntos) {
  const out = [];
  for (let i = 1; i < puntos.length; i++) {
    const a = puntos[i - 1], b = puntos[i];
    if (!coordValida(a.lat, a.lng) || !coordValida(b.lat, b.lng)) continue;
    const km = distanciaKm(a.lat, a.lng, b.lat, b.lng);
    const msA = msValido(a.timestamp), msB = msValido(b.timestamp);
    // Sin tiempos válidos se informa la distancia, pero nunca se marca "imposible"
    // (no hay base para afirmar la velocidad → se evita una falsa alarma).
    const horas = (msA != null && msB != null) ? (msB - msA) / 3600e3 : null;
    const kmh = horas != null && horas > 0 ? km / horas : null;
    out.push({
      desde: a.id, hasta: b.id, km: Math.round(km * 10) / 10,
      minutos: horas != null ? Math.round(horas * 60) : null,
      kmh: kmh == null ? null : Math.round(kmh),
      imposible: horas != null && km >= DIST_MIN_KM && (kmh == null || kmh >= VEL_MAX_KMH),
    });
  }
  return out;
}

module.exports = {
  REGIONES, COLORES, CONECTIVIDADES, ENERGIAS, coordValida, distanciaKm, evaluarClonacion, segmentosRuta,
  VEL_MAX_KMH, DIST_MIN_KM, VENTANA_H,
};
