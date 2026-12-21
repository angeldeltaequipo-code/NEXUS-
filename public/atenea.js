/* NEXUS Security — ATENEA, mayordomo / encargada de seguridad.
 *
 * Asistente omnipresente a la que el usuario le ordena todo. Habla (voz), recibe
 * órdenes escritas o por micrófono, y EJECUTA de verdad contra las APIs que ya
 * existen: despacha unidades (incidentes/unidades), rastrea patentes, da el
 * resumen del día y abre las vistas. Cuando detecta una alerta, la reporta y
 * ofrece el botón para desplegar la solución.
 *
 * Honesto: NEXUS no pilota drones (el vuelo es del piloto al mando, DGAC); por
 * eso "Apoyo aéreo" solicita el dron y lo deja en bitácora, no lo lanza solo.
 * ATENEA entiende órdenes por palabras clave y las enruta; no inventa datos.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var voz = function () { return window.NexusVoz; };
  var sonidoOn = function () { return !window.__nexusVozData || window.__nexusVozData.sonido !== false; };
  var ultimaAlerta = null;
  var tabAtenea = null;   // pestaña activa del panel; en las vistas de trabajo (chat, hogar) ATENEA no se reabre sola
  var TABS_SIN_ATENEA = { chat: true, hogar: true };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function sinTags(h) { var d = document.createElement('div'); d.innerHTML = h; return d.textContent || ''; }
  function deletrear(p) { return String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '').split('').join(' '); }

  async function api(path, opts) {
    opts = opts || {};
    var o = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
    if (opts.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
    var r = await fetch(path, o);
    var j = null; try { j = await r.json(); } catch (e) { /* sin cuerpo */ }
    if (!r.ok) throw new Error((j && j.error) || ('Error ' + r.status));
    return j;
  }

  // ---------------------------------------------------------------- dock DOM
  function montar() {
    if ($('atenea')) return;
    var d = document.createElement('div');
    d.id = 'atenea';
    d.className = 'atenea';
    d.innerHTML =
      '<div class="atn-head" id="atn-head">'
      + '<div class="atn-ava">A</div>'
      + '<div class="atn-idwrap"><div class="atn-id">ATENEA</div>'
      + '<div class="atn-sub"><span class="d"></span>Encargada de seguridad · en línea</div></div>'
      + '<button class="atn-min" id="atn-min" title="Minimizar" aria-label="Minimizar">–</button>'
      + '</div>'
      + '<div class="atn-body">'
      + '<div class="atn-log" id="atn-log"></div>'
      + '<div class="atn-foot">'
      + '<div class="atn-hints" id="atn-hints"></div>'
      + '<div class="atn-inrow">'
      + '<button class="atn-mic" id="atn-mic" title="Hablar" aria-label="Hablar por micrófono">'
      + '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>'
      + '<textarea class="atn-in" id="atn-in" rows="1" placeholder="Ordene a ATENEA…"></textarea>'
      + '<button class="atn-send" id="atn-send" title="Enviar" aria-label="Enviar">'
      + '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M4 12l16-8-6 16-3-7-7-1z"/></svg></button>'
      + '</div></div></div>';
    document.body.appendChild(d);

    var fab = document.createElement('button');
    fab.className = 'atn-fab';
    fab.id = 'atn-fab';
    fab.innerHTML = '<span class="atn-ava">A</span><span class="atn-id">ATENEA</span>';
    document.body.appendChild(fab);

    var HINTS = [
      'Despacha una patrulla',
      'Rastrea PXTV61',
      'Resumen del día',
      'Muéstrame la táctica',
      'Abre el centro de mando',
    ];
    $('atn-hints').innerHTML = HINTS.map(function (h) { return '<button type="button">' + esc(h) + '</button>'; }).join('');

    $('atn-head').addEventListener('click', function (e) { if (e.target.id !== 'atn-min') return; });
    $('atn-min').addEventListener('click', function (e) { e.stopPropagation(); minimizar(true); });
    $('atn-head').addEventListener('click', function () { /* header no colapsa al tocar texto */ });
    fab.addEventListener('click', function () { minimizar(false); });
    $('atn-send').addEventListener('click', enviar);
    $('atn-in').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); }
    });
    $('atn-in').addEventListener('input', function () {
      var el = $('atn-in'); el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 96) + 'px';
    });
    $('atn-hints').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      $('atn-in').value = b.textContent; enviar();
    });
    montarMic();
  }

  function minimizar(min) {
    var d = $('atenea'); if (!d) return;
    d.classList.toggle('min', min);
    $('atn-fab').style.display = min ? 'flex' : 'none';
    try { localStorage.setItem('atenea_min', min ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    if (!min) $('atn-in').focus();
  }

  // ---------------------------------------------------------------- mensajes
  function add(quien, html, cta) {
    var log = $('atn-log'); if (!log) return null;
    var d = document.createElement('div');
    d.className = 'atn-msg de-' + quien;
    d.innerHTML = html;
    if (cta && cta.length) {
      var c = document.createElement('div');
      c.className = 'atn-cta';
      cta.forEach(function (b) {
        var bt = document.createElement('button');
        if (b.crit) bt.className = 'crit';
        bt.textContent = b.texto;
        bt.addEventListener('click', function () { if (!bt.disabled) b.accion(bt); });
        c.appendChild(bt);
      });
      d.appendChild(c);
    }
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }
  // ATENEA responde: pinta y (si hay sonido) habla. opts: {cta, dice, critica, hablar}
  function ella(html, opts) {
    opts = opts || {};
    add('ella', html, opts.cta);
    if (opts.hablar !== false && sonidoOn() && voz()) voz().decir(opts.dice || sinTags(html), opts.critica);
  }

  // ---------------------------------------------------------------- vistas
  function irA(tab) { if (window.NexusUI && window.NexusUI.tab) window.NexusUI.tab(tab); }
  function verTactica() {
    irA('vivo');
    var intenta = function (n) {
      var bt = $('mapa-tactico');
      if (bt && !bt.classList.contains('btn-activo')) { bt.click(); return; }
      if (!bt && n < 10) setTimeout(function () { intenta(n + 1); }, 300);
    };
    setTimeout(function () { intenta(0); }, 400);
  }

  // ---------------------------------------------------------------- despacho
  async function incidenteDe(ev) {
    try {
      var lista = await api('/api/incidentes');
      var f = lista.find(function (i) { return i.origen === 'patente' && i.ref === ev.patente; });
      if (f) return f;
    } catch (e) { /* seguimos e intentamos crear */ }
    if (ev.lat != null && ev.lng != null) {
      return await api('/api/incidentes', { method: 'POST', body: {
        titulo: ev.patente + ': ' + (ev.motivo || 'vehículo en alerta'),
        tipo: 'vehiculo_buscado', prioridad: ev.nivel === 'CRITICA' ? 'alta' : 'media',
        lat: ev.lat, lng: ev.lng, comuna: ev.comuna || undefined,
      } });
    }
    return null;
  }

  async function despachar(tipo, ev, boton) {
    if (boton) boton.disabled = true;
    try {
      if (tipo === 'aereo') {
        var inc0 = await incidenteDe(ev);
        if (inc0) { try { await api('/api/incidentes/' + inc0.id, { method: 'PATCH', body: { nota: 'Solicitado apoyo aéreo (dron) sobre el punto. Vuelo a cargo del piloto (DGAC).' } }); } catch (e) {} }
        ella('Apoyo aéreo <span class="pz">solicitado</span> sobre el punto. El dron lo despacha el piloto al mando; queda registrado en la bitácora.',
          { dice: 'Apoyo aéreo solicitado sobre el punto. El vuelo lo manda el piloto al mando.' });
        return;
      }
      var inc = await incidenteDe(ev);
      if (!inc) {
        ella('No tengo la ubicación de ese vehículo para despachar. Rastréalo primero o indícame la patente.', { hablar: true });
        if (boton) boton.disabled = false;
        return;
      }
      var det = await api('/api/incidentes/' + inc.id);
      var sug = det.sugeridas || [];
      var u = sug.find(function (x) { return x.tipo === tipo; }) || sug[0];
      if (!u) {
        ella('No hay unidades disponibles y en línea cerca para despachar ahora. Dejo el incidente #' + inc.id + ' abierto en el mando.',
          { dice: 'No hay unidades disponibles cerca. Dejo el incidente abierto en el mando.' });
        return;
      }
      await api('/api/incidentes/' + inc.id + '/asignar', { method: 'POST', body: { unidad: u.id } });
      var nota = u.tipo !== tipo ? ' (' + u.tipo + ', no había ' + tipo + ' libre)' : '';
      ella('<span class="pz">' + esc(u.nombre) + '</span> despachada' + esc(nota) + ' al incidente #' + inc.id + '. Llegada estimada ~' + u.etaMin + ' min.',
        { dice: u.nombre + ' despachada. Llegada estimada ' + u.etaMin + ' minutos.',
          cta: [{ texto: 'Ver en táctica', accion: verTactica }] });
      verTactica();
    } catch (e) {
      ella('No pude despachar: ' + esc(e.message), { hablar: true });
      if (boton) boton.disabled = false;
    }
  }

  // Despacho a un incidente que YA existe (p. ej. protocolo enjambre de un dron)
  async function despacharAInc(incId, tipo, boton) {
    if (boton) boton.disabled = true;
    try {
      if (tipo === 'aereo') {
        await api('/api/incidentes/' + incId, { method: 'PATCH', body: { nota: 'Apoyo aéreo vectorizado al punto; el vuelo lo ejecuta el piloto (DGAC).' } }).catch(function () {});
        ella('Apoyo aéreo <span class="pz">vectorizado</span> a la última posición. Los pilotos convergen; queda en bitácora.', { dice: 'Apoyo aéreo vectorizado a la última posición.' });
        return;
      }
      var det = await api('/api/incidentes/' + incId);
      var sug = det.sugeridas || [];
      var u = sug.find(function (x) { return x.tipo === tipo; }) || sug[0];
      if (!u) { ella('No hay unidades disponibles cerca. Dejo el incidente #' + incId + ' abierto.', { dice: 'No hay unidades disponibles cerca.' }); return; }
      await api('/api/incidentes/' + incId + '/asignar', { method: 'POST', body: { unidad: u.id } });
      ella('<span class="pz">' + esc(u.nombre) + '</span> despachada al incidente #' + incId + '. Llegada ~' + u.etaMin + ' min.',
        { dice: u.nombre + ' despachada. Llegada ' + u.etaMin + ' minutos.', cta: [{ texto: 'Ver en táctica', accion: verTactica }] });
      verTactica();
    } catch (e) { ella('No pude despachar: ' + esc(e.message), { hablar: true }); if (boton) boton.disabled = false; }
  }

  // Protocolo enjambre: un dron perdió el enlace en vuelo (posible ataque)
  var enjambreVistos = {};
  function presentarEnjambre(inc) {
    if (!TABS_SIN_ATENEA[tabAtenea]) minimizar(false);
    var html = '<b>⚠ Protocolo enjambre.</b> ' + esc(inc.titulo) + '. Converger sensores y unidades a la última posición para recuperar el dron e interceptar al atacante. <b>¿Desplazo la respuesta?</b>';
    var cta = [
      { texto: 'Enviar patrulla', crit: true, accion: function (b) { despacharAInc(inc.id, 'patrulla', b); } },
      { texto: 'Apoyo aéreo', accion: function (b) { despacharAInc(inc.id, 'aereo', b); } },
      { texto: 'Ver en táctica', accion: verTactica },
    ];
    add('ella', html, cta);
    if (sonidoOn() && voz()) voz().decir('Atención. ' + inc.titulo + '. Protocolo enjambre: converjo unidades y apoyo aéreo a la última posición conocida para recuperar el dron e interceptar al atacante. La decisión es suya.', true);
    // Aviso automático de voz a terreno (comando de voz)
    if (window.NexusComando) {
      window.NexusComando.transmitir('Todas las unidades, atención: dron sin enlace, posible ataque' + (inc.comuna ? ' en ' + inc.comuna : '') + '. Converjan a la última posición conocida para recuperar e interceptar.', 'todos', 'urgente').catch(function () {});
      add('sis', 'Aviso transmitido a terreno por el comando de voz.');
    }
  }

  // ---------------------------------------------------------------- alertas
  function alertar(ev, motivo) {
    if (!ev) return;
    if (ev.id != null && casosVistos[ev.id]) return;   // ya presentado
    ev.motivo = motivo || ev.motivo;
    var critica = ev.nivel === 'CRITICA';
    if (!TABS_SIN_ATENEA[tabAtenea]) minimizar(false);   // en el Chat no se reabre para no taparlo
    var placa = window.NexusPlaca ? window.NexusPlaca(ev.patente) : esc(ev.patente);
    var lugar = ev.pasaje || ev.camara || 'la red';
    var html = '<b>' + (critica ? 'Alerta crítica' : 'Precaución') + '.</b> ' + placa + ' — ' + esc(motivo || 'en lista de alerta')
      + '. Detectado en ' + esc(lugar) + (ev.comuna ? ', ' + esc(ev.comuna) : '') + '. <b>¿Despliego?</b>';
    var cta = [
      { texto: 'Enviar patrulla', crit: critica, accion: function (b) { despachar('patrulla', ev, b); } },
      { texto: 'Enviar guardia', accion: function (b) { despachar('guardia', ev, b); } },
      { texto: 'Apoyo aéreo', accion: function (b) { despachar('aereo', ev, b); } },
      { texto: 'Apreciación', accion: function () { apreciacion(ev); } },
      { texto: 'Plan de recuperación', accion: function () { planRecuperacion(ev); } },
      { texto: 'Ver en táctica', accion: verTactica },
    ];
    add('ella', html, cta);
    ultimaAlerta = ev;
    if (ev.id != null) casosVistos[ev.id] = true;
    if (sonidoOn() && voz()) voz().locutar(ev, motivo);   // reporte hablado completo
  }

  // ATENEA vigila los casos ella misma (no depende de la pestaña En vivo):
  // presenta el caso activo al entrar y cualquier alerta nueva apenas ocurre.
  var casosVistos = {};
  var primerBarrido = true;
  function motivoDe(e) {
    return String(e.estado || '').replace(/^LISTA NEGRA:\s*/i, '').replace(/^CLONACI[OÓ]N.*/i, 'Posible patente clonada');
  }
  async function sondearCasos() {
    if (document.hidden) return;
    try {
      var mapa = await api('/api/mapa');
      var crit = (mapa && mapa.alertas || []).filter(function (e) { return e.nivel; });
      if (primerBarrido) {
        primerBarrido = false;
        crit.forEach(function (e) { casosVistos[e.id] = true; });
        var ult = crit[0];
        if (ult) {
          ultimaAlerta = ult;
          delete casosVistos[ult.id];          // permitir presentarlo una vez
          setTimeout(function () { alertar(ult, motivoDe(ult)); }, 1200);
        }
      } else {
        crit.filter(function (e) { return !casosVistos[e.id]; })
          .sort(function (a, b) { return a.id - b.id; })
          .slice(-3)
          .forEach(function (e) { alertar(e, motivoDe(e)); });
      }
    } catch (e) { /* reintenta en el próximo ciclo */ }
    // Protocolo enjambre: drones caídos / bajo ataque (incidentes tipo dron_caido)
    try {
      var incs = await api('/api/incidentes');
      var caidos = (incs || []).filter(function (i) { return i.tipo === 'dron_caido'; });
      if (primerEnjambre) {
        primerEnjambre = false;
        caidos.forEach(function (i) { enjambreVistos[i.id] = true; });
        return;
      }
      caidos.filter(function (i) { return !enjambreVistos[i.id]; })
        .forEach(function (i) { enjambreVistos[i.id] = true; presentarEnjambre(i); });
    } catch (e) { /* reintenta */ }
  }
  var primerEnjambre = true;

  // --------------------------------------- plan de recuperación / informe
  // Para un vehículo con encargo: arma el informe operativo que se entrega al
  // equipo competente (Carabineros / GOPE / PDI) con pasos concretos, y lo
  // enlaza con el expediente sellado para la Fiscalía.
  async function planRecuperacion(ev) {
    if (!ev || !ev.patente) { ella('¿De qué vehículo preparo el plan? Dame la patente o deja el caso activo.', { hablar: true }); return; }
    add('ella', 'Preparando el plan de recuperación…');
    try {
      var inc = await incidenteDe(ev).catch(function () { return null; });
      var pred = [], sug = [];
      if (inc && inc.id) { var det = await api('/api/incidentes/' + inc.id).catch(function () { return {}; }); pred = det.prediccion || []; sug = det.sugeridas || []; }
      var lugar = ev.pasaje || ev.camara || 'cámara de la red';
      var cuando = ev.timestamp ? new Date(ev.timestamp).toLocaleString('es-CL', { timeZone: 'America/Santiago', hour12: false }) : '';
      var cortes = pred.slice(0, 3).map(function (x) { return x.lugar + (x.comuna ? ' (' + x.comuna + ')' : ''); });
      var cercana = sug[0];

      var P = [];
      P.push('PLAN DE RECUPERACIÓN — VEHÍCULO CON ENCARGO');
      P.push('Patente: ' + ev.patente + (ev.color ? ' · color ' + ev.color : ''));
      P.push('Motivo: ' + (ev.motivo || motivoDe(ev)));
      P.push('Detección: ' + lugar + (ev.comuna ? ', ' + ev.comuna : '') + (ev.camara ? ' (' + ev.camara + ')' : '') + (cuando ? ' · ' + cuando : '') + (ev.confianza ? ' · confianza ' + ev.confianza : ''));
      if (cortes.length) P.push('Ruta probable / puntos de corte: ' + cortes.join(' · '));
      P.push('');
      P.push('APRECIACIÓN OPERATIVA');
      P.push('Maniobra: no perseguir. Cerrar salidas y converger sobre punto seguro.' + (cortes.length ? ' Prioridad de corte: ' + cortes[0] + '.' : ''));
      if (cercana) P.push('Unidad más cercana: ' + cercana.nombre + ' (~' + cercana.etaMin + ' min).');
      P.push('');
      P.push('PASOS PARA EL EQUIPO COMPETENTE');
      P.push('1. Confirmar el encargo vigente por robo en Auto Seguro (autoseguro.gob.cl) o en el SIAC de Carabineros.');
      P.push('2. Dar aviso a Carabineros (CENCO / 133) con patente, ubicación y hora. Si hay violencia o riesgo, solicitar apoyo de GOPE.');
      P.push('3. Cerrar salidas y NO iniciar persecución temeraria: converger para interceptar en un punto seguro.');
      P.push('4. Si la recuperación implica detención o indagar responsables, derivar a la PDI (investigación) para el procedimiento.');
      P.push('5. Resguardar la cadena de custodia del vehículo y la evidencia.');
      P.push('6. Emitir el EXPEDIENTE sellado (folio NX-AAAA-…) con las lecturas de los últimos 30 días, para la Fiscalía / causa.');
      P.push('');
      P.push('BASE LEGAL: Ley 21.719 (protección de datos). Se leen patentes de vehículos; no se identifica a personas. Consulta auditada con motivo, usuario y hora.');
      var texto = P.join('\n');

      var html = '<b>Plan de recuperación — ' + (window.NexusPlaca ? window.NexusPlaca(ev.patente) : esc(ev.patente)) + '</b><br>'
        + esc(P.slice(1).join('\n')).replace(/\n/g, '<br>');
      add('ella', html, [
        { texto: 'Copiar informe', accion: function (b) { if (navigator.clipboard) navigator.clipboard.writeText(texto).then(function () { b.textContent = 'Copiado ✓'; }).catch(function () {}); } },
        { texto: 'Transmitir a terreno', accion: function () {
          if (window.NexusComando) { window.NexusComando.transmitir('Atención: vehículo con encargo ' + ev.patente + ' detectado en ' + lugar + '. Cerrar salidas y converger, no perseguir.', 'todos', 'urgente'); ella('Transmitido a terreno.', { dice: 'Transmitido a terreno.' }); }
          else ella('El comando de voz no está disponible en esta vista.', { hablar: false }); } },
        { texto: 'Ir a emitir expediente', accion: function () { irA('investigacion'); ella('Abrí Investigación para emitir el expediente sellado (requiere el N° de causa o requerimiento).', { hablar: false }); } },
        { texto: 'Ver en táctica', accion: verTactica },
      ]);
      if (sonidoOn() && voz()) voz().decir('Plan de recuperación listo para ' + deletrear(ev.patente) + '. En resumen: confirmar el encargo, avisar a Carabineros, cerrar salidas sin perseguir, derivar a investigación si corresponde, y emitir el expediente para la Fiscalía.', true);
    } catch (e) { ella('No pude preparar el plan: ' + esc(e.message), { hablar: true }); }
  }

  // ------------------------------------------------- inteligencia (doctrina)
  // Marcos reales aplicados como APOYO A LA DECISIÓN (la decisión es del humano):
  //  RU: control reflexivo, maskirovka, correlación de fuerzas (sootnosheniye sil),
  //      complejo reconocimiento-ataque, operación profunda (no perseguir: cercar).
  //  KR: Kill Chain (detectar→decidir→actuar a tiempo), mando en red, resiliencia.
  //  CN: guerra de sistemas (体系作战), defensa activa, fusión multidominio.
  var DOCTRINA = {
    ru: 'control reflexivo · maskirovka · correlación de fuerzas · reconocimiento-ataque',
    kr: 'Kill Chain · mando en red · resiliencia ante negación',
    cn: 'guerra de sistemas (体系作战) · defensa activa · fusión multidominio',
  };

  async function apreciacion(ev) {
    add('ella', 'Procesando apreciación de inteligencia…');
    try {
      var m = await api('/api/mando/resumen').catch(function () { return {}; });
      var disp = m.unidadesDisponibles || 0;
      var inc = null, pred = [], sug = [];
      if (ev && ev.patente) { inc = await incidenteDe(ev).catch(function () { return null; }); }
      if (inc && inc.id) {
        var det = await api('/api/incidentes/' + inc.id).catch(function () { return {}; });
        pred = det.prediccion || []; sug = det.sugeridas || [];
      }
      var objetivo = ev && ev.patente ? ev.patente : null;
      var corr = disp >= 2 ? 'favorable' : disp === 1 ? 'ajustada' : 'desfavorable (sin unidades libres)';
      var cortes = pred.slice(0, 2).map(function (x) { return x.lugar + (x.comuna ? ' (' + x.comuna + ')' : ''); });
      var ventana = pred.length ? Math.min.apply(null, pred.map(function (x) { return x.minutos || 99; })) : null;
      var cercana = sug[0];
      var nodo = cortes[0] || (pred[0] && pred[0].lugar) || 'la ruta de escape principal';

      var L = [];
      L.push('<b>Apreciación de inteligencia' + (objetivo ? ' — ' + esc(objetivo) : '') + '</b>');
      L.push('<span class="pz">Correlación de fuerzas (RU):</span> ' + disp + ' unidad(es) disponible(s) ' + (objetivo ? 'vs. 1 objetivo' : 'en la zona') + ' → ' + corr + '.');
      if (cortes.length) L.push('<span class="pz">Maniobra (RU, reconocimiento-ataque):</span> no perseguir. Cerrar salidas en ' + esc(cortes.join(' y ')) + ' y converger sobre el objetivo.');
      else L.push('<span class="pz">Maniobra (RU):</span> no perseguir. Cercar y converger; fijar cortes en las salidas probables.');
      if (ventana != null) L.push('<span class="pz">Ventana de decisión (KR, Kill Chain):</span> ~' + ventana + ' min antes de que salga de la zona. Detectar → decidir → actuar dentro de esa ventana.');
      L.push('<span class="pz">Nodo crítico (CN, guerra de sistemas):</span> concentrar sobre ' + esc(nodo) + '; no dispersar fuerzas.');
      L.push('<span class="pz">Control reflexivo (RU):</span> dejar visible una salida “fácil” que canalice al objetivo hacia el corte preparado.');
      L.push('<b>Recomendación:</b> ' + (cercana ? 'desplegar ' + esc(cercana.nombre) + ' (~' + cercana.etaMin + ' min)' : 'posicionar la unidad más cercana') + ' + apoyo aéreo sobre el nodo. <b>La decisión es suya.</b>');

      var dice = objetivo
        ? 'Apreciación. Correlación ' + corr + '. Doctrina: no perseguir, cerrar salidas y converger. '
          + (ventana != null ? 'Ventana de decisión cercana a ' + ventana + ' minutos. ' : '')
          + (cercana ? 'Recomiendo desplegar ' + cercana.nombre + ' con apoyo aéreo. La decisión es suya.' : 'La decisión es suya.')
        : 'Apreciación. Fuerzas ' + corr + '. Postura recomendada: concentrar sobre el nodo crítico y mantener la red. La decisión es suya.';

      var cta = objetivo ? [
        { texto: 'Enviar patrulla', crit: true, accion: function (b) { despachar('patrulla', ev, b); } },
        { texto: 'Apoyo aéreo', accion: function (b) { despachar('aereo', ev, b); } },
        { texto: 'Ver en táctica', accion: verTactica },
      ] : [{ texto: 'Ver en táctica', accion: verTactica }];

      ella(L.join('<br>'), { dice: dice, cta: cta, critica: true });
    } catch (e) {
      ella('No pude completar la apreciación: ' + esc(e.message), { hablar: true });
    }
  }

  // ---------------------------------------------------------------- órdenes
  async function ordenar(texto) {
    var t = texto.trim(); if (!t) return;
    add('ti', esc(t));
    var low = t.toLowerCase();
    var mp = t.toUpperCase().match(/\b([A-Z]{4}\s?-?\s?\d{2}|[A-Z]{2}\s?-?\s?[A-Z]{2}\s?-?\s?\d{2}|[A-Z]{2}\s?-?\s?\d{4})\b/);
    var patente = mp ? mp[1].replace(/[\s-]/g, '') : null;

    // Inteligencia: explicación de doctrina o apreciación sobre datos en vivo
    if (/apreci|eval[uú]a|an[aá]lisis|situaci|recomienda|qu[eé] hago|intercept|persig|doctrina|inteligencia/.test(low)) {
      if (/doctrina|qu[eé] inteligencia|c[oó]mo piensas|qu[eé] marcos/.test(low)) {
        ella('Aplico, como apoyo a la decisión, marcos de inteligencia militar:<br>'
          + '<span class="pz">Rusa (RU):</span> ' + DOCTRINA.ru + '.<br>'
          + '<span class="pz">Coreana (KR):</span> ' + DOCTRINA.kr + '.<br>'
          + '<span class="pz">China (CN):</span> ' + DOCTRINA.cn + '.<br>'
          + 'Son marcos de análisis para recomendarle la mejor maniobra; la decisión y la acción las autoriza usted.',
          { dice: 'Aplico marcos de inteligencia rusa, coreana y china como apoyo a la decisión. La decisión es suya.' });
        return;
      }
      await apreciacion(patente ? { patente: patente, nivel: 'CRITICA' } : ultimaAlerta);
      return;
    }

    // Protocolo enjambre (dron atacado / caído)
    if (/(atac|derrib|da[ñn]|roban|roben|pierd|interfier).*dron|dron.*(atac|ca[ií]d|perdid|robad)|enjambre|rescate de abeja/.test(low)) {
      ella('Si un dron pierde el enlace en vuelo —ataque, interferencia o falla— lo detecto por la caída de telemetría y abro un incidente urgente en su <b>última posición conocida</b>. Entonces aplico el <span class="pz">protocolo enjambre</span>: converger los sensores y unidades disponibles —otros drones (volados por sus pilotos), cámaras cercanas y patrullas— a ese punto para recuperar el dron e interceptar a quien lo atacó. NEXUS no pilota: el vuelo de apoyo lo ejecutan los pilotos (DGAC).',
        { dice: 'Si atacan un dron, lo detecto por la pérdida de enlace, abro un incidente en su última posición y aplico el protocolo enjambre: converjo drones, cámaras y unidades a recuperarlo e interceptar al atacante. El vuelo lo ejecutan los pilotos.' });
      return;
    }

    // Transmitir por el comando de voz a terreno
    if (/transmit|dile a|avisa|comunica|p[aá]sale|anuncia|a todas las unidades|por radio|al equipo/.test(low)) {
      var m2 = t.match(/(?:transmite|dile a|avisa|comunica|p[aá]sale|anuncia)[^:]*:\s*(.+)/i);
      var cuerpo = m2 ? m2[1].trim() : t.replace(/^.*?(transmite|avisa|comunica|anuncia)\s*/i, '').trim();
      if (!cuerpo) { ella('¿Qué transmito a terreno? Dímelo así: "transmite a todas las unidades: …".', { hablar: true }); return; }
      var dest = /patrull/.test(low) ? 'tipo:patrulla' : /guardia/.test(low) ? 'tipo:guardia' : 'todos';
      var urg = /urgent|emergencia|ya|ahora/.test(low) ? 'urgente' : 'normal';
      if (window.NexusComando) {
        try { await window.NexusComando.transmitir(cuerpo, dest, urg);
          ella('Transmitido a terreno: "' + esc(cuerpo) + '". Las unidades lo reciben en su audífono.', { dice: 'Transmitido a terreno. ' + cuerpo });
        } catch (e) { ella('No pude transmitir: ' + esc(e.message), { hablar: true }); }
      } else { ella('El comando de voz no está disponible en esta vista.', { hablar: true }); }
      return;
    }

    // Plan de recuperación / informe para el equipo competente
    if (/plan de recuperaci|recuperar|informe|entregar|gope|investigaci[oó]n.*(veh|patente|caso)|qu[eé] hacemos con/.test(low)) {
      await planRecuperacion(patente ? { patente: patente, nivel: 'CRITICA' } : ultimaAlerta);
      return;
    }

    if (/despach|env[ií]|manda|desplieg|movili/.test(low)) {
      var tipo = /patrull/.test(low) ? 'patrulla'
        : /guardia/.test(low) ? 'guardia'
        : /(dron|a[eé]re)/.test(low) ? 'aereo'
        : /bomber/.test(low) ? 'bomberos'
        : /brigada/.test(low) ? 'brigada'
        : /rescate/.test(low) ? 'rescate' : 'patrulla';
      var ev = patente ? { patente: patente, nivel: 'CRITICA' } : ultimaAlerta;
      if (!ev) { ella('¿A qué vehículo despliego? Dame la patente o rastréalo primero.', { hablar: true }); return; }
      await despachar(tipo, ev);
      return;
    }
    if (/rastrea|sigue|ubica|d[oó]nde|localiza|busca/.test(low) && patente) {
      ella('Rastreando <span class="pz">' + esc(patente) + '</span> en las cámaras.', { dice: 'Rastreando patente ' + deletrear(patente) });
      irA('vivo');
      if ($('ruta-patente')) $('ruta-patente').value = patente;
      if (window.NexusMapa && window.NexusMapa.iniciar) window.NexusMapa.iniciar().then(function () { window.NexusMapa.rastrear(patente); }).catch(function () {});
      return;
    }
    if (/cu[aá]nt|resumen|^estado|reporte|del d[ií]a|hoy/.test(low)) {
      try {
        var r = await api('/api/resumen');
        var m = await api('/api/mando/resumen').catch(function () { return null; });
        var txt = 'En las últimas 24 horas: ' + Number(r.lecturas24h || 0).toLocaleString('es-CL') + ' lecturas, '
          + (r.alertas24h || 0) + ' alertas, ' + (r.hotlist || 0) + ' vehículos buscados, cámaras '
          + (r.camarasOnline || 0) + ' de ' + (r.camarasTotal || 0) + ' en línea.';
        if (m) txt += ' Incidentes abiertos: ' + (m.abiertos || 0) + ' (' + (m.altas || 0) + ' de prioridad alta). Unidades disponibles: ' + (m.unidadesDisponibles || 0) + '.';
        ella(esc(txt), { dice: txt });
      } catch (e) { ella('No pude leer el resumen: ' + esc(e.message), { hablar: true }); }
      return;
    }
    if (/t[aá]ctic/.test(low)) { ella('Abriendo la vista táctica.', {}); verTactica(); return; }
    if (/mando|incidente/.test(low)) { ella('Abriendo el centro de mando.', {}); irA('mando'); return; }
    if (/dron/.test(low)) { ella('Abriendo drones.', {}); irA('drones'); return; }
    if (/c[aá]mara/.test(low)) { ella('Abriendo cámaras.', {}); irA('camaras'); return; }
    if (/en vivo|lecturas|panorama/.test(low)) { ella('Abriendo En vivo.', {}); irA(/panorama/.test(low) ? 'panorama' : 'vivo'); return; }
    if (/agente/.test(low)) { ella('Abriendo el laboratorio de agentes.', {}); irA('agentes'); return; }

    ella('Puedo darte una <span class="pz">apreciación de inteligencia</span> ("evalúa la situación"), desplegar unidades ("despacha una patrulla"), rastrear una patente, darte el resumen del día o abrirte la táctica, el mando, los drones o las cámaras. ¿Qué necesitas?', { hablar: false });
  }

  function enviar() {
    var el = $('atn-in'); if (!el) return;
    var t = el.value; el.value = ''; el.style.height = 'auto';
    ordenar(t);
  }

  // ---------------------------------------------------------------- micrófono
  function montarMic() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var mic = $('atn-mic');
    if (!SR || !mic) { if (mic) mic.style.display = 'none'; return; }
    var rec = new SR();
    rec.lang = 'es-CL'; rec.interimResults = false; rec.maxAlternatives = 1;
    var activo = false;
    rec.onresult = function (e) { var txt = e.results[0][0].transcript; $('atn-in').value = txt; enviar(); };
    rec.onend = function () { activo = false; mic.classList.remove('on'); };
    rec.onerror = function () { activo = false; mic.classList.remove('on'); };
    mic.addEventListener('click', function () {
      if (activo) { try { rec.stop(); } catch (e) {} return; }
      try { rec.start(); activo = true; mic.classList.add('on'); } catch (e) { /* ya activo */ }
    });
  }

  // ---------------------------------------------------------------- init
  function init() {
    montar();
    var min = false; try { min = localStorage.getItem('atenea_min') === '1'; } catch (e) {}
    minimizar(min);
    // Saludo
    add('ella', 'A sus órdenes. Soy <span class="pz">ATENEA</span>, su encargada de seguridad. Trabajo con doctrina de inteligencia <span class="pz">rusa, coreana y china</span> como apoyo a la decisión. Pídame una apreciación, desplegar una unidad, rastrear una patente o el resumen del día.');
    // Vigilancia de casos (presenta el caso activo y las alertas nuevas)
    sondearCasos();
    setInterval(sondearCasos, 12000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // El centro de mando avisa a ATENEA cuándo cambia de pestaña: en el Chat de
  // equipos se aparta (se minimiza) para no tapar el campo de mensaje; al salir
  // vuelve a abrirse si ella misma se había minimizado por eso.
  var minPorChat = false;
  function enTab(tab) {
    tabAtenea = tab;
    var d = $('atenea'); if (!d) return;
    var fab = $('atn-fab');
    if (TABS_SIN_ATENEA[tab]) {
      if (!d.classList.contains('min')) { minimizar(true); minPorChat = true; }
      if (fab) fab.style.display = 'none';   // en el Chat, ATENEA se aparta por completo
    } else if (minPorChat) {
      minPorChat = false; minimizar(false);
    } else if (fab && d.classList.contains('min')) {
      fab.style.display = 'flex';   // estaba minimizada antes de entrar: su botón vuelve a quedar a mano
    }
  }

  window.Atenea = { alertar: alertar, ordenar: ordenar, abrir: function () { minimizar(false); }, min: function (v) { minimizar(!!v); }, enTab: enTab };
})();
