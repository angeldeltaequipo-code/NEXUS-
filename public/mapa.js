/* NEXUS-LPR — Mapa nacional y rastreo de patentes (SVG, sin servicios externos) */
'use strict';

(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const TZ = 'America/Santiago';
  const C = { ok: '#16a34a', off: '#dc2626', gris: '#94a3b8', alerta: '#dc2626', prec: '#d97706', ruta: '#0284c7', tierra: '#ffffff', vecino: '#f1f5f9', mar: '#e0f2fe' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = (iso) => new Date(iso).toLocaleString('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const hace = (iso) => {
    if (!iso) return 'nunca';
    const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : fecha(iso);
  };

  let base = null;          // datos del contorno
  let datos = { camaras: [], alertas: [], porRegion: [] };
  let ruta = null;          // resultado de /api/ruta
  let seleccion = null;     // id de cámara seleccionada
  let vista = null;         // viewBox actual {x,y,w,h}
  let svg, capa;

  const proy = (lat, lng) => {
    const p = base.proyeccion;
    return [(lng - p.lng0) * Math.cos((p.latRef * Math.PI) / 180) * p.k, (p.lat0 - lat) * p.k];
  };
  const el = (tag, attrs = {}, padre) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (padre) padre.appendChild(n);
    return n;
  };
  const escalaPx = () => vista.w / svg.clientWidth; // unidades de mapa por píxel de pantalla

  function setVista(v) {
    const L = base.limites;
    const w = Math.min(Math.max(v.w, 30), L.yMax);           // zoom entre ~3 km y Chile completo
    const h = w * (svg.clientHeight / svg.clientWidth);
    vista = { x: Math.min(Math.max(v.x, -h), L.xMax + h - w), y: Math.min(Math.max(v.y, -h * 0.5), L.yMax + h * 0.5 - h), w, h };
    svg.setAttribute('viewBox', `${vista.x} ${vista.y} ${vista.w} ${vista.h}`);
    dibujar();
  }

  /** Ajusta la vista a un conjunto de puntos [x,y] */
  function encuadrar(puntos, margen = 60) {
    if (!puntos.length) return chileCompleto();
    const xs = puntos.map((p) => p[0]), ys = puntos.map((p) => p[1]);
    let x0 = Math.min(...xs) - margen, x1 = Math.max(...xs) + margen, y0 = Math.min(...ys) - margen, y1 = Math.max(...ys) + margen;
    const ratio = svg.clientHeight / svg.clientWidth;
    let w = x1 - x0, h = y1 - y0;
    if (h / w > ratio) { const nw = h / ratio; x0 -= (nw - w) / 2; w = nw; } else { const nh = w * ratio; y0 -= (nh - h) / 2; h = nh; }
    setVista({ x: x0, y: y0, w });
  }
  function chileCompleto() {
    const L = base.limites;
    const ratio = svg.clientHeight / svg.clientWidth;
    const w = Math.max(L.xMax + 200, L.yMax / ratio);
    setVista({ x: L.xMax / 2 - w / 2, y: 0, w });
  }

  function dibujar() {
    if (!capa) return;
    capa.replaceChildren();
    const px = escalaPx();
    const r = 6 * px;

    // Cámaras
    for (const c of datos.camaras) {
      const [x, y] = proy(c.lat, c.lng);
      const color = !c.activa ? C.gris : c.online ? C.ok : C.off;
      const g = el('g', { 'data-camara': c.id, class: 'cursor-pointer' }, capa);
      if (c.id === seleccion) el('circle', { cx: x, cy: y, r: r * 2.2, fill: 'none', stroke: C.ruta, 'stroke-width': 2.5 * px }, g);
      if (c.bateria_baja) el('circle', { cx: x, cy: y, r: r * 1.6, fill: 'none', stroke: C.prec, 'stroke-width': 2 * px }, g);
      if (c.conectividad === 'starlink') {
        el('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r, fill: color, stroke: '#fff', 'stroke-width': 1.5 * px, transform: `rotate(45 ${x} ${y})` }, g);
      } else {
        el('circle', { cx: x, cy: y, r, fill: color, stroke: '#fff', 'stroke-width': 1.5 * px }, g);
      }
      el('title', {}, g).textContent = `${c.nombre} (${c.id}) · ${c.comuna || ''} · ${c.online ? 'en línea' : 'sin señal'}`;
    }

    // Rutas de rastreo
    if (ruta && ruta.puntos.length) {
      const pts = ruta.puntos.filter((p) => p.lat != null).map((p) => ({ ...p, xy: proy(p.lat, p.lng) }));
      const porId = Object.fromEntries(pts.map((p) => [p.id, p]));
      for (const s of ruta.segmentos) {
        const a = porId[s.desde], b = porId[s.hasta];
        if (!a || !b) continue;
        el('line', { x1: a.xy[0], y1: a.xy[1], x2: b.xy[0], y2: b.xy[1], stroke: s.imposible ? C.alerta : C.ruta,
          'stroke-width': 3 * px, 'stroke-dasharray': s.imposible ? `${8 * px} ${5 * px}` : 'none', 'stroke-linecap': 'round' }, capa);
      }
      pts.forEach((p, i) => {
        const g = el('g', {}, capa);
        el('circle', { cx: p.xy[0], cy: p.xy[1], r: 10 * px, fill: p.nivel ? C.alerta : C.ruta, stroke: '#fff', 'stroke-width': 2 * px }, g);
        const t = el('text', { x: p.xy[0], y: p.xy[1] + 4 * px, 'text-anchor': 'middle', 'font-size': 11 * px, 'font-weight': 700, fill: '#fff' }, g);
        t.textContent = i + 1;
        el('title', {}, g).textContent = `${i + 1}. ${fecha(p.timestamp)} · ${p.comuna || p.pasaje} · ${p.camara}`;
      });
    }

    // Alertas recientes: pulso animado
    const ahora = Date.now();
    for (const a of datos.alertas) {
      const edadMin = (ahora - Date.parse(a.timestamp)) / 60e3;
      if (edadMin > 30) continue;
      const [x, y] = proy(a.lat, a.lng);
      const col = a.nivel === 'CRITICA' ? C.alerta : C.prec;
      const pulso = el('circle', { cx: x, cy: y, r: r, fill: 'none', stroke: col, 'stroke-width': 3 * px }, capa);
      el('animate', { attributeName: 'r', from: r, to: r * 5, dur: '1.6s', repeatCount: 'indefinite' }, pulso);
      el('animate', { attributeName: 'opacity', from: 1, to: 0, dur: '1.6s', repeatCount: 'indefinite' }, pulso);
    }
  }

  // ------------------------------------------------------------ paneles
  function panelCamara() {
    const c = datos.camaras.find((x) => x.id === seleccion);
    const box = document.getElementById('mapa-detalle');
    if (!c) { box.innerHTML = '<p class="text-sm text-muted">Toque una cámara en el mapa para ver su estado.</p>'; return; }
    const t = c.telemetria || {};
    const fila = (k, v) => (v == null || v === '' ? '' : `<div class="flex justify-between gap-3 py-1"><span class="text-muted">${k}</span><span class="font-medium text-right">${v}</span></div>`);
    const etiquetaCon = { fibra: 'Fibra', '4g': '4G/LTE', starlink: 'Starlink (satelital)', radio: 'Radioenlace' }[c.conectividad] || c.conectividad;
    box.innerHTML = `
      <div class="flex items-start justify-between gap-3 mb-2">
        <div><p class="font-semibold">${esc(c.nombre)}</p><p class="text-xs text-muted">${esc(c.id)} · ${esc(c.ubicacion)}</p></div>
        ${!c.activa ? '<span class="badge-gris">DESACTIVADA</span>' : c.online ? '<span class="badge-ok">EN LÍNEA</span>' : '<span class="badge-alerta">SIN SEÑAL</span>'}
      </div>
      <div class="text-sm divide-y divide-slate-100">
        ${fila('Comuna', esc([c.comuna, c.region].filter(Boolean).join(', ')))}
        ${fila('Conectividad', esc(etiquetaCon))}
        ${fila('Energía', c.energia === 'solar' ? 'Solar + batería' : 'Red eléctrica')}
        ${fila('Último contacto', hace(c.ultimo_contacto))}
        ${fila('Batería', t.bateria_pct != null ? `<span class="${c.bateria_baja ? 'text-amber-600' : ''}">${t.bateria_pct}%${t.cargando ? ' · cargando' : ''}</span>` : null)}
        ${fila('Generación solar', t.solar_w != null ? `${t.solar_w} W` : null)}
        ${fila('Consumo', t.consumo_w != null ? `${t.consumo_w} W` : null)}
        ${fila('Latencia', t.latencia_ms != null ? `${t.latencia_ms} ms` : null)}
        ${fila('Enlace', t.bajada_mbps != null ? `${t.bajada_mbps} ↓ / ${t.subida_mbps ?? '—'} ↑ Mbps` : null)}
        ${fila('Temperatura equipo', t.temp_c != null ? `${t.temp_c} °C` : null)}
        ${fila('Telemetría', c.telemetria_ts ? hace(c.telemetria_ts) : null)}
      </div>`;
  }

  function panelRegiones() {
    document.getElementById('mapa-regiones').innerHTML = datos.porRegion.map((r) => `
      <div class="flex items-center justify-between py-1.5 text-sm">
        <span>${esc(r.region)}</span>
        <span class="font-mono text-xs"><span class="${r.online < r.camaras ? 'text-amber-600' : 'text-emerald-600'}">${r.online}</span>/${r.camaras}</span>
      </div>`).join('') || '<p class="text-sm text-muted">Sin cámaras georreferenciadas.</p>';
  }

  function panelAlertas() {
    document.getElementById('mapa-alertas').innerHTML = datos.alertas.slice(0, 12).map((a) => `
      <li class="py-2.5 cursor-pointer hover:bg-slate-50 -mx-2 px-2 rounded" data-rastrear="${esc(a.patente)}">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono font-bold text-sm">${esc(a.patente)}</span>
          <span class="${a.tipo_alerta === 'CLONACION' ? 'badge-alerta' : a.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion'}">${a.tipo_alerta === 'CLONACION' ? 'CLONACIÓN' : a.nivel === 'CRITICA' ? 'CRÍTICA' : 'PRECAUCIÓN'}</span>
        </div>
        <p class="text-xs text-muted mt-0.5">${esc(a.comuna || a.pasaje)} · ${hace(a.timestamp)}${a.nodo ? ` · red: ${esc(a.nodo)}` : ''}</p>
      </li>`).join('') || '<li class="py-4 text-sm text-muted text-center">Sin alertas en las últimas 2 horas</li>';
  }

  function panelRuta() {
    const box = document.getElementById('ruta-resultado');
    if (!ruta) { box.innerHTML = ''; return; }
    if (!ruta.puntos.length) { box.innerHTML = `<p class="text-sm text-muted py-2">Sin lecturas de ${esc(ruta.patente)} en los últimos días.</p>`; return; }
    const segPor = Object.fromEntries(ruta.segmentos.map((s) => [s.hasta, s]));
    box.innerHTML = `
      ${ruta.clonacionSospechada ? '<p class="text-sm font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">Tramo imposible detectado: probable patente clonada (dos vehículos con la misma patente).</p>' : ''}
      ${ruta.hotlist ? `<p class="text-xs mb-3"><span class="${ruta.hotlist.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion'}">EN HOTLIST${ruta.hotlist.origen === 'nacional' ? ' NACIONAL' : ''}</span> <span class="text-muted ml-1">${esc(ruta.hotlist.motivo)}</span></p>` : ''}
      <p class="text-xs text-muted mb-2">${ruta.puntos.length} lecturas · ${ruta.comunas.length} comuna(s) · ${ruta.kmTotal} km recorridos</p>
      <ol class="space-y-0">
        ${ruta.puntos.map((p, i) => {
          const s = segPor[p.id];
          return `${s ? `<li class="pl-8 text-xs ${s.imposible ? 'text-red-700 font-semibold' : 'text-muted'} py-1">↓ ${s.km} km en ${s.minutos} min${s.kmh != null ? ` · ${s.kmh} km/h` : ''}${s.imposible ? ' · IMPOSIBLE' : ''}</li>` : ''}
          <li class="flex gap-3 items-start py-1">
            <span class="shrink-0 h-6 w-6 rounded-full ${p.nivel ? 'bg-red-600' : 'bg-sky-600'} text-white text-xs font-bold flex items-center justify-center">${i + 1}</span>
            <div class="text-sm"><p class="font-medium">${esc(p.comuna || p.pasaje)}${p.region ? `<span class="text-muted font-normal">, ${esc(p.region)}</span>` : ''}</p>
            <p class="text-xs text-muted">${fecha(p.timestamp)} · ${esc(p.camara)}</p></div>
          </li>`;
        }).join('')}
      </ol>`;
  }

  // -------------------------------------------------------------- carga
  async function api(url) {
    const r = await fetch(url);
    if (r.status === 401) { location.href = '/login.html'; throw new Error('sesión'); }
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Error');
    return j;
  }

  async function iniciar() {
    if (svg) return;
    base = await (await fetch('/chile-mapa.json')).json();
    svg = document.getElementById('mapa-svg');
    el('rect', { x: -5000, y: -5000, width: 12000, height: 15000, fill: C.mar }, svg);
    el('path', { d: base.vecinos, fill: C.vecino, stroke: '#cbd5e1', 'stroke-width': 0.6 }, svg);
    el('path', { d: base.chile, fill: C.tierra, stroke: '#64748b', 'stroke-width': 0.8 }, svg);
    capa = el('g', {}, svg);

    // Zoom con rueda y pellizco, arrastre para mover
    svg.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const f = ev.deltaY > 0 ? 1.2 : 1 / 1.2;
      const rect = svg.getBoundingClientRect();
      const mx = vista.x + ((ev.clientX - rect.left) / rect.width) * vista.w;
      const my = vista.y + ((ev.clientY - rect.top) / rect.height) * vista.h;
      setVista({ x: mx - (mx - vista.x) * f, y: my - (my - vista.y) * f, w: vista.w * f });
    }, { passive: false });
    let arrastre = null;
    svg.addEventListener('pointerdown', (ev) => { arrastre = { x: ev.clientX, y: ev.clientY, v: { ...vista }, movio: false }; });
    window.addEventListener('pointermove', (ev) => {
      if (!arrastre) return;
      const dx = ev.clientX - arrastre.x, dy = ev.clientY - arrastre.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) arrastre.movio = true;
      if (arrastre.movio) setVista({ x: arrastre.v.x - dx * escalaPx(), y: arrastre.v.y - dy * escalaPx(), w: arrastre.v.w });
    });
    window.addEventListener('pointerup', (ev) => {
      if (arrastre && !arrastre.movio) {
        const g = ev.target.closest && ev.target.closest('[data-camara]');
        if (g) { seleccion = g.dataset.camara; panelCamara(); dibujar(); }
      }
      arrastre = null;
    });
    window.addEventListener('resize', () => vista && setVista(vista));

    document.getElementById('mapa-chile').addEventListener('click', chileCompleto);
    document.getElementById('mapa-ajustar').addEventListener('click', () => encuadrar(datos.camaras.map((c) => proy(c.lat, c.lng))));
    document.getElementById('mapa-mas').addEventListener('click', () => setVista({ x: vista.x + vista.w * 0.15, y: vista.y + vista.h * 0.15, w: vista.w * 0.7 }));
    document.getElementById('mapa-menos').addEventListener('click', () => setVista({ x: vista.x - vista.w * 0.2, y: vista.y - vista.h * 0.2, w: vista.w * 1.4 }));
    document.getElementById('form-ruta').addEventListener('submit', (ev) => { ev.preventDefault(); rastrear(document.getElementById('ruta-patente').value); });
    document.getElementById('ruta-limpiar').addEventListener('click', () => { ruta = null; document.getElementById('ruta-patente').value = ''; panelRuta(); dibujar(); });
    document.getElementById('mapa-alertas').addEventListener('click', (ev) => {
      const li = ev.target.closest('[data-rastrear]');
      if (li) { document.getElementById('ruta-patente').value = li.dataset.rastrear; rastrear(li.dataset.rastrear); }
    });

    await refrescar();
    encuadrar(datos.camaras.map((c) => proy(c.lat, c.lng)));
  }

  async function refrescar() {
    if (!svg) return;
    try {
      datos = await api('/api/mapa');
      document.getElementById('mapa-resumen').textContent =
        `${datos.camaras.length} cámaras · ${datos.camaras.filter((c) => c.online).length} en línea · ${new Set(datos.camaras.map((c) => c.comuna).filter(Boolean)).size} comunas`;
      panelRegiones(); panelAlertas(); panelCamara(); dibujar();
    } catch { /* reintenta en el próximo ciclo */ }
  }

  async function rastrear(patente) {
    if (!patente || !patente.trim()) return;
    try {
      ruta = await api(`/api/ruta?patente=${encodeURIComponent(patente.trim())}`);
      panelRuta();
      const pts = ruta.puntos.filter((p) => p.lat != null).map((p) => proy(p.lat, p.lng));
      if (pts.length) encuadrar(pts, 120); else dibujar();
    } catch (e) {
      document.getElementById('ruta-resultado').innerHTML = `<p class="text-sm text-red-700">${esc(e.message)}</p>`;
    }
  }

  window.NexusMapa = { iniciar, refrescar, rastrear };
})();
