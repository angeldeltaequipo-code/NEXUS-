const test = require('node:test');
const assert = require('node:assert');
const geo = require('../lib/geo');

// Santiago y Antofagasta: ~1090 km, imposible de recorrer en 2 h.
const SANTIAGO = { lat: -33.45, lng: -70.66 };
const ANTOFAGASTA = { lat: -23.65, lng: -70.40 };

test('coordValida acepta territorio chileno y rechaza el resto', () => {
  assert.equal(geo.coordValida(-33.45, -70.66), true);   // Santiago
  assert.equal(geo.coordValida(-27.11, -109.36), true);  // Isla de Pascua
  assert.equal(geo.coordValida(40.71, -74.0), false);    // Nueva York
  assert.equal(geo.coordValida(NaN, -70.66), false);
  assert.equal(geo.coordValida(-33.45, 'x'), false);
});

test('evaluarClonacion detecta misma patente demasiado lejos en poco tiempo', () => {
  const r = geo.evaluarClonacion(
    { ...SANTIAGO, timestamp: '2026-12-07T10:00:00Z' },
    { ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' },
  );
  assert.ok(r, 'debería alarmar');
  assert.ok(r.kmh > geo.VEL_MAX_KMH);
  assert.ok(r.km > 1000);
  assert.equal(r.minutos, 120);
});

test('evaluarClonacion NO alarma cuando la velocidad es alcanzable', () => {
  // Misma distancia pero con 6 h (justo en la ventana): velocidad razonable.
  const r = geo.evaluarClonacion(
    { ...SANTIAGO, timestamp: '2026-12-07T06:00:00Z' },
    { ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' },
  );
  assert.equal(r, null);
});

test('evaluarClonacion NO alarma con timestamps inválidos (conservador)', () => {
  // Antes: un timestamp corrupto producía una falsa clonación con valores NaN.
  assert.equal(geo.evaluarClonacion(
    { ...SANTIAGO, timestamp: 'no-es-fecha' },
    { ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' },
  ), null);
  assert.equal(geo.evaluarClonacion(
    { ...SANTIAGO, timestamp: '2026-12-07T10:00:00Z' },
    { ...ANTOFAGASTA, timestamp: undefined },
  ), null);
  assert.equal(geo.evaluarClonacion(null, { ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' }), null);
});

test('segmentosRuta marca imposible un salto real demasiado veloz', () => {
  const seg = geo.segmentosRuta([
    { id: 1, ...SANTIAGO, timestamp: '2026-12-07T10:00:00Z' },
    { id: 2, ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' },
  ]);
  assert.equal(seg.length, 1);
  assert.equal(seg[0].imposible, true);
  assert.equal(seg[0].desde, 1);
  assert.equal(seg[0].hasta, 2);
});

test('segmentosRuta NUNCA marca imposible sin tiempos válidos', () => {
  // Timestamp corrupto: se informa la distancia, pero no se afirma imposibilidad.
  const seg = geo.segmentosRuta([
    { id: 1, ...SANTIAGO, timestamp: 'basura' },
    { id: 2, ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' },
  ]);
  assert.equal(seg.length, 1);
  assert.equal(seg[0].imposible, false);
  assert.equal(seg[0].minutos, null);
  assert.equal(seg[0].kmh, null);
  assert.ok(seg[0].km > 1000, 'la distancia sí se calcula');
});

test('segmentosRuta omite puntos con coordenadas inválidas', () => {
  const seg = geo.segmentosRuta([
    { id: 1, lat: null, lng: null, timestamp: '2026-12-07T10:00:00Z' },
    { id: 2, ...ANTOFAGASTA, timestamp: '2026-12-07T12:00:00Z' },
  ]);
  assert.equal(seg.length, 0);
});
