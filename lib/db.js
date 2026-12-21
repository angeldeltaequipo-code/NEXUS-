/** NEXUS-LPR — Base de datos SQLite (esquema + migraciones simples) */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

function abrir(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');   // lecturas concurrentes, resistente a cortes de luz
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS camaras (
      id           TEXT PRIMARY KEY,            -- ej. CAM-EDGE-01
      nombre       TEXT NOT NULL,
      ubicacion    TEXT NOT NULL,               -- ej. Pasaje Piloto - Linares
      api_key_hash TEXT NOT NULL UNIQUE,
      activa       INTEGER NOT NULL DEFAULT 1,
      ultimo_contacto TEXT,
      creada       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS eventos (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      pasaje    TEXT,
      patente   TEXT NOT NULL,
      estado    TEXT NOT NULL,                  -- ACCESO AUTORIZADO | LISTA NEGRA: <motivo>
      nivel     TEXT,                           -- CRITICA | PRECAUCION | NULL
      confianza TEXT,
      camara    TEXT,
      timestamp TEXT NOT NULL,                  -- ISO 8601 UTC
      lectura_cruda TEXT,
      foto      TEXT                            -- archivo de evidencia (solo alertas)
    );
    CREATE INDEX IF NOT EXISTS idx_eventos_ts ON eventos(timestamp);
    CREATE INDEX IF NOT EXISTS idx_eventos_patente ON eventos(patente);

    CREATE TABLE IF NOT EXISTS hotlist (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      patente TEXT NOT NULL UNIQUE,
      motivo  TEXT NOT NULL,
      nivel   TEXT NOT NULL CHECK (nivel IN ('CRITICA','PRECAUCION')),
      vence   TEXT,                             -- fecha opcional de expiración (YYYY-MM-DD)
      creado_por TEXT,
      creado  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    -- Laboratorio de agentes: definiciones guardadas (compartidas) y su último caso cacheado
    CREATE TABLE IF NOT EXISTS agentes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre     TEXT NOT NULL,
      mision     TEXT NOT NULL,
      comuna     TEXT,
      horas      INTEGER NOT NULL DEFAULT 24,
      cadencia   TEXT NOT NULL DEFAULT 'manual',   -- manual | 6h | diario
      creado_por TEXT,
      creado     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      ultima_corrida   TEXT,
      ultimo_resultado TEXT                         -- JSON del último caso
    );

    CREATE TABLE IF NOT EXISTS usuarios (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario  TEXT NOT NULL UNIQUE,
      hash     TEXT NOT NULL,
      rol      TEXT NOT NULL CHECK (rol IN ('admin','operador')),
      activo   INTEGER NOT NULL DEFAULT 1,
      creado   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS sesiones (
      token_hash TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      expira     TEXT NOT NULL
    );

    -- Registro de accesos y cambios (exigible bajo Ley 21.719)
    CREATE TABLE IF NOT EXISTS auditoria (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      ts      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      usuario TEXT,
      accion  TEXT NOT NULL,
      detalle TEXT,
      ip      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_auditoria_ts ON auditoria(ts);

    -- v2: nodos comunales federados a este servidor (cuando actúa como hub nacional)
    CREATE TABLE IF NOT EXISTS nodos (
      id           TEXT PRIMARY KEY,             -- ej. MUNI-LINARES
      nombre       TEXT NOT NULL,
      region       TEXT,
      comuna       TEXT,
      api_key_hash TEXT NOT NULL UNIQUE,
      activo       INTEGER NOT NULL DEFAULT 1,
      ultimo_contacto TEXT,
      creado       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    -- v2: alertas pendientes de enviar al hub nacional (si no hay conexión)
    CREATE TABLE IF NOT EXISTS federacion_cola (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      payload   TEXT NOT NULL,
      intentos  INTEGER NOT NULL DEFAULT 0,
      creado    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);

  migrar(db);
  return db;
}

/** Agrega columnas nuevas a bases de datos de versiones anteriores (sin perder datos). */
function migrar(db) {
  const columnas = (tabla) => new Set(db.prepare(`PRAGMA table_info(${tabla})`).all().map((c) => c.name));
  const agregar = (tabla, defs) => {
    const existentes = columnas(tabla);
    for (const [col, tipo] of Object.entries(defs)) {
      if (!existentes.has(col)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${col} ${tipo}`);
    }
  };
  agregar('camaras', {
    region: 'TEXT', comuna: 'TEXT', lat: 'REAL', lng: 'REAL',
    conectividad: "TEXT NOT NULL DEFAULT 'fibra'",   // fibra | 4g | starlink | radio
    energia: "TEXT NOT NULL DEFAULT 'red'",          // red | solar
    telemetria: 'TEXT', telemetria_ts: 'TEXT',
  });
  agregar('eventos', {
    region: 'TEXT', comuna: 'TEXT', lat: 'REAL', lng: 'REAL',
    tipo_alerta: 'TEXT',                             // HOTLIST | CLONACION | NULL
    color: 'TEXT',                                   // color aproximado de la carrocería
    nodo: 'TEXT',                                    // nodo de origen (eventos federados)
  });
  agregar('usuarios', { comuna: 'TEXT' });           // NULL = alcance nacional
  agregar('hotlist', { origen: "TEXT NOT NULL DEFAULT 'local'" }); // local | nacional
  // v2.3 seguridad: bloqueo por cuenta, segundo factor, sesiones trazables, bitácora encadenada
  agregar('usuarios', {
    fallos: 'INTEGER NOT NULL DEFAULT 0', bloqueado_hasta: 'TEXT',
    totp_secreto: 'TEXT', totp_pendiente: 'TEXT', totp_activo: 'INTEGER NOT NULL DEFAULT 0', totp_paso: 'INTEGER NOT NULL DEFAULT -1',
    recuperacion: 'TEXT', ultimo_login: 'TEXT', ultimo_ip: 'TEXT', password_cambiada: 'TEXT',
  });
  agregar('sesiones', { creada: 'TEXT', ultimo_uso: 'TEXT', ip: 'TEXT', agente: 'TEXT' });
  agregar('auditoria', { hash_prev: 'TEXT', hash: 'TEXT' });
  // v2.5 módulo aéreo: drones con cámara térmica y sus detecciones
  db.exec(`
    CREATE TABLE IF NOT EXISTS drones (
      id TEXT PRIMARY KEY, nombre TEXT NOT NULL, comuna TEXT, region TEXT, operador TEXT,
      api_key_hash TEXT NOT NULL UNIQUE, activo INTEGER NOT NULL DEFAULT 1,
      lat REAL, lng REAL, altitud REAL, rumbo REAL, bateria INTEGER, en_vuelo INTEGER NOT NULL DEFAULT 0,
      ultimo_contacto TEXT, creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS detecciones_aereas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dron TEXT NOT NULL, timestamp TEXT NOT NULL,
      tipo TEXT NOT NULL,                       -- persona | vehiculo | calor | fuego
      lat REAL NOT NULL, lng REAL NOT NULL, confianza REAL, temp_c REAL,
      comuna TEXT, region TEXT, foto TEXT,
      estado TEXT NOT NULL DEFAULT 'nueva',     -- nueva | revisada | rescate | rescatada | descartada
      nota TEXT, atendida_por TEXT, atendida_ts TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_det_aereas_ts ON detecciones_aereas(timestamp);
  `);
  // v2.6 mando: incidentes (de cualquier sensor) y unidades en terreno que los atienden
  db.exec(`
    CREATE TABLE IF NOT EXISTS unidades (
      id TEXT PRIMARY KEY, nombre TEXT NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'guardia',     -- guardia | patrulla | brigada | bomberos | rescate
      comuna TEXT, region TEXT, api_key_hash TEXT NOT NULL UNIQUE, activo INTEGER NOT NULL DEFAULT 1,
      lat REAL, lng REAL, precision_m REAL,
      estado TEXT NOT NULL DEFAULT 'disponible', -- disponible | ocupada | fuera
      ultimo_contacto TEXT, creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS incidentes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creado TEXT NOT NULL, actualizado TEXT NOT NULL,
      origen TEXT NOT NULL,                     -- patente | dron | sensor | manual
      ref TEXT,                                 -- patente, id de detección o de sensor
      tipo TEXT NOT NULL, titulo TEXT NOT NULL, detalle TEXT,
      prioridad TEXT NOT NULL DEFAULT 'media',  -- alta | media | baja
      lat REAL, lng REAL, comuna TEXT, region TEXT,
      estado TEXT NOT NULL DEFAULT 'abierto',   -- abierto | asignado | en_camino | en_lugar | resuelto | descartado
      unidad TEXT, creado_por TEXT, cierre TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_incidentes_estado ON incidentes(estado, actualizado);
    CREATE TABLE IF NOT EXISTS incidentes_bitacora (
      id INTEGER PRIMARY KEY AUTOINCREMENT, incidente INTEGER NOT NULL,
      ts TEXT NOT NULL, quien TEXT, accion TEXT NOT NULL, nota TEXT, lat REAL, lng REAL
    );
    CREATE INDEX IF NOT EXISTS idx_inc_bitacora ON incidentes_bitacora(incidente);
  `);
  // v2.8 comando de voz: el centro de mando transmite órdenes habladas a terreno
  db.exec(`
    CREATE TABLE IF NOT EXISTS ordenes_voz (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL, emisor TEXT NOT NULL,
      texto TEXT NOT NULL,
      destino TEXT NOT NULL DEFAULT 'todos',    -- todos | <id de unidad> | tipo:<tipo>
      prioridad TEXT NOT NULL DEFAULT 'normal',  -- normal | urgente
      comuna TEXT, region TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ordenes_voz_ts ON ordenes_voz(ts);
    CREATE TABLE IF NOT EXISTS ordenes_ack (
      orden INTEGER NOT NULL, unidad TEXT NOT NULL, ts TEXT NOT NULL,
      PRIMARY KEY (orden, unidad)
    );
  `);
  // v2.9 chat de equipos: mensajería bidireccional mando <-> unidades, por canal
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_mensajes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      canal TEXT NOT NULL DEFAULT 'general',
      autor_tipo TEXT NOT NULL,          -- operador | unidad
      autor_id TEXT NOT NULL,
      autor_nombre TEXT NOT NULL,
      texto TEXT NOT NULL,
      lat REAL, lng REAL,                -- ubicación táctica compartida (opcional)
      comuna TEXT, region TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_chat_canal ON chat_mensajes(canal, id);
  `);
  // Para bases ya creadas sin las columnas de ubicación
  for (const col of ['lat REAL', 'lng REAL']) {
    try { db.exec(`ALTER TABLE chat_mensajes ADD COLUMN ${col}`); } catch (e) { /* ya existe */ }
  }
  // v2.7 expedientes de evidencia: contenido congelado y sellado (hash + HMAC) para Fiscalía
  db.exec(`
    CREATE TABLE IF NOT EXISTS expedientes (
      folio TEXT PRIMARY KEY, creado TEXT NOT NULL, usuario TEXT NOT NULL, comuna TEXT,
      motivo TEXT NOT NULL, patente TEXT NOT NULL, lecturas INTEGER NOT NULL,
      hash TEXT NOT NULL, firma TEXT NOT NULL, contenido TEXT NOT NULL
    );
  `);
  // v3.0 NEXUS Hogar: clientes residenciales (venta e instalación de cámaras) y su panel
  db.exec(`
    CREATE TABLE IF NOT EXISTS hogar_clientes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL,
      telefono TEXT NOT NULL,              -- WhatsApp, formato 569XXXXXXXX
      direccion TEXT,
      comuna TEXT NOT NULL DEFAULT 'Linares',
      camaras_n INTEGER NOT NULL DEFAULT 1,
      precio INTEGER NOT NULL,             -- CLP, pago único
      estado TEXT NOT NULL DEFAULT 'interesado',  -- interesado | agendado | instalado | descartado
      agendado_para TEXT,                  -- YYYY-MM-DD
      instalado_el TEXT,                   -- YYYY-MM-DD
      garantia_hasta TEXT,                 -- YYYY-MM-DD
      notas TEXT,
      token_hash TEXT UNIQUE,              -- link privado del panel del cliente
      creado TEXT NOT NULL,
      creado_por TEXT
    );
    CREATE TABLE IF NOT EXISTS hogar_camaras (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES hogar_clientes(id) ON DELETE CASCADE,
      nombre TEXT NOT NULL,                -- ej. Entrada, Patio
      modelo TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hogar_cam_cliente ON hogar_camaras(cliente_id);
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_eventos_comuna ON eventos(comuna)');
}

module.exports = { abrir };
