#!/usr/bin/env node
/**
 * Genera public/mapa/chile.geojson: contorno de Chile y países vecinos
 * (Natural Earth 1:50m, dominio público, vía world-atlas). Es el mapa de
 * respaldo cuando el centro de monitoreo no tiene internet.
 *   npm run build:mapa
 */
const fs = require('fs');
const path = require('path');
const topojson = require('topojson-client');
const mundo = require('world-atlas/countries-50m.json');

const NOMBRES = { Chile: 'chile', Argentina: 'vecino', Peru: 'vecino', Bolivia: 'vecino' };
const redondear = (c) => (typeof c[0] === 'number' ? [+c[0].toFixed(3), +c[1].toFixed(3)] : c.map(redondear));

const features = topojson.feature(mundo, mundo.objects.countries).features
  .filter((f) => NOMBRES[f.properties.name])
  .map((f) => ({
    type: 'Feature',
    properties: { nombre: f.properties.name, tipo: NOMBRES[f.properties.name] },
    geometry: { type: f.geometry.type, coordinates: redondear(f.geometry.coordinates) },
  }));

const dir = path.join(__dirname, '..', 'public', 'mapa');
fs.mkdirSync(dir, { recursive: true });
const destino = path.join(dir, 'chile.geojson');
fs.writeFileSync(destino, JSON.stringify({ type: 'FeatureCollection', features }));
console.log(`Mapa de respaldo: ${destino} (${(fs.statSync(destino).size / 1024).toFixed(0)} KB)`);
