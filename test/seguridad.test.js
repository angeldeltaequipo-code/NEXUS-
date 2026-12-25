/** Pruebas de seguridad: 2FA, bloqueo, contraseñas, CSRF, cabeceras, cifrado, bitácora, alcance */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearApp } = require('../server');
const seg = require('../lib/seguridad');
const { respaldar } = require('../lib/backup');

const silencio = { log() {}, error() {} };
const servidores = [];
const ADMIN = 'Clave-Admin-Segura-2026';

async function levantar(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-seg-'));
  const cfg = {
    port: 0, host: '127.0.0.1', dataDir: dir, dbPath: path.join(dir, 'nexus.db'), fotosDir: path.join(dir, 'fotos'),
    timezone: 'America/Santiago', sessionHours: 1, cookieSecure: false, trustProxy: 'loopback',
    retentionDays: 30, alertRetentionDays: 365, auditRetentionDays: 730, camaraOfflineMin: 3, backupDias: 14,
    telegramToken: '', telegramChatId: '', notifyCooldownMin: 5, adminPasswordInicial: ADMIN,
    nodoNombre: 'TEST', exigir2faAdmin: true, sesionInactividadMin: 30, ...extra,
  };
  const inst = crearApp(cfg, silencio);
  const server = inst.app.listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  servidores.push({ server, db: inst.db, dir });
  const req = async (metodo, ruta, { body, headers = {}, raw } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const r = await fetch(base + ruta, { method: metodo, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const t = await r.text();
    let json; try { json = JSON.parse(t); } catch { json = t; }
    return { status: r.status, json, headers: r.headers, raw: t };
  };
  const cookieDe = (r) => r.headers.get('set-cookie').split(';')[0];
  return { ...inst, cfg, dir, base, req, cookieDe };
}
test.after(() => { for (const s of servidores) { s.server.close(); s.db.close(); fs.rmSync(s.dir, { recursive: true, force: true }); } });

/** Inscribe 2FA y devuelve { cookie, secreto, codigos } */
async function inscribir2fa(s, usuario = 'admin', password = ADMIN) {
  const l = await s.req('POST', '/api/login', { body: { usuario, password } });
  const cookie = s.cookieDe(l);
  const ini = await s.req('POST', '/api/yo/2fa/iniciar', { headers: { Cookie: cookie }, body: { password } });
  assert.equal(ini.status, 200);
  assert.match(ini.json.qr, /^data:image\/svg\+xml;base64,/);
  const act = await s.req('POST', '/api/yo/2fa/activar', { headers: { Cookie: cookie }, body: { codigo: seg.totp(ini.json.secreto) } });
  assert.equal(act.status, 200);
  return { cookie, secreto: ini.json.secreto, codigos: act.json.codigosRecuperacion };
}

test('TOTP cumple el vector de prueba de la RFC 6238', () => {
  const secreto = seg.base32(Buffer.from('12345678901234567890'));
  assert.equal(seg.totp(secreto, 59e3), '287082');
  assert.equal(seg.totp(secreto, 1111111109e3), '081804');
  const paso = seg.verificarTotp(secreto, '287082', -1, 59e3);
  assert.ok(paso !== null);
  assert.equal(seg.verificarTotp(secreto, '287082', paso, 59e3), null, 'un código no se puede reutilizar');
});

test('política de contraseñas', () => {
  assert.match(seg.problemaPassword('corta1!'), /12 caracteres/);
  assert.match(seg.problemaPassword('Password123!', ''), /común/);
  assert.match(seg.problemaPassword('guardia-turno-2026', 'guardia'), /nombre de usuario/);
  assert.match(seg.problemaPassword('solominusculas'), /combine/);
  assert.equal(seg.problemaPassword('Turno-noche-2026'), null);
  assert.equal(seg.problemaPassword('una frase larga y facil de recordar'), null);
});

test('limiteSeguro: clampa el limit de consulta y neutraliza el LIMIT -1 de SQLite', () => {
  // valores válidos se respetan
  assert.equal(seg.limiteSeguro('5', 50, 200), 5);
  assert.equal(seg.limiteSeguro(5, 50, 200), 5);
  // por encima del máximo se recorta al tope
  assert.equal(seg.limiteSeguro('99999', 50, 200), 200);
  assert.equal(seg.limiteSeguro('500', 500, 5000), 500);
  // ausente / vacío / basura → valor por defecto
  assert.equal(seg.limiteSeguro(undefined, 50, 200), 50);
  assert.equal(seg.limiteSeguro('', 50, 200), 50);
  assert.equal(seg.limiteSeguro('abc', 200, 2000), 200);
  // cero y negativos NO deben pasar (en SQLite LIMIT -1 = sin tope → fuga de datos)
  assert.equal(seg.limiteSeguro('0', 50, 200), 50);
  assert.equal(seg.limiteSeguro('-1', 50, 200), 50);
  assert.equal(seg.limiteSeguro('-999', 500, 5000), 500);
  // los decimales se truncan a entero (un real no debe llegar al SQL)
  assert.equal(seg.limiteSeguro('1.9', 50, 200), 1);
  assert.equal(seg.limiteSeguro('7.5', 50, 200), 7);
  // el defecto nunca puede superar el máximo
  assert.equal(seg.limiteSeguro(undefined, 500, 200), 200);
});

test('celdaCsv: neutraliza la inyección de fórmulas y entrecomilla el valor', () => {
  // texto normal: solo se entrecomilla
  assert.equal(seg.celdaCsv('BBCC-12'), '"BBCC-12"');
  assert.equal(seg.celdaCsv('Pasaje Los Robles 123'), '"Pasaje Los Robles 123"');
  // valores de riesgo (empiezan con = + - @ o control): se antepone comilla simple
  assert.equal(seg.celdaCsv('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(seg.celdaCsv('+1+1'), `"'+1+1"`);
  assert.equal(seg.celdaCsv('-2+3'), `"'-2+3"`);
  assert.equal(seg.celdaCsv('@SUM(A1)'), `"'@SUM(A1)"`);
  assert.equal(seg.celdaCsv('\tcmd'), `"'\tcmd"`);
  assert.equal(seg.celdaCsv('\rojo'), `"'\rojo"`);
  assert.equal(seg.celdaCsv('\nformula'), `"'\nformula"`);
  // bypass con espacios iniciales: varias planillas los descartan antes de evaluar la fórmula
  assert.equal(seg.celdaCsv(' =1+1'), `"' =1+1"`);
  assert.equal(seg.celdaCsv('   @SUM(A1)'), `"'   @SUM(A1)"`);
  assert.equal(seg.celdaCsv('\u00a0-2+3'), `"'\u00a0-2+3"`); // espacio no separable (NBSP)
  // un espacio inicial SIN disparador sigue siendo texto normal (no se le antepone comilla)
  assert.equal(seg.celdaCsv(' Pasaje Los Robles'), '" Pasaje Los Robles"');
  // las comillas internas se duplican (formato CSV estándar)
  assert.equal(seg.celdaCsv('cámara "norte"'), '"cámara ""norte"""');
  // comas y saltos de línea quedan dentro del campo entrecomillado, sin romper columnas
  assert.equal(seg.celdaCsv('rojo, muy visible'), '"rojo, muy visible"');
  // nulos / indefinidos / números → celda vacía o su texto
  assert.equal(seg.celdaCsv(null), '""');
  assert.equal(seg.celdaCsv(undefined), '""');
  assert.equal(seg.celdaCsv(0), '"0"');
  assert.equal(seg.celdaCsv(87), '"87"');
});

test('administrador sin 2FA solo puede configurarlo; luego el ingreso exige el código', async () => {
  const s = await levantar();
  const l = await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } });
  assert.equal(l.json.configurar2fa, true);
  const ck = { Cookie: s.cookieDe(l) };
  const bloqueado = await s.req('GET', '/api/usuarios', { headers: ck });
  assert.equal(bloqueado.status, 403);
  assert.equal(bloqueado.json.configurar2fa, true);
  assert.equal((await s.req('GET', '/api/yo/seguridad', { headers: ck })).status, 200);

  const { secreto, codigos } = await inscribir2fa(s);
  assert.equal(codigos.length, 10);

  const sinCodigo = await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } });
  assert.equal(sinCodigo.status, 401);
  assert.equal(sinCodigo.json.requiere2fa, true);
  assert.equal(sinCodigo.headers.get('set-cookie'), null);
  assert.equal((await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN, codigo: '000000' } })).status, 401);

  // Código de recuperación: sirve una sola vez
  const rec = await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN, codigo: codigos[0].toLowerCase() } });
  assert.equal(rec.status, 200);
  assert.equal((await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN, codigo: codigos[0] } })).status, 401);

  // El paso TOTP usado al activar no se puede reutilizar; el siguiente sí sirve
  const ok = await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN, codigo: seg.totp(secreto, Date.now() + 30e3) } });
  assert.equal(ok.status, 200);
  assert.equal((await s.req('GET', '/api/usuarios', { headers: { Cookie: s.cookieDe(ok) } })).status, 200);

  // El secreto se guarda cifrado en la base de datos
  const fila = s.db.prepare("SELECT totp_secreto FROM usuarios WHERE usuario = 'admin'").get();
  assert.ok(!fila.totp_secreto.includes(secreto));
});

test('bloqueo de cuenta tras 5 intentos fallidos aunque vengan de IPs distintas, sin revelarlo', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  const desde = (n) => ({ 'X-Forwarded-For': `203.0.113.${n}` });
  const malos = [];
  for (let i = 0; i < 5; i++) malos.push(await s.req('POST', '/api/login', { headers: desde(i), body: { usuario: 'admin', password: 'incorrecta-' + i } }));
  assert.ok(malos.every((r) => r.status === 401));
  const conClave = await s.req('POST', '/api/login', { headers: desde(99), body: { usuario: 'admin', password: ADMIN } });
  assert.equal(conClave.status, 401, 'bloqueada aunque la contraseña sea correcta');
  assert.equal(conClave.json.error, malos[0].json.error, 'no revela que está bloqueada');
  const aud = s.db.prepare("SELECT COUNT(*) n FROM auditoria WHERE accion = 'CUENTA_BLOQUEADA'").get().n;
  assert.equal(aud, 1);
  // Un administrador (o la consola) la desbloquea
  s.auth.desbloquear(1);
  assert.equal((await s.req('POST', '/api/login', { headers: desde(100), body: { usuario: 'admin', password: ADMIN } })).status, 200);
});

test('límite por IP: 5 intentos fallidos desde la misma IP → espera de 15 minutos', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  for (let i = 0; i < 5; i++) await s.req('POST', '/api/login', { body: { usuario: `nadie${i}`, password: 'x' } });
  assert.equal((await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } })).status, 429);
});

test('CSRF: se rechaza una acción enviada desde otro sitio', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  const ck = s.cookieDe(await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } }));
  const ajeno = await s.req('POST', '/api/hotlist', { headers: { Cookie: ck, Origin: 'https://sitio-malicioso.example' }, body: { patente: 'BBCC12', motivo: 'x', nivel: 'CRITICA' } });
  assert.equal(ajeno.status, 403);
  const sitio = await s.req('POST', '/api/hotlist', { headers: { Cookie: ck, 'Sec-Fetch-Site': 'cross-site' }, body: { patente: 'BBCC12', motivo: 'x', nivel: 'CRITICA' } });
  assert.equal(sitio.status, 403);
  const propio = await s.req('POST', '/api/hotlist', { headers: { Cookie: ck, Origin: s.base, 'Sec-Fetch-Site': 'same-origin' }, body: { patente: 'BBCC12', motivo: 'Encargo', nivel: 'CRITICA' } });
  assert.equal(propio.status, 201);
});

test('cabeceras de seguridad y sin caché en la API', async () => {
  const s = await levantar();
  const r = await s.req('GET', '/api/salud');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'.*object-src 'none'/);
  assert.match(r.headers.get('permissions-policy'), /camera=\(\)/);
  assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(r.headers.get('x-powered-by'), null);
  const https = await s.req('GET', '/api/salud', { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.match(https.headers.get('strict-transport-security'), /max-age=31536000/);
});

test('fotos cifradas en disco y operador comunal no ve fotos de otra comuna', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  const ck = { Cookie: s.cookieDe(await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } })) };
  const cam = await s.req('POST', '/api/camaras', { headers: ck, body: { id: 'CAM-STGO-01', nombre: 'Centro', ubicacion: 'Santiago', region: 'Metropolitana', comuna: 'Santiago', lat: -33.44, lng: -70.65 } });
  await s.req('POST', '/api/hotlist', { headers: ck, body: { patente: 'RJKT83', motivo: 'Robo', nivel: 'CRITICA' } });
  const ev = await s.req('POST', '/api/alerta', { headers: { 'X-API-Key': cam.json.apiKey }, body: { patente: 'RJKT83', confianza: 0.95 } });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('EVIDENCIA-PRUEBA'.repeat(20))]);
  const up = await s.req('PUT', `/api/eventos/${ev.json.id}/foto`, { headers: { 'X-API-Key': cam.json.apiKey, 'Content-Type': 'image/jpeg' }, raw: jpeg });
  assert.equal(up.status, 201);
  const archivo = fs.readdirSync(s.cfg.fotosDir)[0];
  const enDisco = fs.readFileSync(path.join(s.cfg.fotosDir, archivo));
  assert.ok(seg.estaCifrado(enDisco));
  assert.ok(!enDisco.includes(Buffer.from('EVIDENCIA-PRUEBA')), 'la foto no se puede leer desde el disco');
  const ver = await fetch(`${s.base}/api/eventos/${ev.json.id}/foto`, { headers: ck });
  assert.equal(ver.status, 200);
  assert.ok(Buffer.from(await ver.arrayBuffer()).equals(jpeg), 'el panel la ve descifrada');

  await s.req('POST', '/api/usuarios', { headers: ck, body: { usuario: 'op-talca', password: 'Turno-noche-2026', rol: 'operador', comuna: 'Talca' } });
  const op = { Cookie: s.cookieDe(await s.req('POST', '/api/login', { body: { usuario: 'op-talca', password: 'Turno-noche-2026' } })) };
  assert.equal((await s.req('GET', `/api/eventos/${ev.json.id}/foto`, { headers: op })).status, 404);
});

test('la bitácora detecta registros alterados o borrados', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  const ck = { Cookie: s.cookieDe(await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } })) };
  await s.req('GET', '/api/historial?motivo=Causa%20123', { headers: ck });
  assert.equal((await s.req('GET', '/api/auditoria/verificar', { headers: ck })).json.ok, true);

  s.db.prepare("UPDATE auditoria SET usuario = 'otro' WHERE accion = 'LOGIN'").run();
  const alterada = (await s.req('GET', '/api/auditoria/verificar', { headers: ck })).json;
  assert.equal(alterada.ok, false);
  assert.match(alterada.razon, /modificado/);

  s.db.prepare("UPDATE auditoria SET usuario = 'admin' WHERE accion = 'LOGIN'").run();
  s.db.prepare("DELETE FROM auditoria WHERE accion = 'HISTORIAL_CONSULTA'").run();
  const borrada = (await s.req('GET', '/api/auditoria/verificar', { headers: ck })).json;
  assert.equal(borrada.ok, false);
  assert.match(borrada.razon, /Falta/);
});

test('sesiones: inactividad, listado, revocación y cierre tras cambio de contraseña', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  const a = { Cookie: s.cookieDe(await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } })) };
  const b = { Cookie: s.cookieDe(await s.req('POST', '/api/login', { body: { usuario: 'admin', password: ADMIN } })) };
  const lista = (await s.req('GET', '/api/yo/seguridad', { headers: a })).json.sesiones;
  assert.equal(lista.length, 2);
  assert.equal(lista.filter((x) => x.actual).length, 1);

  const debil = await s.req('POST', '/api/yo/password', { headers: a, body: { actual: ADMIN, nueva: 'password1234' } });
  assert.equal(debil.status, 400);
  assert.equal((await s.req('POST', '/api/yo/password', { headers: a, body: { actual: ADMIN, nueva: 'Nueva-Clave-Fuerte-77' } })).status, 200);
  assert.equal((await s.req('GET', '/api/yo', { headers: b })).status, 401, 'la otra sesión se cerró');

  s.db.prepare('UPDATE sesiones SET ultimo_uso = ?').run(new Date(Date.now() - 31 * 60e3).toISOString());
  const r = await s.req('GET', '/api/yo', { headers: a });
  assert.equal(r.status, 401);
  assert.match(r.json.error, /inactividad/);
});

test('respaldo cifrado y restaurable solo con la clave maestra', async () => {
  const s = await levantar({ exigir2faAdmin: false });
  const archivo = await respaldar(s.db, s.cfg, silencio, s.claves.respaldos);
  assert.match(archivo, /\.db\.enc$/);
  const cifrado = fs.readFileSync(archivo);
  assert.ok(!cifrado.subarray(0, 64).includes(Buffer.from('SQLite format')));
  assert.ok(seg.descifrar(s.claves.respaldos, cifrado).subarray(0, 15).equals(Buffer.from('SQLite format 3')));
  assert.throws(() => seg.descifrar(seg.derivar(Buffer.alloc(32), 'respaldos'), cifrado));
});
