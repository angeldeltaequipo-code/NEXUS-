const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearApp } = require('../server');
const geo = require('../lib/geo');

const silencio = { log() {}, error() {} };
const servidores = [];

function cfgBase(dir, extra = {}) {
  return {
    port: 0, host: '127.0.0.1', dataDir: dir, dbPath: path.join(dir, 'nexus.db'), fotosDir: path.join(dir, 'fotos'),
    timezone: 'America/Santiago', sessionHours: 1, cookieSecure: false, trustProxy: 'loopback',
    retentionDays: 30, alertRetentionDays: 365, auditRetentionDays: 730, camaraOfflineMin: 3, backupDias: 14,
    telegramToken: '', telegramChatId: '', notifyCooldownMin: 5, adminPasswordInicial: 'clave-admin-segura',
    nodoNombre: 'TEST', hubUrl: '', hubNodeKey: '', hubSyncSeg: 120, bateriaMinima: 25, ...extra,
  };
}

async function levantar(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-inv-'));
  const inst = crearApp(cfgBase(dir, extra), silencio);
  const server = inst.app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  servidores.push({ server, db: inst.db, dir });
  const req = async (metodo, ruta, { body, headers = {} } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await fetch(base + ruta, { method: metodo, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const t = await r.text();
    let json; try { json = JSON.parse(t); } catch { json = t; }
    return { status: r.status, json, headers: r.headers };
  };
  const login = async (usuario = 'admin', password = 'clave-admin-segura') => {
    const r = await req('POST', '/api/login', { body: { usuario, password } });
    return r.headers.get('set-cookie').split(';')[0];
  };
  return { ...inst, base, req, login };
}

test.after(() => {
  for (const s of servidores) { s.server.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); }
});


const hace = (min) => new Date(Date.now() - min * 60e3).toISOString();

async function preparar(extra = {}) {
  const s = await levantar({ exigirMotivo: true, ...extra });
  const ck = { Cookie: await s.login() };
  const claves = {};
  for (const [id, comuna, lat, lng] of [['CAM-A', 'Linares', -35.84, -71.59], ['CAM-B', 'Talca', -35.42, -71.65], ['CAM-C', 'Curicó', -34.98, -71.24]]) {
    claves[id] = (await s.req('POST', '/api/camaras', { headers: ck, body: { id, comuna, region: 'Maule', lat, lng } })).json.apiKey;
  }
  const leer = (cam, patente, min, color) => s.req('POST', '/api/alerta', { headers: { 'X-API-Key': claves[cam] }, body: { patente, capturado: hace(min), color } });
  return { s, ck, leer };
}

test('motivo obligatorio y auditado en búsquedas', async () => {
  const { s, ck, leer } = await preparar();
  await leer('CAM-A', 'RJKT83', 30, 'negro');
  assert.equal((await s.req('GET', '/api/historial?patente=RJKT83', { headers: ck })).status, 400);
  assert.equal((await s.req('GET', '/api/ruta?patente=RJKT83', { headers: ck })).status, 400);
  assert.equal((await s.req('GET', '/api/busqueda?patente=RJ*', { headers: ck })).status, 400);
  const r = await s.req('GET', '/api/ruta?patente=RJKT83&motivo=RUC%2026001234', { headers: ck });
  assert.equal(r.status, 200);
  const aud = (await s.req('GET', '/api/auditoria', { headers: ck })).json;
  assert.ok(aud.some((a) => a.accion === 'RASTREO_PATENTE' && a.detalle.includes('RUC 26001234')));
});

test('patente parcial y color', async () => {
  const { s, ck, leer } = await preparar();
  await leer('CAM-A', 'RJKT83', 30, 'negro');
  await leer('CAM-B', 'RJPS83', 20, 'rojo');
  await leer('CAM-B', 'GHSW19', 10, 'rojo');
  await leer('CAM-C', 'BBCC12', 5, 'violeta'); // color desconocido → se guarda sin color
  const b = async (q) => (await s.req('GET', `/api/busqueda?motivo=parte-123&${q}`, { headers: ck })).json;
  assert.deepEqual((await b('patente=RJ*83')).resultados.map((e) => e.patente).sort(), ['RJKT-83', 'RJPS-83']);
  assert.deepEqual((await b('patente=RJ??83&color=rojo')).resultados.map((e) => e.patente), ['RJPS-83']);
  assert.equal((await b('color=rojo')).resultados.length, 2);
  assert.equal((await b('patente=bbcc12')).resultados[0].color, null);
  assert.equal((await s.req('GET', '/api/busqueda?motivo=parte-123&patente=*', { headers: ck })).status, 400);
  assert.equal((await s.req('GET', '/api/busqueda?motivo=parte-123&color=fucsia', { headers: ck })).status, 400);
});

test('vehículos en varios lugares', async () => {
  const { s, ck, leer } = await preparar();
  await leer('CAM-A', 'KDRT54', 120); await leer('CAM-B', 'KDRT54', 30);  // en ambos
  await leer('CAM-A', 'PLFV27', 115);                                     // solo en A
  await leer('CAM-B', 'GHSW19', 25);                                      // solo en B
  await leer('CAM-B', 'PLFV27', 600);                                     // en B pero fuera de horario
  const r = await s.req('POST', '/api/busqueda/lugares', { headers: ck, body: { motivo: 'causa 77', lugares: [
    { camara: 'CAM-A', desde: hace(180), hasta: hace(60) },
    { comuna: 'Talca', desde: hace(60), hasta: hace(0) },
  ] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.resultado.map((x) => x.patente), ['KDRT-54']);
  assert.equal(r.json.resultado[0].avistamientos.length, 2);
  assert.equal((await s.req('POST', '/api/busqueda/lugares', { headers: ck, body: { motivo: 'causa 77', lugares: [{ camara: 'CAM-A' }] } })).status, 400);
});

test('convoy: vehículo que acompaña al buscado', async () => {
  const { s, ck, leer } = await preparar();
  for (const [cam, min] of [['CAM-C', 90], ['CAM-B', 60], ['CAM-A', 30]]) {
    await leer(cam, 'RJKT83', min);
    await leer(cam, 'TZKB47', min - 0.5);   // 30 s después, en las 3 cámaras
    await leer(cam, 'AZAR' + Math.round(min / 10), min - 1); // coincidencias sueltas
  }
  await leer('CAM-A', 'PLFV27', 29.5);       // solo coincide en 1 cámara
  const r = (await s.req('GET', '/api/busqueda/convoy?patente=RJKT-83&ventana=2&minimo=3&motivo=causa%2088', { headers: ck })).json;
  assert.equal(r.lecturasObjetivo, 3);
  assert.deepEqual(r.resultado.map((x) => x.patente), ['TZKB-47']);
  assert.equal(r.resultado[0].coincidencias, 3);
});

test('transparencia: pública y sin datos personales', async () => {
  const { s, ck, leer } = await preparar();
  await leer('CAM-A', 'RJKT83', 30);
  await s.req('GET', '/api/ruta?patente=RJKT83&motivo=causa%201', { headers: ck });
  const t = await s.req('GET', '/api/transparencia');
  assert.equal(t.status, 200);
  assert.equal(t.json.camaras, 3);
  assert.equal(t.json.busquedas30d, 1);
  assert.equal(t.json.politica.motivoObligatorio, true);
  assert.ok(!JSON.stringify(t.json).includes('RJKT'));
});

test('fotos: por defecto solo alertas; con SAVE_ALL_PHOTOS se piden todas', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
  for (const [todas, esperado] of [[false, false], [true, true]]) {
    const { s, leer } = await preparar({ fotosTodas: todas, fotosDias: 7 });
    const r = (await leer('CAM-A', 'GHSW19', 1)).json;
    assert.equal(r.pedir_foto, esperado);
    const subir = await fetch(`${s.base}/api/eventos/${r.id}/foto`, { method: 'PUT', body: jpeg,
      headers: { 'Content-Type': 'image/jpeg', 'X-API-Key': (await s.req('POST', '/api/camaras/CAM-A/rotar', { headers: { Cookie: await s.login() } })).json.apiKey } });
    assert.equal(subir.status, esperado ? 201 : 409);
  }
});
