/** Mando: incidentes desde patentes, drones y sensores; despacho a unidades en terreno */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearApp } = require('../server');

const ADMIN = 'Clave-Admin-Segura-2026';
const silencio = { log() {}, error() {} };
let s;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-mando-'));
  const cfg = {
    port: 0, host: '127.0.0.1', dataDir: dir, dbPath: path.join(dir, 'nexus.db'), fotosDir: path.join(dir, 'fotos'),
    timezone: 'America/Santiago', sessionHours: 1, cookieSecure: false, trustProxy: 'loopback',
    retentionDays: 30, alertRetentionDays: 365, auditRetentionDays: 730, camaraOfflineMin: 3, backupDias: 14,
    telegramToken: '', telegramChatId: '', notifyCooldownMin: 5, adminPasswordInicial: ADMIN, nodoNombre: 'TEST', exigirMotivo: true,
  };
  const inst = crearApp(cfg, silencio);
  const server = inst.app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (metodo, ruta, { body, headers = {}, raw } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await fetch(base + ruta, { method: metodo, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; }
    return { status: r.status, json, headers: r.headers };
  };
  const login = async (u, p) => ({ Cookie: (await req('POST', '/api/login', { body: { usuario: u, password: p } })).headers.get('set-cookie').split(';')[0] });
  s = { server, db: inst.db, dir, req, login, mando: inst.mando };
});
test.after(() => { s.server.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); });

test('mando: alerta crítica abre incidente, se sigue la patente, se despacha la unidad más cercana y la unidad lo cierra', async () => {
  const ck = await s.login('admin', ADMIN);
  const cam1 = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-A', nombre: 'Acceso', ubicacion: 'Ruta 5', region: 'Maule', comuna: 'Linares', lat: -35.8380, lng: -71.6400 } });
  const cam2 = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-B', nombre: 'Plaza', ubicacion: 'Plaza de Armas', region: 'Maule', comuna: 'Linares', lat: -35.8455, lng: -71.5975 } });
  await s.req('POST', '/api/hotlist', { headers: ck, body: { patente: 'RJKT83', motivo: 'Robo con violencia', nivel: 'CRITICA' } });
  await s.req('POST', '/api/hotlist', { headers: ck, body: { patente: 'HLPR45', motivo: 'Vehículo no autorizado', nivel: 'PRECAUCION' } });

  // Dos unidades: la patrulla cercana a la plaza y un guardia lejos
  const pat = await s.req('POST', '/api/unidades', { headers: ck, body: { id: 'pat-01', nombre: 'Patrulla 1', tipo: 'patrulla', comuna: 'Linares' } });
  const gua = await s.req('POST', '/api/unidades', { headers: ck, body: { id: 'gua-01', nombre: 'Guardia norte', tipo: 'guardia', comuna: 'Linares' } });
  assert.match(pat.json.apiKey, /^nxu_/);
  const kp = { 'X-API-Key': pat.json.apiKey }, kg = { 'X-API-Key': gua.json.apiKey };
  await s.req('POST', '/api/terreno/posicion', { headers: kp, body: { lat: -35.8470, lng: -71.6000 } });
  await s.req('POST', '/api/terreno/posicion', { headers: kg, body: { lat: -35.80, lng: -71.70 } });
  // La clave de una unidad no sirve como cámara
  assert.equal((await s.req('POST', '/api/alerta', { headers: kp, body: { patente: 'AAAA11' } })).status, 401);

  // Precaución no abre incidente; crítica sí, y la segunda lectura sigue el mismo incidente
  await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': cam1.json.apiKey }, body: { patente: 'HLPR45' } });
  await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': cam1.json.apiKey }, body: { patente: 'RJKT83', capturado: new Date(Date.now() - 15 * 60e3).toISOString() } });
  await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': cam2.json.apiKey }, body: { patente: 'RJKT83' } });
  const lista = await s.req('GET', '/api/incidentes', { headers: ck });
  assert.equal(lista.json.length, 1);
  const inc = lista.json[0];
  assert.equal(inc.prioridad, 'alta');
  assert.equal(inc.lat, -35.8455, 'el incidente se movió a la última cámara');
  assert.equal(inc.sugeridas[0].id, 'PAT-01', 'propone la unidad más cercana');
  assert.ok(inc.sugeridas[0].etaMin <= inc.sugeridas[1].etaMin);

  // Despacho y misión en el celular
  const m2 = await s.req('POST', '/api/incidentes', { headers: ck, body: { titulo: 'Otro', lat: -35.846, lng: -71.598, comuna: 'Linares' } });
  const asg = await s.req('POST', `/api/incidentes/${inc.id}/asignar`, { headers: ck, body: { unidad: 'PAT-01' } });
  assert.equal(asg.json.estado, 'asignado');
  assert.equal((await s.req('POST', `/api/incidentes/${m2.json.id}/asignar`, { headers: ck, body: { unidad: 'PAT-01' } })).status, 409, 'una unidad, un incidente');
  const mis = await s.req('GET', '/api/terreno/mision', { headers: kp });
  assert.equal(mis.json.mision.id, inc.id);
  assert.equal(mis.json.unidad.estado, 'ocupada');
  assert.equal((await s.req('GET', '/api/terreno/mision', { headers: kg })).json.mision, null);
  assert.equal((await s.req('POST', `/api/terreno/mision/${inc.id}`, { headers: kg, body: { accion: 'resuelto' } })).status, 404, 'otra unidad no puede cerrarlo');
  await s.req('POST', `/api/terreno/mision/${inc.id}`, { headers: kp, body: { accion: 'en_camino' } });
  await s.req('POST', `/api/terreno/mision/${inc.id}`, { headers: kp, body: { accion: 'en_lugar' } });
  const fin = await s.req('POST', `/api/terreno/mision/${inc.id}`, { headers: kp, body: { accion: 'resuelto', nota: 'Vehículo recuperado, conductor entregado a Carabineros' } });
  assert.equal(fin.json.estado, 'resuelto');
  assert.equal((await s.req('GET', '/api/unidades', { headers: ck })).json.find((u) => u.id === 'PAT-01').estado, 'disponible');

  const det = await s.req('GET', `/api/incidentes/${inc.id}`, { headers: ck });
  assert.deepEqual(det.json.bitacora.map((b) => b.accion), ['Incidente abierto', 'Vista nuevamente', 'Asignado', 'En camino', 'En el lugar', 'Resuelto']);
  const res = await s.req('GET', '/api/mando/resumen', { headers: ck });
  assert.equal(res.json.resueltos24h, 1);
  assert.ok(res.json.llegadaPromedioMin >= 0);
});

test('mando: botón de pánico, aviso manual, dron y alcance por comuna', async () => {
  const ck = await s.login('admin', ADMIN);
  const cam = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'BTN-COLEGIO', nombre: 'Colegio', ubicacion: 'Colegio', region: 'Maule', comuna: 'Talca', lat: -35.42, lng: -71.65 } });
  const p = await s.req('POST', '/api/sensores/evento', { headers: { 'X-API-Key': cam.json.apiKey }, body: { tipo: 'panico', detalle: 'Portería' } });
  assert.equal(p.status, 201);
  const m = await s.req('POST', '/api/incidentes', { headers: ck, body: { titulo: 'Riña en la plaza', lat: -35.846, lng: -71.598, comuna: 'Linares', prioridad: 'media' } });
  assert.equal(m.status, 201);
  assert.equal((await s.req('POST', '/api/incidentes', { headers: ck, body: { titulo: 'Sin lugar' } })).status, 400);
  const d = await s.req('POST', '/api/drones', { headers: ck, body: { id: 'DRN-T', nombre: 'Dron', comuna: 'Linares' } });
  await s.req('POST', '/api/drones/deteccion', { headers: { 'X-API-Key': d.json.apiKey }, body: { tipo: 'persona', lat: -35.86, lng: -71.58 } });
  const todos = (await s.req('GET', '/api/incidentes', { headers: ck })).json;
  assert.ok(todos.some((i) => i.origen === 'sensor' && i.prioridad === 'alta'));
  assert.ok(todos.some((i) => i.origen === 'dron'));
  // Operador de Talca solo ve lo de Talca
  await s.req('POST', '/api/usuarios', { headers: ck, body: { usuario: 'op-talca', password: 'Turno-noche-2026', rol: 'operador', comuna: 'Talca' } });
  const op = await s.login('op-talca', 'Turno-noche-2026');
  const suyos = (await s.req('GET', '/api/incidentes', { headers: op })).json;
  assert.ok(suyos.length >= 1 && suyos.every((i) => i.comuna === 'Talca'));
  assert.equal((await s.req('POST', `/api/incidentes/${m.json.id}/asignar`, { headers: op, body: { unidad: 'X' } })).status, 404);
});

test('predicción: aprende el paso habitual entre cámaras sin guardar patentes', () => {
  const { crearPrediccion } = require('../lib/prediccion');
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE eventos (id INTEGER PRIMARY KEY, patente TEXT, camara TEXT, timestamp TEXT)');
  const ins = db.prepare('INSERT INTO eventos (patente, camara, timestamp) VALUES (?, ?, ?)');
  const t0 = Date.now() - 86400e3;
  // 6 autos van de A a B en ~10 min; 2 van de A a C en ~30 min; uno vuelve a A (no cuenta)
  for (let i = 0; i < 6; i++) { ins.run(`AA${i}`, 'A', new Date(t0 + i * 6e5).toISOString()); ins.run(`AA${i}`, 'B', new Date(t0 + i * 6e5 + 6e5).toISOString()); }
  for (let i = 0; i < 2; i++) { ins.run(`CC${i}`, 'A', new Date(t0 + i * 6e5).toISOString()); ins.run(`CC${i}`, 'C', new Date(t0 + i * 6e5 + 18e5).toISOString()); }
  ins.run('ZZ1', 'A', new Date(t0).toISOString()); ins.run('ZZ1', 'A', new Date(t0 + 6e4).toISOString());
  const p = crearPrediccion(db).siguientes('A');
  assert.equal(p[0].camara, 'B');
  assert.equal(p[0].probabilidad, 75);
  assert.equal(p[0].minutos, 10);
  assert.equal(p[1].camara, 'C');
  assert.ok(!JSON.stringify(p).includes('AA'), 'el resultado no contiene patentes');
});

test('mantención: cámara caída abre incidente técnico y se cierra sola al volver', async () => {
  const ck = await s.login('admin', ADMIN);
  const c = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-CAIDA', nombre: 'Poste 9', ubicacion: 'Av. Brasil', comuna: 'Linares', region: 'Maule', lat: -35.85, lng: -71.6 } });
  await s.req('POST', '/api/heartbeat', { headers: { 'X-API-Key': c.json.apiKey }, body: {} });
  s.db.prepare("UPDATE camaras SET ultimo_contacto = ? WHERE id = 'CAM-CAIDA'").run(new Date(Date.now() - 40 * 60e3).toISOString());
  s.mando.revisarCamaras(15);
  s.mando.revisarCamaras(15); // no duplica
  const abiertos = s.db.prepare("SELECT * FROM incidentes WHERE tipo = 'camara_sin_senal' AND ref = 'CAM-CAIDA'").all();
  assert.equal(abiertos.length, 1);
  assert.equal(abiertos[0].prioridad, 'baja');
  await s.req('POST', '/api/heartbeat', { headers: { 'X-API-Key': c.json.apiKey }, body: {} });
  s.mando.revisarCamaras(15);
  assert.equal(s.db.prepare('SELECT estado FROM incidentes WHERE id = ?').get(abiertos[0].id).estado, 'resuelto');
});
