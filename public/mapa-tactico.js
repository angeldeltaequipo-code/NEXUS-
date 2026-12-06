/* NEXUS — Capa táctica sobre el mapa real (MapLibre).
   Dibuja el escenario de seguimiento (ruta con pings, tramo predicho, bloqueo de
   objetivo, dron y unidades) encima del mapa que ya existe (window.__nexusMapa),
   sin crear un segundo mapa. Aditivo y reversible. Datos de demostración. CSP-safe. */
(function () {
  var LINARES = { lng: -71.5936, lat: -35.8466 };
  var LOCK = [-71.5940, -35.8480];
  var DRON = [-71.5890, -35.8402];

  // Escenario (coordenadas plausibles sobre Linares; demostración).
  var RUTA_REAL = [[-71.6012, -35.8822], [-71.5982, -35.8651], [-71.5962, -35.8560], LOCK];
  var RUTA_PRED = [LOCK, DRON];
  var PINGS = [
    { c: [-71.6012, -35.8822], t: '19:44' },
    { c: [-71.5962, -35.8560], t: '19:50' },
  ];
  var UNIDADES = [
    { c: [-71.6060, -35.8720], id: 'U·2', cls: 'tac-u-ruta' },
    { c: [-71.5908, -35.8512], id: 'U·3', cls: 'tac-u-sitio' },
  ];

  var activo = false;
  var markers = [];

  function mapa() { return window.__nexusMapa || null; }

  function anilloPoligono(center, km, n) {
    n = n || 64;
    var coords = [], dLat = km / 111, dLng = km / (111 * Math.cos(center[1] * Math.PI / 180));
    for (var i = 0; i <= n; i++) {
      var a = (i / n) * 2 * Math.PI;
      coords.push([center[0] + dLng * Math.cos(a), center[1] + dLat * Math.sin(a)]);
    }
    return coords;
  }

  function fc(features) { return { type: 'FeatureCollection', features: features }; }
  function linea(coords, props) { return { type: 'Feature', properties: props || {}, geometry: { type: 'LineString', coordinates: coords } }; }
  function punto(c, props) { return { type: 'Feature', properties: props || {}, geometry: { type: 'Point', coordinates: c } }; }

  function marcador(cls, html, c) {
    var el = document.createElement('div');
    el.className = cls;
    if (html) el.innerHTML = html;
    var m = new window.maplibregl.Marker({ element: el }).setLngLat(c).addTo(mapa());
    markers.push(m);
    return m;
  }

  function agregarCapas() {
    var map = mapa();
    if (!map || map.getSource('tac-ruta')) return;

    map.addSource('tac-anillos', { type: 'geojson', data: fc([
      linea(anilloPoligono(DRON, 0.6)), linea(anilloPoligono(DRON, 1.2)), linea(anilloPoligono(DRON, 1.8)),
    ]) });
    map.addLayer({ id: 'tac-anillos', type: 'line', source: 'tac-anillos',
      paint: { 'line-color': '#35C9BD', 'line-width': 1, 'line-opacity': 0.25 } });

    map.addSource('tac-ruta', { type: 'geojson', data: fc([
      linea(RUTA_REAL, { seg: 'real' }), linea(RUTA_PRED, { seg: 'pred' }),
    ]) });
    map.addLayer({ id: 'tac-ruta-real', type: 'line', source: 'tac-ruta', filter: ['==', ['get', 'seg'], 'real'],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#E8A63A', 'line-width': 3 } });
    map.addLayer({ id: 'tac-ruta-pred', type: 'line', source: 'tac-ruta', filter: ['==', ['get', 'seg'], 'pred'],
      paint: { 'line-color': '#E8A63A', 'line-width': 2, 'line-opacity': 0.6, 'line-dasharray': [2, 2] } });

    map.addSource('tac-pings', { type: 'geojson', data: fc(PINGS.map(function (p) { return punto(p.c, { t: p.t }); })) });
    map.addLayer({ id: 'tac-pings', type: 'circle', source: 'tac-pings',
      paint: { 'circle-radius': 4, 'circle-color': '#0A0F16', 'circle-stroke-color': '#E8A63A', 'circle-stroke-width': 1.5 } });

    // Marcadores HTML (incluyen las horas de los pings, sin depender de glyphs del estilo)
    PINGS.forEach(function (p) { marcador('tac-ping-t', p.t, p.c); });
    marcador('tac-lock', '<span class="tac-lock-dot"></span><span class="tac-lock-lbl">OBJETIVO · LOCK<br>PXTV·61 · 82 km/h</span>', LOCK);
    marcador('tac-dron', '<span class="tac-dron-d"></span><span class="tac-lbl">DRN·01</span>', DRON);
    UNIDADES.forEach(function (u) { marcador('tac-unit ' + u.cls, '<span class="tac-unit-sq"></span><span class="tac-lbl">' + u.id + '</span>', u.c); });
  }

  function quitarCapas() {
    var map = mapa();
    markers.forEach(function (m) { m.remove(); });
    markers = [];
    if (!map) return;
    ['tac-ruta-real', 'tac-ruta-pred', 'tac-pings', 'tac-anillos'].forEach(function (id) { if (map.getLayer(id)) map.removeLayer(id); });
    ['tac-ruta', 'tac-pings', 'tac-anillos'].forEach(function (id) { if (map.getSource(id)) map.removeSource(id); });
  }

  function activar() {
    var map = mapa();
    if (!map) return;
    activo = true;
    map.flyTo({ center: [LINARES.lng, LINARES.lat], zoom: 13.4, pitch: 0, duration: 1200 });
    if (map.isStyleLoaded()) agregarCapas(); else map.once('idle', agregarCapas);
    var b = document.getElementById('mapa-tactico');
    if (b) { b.classList.add('btn-activo'); b.textContent = 'Salir de táctica'; }
  }
  function desactivar() {
    activo = false;
    quitarCapas();
    var b = document.getElementById('mapa-tactico');
    if (b) { b.classList.remove('btn-activo'); b.textContent = 'Vista táctica'; }
  }

  function init() {
    var b = document.getElementById('mapa-tactico');
    if (!b) return;
    b.addEventListener('click', function () { activo ? desactivar() : activar(); });
    // Si el estilo del mapa se recarga (3D/satélite) mientras está activo, re-dibuja.
    var map = mapa();
    if (map && map.on) map.on('style.load', function () { if (activo) { markers = []; agregarCapas(); } });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
