/** NEXUS Hogar: flujo interesado → agendado → instalado y panel privado del cliente */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearApp } = require('../server');
const { normalizarTelefono, sumarMeses } = require('../lib/hogar');

const ADMIN = 'Clave-Admin-Segura-2026';
const silencio = { log() {}, error() {} };
let s;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hogar-'));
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
  const req = async (metodo, ruta, { body, headers = {} } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await fetch(base + ruta, { method: metodo, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const t = await r.text(); let json; try { json = JSON.parse(t); } catch { json = t; }
    return { status: r.status, json, headers: r.headers };
  };
  const login = async (u, p) => ({ Cookie: (await req('POST', '/api/login', { body: { usuario: u, password: p } })).headers.get('set-cookie').split(';')[0] });
  s = { server, db: inst.db, dir, req, login };
});
test.after(() => { s.server.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); });

test('hogar: utilidades de teléfono y garantía', () => {
  assert.equal(normalizarTelefono('9 2211 4815'), '56922114815');
  assert.equal(normalizarTelefono('+56 9 2211 4815'), '56922114815');
  assert.equal(normalizarTelefono('22114815'), '56922114815');
  assert.equal(normalizarTelefono('12345'), null);
  assert.equal(sumarMeses('2026-12-21', 6), '2027-06-21');
  assert.equal(sumarMeses('2026-08-31', 6), '2027-02-28');
});

test('hogar: sin sesión no se ven ni crean clientes', async () => {
  assert.equal((await s.req('GET', '/api/hogar/clientes')).status, 401);
  assert.equal((await s.req('POST', '/api/hogar/clientes', { body: { nombre: 'X Y', telefono: '922114815', camaras: 1 } })).status, 401);
});

test('hogar: flujo completo y panel del cliente sin datos de contacto', async () => {
  const ck = await s.login('admin', ADMIN);
  assert.equal((await s.req('POST', '/api/hogar/clientes', { headers: ck, body: { nombre: 'Ana', telefono: '123', camaras: 1 } })).status, 400);
  assert.equal((await s.req('POST', '/api/hogar/clientes', { headers: ck, body: { nombre: 'Ana', telefono: '987654321', camaras: 5 } })).status, 400);

  const c = await s.req('POST', '/api/hogar/clientes', { headers: ck, body: { nombre: 'Ana Prueba Soto', telefono: '9 8765 4321', direccion: 'Calle Falsa 123', camaras: 2 } });
  assert.equal(c.status, 201);
  assert.equal(c.json.precio, 179990);
  assert.equal(c.json.telefono, '56987654321');
  assert.equal(c.json.estado, 'interesado');
  assert.equal(c.json.tienePanel, false);
  const id = c.json.id;

  assert.equal((await s.req('POST', `/api/hogar/clientes/${id}/estado`, { headers: ck, body: { estado: 'agendado' } })).status, 400);
  const ag = await s.req('POST', `/api/hogar/clientes/${id}/estado`, { headers: ck, body: { estado: 'agendado', fecha: '2026-12-28' } });
  assert.equal(ag.json.estado, 'agendado');
  assert.equal(ag.json.clave, undefined);

  const ins = await s.req('POST', `/api/hogar/clientes/${id}/estado`, { headers: ck, body: { estado: 'instalado', fecha: '2026-12-28', camaras: ['Entrada', 'Patio'] } });
  assert.equal(ins.json.estado, 'instalado');
  assert.equal(ins.json.garantiaHasta, '2027-06-28');
  assert.deepEqual(ins.json.camaras.map((k) => k.nombre), ['Entrada', 'Patio']);
  assert.match(ins.json.clave, /^nxh_[A-Za-z0-9_-]{32}$/);

  // La clave no queda guardada en claro
  const fila = s.db.prepare('SELECT token_hash FROM hogar_clientes WHERE id = ?').get(id);
  assert.notEqual(fila.token_hash, ins.json.clave);
  assert.equal(fila.token_hash.length, 64);

  // Panel del cliente: primer nombre, cámaras y garantía; nunca dirección ni teléfono
  const panel = await s.req('GET', '/api/hogar/panel', { headers: { 'X-Hogar-Key': ins.json.clave } });
  assert.equal(panel.status, 200);
  assert.equal(panel.json.nombre, 'Ana');
  assert.equal(panel.json.camaras.length, 2);
  assert.equal(panel.json.garantiaVigente, true);
  const crudo = JSON.stringify(panel.json);
  assert.ok(!crudo.includes('Calle Falsa') && !crudo.includes('56987654321') && !crudo.includes('Soto'));

  // Sin clave, con clave inventada, o con la clave en la URL: no entra
  assert.equal((await s.req('GET', '/api/hogar/panel')).status, 401);
  assert.equal((await s.req('GET', '/api/hogar/panel', { headers: { 'X-Hogar-Key': `nxh_${'a'.repeat(32)}` } })).status, 401);
  assert.equal((await s.req('GET', `/api/hogar/panel?k=${ins.json.clave}`)).status, 401);

  // Regenerar el link invalida el anterior
  const nuevo = await s.req('POST', `/api/hogar/clientes/${id}/link`, { headers: ck });
  assert.equal((await s.req('GET', '/api/hogar/panel', { headers: { 'X-Hogar-Key': ins.json.clave } })).status, 401);
  assert.equal((await s.req('GET', '/api/hogar/panel', { headers: { 'X-Hogar-Key': nuevo.json.clave } })).status, 200);

  // Resumen de ventas
  const lista = await s.req('GET', '/api/hogar/clientes', { headers: ck });
  assert.equal(lista.json.resumen.instalado, 1);
  assert.equal(lista.json.resumen.vendido, 179990);
  assert.equal(lista.json.resumen.camarasInstaladas, 2);
  assert.equal(lista.json.clientes[0].clave, undefined);

  // La auditoría no guarda datos personales
  const aud = JSON.stringify(s.db.prepare("SELECT * FROM auditoria WHERE accion LIKE 'HOGAR_%'").all());
  assert.ok(aud.includes('HOGAR_CLIENTE_CREAR') && !aud.includes('Ana') && !aud.includes('56987654321'));

  // Supresión: borra cliente, cámaras y link
  assert.equal((await s.req('DELETE', `/api/hogar/clientes/${id}`, { headers: ck })).status, 200);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM hogar_camaras').get().n, 0);
  assert.equal((await s.req('GET', '/api/hogar/panel', { headers: { 'X-Hogar-Key': nuevo.json.clave } })).status, 401);
});

test('hogar: el contacto público solo entrega el WhatsApp del negocio', async () => {
  const r = await s.req('GET', '/api/hogar/contacto');
  assert.deepEqual(r.json, { whatsapp: '56922114815' });
});
