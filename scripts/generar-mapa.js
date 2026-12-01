#!/usr/bin/env node
/**
 * Genera public/chile-mapa.json: contorno de Chile continental (Natural Earth
 * 1:50m vía world-atlas) proyectado a coordenadas planas, para dibujar el mapa
 * sin internet ni servicios de mapas externos.
 *   npm run build:mapa
 */
const fs = require('fs');
const path = require('path');
const topojson = require('topojson-client');
const mundo = require('world-atlas/countries-50m.json');

const LAT_REF = -36;                       // latitud de referencia (centro de Chile)
const K = 100;                             // unidades por grado
const COS = Math.cos((LAT_REF * Math.PI) / 180);
const proyectar = ([lng, lat]) => [+((lng + 76) * COS * K).toFixed(1), +((-17 - lat) * K).toFixed(1)];

const paises = topojson.feature(mundo, mundo.objects.countries).features;
const chile = paises.find((f) => f.properties.name === 'Chile');
const vecinos = ['Argentina', 'Peru', 'Bolivia'].map((n) => paises.find((f) => f.properties.name === n));

const aPath = (geom, filtro = () => true) => {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  return polys.filter((p) => filtro(p[0])).map((p) => p.map((anillo) =>
    'M' + anillo.map((c) => proyectar(c).join(',')).join('L') + 'Z').join('')).join('');
};
// Solo continente y archipiélagos cercanos (Isla de Pascua y Juan Fernández quedan fuera del lienzo)
const continental = (anillo) => anillo.every(([lng]) => lng > -77);

const salida = {
  fuente: 'Natural Earth 1:50m (dominio público) vía world-atlas',
  proyeccion: { latRef: LAT_REF, k: K, lng0: -76, lat0: -17 },
  chile: aPath(chile.geometry, continental),
  vecinos: vecinos.map((v) => aPath(v.geometry)).join(''),
  limites: { xMin: 0, xMax: Math.ceil((10.5) * COS * K), yMin: 0, yMax: Math.ceil(39.5 * K) },
};
const destino = path.join(__dirname, '..', 'public', 'chile-mapa.json');
fs.writeFileSync(destino, JSON.stringify(salida));
console.log(`Mapa generado: ${destino} (${(fs.statSync(destino).size / 1024).toFixed(0)} KB)`);
