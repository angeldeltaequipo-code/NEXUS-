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
    var inner = '<div class="chat-msg"><div class="chat-meta"><span class="au">' + esc(m.autor) + '</span><span>' + hora(m.ts) + '</span></div>' + esc(m.texto);
    if (m.lat != null && m.lng != null) {
      inner += '<br><button type="button" class="chat-ubic" data-lat="' + m.lat + '" data-lng="' + m.lng + '" data-quien="' + esc(m.autor) + '">'
        + '<svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 1114 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>'
        + 'Ver en el mapa</button>';
    }
    inner += '</div>';
    li.innerHTML = inner;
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

  // Ver en el mapa una ubicación recibida
  function verEnMapa(lat, lng, quien) {
    if (window.NexusUI && window.NexusUI.tab) window.NexusUI.tab('vivo');
    if (window.NexusMapa && window.NexusMapa.iniciar) {
      window.NexusMapa.iniciar().then(function () { window.NexusMapa.marcarPunto(Number(lat), Number(lng), quien); }).catch(function () {});
    }
  }

  // Compartir un punto: el operador lo elige en el mapa y se envía al canal
  async function compartirPunto() {
    if (!(window.NexusUI && window.NexusMapa && window.NexusMapa.elegirPunto)) return;
    window.NexusUI.tab('vivo');
    try {
      var pt = await window.NexusMapa.elegirPunto();
      var nota = prompt('Nota para el punto (opcional):', 'Punto de reunión') || '';
      await api('/api/chat/mensajes', { method: 'POST', body: { canal: canal, texto: nota || '📍 Punto compartido', lat: pt.lat, lng: pt.lng } });
      window.NexusMapa.marcarPunto(pt.lat, pt.lng, 'Punto compartido');
      window.NexusUI.tab('chat');
      cargar(false);
    } catch (e) { /* cancelado */ }
  }

  function init() {
    if (!$('tab-chat')) return;
    pintarCanales();
    $('chat-canales').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-canal]'); if (!b) return;
      canal = b.getAttribute('data-canal'); pintarCanales(); cargar(true);
    });
    $('chat-form').addEventListener('submit', enviar);
    var ubicBtn = $('chat-ubic-btn'); if (ubicBtn) ubicBtn.addEventListener('click', compartirPunto);
    $('chat-mensajes').addEventListener('click', function (ev) {
      var b = ev.target.closest('.chat-ubic'); if (!b) return;
      verEnMapa(b.getAttribute('data-lat'), b.getAttribute('data-lng'), b.getAttribute('data-quien'));
    });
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
