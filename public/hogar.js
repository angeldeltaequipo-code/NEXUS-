/* NEXUS Security — NEXUS Hogar (clientes residenciales).
 *
 * Flujo de venta: interesado → agendado → instalado. Al instalar se registran las
 * cámaras, corre la garantía y se crea el link privado del panel del cliente.
 * El video no pasa por NEXUS: el cliente lo ve en la app del fabricante.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function aviso(msg, tipo) { if (typeof toast === 'function') toast(msg, tipo); }
  async function pedir(ruta, metodo, body) {
    var r = await fetch(ruta, { method: metodo || 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { location.href = '/login.html'; throw new Error('Sesión expirada'); }
    var j = (r.headers.get('content-type') || '').indexOf('json') >= 0 ? await r.json() : null;
    if (!r.ok) throw new Error((j && j.error) || ('Error ' + r.status));
    return j;
  }
  var pesos = function (n) { return '$' + Number(n || 0).toLocaleString('es-CL'); };
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function fecha(f) { if (!f) return ''; var p = f.split('-'); return Number(p[2]) + ' ' + MESES[Number(p[1]) - 1] + ' ' + p[0]; }
  function fono(t) { return '+56 9 ' + t.slice(3, 7) + ' ' + t.slice(7); }
  function hoy() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  var plan = 1;
  var config = null;
  var links = {};       // id → clave recién generada (solo se muestra en esta sesión)
  var confirmar = {};   // "accion:id" → esperando segundo clic

  var ETIQUETA = { interesado: ['badge-precaucion', 'Interesado'], agendado: ['badge-gris', 'Agendado'], instalado: ['badge-ok', 'Instalado'], descartado: ['badge-gris', 'Descartado'] };
  var LUGARES = ['Entrada', 'Patio'];

  function urlPanel(clave) { return location.origin + '/cliente.html#k=' + clave; }
  function waCliente(c, texto) { return 'https://wa.me/' + c.telefono + (texto ? '?text=' + encodeURIComponent(texto) : ''); }

  function tarjeta(c) {
    var et = ETIQUETA[c.estado] || ETIQUETA.interesado;
    var h = '<li data-id="' + c.id + '">'
      + '<div class="hg-cab"><span class="hg-nombre">' + esc(c.nombre) + '</span><span class="' + et[0] + '">' + et[1] + '</span>'
      + '<span class="hg-precio">' + c.camarasN + (c.camarasN === 1 ? ' cámara' : ' cámaras') + ' · ' + pesos(c.precio) + '</span></div>'
      + '<p class="hg-dato">' + esc(fono(c.telefono)) + (c.direccion ? ' · ' + esc(c.direccion) : '') + ' · ' + esc(c.comuna) + '</p>';
    if (c.notas) h += '<p class="hg-dato">' + esc(c.notas) + '</p>';
    if (c.estado === 'agendado') h += '<p class="hg-dato">Instalación: ' + fecha(c.agendadoPara) + '</p>';
    if (c.estado === 'instalado') {
      h += '<p class="hg-dato">Instalado el ' + fecha(c.instaladoEl) + ' · garantía hasta ' + fecha(c.garantiaHasta) + ' · '
        + c.camaras.map(function (k) { return esc(k.nombre); }).join(', ') + '</p>';
    }
    h += '<div class="hg-acc">';
    if (c.estado === 'interesado' || c.estado === 'descartado') {
      h += '<input type="date" class="input" data-fecha min="' + hoy() + '" aria-label="Fecha de instalación">'
        + '<button class="hg-paso" data-acc="agendar">Agendar instalación</button>';
    } else if (c.estado === 'agendado') {
      for (var i = 0; i < c.camarasN; i += 1) {
        h += '<input class="input hg-cam" data-cam maxlength="40" value="' + (LUGARES[i] || 'Cámara ' + (i + 1)) + '" aria-label="Ubicación de la cámara ' + (i + 1) + '">';
      }
      h += '<button class="hg-paso" data-acc="instalar">Marcar instalada</button>';
    } else if (c.estado === 'instalado' && !links[c.id]) {
      var pide = confirmar['link:' + c.id];
      h += '<button class="' + (c.tienePanel ? 'btn-mini' : 'hg-paso') + '" data-acc="link">' + (c.tienePanel
        ? (pide ? 'Confirmar: el link anterior dejará de servir' : 'Nuevo link del panel') : 'Crear link del panel') + '</button>';
    }
    h += '<a class="btn-mini" target="_blank" rel="noopener" href="' + esc(waCliente(c)) + '">WhatsApp</a>';
    if (c.estado === 'interesado' || c.estado === 'agendado') h += '<button class="btn-mini" data-acc="descartar">Descartar</button>';
    h += '<button class="btn-mini hg-peligro" data-acc="eliminar">' + (confirmar['eliminar:' + c.id] ? 'Confirmar: borrar sus datos' : 'Eliminar') + '</button>';
    h += '</div>';
    if (links[c.id]) {
      var u = urlPanel(links[c.id]);
      h += '<div class="hg-link"><p>Link privado del panel. Envíeselo solo a este cliente; no se vuelve a mostrar.</p><div>'
        + '<input class="input" readonly value="' + esc(u) + '" aria-label="Link del panel">'
        + '<button class="btn-mini" data-acc="copiar">Copiar</button>'
        + '<a class="hg-paso" target="_blank" rel="noopener" href="' + esc(waCliente(c, 'Hola ' + c.nombre.split(' ')[0] + ', este es tu panel NEXUS Hogar con tus cámaras y tu garantía: ' + u)) + '">Enviar por WhatsApp</a>'
        + '</div></div>';
    }
    return h + '</li>';
  }

  var datos = [];
  function pintar() {
    $('hg-lista').innerHTML = datos.map(tarjeta).join('');
    $('hg-vacio').classList.toggle('hidden', datos.length > 0);
  }

  async function cargar() {
    try {
      var r = await pedir('/api/hogar/clientes');
      datos = r.clientes; config = r.config;
      $('hg-k-interesado').textContent = r.resumen.interesado;
      $('hg-k-agendado').textContent = r.resumen.agendado;
      $('hg-k-instalado').textContent = r.resumen.instalado;
      $('hg-k-vendido').textContent = pesos(r.resumen.vendido);
      $('hg-p1').textContent = pesos(config.precios[1]) + ' instalada';
      $('hg-p2').textContent = pesos(config.precios[2]) + ' instaladas';
      $('hogar-demo').classList.toggle('hidden', !config.demo);
      var b = $('badge-hogar');
      if (b) { b.textContent = r.resumen.interesado; b.classList.toggle('hidden', !r.resumen.interesado); }
      pintar();
    } catch (e) { aviso(e.message, 'error'); }
  }

  function iniciar() {
    if (!$('tab-hogar')) return;
    $('hg-plan').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-n]'); if (!b) return;
      plan = Number(b.dataset.n);
      document.querySelectorAll('.hg-plan-btn').forEach(function (x) { x.classList.toggle('hg-plan-on', x === b); });
    });
    $('hg-form').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      try {
        await pedir('/api/hogar/clientes', 'POST', {
          nombre: $('hg-nombre').value, telefono: $('hg-telefono').value, direccion: $('hg-direccion').value,
          comuna: $('hg-comuna').value, camaras: plan, notas: $('hg-notas').value,
        });
        ['hg-nombre', 'hg-telefono', 'hg-direccion', 'hg-notas'].forEach(function (id) { $(id).value = ''; });
        aviso('Cliente guardado');
        cargar();
      } catch (e) { aviso(e.message, 'error'); }
    });
    $('hg-lista').addEventListener('click', async function (ev) {
      var b = ev.target.closest('[data-acc]'); if (!b) return;
      var li = b.closest('li'); var id = Number(li.dataset.id); var acc = b.dataset.acc;
      var c = datos.find(function (x) { return x.id === id; });
      try {
        if (acc === 'copiar') {
          var inp = li.querySelector('.hg-link input');
          try { await navigator.clipboard.writeText(inp.value); aviso('Link copiado'); } catch (e) { inp.select(); aviso('Seleccione y copie el link'); }
          return;
        }
        if (acc === 'agendar') {
          var f = li.querySelector('[data-fecha]').value;
          if (!f) { aviso('Elija la fecha de instalación', 'error'); return; }
          await pedir('/api/hogar/clientes/' + id + '/estado', 'POST', { estado: 'agendado', fecha: f });
          aviso('Instalación agendada');
        } else if (acc === 'instalar') {
          var nombres = Array.prototype.map.call(li.querySelectorAll('[data-cam]'), function (x) { return x.value; });
          var r = await pedir('/api/hogar/clientes/' + id + '/estado', 'POST', { estado: 'instalado', camaras: nombres });
          if (r.clave) links[id] = r.clave;
          aviso('Instalación registrada. Envíe el link del panel al cliente.');
        } else if (acc === 'descartar') {
          await pedir('/api/hogar/clientes/' + id + '/estado', 'POST', { estado: 'descartado' });
        } else if (acc === 'link') {
          if (c.tienePanel && !links[id] && !confirmar['link:' + id]) { confirmar['link:' + id] = true; pintar(); return; }
          delete confirmar['link:' + id];
          links[id] = (await pedir('/api/hogar/clientes/' + id + '/link', 'POST')).clave;
        } else if (acc === 'eliminar') {
          if (!confirmar['eliminar:' + id]) { confirmar['eliminar:' + id] = true; pintar(); return; }
          delete confirmar['eliminar:' + id]; delete links[id];
          await pedir('/api/hogar/clientes/' + id, 'DELETE');
          aviso('Cliente y sus datos eliminados');
        }
        cargar();
      } catch (e) { aviso(e.message, 'error'); }
    });
    // El contador de interesados se ve desde cualquier vista
    cargar();
  }

  window.NexusHogar = { cargar: cargar };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
