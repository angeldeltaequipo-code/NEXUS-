/**
 * Anti-repetición de notificaciones: cooldown por patente y cota de memoria.
 * Se prueba la lógica pura (sin red): el reloj se inyecta como parámetro.
 */
const test = require('node:test');
const assert = require('node:assert');
const { crearAntiRepeticion } = require('../lib/notify');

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
