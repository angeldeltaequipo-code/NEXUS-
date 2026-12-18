/** Pruebas unitarias del cifrado AES-256-GCM del núcleo de seguridad. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const seg = require('../lib/seguridad');

const clave = crypto.randomBytes(32);

test('ida y vuelta de texto conserva el contenido', () => {
  for (const s of ['hola mundo', 'áéíóú ñ · patente BBCC-12', '{"secreto":"ABC234"}']) {
    assert.equal(seg.descifrarTexto(clave, seg.cifrarTexto(clave, s)), s);
  }
});

test('ida y vuelta de una cadena vacía (regresión: cuerpo de 0 bytes)', () => {
  // Cifrar '' produce exactamente 32 bytes (MAGIA+IV+tag, sin cuerpo).
  const buf = seg.cifrar(clave, Buffer.from('', 'utf8'));
  assert.equal(buf.length, 32);
  assert.equal(seg.estaCifrado(buf), true, 'un cifrado de 32 bytes SÍ está cifrado');
  assert.equal(seg.descifrarTexto(clave, seg.cifrarTexto(clave, '')), '');
});

test('estaCifrado distingue datos cifrados de texto plano antiguo', () => {
  assert.equal(seg.estaCifrado(seg.cifrar(clave, Buffer.from('x'))), true);
  assert.equal(seg.estaCifrado(Buffer.from('SQLite format 3\u0000')), false); // respaldo antiguo sin cifrar
  assert.equal(seg.estaCifrado(Buffer.from('')), false);
  assert.equal(seg.estaCifrado('no es buffer'), false);
});

test('descifrar deja intactos los datos no cifrados (compatibilidad previa)', () => {
  const plano = Buffer.from('contenido anterior al cifrado');
  assert.ok(seg.descifrar(clave, plano).equals(plano));
});

test('una clave distinta no puede descifrar (autenticación GCM)', () => {
  const buf = seg.cifrar(clave, Buffer.from('datos sensibles'));
  assert.throws(() => seg.descifrar(crypto.randomBytes(32), buf));
});

test('un dato cifrado alterado falla la verificación de integridad', () => {
  const buf = seg.cifrar(clave, Buffer.from('evidencia'));
  buf[buf.length - 1] ^= 0xff; // se manipula el último byte del cuerpo
  assert.throws(() => seg.descifrar(clave, buf));
});
