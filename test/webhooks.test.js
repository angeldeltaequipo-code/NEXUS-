/** Adaptadores de cámaras ANPR reales: Plate Recognizer y Hikvision. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearApp } = require('../server');

const silencio = { log() {}, error() {} };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-webhook-'));
const cfg = {
  port: 0, host: '127.0.0.1', dataDir: dir, dbPath: path.join(dir, 'nexus.db'), fotosDir: path.join(dir, 'fotos'),
  timezone: 'America/Santiago', sessionHours: 1, cookieSecure: false,
  retentionDays: 30, alertRetentionDays: 365, auditRetentionDays: 730, camaraOfflineMin: 3,
  telegramToken: '', telegramChatId: '', notifyCooldownMin: 5, adminPasswordInicial: 'clave-admin-segura',
};
const { app, db } = crearApp(cfg, silencio);
let base, server, cookie, apiKey;

const req = async (metodo, ruta, { body, headers = {}, raw } = {}) => {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(base + ruta, { method: metodo, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  return { status: r.status, json };
};

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', password: 'clave-admin-segura' }) });
  cookie = login.headers.get('set-cookie').split(';')[0];
  const cam = await req('POST', '/api/camaras', { headers: { Cookie: cookie }, body: { id: 'cam-pr-01', nombre: 'Acceso Ruta 5', ubicacion: 'Ruta 5 - Linares' } });
  apiKey = cam.json.apiKey;
});
test.after(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Plate Recognizer: sin key devuelve 401', async () => {
  const r = await req('POST', '/api/webhook/platerecognizer', { body: { data: { results: [{ plate: 'bbcc12', score: 0.9 }] } } });
  assert.equal(r.status, 401);
});

test('Plate Recognizer: ingesta lectura y normaliza la patente', async () => {
  const r = await req('POST', `/api/webhook/platerecognizer?key=${apiKey}`, {
    body: { data: { camera_id: 'cam-pr-01', timestamp: new Date().toISOString(), results: [{ plate: 'bbcc12', score: 0.92, vehicle: { color: 'rojo' } }] } },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.lecturas[0].patente, 'BBCC-12');
});

test('Plate Recognizer: payload sin patente chilena devuelve 422', async () => {
  const r = await req('POST', `/api/webhook/platerecognizer?key=${apiKey}`, { body: { data: { results: [{ plate: 'ZZ', score: 0.5 }] } } });
  assert.equal(r.status, 422);
});

test('Hikvision: evento JSON ANPR ingresa la patente', async () => {
  const r = await req('POST', `/api/webhook/hikvision?key=${apiKey}`, { body: { ANPR: { licensePlate: 'ABCD12', confidenceLevel: 95 } } });
  assert.equal(r.status, 201);
  assert.equal(r.json.patente, 'ABCD-12');
});

test('Hikvision: evento XML ANPR ingresa la patente', async () => {
  const xml = '<?xml version="1.0"?><EventNotificationAlert><ANPR><licensePlate>GHJK34</licensePlate></ANPR></EventNotificationAlert>';
  const r = await req('POST', `/api/webhook/hikvision?key=${apiKey}`, { raw: xml, headers: { 'Content-Type': 'application/xml' } });
  assert.equal(r.status, 201);
  assert.equal(r.json.patente, 'GHJK-34');
});

test('Hikvision: la alerta de hotlist se refleja en la lectura del webhook', async () => {
  await req('POST', '/api/hotlist', { headers: { Cookie: cookie }, body: { patente: 'WXYZ99', motivo: 'encargo por robo', nivel: 'CRITICA' } });
  const r = await req('POST', `/api/webhook/hikvision?key=${apiKey}`, { body: { ANPR: { licensePlate: 'WXYZ99' } } });
  assert.equal(r.status, 201);
  assert.equal(r.json.alerta, true);
  assert.equal(r.json.nivel, 'CRITICA');
});

test('estado público: operativo, sin datos sensibles, sin sesión', async () => {
  const r = await req('GET', '/estado.json');
  assert.equal(r.status, 200);
  assert.equal(r.json.operativo, true);
  assert.equal(r.json.servicio, 'NEXUS Security');
  assert.ok(typeof r.json.camaras.activas === 'number');
  // no debe filtrar ningún dato sensible (patentes, eventos)
  assert.ok(!/patente|eventos|lectura/i.test(JSON.stringify(r.json)));
});

test('salud de flota: exige sesión y resume la flota', async () => {
  assert.equal((await req('GET', '/api/camaras/salud')).status, 401);
  const r = await req('GET', '/api/camaras/salud', { headers: { Cookie: cookie } });
  assert.equal(r.status, 200);
  assert.ok(r.json.activas >= 1);
  assert.ok(Array.isArray(r.json.atencion));
  assert.equal(r.json.online + r.json.offline, r.json.activas);
  assert.ok(r.json.disponibilidad_pct >= 0 && r.json.disponibilidad_pct <= 100);
});
