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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-nac-'));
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

const SANTIAGO = { lat: -33.4489, lng: -70.6693 };
const ANTOFAGASTA = { lat: -23.6509, lng: -70.3975 };
const TALCA = { lat: -35.4264, lng: -71.6554 };

test('geo: distancia y detección de clonación', () => {
  const km = geo.distanciaKm(SANTIAGO.lat, SANTIAGO.lng, ANTOFAGASTA.lat, ANTOFAGASTA.lng);
  assert.ok(km > 1050 && km < 1120, `Santiago–Antofagasta ≈ 1090 km, dio ${km}`);
  const t0 = '2026-12-01T12:00:00.000Z';
  assert.ok(geo.evaluarClonacion({ ...SANTIAGO, timestamp: t0 }, { ...ANTOFAGASTA, timestamp: '2026-12-01T12:30:00.000Z' }));
  // Santiago → Talca en 3 h por Ruta 5: posible, no es clonación
  assert.equal(geo.evaluarClonacion({ ...SANTIAGO, timestamp: t0 }, { ...TALCA, timestamp: '2026-12-01T15:00:00.000Z' }), null);
  assert.equal(geo.coordValida(-33.4, -70.6), true);
  assert.equal(geo.coordValida(40.7, -74), false); // Nueva York
});

test('mapa, telemetría, clonación, rastreo y alcance por comuna', async () => {
  const s = await levantar();
  const ck = { Cookie: await s.login() };
  const crear = async (id, comuna, region, c, extra = {}) => {
    const r = await s.req('POST', '/api/camaras', { headers: ck, body: { id, nombre: id, ubicacion: `Acceso ${comuna}`, comuna, region, ...c, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.apiKey;
  };
  const kStgo = await crear('CAM-STGO', 'Santiago', 'Metropolitana', SANTIAGO);
  const kAnto = await crear('CAM-ANTO', 'Antofagasta', 'Antofagasta', ANTOFAGASTA, { conectividad: 'starlink', energia: 'solar' });

  // Validaciones geográficas
  assert.equal((await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-NY', lat: 40.7, lng: -74 } })).status, 400);
  assert.equal((await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-X1', region: 'Narnia' } })).status, 400);

  // Telemetría de nodo off-grid
  await s.req('POST', '/api/heartbeat', { headers: { 'X-API-Key': kAnto }, body: { telemetria: { bateria_pct: 18, solar_w: 0, enlace: 'starlink', latencia_ms: 41, basura: 'x', temp_c: 999 } } });
  const cams = (await s.req('GET', '/api/camaras', { headers: ck })).json;
  const anto = cams.find((c) => c.id === 'CAM-ANTO');
  assert.equal(anto.conectividad, 'starlink');
  assert.equal(anto.telemetria.bateria_pct, 18);
  assert.equal(anto.telemetria.temp_c, undefined); // fuera de rango → descartado
  assert.equal(anto.telemetria.basura, undefined);
  assert.equal(anto.bateria_baja, true);

  // Clonación: misma patente en Santiago y 30 min después en Antofagasta
  const hace = (min) => new Date(Date.now() - min * 60e3).toISOString();
  const a1 = await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': kStgo }, body: { patente: 'KLMN23', capturado: hace(40) } });
  assert.equal(a1.json.alerta, false);
  const a2 = await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': kAnto }, body: { patente: 'KLMN23', capturado: hace(10) } });
  assert.equal(a2.json.alerta, true);
  assert.equal(a2.json.tipo, 'CLONACION');
  assert.match(a2.json.estado, /^POSIBLE CLONACIÓN: vista en Santiago hace 30 min/);

  // Rastreo de la patente
  const ruta = (await s.req('GET', '/api/ruta?patente=klmn-23', { headers: ck })).json;
  assert.equal(ruta.puntos.length, 2);
  assert.deepEqual(ruta.comunas, ['Santiago', 'Antofagasta']);
  assert.equal(ruta.clonacionSospechada, true);
  assert.ok(ruta.kmTotal > 1000);

  // Mapa
  const mapa = (await s.req('GET', '/api/mapa', { headers: ck })).json;
  assert.equal(mapa.camaras.length, 2);
  assert.equal(mapa.alertas.length, 1);

  // Operador de comuna solo ve su comuna
  await s.req('POST', '/api/usuarios', { headers: ck, body: { usuario: 'op-stgo', password: 'clave-op-santiago', rol: 'operador', comuna: 'Santiago' } });
  const ck2 = { Cookie: await s.login('op-stgo', 'clave-op-santiago') };
  const ev2 = (await s.req('GET', '/api/eventos', { headers: ck2 })).json;
  assert.ok(ev2.length >= 1 && ev2.every((e) => e.comuna === 'Santiago'));
  assert.equal((await s.req('GET', '/api/camaras', { headers: ck2 })).json.length, 1);
  assert.equal((await s.req('GET', '/api/ruta?patente=KLMN23', { headers: ck2 })).json.puntos.length, 1);

  // Admin comunal: crea cámaras solo en su comuna y no administra la red
  await s.req('POST', '/api/usuarios', { headers: ck, body: { usuario: 'adm-anto', password: 'clave-admin-anto', rol: 'admin', comuna: 'Antofagasta' } });
  const ck3 = { Cookie: await s.login('adm-anto', 'clave-admin-anto') };
  const c3 = await s.req('POST', '/api/camaras', { headers: ck3, body: { id: 'CAM-ANTO-2', comuna: 'Santiago' } });
  assert.equal(c3.status, 201);
  assert.equal((await s.req('GET', '/api/camaras', { headers: ck3 })).json.find((c) => c.id === 'CAM-ANTO-2').comuna, 'Antofagasta');
  assert.equal((await s.req('PATCH', '/api/camaras/CAM-STGO', { headers: ck3, body: { activa: false } })).status, 404);
  assert.equal((await s.req('GET', '/api/usuarios', { headers: ck3 })).status, 403);
  assert.equal((await s.req('GET', '/api/nodos', { headers: ck3 })).status, 403);
});

test('federación: nodo comunal reporta alertas al hub y recibe la hotlist nacional', async () => {
  const hub = await levantar({ nodoNombre: 'HUB NACIONAL' });
  const ckHub = { Cookie: await hub.login() };
  const n = await hub.req('POST', '/api/nodos', { headers: ckHub, body: { id: 'muni-linares', nombre: 'Municipalidad de Linares', region: 'Maule', comuna: 'Linares' } });
  assert.equal(n.status, 201);
  // Encargo nacional publicado en el hub
  await hub.req('POST', '/api/hotlist', { headers: ckHub, body: { patente: 'RJKT83', motivo: 'Robo con violencia (Fiscalía)', nivel: 'CRITICA' } });

  const nodo = await levantar({ hubUrl: hub.base, hubNodeKey: n.json.apiKey });
  const ckNodo = { Cookie: await nodo.login() };
  // Encargo local del nodo: no sube al hub ni lo pisa la sincronización
  await nodo.req('POST', '/api/hotlist', { headers: ckNodo, body: { patente: 'HL4521', motivo: 'No autorizado en pasaje', nivel: 'PRECAUCION' } });

  assert.equal(await nodo.federacion.sincronizarHotlist(), 1);
  const hl = (await nodo.req('GET', '/api/hotlist', { headers: ckNodo })).json;
  assert.equal(hl.find((h) => h.patente === 'RJKT-83').origen, 'nacional');
  assert.equal(hl.find((h) => h.patente === 'HL-4521').origen, 'local');

  const cam = await nodo.req('POST', '/api/camaras', { headers: ckNodo, body: { id: 'CAM-EDGE-01', ubicacion: 'Pasaje Piloto', comuna: 'Linares', region: 'Maule', lat: -35.8467, lng: -71.5931 } });
  const k = { 'X-API-Key': cam.json.apiKey };
  const r1 = await nodo.req('POST', '/api/alerta', { headers: k, body: { patente: 'RJKT83' } });
  assert.equal(r1.json.alerta, true);
  await nodo.req('POST', '/api/alerta', { headers: k, body: { patente: 'GTKX45' } }); // tránsito normal
  await new Promise((r) => setTimeout(r, 300));

  // El hub recibe SOLO la alerta, nunca el tránsito normal
  const evHub = (await hub.req('GET', '/api/eventos', { headers: ckHub })).json;
  assert.equal(evHub.length, 1);
  assert.equal(evHub[0].patente, 'RJKT-83');
  assert.equal(evHub[0].nodo, 'MUNI-LINARES');
  assert.equal(evHub[0].camara, 'MUNI-LINARES/CAM-EDGE-01');
  assert.equal(evHub[0].comuna, 'Linares');

  // Hub caído → la alerta queda en cola y se reenvía después
  const fedOff = require('../lib/federacion').crearFederacion({ hubUrl: 'http://127.0.0.1:9', hubNodeKey: 'x', hubSyncSeg: 120 }, nodo.db, silencio);
  assert.equal(await fedOff.enviarAlerta({ patente: 'RJKT-83', nivel: 'CRITICA' }), false);
  assert.equal(nodo.federacion.info().pendientes, 1);
  nodo.db.prepare("UPDATE federacion_cola SET payload = json_set(payload, '$.camara', json('{\"id\":\"CAM-EDGE-01\"}'))").run();
  assert.equal(await nodo.federacion.vaciarCola(), 1);
  assert.equal(nodo.federacion.info().pendientes, 0);

  // Clave de nodo inválida
  assert.equal((await hub.req('POST', '/api/federacion/eventos', { headers: { 'X-Node-Key': 'nxn_falsa' }, body: {} })).status, 401);

  // Recuperado: el hub lo quita y el nodo también tras sincronizar
  await hub.req('DELETE', '/api/hotlist/RJKT-83', { headers: ckHub });
  assert.equal(await nodo.federacion.sincronizarHotlist(), 0);
  const hl2 = (await nodo.req('GET', '/api/hotlist', { headers: ckNodo })).json;
  assert.equal(hl2.some((h) => h.patente === 'RJKT-83'), false);
  assert.equal(hl2.some((h) => h.patente === 'HL-4521'), true);
});
