/* NEXUS Security — Conexión de drones (conector / "MCP" de la flota).
 *
 * Panel visible que explica y arma el enlace de un dron a NEXUS. No pilota el
 * dron: trae su VIDEO y su TELEMETRÍA y corre la detección (calor humano,
 * vehículos, fuego). El vuelo lo manda el piloto al mando (DGAC). El enlace se
 * hace con el puente edge/dron_puente.py, que corre en la estación del dron y
 * habla el protocolo del fabricante en el lugar; a NEXUS solo le llegan datos.
 *
 * Todo es construcción de texto en el cliente: no maneja ni guarda claves. La
 * clave (nxd_...) la emite un administrador en "Registrar dron".
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // Protocolos de enlace. `fuente` = de dónde sale el video; `tele` = de dónde la
  // telemetría (posición/altura/rumbo); `nota` = qué hace el puente con ese fabricante.
  var PROTOCOLOS = {
    puente: {
      nombre: 'Puente NEXUS (universal)',
      detalle: 'Corre en la estación del dron (notebook del piloto o mini PC a bordo). Lee el video y la telemetría ahí mismo y los envía cifrados a NEXUS. Sirve para cualquier dron.',
      fuente: 'rtsp://192.168.1.20:8554/termica',
      tele: '--telemetria /ruta/telemetria.json',
      teleNota: 'La app del control (DJI MSDK, MAVLink, etc.) escribe lat/lng/altitud/rumbo/batería en ese JSON.',
    },
    dji: {
      nombre: 'DJI (Cloud API / Dock)',
      detalle: 'Para flotas DJI con Dock o la Cloud API. La app DJI MSDK publica la telemetría en el JSON y entrega el RTSP del control; el puente los reenvía a NEXUS.',
      fuente: 'rtsp://192.168.2.1:8554/live',
      tele: '--telemetria /ruta/dji_msdk.json',
      teleNota: 'DJI MSDK/Dock escribe la telemetría en dji_msdk.json. Vuelo autónomo del Dock: lo manda DJI FlightHub con piloto responsable, no NEXUS.',
    },
    mavlink: {
      nombre: 'MAVLink (ArduPilot / PX4)',
      detalle: 'Para autopilotos ArduPilot o PX4. Un puente MAVSDK vuelca la telemetría al JSON; el video sale por el RTSP del enlace de datos.',
      fuente: 'rtsp://10.0.0.1:8554/cam',
      tele: '--telemetria /ruta/mavlink.json',
      teleNota: 'mavsdk escucha el stream MAVLink (udp://:14540) y escribe lat/lng/alt/rumbo en mavlink.json.',
    },
    rtsp: {
      nombre: 'ONVIF / RTSP (solo video)',
      detalle: 'Cuando solo hay cámara (dron sin telemetría abierta, o cámara fija ONVIF). Se entrega el RTSP y una posición fija; NEXUS detecta sobre el video.',
      fuente: 'rtsp://usuario:clave@192.168.1.30:554/stream1',
      tele: '--lat -35.8466 --lng -71.5996 --alt 120',
      teleNota: 'Sin telemetría en vivo se fija la posición del dron/cámara con --lat/--lng/--alt.',
    },
  };

  var SERVIDOR = location.origin.replace(/^http:\/\/localhost.*/, 'https://demo.nexuslpr.com');

  function comando(proto, id) {
    var p = PROTOCOLOS[proto] || PROTOCOLOS.puente;
    var clave = 'nxd_' + (id ? id.toLowerCase().replace(/[^a-z0-9]/g, '') : 'XXXXXXXX');
    return 'python dron_puente.py \\\n'
      + '  --url ' + SERVIDOR + ' \\\n'
      + '  --api-key ' + clave + ' \\\n'
      + '  --fuente ' + p.fuente + ' \\\n'
      + '  ' + p.tele;
  }

  function pintar() {
    var cont = $('enlace-dron');
    if (!cont) return;
    var proto = cont.getAttribute('data-proto') || 'puente';
    var id = ($('enlace-id') && $('enlace-id').value.trim()) || '';
    var p = PROTOCOLOS[proto];

    // Chips de protocolo
    $('enlace-protos').innerHTML = Object.keys(PROTOCOLOS).map(function (k) {
      return '<button type="button" class="btn-mini ' + (k === proto ? 'btn-activo' : '') + '" data-proto="' + k + '">'
        + esc(PROTOCOLOS[k].nombre) + '</button>';
    }).join('');

    $('enlace-detalle').textContent = p.detalle;
    $('enlace-tele-nota').textContent = p.teleNota;
    $('enlace-cmd').textContent = comando(proto, id);
  }

  function init() {
    var cont = $('enlace-dron');
    if (!cont) return;

    cont.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-proto]');
      if (b) { cont.setAttribute('data-proto', b.getAttribute('data-proto')); pintar(); return; }
      if (ev.target.id === 'enlace-copiar') {
        var txt = $('enlace-cmd').textContent;
        if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () {
          ev.target.textContent = 'Copiado';
          setTimeout(function () { ev.target.textContent = 'Copiar comando'; }, 1500);
        }).catch(function () { /* el navegador puede bloquear el portapapeles */ });
      }
    });
    var idInput = $('enlace-id');
    if (idInput) idInput.addEventListener('input', pintar);

    pintar();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
