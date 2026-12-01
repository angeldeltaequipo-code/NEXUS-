#!/usr/bin/env node
/**
 * Crea un usuario del panel, o restablece su contraseña si ya existe (recuperación de acceso
 * desde la consola del servidor). Desbloquea la cuenta y cierra todas sus sesiones.
 *
 * Uso: node scripts/crear-usuario.js <usuario> <contraseña> [admin|operador] [--reiniciar-2fa]
 */
const { leerConfig } = require('../lib/config');
const { abrir } = require('../lib/db');
const { crearAuth } = require('../lib/auth');
const seg = require('../lib/seguridad');

const args = process.argv.slice(2);
const reiniciar2fa = args.includes('--reiniciar-2fa');
const [usuario, password, rol = 'operador'] = args.filter((a) => !a.startsWith('--'));
if (!usuario || !password) {
  console.error('Uso: node scripts/crear-usuario.js <usuario> <contraseña> [admin|operador] [--reiniciar-2fa]');
  process.exit(1);
}
const cfg = leerConfig();
const db = abrir(cfg.dbPath);
const maestra = seg.claveMaestra(cfg);
const auth = crearAuth(db, cfg, seg.derivar(maestra, 'secretos-2fa'));
const bitacora = seg.crearBitacora(db, seg.derivar(maestra, 'auditoria'));
const existe = db.prepare('SELECT id FROM usuarios WHERE usuario = ?').get(usuario);
try {
  if (existe) {
    auth.cambiarPassword(existe.id, password, usuario);
    db.prepare('UPDATE usuarios SET rol = ?, activo = 1 WHERE id = ?').run(rol, existe.id);
    auth.desbloquear(existe.id);
    if (reiniciar2fa) auth.desactivar2fa(existe.id);
    auth.revocarTodas(existe.id);
    console.log(`Contraseña de "${usuario}" restablecida (rol: ${rol})${reiniciar2fa ? '; verificación en dos pasos reiniciada' : ''}.`);
  } else {
    auth.crearUsuario(usuario, password, rol);
    console.log(`Usuario "${usuario}" creado (rol: ${rol}).`);
  }
  bitacora.registrar({ usuario: 'consola', accion: existe ? 'USUARIO_RESET' : 'USUARIO_CREAR', detalle: { usuario, rol, reiniciar2fa } });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
