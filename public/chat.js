/* NEXUS Security — Chat de equipos (lado del centro de mando).
 *
 * Mensajería bidireccional entre el operador y las unidades en terreno, por
 * canal (general / patrullas / guardias / mando). Cifrado en tránsito (TLS) y
 * auditado; no es cifrado de extremo a extremo.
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

  var CANALES = [
    { id: 'general', lbl: 'General' },
    { id: 'patrullas', lbl: 'Patrullas' },
    { id: 'guardias', lbl: 'Guardias' },
    { id: 'mando', lbl: 'Mando' },
  ];
  var canal = 'general';
  var ultimoId = 0;
  var vistoPorCanal = {};   // id del último mensaje visto por canal (para el badge)

  function visible() { var s = $('tab-chat'); return s && !s.classList.contains('hidden'); }

  function pintarCanales() {
    var cont = $('chat-canales'); if (!cont) return;
    cont.innerHTML = CANALES.map(function (c) {
      return '<button type="button" class="chat-canal-btn ' + (c.id === canal ? 'activo' : '') + '" data-canal="' + c.id + '">' + esc(c.lbl) + '</button>';
    }).join('');
  }

  function pintarMensaje(m) {
    var ul = $('chat-mensajes'); if (!ul) return;
    var mio = m.autorTipo === 'operador';
    var li = document.createElement('li');
    li.className = 'chat-li ' + (mio ? 'mio' : 'otro') + ' ' + m.autorTipo;
    li.innerHTML = '<div class="chat-msg"><div class="chat-meta"><span class="au">' + esc(m.autor) + '</span><span>' + hora(m.ts) + '</span></div>' + esc(m.texto) + '</div>';
    ul.appendChild(li);
  }

  async function cargar(reinicio) {
    if (reinicio) { ultimoId = 0; var ul = $('chat-mensajes'); if (ul) ul.innerHTML = ''; }
    try {
      var msgs = await api('/api/chat/mensajes?canal=' + encodeURIComponent(canal) + '&desde=' + ultimoId);
      if (msgs && msgs.length) {
        var ul = $('chat-mensajes');
        var cerca = ul ? (ul.scrollTop + ul.clientHeight > ul.scrollHeight - 60) : true;
        msgs.forEach(function (m) { pintarMensaje(m); ultimoId = Math.max(ultimoId, m.id); });
        if (ul && cerca) ul.scrollTop = ul.scrollHeight;
      }
      var ul2 = $('chat-mensajes');
      $('chat-vacio').classList.toggle('hidden', !!(ul2 && ul2.children.length));
    } catch (e) { /* reintenta en el próximo ciclo */ }
  }

  async function enviar(ev) {
    ev.preventDefault();
    var inp = $('chat-texto'); var texto = (inp.value || '').trim();
    if (!texto) return;
    inp.value = '';
    try { await api('/api/chat/mensajes', { method: 'POST', body: { canal: canal, texto: texto } }); await cargar(false); }
    catch (e) { inp.value = texto; }
  }

  function init() {
    if (!$('tab-chat')) return;
    pintarCanales();
    $('chat-canales').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-canal]'); if (!b) return;
      canal = b.getAttribute('data-canal'); pintarCanales(); cargar(true);
    });
    $('chat-form').addEventListener('submit', enviar);
    // Carga al abrir la pestaña y refresco periódico
    document.getElementById('tabs').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-tab="chat"]'); if (b) setTimeout(function () { cargar(true); }, 50);
    });
    setInterval(function () { if (!document.hidden && visible()) cargar(false); }, 4000);
    if (visible()) cargar(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
