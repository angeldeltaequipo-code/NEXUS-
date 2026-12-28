/** Pruebas del parser de .env (cargarDotenv): recorte de espacios y comillas. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cargarDotenv } = require('../lib/config');

/** Escribe un .env temporal, lo carga en un entorno limpio y devuelve el valor. */
function cargar(contenido, clave) {
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-env-')), '.env');
  fs.writeFileSync(archivo, contenido);
  // cargarDotenv NO pisa variables ya definidas, así que partimos de una limpia.
  delete process.env[clave];
  cargarDotenv(archivo);
  const valor = process.env[clave];
  delete process.env[clave];
  fs.rmSync(path.dirname(archivo), { recursive: true, force: true });
  return valor;
}

test('recorta el espacio sobrante al final del valor (regresión)', () => {
  // Antes `(.*)` era goloso y conservaba los espacios → token/clave rotos.
  assert.equal(cargar('NEXUS_TEST_TOKEN=abc123   \n', 'NEXUS_TEST_TOKEN'), 'abc123');
  assert.equal(cargar('NEXUS_TEST_HOST=  10.0.0.5  \n', 'NEXUS_TEST_HOST'), '10.0.0.5');
});

test('quita las comillas solo cuando envuelven todo el valor', () => {
  assert.equal(cargar('NEXUS_TEST_A="valor"\n', 'NEXUS_TEST_A'), 'valor');
  assert.equal(cargar("NEXUS_TEST_B='valor'\n", 'NEXUS_TEST_B'), 'valor');
  // Comillas con espacio sobrante afuera: antes dejaba la comilla pegada al valor.
  assert.equal(cargar('NEXUS_TEST_C="valor"   \n', 'NEXUS_TEST_C'), 'valor');
});

test('preserva el espacio interno de un valor entre comillas', () => {
  // Una contraseña entre comillas puede llevar espacios a propósito: no se tocan.
  assert.equal(cargar('NEXUS_TEST_PASS="a b c"\n', 'NEXUS_TEST_PASS'), 'a b c');
});

test('no interpreta comillas sueltas ni desbalanceadas como envoltura', () => {
  assert.equal(cargar('NEXUS_TEST_D=valor"\n', 'NEXUS_TEST_D'), 'valor"');
  assert.equal(cargar('NEXUS_TEST_E="valor\n', 'NEXUS_TEST_E'), '"valor');
});

test('no pisa una variable ya presente en el entorno', () => {
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-env-')), '.env');
  fs.writeFileSync(archivo, 'NEXUS_TEST_EXIST=del-archivo\n');
  process.env.NEXUS_TEST_EXIST = 'del-entorno';
  cargarDotenv(archivo);
  assert.equal(process.env.NEXUS_TEST_EXIST, 'del-entorno');
  delete process.env.NEXUS_TEST_EXIST;
  fs.rmSync(path.dirname(archivo), { recursive: true, force: true });
});

test('ignora líneas en blanco y comentarios', () => {
  const contenido = '# comentario\n\n   \nNEXUS_TEST_F=ok\n';
  assert.equal(cargar(contenido, 'NEXUS_TEST_F'), 'ok');
});
