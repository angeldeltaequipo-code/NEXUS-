/* NEXUS-LPR — Centro de Comando (cliente) */
'use strict';

const $ = (id) => document.getElementById(id);
const TZ = 'America/Santiago';
let yo = null;
let ultimoIdAlerta = null;   // para no sonar con alertas antiguas al cargar
let sonidoActivo = localStorage.getItem('nexus_sonido') !== 'off';
let tabActual = 'vivo';

// ------------------------------------------------------------ utilidades
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—');
const haceCuanto = (iso) => {
  if (!iso) return 'nunca';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return fechaHora(iso);
};

async function api(ruta, opciones = {}) {
  const r = await fetch(ruta, {
    ...opciones,
    headers: { ...(opciones.body ? { 'Content-Type': 'application/json' } : {}), ...(opciones.headers || {}) },
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  if (r.status === 401) { location.href = '/login.html'; throw new Error('Sesión expirada'); }
  const j = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) throw new Error(j?.error || `Error ${r.status}`);
  return j;
}

function toast(msg, tipo = 'ok') {
  const t = $('toast');
  t.textContent = msg;
  t.className = `fixed bottom-4 right-4 z-50 rounded-lg px-4 py-3 text-sm shadow-lg ${tipo === 'error' ? 'bg-red-600 text-white' : 'bg-primary text-white'}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 3500);
}

function abrirModal(titulo, html) {
  $('modal-titulo').textContent = titulo;
  $('modal-cuerpo').innerHTML = html;
  $('modal').classList.remove('hidden');
}
function cerrarModal() {
  $('modal').classList.add('hidden');
  $('modal-cuerpo').querySelectorAll('img').forEach((i) => i.src.startsWith('blob:') && URL.revokeObjectURL(i.src));
  $('modal-cuerpo').innerHTML = '';
}

function badgeEstado(e) {
  if (!e.nivel) return '<span class="badge-ok"><span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>ACCESO AUTORIZADO</span>';
  const cls = e.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion';
  return `<span class="${cls} max-w-[15rem]" title="${esc(e.estado)}"><span class="truncate min-w-0">${esc(e.estado)}</span></span>`;
}
const badgeNivel = (n) => (n === 'CRITICA' ? '<span class="badge-alerta">CRÍTICA</span>' : '<span class="badge-precaucion">PRECAUCIÓN</span>');

const COLORES = ['blanco', 'gris', 'negro', 'rojo', 'azul', 'verde', 'amarillo', 'naranjo', 'cafe', 'morado'];
const NOMBRE_COLOR = { cafe: 'café' };
const puntoColor = (c) => (COLORES.includes(c) ? `<span class="punto-color c-${c}" title="Color: ${NOMBRE_COLOR[c] || c}"></span>` : '');

/** Motivo de la búsqueda (obligatorio, queda en auditoría). null si falta. */
let exigirMotivo = true;
window.NexusMotivo = () => {
  const m = $('motivo').value.trim();
  if (exigirMotivo && m.length < 4) {
    toast('Indique el motivo de la búsqueda (N° de causa, parte o denuncia)', 'error');
    $('motivo').focus();
    return null;
  }
  return m;
};

function filaEvento(e, conUbicacion = true) {
  const foto = e.foto ? ` <button class="btn-mini ml-1" data-foto="${e.id}" data-patente="${esc(e.patente)}" title="Ver foto de evidencia">📷</button>` : '';
  return `<tr class="${e.nivel ? 'bg-red-50/50' : ''} hover:bg-slate-50">
    <td class="td font-mono text-xs text-muted whitespace-nowrap">${fechaHora(e.timestamp)}</td>
    <td class="td font-mono font-bold whitespace-nowrap">${puntoColor(e.color)}${esc(e.patente)}</td>
    <td class="td">${badgeEstado(e)}${foto}</td>
    ${conUbicacion ? `<td class="td text-muted whitespace-nowrap">${esc(e.pasaje)}</td>` : ''}
    <td class="td"><span class="chip-cam" title="${esc(e.pasaje)}">${esc(e.camara)}</span></td>
    <td class="td text-right font-mono text-xs">${esc(e.confianza)}</td></tr>`;
}

// --------------------------------------------------------- alerta sonora
let audioCtx = null;
function beep() {
  if (!sonidoActivo) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.08, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + t + 0.25);
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.26);
    });
  } catch { /* el navegador puede bloquear audio sin interacción previa */ }
}
function actualizarBotonSonido() {
  $('btn-sonido').innerHTML = sonidoActivo ? '🔔<span class="hidden sm:inline"> Sonido: activo</span>' : '🔕<span class="hidden sm:inline"> Sonido: apagado</span>';
}

// --------------------------------------------------------------- EN VIVO
async function refrescarVivo() {
  try {
    const [eventos, hotlist, resumen, camaras] = await Promise.all([
      api('/api/eventos'), api('/api/hotlist'), api('/api/resumen'), api('/api/camaras'),
    ]);
    $('estado-texto').textContent = 'OPERATIVO';
    $('estado-sistema').className = 'hidden sm:inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-medium text-emerald-700';

    $('kpi-lecturas').textContent = resumen.lecturas24h.toLocaleString('es-CL');
    $('kpi-alertas').textContent = resumen.alertas24h;
    $('kpi-hotlist').textContent = resumen.hotlist;
    $('kpi-camaras').textContent = `${resumen.camarasOnline}/${resumen.camarasTotal}`;
    $('kpi-camaras').className = `kpi-valor ${resumen.camarasTotal && resumen.camarasOnline < resumen.camarasTotal ? 'text-amber-600' : ''}`;
    $('kpi-confianza').textContent = resumen.confianzaPromedio != null ? `${resumen.confianzaPromedio}%` : '—';

    $('sin-eventos').classList.toggle('hidden', eventos.length > 0);
    $('tabla-eventos').innerHTML = eventos.map((e) => filaEvento(e, false)).join('');

    // Nueva alerta → banner + sonido
    const alertas = eventos.filter((e) => e.nivel);
    const ultima = alertas[0];
    if (ultima && ultimoIdAlerta !== null && ultima.id > ultimoIdAlerta) {
      $('banner-texto').textContent = `${ultima.nivel === 'CRITICA' ? 'ALERTA CRÍTICA' : 'PRECAUCIÓN'}: ${ultima.patente} — ${ultima.estado.replace('LISTA NEGRA: ', '')} · ${ultima.pasaje} (${ultima.camara})`;
      $('banner').classList.remove('hidden');
      beep();
    }
    if (ultimoIdAlerta === null || (ultima && ultima.id > ultimoIdAlerta)) ultimoIdAlerta = ultima ? ultima.id : 0;

    $('lista-hotlist').innerHTML = hotlist.length ? hotlist.map((h) => `
      <li class="px-5 py-3 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="font-mono font-bold text-sm">${esc(h.patente)}</p>
          <p class="text-xs text-muted truncate">${esc(h.motivo)}${h.vence ? ` · vence ${esc(h.vence)}` : ''}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">${badgeNivel(h.nivel)}
          <button class="btn-mini" data-quitar="${esc(h.patente)}" title="Quitar de la hotlist">✕</button></div>
      </li>`).join('') : '<li class="px-5 py-6 text-center text-sm text-muted">Sin encargos registrados</li>';

    $('lista-camaras-vivo').innerHTML = camaras.length ? camaras.map((c) => `
      <li class="px-5 py-3 flex items-center justify-between gap-3">
        <div class="min-w-0"><p class="text-sm font-medium truncate">${esc(c.nombre)} <span class="chip-cam">${esc(c.id)}</span></p>
        <p class="text-xs text-muted truncate">${esc(c.ubicacion)} · ${haceCuanto(c.ultimo_contacto)}</p></div>
        ${!c.activa ? '<span class="badge-gris">DESACTIVADA</span>' : c.online ? '<span class="badge-ok">EN LÍNEA</span>' : '<span class="badge-alerta">SIN SEÑAL</span>'}
      </li>`).join('') : '<li class="px-5 py-6 text-center text-sm text-muted">Sin cámaras. Regístrelas en la pestaña Cámaras.</li>';
  } catch (e) {
    $('estado-texto').textContent = 'SIN CONEXIÓN';
    $('estado-sistema').className = 'inline-flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200 px-3 py-1 text-xs font-medium text-red-700';
  }
}

$('form-hotlist').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const r = await api('/api/hotlist', { method: 'POST', body: {
      patente: $('f-patente').value, motivo: $('f-motivo').value, nivel: $('f-nivel').value, vence: $('f-vence').value || null,
    } });
    toast(`Encargo registrado: ${r.patente}`);
    ev.target.reset();
    refrescarVivo();
  } catch (e) { toast(e.message, 'error'); }
});

document.addEventListener('click', async (ev) => {
  const quitar = ev.target.closest('[data-quitar]');
  if (quitar) {
    const p = quitar.dataset.quitar;
    if (!confirm(`¿Quitar ${p} de la hotlist?`)) return;
    try { await api(`/api/hotlist/${encodeURIComponent(p)}`, { method: 'DELETE' }); toast(`${p} quitada`); refrescarVivo(); }
    catch (e) { toast(e.message, 'error'); }
  }
  const foto = ev.target.closest('[data-foto]');
  if (foto) {
    try {
      const r = await fetch(`/api/eventos/${foto.dataset.foto}/foto`);
      if (!r.ok) throw new Error('No se pudo cargar la foto');
      const url = URL.createObjectURL(await r.blob());
      abrirModal(`Evidencia · ${foto.dataset.patente}`, `<img src="${url}" alt="Foto de evidencia" class="w-full rounded-lg border border-slate-200">
        <p class="text-xs text-muted mt-3">Acceso registrado en auditoría. No difunda esta imagen fuera de la finalidad de seguridad.</p>`);
    } catch (e) { toast(e.message, 'error'); }
  }
});

// ------------------------------------------------------------- HISTORIAL
function paramsHistorial() {
  const p = new URLSearchParams();
  if ($('h-patente').value.trim()) p.set('patente', $('h-patente').value.trim());
  if ($('h-desde').value) p.set('desde', $('h-desde').value);
  if ($('h-hasta').value) p.set('hasta', $('h-hasta').value);
  if ($('h-camara').value) p.set('camara', $('h-camara').value);
  if ($('h-alertas').checked) p.set('solo_alertas', '1');
  p.set('motivo', $('motivo').value.trim());
  return p;
}
$('form-historial').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (window.NexusMotivo() === null) return;
  try {
    const filas = await api(`/api/historial?${paramsHistorial()}`);
    $('tabla-historial').innerHTML = filas.map((e) => filaEvento(e, true)).join('');
    $('historial-vacio').textContent = filas.length ? '' : 'Sin resultados para esos filtros.';
    $('historial-vacio').classList.toggle('hidden', filas.length > 0);
    toast(`${filas.length} resultado(s)`);
  } catch (e) { toast(e.message, 'error'); }
});
$('btn-suprimir').addEventListener('click', async () => {
  const p = $('h-patente').value.trim();
  if (!p) return toast('Escriba primero la patente en el filtro', 'error');
  const motivo = prompt(`Supresión de datos de ${p.toUpperCase()} (Ley 21.719).\nEsto borra TODAS sus lecturas y fotos. Indique el motivo o N° de solicitud:`);
  if (!motivo) return;
  try {
    const r = await api(`/api/historial?patente=${encodeURIComponent(p)}&motivo=${encodeURIComponent(motivo)}`, { method: 'DELETE' });
    toast(`${r.eliminados} registro(s) de ${r.patente} eliminados`);
    $('tabla-historial').innerHTML = '';
  } catch (e) { toast(e.message, 'error'); }
});
$('btn-csv').addEventListener('click', () => { if (window.NexusMotivo() !== null) location.href = `/api/historial.csv?${paramsHistorial()}`; });

// ----------------------------------------------------------- INVESTIGACIÓN
const fechaLocalISO = (v) => (v ? new Date(v).toISOString() : '');
const hora = (iso) => new Date(iso).toLocaleString('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

$('form-busqueda').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const motivo = window.NexusMotivo();
  if (motivo === null) return;
  const p = new URLSearchParams({ motivo });
  if ($('b-patente').value.trim()) p.set('patente', $('b-patente').value.trim());
  if ($('b-color').value) p.set('color', $('b-color').value);
  if ($('b-comuna').value.trim()) p.set('comuna', $('b-comuna').value.trim());
  if ($('b-camara').value) p.set('camara', $('b-camara').value);
  if ($('b-desde').value) p.set('desde', fechaLocalISO($('b-desde').value));
  if ($('b-hasta').value) p.set('hasta', fechaLocalISO($('b-hasta').value));
  if ($('b-alertas').checked) p.set('solo_alertas', '1');
  try {
    const r = await api(`/api/busqueda?${p}`);
    $('res-busqueda').classList.remove('hidden');
    $('res-busqueda-n').textContent = `${r.resultados.length} lecturas · ${r.patentes} patentes distintas${r.limite ? ' · se muestran las 1.000 más recientes' : ''}`;
    $('tabla-busqueda').innerHTML = r.resultados.map((e) => `
      <tr class="${e.nivel ? 'bg-red-50/50' : ''} hover:bg-slate-50">
        <td class="td font-mono text-xs text-muted whitespace-nowrap">${fechaHora(e.timestamp)}</td>
        <td class="td font-mono font-bold whitespace-nowrap"><button class="hover:underline" data-rastrear-inv="${esc(e.patente)}" title="Rastrear en el mapa">${esc(e.patente)}</button></td>
        <td class="td whitespace-nowrap">${e.color ? `${puntoColor(e.color)}${esc(NOMBRE_COLOR[e.color] || e.color)}` : '<span class="text-muted">—</span>'}</td>
        <td class="td">${badgeEstado(e)}${e.foto ? ` <button class="btn-mini ml-1" data-foto="${e.id}" data-patente="${esc(e.patente)}">📷</button>` : ''}</td>
        <td class="td text-muted whitespace-nowrap">${esc(e.comuna || e.pasaje)}</td>
        <td class="td"><span class="chip-cam">${esc(e.camara)}</span></td>
        <td class="td text-right font-mono text-xs">${esc(e.confianza)}</td>
      </tr>`).join('') || '<tr><td colspan="7" class="td text-center text-muted py-8">Sin resultados</td></tr>';
  } catch (e) { toast(e.message, 'error'); }
});

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-rastrear-inv]');
  if (!b) return;
  cambiarTab('mapa');
  $('ruta-patente').value = b.dataset.rastrearInv;
  window.NexusMapa.iniciar().then(() => window.NexusMapa.rastrear(b.dataset.rastrearInv));
});

let camarasCache = [];
function filaLugar() {
  const n = $('lugares').children.length + 1;
  const div = document.createElement('div');
  div.className = 'grid grid-cols-12 gap-2 items-end lugar';
  const ahora = new Date(), antes = new Date(Date.now() - 2 * 3600e3);
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  div.innerHTML = `
    <span class="col-span-12 text-xs font-semibold text-muted">Lugar ${n}</span>
    <select class="input col-span-12 sm:col-span-4 l-donde">
      <optgroup label="Comuna">${[...new Set(camarasCache.map((c) => c.comuna).filter(Boolean))].sort().map((c) => `<option value="comuna:${esc(c)}">${esc(c)}</option>`).join('')}</optgroup>
      <optgroup label="Cámara">${camarasCache.map((c) => `<option value="camara:${esc(c.id)}">${esc(c.id)}</option>`).join('')}</optgroup>
    </select>
    <input type="datetime-local" class="input col-span-6 sm:col-span-4 l-desde" value="${local(antes)}">
    <input type="datetime-local" class="input col-span-6 sm:col-span-4 l-hasta" value="${local(ahora)}">`;
  $('lugares').appendChild(div);
  div.querySelector('.l-donde').selectedIndex = Math.min(n - 1, div.querySelector('.l-donde').options.length - 1);
}
$('btn-lugar').addEventListener('click', () => { if ($('lugares').children.length < 6) filaLugar(); });

$('form-lugares').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const motivo = window.NexusMotivo();
  if (motivo === null) return;
  const lugares = [...$('lugares').querySelectorAll('.lugar')].map((d) => {
    const [tipo, valor] = d.querySelector('.l-donde').value.split(/:(.*)/s);
    return { [tipo]: valor, desde: fechaLocalISO(d.querySelector('.l-desde').value), hasta: fechaLocalISO(d.querySelector('.l-hasta').value) };
  });
  try {
    const r = await api('/api/busqueda/lugares', { method: 'POST', body: { lugares, motivo } });
    $('res-lugares').innerHTML = r.resultado.length ? `
      <p class="text-sm font-semibold mt-2">${r.resultado.length} vehículo(s) estuvieron en todos los lugares</p>
      <ul class="divide-y divide-slate-100">${r.resultado.map((v) => `
        <li class="py-2"><button class="font-mono font-bold hover:underline" data-rastrear-inv="${esc(v.patente)}">${esc(v.patente)}</button>
          <p class="text-xs text-muted">${v.avistamientos.map((a) => `L${a.lugar}: ${esc(a.comuna || '')} ${esc(a.camara)} ${hora(a.timestamp)}`).join(' · ')}</p></li>`).join('')}
      </ul>` : '<p class="text-sm text-muted mt-2">Ningún vehículo coincide en todos los lugares.</p>';
  } catch (e) { toast(e.message, 'error'); }
});

$('form-convoy').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const motivo = window.NexusMotivo();
  if (motivo === null) return;
  const p = new URLSearchParams({ patente: $('cv-patente').value.trim(), ventana: $('cv-ventana').value, minimo: $('cv-minimo').value, motivo });
  try {
    const r = await api(`/api/busqueda/convoy?${p}`);
    $('res-convoy').innerHTML = !r.lecturasObjetivo ? `<p class="text-sm text-muted mt-2">${esc(r.patente)} no tiene lecturas en los últimos 7 días.</p>`
      : r.resultado.length ? `
      <p class="text-sm font-semibold mt-2">${r.resultado.length} vehículo(s) viajan con ${esc(r.patente)} <span class="font-normal text-muted">(${r.lecturasObjetivo} lecturas analizadas)</span></p>
      <ul class="divide-y divide-slate-100">${r.resultado.map((v) => `
        <li class="py-2"><div class="flex items-center justify-between gap-2">
          <button class="font-mono font-bold hover:underline" data-rastrear-inv="${esc(v.patente)}">${puntoColor(v.color)}${esc(v.patente)}</button>
          <span class="badge-precaucion">${v.coincidencias} cámaras</span></div>
          <p class="text-xs text-muted mt-0.5">${v.avistamientos.map((a) => `${esc(a.comuna || a.camara)} (${a.diferenciaSeg >= 0 ? '+' : ''}${a.diferenciaSeg} s)`).join(' · ')}</p></li>`).join('')}
      </ul>` : `<p class="text-sm text-muted mt-2">Sin acompañantes frecuentes (${r.lecturasObjetivo} lecturas analizadas).</p>`;
  } catch (e) { toast(e.message, 'error'); }
});

async function cargarInvestigacion() {
  camarasCache = await api('/api/camaras');
  const sel = $('b-camara'), actual = sel.value;
  sel.innerHTML = '<option value="">Todas</option>' + camarasCache.map((c) => `<option value="${esc(c.id)}">${esc(c.id)}</option>`).join('');
  sel.value = actual;
  if (!$('lugares').children.length) { filaLugar(); filaLugar(); }
}

// --------------------------------------------------------------- CÁMARAS
const ETIQ_CON = { fibra: 'Fibra', '4g': '4G', starlink: 'Starlink', radio: 'Radio' };
async function cargarCamaras() {
  const camaras = await api('/api/camaras');
  $('camaras-vacio').classList.toggle('hidden', camaras.length > 0);
  const admin = yo.rol === 'admin';
  $('tabla-camaras').innerHTML = camaras.map((c) => `
    <tr class="hover:bg-slate-50">
      <td class="td font-mono font-semibold">${esc(c.id)}</td><td class="td">${esc(c.nombre)}</td>
      <td class="td text-muted">${esc(c.comuna || c.ubicacion)}${c.region ? `<span class="block text-xs">${esc(c.region)}</span>` : ''}</td>
      <td class="td text-xs whitespace-nowrap">${esc(ETIQ_CON[c.conectividad] || c.conectividad)} · ${c.energia === 'solar' ? 'Solar' : 'Red'}${c.telemetria && c.telemetria.bateria_pct != null ? ` · <span class="${c.bateria_baja ? 'text-amber-600 font-semibold' : ''}">${c.telemetria.bateria_pct}%</span>` : ''}${c.lat == null ? ' · <span class="text-amber-600">sin coordenadas</span>' : ''}</td>
      <td class="td">${!c.activa ? '<span class="badge-gris">DESACTIVADA</span>' : c.online ? '<span class="badge-ok">EN LÍNEA</span>' : '<span class="badge-alerta">SIN SEÑAL</span>'}</td>
      <td class="td text-muted text-xs">${haceCuanto(c.ultimo_contacto)}</td>
      ${admin ? `<td class="td text-right whitespace-nowrap">
        <button class="btn-mini" data-rotar="${esc(c.id)}">Nueva clave</button>
        <button class="btn-mini" data-toggle-cam="${esc(c.id)}" data-activa="${c.activa}">${c.activa ? 'Desactivar' : 'Activar'}</button></td>` : ''}
    </tr>`).join('');
  const sel = $('h-camara'), actual = sel.value;
  sel.innerHTML = '<option value="">Todas</option>' + camaras.map((c) => `<option value="${esc(c.id)}">${esc(c.id)}</option>`).join('');
  sel.value = actual;
}
function mostrarClave(id, key) {
  $('clave-cam').textContent = id;
  $('clave-valor').textContent = key;
  $('clave-nueva').classList.remove('hidden');
  $('clave-nueva').scrollIntoView({ behavior: 'smooth' });
}
$('btn-copiar').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('clave-valor').textContent); toast('Clave copiada'); }
  catch { toast('Seleccione y copie la clave manualmente', 'error'); }
});
$('form-camara').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const r = await api('/api/camaras', { method: 'POST', body: {
      id: $('c-id').value, nombre: $('c-nombre').value, ubicacion: $('c-ubicacion').value,
      region: $('c-region').value, comuna: $('c-comuna').value, lat: $('c-lat').value, lng: $('c-lng').value,
      conectividad: $('c-conectividad').value, energia: $('c-energia').value,
    } });
    ev.target.reset(); mostrarClave(r.id, r.apiKey); cargarCamaras();
  } catch (e) { toast(e.message, 'error'); }
});
document.addEventListener('click', async (ev) => {
  const rotar = ev.target.closest('[data-rotar]');
  if (rotar) {
    if (!confirm(`¿Generar nueva clave para ${rotar.dataset.rotar}? La anterior dejará de funcionar de inmediato.`)) return;
    try { const r = await api(`/api/camaras/${encodeURIComponent(rotar.dataset.rotar)}/rotar`, { method: 'POST' }); mostrarClave(r.id, r.apiKey); }
    catch (e) { toast(e.message, 'error'); }
  }
  const tog = ev.target.closest('[data-toggle-cam]');
  if (tog) {
    try { await api(`/api/camaras/${encodeURIComponent(tog.dataset.toggleCam)}`, { method: 'PATCH', body: { activa: tog.dataset.activa !== 'true' } }); cargarCamaras(); }
    catch (e) { toast(e.message, 'error'); }
  }
});

// -------------------------------------------------------------- USUARIOS
async function cargarUsuarios() {
  const us = await api('/api/usuarios');
  $('tabla-usuarios').innerHTML = us.map((u) => `
    <tr class="hover:bg-slate-50">
      <td class="td font-medium">${esc(u.usuario)}</td>
      <td class="td">${u.rol === 'admin' ? '<span class="badge-precaucion">ADMIN</span>' : '<span class="badge-gris">OPERADOR</span>'}</td>
      <td class="td text-sm">${u.comuna ? esc(u.comuna) : '<span class="text-muted">Nacional</span>'}</td>
      <td class="td">${u.activo ? '<span class="badge-ok">ACTIVO</span>' : '<span class="badge-gris">INACTIVO</span>'}</td>
      <td class="td"><div class="flex flex-wrap gap-1">${u.dosFactores ? '<span class="badge-ok">2 PASOS</span>' : `<span class="${u.rol === 'admin' ? 'badge-alerta' : 'badge-gris'}">SIN 2 PASOS</span>`}${u.bloqueado ? '<span class="badge-alerta">BLOQUEADO</span>' : ''}</div></td>
      <td class="td text-muted text-xs">${u.ultimo_login ? fechaHora(u.ultimo_login) : '—'}</td>
      <td class="td text-right whitespace-nowrap">${u.id !== yo.id ? `
        ${u.bloqueado ? `<button class="btn-mini" data-usr-accion="desbloquear" data-id="${u.id}">Desbloquear</button>` : ''}
        ${u.dosFactores ? `<button class="btn-mini" data-usr-accion="reiniciar2fa" data-id="${u.id}" data-nombre="${esc(u.usuario)}">Reiniciar 2 pasos</button>` : ''}
        <button class="btn-mini" data-usr-accion="cerrarSesiones" data-id="${u.id}">Cerrar sesiones</button>
        <button class="btn-mini" data-toggle-user="${u.id}" data-activo="${u.activo}">${u.activo ? 'Desactivar' : 'Activar'}</button>` : '<span class="text-xs text-muted">(usted)</span>'}</td>
    </tr>`).join('');
}
$('form-usuario').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    await api('/api/usuarios', { method: 'POST', body: { usuario: $('u-usuario').value.trim(), password: $('u-password').value, rol: $('u-rol').value, comuna: $('u-comuna').value.trim() || null } });
    ev.target.reset(); toast('Usuario creado'); cargarUsuarios();
  } catch (e) { toast(e.message, 'error'); }
});
document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-toggle-user]');
  if (!t) return;
  try { await api(`/api/usuarios/${t.dataset.toggleUser}`, { method: 'PATCH', body: { activo: t.dataset.activo !== 'true' } }); cargarUsuarios(); }
  catch (e) { toast(e.message, 'error'); }
});

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-usr-accion]');
  if (!b) return;
  const accion = b.dataset.usrAccion;
  if (accion === 'reiniciar2fa' && !confirmarAccion(`¿Reiniciar la verificación en dos pasos de ${b.dataset.nombre}? Deberá configurarla de nuevo.`)) return;
  try {
    await api(`/api/usuarios/${b.dataset.id}`, { method: 'PATCH', body: { [accion]: true } });
    toast({ desbloquear: 'Cuenta desbloqueada', reiniciar2fa: 'Verificación en dos pasos reiniciada', cerrarSesiones: 'Sesiones cerradas' }[accion]);
    cargarUsuarios();
  } catch (e) { toast(e.message, 'error'); }
});
// Confirmación sin diálogos bloqueantes del navegador: segundo clic en 4 s
function confirmarAccion(texto) {
  const ahora = Date.now();
  if (confirmarAccion.ultimo === texto && ahora - confirmarAccion.t < 4000) { confirmarAccion.ultimo = null; return true; }
  confirmarAccion.ultimo = texto; confirmarAccion.t = ahora;
  toast(`${texto} Pulse de nuevo para confirmar.`);
  return false;
}

// ---------------------------------------------------- SEGURIDAD DE LA CUENTA
function equipo(agente = '') {
  const nav = /Edg\//.test(agente) ? 'Edge' : /Chrome\//.test(agente) ? 'Chrome' : /Firefox\//.test(agente) ? 'Firefox' : /Safari\//.test(agente) ? 'Safari' : 'Navegador';
  const so = /Android/.test(agente) ? 'Android' : /iPhone|iPad/.test(agente) ? 'iOS' : /Windows/.test(agente) ? 'Windows' : /Mac OS/.test(agente) ? 'macOS' : /Linux/.test(agente) ? 'Linux' : '';
  return agente ? `${nav}${so ? ' · ' + so : ''}` : 'Desconocido';
}

let modalObligatorio = false;
async function abrirSeguridad({ obligatorio = false } = {}) {
  modalObligatorio = obligatorio;
  const s = await api('/api/yo/seguridad');
  const dosPasos = s.dosFactores
    ? `<div class="flex items-start justify-between gap-4">
         <div><p class="font-medium text-emerald-700">✓ Activa</p>
         <p class="text-xs text-muted mt-1">Quedan ${s.codigosRestantes} códigos de recuperación.${s.codigosRestantes < 3 ? ' <b class="text-red-700">Pocos: reinicie la verificación para obtener nuevos.</b>' : ''}</p></div>
         ${s.dosFactoresObligatorio ? '<span class="badge-gris">OBLIGATORIA</span>' : '<button id="seg-desactivar" class="btn-mini">Desactivar</button>'}
       </div>`
    : `<p class="text-sm">${obligatorio ? '<b>Como administrador debe activarla antes de continuar.</b> ' : ''}Además de la contraseña, se pedirá un código de 6 dígitos de una app en su celular (Google Authenticator, Microsoft Authenticator, Authy…).</p>
       <form id="seg-iniciar" class="mt-3 flex gap-2"><input id="seg-pass" type="password" required placeholder="Su contraseña" class="input" autocomplete="current-password"><button class="btn-primario whitespace-nowrap">Activar</button></form>
       <div id="seg-paso2" class="hidden mt-4"></div>`;
  const sesiones = s.sesiones.map((x) => `
    <tr><td class="td">${esc(equipo(x.agente))}${x.actual ? ' <span class="badge-ok">ESTA</span>' : ''}</td>
    <td class="td font-mono text-xs">${esc(x.ip || '—')}</td><td class="td text-xs text-muted">${fechaHora(x.ultimo_uso || x.creada)}</td>
    <td class="td text-right">${x.actual ? '' : `<button class="btn-mini" data-cerrar-sesion="${x.id}">Cerrar</button>`}</td></tr>`).join('');
  abrirModal(obligatorio ? 'Active la verificación en dos pasos' : 'Seguridad de la cuenta', `
    <div class="space-y-6 max-w-xl">
      <section><h4 class="kpi-label mb-2">Verificación en dos pasos</h4>${dosPasos}</section>
      ${obligatorio ? '' : `<section>
        <div class="flex items-center justify-between mb-2"><h4 class="kpi-label">Sesiones abiertas</h4>
        ${s.sesiones.length > 1 ? '<button id="seg-cerrar-otras" class="btn-mini">Cerrar las demás</button>' : ''}</div>
        <table class="w-full text-sm"><tbody class="divide-y divide-slate-100">${sesiones}</tbody></table>
        <p class="text-xs text-muted mt-2">Las sesiones se cierran solas tras ${s.inactividadMin} min sin uso.
        Último ingreso: ${s.ultimoLogin ? fechaHora(s.ultimoLogin) : '—'}${s.ultimoIp ? ` desde ${esc(s.ultimoIp)}` : ''}.</p>
      </section>`}
      ${obligatorio ? '<button id="seg-salir" class="text-xs text-muted underline">Cerrar sesión</button>' : ''}
    </div>`);
  $('modal-cerrar').classList.toggle('hidden', obligatorio);

  $('seg-iniciar')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const r = await api('/api/yo/2fa/iniciar', { method: 'POST', body: { password: $('seg-pass').value } });
      $('seg-iniciar').classList.add('hidden');
      const paso2 = $('seg-paso2');
      paso2.classList.remove('hidden');
      paso2.innerHTML = `
        <div class="flex flex-col sm:flex-row gap-4 items-start">
          <img src="${r.qr}" alt="Código QR" class="w-44 h-44 border border-slate-200 rounded-lg p-1 bg-white">
          <div class="text-sm space-y-2">
            <p>1. Escanee el código con su app de autenticación.</p>
            <p class="text-xs text-muted">¿No puede escanear? Ingrese esta clave:<br><code class="font-mono text-xs break-all select-all">${esc(r.secreto.replace(/(.{4})/g, '$1 ').trim())}</code></p>
            <p>2. Escriba el código de 6 dígitos que muestra:</p>
            <form id="seg-activar" class="flex gap-2"><input id="seg-codigo" inputmode="numeric" maxlength="6" required placeholder="123456" class="input font-mono tracking-widest" autocomplete="one-time-code"><button class="btn-primario">Confirmar</button></form>
          </div>
        </div>`;
      $('seg-codigo').focus();
      $('seg-activar').addEventListener('submit', async (e2) => {
        e2.preventDefault();
        try {
          const a = await api('/api/yo/2fa/activar', { method: 'POST', body: { codigo: $('seg-codigo').value.trim() } });
          mostrarCodigos(a.codigosRecuperacion);
        } catch (e) { toast(e.message, 'error'); }
      });
    } catch (e) { toast(e.message, 'error'); }
  });
  $('seg-desactivar')?.addEventListener('click', () => {
    $('seg-desactivar').outerHTML = `<form id="seg-off" class="space-y-2 w-56"><input id="off-pass" type="password" required placeholder="Contraseña" class="input">
      <input id="off-cod" required placeholder="Código" class="input font-mono"><button class="btn-mini w-full">Confirmar desactivación</button></form>`;
    $('seg-off').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try { await api('/api/yo/2fa/desactivar', { method: 'POST', body: { password: $('off-pass').value, codigo: $('off-cod').value } }); toast('Verificación en dos pasos desactivada'); abrirSeguridad(); }
      catch (e) { toast(e.message, 'error'); }
    });
  });
  $('seg-cerrar-otras')?.addEventListener('click', async () => {
    try { const r = await api('/api/yo/sesiones/cerrar-otras', { method: 'POST' }); toast(`${r.cerradas} sesión(es) cerrada(s)`); abrirSeguridad(); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('seg-salir')?.addEventListener('click', () => $('btn-salir').click());
}

function mostrarCodigos(codigos) {
  const texto = `NEXUS-LPR · Códigos de recuperación de ${yo.usuario}\nCada código sirve UNA vez si pierde el celular.\n\n${codigos.join('\n')}\n`;
  $('modal-titulo').textContent = 'Guarde sus códigos de recuperación';
  $('modal-cuerpo').innerHTML = `
    <div class="max-w-md space-y-4">
      <p class="text-sm">La verificación en dos pasos quedó <b class="text-emerald-700">activa</b>. Si pierde el celular, podrá entrar con uno de estos códigos (cada uno sirve una vez). <b>No se volverán a mostrar.</b></p>
      <div class="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 border border-slate-200 p-4 font-mono text-sm text-center">${codigos.map((c) => `<span>${esc(c)}</span>`).join('')}</div>
      <div class="flex gap-2"><button id="cod-descargar" class="btn-mini">Descargar .txt</button><button id="cod-listo" class="btn-primario flex-1">Ya los guardé</button></div>
    </div>`;
  $('cod-descargar').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([texto], { type: 'text/plain' }));
    a.download = `nexus-lpr-recuperacion-${yo.usuario}.txt`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('cod-listo').addEventListener('click', () => { if (modalObligatorio) location.reload(); else abrirSeguridad(); });
}
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-cerrar-sesion]');
  if (!b) return;
  try { await api(`/api/yo/sesiones/${b.dataset.cerrarSesion}`, { method: 'DELETE' }); toast('Sesión cerrada'); abrirSeguridad(); }
  catch (e) { toast(e.message, 'error'); }
});

// ---------------------------------------------------------- RED NACIONAL
async function cargarRed() {
  const [c, nodos] = await Promise.all([api('/api/config'), api('/api/nodos')]);
  const f = c.federacion;
  $('red-estado').innerHTML = f.hub
    ? `Este servidor es un <b>nodo comunal</b> conectado al hub <span class="font-mono">${esc(f.hub)}</span>.
       Encargos nacionales recibidos: <b>${f.hotlistNacional}</b> · alertas pendientes de envío: <b>${f.pendientes}</b>
       ${f.ultimaSync ? ` · última sincronización ${haceCuanto(f.ultimaSync)}` : ''}${f.error ? ` · <span class="text-red-700">${esc(f.error)}</span>` : ''}`
    : `Este servidor funciona como <b>servidor principal</b>${nodos.length ? ` de una red de ${nodos.length} municipio(s)` : ''}. Los encargos que registre aquí se comparten con todos los municipios conectados, y sus alertas llegan a este panel.`;
  $('nodos-vacio').classList.toggle('hidden', nodos.length > 0);
  $('tabla-nodos').innerHTML = nodos.map((n) => `
    <tr class="hover:bg-slate-50">
      <td class="td font-mono font-semibold">${esc(n.id)}</td><td class="td">${esc(n.nombre)}</td>
      <td class="td text-muted">${esc([n.comuna, n.region].filter(Boolean).join(', '))}</td>
      <td class="td">${!n.activo ? '<span class="badge-gris">DESACTIVADO</span>' : n.online ? '<span class="badge-ok">CONECTADO</span>' : '<span class="badge-alerta">SIN CONTACTO</span>'}</td>
      <td class="td text-xs text-muted">${haceCuanto(n.ultimo_contacto)}</td>
      <td class="td text-right"><button class="btn-mini" data-toggle-nodo="${esc(n.id)}" data-activo="${n.activo}">${n.activo ? 'Desactivar' : 'Activar'}</button></td>
    </tr>`).join('');
}
$('form-nodo').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const r = await api('/api/nodos', { method: 'POST', body: { id: $('n-id').value, nombre: $('n-nombre').value, region: $('n-region').value || null, comuna: $('n-comuna').value || null } });
    ev.target.reset();
    $('clave-nodo-id').textContent = r.id; $('clave-nodo-valor').textContent = r.apiKey; $('clave-nodo').classList.remove('hidden');
    cargarRed();
  } catch (e) { toast(e.message, 'error'); }
});
document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-toggle-nodo]');
  if (!t) return;
  try { await api(`/api/nodos/${encodeURIComponent(t.dataset.toggleNodo)}`, { method: 'PATCH', body: { activo: t.dataset.activo !== 'true' } }); cargarRed(); }
  catch (e) { toast(e.message, 'error'); }
});

// ------------------------------------------------------------- AUDITORÍA
async function cargarAuditoria() {
  const filas = await api('/api/auditoria');
  $('tabla-auditoria').innerHTML = filas.map((a) => `
    <tr class="hover:bg-slate-50">
      <td class="td font-mono text-xs text-muted whitespace-nowrap">${fechaHora(a.ts)}</td>
      <td class="td">${esc(a.usuario)}</td><td class="td font-mono text-xs">${esc(a.accion)}</td>
      <td class="td text-xs text-muted break-all">${esc(a.detalle)}</td><td class="td text-xs text-muted">${esc(a.ip)}</td>
    </tr>`).join('');
}

$('btn-verificar-auditoria').addEventListener('click', async () => {
  const caja = $('auditoria-integridad');
  try {
    const r = await api('/api/auditoria/verificar');
    caja.className = `mx-5 mt-4 rounded-lg border px-4 py-3 text-sm ${r.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}`;
    caja.innerHTML = r.ok
      ? `✓ <b>Bitácora íntegra.</b> ${r.registros} registros firmados verificados; ninguno fue alterado ni borrado.`
      : `⚠ <b>Bitácora alterada</b> en el registro #${esc(r.rotoEn)}: ${esc(r.razon)}. Conserve una copia del equipo y revise los accesos al servidor.`;
    cargarAuditoria();
  } catch (e) { toast(e.message, 'error'); }
});

// --------------------------------------------------------------- general
function cambiarTab(tab) {
  tabActual = tab;
  $('barra-motivo').classList.toggle('hidden', !['mapa', 'historial', 'investigacion'].includes(tab));
  if (tab === 'investigacion') cargarInvestigacion().catch((e) => toast(e.message, 'error'));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('tab-activa', b.dataset.tab === tab));
  if (tab === 'camaras') cargarCamaras().catch((e) => toast(e.message, 'error'));
  if (tab === 'usuarios') cargarUsuarios().catch((e) => toast(e.message, 'error'));
  if (tab === 'auditoria') cargarAuditoria().catch((e) => toast(e.message, 'error'));
  if (tab === 'historial') cargarCamaras().catch(() => {});
  if (tab === 'red') cargarRed().catch((e) => toast(e.message, 'error'));
  if (tab === 'mapa') window.NexusMapa.iniciar().then(() => window.NexusMapa.refrescar()).catch((e) => toast(e.message, 'error'));
}
$('tabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tab]'); if (b) cambiarTab(b.dataset.tab); });

$('banner-cerrar').addEventListener('click', () => $('banner').classList.add('hidden'));
$('modal-cerrar').addEventListener('click', () => { if (!modalObligatorio) cerrarModal(); });
$('modal').addEventListener('click', (ev) => { if (ev.target.id === 'modal' && !modalObligatorio) cerrarModal(); });
$('btn-seguridad').addEventListener('click', () => abrirSeguridad().catch((e) => toast(e.message, 'error')));
$('btn-sonido').addEventListener('click', () => {
  sonidoActivo = !sonidoActivo;
  localStorage.setItem('nexus_sonido', sonidoActivo ? 'on' : 'off');
  actualizarBotonSonido();
  if (sonidoActivo) beep();
});
$('btn-usuario').addEventListener('click', () => $('menu-usuario').classList.toggle('hidden'));
document.addEventListener('click', (ev) => { if (!ev.target.closest('#btn-usuario')) $('menu-usuario').classList.add('hidden'); });
$('btn-salir').addEventListener('click', async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/login.html'; });
$('btn-password').addEventListener('click', () => {
  abrirModal('Cambiar contraseña', `
    <form id="form-pass" class="space-y-3 max-w-sm">
      <input id="p-actual" type="password" required placeholder="Contraseña actual" class="input" autocomplete="current-password">
      <input id="p-nueva" type="password" required minlength="12" placeholder="Nueva contraseña (mín. 12)" class="input" autocomplete="new-password">
      <p class="text-xs text-muted">Use una frase de 16+ caracteres, o 12+ combinando mayúsculas, minúsculas, números y símbolos. Se cerrará la sesión en sus otros equipos.</p>
      <button class="btn-primario w-full">Guardar</button>
    </form>`);
  $('form-pass').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try { await api('/api/yo/password', { method: 'POST', body: { actual: $('p-actual').value, nueva: $('p-nueva').value } }); cerrarModal(); toast('Contraseña actualizada'); }
    catch (e) { toast(e.message, 'error'); }
  });
});

setInterval(() => { $('reloj').textContent = new Date().toLocaleTimeString('es-CL', { timeZone: TZ, hour12: false }); }, 1000);

(async function iniciar() {
  try { yo = await api('/api/yo'); } catch { return; }
  $('btn-usuario').innerHTML = `${esc(yo.usuario)}<span class="hidden sm:inline"> · ${yo.rol === 'admin' ? 'Admin' : 'Operador'}</span> ▾`;
  if (yo.falta2fa) { abrirSeguridad({ obligatorio: true }).catch((e) => toast(e.message, 'error')); return; }
  if (yo.rol !== 'admin') document.querySelectorAll('.solo-admin').forEach((el) => el.classList.add('hidden'));
  if (yo.rol !== 'admin' || yo.comuna) document.querySelectorAll('.solo-nacional').forEach((el) => el.classList.add('hidden'));
  actualizarBotonSonido();
  cambiarTab('vivo');
  try {
    const c = await api('/api/config');
    const opciones = '<option value="">—</option>' + c.regiones.map((r) => `<option>${esc(r)}</option>`).join('');
    $('c-region').innerHTML = opciones; $('n-region').innerHTML = opciones;
    exigirMotivo = c.exigirMotivo;
    if (c.demo) {
      $('banner-demo').classList.remove('hidden');
      if (!$('motivo').value) $('motivo').value = 'Demostración';
    }
    $('b-color').innerHTML = '<option value="">Cualquiera</option>' + c.colores.map((x) => `<option value="${x}">${NOMBRE_COLOR[x] || x}</option>`).join('');
    if (yo.comuna) { $('c-comuna').value = yo.comuna; $('c-comuna').disabled = true; }
    $('subtitulo').textContent = `Centro de Comando · ${c.nodo}${yo.comuna ? ` · ${yo.comuna}` : ''}`;
    $('pie').textContent = `${c.nodo} · NEXUS-LPR v${c.version}${yo.comuna ? ` · Alcance: ${yo.comuna}` : ''} · Retención: ${c.retencionDias} días (alertas ${c.retencionAlertasDias}) · Telegram: ${c.telegram ? 'activo' : 'no configurado'}`;
  } catch { /* opcional */ }
  refrescarVivo();
  setInterval(() => { if (tabActual === 'vivo' && !document.hidden) refrescarVivo(); }, 2000);
  setInterval(() => { if (tabActual === 'mapa' && !document.hidden) window.NexusMapa.refrescar(); }, 5000);
})();
