/* NEXUS · App de terreno: el celular del guardia o la patrulla. */
(() => {
  const $ = (id) => document.getElementById(id);
  const TZ = 'America/Santiago';
  const CLAVE = 'nexus-terreno-clave';
  const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };
  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

  // Link de vinculación: /terreno.html#k=nxu_...
  const enLink = new URLSearchParams(location.hash.slice(1)).get('k');
  if (enLink) { guardar(CLAVE, enLink); history.replaceState(null, '', location.pathname); }
  let clave = enLink || leer(CLAVE);

  const toast = (t) => { const e = $('toast'); e.textContent = t; e.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => e.classList.add('hidden'), 3000); };
  const hora = (iso) => new Date(iso).toLocaleTimeString('es-CL', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(ruta, opciones = {}) {
    const r = await fetch(ruta, { method: opciones.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-API-Key': clave },
      body: opciones.body ? JSON.stringify(opciones.body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { desvincular(); throw new Error(j.error || 'Clave inválida'); }
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }

  function desvincular() {
    guardar(CLAVE, null); clave = null;
    $('app').classList.add('hidden'); $('vincular').classList.remove('hidden');
  }

  // ---------------------------------------------------------- posición GPS
  let pos = null, ultimoEnvio = 0, estadoDeseado = null;
  async function enviarPosicion(forzar = false) {
    if (!pos || !clave || (!forzar && Date.now() - ultimoEnvio < 8000)) return;
    ultimoEnvio = Date.now();
    try { await api('/api/terreno/posicion', { method: 'POST', body: { lat: pos.lat, lng: pos.lng, precision: pos.precision, estado: estadoDeseado || undefined } }); estadoDeseado = null; }
    catch { /* reintenta */ }
  }
  function iniciarGps() {
    if (!('geolocation' in navigator)) { $('gps').textContent = 'Sin GPS'; $('gps').className = 'badge-alerta'; return; }
    navigator.geolocation.watchPosition((p) => {
      pos = { lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy) };
      $('gps').textContent = `GPS ±${pos.precision} m`; $('gps').className = 'badge-ok';
      enviarPosicion();
      pintarDistancia();
    }, () => { $('gps').textContent = 'GPS apagado'; $('gps').className = 'badge-alerta'; }, { enableHighAccuracy: true, maximumAge: 5000 });
  }

  // ---------------------------------------------------------------- misión
  let mision = null, misionVista = null;
  const SIGUIENTE = {
    asignado: ['en_camino', 'Voy en camino', 'bg-ok text-noche'],
    en_camino: ['en_lugar', 'Llegué al lugar', 'bg-precaucion text-noche'],
    en_lugar: ['resuelto', 'Resuelto', 'bg-placa text-placatinta'],
  };
  function distanciaKm(a, b) {
    const r = (x) => (x * Math.PI) / 180, R = 6371;
    const d = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(d));
  }
  function pintarDistancia() {
    if (!mision || mision.lat == null) { $('m-distancia').textContent = ''; return; }
    // La posición registrada por el centro de mando manda (en la demostración es simulada)
    const km = mision.unidad && mision.unidad.km != null ? mision.unidad.km : pos ? distanciaKm(pos, mision) : null;
    if (km == null) { $('m-distancia').textContent = 'Buscando su posición…'; return; }
    $('m-distancia').textContent = km < 1 ? `A ${Math.round(km * 1000)} m` : `A ${km.toFixed(1)} km`;
  }
  function alertar() {
    try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 600]); } catch { /* sin vibración */ }
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.3, 0.6].forEach((t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.25, ctx.currentTime + t); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18); });
    } catch { /* sin audio */ }
  }

  function pintar(datos) {
    const u = datos.unidad;
    $('u-nombre').textContent = u.nombre;
    if (u.id === 'DEMO-VISITA') $('nota-posicion').textContent = 'Demostración: su ubicación real no se guarda; el centro de mando lo ve en Linares.';
    $('u-detalle').textContent = `${u.id} · ${{ guardia: 'Guardia', patrulla: 'Patrulla', brigada: 'Brigada', bomberos: 'Bomberos', rescate: 'Rescate', tecnico: 'Técnico' }[u.tipo] || u.tipo}`;
    mision = datos.mision;
    if (mision && mision.id !== misionVista) { alertar(); misionVista = mision.id; toast('Nueva misión asignada'); }
    if (!mision) misionVista = null;
    $('sin-mision').classList.toggle('hidden', Boolean(mision));
    $('mision').classList.toggle('hidden', !mision);
    if (!mision) {
      const fuera = u.estado === 'fuera';
      $('estado-texto').textContent = fuera ? 'Fuera de servicio' : 'Disponible';
      $('estado-punto').className = `w-4 h-4 rounded-full mb-5 ${fuera ? 'bg-muted' : 'bg-ok'}`;
      $('btn-fuera').textContent = fuera ? 'Volver a disponible' : 'Pasar a fuera de servicio';
      $('btn-fuera').dataset.estado = fuera ? 'disponible' : 'fuera';
      return;
    }
    $('m-prioridad').textContent = { alta: 'Prioridad alta', media: 'Prioridad media', baja: 'Prioridad baja' }[mision.prioridad];
    $('m-prioridad').className = mision.prioridad === 'alta' ? 'badge-alerta' : mision.prioridad === 'media' ? 'badge-precaucion' : 'badge-gris';
    $('m-estado').textContent = mision.nombreEstado;
    $('m-numero').textContent = `#${mision.id} · ${hora(mision.creado)}`;
    $('m-titulo').textContent = mision.titulo;
    $('m-detalle').textContent = mision.detalle || '';
    $('m-navegar').href = mision.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${mision.lat},${mision.lng}` : '#';
    const sig = SIGUIENTE[mision.estado];
    $('m-accion').classList.toggle('hidden', !sig);
    if (sig) { $('m-accion').textContent = sig[1]; $('m-accion').dataset.accion = sig[0]; $('m-accion').className = `w-full py-5 rounded-lg font-vial text-2xl font-semibold tracking-wide ${sig[2]}`; }
    $('m-bitacora').innerHTML = '';
    for (const b of mision.bitacora || []) {
      const li = document.createElement('li');
      li.className = 'px-5 py-2.5 flex gap-3';
      const h = document.createElement('span'); h.className = 'text-muted font-vial shrink-0'; h.textContent = hora(b.ts);
      const t = document.createElement('span'); t.textContent = `${b.accion}${b.nota ? `: ${b.nota}` : ''}`;
      li.append(h, t); $('m-bitacora').appendChild(li);
    }
    pintarDistancia();
  }

  async function refrescar() {
    if (!clave) return;
    try { pintar(await api('/api/terreno/mision')); } catch (e) { if (clave) toast(e.message); }
  }

  // --------------------------------------------- comando de voz (el audífono)
  const ordenesVistas = {};
  let primerSondeoOrdenes = true;
  function decir(texto, urgente) {
    try {
      if (!('speechSynthesis' in window)) return;
      const u = new SpeechSynthesisUtterance(texto);
      u.lang = 'es-CL'; u.rate = urgente ? 1.05 : 0.98; u.pitch = 0.95;
      const vs = window.speechSynthesis.getVoices() || [];
      const es = vs.find((v) => (v.lang || '').toLowerCase().indexOf('es') === 0); if (es) u.voice = es;
      window.speechSynthesis.speak(u);
    } catch { /* el navegador puede bloquear la voz */ }
  }
  async function acusar(id, boton) {
    try { await api(`/api/terreno/ordenes/${id}/ack`, { method: 'POST' }); if (boton) { boton.textContent = 'Enterado ✓'; boton.classList.add('listo'); boton.disabled = true; } }
    catch (e) { toast(e.message); }
  }
  function pintarOrden(o) {
    const cont = $('ordenes'); if (!cont) return;
    const div = document.createElement('div');
    div.className = 'ter-orden' + (o.prioridad === 'urgente' ? ' urg' : '');
    const h = document.createElement('div'); h.className = 'oh';
    const d = document.createElement('span'); d.className = 'd';
    const ht = document.createElement('span'); ht.textContent = (o.prioridad === 'urgente' ? 'ORDEN URGENTE · ' : 'ORDEN · ') + hora(o.ts) + ' · ' + o.emisor;
    h.append(d, ht);
    const tx = document.createElement('div'); tx.className = 'ot'; tx.textContent = o.texto;
    const bt = document.createElement('button'); bt.className = 'oa' + (o.acusada ? ' listo' : '');
    bt.textContent = o.acusada ? 'Enterado ✓' : 'Enterado'; bt.disabled = !!o.acusada;
    if (!o.acusada) bt.addEventListener('click', () => acusar(o.id, bt));
    div.append(h, tx, bt);
    cont.insertBefore(div, cont.firstChild);
    while (cont.children.length > 4) cont.removeChild(cont.lastChild);
  }
  // --------------------------------------------- chat de equipo
  let ultimoChatId = 0;
  function pintarChat(m) {
    const cont = $('ter-chat'); if (!cont) return;
    const mio = m.autorTipo === 'unidad';
    const b = document.createElement('div');
    b.className = 'b ' + (mio ? 'mio' : 'otro');
    let html = `<div class="m">${esc(m.autor)} · ${hora(m.ts)}</div>${esc(m.texto)}`;
    if (m.lat != null && m.lng != null) {
      html += `<br><a class="chat-ubic" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${m.lat},${m.lng}">📍 Ver ubicación</a>`;
    }
    b.innerHTML = html;
    cont.appendChild(b);
  }
  async function compartirUbicacion() {
    let aqui = pos;
    if (!aqui && navigator.geolocation) {
      try { aqui = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no, { timeout: 8000 })); }
      catch { toast('No pude obtener tu ubicación'); return; }
    }
    if (!aqui) { toast('Ubicación no disponible'); return; }
    try { await api('/api/terreno/chat', { method: 'POST', body: { canal: 'general', texto: '📍 Mi ubicación', lat: aqui.lat, lng: aqui.lng } }); await refrescarChat(); }
    catch (e) { toast(e.message); }
  }
  async function refrescarChat() {
    if (!clave) return;
    let msgs;
    try { msgs = await api('/api/terreno/chat?canal=general&desde=' + ultimoChatId); } catch { return; }
    if (msgs && msgs.length) {
      const c = $('ter-chat');
      const cerca = c ? (c.scrollTop + c.clientHeight > c.scrollHeight - 60) : true;
      msgs.forEach((m) => { pintarChat(m); ultimoChatId = Math.max(ultimoChatId, m.id); });
      if (c && cerca) c.scrollTop = c.scrollHeight;
    }
  }
  async function enviarChat(ev) {
    ev.preventDefault();
    const inp = $('ter-chat-in'); const texto = (inp.value || '').trim();
    if (!texto) return;
    inp.value = '';
    try { await api('/api/terreno/chat', { method: 'POST', body: { canal: 'general', texto } }); await refrescarChat(); }
    catch (e) { inp.value = texto; toast(e.message); }
  }

  async function refrescarOrdenes() {
    if (!clave) return;
    let filas;
    try { filas = await api('/api/terreno/ordenes'); } catch { return; }
    const nuevas = (filas || []).filter((o) => !ordenesVistas[o.id]).sort((a, b) => a.id - b.id);
    nuevas.forEach((o) => { ordenesVistas[o.id] = true; });
    if (primerSondeoOrdenes) {
      primerSondeoOrdenes = false;
      // Al abrir: muestra la última orden sin acusar, sin repetir todo el historial en voz
      const pend = nuevas.filter((o) => !o.acusada);
      const ultima = pend[pend.length - 1];
      nuevas.slice(-3).forEach(pintarOrden);
      if (ultima) decir(ultima.texto, ultima.prioridad === 'urgente');
      return;
    }
    nuevas.forEach((o) => { pintarOrden(o); if (!o.acusada) decir(o.texto, o.prioridad === 'urgente'); if (navigator.vibrate) navigator.vibrate(o.prioridad === 'urgente' ? [120, 60, 120] : 120); });
  }

  async function accion(acc, nota) {
    try { await api(`/api/terreno/mision/${mision.id}`, { method: 'POST', body: { accion: acc, nota } }); await refrescar(); }
    catch (e) { toast(e.message); }
  }
  $('m-accion').addEventListener('click', () => {
    const acc = $('m-accion').dataset.accion;
    if (acc === 'resuelto') {
      const nota = prompt('¿Cómo se resolvió? (ej. vehículo recuperado, persona trasladada, falsa alarma)');
      if (nota === null) return;
      return accion(acc, nota);
    }
    accion(acc);
  });
  $('m-apoyo').addEventListener('click', () => {
    const nota = prompt('Pedir apoyo: ¿qué necesita?', 'Necesito apoyo urgente');
    if (nota !== null) accion('apoyo', nota).then(() => toast('Apoyo pedido. El centro de mando tiene su ubicación.'));
  });
  $('m-nota').addEventListener('click', () => { const n = prompt('Nota para el centro de mando'); if (n) accion('nota', n); });
  $('btn-fuera').addEventListener('click', () => { estadoDeseado = $('btn-fuera').dataset.estado; enviarPosicion(true).then(refrescar); if (!pos) toast('Active el GPS para informar su estado'); });
  $('btn-desvincular').addEventListener('click', () => { if (confirm('¿Desvincular este celular de la unidad?')) desvincular(); });
  $('form-clave').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clave = $('clave').value.trim();
    try { const d = await api('/api/terreno/mision'); guardar(CLAVE, clave); arrancar(d); }
    catch (e) { $('error-clave').textContent = e.message; $('error-clave').classList.remove('hidden'); }
  });

  function arrancar(datos) {
    $('vincular').classList.add('hidden'); $('app').classList.remove('hidden');
    if (datos) pintar(datos);
    iniciarGps();
    refrescarOrdenes();
    // chat de equipo
    const chatWrap = $('ter-chat-wrap');
    if (chatWrap) chatWrap.classList.remove('hidden');
    const chatForm = $('ter-chat-form');
    if (chatForm && !chatForm.dataset.listo) { chatForm.dataset.listo = '1'; chatForm.addEventListener('submit', enviarChat); }
    const ubicBtn = $('ter-ubic-btn');
    if (ubicBtn && !ubicBtn.dataset.listo) { ubicBtn.dataset.listo = '1'; ubicBtn.addEventListener('click', compartirUbicacion); }
    refrescarChat();
    setInterval(() => { if (!document.hidden) refrescar(); }, 4000);
    setInterval(() => { if (!document.hidden) refrescarOrdenes(); }, 5000);
    setInterval(() => { if (!document.hidden) refrescarChat(); }, 4000);
    setInterval(() => enviarPosicion(), 10000);
  }
  if (clave) { refrescar().then(() => { if (clave) arrancar(); }); } else { $('vincular').classList.remove('hidden'); }
})();
