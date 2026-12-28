/** NEXUS-LPR — Configuración desde variables de entorno (o archivo .env) */
const fs = require('fs');
const path = require('path');

function cargarDotenv(archivo) {
  if (!fs.existsSync(archivo)) return;
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    // `.*?` + `\s*$` recorta el espacio final del valor (con `.*` era goloso y
    // no lo quitaba: un token o clave con espacios sobrantes se guardaba roto).
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    const valor = m[2];
    // Solo se quitan las comillas cuando envuelven TODO el valor (así se preserva
    // cualquier espacio interno intencional, p. ej. una contraseña entre comillas).
    const entreComillas = valor.match(/^(["'])([\s\S]*)\1$/);
    process.env[m[1]] = entreComillas ? entreComillas[2] : valor;
  }
}

function leerConfig(overrides = {}) {
  cargarDotenv(path.join(__dirname, '..', '.env'));
  const e = process.env;
  const num = (v, d) => (v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : d);
  const dataDir = path.resolve(e.DATA_DIR || path.join(__dirname, '..', 'data'));
  const cfg = {
    port: num(e.PORT, 3000),
    host: e.HOST || '0.0.0.0',
    dataDir,
    dbPath: path.join(dataDir, 'nexus.db'),
    fotosDir: path.join(dataDir, 'fotos'),
    timezone: e.TZ_DISPLAY || 'America/Santiago',
    sessionHours: num(e.SESSION_HOURS, 12),
    cookieSecure: e.COOKIE_SECURE === 'true',
    retentionDays: num(e.RETENTION_DAYS, 30),
    alertRetentionDays: num(e.ALERT_RETENTION_DAYS, 365),
    auditRetentionDays: num(e.AUDIT_RETENTION_DAYS, 730),
    camaraOfflineMin: num(e.CAMERA_OFFLINE_MIN, 3),
    telegramToken: e.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: e.TELEGRAM_CHAT_ID || '',
    notifyCooldownMin: num(e.NOTIFY_COOLDOWN_MIN, 5),
    adminPasswordInicial: e.ADMIN_PASSWORD || '',
    // Proxies de confianza: local + redes privadas (Docker / LAN donde corre cloudflared)
    // En la nube (Render, Railway…) use TRUST_PROXY=1: confía en el proxy HTTPS de la plataforma
    trustProxy: e.TRUST_PROXY === 'true' ? true : /^\d+$/.test(e.TRUST_PROXY || '') ? Number(e.TRUST_PROXY)
      : (e.TRUST_PROXY || 'loopback, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16'),
    // Modo demostración: carga una red ficticia de Chile y genera tránsito en vivo
    demo: e.DEMO_MODE === 'true',
    demoPassword: e.DEMO_PASSWORD || 'demo-nexus-2026',
    backupDias: num(e.BACKUP_KEEP_DAYS, 14),
    // --- Seguridad ---
    // Clave maestra (cifrado de fotos, secretos 2FA, respaldos y firma de la bitácora).
    // Sin ella se genera DATA_DIR/clave-maestra. En la nube: póngala como variable secreta.
    claveMaestra: e.NEXUS_MASTER_KEY || '',
    // Verificación en dos pasos obligatoria para administradores
    exigir2faAdmin: e.REQUIRE_2FA_ADMIN !== 'false' && e.DEMO_MODE !== 'true',
    sesionInactividadMin: num(e.SESSION_IDLE_MIN, 30),
    limitePeticionesMin: num(e.RATE_LIMIT_PER_MIN, 600),
    // Identidad de este servidor (aparece en mapa y alertas federadas)
    nodoNombre: e.NODE_NAME || 'NEXUS Security',
    // Federación: este servidor como nodo comunal que reporta a un hub nacional
    hubUrl: e.HUB_URL || '',
    hubNodeKey: e.HUB_NODE_KEY || '',
    hubSyncSeg: num(e.HUB_SYNC_SECONDS, 120),
    // Batería bajo este % → cámara marcada en alerta de energía
    bateriaMinima: num(e.BATTERY_LOW_PCT, 25),
    // Foto de TODAS las lecturas (como Flock), para búsquedas por imagen. Apagado por defecto:
    // con false solo se guardan fotos de alertas (máxima minimización).
    fotosTodas: e.SAVE_ALL_PHOTOS === 'true',
    fotosDias: num(e.PHOTO_RETENTION_DAYS, 7),
    // Exigir motivo (N° de causa, parte o denuncia) en cada búsqueda de datos personales
    exigirMotivo: e.REQUIRE_SEARCH_REASON !== 'false',
    // Mapa realista (calles, satélite, edificios 3D). Sin internet se usa el contorno local.
    // MAP_ONLINE=false lo desactiva por completo (centros sin salida a internet).
    mapaEnLinea: e.MAP_ONLINE !== 'false',
    mapaEstilo: e.MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty',
    mapaSatelite: e.MAP_SATELLITE_URL || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    // NEXUS Hogar (cámaras para casas): WhatsApp de ventas/soporte y condiciones comerciales
    hogarWhatsapp: (e.HOGAR_WHATSAPP || '56922114815').replace(/\D/g, ''),
    hogarPrecio1: num(e.HOGAR_PRECIO_1, 99990),
    hogarPrecio2: num(e.HOGAR_PRECIO_2, 179990),
    hogarGarantiaMeses: num(e.HOGAR_GARANTIA_MESES, 6),
    hogarModelo: e.HOGAR_MODELO || 'TP-Link Tapo C320WS',
    ...overrides,
  };
  return cfg;
}

module.exports = { leerConfig, cargarDotenv };
