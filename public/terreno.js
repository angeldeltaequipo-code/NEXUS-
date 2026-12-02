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
    setInterval(() => { if (!document.hidden) refrescar(); }, 4000);
    setInterval(() => enviarPosicion(), 10000);
  }
  if (clave) { refrescar().then(() => { if (clave) arrancar(); }); } else { $('vincular').classList.remove('hidden'); }
})();
