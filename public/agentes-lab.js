/* NEXUS — Laboratorio de agentes.
   Crea agentes con una misión; cada corrida consulta datos reales (/api/agentes/consulta),
   queda auditada en el servidor y entrega un caso sintetizado. Autocontenido y CSP-safe. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var LS = 'nexus_agentes_v1';

  var MISIONES = {
    encargos_comuna: 'Análisis de patentes · encargos por robo',
    clonacion: 'Análisis de patentes · clonación',
    red: 'Estado de la red · cámaras y puntos ciegos',
  };
  var NIVEL = {
    alta: { badge: 'badge-alerta', txt: 'Prioridad alta' },
    media: { badge: 'badge-precaucion', txt: 'Prioridad media' },
    baja: { badge: 'badge-gris', txt: 'Sin novedad' },
  };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function hora(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return ''; }
  }
  function cargar() { try { return JSON.parse(localStorage.getItem(LS)) || []; } catch (_) { return []; } }
  function guardar(lista) { try { localStorage.setItem(LS, JSON.stringify(lista)); } catch (_) {} }

  async function consultar(def) {
    var r = await fetch('/api/agentes/consulta', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mision: def.mision, comuna: def.comuna || '', horas: def.horas || 24 }),
    });
    if (r.status === 401) { location.href = '/login.html'; throw new Error('Sesión expirada'); }
    var j = await r.json().catch(function () { return null; });
    if (!r.ok) throw new Error((j && j.error) || ('Error ' + r.status));
    return j;
  }

  // Construye la tarjeta de caso a partir de la respuesta del servidor.
  function tarjeta(def, data) {
    var n = NIVEL[data.nivel] || NIVEL.baja;
    var art = el('article', 'card p-5');

    var top = el('div', 'flex items-start justify-between gap-3 mb-3');
    var izq = el('div');
    izq.appendChild(el('p', 'font-vial text-lg font-semibold tracking-wide', 'Agente ' + (def.nombre || def.mision)));
    izq.appendChild(el('p', 'text-xs text-muted', MISIONES[def.mision] || def.mision));
    top.appendChild(izq);
    top.appendChild(el('span', n.badge, n.txt));
    art.appendChild(top);

    art.appendChild(el('p', 'font-semibold text-sm mb-1', data.titulo));
    art.appendChild(el('p', 'text-sm text-muted', data.resumen));

    if (data.items && data.items.length) {
      var lista = el('div', 'mt-3 divide-y divide-linea');
      data.items.slice(0, 8).forEach(function (it) {
        var fila = el('div', 'flex items-center gap-2 py-1.5 text-sm');
        fila.appendChild(el('span', 'placa', it.patente));
        var det = el('span', 'text-muted truncate', it.detalle || '');
        det.style.flex = '1';
        fila.appendChild(det);
        fila.appendChild(el('span', 'text-xs text-muted shrink-0', hora(it.timestamp)));
        lista.appendChild(fila);
      });
      if (data.items.length > 8) lista.appendChild(el('p', 'text-xs text-muted pt-2', '+ ' + (data.items.length - 8) + ' más'));
      art.appendChild(lista);
    }

    if (data.recomendacion) {
      var rec = el('div', 'flex items-center gap-2 mt-3 text-xs');
      rec.appendChild(el('span', 'badge-gris', 'Recomendación'));
      rec.appendChild(el('span', 'text-muted', data.recomendacion));
      art.appendChild(rec);
    }
    art.appendChild(el('p', 'text-xs text-muted mt-2',
      'Generado ' + hora(data.generado) + ' · ' + (data.items ? data.items.length : 0) + ' resultado(s) · consulta auditada (Ley 21.719)'));

    var acc = el('div', 'flex flex-wrap gap-2 mt-4');
    var reejec = el('button', 'btn-primario', 'Re-ejecutar');
    reejec.addEventListener('click', function () { correr(def, art); });
    var quitar = el('button', 'btn-mini', 'Quitar agente');
    quitar.addEventListener('click', function () {
      var lista = cargar().filter(function (d) { return d.id !== def.id; });
      guardar(lista); art.remove();
    });
    acc.appendChild(reejec); acc.appendChild(quitar);
    art.appendChild(acc);
    return art;
  }

  // Ejecuta un agente y reemplaza (o inserta) su tarjeta.
  async function correr(def, tarjetaPrevia) {
    var cont = $('agentes-resultados');
    if (!cont) return;
    var cargando = el('article', 'card p-5 text-sm text-muted', 'Agente ' + (def.nombre || def.mision) + ' trabajando…');
    if (tarjetaPrevia) tarjetaPrevia.replaceWith(cargando);
    else cont.insertBefore(cargando, cont.firstChild);
    try {
      var data = await consultar(def);
      cargando.replaceWith(tarjeta(def, data));
    } catch (e) {
      var err = el('article', 'card p-5');
      err.appendChild(el('p', 'font-semibold text-sm mb-1', 'Agente ' + (def.nombre || def.mision)));
      err.appendChild(el('p', 'text-sm text-alerta', 'No se pudo ejecutar: ' + e.message));
      var reint = el('button', 'btn-mini mt-3', 'Reintentar');
      reint.addEventListener('click', function () { correr(def, err); });
      err.appendChild(reint);
      cargando.replaceWith(err);
    }
  }

  function initFormulario() {
    var abrir = $('agente-nuevo'), form = $('agente-form'), cancelar = $('agente-cancelar');
    if (!abrir || !form) return;
    abrir.addEventListener('click', function () { form.classList.toggle('hidden'); var nm = $('agente-nombre'); if (nm) nm.focus(); });
    if (cancelar) cancelar.addEventListener('click', function () { form.classList.add('hidden'); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var def = {
        id: 'a' + Date.now(),
        nombre: ($('agente-nombre').value || '').trim().toUpperCase() || 'SIN NOMBRE',
        mision: $('agente-mision').value,
        comuna: ($('agente-comuna').value || '').trim(),
        horas: Number($('agente-horas').value) || 24,
      };
      var lista = cargar(); lista.unshift(def); guardar(lista);
      form.classList.add('hidden');
      form.reset();
      correr(def, null);
    });
  }

  function initGuardados() {
    var cont = $('agentes-resultados');
    if (!cont) return;
    // Agentes guardados: se muestran como tarjetas compactas con botón Ejecutar (no corren solos).
    cargar().forEach(function (def) {
      var art = el('article', 'card p-5 flex items-center justify-between gap-3');
      var izq = el('div');
      izq.appendChild(el('p', 'font-vial text-base font-semibold tracking-wide', 'Agente ' + def.nombre));
      izq.appendChild(el('p', 'text-xs text-muted', (MISIONES[def.mision] || def.mision) + (def.comuna ? ' · ' + def.comuna : '') + ' · últimas ' + def.horas + ' h'));
      var btn = el('button', 'btn-primario shrink-0', 'Ejecutar');
      btn.addEventListener('click', function () { correr(def, art); });
      art.appendChild(izq); art.appendChild(btn);
      cont.appendChild(art);
    });
  }

  function init() { initFormulario(); initGuardados(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
