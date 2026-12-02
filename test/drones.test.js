/** Módulo aéreo: drones, detecciones térmicas, rescate y cruce con patentes */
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-dron-'));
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
  s = { server, db: inst.db, dir, req, login };
});
test.after(() => { s.server.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); });

test('dron: registro, telemetría, detección, rescate y cruce auditado con patentes', async () => {
  const ck = await s.login('admin', ADMIN);
  // Una cámara en Linares lee un vehículo buscado 10 min antes, a 1 km del lugar
  const cam = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-LIN-R5', nombre: 'Acceso', ubicacion: 'Ruta 5', region: 'Maule', comuna: 'Linares', lat: -35.8380, lng: -71.6400 } });
  await s.req('POST', '/api/hotlist', { headers: ck, body: { patente: 'RJKT83', motivo: 'Robo', nivel: 'CRITICA' } });
  await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': cam.json.apiKey }, body: { patente: 'RJKT83', confianza: 0.95, capturado: new Date(Date.now() - 10 * 60e3).toISOString() } });

  const d = await s.req('POST', '/api/drones', { headers: ck, body: { id: 'drn-lin-01', nombre: 'Dron Linares', comuna: 'Linares', region: 'Maule' } });
  assert.equal(d.status, 201);
  assert.match(d.json.apiKey, /^nxd_/);
  const dk = { 'X-API-Key': d.json.apiKey };
  // Una clave de dron no sirve como cámara, ni viceversa
  assert.equal((await s.req('POST', '/api/alerta', { headers: dk, body: { patente: 'AAAA11' } })).status, 401);
  assert.equal((await s.req('POST', '/api/drones/telemetria', { headers: { 'X-API-Key': cam.json.apiKey }, body: { lat: -35.84, lng: -71.63 } })).status, 401);

  assert.equal((await s.req('POST', '/api/drones/telemetria', { headers: dk, body: { lat: -35.845, lng: -71.632, altitud: 80, bateria: 76, rumbo: 90 } })).status, 200);
  const det = await s.req('POST', '/api/drones/deteccion', { headers: dk, body: { tipo: 'persona', lat: -35.8420, lng: -71.6300, confianza: 0.9, temp_c: 34.5 } });
  assert.equal(det.status, 201);
  assert.equal(det.json.pedir_foto, true);
  const dup = await s.req('POST', '/api/drones/deteccion', { headers: dk, body: { tipo: 'persona', lat: -35.84201, lng: -71.63001 } });
  assert.equal(dup.json.duplicada, true);
  assert.equal((await s.req('POST', '/api/drones/deteccion', { headers: dk, body: { tipo: 'ovni', lat: -35.84, lng: -71.63 } })).status, 400);

  const lista = await s.req('GET', '/api/drones/detecciones', { headers: ck });
  assert.equal(lista.json.length, 1);
  assert.equal(lista.json[0].cruce.lecturas, 1);
  assert.equal(lista.json[0].cruce.alertas, 1);
  assert.equal(lista.json[0].patente, undefined, 'la lista no expone patentes');

  // El cruce con patentes exige motivo y queda en la auditoría
  assert.equal((await s.req('GET', `/api/drones/deteccion/${det.json.id}/cruce`, { headers: ck })).status, 400);
  const cruce = await s.req('GET', `/api/drones/deteccion/${det.json.id}/cruce?motivo=Robo%20predio%20RUC%20123`, { headers: ck });
  assert.equal(cruce.json.lecturas[0].patente, 'RJKT-83');
  assert.ok(cruce.json.lecturas[0].minutos < 0);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM auditoria WHERE accion = 'CRUCE_AEREO_PATENTES'").get().n, 1);

  const resc = await s.req('PATCH', `/api/drones/deteccion/${det.json.id}`, { headers: ck, body: { estado: 'rescate', nota: 'Brigada en camino, se lanzó botiquín' } });
  assert.equal(resc.json.estado, 'rescate');
  assert.equal(resc.json.atendida_por, 'admin');
  assert.equal((await s.req('GET', '/api/drones/resumen', { headers: ck })).json.rescatesEnCurso, 1);

  const mapa = await s.req('GET', '/api/mapa/aereo', { headers: ck });
  assert.equal(mapa.json.drones[0].online, true);
  assert.equal(mapa.json.detecciones.length, 1);

  // Un operador de otra comuna no ve ni atiende detecciones de Linares
  await s.req('POST', '/api/usuarios', { headers: ck, body: { usuario: 'op-talca', password: 'Turno-noche-2026', rol: 'operador', comuna: 'Talca' } });
  const op = await s.login('op-talca', 'Turno-noche-2026');
  assert.equal((await s.req('GET', '/api/drones/detecciones', { headers: op })).json.length, 0);
  assert.equal((await s.req('PATCH', `/api/drones/deteccion/${det.json.id}`, { headers: op, body: { estado: 'descartada' } })).status, 404);
});
