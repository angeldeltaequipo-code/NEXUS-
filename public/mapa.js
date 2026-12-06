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
  let aereo = { drones: [], detecciones: [] };
  let marcadoresDron = [];
  let mando = { unidades: [], incidentes: [] };
  let marcadoresMando = [];
  let ruta = null, seleccion = null, satelite = false, vista3d = false;
  let marcadoresRuta = [], marcadoresAlerta = [];
  let iniciando = null;

  // ------------------------------------------------------------ estilos
  function estiloLocal() {
    return {
      version: 8,
      sources: { pais: { type: 'geojson', data: '/mapa/chile.geojson', attribution: 'Natural Earth' } },
      layers: [
        { id: 'fondo', type: 'background', paint: { 'background-color': '#070C11' } },
        { id: 'vecinos', type: 'fill', source: 'pais', filter: ['==', ['get', 'tipo'], 'vecino'], paint: { 'fill-color': '#0B131C' } },
        { id: 'vecinos-borde', type: 'line', source: 'pais', filter: ['==', ['get', 'tipo'], 'vecino'], paint: { 'line-color': '#1B2735', 'line-width': 0.8 } },
        { id: 'chile', type: 'fill', source: 'pais', filter: ['==', ['get', 'tipo'], 'chile'], paint: { 'fill-color': '#0F1F2A' } },
        { id: 'chile-borde', type: 'line', source: 'pais', filter: ['==', ['get', 'tipo'], 'chile'], paint: { 'line-color': '#2F6A66', 'line-width': 1.1 } },
      ],
    };
  }

  /**
   * Versión nocturna de cualquier estilo de calles: recalcula cada color por su luminosidad
   * (tierra y calles oscuras, agua más oscura aún, etiquetas claras). Así el mapa conserva todo
   * su detalle y combina con el centro de comando.
   */
  const lienzoColor = document.createElement('canvas').getContext('2d');
  function rgb(color) {
    lienzoColor.fillStyle = '#000'; lienzoColor.fillStyle = color;
    const v = lienzoColor.fillStyle;
    if (v.startsWith('#')) return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16), 1];
    const m = v.match(/[\d.]+/g) || [0, 0, 0, 1];
    return [+m[0], +m[1], +m[2], m[3] != null ? +m[3] : 1];
  }
  function nocturnoColor(color, texto) {
    if (typeof color !== 'string' || !/^(#|rgb|hsl|[a-z]+$)/i.test(color)) return color;
    // Las expresiones traen palabras ('get', 'zoom', 'water'…): solo se convierten colores válidos
    lienzoColor.fillStyle = '#010203'; lienzoColor.fillStyle = color;
    if (lienzoColor.fillStyle === '#010203') return color;
    const [r, g, b, a] = rgb(color);
    const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const azul = b > r + 25 && b > g;                      // agua
    let L = texto ? 0.86 - l * 0.45 : Math.max(0.035, Math.min(0.32, 0.05 + (l - 0.72) * 0.85));
    if (azul && !texto) L = 0.045;
    const mix = (base) => Math.round(Math.min(255, base * L * 4.2));
    return `rgba(${mix(texto ? 58 : 46)},${mix(texto ? 62 : 58)},${mix(texto ? 66 : 74)},${a})`;
  }
  function nocturnoValor(v, texto) {
    if (typeof v === 'string') return nocturnoColor(v, texto);
    if (Array.isArray(v)) return v.map((x) => nocturnoValor(x, texto));
    if (v && typeof v === 'object' && Array.isArray(v.stops)) return { ...v, stops: v.stops.map(([z, c]) => [z, nocturnoValor(c, texto)]) };
    return v;
  }
  function nocturno(estilo) {
    for (const capa of estilo.layers || []) {
      for (const k of Object.keys(capa.paint || {})) {
        if (!/color$/.test(k)) continue;
        const texto = k === 'text-color';
        capa.paint[k] = k === 'text-halo-color' ? 'rgba(10,20,30,0.85)' : nocturnoValor(capa.paint[k], texto);
      }
      if (capa.type === 'background') capa.paint = { ...(capa.paint || {}), 'background-color': '#0E1A26' };
    }
    return estilo;
  }

  /** ¿Hay acceso al servidor de mapas? (5 s máximo, si no: mapa local) */
  async function estiloEnLinea() {
    if (!cfgMapa || !cfgMapa.estilo || !navigator.onLine) return null;
    try {
      const r = await fetch(cfgMapa.estilo, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) return null;
      return nocturno(await r.json());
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
            'fill-extrusion-color': '#2A4156',
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 7],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.9,
          },
        }, antesDeEtiquetas);
      }
      try { mapa.setSky({ 'sky-color': '#0A141E', 'horizon-color': '#1A2E40', 'fog-color': '#0E1A26', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.4 }); } catch { /* opcional */ }
    }

    mapa.addSource('ruta', { type: 'geojson', data: geoRuta() });
    mapa.addLayer({ id: 'ruta-borde', type: 'line', source: 'ruta', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#0E1A26', 'line-width': 8, 'line-opacity': 0.9 } });
    mapa.addLayer({ id: 'ruta', type: 'line', source: 'ruta', filter: ['!', ['get', 'imposible']], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#F4F6F8', 'line-width': 3.5 } });
    mapa.addLayer({ id: 'ruta-imposible', type: 'line', source: 'ruta', filter: ['get', 'imposible'], paint: { 'line-color': '#F0464C', 'line-width': 4, 'line-dasharray': [2, 1.5] } });

    mapa.addSource('camaras', { type: 'geojson', data: geoCamaras() });
    const radio = ['interpolate', ['linear'], ['zoom'], 4, 4.5, 10, 7, 16, 10];
    mapa.addLayer({ id: 'cam-bateria', type: 'circle', source: 'camaras', filter: ['get', 'bateriaBaja'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 13, 16, 16], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#F2B640', 'circle-stroke-width': 2.5 } });
    mapa.addLayer({ id: 'cam-sel', type: 'circle', source: 'camaras', filter: ['get', 'sel'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 13, 10, 16, 16, 19], 'circle-color': 'rgba(244,246,248,0.12)', 'circle-stroke-color': '#F4F6F8', 'circle-stroke-width': 2 } });
    mapa.addLayer({ id: 'camaras', type: 'circle', source: 'camaras', paint: {
      'circle-radius': radio,
      'circle-color': ['match', ['get', 'estado'], 'ok', '#3CC97E', 'off', '#F0464C', '#8EA2B5'],
      'circle-stroke-color': ['case', ['get', 'starlink'], '#7DD3FC', '#0E1A26'],
      'circle-stroke-width': ['case', ['get', 'starlink'], 3, 2],
    } });

    // Detecciones de los drones térmicos (12 h)
    mapa.addSource('aereas', { type: 'geojson', data: geoAereas() });
    mapa.addLayer({ id: 'aereas-halo', type: 'circle', source: 'aereas', filter: ['in', ['get', 'estado'], ['literal', ['nueva', 'rescate']]],
      paint: { 'circle-radius': 16, 'circle-color': ['match', ['get', 'tipo'], 'fuego', '#F0464C', '#FF8A3D'], 'circle-opacity': 0.18 } });
    mapa.addLayer({ id: 'aereas', type: 'circle', source: 'aereas', paint: {
      'circle-radius': ['match', ['get', 'tipo'], 'persona', 7, 'fuego', 8, 5],
      'circle-color': ['match', ['get', 'tipo'], 'fuego', '#F0464C', 'persona', '#FF8A3D', 'vehiculo', '#F4F6F8', '#C9853F'],
      'circle-stroke-color': ['match', ['get', 'estado'], 'rescate', '#F4F6F8', 'rescatada', '#3CC97E', '#0E1A26'],
      'circle-stroke-width': ['match', ['get', 'estado'], 'rescate', 3, 'rescatada', 3, 1.5],
    } });
    mapa.on('click', 'aereas', (ev) => {
      const p = ev.features[0].properties;
      const div = document.createElement('div');
      div.className = 'text-sm text-placatinta';
      div.textContent = `${p.nombre} · ${fecha(p.timestamp)} · ${{ nueva: 'Sin atender', revisada: 'Revisada', rescate: 'Rescate en curso', rescatada: 'Rescatada' }[p.estado] || p.estado}`;
      new maplibregl.Popup({ closeButton: false, offset: 10 }).setLngLat(ev.lngLat).setDOMContent(div).addTo(mapa);
    });
    mapa.on('mouseenter', 'aereas', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'aereas', () => { mapa.getCanvas().style.cursor = ''; });

    mapa.on('click', 'camaras', (ev) => { seleccion = ev.features[0].properties.id; actualizarCapas(); panelCamara(); });
    mapa.on('mouseenter', 'camaras', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'camaras', () => { mapa.getCanvas().style.cursor = ''; });
  }

  function geoAereas() {
    return { type: 'FeatureCollection', features: aereo.detecciones.map((d) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [d.lng, d.lat] },
      properties: { id: d.id, tipo: d.tipo, estado: d.estado, nombre: d.nombreTipo, timestamp: d.timestamp },
    })) };
  }
  const ICONO_DRON = '<svg viewBox="0 0 32 32" fill="none" stroke="#F4F6F8" stroke-width="2"><circle cx="7" cy="7" r="4.5"/><circle cx="25" cy="7" r="4.5"/><circle cx="7" cy="25" r="4.5"/><circle cx="25" cy="25" r="4.5"/><path d="M10 10l12 12M22 10L10 22"/><rect x="12.5" y="12.5" width="7" height="7" rx="2" fill="#FF8A3D" stroke="#0E1A26" stroke-width="1.5"/><path d="M16 3v4" stroke="#FF8A3D" stroke-width="2.5"/></svg>';
  function actualizarDrones() {
    marcadoresDron.forEach((m) => m.remove());
    marcadoresDron = [];
    for (const d of aereo.drones) {
      if (d.lat == null) continue;
      const el = document.createElement('div');
      el.className = 'marca-dron';
      el.innerHTML = ICONO_DRON;
      el.style.opacity = d.online ? '1' : '0.45';
      el.title = `${d.nombre}${d.altitud != null ? `, ${Math.round(d.altitud)} m` : ''}${d.bateria != null ? `, batería ${d.bateria}%` : ''}${d.online ? '' : ' (sin señal)'}`;
      marcadoresDron.push(new maplibregl.Marker({ element: el, rotation: d.rumbo || 0, rotationAlignment: 'map' }).setLngLat([d.lng, d.lat]).addTo(mapa));
    }
  }

  function actualizarMando() {
    marcadoresMando.forEach((m) => m.remove());
    marcadoresMando = [];
    for (const i of mando.incidentes) {
      const el = document.createElement('div');            // MapLibre mueve este con transform
      const rombo = document.createElement('div');         // y el rombo gira por dentro
      rombo.className = `marca-incidente marca-incidente-${i.prioridad}${i.estado === 'abierto' ? ' marca-incidente-abierto' : ''}`;
      el.appendChild(rombo);
      el.title = `#${i.id} ${i.titulo} · ${i.nombreEstado}${i.unidad ? ` · ${i.unidad.nombre}` : ''}`;
      marcadoresMando.push(new maplibregl.Marker({ element: el }).setLngLat([i.lng, i.lat]).addTo(mapa));
    }
    for (const u of mando.unidades) {
      if (u.lat == null) continue;
      const el = document.createElement('div');
      el.className = `marca-unidad marca-unidad-${u.online ? u.estado : 'sin'}`;
      el.textContent = { patrulla: 'P', guardia: 'G', brigada: 'B', bomberos: 'F', rescate: 'R', tecnico: 'T' }[u.tipo] || 'U';
      el.title = `${u.nombre} · ${u.online ? ({ disponible: 'disponible', ocupada: `en incidente #${u.incidente}`, fuera: 'fuera de servicio' }[u.estado]) : 'sin señal'}`;
      marcadoresMando.push(new maplibregl.Marker({ element: el }).setLngLat([u.lng, u.lat]).addTo(mapa));
    }
  }

  function actualizarCapas() {
    if (!mapa || !mapa.getSource('camaras')) return;
    mapa.getSource('camaras').setData(geoCamaras());
    if (mapa.getSource('aereas')) mapa.getSource('aereas').setData(geoAereas());
    actualizarDrones();
    actualizarMando();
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
        ${!c.activa ? '<span class="badge-gris">Desactivada</span>' : c.online ? '<span class="badge-ok">En línea</span>' : '<span class="badge-alerta">Sin señal</span>'}
      </div>
      <div class="text-sm divide-y divide-linea">
        ${fila('Comuna', esc([c.comuna, c.region].filter(Boolean).join(', ')))}
        ${fila('Conectividad', esc(etiquetaCon))}
        ${fila('Energía', c.energia === 'solar' ? 'Solar + batería' : 'Red eléctrica')}
        ${fila('Último contacto', hace(c.ultimo_contacto))}
        ${fila('Batería', t.bateria_pct != null ? `<span class="${c.bateria_baja ? 'text-precaucion' : ''}">${t.bateria_pct}%${t.cargando ? ' · cargando' : ''}</span>` : null)}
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
        <span class="font-vial tracking-wide text-xs"><span class="${r.online < r.camaras ? 'text-precaucion' : 'text-ok'}">${r.online}</span>/${r.camaras}</span>
      </div>`).join('') || '<p class="text-sm text-muted">Sin cámaras georreferenciadas.</p>';
  }

  function panelAlertas() {
    $('mapa-alertas').innerHTML = datos.alertas.slice(0, 12).map((a) => `
      <li class="py-2.5 cursor-pointer hover:bg-white/[0.03] -mx-2 px-2 rounded" data-rastrear="${esc(a.patente)}">
        <div class="flex items-center justify-between gap-2">
          ${window.NexusPlaca ? window.NexusPlaca(a.patente) : esc(a.patente)}
          <span class="${a.tipo_alerta === 'CLONACION' || a.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion'}">${a.tipo_alerta === 'CLONACION' ? 'Clonación' : a.nivel === 'CRITICA' ? 'Crítica' : 'Precaución'}</span>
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
      ${ruta.clonacionSospechada ? '<p class="text-sm font-semibold text-alerta bg-alerta/10 border border-alerta/40 rounded-lg px-3 py-2 mb-3">Tramo imposible detectado: probable patente clonada (dos vehículos con la misma patente).</p>' : ''}
      ${ruta.hotlist ? `<p class="text-xs mb-3"><span class="${ruta.hotlist.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion'}">Vehículo buscado${ruta.hotlist.origen === 'nacional' ? ' (red nacional)' : ''}</span> <span class="text-muted ml-1">${esc(ruta.hotlist.motivo)}</span></p>` : ''}
      <div class="flex items-center gap-3 mb-3">${window.NexusPlaca ? window.NexusPlaca(ruta.patente, 'placa-grande') : ''}</div>
      <p class="text-sm text-muted mb-3">${ruta.puntos.length} lecturas en ${ruta.comunas.length} comuna(s), ${ruta.kmTotal} km recorridos</p>
      <button type="button" class="btn-mini mb-3" data-expediente="${esc(ruta.patente)}">Generar expediente para Fiscalía</button>
      <ol>
        ${ruta.puntos.map((p, i) => {
          const s = segPor[p.id];
          return `${s ? `<li class="pl-8 text-xs ${s.imposible ? 'text-alerta font-semibold' : 'text-muted'} py-1">↓ ${s.km} km en ${s.minutos} min${s.kmh != null ? ` · ${s.kmh} km/h` : ''}${s.imposible ? ', imposible para un solo vehículo' : ''}</li>` : ''}
          <li class="flex gap-3 items-start py-1 cursor-pointer" data-volar="${p.lng},${p.lat}">
            <span class="shrink-0 h-6 w-6 rounded-full ${p.nivel ? 'bg-alerta text-white' : 'bg-placa text-placatinta'} text-xs font-bold flex items-center justify-center">${i + 1}</span>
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
      [datos, aereo, mando] = await Promise.all([api('/api/mapa'), api('/api/mapa/aereo').catch(() => ({ drones: [], detecciones: [] })),
        api('/api/mapa/mando').catch(() => ({ unidades: [], incidentes: [] }))]);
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
      $('ruta-resultado').innerHTML = `<p class="text-sm text-alerta">${esc(e.message)}</p>`;
    }
  }

  /** Centra el mapa en un punto (lo usa la vista de drones) */
  function volar(lng, lat, zoom = 16) { if (mapa) mapa.flyTo({ center: [lng, lat], zoom, duration: 1400 }); }

  /** Marca en el mapa una ubicación compartida por el chat y vuela hacia ella */
  let marcadoresCompartidos = [];
  function marcarPunto(lat, lng, label) {
    if (!mapa || lat == null || lng == null) return;
    const el = document.createElement('div');
    el.className = 'pin-compartido';
    if (label) el.title = label;
    marcadoresCompartidos.push(new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(mapa));
    if (marcadoresCompartidos.length > 20) marcadoresCompartidos.shift().remove();
    volar(lng, lat, 16);
  }

  /** Espera un clic en el mapa y devuelve sus coordenadas (para ubicar un aviso nuevo) */
  async function elegirPunto() {
    await iniciar();
    return new Promise((resolver) => {
      mapa.getCanvas().style.cursor = 'crosshair';
      mapa.once('click', (ev) => { mapa.getCanvas().style.cursor = ''; resolver({ lat: ev.lngLat.lat, lng: ev.lngLat.lng }); });
    });
  }

  window.NexusMapa = { iniciar, refrescar, rastrear, volar, elegirPunto, marcarPunto };
})();
