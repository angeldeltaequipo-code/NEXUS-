/* NEXUS-LPR — Mapa y rastreo con MapLibre GL.
 * Con internet: calles (OpenFreeMap), foto satelital (Esri), edificios 3D, inclinación y rotación.
 * Sin internet: contorno de Chile incluido en el programa, con las mismas capas de cámaras, rutas y alertas. */
'use strict';

(function () {
  const TZ = 'America/Santiago';
  const CHILE = [[-76.5, -56.2], [-66.2, -17.3]];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = (iso) => new Date(iso).toLocaleString('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const hace = (iso) => {
    if (!iso) return 'nunca';
    const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : fecha(iso);
  };
  const $ = (id) => document.getElementById(id);

  let mapa = null, cfgMapa = null, modo = 'local';
  let datos = { camaras: [], alertas: [], porRegion: [] };
  let ruta = null, seleccion = null, satelite = false, vista3d = false;
  let marcadoresRuta = [], marcadoresAlerta = [];
  let iniciando = null;

  // ------------------------------------------------------------ estilos
  function estiloLocal() {
    return {
      version: 8,
      sources: { pais: { type: 'geojson', data: '/mapa/chile.geojson', attribution: 'Natural Earth' } },
      layers: [
        { id: 'fondo', type: 'background', paint: { 'background-color': '#dbeafe' } },
        { id: 'vecinos', type: 'fill', source: 'pais', filter: ['==', ['get', 'tipo'], 'vecino'], paint: { 'fill-color': '#f1f5f9' } },
        { id: 'vecinos-borde', type: 'line', source: 'pais', filter: ['==', ['get', 'tipo'], 'vecino'], paint: { 'line-color': '#cbd5e1', 'line-width': 0.8 } },
        { id: 'chile', type: 'fill', source: 'pais', filter: ['==', ['get', 'tipo'], 'chile'], paint: { 'fill-color': '#ffffff' } },
        { id: 'chile-borde', type: 'line', source: 'pais', filter: ['==', ['get', 'tipo'], 'chile'], paint: { 'line-color': '#64748b', 'line-width': 1 } },
      ],
    };
  }

  /** ¿Hay acceso al servidor de mapas? (5 s máximo, si no: mapa local) */
  async function estiloEnLinea() {
    if (!cfgMapa || !cfgMapa.estilo || !navigator.onLine) return null;
    try {
      const r = await fetch(cfgMapa.estilo, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; }
  }

  // ------------------------------------------------------------- capas
  function geoCamaras() {
    return {
      type: 'FeatureCollection',
      features: datos.camaras.map((c) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
        properties: {
          id: c.id, estado: !c.activa ? 'gris' : c.online ? 'ok' : 'off',
          starlink: c.conectividad === 'starlink', bateriaBaja: c.bateria_baja, sel: c.id === seleccion,
        },
      })),
    };
  }

  function geoRuta() {
    const vacio = { type: 'FeatureCollection', features: [] };
    if (!ruta) return vacio;
    const porId = Object.fromEntries(ruta.puntos.filter((p) => p.lat != null).map((p) => [p.id, p]));
    return {
      type: 'FeatureCollection',
      features: ruta.segmentos.filter((s) => porId[s.desde] && porId[s.hasta]).map((s) => ({
        type: 'Feature',
        properties: { imposible: s.imposible },
        geometry: { type: 'LineString', coordinates: [[porId[s.desde].lng, porId[s.desde].lat], [porId[s.hasta].lng, porId[s.hasta].lat]] },
      })),
    };
  }

  function agregarCapas() {
    const antesDeEtiquetas = mapa.getStyle().layers.find((l) => l.type === 'symbol')?.id;

    if (modo === 'enlinea') {
      mapa.addSource('satelite', { type: 'raster', tiles: [cfgMapa.satelite], tileSize: 256, maxzoom: 19, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics' });
      mapa.addLayer({ id: 'satelite', type: 'raster', source: 'satelite', layout: { visibility: 'none' } }, antesDeEtiquetas);
      const fuenteEdificios = Object.keys(mapa.getStyle().sources).find((k) => /openmaptiles/i.test(k));
      if (fuenteEdificios && !mapa.getStyle().layers.some((l) => l.type === 'fill-extrusion')) {
        mapa.addLayer({
          id: 'edificios-3d', type: 'fill-extrusion', source: fuenteEdificios, 'source-layer': 'building', minzoom: 14,
          layout: { visibility: 'none' },
          paint: {
            'fill-extrusion-color': '#e8e1d6',
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 7],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.9,
          },
        }, antesDeEtiquetas);
      }
      try { mapa.setSky({ 'sky-color': '#5b9be0', 'horizon-color': '#d9e9f7', 'fog-color': '#e6eef6', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.35 }); } catch { /* opcional */ }
    }

    mapa.addSource('ruta', { type: 'geojson', data: geoRuta() });
    mapa.addLayer({ id: 'ruta-borde', type: 'line', source: 'ruta', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 } });
    mapa.addLayer({ id: 'ruta', type: 'line', source: 'ruta', filter: ['!', ['get', 'imposible']], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#0284c7', 'line-width': 4 } });
    mapa.addLayer({ id: 'ruta-imposible', type: 'line', source: 'ruta', filter: ['get', 'imposible'], paint: { 'line-color': '#dc2626', 'line-width': 4, 'line-dasharray': [2, 1.5] } });

    mapa.addSource('camaras', { type: 'geojson', data: geoCamaras() });
    const radio = ['interpolate', ['linear'], ['zoom'], 4, 4.5, 10, 7, 16, 10];
    mapa.addLayer({ id: 'cam-bateria', type: 'circle', source: 'camaras', filter: ['get', 'bateriaBaja'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 13, 16, 16], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#f59e0b', 'circle-stroke-width': 2.5 } });
    mapa.addLayer({ id: 'cam-sel', type: 'circle', source: 'camaras', filter: ['get', 'sel'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 13, 10, 16, 16, 19], 'circle-color': 'rgba(2,132,199,0.15)', 'circle-stroke-color': '#0284c7', 'circle-stroke-width': 2.5 } });
    mapa.addLayer({ id: 'camaras', type: 'circle', source: 'camaras', paint: {
      'circle-radius': radio,
      'circle-color': ['match', ['get', 'estado'], 'ok', '#16a34a', 'off', '#dc2626', '#94a3b8'],
      'circle-stroke-color': ['case', ['get', 'starlink'], '#38bdf8', '#ffffff'],
      'circle-stroke-width': ['case', ['get', 'starlink'], 3.5, 2],
    } });

    mapa.on('click', 'camaras', (ev) => { seleccion = ev.features[0].properties.id; actualizarCapas(); panelCamara(); });
    mapa.on('mouseenter', 'camaras', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'camaras', () => { mapa.getCanvas().style.cursor = ''; });
  }

  function actualizarCapas() {
    if (!mapa || !mapa.getSource('camaras')) return;
    mapa.getSource('camaras').setData(geoCamaras());
    mapa.getSource('ruta').setData(geoRuta());

    // Números del recorrido
    marcadoresRuta.forEach((m) => m.remove());
    marcadoresRuta = [];
    if (ruta) {
      ruta.puntos.filter((p) => p.lat != null).forEach((p, i) => {
        const el = document.createElement('div');
        el.className = `marca-ruta ${p.nivel ? 'marca-ruta-alerta' : ''}`;
        el.textContent = i + 1;
        el.title = `${i + 1}. ${fecha(p.timestamp)} · ${p.comuna || p.pasaje} · ${p.camara}`;
        marcadoresRuta.push(new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(mapa));
      });
    }

    // Alertas de los últimos 30 minutos: pulso
    marcadoresAlerta.forEach((m) => m.remove());
    marcadoresAlerta = [];
    const vistos = new Set();
    for (const a of datos.alertas) {
      const clave = `${a.lat},${a.lng}`;
      if ((Date.now() - Date.parse(a.timestamp)) / 60e3 > 30 || vistos.has(clave)) continue;
      vistos.add(clave);
      const el = document.createElement('div');          // MapLibre posiciona este con transform
      const anillo = document.createElement('div');      // y la animación va en el interior
      anillo.className = `pulso ${a.nivel === 'CRITICA' ? 'pulso-critico' : 'pulso-precaucion'}`;
      el.appendChild(anillo);
      el.title = `${a.patente} · ${a.estado}`;
      marcadoresAlerta.push(new maplibregl.Marker({ element: el }).setLngLat([a.lng, a.lat]).addTo(mapa));
    }
  }

  function encuadrar(puntos, padding = 70) {
    if (!puntos.length) return mapa.fitBounds(CHILE, { padding: 20, duration: 600 });
    const lngs = puntos.map((p) => p[0]), lats = puntos.map((p) => p[1]);
    mapa.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding, maxZoom: 15, duration: 800 });
  }

  // ------------------------------------------------------------ paneles
  function panelCamara() {
    const c = datos.camaras.find((x) => x.id === seleccion);
    const box = $('mapa-detalle');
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
      </div>
      <button class="btn-mini mt-3" id="mapa-ir-camara">Acercar a esta cámara</button>`;
    $('mapa-ir-camara').addEventListener('click', () => mapa.flyTo({ center: [c.lng, c.lat], zoom: 17, pitch: vista3d ? 60 : 0, duration: 1500 }));
  }

  function panelRegiones() {
    $('mapa-regiones').innerHTML = datos.porRegion.map((r) => `
      <div class="flex items-center justify-between py-1.5 text-sm">
        <span>${esc(r.region)}</span>
        <span class="font-mono text-xs"><span class="${r.online < r.camaras ? 'text-amber-600' : 'text-emerald-600'}">${r.online}</span>/${r.camaras}</span>
      </div>`).join('') || '<p class="text-sm text-muted">Sin cámaras georreferenciadas.</p>';
  }

  function panelAlertas() {
    $('mapa-alertas').innerHTML = datos.alertas.slice(0, 12).map((a) => `
      <li class="py-2.5 cursor-pointer hover:bg-slate-50 -mx-2 px-2 rounded" data-rastrear="${esc(a.patente)}">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono font-bold text-sm">${esc(a.patente)}</span>
          <span class="${a.tipo_alerta === 'CLONACION' || a.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion'}">${a.tipo_alerta === 'CLONACION' ? 'CLONACIÓN' : a.nivel === 'CRITICA' ? 'CRÍTICA' : 'PRECAUCIÓN'}</span>
        </div>
        <p class="text-xs text-muted mt-0.5">${esc(a.comuna || a.pasaje)} · ${hace(a.timestamp)}${a.nodo ? ` · red: ${esc(a.nodo)}` : ''}</p>
      </li>`).join('') || '<li class="py-4 text-sm text-muted text-center">Sin alertas en las últimas 2 horas</li>';
  }

  function panelRuta() {
    const box = $('ruta-resultado');
    if (!ruta) { box.innerHTML = ''; return; }
    if (!ruta.puntos.length) { box.innerHTML = `<p class="text-sm text-muted py-2">Sin lecturas de ${esc(ruta.patente)} en los últimos días.</p>`; return; }
    const segPor = Object.fromEntries(ruta.segmentos.map((s) => [s.hasta, s]));
    box.innerHTML = `
      ${ruta.clonacionSospechada ? '<p class="text-sm font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">Tramo imposible detectado: probable patente clonada (dos vehículos con la misma patente).</p>' : ''}
      ${ruta.hotlist ? `<p class="text-xs mb-3"><span class="${ruta.hotlist.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion'}">EN HOTLIST${ruta.hotlist.origen === 'nacional' ? ' NACIONAL' : ''}</span> <span class="text-muted ml-1">${esc(ruta.hotlist.motivo)}</span></p>` : ''}
      <p class="text-xs text-muted mb-2">${ruta.puntos.length} lecturas · ${ruta.comunas.length} comuna(s) · ${ruta.kmTotal} km recorridos</p>
      <ol>
        ${ruta.puntos.map((p, i) => {
          const s = segPor[p.id];
          return `${s ? `<li class="pl-8 text-xs ${s.imposible ? 'text-red-700 font-semibold' : 'text-muted'} py-1">↓ ${s.km} km en ${s.minutos} min${s.kmh != null ? ` · ${s.kmh} km/h` : ''}${s.imposible ? ' · IMPOSIBLE' : ''}</li>` : ''}
          <li class="flex gap-3 items-start py-1 cursor-pointer" data-volar="${p.lng},${p.lat}">
            <span class="shrink-0 h-6 w-6 rounded-full ${p.nivel ? 'bg-red-600' : 'bg-sky-600'} text-white text-xs font-bold flex items-center justify-center">${i + 1}</span>
            <div class="text-sm"><p class="font-medium">${esc(p.comuna || p.pasaje)}${p.region ? `<span class="text-muted font-normal">, ${esc(p.region)}</span>` : ''}</p>
            <p class="text-xs text-muted">${fecha(p.timestamp)} · ${esc(p.camara)}${p.color ? ` · ${esc(p.color)}` : ''}</p></div>
          </li>`;
        }).join('')}
      </ol>`;
  }

  // ------------------------------------------------------------- carga
  async function api(url) {
    const r = await fetch(url);
    if (r.status === 401) { location.href = '/login.html'; throw new Error('sesión'); }
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Error');
    return j;
  }

  function botones() {
    $('mapa-chile').addEventListener('click', () => mapa.fitBounds(CHILE, { padding: 20, duration: 800 }));
    $('mapa-ajustar').addEventListener('click', () => encuadrar(datos.camaras.map((c) => [c.lng, c.lat])));
    $('mapa-satelite').addEventListener('click', () => {
      satelite = !satelite;
      mapa.setLayoutProperty('satelite', 'visibility', satelite ? 'visible' : 'none');
      $('mapa-satelite').classList.toggle('btn-activo', satelite);
    });
    $('mapa-3d').addEventListener('click', () => {
      vista3d = !vista3d;
      if (mapa.getLayer('edificios-3d')) mapa.setLayoutProperty('edificios-3d', 'visibility', vista3d ? 'visible' : 'none');
      mapa.easeTo({ pitch: vista3d ? 60 : 0, bearing: vista3d ? -20 : 0, duration: 900 });
      $('mapa-3d').classList.toggle('btn-activo', vista3d);
    });
    $('form-ruta').addEventListener('submit', (ev) => { ev.preventDefault(); rastrear($('ruta-patente').value); });
    $('ruta-limpiar').addEventListener('click', () => { ruta = null; $('ruta-patente').value = ''; panelRuta(); actualizarCapas(); });
    $('mapa-alertas').addEventListener('click', (ev) => {
      const li = ev.target.closest('[data-rastrear]');
      if (li) { $('ruta-patente').value = li.dataset.rastrear; rastrear(li.dataset.rastrear); }
    });
    $('ruta-resultado').addEventListener('click', (ev) => {
      const li = ev.target.closest('[data-volar]');
      if (li) { const [lng, lat] = li.dataset.volar.split(',').map(Number); mapa.flyTo({ center: [lng, lat], zoom: 16, duration: 1200 }); }
    });
  }

  async function crear() {
    try { cfgMapa = (await api('/api/config')).mapa; } catch { cfgMapa = null; }
    const estilo = await estiloEnLinea();
    modo = estilo ? 'enlinea' : 'local';
    if (!window.maplibregl) await new Promise((ok) => window.addEventListener('maplibre-listo', ok, { once: true }));
    mapa = new maplibregl.Map({
      container: 'mapa-div', style: estilo || estiloLocal(), bounds: CHILE, fitBoundsOptions: { padding: 20 },
      maxZoom: 19, minZoom: 2.5, maxPitch: 75, attributionControl: { compact: true }, dragRotate: true,
      locale: { 'NavigationControl.ZoomIn': 'Acercar', 'NavigationControl.ZoomOut': 'Alejar', 'NavigationControl.ResetBearing': 'Apuntar al norte' },
    });
    mapa.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    mapa.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    $('mapa-modo').textContent = modo === 'enlinea' ? 'Mapa en línea' : 'Mapa local (sin internet)';
    $('mapa-modo').className = modo === 'enlinea' ? 'badge-ok' : 'badge-gris';
    $('mapa-satelite').classList.toggle('hidden', modo !== 'enlinea');
    botones();
    await new Promise((ok) => (mapa.loaded() ? ok() : mapa.once('load', ok)));
    agregarCapas();
    await refrescar();
    encuadrar(datos.camaras.map((c) => [c.lng, c.lat]));
    window.__nexusMapa = mapa;
  }

  function iniciar() {
    if (!iniciando) iniciando = crear();
    if (mapa) setTimeout(() => mapa.resize(), 50); // la pestaña estaba oculta
    return iniciando;
  }

  async function refrescar() {
    if (!mapa) return;
    try {
      datos = await api('/api/mapa');
      $('mapa-resumen').textContent =
        `${datos.camaras.length} cámaras · ${datos.camaras.filter((c) => c.online).length} en línea · ${new Set(datos.camaras.map((c) => c.comuna).filter(Boolean)).size} comunas`;
      panelRegiones(); panelAlertas(); panelCamara(); actualizarCapas();
    } catch { /* reintenta en el próximo ciclo */ }
  }

  async function rastrear(patente) {
    if (!patente || !patente.trim()) return;
    const motivo = window.NexusMotivo ? window.NexusMotivo() : '';
    if (motivo === null) return;
    try {
      ruta = await api(`/api/ruta?patente=${encodeURIComponent(patente.trim())}&motivo=${encodeURIComponent(motivo)}`);
      panelRuta(); actualizarCapas();
      const pts = ruta.puntos.filter((p) => p.lat != null).map((p) => [p.lng, p.lat]);
      if (pts.length) encuadrar(pts, 90);
    } catch (e) {
      $('ruta-resultado').innerHTML = `<p class="text-sm text-red-700">${esc(e.message)}</p>`;
    }
  }

  window.NexusMapa = { iniciar, refrescar, rastrear };
})();
