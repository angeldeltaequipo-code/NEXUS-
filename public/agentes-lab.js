/* NEXUS — Laboratorio de agentes (persistido en servidor).
   Agentes compartidos entre operadores; cada corrida consulta datos reales y queda auditada.
   Los programados (6 h / diario) corren solos en el servidor y cachean su último caso. CSP-safe. */
(function () {
  var $ = function (id) { return document.getElementById(id); };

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
  var CADENCIA = { manual: 'Manual', '6h': 'Programado · cada 6 h', diario: 'Programado · diario' };

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function hora(iso) { if (!iso) return '—'; try { return new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return '—'; } }

  async function pedir(ruta, opciones) {
    opciones = opciones || {};
    var r = await fetch(ruta, {
      method: opciones.method || 'GET',
      headers: opciones.body ? { 'Content-Type': 'application/json' } : {},
      body: opciones.body ? JSON.stringify(opciones.body) : undefined,
    });
    if (r.status === 401) { location.href = '/login.html'; throw new Error('Sesión expirada'); }
    var j = (r.headers.get('content-type') || '').indexOf('json') >= 0 ? await r.json() : null;
    if (!r.ok) throw new Error((j && j.error) || ('Error ' + r.status));
    return j;
  }

  // Añade una patente a la hotlist (acción auditada; no envía nada a terceros).
  async function aHotlist(patente, motivo, boton) {
    boton.disabled = true; boton.textContent = 'Marcando…';
    try {
      await pedir('/api/hotlist', { method: 'POST', body: { patente: patente, motivo: motivo, nivel: 'CRITICA' } });
      boton.textContent = '✓ En hotlist';
    } catch (e) { boton.disabled = false; boton.textContent = 'Reintentar'; }
  }

  // Tarjeta de un agente guardado, con su último caso si existe.
  function tarjetaAgente(def) {
    var data = def.ultimo_resultado;
    var n = NIVEL[(data && data.nivel) || 'baja'] || NIVEL.baja;
    var art = el('article', 'card p-5');
    art.dataset.id = def.id;

    var top = el('div', 'flex items-start justify-between gap-3 mb-2');
    var izq = el('div');
    izq.appendChild(el('p', 'font-vial text-lg font-semibold tracking-wide', 'Agente ' + def.nombre));
    izq.appendChild(el('p', 'text-xs text-muted', MISIONES[def.mision] || def.mision));
    top.appendChild(izq);
    if (data) top.appendChild(el('span', n.badge, n.txt));
    art.appendChild(top);

    // metadatos
    var meta = el('div', 'flex flex-wrap items-center gap-2 text-xs text-muted mb-3');
    meta.appendChild(el('span', 'badge-gris', CADENCIA[def.cadencia] || 'Manual'));
    meta.appendChild(el('span', null, (def.comuna || 'Toda la red') + ' · últimas ' + def.horas + ' h'));
    meta.appendChild(el('span', null, 'Última corrida: ' + hora(def.ultima_corrida)));
    art.appendChild(meta);

    if (data) {
      art.appendChild(el('p', 'font-semibold text-sm mb-1', data.titulo));
      art.appendChild(el('p', 'text-sm text-muted', data.resumen));
      if (data.items && data.items.length) {
        var lista = el('div', 'mt-3 divide-y divide-linea');
        data.items.slice(0, 8).forEach(function (it) {
          var fila = el('div', 'flex items-center gap-2 py-1.5 text-sm');
          fila.appendChild(el('span', 'placa', it.patente));
          var det = el('span', 'text-muted truncate', it.detalle || ''); det.style.flex = '1';
          fila.appendChild(det);
          fila.appendChild(el('span', 'text-xs text-muted shrink-0', hora(it.timestamp)));
          // Acción directa en clonación: marcar la patente sospechosa en hotlist.
          if (def.mision === 'clonacion') {
            var b = el('button', 'btn-mini shrink-0', 'A hotlist');
            b.addEventListener('click', function () { aHotlist(it.patente, 'Posible clonación — detectado por agente ' + def.nombre, b); });
            fila.appendChild(b);
          }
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
      art.appendChild(el('p', 'text-xs text-muted mt-2', 'Consulta auditada (Ley 21.719) · ' + (data.items ? data.items.length : 0) + ' resultado(s)'));
    } else {
      art.appendChild(el('p', 'text-sm text-muted', 'Aún sin corridas. Ejecútalo para generar el caso.'));
    }

    var acc = el('div', 'flex flex-wrap gap-2 mt-4');
    var ejec = el('button', 'btn-primario', data ? 'Re-ejecutar' : 'Ejecutar');
    ejec.addEventListener('click', function () { ejecutar(def.id, ejec); });
    var quitar = el('button', 'btn-mini', 'Quitar');
    quitar.addEventListener('click', function () { eliminar(def.id); });
    acc.appendChild(ejec); acc.appendChild(quitar);
    art.appendChild(acc);
    return art;
  }

  async function render() {
    var cont = $('agentes-resultados');
    if (!cont) return;
    try {
      var lista = await pedir('/api/agentes');
      cont.textContent = '';
      if (!lista.length) { cont.appendChild(el('p', 'text-sm text-muted', 'No hay agentes creados todavía. Usa "Crear agente" para empezar.')); return; }
      lista.forEach(function (def) { cont.appendChild(tarjetaAgente(def)); });
    } catch (e) {
      cont.textContent = '';
      cont.appendChild(el('p', 'text-sm text-alerta', 'No se pudo cargar los agentes: ' + e.message));
    }
  }

  async function ejecutar(id, boton) {
    if (boton) { boton.disabled = true; boton.textContent = 'Trabajando…'; }
    try { await pedir('/api/agentes/' + id + '/ejecutar', { method: 'POST', body: {} }); await render(); }
    catch (e) { if (boton) { boton.disabled = false; boton.textContent = 'Reintentar'; } }
  }
  async function eliminar(id) {
    try { await pedir('/api/agentes/' + id, { method: 'DELETE' }); await render(); } catch (_) {}
  }

  function initFormulario() {
    var abrir = $('agente-nuevo'), form = $('agente-form'), cancelar = $('agente-cancelar');
    if (!abrir || !form) return;
    abrir.addEventListener('click', function () { form.classList.toggle('hidden'); var nm = $('agente-nombre'); if (nm) nm.focus(); });
    if (cancelar) cancelar.addEventListener('click', function () { form.classList.add('hidden'); });
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var def = {
        nombre: ($('agente-nombre').value || '').trim().toUpperCase() || 'SIN NOMBRE',
        mision: $('agente-mision').value,
        comuna: ($('agente-comuna').value || '').trim(),
        horas: Number($('agente-horas').value) || 24,
        cadencia: ($('agente-cadencia') ? $('agente-cadencia').value : 'manual'),
      };
      var btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Creando…'; }
      try {
        var creado = await pedir('/api/agentes', { method: 'POST', body: def });
        form.classList.add('hidden'); form.reset();
        await ejecutar(creado.id, null);  // primera corrida inmediata
        await render();
      } catch (e) { /* queda el form abierto */ }
      if (btn) { btn.disabled = false; btn.textContent = 'Ejecutar agente'; }
    });
  }

  function init() { initFormulario(); render(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
