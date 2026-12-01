#!/usr/bin/env node
/**
 * Descifra un respaldo nexus-AAAA-MM-DD.db.enc para restaurarlo.
 * Requiere la MISMA clave maestra (NEXUS_MASTER_KEY o DATA_DIR/clave-maestra).
 *
 * Uso: node scripts/restaurar-respaldo.js <respaldo.db.enc> <destino.db>
 * Luego: detenga el servidor, reemplace data/nexus.db por el destino y vuelva a iniciarlo.
 */
const fs = require('fs');
const { leerConfig } = require('../lib/config');
const seg = require('../lib/seguridad');

const [origen, destino] = process.argv.slice(2);
if (!origen || !destino) { console.error('Uso: node scripts/restaurar-respaldo.js <respaldo.db.enc> <destino.db>'); process.exit(1); }
if (fs.existsSync(destino)) { console.error(`${destino} ya existe; elija otro destino.`); process.exit(1); }
try {
  const clave = seg.derivar(seg.claveMaestra(leerConfig()), 'respaldos');
  fs.writeFileSync(destino, seg.descifrar(clave, fs.readFileSync(origen)), { mode: 0o600 });
  console.log(`Respaldo descifrado en ${destino}`);
} catch (e) {
  console.error('No se pudo descifrar: la clave maestra no corresponde o el archivo está dañado.');
  process.exit(1);
}
