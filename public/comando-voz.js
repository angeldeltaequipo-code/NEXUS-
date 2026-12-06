/* NEXUS Security — Centro de comando de voz.
 *
 * El operador habla por el micrófono (o escribe) y la orden se transmite a las
 * unidades en terreno; el audífono de cada equipo la reproduce. Cada
 * transmisión queda en bitácora (POST /api/comando/voz) y muestra cuántas
 * unidades acusaron recibo.
 *
 * El micrófono usa reconocimiento de voz del navegador (Web Speech) para pasar
 * lo hablado a texto; si no está disponible, se escribe la orden.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function hora(iso) {
    try { return new Date(iso).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }); }
    catch (e) { return ''; }
  }
  async function api(path, opts) {
    opts = opts || {};
    var o = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
    if (opts.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
    var r = await fetch(path, o);
    var j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error((j && j.error) || ('Error ' + r.status));
    return j;
  }

  var DEST_LBL = { todos: 'Todas las unidades', 'tipo:patrulla': 'Patrullas', 'tipo:guardia': 'Guardias',
    'tipo:brigada': 'Brigadas', 'tipo:bomberos': 'Bomberos', 'tipo:rescate': 'Rescate' };

  async function cargarLog() {
    try {
      var filas = await api('/api/comando/voz');
      var ul = $('cv-log'); if (!ul) return;
      $('cv-log-vacio').classList.toggle('hidden', filas.length > 0);
      ul.innerHTML = filas.map(function (o) {
        return '<li><div class="cv-txt"><div' + (o.prioridad === 'urgente' ? ' class="cv-urg"' : '') + '>' + esc(o.texto) + '</div>'
          + '<div class="cv-meta">' + hora(o.ts) + ' · ' + esc(o.emisor) + ' · ' + esc(DEST_LBL[o.destino] || o.destino)
          + (o.prioridad === 'urgente' ? ' · URGENTE' : '') + '</div></div>'
          + '<span class="cv-ack" title="Unidades que acusaron recibo">' + o.acuses + ' ✓</span></li>';
      }).join('');
    } catch (e) { /* el panel puede no estar visible aún */ }
  }

  async function transmitir() {
    var texto = ($('cv-texto').value || '').trim();
    if (!texto) { $('cv-texto').focus(); return; }
    var destino = $('cv-destino').value;
    var prioridad = $('cv-prioridad').value;
    $('cv-estado').textContent = 'Transmitiendo…';
    try {
      await api('/api/comando/voz', { method: 'POST', body: { texto: texto, destino: destino, prioridad: prioridad } });
      $('cv-texto').value = '';
      $('cv-estado').textContent = 'Transmitido a ' + (DEST_LBL[destino] || destino) + '.';
      cargarLog();
      setTimeout(function () { if ($('cv-estado')) $('cv-estado').textContent = ''; }, 4000);
    } catch (e) { $('cv-estado').textContent = 'No se pudo transmitir: ' + e.message; }
  }

  // Micrófono → texto (push-to-talk): mantener presionado para dictar.
  function montarPTT() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var btn = $('cv-ptt'); var lbl = $('cv-ptt-lbl'); if (!btn) return;
    if (!SR) { lbl.textContent = 'Dictado no disponible: escriba la orden'; btn.addEventListener('click', function () { $('cv-texto').focus(); }); return; }
    var rec = new SR(); rec.lang = 'es-CL'; rec.interimResults = true; rec.continuous = true;
    var base = '', activo = false;
    rec.onresult = function (e) {
      var txt = '';
      for (var i = e.resultIndex; i < e.results.length; i++) txt += e.results[i][0].transcript;
      $('cv-texto').value = (base + ' ' + txt).trim();
    };
    rec.onend = function () { activo = false; btn.classList.remove('hot'); lbl.textContent = 'Mantener para hablar'; base = ($('cv-texto').value || '').trim(); };
    rec.onerror = function () { activo = false; btn.classList.remove('hot'); lbl.textContent = 'Mantener para hablar'; };
    var iniciar = function (ev) { ev.preventDefault(); if (activo) return; base = ($('cv-texto').value || '').trim(); try { rec.start(); activo = true; btn.classList.add('hot'); lbl.textContent = 'Hablando… suelte para terminar'; } catch (e) {} };
    var detener = function () { if (!activo) return; try { rec.stop(); } catch (e) {} };
    btn.addEventListener('mousedown', iniciar);
    btn.addEventListener('touchstart', iniciar, { passive: false });
    window.addEventListener('mouseup', detener);
    btn.addEventListener('touchend', detener);
  }

  function init() {
    if (!$('comando-voz')) return;
    montarPTT();
    $('cv-transmitir').addEventListener('click', transmitir);
    cargarLog();
    setInterval(function () { if (!document.hidden && $('comando-voz') && $('comando-voz').offsetParent !== null) cargarLog(); }, 9000);
    // ATENEA puede transmitir también
    window.NexusComando = { transmitir: function (texto, destino, prioridad) {
      return api('/api/comando/voz', { method: 'POST', body: { texto: texto, destino: destino || 'todos', prioridad: prioridad || 'normal' } }).then(cargarLog);
    } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
