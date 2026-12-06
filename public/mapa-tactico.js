/* NEXUS — Capa táctica + inteligencia de intercepción sobre el mapa real (MapLibre).
   Activos tipados (dron, unidad, agente, guardia, cámara, robot) con ficha al tocar,
   y Plan de Intercepción: corredor de fuga, puntos de corte y despliegue ordenado de
   unidades (interceptar, no perseguir). Aditivo, reversible. Datos de demostración. CSP-safe. */
(function () {
  var LINARES = { lng: -71.5936, lat: -35.8466 };
  var LOCK = [-71.5940, -35.8480];
  var DRON = [-71.5890, -35.8402];

  var RUTA_REAL = [[-71.6012, -35.8822], [-71.5982, -35.8651], [-71.5962, -35.8560], LOCK];
  var RUTA_PRED = [LOCK, DRON];
  var PINGS = [{ c: [-71.6012, -35.8822], t: '19:44' }, { c: [-71.5962, -35.8560], t: '19:50' }];

  var ICONS = {
    dron: '<svg viewBox="0 0 24 24"><circle cx="5" cy="5" r="2.3"/><circle cx="19" cy="5" r="2.3"/><circle cx="5" cy="19" r="2.3"/><circle cx="19" cy="19" r="2.3"/><rect x="10" y="10" width="4" height="4" rx="1"/><path d="M6.7 6.7 9.5 9.5M17.3 6.7 14.5 9.5M6.7 17.3 9.5 14.5M17.3 17.3 14.5 14.5"/></svg>',
    unidad: '<svg viewBox="0 0 24 24"><path d="M3 13l2-5h14l2 5v5h-2M5 18H3v-5M3 13h18"/><circle cx="7.5" cy="18" r="1.6"/><circle cx="16.5" cy="18" r="1.6"/></svg>',
    agente: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/></svg>',
    guardia: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><circle cx="12" cy="10" r="2"/><path d="M8.6 15.6c.6-1.5 1.9-2.3 3.4-2.3s2.8.8 3.4 2.3"/></svg>',
    camara: '<svg viewBox="0 0 24 24"><path d="M3 8h11l3-3h4v11h-4l-3-3H3z"/><circle cx="8.5" cy="10.5" r="2"/></svg>',
    robot: '<svg viewBox="0 0 24 24"><rect x="5" y="8" width="14" height="10" rx="2"/><circle cx="9.3" cy="13" r="1.2"/><circle cx="14.7" cy="13" r="1.2"/><path d="M12 8V4.5M9.5 4.5h5"/><path d="M5 12.5H3.2M20.8 12.5H19"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  var TIPO_LBL = { dron: 'Dron', unidad: 'Unidad', agente: 'Agente', guardia: 'Guardia', camara: 'Cámara', robot: 'Robot' };

  // Activos propios (demostración). inic = iniciales para avatar de humanos.
  var ASSETS = [
    { tipo: 'dron', c: DRON, nombre: 'DRN·01', id: 'DRN-LINARES-01', estado: 'En vuelo',
      meta: [['Altitud', '118 m'], ['Batería', '82 %'], ['Cámara', 'Térmica'], ['Rumbo', 'N 018°']] },
    { tipo: 'unidad', c: [-71.6060, -35.8720], nombre: 'U·2', id: 'Patrulla 2', estado: 'En ruta · intercepta',
      meta: [['Tipo', 'Patrulla'], ['Tripulación', '2'], ['Sector', 'Ruta 5 Sur'], ['Combustible', '70 %']] },
    { tipo: 'agente', inic: 'JC', c: [-71.5908, -35.8512], nombre: 'Cabo J. Cortés', id: 'A-114', estado: 'En sitio',
      meta: [['Rango', 'Cabo 1º'], ['Unidad', 'U·3'], ['Turno', 'Noche'], ['Radio', 'Canal 2']] },
    { tipo: 'guardia', inic: 'RM', c: [-71.5975, -35.8498], nombre: 'Guardia R. Muñoz', id: 'G-07', estado: 'Punto fijo',
      meta: [['Puesto', 'Plaza de Armas'], ['Turno', '22–06 h'], ['Empresa', 'Municipal'], ['Radio', 'Canal 4']] },
    { tipo: 'camara', c: [-71.5962, -35.8560], nombre: 'CAM·R5', id: 'CAM-LINARES-R5', estado: 'En línea',
      meta: [['Comuna', 'Linares'], ['Conectividad', '4G/LTE'], ['Energía', 'Solar'], ['Últ. lectura', '19:50']] },
    { tipo: 'robot', c: [-71.5988, -35.8432], nombre: 'RBT·01', id: 'Patrulla robótica', estado: 'Patrullando',
      meta: [['Autonomía', '4 h'], ['Batería', '64 %'], ['Sensores', 'Cám + térmica'], ['Ruta', 'Perímetro N']] },
  ];

  // Plan de intercepción: puntos de corte y la unidad asignada a cada uno (ordenado por quién llega antes).
  var CORTES = [
    { c: [-71.5885, -35.8360], nombre: 'Av. Ibáñez', unidad: 'RBT·01', desde: [-71.5988, -35.8432], eta: '4 min', rol: 'Llega antes', nota: 'Cierra el eje norte' },
    { c: [-71.6015, -35.8375], nombre: 'Ruta 5 Sur', unidad: 'U·2', desde: [-71.6060, -35.8720], eta: '6 min', rol: 'Cierra autopista', nota: 'Bloquea acceso a la Panamericana' },
    { c: [-71.5825, -35.8430], nombre: 'Salida oriente', unidad: 'U·3', desde: [-71.5908, -35.8512], eta: '7 min', rol: 'Tapa escape', nota: 'Única salida por el oriente' },
  ];
  var ZONA = [-71.5905, -35.8388]; // centro del anillo de contención

  var activo = false, markers = [], cardEl = null, planEl = null, dronEl = null;
  var DRON_ALT = 120;
  function mapa() { return window.__nexusMapa || null; }

  function anillo(center, km, n) {
    n = n || 64; var coords = [], dLat = km / 111, dLng = km / (111 * Math.cos(center[1] * Math.PI / 180));
    for (var i = 0; i <= n; i++) { var a = (i / n) * 2 * Math.PI; coords.push([center[0] + dLng * Math.cos(a), center[1] + dLat * Math.sin(a)]); }
    return coords;
  }
  function fc(f) { return { type: 'FeatureCollection', features: f }; }
  function linea(c, p) { return { type: 'Feature', properties: p || {}, geometry: { type: 'LineString', coordinates: c } }; }
  function punto(c, p) { return { type: 'Feature', properties: p || {}, geometry: { type: 'Point', coordinates: c } }; }

  function marcador(cls, html, c) {
    var el = document.createElement('div'); el.className = cls; if (html) el.innerHTML = html;
    var m = new window.maplibregl.Marker({ element: el }).setLngLat(c).addTo(mapa()); markers.push(m); return el;
  }

  function abrirFicha(a) {
    cerrarFicha();
    var card = document.createElement('div'); card.className = 'tac-card t-' + a.tipo;
    var avat = (a.inic ? '<span>' + a.inic + '</span>' : ICONS[a.tipo]);
    var rows = a.meta.map(function (m) { return '<div class="rw"><div class="k">' + m[0] + '</div><div class="v">' + m[1] + '</div></div>'; }).join('');
    card.innerHTML = '<div class="cl">' + ICONS.x + '</div>'
      + '<div class="hd"><span class="av">' + avat + '</span><div><div class="tp">' + TIPO_LBL[a.tipo] + '</div><div class="nm">' + a.nombre + '</div><div class="id">' + a.id + '</div></div></div>'
      + '<span class="st">' + a.estado + '</span>'
      + '<div class="rows">' + rows + '</div>'
      + '<div class="ft">Datos de demostración · toca otro activo o cierra</div>';
    card.querySelector('.cl').addEventListener('click', cerrarFicha);
    mapa().getContainer().appendChild(card); cardEl = card;
  }
  function cerrarFicha() { if (cardEl) { cardEl.remove(); cardEl = null; } }

  function panelPlan() {
    var filas = CORTES.map(function (p, i) {
      return '<div class="pl-row"><span class="pl-n">' + (i + 1) + '</span>'
        + '<div class="pl-b"><div class="pl-u">' + p.unidad + ' → ' + p.nombre + '</div>'
        + '<div class="pl-m">' + p.eta + ' · ' + p.rol + '</div></div></div>';
    }).join('');
    var card = document.createElement('div'); card.className = 'tac-plan';
    card.innerHTML = '<div class="pl-h">◆ Plan de intercepción</div>'
      + '<div class="pl-s">Objetivo <b>PXTV·61</b> · N 018° · 82 km/h</div>'
      + filas
      + '<div class="pl-ft">No perseguir: cerrar salidas y converger sobre el objetivo.</div>';
    mapa().getContainer().appendChild(card); planEl = card;
  }
  function cerrarPlan() { if (planEl) { planEl.remove(); planEl = null; } }

  // ----- Comando de rutas del dron (plan de misión; el vuelo real se conecta por el gateway) -----
  var DCMD_IC = {
    punto: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6-7-11a7 7 0 1114 0c0 5-7 11-7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',
    orbita: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="9" ry="4.2"/><circle cx="12" cy="12" r="2"/></svg>',
    perim: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2"/><circle cx="12" cy="12" r="1.6"/></svg>',
    dron: ICONS.dron,
  };
  function limpiarMision() {
    var map = mapa(); if (!map) return;
    ['tac-mis-line', 'tac-mis-wp'].forEach(function (id) { if (map.getLayer(id)) map.removeLayer(id); });
    if (map.getSource('tac-mis')) map.removeSource('tac-mis');
  }
  function dibujarMision(coordsLinea, waypoints) {
    var map = mapa(); limpiarMision();
    map.addSource('tac-mis', { type: 'geojson', data: fc([linea(coordsLinea)].concat(waypoints.map(function (w) { return punto(w); }))) });
    map.addLayer({ id: 'tac-mis-line', type: 'line', source: 'tac-mis', filter: ['==', '$type', 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#35C9BD', 'line-width': 2, 'line-dasharray': [2, 1.4], 'line-opacity': 0.9 } });
    map.addLayer({ id: 'tac-mis-wp', type: 'circle', source: 'tac-mis', filter: ['==', '$type', 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#0A0F16', 'circle-stroke-color': '#35C9BD', 'circle-stroke-width': 1.8 } });
  }
  function planDron(titulo, rows) {
    if (!dronEl) return;
    var cont = dronEl.querySelector('.dcmd-plan');
    var html = '<div class="ttl">' + titulo + '</div>'
      + rows.map(function (r) { return '<div class="rw"><span class="k">' + r[0] + '</span><span class="v">' + r[1] + '</span></div>'; }).join('')
      + '<span class="st">Plan de misión listo. Pendiente de autorización del piloto (DGAC).</span>';
    cont.innerHTML = html; cont.classList.add('show');
    dronEl.querySelectorAll('.dcmd-b').forEach(function (b) { b.classList.toggle('on', b.dataset.cmd === titulo); });
  }
  function misionOrbita() {
    var orb = anillo(LOCK, 0.3, 24);
    dibujarMision([DRON].concat(orb), [orb[0], orb[6], orb[12], orb[18]]);
    planDron('Orbitar objetivo', [['Objetivo', 'PXTV·61'], ['Radio', '300 m'], ['Altitud', DRON_ALT + ' m'], ['Acción', 'Cámara al objetivo'], ['Ciclo', '~2 min']]);
  }
  function misionPunto() {
    var dest = [-71.5885, -35.8360];
    dibujarMision([DRON, dest], [dest]);
    planDron('Ir a punto', [['Destino', 'Av. Ibáñez (corte)'], ['Altitud', DRON_ALT + ' m'], ['Acción', 'Observación'], ['Distancia', '~0.9 km'], ['ETA', '~1 min']]);
  }
  function misionPerimetro() {
    var loop = anillo(ZONA, 0.6, 20);
    dibujarMision([DRON].concat(loop), [loop[0], loop[5], loop[10], loop[15]]);
    planDron('Patrullar perímetro N', [['Zona', 'Perímetro norte'], ['Altitud', (DRON_ALT + 10) + ' m'], ['Acción', 'Patrulla autónoma'], ['Ciclo', '~8 min']]);
  }
  function panelDron() {
    var card = document.createElement('div'); card.className = 'tac-dcmd';
    card.innerHTML = '<div class="h">' + DCMD_IC.dron + 'COMANDO DE DRON · DRN·01</div>'
      + '<div class="btns">'
      + '<button class="dcmd-b" data-cmd="Ir a punto">' + DCMD_IC.punto + 'Ir a punto</button>'
      + '<button class="dcmd-b" data-cmd="Orbitar objetivo">' + DCMD_IC.orbita + 'Orbitar objetivo</button>'
      + '<button class="dcmd-b" data-cmd="Patrullar perímetro N">' + DCMD_IC.perim + 'Patrullar perímetro</button>'
      + '</div><div class="dcmd-plan"></div>';
    var bs = card.querySelectorAll('.dcmd-b');
    bs[0].addEventListener('click', misionPunto);
    bs[1].addEventListener('click', misionOrbita);
    bs[2].addEventListener('click', misionPerimetro);
    mapa().getContainer().appendChild(card); dronEl = card;
  }
  function cerrarDron() { limpiarMision(); if (dronEl) { dronEl.remove(); dronEl = null; } }

  function agregarCapas() {
    var map = mapa(); if (!map || map.getSource('tac-ruta')) return;

    map.addSource('tac-anillos', { type: 'geojson', data: fc([linea(anillo(DRON, 0.6)), linea(anillo(DRON, 1.2))]) });
    map.addLayer({ id: 'tac-anillos', type: 'line', source: 'tac-anillos', paint: { 'line-color': '#35C9BD', 'line-width': 1, 'line-opacity': 0.22 } });

    // Anillo de contención sobre la zona de intercepción
    map.addSource('tac-cont', { type: 'geojson', data: fc([linea(anillo(ZONA, 0.95))]) });
    map.addLayer({ id: 'tac-cont', type: 'line', source: 'tac-cont', paint: { 'line-color': '#F5444F', 'line-width': 1.4, 'line-dasharray': [3, 2], 'line-opacity': 0.5 } });

    map.addSource('tac-ruta', { type: 'geojson', data: fc([linea(RUTA_REAL, { seg: 'real' }), linea(RUTA_PRED, { seg: 'pred' })]) });
    map.addLayer({ id: 'tac-ruta-real', type: 'line', source: 'tac-ruta', filter: ['==', ['get', 'seg'], 'real'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#E8A63A', 'line-width': 3 } });
    map.addLayer({ id: 'tac-ruta-pred', type: 'line', source: 'tac-ruta', filter: ['==', ['get', 'seg'], 'pred'], paint: { 'line-color': '#E8A63A', 'line-width': 2, 'line-opacity': 0.6, 'line-dasharray': [2, 2] } });

    // Vectores de despliegue: cada unidad hacia su punto de corte
    map.addSource('tac-desp', { type: 'geojson', data: fc(CORTES.map(function (p) { return linea([p.desde, p.c]); })) });
    map.addLayer({ id: 'tac-desp', type: 'line', source: 'tac-desp', paint: { 'line-color': '#37A0E0', 'line-width': 1.6, 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.75 } });

    map.addSource('tac-pings', { type: 'geojson', data: fc(PINGS.map(function (p) { return punto(p.c); })) });
    map.addLayer({ id: 'tac-pings', type: 'circle', source: 'tac-pings', paint: { 'circle-radius': 4, 'circle-color': '#0A0F16', 'circle-stroke-color': '#E8A63A', 'circle-stroke-width': 1.5 } });

    // Objetivo (hostil) — no es un activo propio
    var lock = marcador('tac-lock', '<span class="tac-lock-dot"></span><span class="tac-lock-lbl">OBJETIVO · LOCK<br>PXTV·61 · 82 km/h</span>', LOCK);
    lock.addEventListener('click', function (e) { e.stopPropagation(); });

    // Puntos de corte (choke points)
    CORTES.forEach(function (p) {
      var el = marcador('tac-corte', '<span class="cr-ic">' + ICONS.x + '</span><span class="cr-lbl">CORTE · ' + p.nombre + '</span>', p.c);
      el.addEventListener('click', function (e) { e.stopPropagation(); });
    });
    PINGS.forEach(function (p) { marcador('tac-ping-t', p.t, p.c); });

    // Activos propios tipados, con ficha al tocar
    ASSETS.forEach(function (a) {
      var el = marcador('tac-mk t-' + a.tipo, '<span class="ic">' + ICONS[a.tipo] + '</span><span class="nm">' + a.nombre + '</span>', a.c);
      el.addEventListener('click', function (e) { e.stopPropagation(); abrirFicha(a); });
    });

    panelPlan();
    panelDron();
    map.on('click', cerrarFicha);
  }

  function quitarCapas() {
    var map = mapa();
    markers.forEach(function (m) { m.remove(); }); markers = [];
    cerrarFicha(); cerrarPlan(); cerrarDron();
    if (!map) return;
    ['tac-ruta-real', 'tac-ruta-pred', 'tac-pings', 'tac-anillos', 'tac-cont', 'tac-desp'].forEach(function (id) { if (map.getLayer(id)) map.removeLayer(id); });
    ['tac-ruta', 'tac-pings', 'tac-anillos', 'tac-cont', 'tac-desp'].forEach(function (id) { if (map.getSource(id)) map.removeSource(id); });
    if (map.off) map.off('click', cerrarFicha);
  }

  function activar() {
    var map = mapa(); if (!map) return;
    activo = true;
    map.flyTo({ center: [LINARES.lng, LINARES.lat], zoom: 13.6, pitch: 0, duration: 1200 });
    if (map.isStyleLoaded()) agregarCapas(); else map.once('idle', agregarCapas);
    var b = document.getElementById('mapa-tactico');
    if (b) { b.classList.add('btn-activo'); b.textContent = 'Salir de táctica'; }
  }
  function desactivar() {
    activo = false; quitarCapas();
    var b = document.getElementById('mapa-tactico');
    if (b) { b.classList.remove('btn-activo'); b.textContent = 'Vista táctica'; }
  }

  function init() {
    var b = document.getElementById('mapa-tactico');
    if (!b) return;
    b.addEventListener('click', function () { activo ? desactivar() : activar(); });
    var map = mapa();
    if (map && map.on) map.on('style.load', function () { if (activo) { markers = []; cardEl = null; planEl = null; dronEl = null; agregarCapas(); } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
