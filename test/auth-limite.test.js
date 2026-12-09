/** Límite de intentos de login por IP: conteo, reinicio de ventana y cota de memoria. */
const test = require('node:test');
const assert = require('node:assert');
const { crearAuth } = require('../lib/auth');

// crearAuth no toca la base de datos para el throttle por IP, así que basta un cfg mínimo.
const nuevaAuth = () => crearAuth(null, {});

// Simula el middleware limiteLogin: devuelve true si bloquea (429).
function bloquea(auth, ip) {
  let bloqueado = false;
  const res = { status() { bloqueado = true; return { json() {} }; } };
  auth.limiteLogin({ ip }, res, () => {});
  return bloqueado;
}

test('bloquea la IP al 6.º intento y la libera tras limpiarFallos', () => {
  const auth = nuevaAuth();
  const ip = '203.0.113.7';
  for (let i = 0; i < 5; i++) {
    assert.equal(bloquea(auth, ip), false, `intento ${i + 1} no debe bloquear todavía`);
    auth.registrarFallo(ip);
  }
  assert.equal(bloquea(auth, ip), true, 'tras 5 fallos la IP queda bloqueada');
  auth.limpiarFallos(ip); // ingreso correcto
  assert.equal(bloquea(auth, ip), false, 'un ingreso correcto limpia el bloqueo');
});

test('la ventana de 15 min se reinicia: fallos vencidos no bloquean', () => {
  const auth = nuevaAuth();
  const ip = '203.0.113.8';
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) auth.registrarFallo(ip, t0);
  // Pasados más de 15 min, el siguiente fallo abre una ventana nueva con n = 1.
  auth.registrarFallo(ip, t0 + 16 * 60e3);
  assert.equal(bloquea(auth, ip), false, 'con la ventana vencida no se bloquea con un solo fallo nuevo');
});

test('cota de memoria: las entradas vencidas se barren y el mapa no crece sin límite', () => {
  const auth = nuevaAuth();
  const t0 = Date.now();
  // Más de MAX_IPS (10 000) IP distintas que fallan una vez y nunca vuelven.
  for (let i = 0; i <= 10000; i++) auth.registrarFallo(`10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`, t0);
  assert.equal(auth.intentosActivos(), 10001, 'todas siguen vigentes dentro de la ventana');
  // Una IP nueva 16 min después: supera la cota y dispara el barrido de lo ya vencido.
  auth.registrarFallo('198.51.100.1', t0 + 16 * 60e3);
  assert.equal(auth.intentosActivos(), 1, 'solo queda la entrada vigente; las vencidas se eliminaron');
});

test('podarIntentos conserva las entradas vigentes', () => {
  const auth = nuevaAuth();
  const t0 = Date.now();
  auth.registrarFallo('192.0.2.1', t0 - 20 * 60e3); // vencida
  auth.registrarFallo('192.0.2.2', t0);             // vigente
  assert.equal(auth.intentosActivos(), 2);
  auth.podarIntentos(t0);
  assert.equal(auth.intentosActivos(), 1, 'se elimina solo la vencida');
});
