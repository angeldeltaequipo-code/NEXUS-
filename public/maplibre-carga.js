// Carga el motor de mapas (MapLibre 6, módulo ES servido desde este mismo servidor)
import * as maplibregl from '/vendor/maplibre/maplibre-gl.mjs';

window.maplibregl = maplibregl;
window.dispatchEvent(new Event('maplibre-listo'));
