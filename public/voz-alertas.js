/* NEXUS Security — Voz de alertas (locutora de IA).
 *
 * Locuta por voz los reportes de detección: "Atención. Vehículo detectado.
 * Patente P X T V 6 1. Encargo por robo con violencia. Detectado en calle X,
 * comuna de Linares. Hace 3 minutos. Se solicita verificación."
 *
 * Usa la voz del navegador (Web Speech API), en español. No necesita servidor.
 * Respeta el botón "Sonido" del panel. En el demo locuta también una ronda de
 * reportes para que la consola se sienta viva.
 *
 * API: window.NexusVoz.locutar(evento, motivo) · .silenciar()
 * Datos del demo: window.__nexusVozData = { alertas, demo, sonido }.
 */
(function () {
  'use strict';
  var synth = window.speechSynthesis;
  if (!synth) { window.NexusVoz = { locutar: function () {}, silenciar: function () {} }; return; }

  var vozES = null;
  function elegirVoz() {
    var vs = synth.getVoices() || [];
    var pref = ['es-CL', 'es-US', 'es-MX', 'es-419', 'es-ES', 'es'];
    for (var i = 0; i < pref.length; i++) {
      var v = vs.find(function (x) { return (x.lang || '').toLowerCase().indexOf(pref[i].toLowerCase()) === 0; });
      if (v) { vozES = v; return; }
    }
    vozES = vs.find(function (x) { return (x.lang || '').toLowerCase().indexOf('es') === 0; }) || null;
  }
  elegirVoz();
  if (synth.onvoiceschanged !== undefined) synth.onvoiceschanged = elegirVoz;

  // Patente dicha letra por letra para que se entienda: PXTV61 -> "P X T V 6 1"
  function deletrear(patente) {
    return String(patente || '').toUpperCase().replace(/[^A-Z0-9]/g, '').split('').join(' ');
  }

  function haceCuanto(ts) {
    if (!ts) return '';
    var min = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (!isFinite(min) || min < 0) return '';
    if (min < 1) return 'hace instantes';
    if (min === 1) return 'hace un minuto';
    if (min < 60) return 'hace ' + min + ' minutos';
    var h = Math.round(min / 60);
    return h === 1 ? 'hace una hora' : 'hace ' + h + ' horas';
  }

  var AP = ['Atención.', 'Alerta.', 'Novedad en la red.', 'Reporte de detección.', 'Unidades, atención.'];
  var CIERRE_CRIT = ['Se solicita verificación inmediata.', 'Equipos, converjan a la zona.', 'Recomiendo interceptación coordinada.', 'Confirmar y despachar unidad más cercana.'];
  var CIERRE_PREC = ['Mantener observación.', 'Vehículo en seguimiento.', 'Atentos a nuevo paso por cámara.'];
  function al(a) { return a[Math.floor(Math.random() * a.length)]; }

  // Normaliza el motivo a una frase hablada natural.
  function motivoHablado(motivo, estado) {
    var t = String(motivo || estado || '').toLowerCase();
    if (/robo con violencia/.test(t)) return 'Encargo vigente por robo con violencia';
    if (/clonad|clonaci/.test(t)) return 'Posible patente clonada';
    if (/encargo|robo|hurto/.test(t)) return 'Encargo vigente por robo';
    if (/orden|requer|busca/.test(t)) return 'Vehículo requerido';
    return motivo ? ('Motivo: ' + motivo) : 'Vehículo en lista de alerta';
  }

  function construir(e, motivo) {
    var critica = e.nivel === 'CRITICA';
    var lugar = e.pasaje || e.camara || '';
    var ubic = lugar ? ('Detectado en ' + lugar) : 'Detectado en la red de cámaras';
    if (e.comuna) ubic += ', comuna de ' + e.comuna;
    var cuando = haceCuanto(e.timestamp);
    var partes = [
      al(AP),
      'Vehículo detectado.',
      'Patente ' + deletrear(e.patente) + '.',
      motivoHablado(motivo, e.estado) + '.',
      ubic + '.',
    ];
    if (cuando) partes.push(cuando.charAt(0).toUpperCase() + cuando.slice(1) + '.');
    partes.push(critica ? al(CIERRE_CRIT) : al(CIERRE_PREC));
    return partes.join(' ');
  }

  function hablar(texto, critica) {
    try {
      var u = new SpeechSynthesisUtterance(texto);
      if (vozES) u.voice = vozES;
      u.lang = (vozES && vozES.lang) || 'es-ES';
      u.rate = critica ? 1.02 : 0.98;   // firme, no apurado
      u.pitch = 0.9;                     // tono bajo, de central de operaciones
      u.volume = 1;
      synth.speak(u);
    } catch (err) { /* el navegador puede bloquear la voz sin interacción previa */ }
  }

  var ultimoDicho = '';
  function locutar(e, motivo) {
    if (!e) return;
    // No repetir en cadena el mismo reporte exacto
    var clave = (e.patente || '') + '|' + (e.timestamp || '') + '|' + (e.id || '');
    if (clave === ultimoDicho) return;
    ultimoDicho = clave;
    // Si hay una cola larga acumulada, cortar para no quedarse atrás
    if (synth.speaking && synth.pending) synth.cancel();
    hablar(construir(e, motivo), e.nivel === 'CRITICA');
  }

  function silenciar() { try { synth.cancel(); } catch (err) { /* nada */ } ultimoDicho = ''; }

  // Ronda del demo: cada ~17 s locuta un reporte de las alertas actuales, para
  // que la consola dé "muchos" informes aunque no haya un evento nuevo.
  var idxRonda = 0;
  setInterval(function () {
    var d = window.__nexusVozData;
    if (!d || !d.demo || !d.sonido) return;
    if (synth.speaking || synth.pending) return;
    var a = d.alertas || [];
    if (!a.length) return;
    idxRonda = (idxRonda + 1) % a.length;
    var e = a[idxRonda];
    ultimoDicho = '';                     // la ronda sí puede repetir con el tiempo
    hablar(construir(e, e.motivo || e.estado), e.nivel === 'CRITICA');
  }, 17000);

  // Decir una frase libre (ATENEA conversando / confirmando una orden).
  function decir(texto, critica) {
    if (!texto) return;
    if (synth.speaking && synth.pending) synth.cancel();
    hablar(String(texto), !!critica);
  }

  window.NexusVoz = { locutar: locutar, silenciar: silenciar, decir: decir };
})();
