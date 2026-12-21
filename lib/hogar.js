/**
 * NEXUS Hogar — venta e instalación de cámaras para casas.
 *
 * Flujo: interesado → agendado → instalado. Al instalar se registran las cámaras, corre la garantía
 * y se genera el link privado del PANEL DEL CLIENTE (/cliente.html), donde ve sus cámaras, su garantía
 * y pide soporte por WhatsApp.
 *
 * Privacidad por diseño:
 *  - El video NO pasa por NEXUS: el cliente lo ve en la app del fabricante y graba en la tarjeta de su cámara.
 *  - El panel del cliente solo muestra su primer nombre, comuna, cámaras y garantía (nunca dirección ni teléfono).
 *  - El link lleva una clave larga al azar en el fragmento (#k=…), que no viaja en la URL al servidor;
 *    aquí solo se guarda su hash. Se puede regenerar (el link anterior deja de servir).
 *  - La auditoría registra la acción y el id, no los datos personales.
 */
const crypto = require('crypto');

const ESTADOS = ['interesado', 'agendado', 'instalado', 'descartado'];
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v));

/** WhatsApp chileno → 569XXXXXXXX. Acepta "9 2211 4815", "+56 9 2211 4815", "56922114815". */
function normalizarTelefono(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('569')) return d;
  if (d.length === 9 && d.startsWith('9')) return `56${d}`;
  if (d.length === 8) return `569${d}`;
  return null;
}

function sumarMeses(fecha, meses) {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1 + meses, d));
  if (f.getUTCDate() !== d) f.setUTCDate(0); // 31 de un mes corto → último día del mes
  return f.toISOString().slice(0, 10);
}

function registrarHogar(app, { db, cfg, sesion, auditar }) {
  const whatsapp = cfg.hogarWhatsapp || '56922114815';
  const precios = { 1: cfg.hogarPrecio1 ?? 99990, 2: cfg.hogarPrecio2 ?? 179990 };
  const garantiaMeses = cfg.hogarGarantiaMeses ?? 6;
  const modeloBase = cfg.hogarModelo || 'TP-Link Tapo C320WS';
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.timezone || 'America/Santiago' }).format(new Date());

  const camarasDe = (id) => db.prepare('SELECT id, nombre, modelo FROM hogar_camaras WHERE cliente_id = ? ORDER BY id').all(id);
  const vista = (c) => ({
    id: c.id, nombre: c.nombre, telefono: c.telefono, direccion: c.direccion, comuna: c.comuna,
    camarasN: c.camaras_n, precio: c.precio, estado: c.estado, agendadoPara: c.agendado_para,
    instaladoEl: c.instalado_el, garantiaHasta: c.garantia_hasta, notas: c.notas, creado: c.creado,
    tienePanel: Boolean(c.token_hash), camaras: camarasDe(c.id),
  });
  const buscar = (req, res) => {
    const c = db.prepare('SELECT * FROM hogar_clientes WHERE id = ?').get(Number(req.params.id));
    if (!c) { res.status(404).json({ error: 'Cliente no encontrado' }); return null; }
    return c;
  };
  const nuevoLink = (id) => {
    const clave = `nxh_${crypto.randomBytes(24).toString('base64url')}`;
    db.prepare('UPDATE hogar_clientes SET token_hash = ? WHERE id = ?').run(sha256(clave), id);
    return clave;
  };

  // ---- administración (requiere sesión)
  app.get('/api/hogar/clientes', sesion, (req, res) => {
    const filas = db.prepare('SELECT * FROM hogar_clientes ORDER BY id DESC LIMIT 500').all();
    const resumen = { interesado: 0, agendado: 0, instalado: 0, descartado: 0, vendido: 0, camarasInstaladas: 0 };
    for (const c of filas) {
      resumen[c.estado] += 1;
      if (c.estado === 'instalado') { resumen.vendido += c.precio; resumen.camarasInstaladas += c.camaras_n; }
    }
    res.json({ clientes: filas.map(vista), resumen, config: { whatsapp, precios, garantiaMeses, modelo: modeloBase, demo: Boolean(cfg.demo) } });
  });

  app.post('/api/hogar/clientes', sesion, (req, res) => {
    const b = req.body || {};
    const nombre = txt(b.nombre, 80);
    const telefono = normalizarTelefono(b.telefono);
    const n = Number(b.camaras);
    if (nombre.length < 2) return res.status(400).json({ error: 'Indique el nombre del cliente' });
    if (!telefono) return res.status(400).json({ error: 'WhatsApp no válido. Ejemplo: 9 2211 4815' });
    if (![1, 2].includes(n)) return res.status(400).json({ error: 'Indique 1 o 2 cámaras' });
    const precio = b.precio === undefined || b.precio === '' ? precios[n] : Math.round(Number(b.precio));
    if (!Number.isFinite(precio) || precio < 0 || precio > 5e6) return res.status(400).json({ error: 'Precio no válido' });
    const r = db.prepare(`INSERT INTO hogar_clientes (nombre, telefono, direccion, comuna, camaras_n, precio, notas, creado, creado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(nombre, telefono, txt(b.direccion, 160) || null, txt(b.comuna, 60) || 'Linares',
      n, precio, txt(b.notas, 400) || null, new Date().toISOString(), req.usuario.usuario);
    auditar(req, 'HOGAR_CLIENTE_CREAR', { id: r.lastInsertRowid, camaras: n });
    res.status(201).json(vista(db.prepare('SELECT * FROM hogar_clientes WHERE id = ?').get(r.lastInsertRowid)));
  });

  /** Avanza el flujo. Al marcar "instalado": registra las cámaras, inicia la garantía y crea el link del panel. */
  app.post('/api/hogar/clientes/:id/estado', sesion, (req, res) => {
    const c = buscar(req, res); if (!c) return;
    const b = req.body || {};
    if (!ESTADOS.includes(b.estado)) return res.status(400).json({ error: 'Estado no válido' });
    let clave = null;
    if (b.estado === 'agendado') {
      if (!esFecha(b.fecha)) return res.status(400).json({ error: 'Indique la fecha de instalación' });
      db.prepare("UPDATE hogar_clientes SET estado = 'agendado', agendado_para = ? WHERE id = ?").run(b.fecha, c.id);
    } else if (b.estado === 'instalado') {
      const fecha = esFecha(b.fecha) ? b.fecha : hoy();
      const nombres = Array.isArray(b.camaras) ? b.camaras.map((x) => txt(x, 40)).filter(Boolean).slice(0, c.camaras_n) : [];
      db.transaction(() => {
        db.prepare("UPDATE hogar_clientes SET estado = 'instalado', instalado_el = ?, garantia_hasta = ? WHERE id = ?")
          .run(fecha, sumarMeses(fecha, garantiaMeses), c.id);
        if (!camarasDe(c.id).length) {
          const ins = db.prepare('INSERT INTO hogar_camaras (cliente_id, nombre, modelo) VALUES (?, ?, ?)');
          for (let i = 0; i < c.camaras_n; i += 1) ins.run(c.id, nombres[i] || `Cámara ${i + 1}`, modeloBase);
        }
      })();
      if (!c.token_hash) clave = nuevoLink(c.id);
    } else {
      db.prepare('UPDATE hogar_clientes SET estado = ? WHERE id = ?').run(b.estado, c.id);
    }
    auditar(req, 'HOGAR_CLIENTE_ESTADO', { id: c.id, estado: b.estado });
    res.json({ ...vista(db.prepare('SELECT * FROM hogar_clientes WHERE id = ?').get(c.id)), ...(clave ? { clave } : {}) });
  });

  /** Genera (o regenera) el link del panel. La clave se muestra una sola vez; el link anterior deja de servir. */
  app.post('/api/hogar/clientes/:id/link', sesion, (req, res) => {
    const c = buscar(req, res); if (!c) return;
    const clave = nuevoLink(c.id);
    auditar(req, 'HOGAR_PANEL_LINK', { id: c.id, regenerado: Boolean(c.token_hash) });
    res.json({ clave });
  });

  app.put('/api/hogar/clientes/:id/camaras/:cam', sesion, (req, res) => {
    const c = buscar(req, res); if (!c) return;
    const nombre = txt((req.body || {}).nombre, 40);
    if (!nombre) return res.status(400).json({ error: 'Indique el nombre de la cámara (ej. Entrada)' });
    const r = db.prepare('UPDATE hogar_camaras SET nombre = ? WHERE id = ? AND cliente_id = ?').run(nombre, Number(req.params.cam), c.id);
    if (!r.changes) return res.status(404).json({ error: 'Cámara no encontrada' });
    res.json(vista(c));
  });

  /** Derecho de supresión: borra al cliente, sus cámaras y su link. */
  app.delete('/api/hogar/clientes/:id', sesion, (req, res) => {
    const c = buscar(req, res); if (!c) return;
    db.prepare('DELETE FROM hogar_clientes WHERE id = ?').run(c.id);
    auditar(req, 'HOGAR_CLIENTE_ELIMINAR', { id: c.id });
    res.json({ ok: true });
  });

  // ---- público: datos de contacto (los mismos del flyer)
  app.get('/api/hogar/contacto', (req, res) => res.json({ whatsapp }));

  // ---- panel del cliente: se identifica con la clave de su link
  app.get('/api/hogar/panel', (req, res) => {
    const clave = String(req.get('X-Hogar-Key') || '');
    const c = /^nxh_[A-Za-z0-9_-]{32}$/.test(clave)
      ? db.prepare('SELECT * FROM hogar_clientes WHERE token_hash = ?').get(sha256(clave)) : null;
    if (!c) return res.status(401).json({ error: 'Este enlace no es válido o fue reemplazado', whatsapp });
    res.json({
      nombre: c.nombre.split(' ')[0], comuna: c.comuna, estado: c.estado,
      agendadoPara: c.agendado_para, instaladoEl: c.instalado_el, garantiaHasta: c.garantia_hasta,
      garantiaVigente: Boolean(c.garantia_hasta && c.garantia_hasta >= hoy()),
      camaras: camarasDe(c.id).map((k) => ({ nombre: k.nombre, modelo: k.modelo })),
      whatsapp,
    });
  });
}

module.exports = { registrarHogar, normalizarTelefono, sumarMeses };
