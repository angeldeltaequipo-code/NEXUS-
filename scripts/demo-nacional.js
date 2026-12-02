#!/usr/bin/env node
/**
 * NEXUS-LPR — Datos de demostración de la Red Nacional.
 * Usa la API real (como lo harían las cámaras), contra un servidor en marcha.
 *
 *   node scripts/demo-nacional.js --url http://localhost:3000 --usuario admin --password <clave> [--vivo]
 *
 * Crea ~38 cámaras de Arica a Punta Arenas, telemetría de nodos Starlink/solar,
 * encargos en la hotlist y dos casos: un auto robado que viaja por la Ruta 5
 * de Santiago a Linares, y una patente clonada vista en Santiago y Antofagasta.
 * Con --vivo sigue generando tránsito cada pocos segundos (para presentaciones).
 * SOLO PARA DEMOSTRACIONES: no usar en un servidor con datos reales.
 */
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, l) => {
  if (x.startsWith('--')) a.push([x.slice(2), l[i + 1] && !l[i + 1].startsWith('--') ? l[i + 1] : true]);
  return a;
}, []));
const URL_BASE = (args.url || 'http://localhost:3000').replace(/\/$/, '');
const USUARIO = args.usuario || 'admin';
const PASSWORD = args.password || process.env.ADMIN_PASSWORD;
if (!PASSWORD) { console.error('Indique --password (o ADMIN_PASSWORD)'); process.exit(1); }

// id, comuna, región, lat, lng, conectividad, energía, nombre
const CAMARAS = [
  ['CAM-ARI-CHACALLUTA', 'Arica', 'Arica y Parinacota', -18.3170, -70.3140, 'starlink', 'solar', 'Paso fronterizo Chacalluta'],
  ['CAM-ARI-CENTRO', 'Arica', 'Arica y Parinacota', -18.4783, -70.3126, 'fibra', 'red', 'Av. Santa María'],
  ['CAM-IQQ-CENTRO', 'Iquique', 'Tarapacá', -20.2307, -70.1357, 'fibra', 'red', 'Av. Arturo Prat'],
  ['CAM-AHOSP-01', 'Alto Hospicio', 'Tarapacá', -20.2697, -70.1013, '4g', 'red', 'Ruta 16'],
  ['CAM-CAL-01', 'Calama', 'Antofagasta', -22.4567, -68.9237, '4g', 'red', 'Av. Granaderos'],
  ['CAM-ANF-CENTRO', 'Antofagasta', 'Antofagasta', -23.6509, -70.3975, 'fibra', 'red', 'Av. Argentina'],
  ['CAM-R5-TALTAL', 'Taltal', 'Antofagasta', -25.4000, -70.4800, 'starlink', 'solar', 'Ruta 5 Norte km 1.100'],
  ['CAM-CPO-01', 'Copiapó', 'Atacama', -27.3668, -70.3323, '4g', 'red', 'Av. Copayapu'],
  ['CAM-LSE-01', 'La Serena', 'Coquimbo', -29.9027, -71.2519, 'fibra', 'red', 'Av. del Mar'],
  ['CAM-COQ-01', 'Coquimbo', 'Coquimbo', -29.9533, -71.3436, 'fibra', 'red', 'Av. Costanera'],
  ['CAM-LIBERTADORES', 'Los Andes', 'Valparaíso', -32.8256, -70.0917, 'starlink', 'solar', 'Paso Los Libertadores'],
  ['CAM-VAL-01', 'Valparaíso', 'Valparaíso', -33.0472, -71.6127, 'fibra', 'red', 'Av. Brasil'],
  ['CAM-VIN-01', 'Viña del Mar', 'Valparaíso', -33.0245, -71.5518, 'fibra', 'red', 'Av. Libertad'],
  ['CAM-STGO-CENTRO', 'Santiago', 'Metropolitana', -33.4372, -70.6506, 'fibra', 'red', 'Alameda / Bandera'],
  ['CAM-ECENTRAL-01', 'Estación Central', 'Metropolitana', -33.4592, -70.6986, 'fibra', 'red', 'Pórtico Alameda poniente'],
  ['CAM-LCONDES-01', 'Las Condes', 'Metropolitana', -33.4110, -70.5670, 'fibra', 'red', 'Av. Apoquindo'],
  ['CAM-LOBARN-01', 'Lo Barnechea', 'Metropolitana', -33.3500, -70.5170, 'fibra', 'red', 'Av. La Dehesa'],
  ['CAM-MAIPU-01', 'Maipú', 'Metropolitana', -33.5110, -70.7580, 'fibra', 'red', 'Av. Pajaritos'],
  ['CAM-PALTO-01', 'Puente Alto', 'Metropolitana', -33.6117, -70.5758, '4g', 'red', 'Av. Concha y Toro'],
  ['CAM-SBERN-R5', 'San Bernardo', 'Metropolitana', -33.5927, -70.6997, 'fibra', 'red', 'Ruta 5 Sur, enlace Nos'],
  ['CAM-SMIGUEL-01', 'San Miguel', 'Metropolitana', -33.4970, -70.6510, 'fibra', 'red', 'Gran Avenida'],
  ['CAM-RCG-R5', 'Rancagua', "O'Higgins", -34.1708, -70.7444, 'fibra', 'red', 'Ruta 5 Sur, acceso Rancagua'],
  ['CAM-SFER-R5', 'San Fernando', "O'Higgins", -34.5847, -70.9890, '4g', 'red', 'Ruta 5 Sur km 140'],
  ['CAM-CURICO-R5', 'Curicó', 'Maule', -34.9828, -71.2394, '4g', 'red', 'Ruta 5 Sur, acceso Curicó'],
  ['CAM-TALCA-R5', 'Talca', 'Maule', -35.4264, -71.6554, 'fibra', 'red', 'Ruta 5 Sur, acceso Talca'],
  ['CAM-LINARES-R5', 'Linares', 'Maule', -35.8380, -71.6400, '4g', 'red', 'Ruta 5 Sur, acceso Linares'],
  ['CAM-EDGE-01', 'Linares', 'Maule', -35.8467, -71.5931, 'fibra', 'red', 'Pasaje Piloto'],
  ['CAM-LINARES-PLAZA', 'Linares', 'Maule', -35.8455, -71.5975, 'fibra', 'red', 'Plaza de Armas'],
  ['CAM-PARRAL-01', 'Parral', 'Maule', -36.1430, -71.8262, '4g', 'red', 'Ruta 5 Sur, acceso Parral'],
  ['CAM-CHILLAN-01', 'Chillán', 'Ñuble', -36.6066, -72.1034, 'fibra', 'red', 'Av. O\'Higgins'],
  ['CAM-CONCE-01', 'Concepción', 'Biobío', -36.8270, -73.0503, 'fibra', 'red', 'Av. Los Carrera'],
  ['CAM-LANGELES-01', 'Los Ángeles', 'Biobío', -37.4697, -72.3537, '4g', 'red', 'Av. Alemania'],
  ['CAM-TEMUCO-01', 'Temuco', 'La Araucanía', -38.7359, -72.5904, 'fibra', 'red', 'Av. Alemania'],
  ['CAM-PINOHACHADO', 'Lonquimay', 'La Araucanía', -38.6600, -70.9000, 'starlink', 'solar', 'Paso Pino Hachado'],
  ['CAM-VALDIVIA-01', 'Valdivia', 'Los Ríos', -39.8142, -73.2459, 'fibra', 'red', 'Av. Picarte'],
  ['CAM-OSORNO-01', 'Osorno', 'Los Lagos', -40.5739, -73.1335, '4g', 'red', 'Ruta 5, acceso Osorno'],
  ['CAM-PMONTT-01', 'Puerto Montt', 'Los Lagos', -41.4693, -72.9424, 'fibra', 'red', 'Av. Diego Portales'],
  ['CAM-COYHAIQUE', 'Coyhaique', 'Aysén', -45.5712, -72.0685, 'starlink', 'solar', 'Acceso norte'],
  ['CAM-PARENAS-01', 'Punta Arenas', 'Magallanes', -53.1638, -70.9171, 'fibra', 'red', 'Av. Bulnes'],
];
const SIN_SENAL = new Set(['CAM-AHOSP-01', 'CAM-PARRAL-01']); // para mostrar el monitoreo
const ROBADO = 'RJKT-83', CLONADA = 'BCFG-21', ACOMPANANTE = 'TZKB-47';
// Distribución aproximada de colores del parque automotriz
const COLORES = [['blanco', 26], ['gris', 24], ['negro', 16], ['rojo', 10], ['azul', 9], ['verde', 4], ['cafe', 4], ['amarillo', 2], ['naranjo', 2], ['morado', 1], [null, 2]];
const colorAzar = () => { let r = Math.random() * 100; for (const [c, p] of COLORES) { if ((r -= p) < 0) return c; } return 'gris'; };
const RUTA_ROBADO = [ // minutos atrás: viaje Santiago → Linares por Ruta 5
  ['CAM-ECENTRAL-01', 205], ['CAM-SBERN-R5', 186], ['CAM-RCG-R5', 150], ['CAM-SFER-R5', 118],
  ['CAM-CURICO-R5', 88], ['CAM-TALCA-R5', 55], ['CAM-LINARES-R5', 22],
];

const CONS = 'BCDFGHJKLPRSTVWXYZ';
const patenteAzar = () => Array.from({ length: 4 }, () => CONS[Math.floor(Math.random() * CONS.length)]).join('') + String(Math.floor(Math.random() * 90) + 10);
const haceMin = (m) => new Date(Date.now() - m * 60e3).toISOString();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = null;
async function api(metodo, ruta, cuerpo, headers = {}) {
  const r = await fetch(URL_BASE + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  return { status: r.status, json: j };
}

function telemetria(c) {
  if (c[6] !== 'solar') return { enlace: c[5], latencia_ms: c[5] === 'fibra' ? 8 + Math.round(Math.random() * 6) : 35 + Math.round(Math.random() * 25), temp_c: 38 + Math.round(Math.random() * 8), cpu_pct: 30 + Math.round(Math.random() * 30) };
  const baja = c[0] === 'CAM-COYHAIQUE';
  return {
    enlace: 'starlink', bateria_pct: baja ? 19 : 64 + Math.round(Math.random() * 30), cargando: !baja,
    solar_w: baja ? 4 : 140 + Math.round(Math.random() * 120), consumo_w: 38 + Math.round(Math.random() * 8),
    latencia_ms: 28 + Math.round(Math.random() * 20), bajada_mbps: 120 + Math.round(Math.random() * 90),
    subida_mbps: 12 + Math.round(Math.random() * 10), temp_c: 25 + Math.round(Math.random() * 10),
  };
}

(async () => {
  const l = await api('POST', '/api/login', { usuario: USUARIO, password: PASSWORD });
  if (l.status !== 200) { console.error('Login fallido:', l.json.error); process.exit(1); }

  const claves = {};
  for (const c of CAMARAS) {
    const r = await api('POST', '/api/camaras', { id: c[0], nombre: c[7], ubicacion: c[7], comuna: c[1], region: c[2], lat: c[3], lng: c[4], conectividad: c[5], energia: c[6] });
    if (r.status === 201) claves[c[0]] = r.json.apiKey;
    else {
      const k = await api('POST', `/api/camaras/${c[0]}/rotar`);
      if (k.status === 200) claves[c[0]] = k.json.apiKey;
    }
  }
  console.log(`Cámaras listas: ${Object.keys(claves).length}`);

  await api('POST', '/api/hotlist', { patente: ROBADO, motivo: 'Robo con violencia — denuncia Fiscalía', nivel: 'CRITICA' });
  await api('POST', '/api/hotlist', { patente: 'HL-4521', motivo: 'Vehículo no autorizado en pasaje', nivel: 'PRECAUCION' });
  await api('POST', '/api/hotlist', { patente: 'PXTV-61', motivo: 'Encargo por robo (Carabineros)', nivel: 'CRITICA' });

  const cam = (id) => ({ 'X-API-Key': claves[id] });
  const leer = (id, patente, min, color = colorAzar()) => api('POST', '/api/alerta', { patente, color, confianza: (90 + Math.random() * 9).toFixed(1), capturado: haceMin(min) }, cam(id));

  // Tránsito normal de las últimas 4 horas en toda la red
  let n = 0;
  for (const c of CAMARAS) {
    if (SIN_SENAL.has(c[0])) continue;
    const lecturas = 6 + Math.floor(Math.random() * 10);
    for (let i = 0; i < lecturas; i++) { await leer(c[0], patenteAzar(), Math.random() * 240); n++; }
  }
  // Auto robado viajando por la Ruta 5
  for (const [id, min] of RUTA_ROBADO) {
    await leer(id, ROBADO, min, 'negro');
    await leer(id, ACOMPANANTE, min - 0.6, 'blanco'); // convoy: lo sigue a 36 s
    n += 2;
  }
  // Patente clonada: dos autos distintos con la misma patente
  await leer('CAM-LCONDES-01', CLONADA, 48, 'cafe'); await leer('CAM-ANF-CENTRO', CLONADA, 21, 'cafe'); n += 2;
  console.log(`Lecturas generadas: ${n}`);

  const latidos = async () => {
    for (const c of CAMARAS) if (!SIN_SENAL.has(c[0])) await api('POST', '/api/heartbeat', { telemetria: telemetria(c) }, cam(c[0]));
  };
  await latidos();
  // ---- Módulo aéreo: un dron térmico patrulla el sector rural de Linares
  const DRON = 'DRN-LINARES-01', BASE = [-35.8440, -71.6260];
  let dr = await api('POST', '/api/drones', { id: DRON, nombre: 'Patrulla rural Linares', comuna: 'Linares', region: 'Maule', operador: 'Seguridad municipal' });
  if (dr.status !== 201) dr = await api('POST', `/api/drones/${DRON}/rotar`);
  const dronKey = { 'X-API-Key': dr.json.apiKey };
  const fotoTermica = (() => { try { return require('fs').readFileSync(require('path').join(__dirname, 'demo-termica.jpg')); } catch { return null; } })();
  const detectar = async (tipo, lat, lng, min, extra = {}) => {
    const r = await api('POST', '/api/drones/deteccion', { tipo, lat, lng, ts: haceMin(min), ...extra }, dronKey);
    if (r.json.pedir_foto && fotoTermica && tipo === 'persona') {
      await fetch(`${URL_BASE}/api/drones/deteccion/${r.json.id}/foto`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', ...dronKey }, body: fotoTermica });
    }
    return r.json.id;
  };
  // Un excursionista perdido en el cerro, encontrado y rescatado hace 3 horas
  const exc = await detectar('persona', -35.8615, -71.5790, 185, { confianza: 0.93, temp_c: 33.8 });
  if (exc) {
    await api('PATCH', `/api/drones/deteccion/${exc}`, { estado: 'rescate', nota: 'En camino: Bomberos 2ª Compañía' });
    await api('PATCH', `/api/drones/deteccion/${exc}`, { estado: 'rescate', nota: 'Ayuda entregada: Manta térmica, Radio' });
    await api('PATCH', `/api/drones/deteccion/${exc}`, { estado: 'rescatada', nota: 'Persona rescatada con hipotermia leve, trasladada al Hospital de Linares' });
  }
  // Foco de fuego en un pastizal (ya controlado) y persona en un predio agrícola hace 15 min,
  // cerca de la Ruta 5 por donde pasó el auto robado: el cruce con patentes lo muestra.
  const fuego = await detectar('fuego', -35.8302, -71.6105, 95, { confianza: 0.88, temp_c: 212 });
  if (fuego) await api('PATCH', `/api/drones/deteccion/${fuego}`, { estado: 'revisada', nota: 'Avisado a CONAF, controlado' });
  await detectar('persona', -35.8432, -71.6318, 15, { confianza: 0.91, temp_c: 34.6 });
  await detectar('vehiculo', -35.8425, -71.6335, 16, { confianza: 0.84, temp_c: 41 });
  const orbita = (t) => ({ lat: BASE[0] + 0.012 * Math.sin(t), lng: BASE[1] + 0.016 * Math.cos(t), rumbo: (((-t * 180) / Math.PI) + 360) % 360 });
  let ang = 0;
  const vuelo = () => { ang += 0.06; const o = orbita(ang); return api('POST', '/api/drones/telemetria', { ...o, altitud: 95 + Math.round(Math.random() * 10), bateria: Math.max(22, 88 - Math.round(ang * 2)), enVuelo: true }, dronKey); };
  await vuelo();
  console.log(`Dron ${DRON} en vuelo sobre Linares (vea la pestaña "Drones").`);

  // ---- Mando: unidades en terreno en Linares que reciben y cierran incidentes
  const UNIDADES = [
    ['PAT-LINARES-01', 'Patrulla centro', 'patrulla', -35.8462, -71.5960],
    ['PAT-LINARES-02', 'Patrulla poniente', 'patrulla', -35.8410, -71.6250],
    ['GUA-PLAZA', 'Guardia Plaza de Armas', 'guardia', -35.8468, -71.5938],
    ['BRI-RURAL', 'Brigada rural', 'brigada', -35.8600, -71.6150],
    ['BOM-LINARES', 'Bomberos 2ª Compañía', 'bomberos', -35.8505, -71.5905],
  ];
  const unidades = [];
  for (const [id, nombre, tipo, lat, lng] of UNIDADES) {
    let r = await api('POST', '/api/unidades', { id, nombre, tipo, comuna: 'Linares', region: 'Maule' });
    if (r.status !== 201) r = await api('POST', `/api/unidades/${id}/rotar`);
    const u = { id, tipo, base: [lat, lng], lat, lng, k: { 'X-API-Key': r.json.apiKey }, enLugar: 0 };
    await api('POST', '/api/terreno/posicion', { lat, lng, precision: 8 }, u.k);
    unidades.push(u);
  }
  // Un piloto automático hace de cada unidad: va al incidente, llega y lo resuelve
  const CIERRES = { vehiculo_buscado: 'Vehículo interceptado y entregado a Carabineros', clonacion: 'Vehículo fiscalizado, documentos retenidos',
    panico: 'Situación controlada, sin lesionados', persona_detectada: 'Persona ubicada y acompañada, en buen estado', incendio: 'Foco controlado por Bomberos' };
  const pasoUnidades = async () => {
    for (const u of unidades) {
      const m = (await api('GET', '/api/terreno/mision', null, u.k)).json.mision;
      if (m && m.lat != null) {
        if (m.estado === 'asignado') await api('POST', `/api/terreno/mision/${m.id}`, { accion: 'en_camino' }, u.k);
        const dLat = m.lat - u.lat, dLng = m.lng - u.lng, dist = Math.hypot(dLat, dLng * 0.81) * 111;
        const paso = (u.tipo === 'guardia' ? 0.05 : 0.14);           // km por ciclo (acelerado para la demo)
        if (dist > 0.06) { const f = Math.min(1, paso / dist); u.lat += dLat * f; u.lng += dLng * f; }
        else if (m.estado !== 'en_lugar') { await api('POST', `/api/terreno/mision/${m.id}`, { accion: 'en_lugar' }, u.k); u.enLugar = 0; }
        else if (++u.enLugar > 14) await api('POST', `/api/terreno/mision/${m.id}`, { accion: 'resuelto', nota: CIERRES[m.tipo] || 'Procedimiento terminado' }, u.k);
      } else {
        // Patrullaje: se mueve cerca de su base
        u.lat += (u.base[0] - u.lat) * 0.1 + (Math.random() - 0.5) * 0.0012;
        u.lng += (u.base[1] - u.lng) * 0.1 + (Math.random() - 0.5) * 0.0012;
      }
      await api('POST', '/api/terreno/posicion', { lat: u.lat, lng: u.lng, precision: 6 + Math.round(Math.random() * 8) }, u.k);
    }
  };
  // Si nadie asigna un incidente en 90 s, el "operador" de la demo asigna la unidad sugerida
  const operadorDemo = async () => {
    const incs = (await api('GET', '/api/incidentes')).json;
    for (const i of Array.isArray(incs) ? incs : []) {
      if (i.estado === 'abierto' && Date.now() - Date.parse(i.creado) > 90e3 && i.sugeridas && i.sugeridas[0]) {
        await api('POST', `/api/incidentes/${i.id}/asignar`, { unidad: i.sugeridas[0].id });
        return; // uno por vuelta: las sugerencias cambian después de cada asignación
      }
    }
  };
  await pasoUnidades();
  console.log(`Unidades en terreno: ${unidades.length} (vea la pestaña "Mando"; app de terreno en /terreno.html)`);

  console.log(`Listo. Rastree ${ROBADO} (robado, Ruta 5) y ${CLONADA} (clonada) en "Mapa y rastreo";`);
  console.log(`en "Investigación" busque RJ*83 o el convoy de ${ROBADO} (lo acompaña ${ACOMPANANTE}).`);

  // Lecturas de los 7 días anteriores con un ritmo realista: poco de madrugada, peaks en la mañana y la tarde
  const PESO_HORA = [2, 1, 1, 1, 1, 2, 5, 9, 10, 8, 7, 7, 8, 7, 7, 8, 9, 10, 10, 8, 6, 5, 4, 3];
  const historia = [];
  const activasH = CAMARAS.filter((c) => !SIN_SENAL.has(c[0]));
  for (let d = 1; d <= 7; d++) {
    for (let h = 0; h < 24; h++) {
      const n = Math.round(PESO_HORA[h] * (d % 7 === 5 || d % 7 === 6 ? 0.7 : 1) * 1.4);
      for (let k = 0; k < n; k++) {
        const c = activasH[Math.floor(Math.random() * activasH.length)];
        const ahoraLocal = new Date();
        const min = d * 1440 + ((ahoraLocal.getHours() - h + 24) % 24) * 60 + Math.random() * 60;
        const r = Math.random();
        const pat = r < 0.012 ? 'HL-4521' : r < 0.02 && c[2] === 'Metropolitana' ? 'PXTV-61' : patenteAzar();
        historia.push([c[0], pat, min, undefined]);
      }
    }
  }
  historia.sort(() => Math.random() - 0.5);

  if (args.vivo) {
    console.log('Modo en vivo: generando tránsito (Ctrl+C para detener)…');
    let ciclo = 0, tramo = 0;
    for (;;) {
      // Cada ~1 minuto el auto robado (y su acompañante) pasa por otra cámara de Linares.
      // Cámaras cercanas entre sí: así el recorrido es físicamente posible (sin falsa clonación).
      if (ciclo % 20 === 10) {
        const id = ['CAM-LINARES-PLAZA', 'CAM-EDGE-01', 'CAM-LINARES-R5'][tramo % 3];
        await leer(id, ROBADO, 0, 'negro');
        await espera(1500);
        await leer(id, ACOMPANANTE, 0, 'blanco');
        tramo++;
      }
      const activas = CAMARAS.filter((c) => !SIN_SENAL.has(c[0]));
      // Otro vehículo buscado circula por Santiago (cámaras cercanas: recorrido posible)
      const enSantiago = Math.random() < 0.05;
      const pool = enSantiago ? activas.filter((x) => x[2] === 'Metropolitana') : activas;
      const c = pool[Math.floor(Math.random() * pool.length)];
      const r = await leer(c[0], enSantiago ? 'PXTV-61' : patenteAzar(), 0, enSantiago ? 'gris' : undefined);
      if (r.json.alerta) console.log(`ALERTA ${r.json.patente} en ${c[1]}`);
      await vuelo();
      await pasoUnidades();
      // Historia de la última semana, de a poco para no demorar el arranque (alimenta el Panorama)
      for (let i = 0; i < 12 && historia.length; i++) {
        const [id, pat, min, col] = historia.pop();
        await leer(id, pat, min, col);
      }
      if (ciclo % 6 === 0) await operadorDemo();
      // Cada tanto alguien aprieta un botón de pánico en el comercio de la plaza
      if (ciclo % 150 === 75) {
        await api('POST', '/api/sensores/evento', { tipo: 'panico', detalle: 'Comercio frente a la plaza' }, cam('CAM-LINARES-PLAZA'));
        console.log('SENSOR: botón de pánico');
      }
      // De vez en cuando el dron ve a alguien en el campo (cerca de su posición)
      if (ciclo % 120 === 60) {
        const o = orbita(ang);
        const id = await detectar('persona', o.lat + (Math.random() - 0.5) * 0.004, o.lng + (Math.random() - 0.5) * 0.004, 0, { confianza: 0.85 + Math.random() * 0.1, temp_c: 33 + Math.round(Math.random() * 20) / 10 });
        if (id) console.log(`DRON: persona detectada (#${id})`);
      }
      if (++ciclo % 30 === 0) await latidos();
      await espera(1500 + Math.random() * 2000);
    }
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
