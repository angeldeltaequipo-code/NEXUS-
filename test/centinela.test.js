/** Centinela: autodefensa activa — veta IPs por comportamiento de ataque */
const test = require('node:test');
const assert = require('node:assert');
const { crearCentinela, esPrivada } = require('../lib/centinela');

test('ip privada nunca se veta', () => {
  assert.equal(esPrivada('127.0.0.1'), true);
  assert.equal(esPrivada('10.1.2.3'), true);
  assert.equal(esPrivada('8.8.8.8'), false);
});

test('escaneo de rutas trampa veta a la IP atacante', () => {
  let t = 1000;
  const c = crearCentinela({ ahora: () => t });
  for (let i = 0; i < 2; i++) assert.equal(c._anota('200.1.1.9', 'trampa', 6).vetado, false || i > 0);
  assert.equal(c.vetada('200.1.1.9'), true);
  assert.equal(c.vetada('200.1.1.10'), false, 'otras IP no se ven afectadas');
});

test('el veto expira y es progresivo', () => {
  let t = 1000;
  const c = crearCentinela({ ahora: () => t });
  c._anota('1.2.3.4', 'trampa', 6); c._anota('1.2.3.4', 'trampa', 6); // 12 pts -> veto 10 min
  assert.ok(c.vetada('1.2.3.4'));
  t += 11 * 60e3;
  assert.equal(c.vetada('1.2.3.4'), false, 'tras 11 min ya no está vetada');
  // reincide -> veto más largo
  c._anota('1.2.3.4', 'trampa', 6); c._anota('1.2.3.4', 'trampa', 6);
  const e = c.estado();
  assert.equal(e.vetadas[0].vetos, 2);
});

test('middleware corta a la IP vetada pero exime a un admin con sesión', async () => {
  let t = 5000;
  const c = crearCentinela({ ahora: () => t });
  c._anota('203.0.113.7', 'trampa', 6); c._anota('203.0.113.7', 'inyeccion', 6);
  const mw = c.middleware();
  const run = (req) => new Promise((resolver) => {
    const res = { statusCode: 200, _h: {}, set() { return this; }, status(s) { this.statusCode = s; return this; }, json(b) { resolver({ status: this.statusCode, b }); }, on() {} };
    mw(req, res, () => resolver({ status: 'next' }));
  });
  assert.equal((await run({ ip: '203.0.113.7', path: '/api/eventos', query: {}, body: {} })).status, 403);
  assert.equal((await run({ ip: '203.0.113.7', path: '/api/eventos', query: {}, body: {}, usuario: { rol: 'admin' } })).status, 'next', 'admin con sesión pasa');
  assert.equal((await run({ ip: '198.51.100.2', path: '/api/eventos', query: {}, body: {} })).status, 'next', 'IP limpia pasa');
});

test('inyección en la petición suma y puede vetar en el acto', async () => {
  let t = 9000;
  const c = crearCentinela({ ahora: () => t });
  const mw = c.middleware();
  const run = (req) => new Promise((resolver) => {
    const res = { statusCode: 200, set() { return this; }, status(s) { this.statusCode = s; return this; }, json(b) { resolver({ status: this.statusCode, b }); }, on() {} };
    mw(req, res, () => resolver({ status: 'next' }));
  });
  // Dos payloads de inyección (5+5=10) alcanzan el umbral
  await run({ ip: '45.9.9.9', path: '/api/x', query: { q: "' OR 1=1--" }, body: {} });
  const r2 = await run({ ip: '45.9.9.9', path: '/api/x', query: { q: '<script>alert(1)</script>' }, body: {} });
  assert.equal(r2.status, 403);
  assert.ok(c.vetada('45.9.9.9'));
});

test('estado reporta vetadas, sospechosos y total', () => {
  let t = 1000;
  const c = crearCentinela({ ahora: () => t });
  c._anota('77.1.1.1', 'auth', 3); // sospechoso, no vetado
  c._anota('88.2.2.2', 'trampa', 6); c._anota('88.2.2.2', 'trampa', 6); // vetado
  const e = c.estado();
  assert.equal(e.vetadasAhora, 1);
  assert.equal(e.totalBloqueados, 1);
  assert.ok(e.sospechosos.some((s) => s.ip === '77.1.1.1'));
});
