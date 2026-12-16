/**
 * Anti-repetición de notificaciones: cooldown por patente y cota de memoria.
 * Se prueba la lógica pura (sin red): el reloj se inyecta como parámetro.
 */
const test = require('node:test');
const assert = require('node:assert');
const { crearAntiRepeticion, crearNotificador, escaparMarkdown } = require('../lib/notify');

const COOLDOWN = 5 * 60e3; // 5 minutos

test('la primera vez envía; dentro del cooldown NO repite', () => {
  const r = crearAntiRepeticion(COOLDOWN);
  const t0 = 1_000_000;
  assert.equal(r.registrar('AB-1234', t0), true, 'primer envío');
  assert.equal(r.registrar('AB-1234', t0 + 60e3), false, 'un minuto después: en cooldown');
  assert.equal(r.registrar('AB-1234', t0 + COOLDOWN - 1), false, 'justo antes de vencer: en cooldown');
});

test('pasado el cooldown vuelve a enviar la misma patente', () => {
  const r = crearAntiRepeticion(COOLDOWN);
  const t0 = 2_000_000;
  assert.equal(r.registrar('CDEF-77', t0), true);
  assert.equal(r.registrar('CDEF-77', t0 + COOLDOWN), true, 'exactamente al vencer: envía');
  assert.equal(r.registrar('CDEF-77', t0 + COOLDOWN + 1), false, 'reinicia la ventana');
});

test('patentes distintas no se bloquean entre sí', () => {
  const r = crearAntiRepeticion(COOLDOWN);
  const t0 = 3_000_000;
  assert.equal(r.registrar('AAAA-11', t0), true);
  assert.equal(r.registrar('BBBB-22', t0), true);
  assert.equal(r.registrar('AAAA-11', t0 + 10), false, 'A sigue en cooldown');
  assert.equal(r.registrar('BBBB-22', t0 + 10), false, 'B sigue en cooldown');
});

test('podar elimina solo las entradas ya vencidas (inertes)', () => {
  const r = crearAntiRepeticion(COOLDOWN);
  const t0 = 4_000_000;
  r.registrar('VIEJA-01', t0);                 // vencerá
  r.registrar('NUEVA-02', t0 + COOLDOWN);       // aún vigente al podar
  assert.equal(r.tamano(), 2);
  r.podar(t0 + COOLDOWN + 1);                    // VIEJA ya venció; NUEVA no
  assert.equal(r.tamano(), 1, 'queda solo la vigente');
  // Podar no cambia el comportamiento observable: la vencida enviaría igual.
  assert.equal(r.registrar('VIEJA-01', t0 + COOLDOWN + 2), true);
});

test('cota de memoria: al superar el máximo se barren las vencidas', () => {
  const max = 100;
  const r = crearAntiRepeticion(COOLDOWN, max);
  const t0 = 5_000_000;
  // max+1 patentes vencidas (cada una fuera de su cooldown respecto al final)
  for (let i = 0; i <= max; i++) r.registrar('OLD-' + i, t0);
  // Una patente nueva y vigente, pasado el cooldown de las anteriores:
  // al insertarla se supera el tope y se podan las vencidas.
  const resultado = r.registrar('FRESCA-00', t0 + COOLDOWN + 1);
  assert.equal(resultado, true);
  assert.equal(r.tamano(), 1, 'tras podar solo queda la vigente');
});

test('las entradas vigentes NO se podan aunque se supere el máximo', () => {
  const max = 50;
  const r = crearAntiRepeticion(COOLDOWN, max);
  const t0 = 6_000_000;
  // Todas vigentes (mismo instante, dentro del cooldown): no hay nada inerte que podar.
  for (let i = 0; i <= max; i++) r.registrar('HOT-' + i, t0);
  assert.equal(r.tamano(), max + 1, 'no se pierde ninguna vigente');
  // y todas siguen bloqueando correctamente
  assert.equal(r.registrar('HOT-0', t0 + 1), false);
});

// ---------------------------------------------------------------- olvidar: libera el cooldown
test('olvidar libera el cooldown de una clave (permite reintentar al instante)', () => {
  const r = crearAntiRepeticion(COOLDOWN);
  const t0 = 7_000_000;
  assert.equal(r.registrar('ZZ-9999', t0), true, 'primer registro');
  assert.equal(r.registrar('ZZ-9999', t0 + 10), false, 'en cooldown: no repite');
  assert.equal(r.olvidar('ZZ-9999'), true, 'olvidar quita la entrada existente');
  assert.equal(r.registrar('ZZ-9999', t0 + 20), true, 'tras olvidar, se puede registrar de nuevo');
  assert.equal(r.olvidar('NO-EXISTE'), false, 'olvidar una clave ausente devuelve false');
});

test('olvidar no afecta a otras claves ni deja entradas colgando', () => {
  const r = crearAntiRepeticion(COOLDOWN);
  const t0 = 7_100_000;
  r.registrar('AA-0001', t0);
  r.registrar('BB-0002', t0);
  assert.equal(r.tamano(), 2);
  r.olvidar('AA-0001');
  assert.equal(r.tamano(), 1, 'solo se quita la clave indicada');
  assert.equal(r.registrar('BB-0002', t0 + 10), false, 'la otra sigue en cooldown');
});

// --------------------------------------------- alerta: una caída transitoria NO silencia la alerta
/** Reemplaza globalThis.fetch por un stub durante fn() y lo restaura al terminar. */
async function conFetch(stub, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

const CFG = { telegramToken: 'T', telegramChatId: 'C', notifyCooldownMin: 5, timezone: 'America/Santiago' };
const LOG_MUDO = { log() {}, error() {} };
const ALERTA = { patente: 'KK-1234', motivo: 'robo', nivel: 'CRITICA', camara: 'CAM-1', ubicacion: 'Centro', timestamp: '2026-01-01T12:00:00Z' };

test('alerta: si el envío falla, la misma patente se reintenta (no queda en cooldown)', async () => {
  let llamadas = 0;
  await conFetch(async () => { llamadas++; throw new Error('red caída'); }, async () => {
    const n = crearNotificador(CFG, LOG_MUDO);
    const r1 = await n.alerta(ALERTA);
    assert.equal(r1.enviado, false, 'primer intento falla');
    const r2 = await n.alerta(ALERTA); // misma patente, dentro del cooldown
    assert.equal(r2.enviado, false, 'segundo intento también falla');
    assert.notEqual(r2.razon, 'cooldown', 'NO debe bloquearse por cooldown tras una falla');
    assert.equal(llamadas, 2, 'se reintentó el envío de verdad');
  });
});

test('alerta: tras un envío exitoso sí se respeta el cooldown (se evita el duplicado)', async () => {
  let llamadas = 0;
  await conFetch(async () => { llamadas++; return { ok: true }; }, async () => {
    const n = crearNotificador(CFG, LOG_MUDO);
    const r1 = await n.alerta(ALERTA);
    assert.equal(r1.enviado, true, 'envío exitoso');
    const r2 = await n.alerta(ALERTA); // misma patente, dentro del cooldown
    assert.equal(r2.enviado, false);
    assert.equal(r2.razon, 'cooldown', 'tras éxito, la repetición inmediata se bloquea');
    assert.equal(llamadas, 1, 'no se reenvía dentro del cooldown');
  });
});

test('alerta: una respuesta HTTP de error también libera el cooldown para reintentar', async () => {
  let llamadas = 0;
  await conFetch(async () => { llamadas++; return { ok: false, status: 503 }; }, async () => {
    const n = crearNotificador(CFG, LOG_MUDO);
    await n.alerta(ALERTA);
    const r2 = await n.alerta(ALERTA);
    assert.notEqual(r2.razon, 'cooldown', 'un 5xx transitorio no debe silenciar la alerta');
    assert.equal(llamadas, 2);
  });
});

test('escaparMarkdown neutraliza los caracteres que rompen el Markdown de Telegram', () => {
  assert.equal(escaparMarkdown('robo *grave*'), 'robo \\*grave\\*');
  assert.equal(escaparMarkdown('a_b `c` [d]'), 'a\\_b \\`c\\` \\[d]');
  // El texto normal no se altera (no cambia el mensaje del caso feliz)
  assert.equal(escaparMarkdown('robo con violencia'), 'robo con violencia');
  assert.equal(escaparMarkdown(null), '');
  assert.equal(escaparMarkdown(undefined), '');
});

test('alerta: un motivo con Markdown no rompe el envío y va escapado en el cuerpo', async () => {
  let cuerpo = null;
  await conFetch(async (_url, opts) => { cuerpo = JSON.parse(opts.body); return { ok: true }; }, async () => {
    const n = crearNotificador(CFG, LOG_MUDO);
    // motivo, ubicación y cámara con caracteres que antes provocaban HTTP 400 y perdían la alerta
    const r = await n.alerta({
      patente: 'KK-1234', motivo: 'vehículo *robado* (causa_123)', nivel: 'CRITICA',
      camara: 'CAM_[1]', ubicacion: 'Av. `Siempre` Viva', timestamp: '2026-01-01T12:00:00Z',
    });
    assert.equal(r.enviado, true, 'la alerta sí se envía pese a los caracteres especiales');
    assert.equal(cuerpo.parse_mode, 'Markdown');
    assert.ok(cuerpo.text.includes('vehículo \\*robado\\* (causa\\_123)'), 'motivo escapado');
    assert.ok(cuerpo.text.includes('Av. \\`Siempre\\` Viva'), 'ubicación escapada');
    assert.ok(cuerpo.text.includes('CAM\\_\\[1]'), 'cámara escapada');
    // Sin caracteres de Markdown sin escapar provenientes de los campos dinámicos
    assert.ok(!/Motivo: vehículo \*robado\*/.test(cuerpo.text), 'no queda Markdown crudo del motivo');
  });
});
