/** Expediente de evidencia: emisión con motivo, contenido sellado y verificación pública */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearApp } = require('../server');

const ADMIN = 'Clave-Admin-Segura-2026';
let s;
test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-exp-'));
  const cfg = {
    port: 0, host: '127.0.0.1', dataDir: dir, dbPath: path.join(dir, 'nexus.db'), fotosDir: path.join(dir, 'fotos'),
    timezone: 'America/Santiago', sessionHours: 1, cookieSecure: false, trustProxy: 'loopback',
    retentionDays: 30, alertRetentionDays: 365, auditRetentionDays: 730, camaraOfflineMin: 3, backupDias: 14,
    telegramToken: '', telegramChatId: '', notifyCooldownMin: 5, adminPasswordInicial: ADMIN, nodoNombre: 'TEST', exigirMotivo: true,
  };
  const inst = crearApp(cfg, { log() {}, error() {} });
  const server = inst.app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (metodo, ruta, { body, headers = {}, raw, tipo } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (tipo) h['Content-Type'] = tipo;
    const r = await fetch(base + ruta, { method: metodo, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; }
    return { status: r.status, json, headers: r.headers };
  };
  const login = async (u, p) => ({ Cookie: (await req('POST', '/api/login', { body: { usuario: u, password: p } })).headers.get('set-cookie').split(';')[0] });
  s = { server, db: inst.db, dir, req, login };
});
test.after(() => { s.server.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); });

test('expediente: exige motivo, sella el contenido con foto y se verifica sin exponer datos', async () => {
  const ck = await s.login('admin', ADMIN);
  const cam = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-X', nombre: 'Acceso', ubicacion: 'Ruta 5', region: 'Maule', comuna: 'Linares', lat: -35.838, lng: -71.64 } });
  await s.req('POST', '/api/hotlist', { headers: ck, body: { patente: 'RJKT83', motivo: 'Robo con violencia', nivel: 'CRITICA' } });
  const k = { 'X-API-Key': cam.json.apiKey };
  await s.req('POST', '/api/alerta', { headers: k, body: { patente: 'RJKT83', confianza: 96, capturado: new Date(Date.now() - 3600e3).toISOString() } });
  const a = await s.req('POST', '/api/alerta', { headers: k, body: { patente: 'RJKT83', confianza: 94 } });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
  assert.equal((await s.req('PUT', `/api/eventos/${a.json.id}/foto`, { headers: k, raw: jpeg, tipo: 'image/jpeg' })).status, 201);

  assert.equal((await s.req('POST', '/api/expedientes', { headers: ck, body: { patente: 'RJKT83' } })).status, 400, 'sin motivo no hay expediente');
  const e = await s.req('POST', '/api/expedientes', { headers: ck, body: { patente: 'RJ-KT-83', motivo: 'RUC 2600123456-7', dias: 7 } });
  assert.equal(e.status, 201);
  assert.match(e.json.folio, /^NX-\d{4}-000001$/);
  const x = await s.req('GET', `/api/expedientes/${e.json.folio}`, { headers: ck });
  assert.equal(x.json.integro, true);
  assert.equal(x.json.contenido.lecturas.length, 2);
  assert.equal(x.json.contenido.encargo.motivo, 'Robo con violencia');
  const crypto = require('crypto');
  assert.equal(x.json.contenido.lecturas[1].foto.sha256, crypto.createHash('sha256').update(jpeg).digest('hex'), 'huella de la foto original');
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM auditoria WHERE accion = 'EXPEDIENTE_EMITIR'").get().n, 1);

  // Verificación pública: sin sesión, solo sí/no
  const ok = await s.req('GET', `/api/verificar?folio=${e.json.folio}&hash=${e.json.hash}`);
  assert.equal(ok.json.valido, true);
  assert.equal(ok.json.patente, undefined, 'no expone la patente');
  const mal = await s.req('GET', `/api/verificar?folio=${e.json.folio}&hash=${'0'.repeat(64)}`);
  assert.equal(mal.json.valido, false);
  // Si alguien altera el contenido en la base, deja de verificar
  s.db.prepare("UPDATE expedientes SET contenido = replace(contenido, 'Ruta 5', 'Ruta 7') WHERE folio = ?").run(e.json.folio);
  assert.equal((await s.req('GET', `/api/verificar?folio=${e.json.folio}&hash=${e.json.hash}`)).json.valido, false);

  // Otro operador no puede leer el expediente ajeno
  await s.req('POST', '/api/usuarios', { headers: ck, body: { usuario: 'op2', password: 'Turno-noche-2026', rol: 'operador' } });
  const op = await s.login('op2', 'Turno-noche-2026');
  assert.equal((await s.req('GET', `/api/expedientes/${e.json.folio}`, { headers: op })).status, 404);
});

test('hotlist: importación masiva con líneas inválidas informadas', async () => {
  const ck = await s.login('admin', ADMIN);
  const r = await s.req('POST', '/api/hotlist/importar', { headers: ck, body: { texto: 'BBCC-12; Robo; CRITICA; 2099-01-01\nHL-4521; No autorizado; PRECAUCION\nNOPATENTE; x\nzz' } });
  assert.equal(r.json.agregadas, 2);
  assert.deepEqual(r.json.invalidas, [3, 4]);
  const lista = (await s.req('GET', '/api/hotlist', { headers: ck })).json;
  assert.equal(lista.find((h) => h.patente === 'HL-4521').nivel, 'PRECAUCION');
  assert.equal(lista.find((h) => h.patente === 'BBCC-12').vence, '2099-01-01');
});
