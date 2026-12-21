/* NEXUS-LPR — Centro de Comando (cliente) */
'use strict';

const $ = (id) => document.getElementById(id);
const TZ = 'America/Santiago';
let yo = null;
let ultimoIdAlerta = null;   // para no sonar con alertas antiguas al cargar
let sonidoActivo = localStorage.getItem('nexus_sonido') !== 'off';
let esDemo = false;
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
  t.className = `fixed bottom-4 right-4 z-50 max-w-sm rounded-md px-4 py-3 text-sm font-medium ${tipo === 'error' ? 'bg-alerta text-white' : 'bg-placa text-placatinta'}`;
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

const motivoAlerta = (e) => String(e.estado || '').replace(/^LISTA NEGRA:\s*/i, '').replace(/^CLONACI[OÓ]N/i, 'Posible patente clonada');
function badgeEstado(e) {
  if (!e.nivel) return '<span class="badge-ok">Autorizado</span>';
  const cls = e.nivel === 'CRITICA' ? 'badge-alerta' : 'badge-precaucion';
  return `<span class="${cls} max-w-[15rem]" title="${esc(e.estado)}"><span class="truncate min-w-0">${esc(motivoAlerta(e))}</span></span>`;
}
const badgeNivel = (n) => (n === 'CRITICA' ? '<span class="badge-alerta">Crítica</span>' : '<span class="badge-precaucion">Precaución</span>');

/** La patente dibujada como placa chilena: RJKT-83 → RJ·KT·83 */
function placa(patente, extra = '') {
  const p = String(patente || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const partes = p.length === 6 ? [p.slice(0, 2), p.slice(2, 4), p.slice(4)] : [p];
  return `<span class="placa ${extra}" aria-label="Patente ${esc(p)}">${partes.map(esc).join('<i class="placa-sep"></i>')}</span>`;
}
window.NexusPlaca = placa;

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

const horaCorta = (iso) => new Date(iso).toLocaleTimeString('es-CL', { timeZone: TZ, hour12: false });
/** Tarjeta de lectura en vivo */
function tarjetaEvento(e) {
  const tono = e.nivel === 'CRITICA' ? 'lectura-alerta' : e.nivel ? 'lectura-precaucion' : '';
  const foto = e.foto ? `<button class="btn-mini mt-1" data-foto="${e.id}" data-patente="${esc(e.patente)}">Ver foto</button>` : '';
  return `<li class="lectura ${tono}">
    <div>${placa(e.patente, e.nivel === 'CRITICA' ? 'placa-alerta' : '')}</div>
    <div class="min-w-0">
      <p class="text-sm font-medium truncate">${e.nivel ? `<span class="${e.nivel === 'CRITICA' ? 'text-alerta' : 'text-precaucion'}">${esc(motivoAlerta(e))}</span>` : esc(e.pasaje || e.camara)}</p>
      <p class="text-xs text-muted truncate flex items-center gap-1.5">${puntoColor(e.color)}${e.nivel ? esc(e.pasaje || e.camara) : esc(e.camara)}</p>
      ${foto}
    </div>
    <div class="text-right"><p class="font-vial text-base font-medium tabular-nums">${horaCorta(e.timestamp)}</p><p class="text-[11px] text-muted">${esc(e.confianza)}</p></div>
  </li>`;
}

function filaEvento(e, conUbicacion = true) {
  const foto = e.foto ? ` <button class="btn-mini ml-1" data-foto="${e.id}" data-patente="${esc(e.patente)}">Ver foto</button>` : '';
  return `<tr class="${e.nivel ? 'bg-alerta/[0.07]' : ''} hover:bg-white/[0.03]">
    <td class="td font-vial tracking-wide text-xs text-muted whitespace-nowrap">${fechaHora(e.timestamp)}</td>
    <td class="td whitespace-nowrap"><span class="inline-flex items-center gap-2">${placa(e.patente)}${puntoColor(e.color)}</span></td>
    <td class="td">${badgeEstado(e)}${foto}</td>
    ${conUbicacion ? `<td class="td text-muted whitespace-nowrap">${esc(e.pasaje)}</td>` : ''}
    <td class="td"><span class="chip-cam" title="${esc(e.pasaje)}">${esc(e.camara)}</span></td>
    <td class="td text-right font-vial tracking-wide text-xs">${esc(e.confianza)}</td></tr>`;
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
  $('btn-sonido').textContent = sonidoActivo ? 'Voz activada' : 'Voz en silencio';
  $('btn-sonido').setAttribute('aria-pressed', String(sonidoActivo));
}
function estadoSistema(ok) {
  $('estado-texto').textContent = ok ? 'Operativo' : 'Sin conexión';
  $('estado-sistema').className = `inline-flex items-center gap-2 text-sm font-medium ${ok ? 'text-ok' : 'text-alerta'}`;
  $('estado-sistema').firstElementChild.className = `h-2 w-2 rounded-full ${ok ? 'bg-ok' : 'bg-alerta animate-pulse'}`;
}

// --------------------------------------------------------------- EN VIVO
async function refrescarVivo() {
  try {
    const [eventos, hotlist, resumen, camaras] = await Promise.all([
      api('/api/eventos'), api('/api/hotlist'), api('/api/resumen'), api('/api/camaras'),
    ]);
    estadoSistema(true);

    $('kpi-lecturas').textContent = resumen.lecturas24h.toLocaleString('es-CL');
    $('kpi-alertas').textContent = resumen.alertas24h;
    $('kpi-hotlist').textContent = resumen.hotlist;
    $('kpi-camaras').textContent = `${resumen.camarasOnline}/${resumen.camarasTotal}`;
    $('kpi-camaras').className = `kpi-valor ${resumen.camarasTotal && resumen.camarasOnline < resumen.camarasTotal ? 'text-precaucion' : 'text-ok'}`;
    $('kpi-confianza').textContent = resumen.confianzaPromedio != null ? `${resumen.confianzaPromedio}%` : '—';

    $('sin-eventos').classList.toggle('hidden', eventos.length > 0);
    $('tabla-eventos').innerHTML = eventos.map(tarjetaEvento).join('');

    // Nueva alerta → banner + sonido
    const alertas = eventos.filter((e) => e.nivel);
    const ultima = alertas[0];
    if (ultima && ultimoIdAlerta !== null && ultima.id > ultimoIdAlerta) {
      $('banner-texto').textContent = `${ultima.nivel === 'CRITICA' ? 'Alerta crítica' : 'Precaución'}: ${ultima.patente}, ${motivoAlerta(ultima)}, en ${ultima.pasaje || ultima.camara}`;
      $('banner').classList.remove('hidden');
      beep();
      if (window.Atenea) window.Atenea.alertar(ultima, motivoAlerta(ultima));
      else if (sonidoActivo && window.NexusVoz) window.NexusVoz.locutar(ultima, motivoAlerta(ultima));
    }
    // Datos para la locutora de voz (ronda del demo)
    window.__nexusVozData = { alertas, demo: esDemo, sonido: sonidoActivo };
    if (ultimoIdAlerta === null || (ultima && ultima.id > ultimoIdAlerta)) ultimoIdAlerta = ultima ? ultima.id : 0;

    $('lista-hotlist').innerHTML = hotlist.length ? hotlist.map((h) => `
      <li class="px-5 py-3 flex items-center justify-between gap-3">
        <div class="min-w-0">
          ${placa(h.patente)}
          <p class="text-xs text-muted truncate mt-1.5">${esc(h.motivo)}${h.vence ? `, vence el ${esc(h.vence)}` : ''}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">${badgeNivel(h.nivel)}
          <button class="btn-mini" data-quitar="${esc(h.patente)}" title="Quitar de la lista">Quitar</button></div>
      </li>`).join('') : '<li class="px-5 py-8 text-center text-sm text-muted">No hay vehículos buscados. Agregue el primero con el formulario.</li>';

    $('lista-camaras-vivo').innerHTML = camaras.length ? camaras.map((c) => `
      <li class="px-5 py-3 flex items-center justify-between gap-3">
        <div class="min-w-0"><p class="text-sm font-medium truncate">${esc(c.nombre)} <span class="chip-cam">${esc(c.id)}</span></p>
        <p class="text-xs text-muted truncate">${esc(c.ubicacion)}, ${haceCuanto(c.ultimo_contacto)}</p></div>
        ${!c.activa ? '<span class="badge-gris">Desactivada</span>' : c.online ? '<span class="badge-ok">En línea</span>' : '<span class="badge-alerta">Sin señal</span>'}
      </li>`).join('') : '<li class="px-5 py-6 text-center text-sm text-muted">Sin cámaras. Regístrelas en la pestaña Cámaras.</li>';
  } catch (e) {
    estadoSistema(false);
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
      abrirModal(`Evidencia · ${foto.dataset.patente}`, `<img src="${url}" alt="Foto de evidencia" class="w-full rounded-lg border border-linea">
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
      <tr class="${e.nivel ? 'bg-alerta/[0.07]' : ''} hover:bg-white/[0.03]">
        <td class="td font-vial tracking-wide text-xs text-muted whitespace-nowrap">${fechaHora(e.timestamp)}</td>
        <td class="td font-vial tracking-wide font-bold whitespace-nowrap"><button class="hover:underline" data-rastrear-inv="${esc(e.patente)}" title="Rastrear en el mapa">${esc(e.patente)}</button></td>
        <td class="td whitespace-nowrap">${e.color ? `${puntoColor(e.color)}${esc(NOMBRE_COLOR[e.color] || e.color)}` : '<span class="text-muted">—</span>'}</td>
        <td class="td">${badgeEstado(e)}${e.foto ? ` <button class="btn-mini ml-1" data-foto="${e.id}" data-patente="${esc(e.patente)}">📷</button>` : ''}</td>
        <td class="td text-muted whitespace-nowrap">${esc(e.comuna || e.pasaje)}</td>
        <td class="td"><span class="chip-cam">${esc(e.camara)}</span></td>
        <td class="td text-right font-vial tracking-wide text-xs">${esc(e.confianza)}</td>
      </tr>`).join('') || '<tr><td colspan="7" class="td text-center text-muted py-8">Sin resultados</td></tr>';
  } catch (e) { toast(e.message, 'error'); }
});

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-rastrear-inv]');
  if (!b) return;
  cambiarTab('vivo');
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
      <ul class="divide-y divide-linea">${r.resultado.map((v) => `
        <li class="py-2"><button class="font-vial tracking-wide font-bold hover:underline" data-rastrear-inv="${esc(v.patente)}">${esc(v.patente)}</button>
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
      <ul class="divide-y divide-linea">${r.resultado.map((v) => `
        <li class="py-2"><div class="flex items-center justify-between gap-2">
          <button class="font-vial tracking-wide font-bold hover:underline" data-rastrear-inv="${esc(v.patente)}">${puntoColor(v.color)}${esc(v.patente)}</button>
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
  const exps = await api('/api/expedientes');
  $('expedientes-vacio').classList.toggle('hidden', exps.length > 0);
  $('t-expedientes').innerHTML = exps.map((x) => `<tr>
    <td class="td font-vial tracking-wide">${esc(x.folio)}</td><td class="td">${placa(x.patente)}</td>
    <td class="td text-muted max-w-[16rem] truncate" title="${esc(x.motivo)}">${esc(x.motivo)}</td>
    <td class="td text-muted text-xs">${fechaHora(x.creado)}<span class="block">${esc(x.usuario)}</span></td>
    <td class="td text-right">${x.lecturas}</td>
    <td class="td text-right"><a class="btn-mini" href="/expediente.html?folio=${encodeURIComponent(x.folio)}" target="_blank" rel="noopener">Abrir</a></td></tr>`).join('');
}

// --------------------------------------------------------------- CÁMARAS
const ETIQ_CON = { fibra: 'Fibra', '4g': '4G', starlink: 'Starlink', radio: 'Radio' };
async function cargarCamaras() {
  const camaras = await api('/api/camaras');
  $('camaras-vacio').classList.toggle('hidden', camaras.length > 0);
  const admin = yo.rol === 'admin';
  $('tabla-camaras').innerHTML = camaras.map((c) => `
    <tr class="hover:bg-white/[0.03]">
      <td class="td font-vial tracking-wide font-semibold">${esc(c.id)}</td><td class="td">${esc(c.nombre)}</td>
      <td class="td text-muted">${esc(c.comuna || c.ubicacion)}${c.region ? `<span class="block text-xs">${esc(c.region)}</span>` : ''}</td>
      <td class="td text-xs whitespace-nowrap">${esc(ETIQ_CON[c.conectividad] || c.conectividad)} · ${c.energia === 'solar' ? 'Solar' : 'Red'}${c.telemetria && c.telemetria.bateria_pct != null ? ` · <span class="${c.bateria_baja ? 'text-precaucion font-semibold' : ''}">${c.telemetria.bateria_pct}%</span>` : ''}${c.lat == null ? ' · <span class="text-precaucion">sin coordenadas</span>' : ''}</td>
      <td class="td">${!c.activa ? '<span class="badge-gris">Desactivada</span>' : c.online ? '<span class="badge-ok">En línea</span>' : '<span class="badge-alerta">Sin señal</span>'}</td>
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

// ----------------------------------------------------------------- MANDO
const NOMBRE_ORIGEN = { patente: 'Patente', dron: 'Dron', sensor: 'Sensor', manual: 'Aviso' };
const NOMBRE_TIPO_U = { guardia: 'Guardia', patrulla: 'Patrulla', brigada: 'Brigada', bomberos: 'Bomberos', rescate: 'Rescate', tecnico: 'Técnico' };
const CLS_ESTADO_INC = { abierto: 'badge-alerta', asignado: 'badge-precaucion', en_camino: 'badge-precaucion', en_lugar: 'badge-ok', resuelto: 'badge-gris', descartado: 'badge-gris' };
const durMin = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
async function cargarMando() {
  const [res, incs, uns] = await Promise.all([api('/api/mando/resumen'), api(`/api/incidentes${$('mando-filtro').value === 'todos' ? '?todos=1' : ''}`), api('/api/unidades')]);
  $('km-abiertos').textContent = res.abiertos;
  $('km-sin').textContent = res.sinAsignar;
  $('km-disp').textContent = `${res.unidadesDisponibles}/${res.unidadesDisponibles + res.unidadesOcupadas}`;
  $('km-llegada').textContent = res.llegadaPromedioMin == null ? '—' : `${res.llegadaPromedioMin} min`;
  $('km-resueltos').textContent = res.resueltos24h;
  marcarBadgeMando(res.sinAsignar);

  $('incidentes-vacio').classList.toggle('hidden', incs.length > 0);
  $('lista-incidentes').innerHTML = incs.map((i) => {
    const abierto = !['resuelto', 'descartado'].includes(i.estado);
    const sug = i.sugeridas || [];
    return `<li class="px-5 py-4 space-y-2 ${i.prioridad === 'alta' && i.estado === 'abierto' ? 'bg-alerta/[0.06]' : ''}">
      <div class="flex items-start gap-3">
        <span class="mt-1.5 w-2.5 h-2.5 rotate-45 shrink-0 ${i.prioridad === 'alta' ? 'bg-alerta' : i.prioridad === 'media' ? 'bg-precaucion' : 'bg-muted'}" title="Prioridad ${esc(i.prioridad)}"></span>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold">${esc(i.titulo)}</p>
          <p class="text-xs text-muted">#${i.id} · ${NOMBRE_ORIGEN[i.origen] || esc(i.origen)} · ${hora(i.creado)} · hace ${durMin(i.minutos)}${i.comuna ? ` · ${esc(i.comuna)}` : ''}</p>
          ${i.detalle ? `<p class="text-xs mt-1 text-tinta/80">${esc(i.detalle)}</p>` : ''}
          ${i.unidad ? `<p class="text-xs mt-1"><span class="text-muted">Unidad:</span> ${esc(i.unidad.nombre)}${i.unidad.km != null && abierto ? ` <span class="text-muted">a ${i.unidad.km} km</span>` : ''}</p>` : ''}
          ${i.cierre ? `<p class="text-xs mt-1"><span class="text-muted">Cierre:</span> ${esc(i.cierre)}</p>` : ''}
          ${i.prediccion && i.prediccion.siguientes.length ? `<div class="mt-2 rounded-md border border-sky-400/30 bg-sky-400/[0.06] px-3 py-2 text-xs">
            <p class="text-sky-300 font-semibold">Próximas cámaras probables <span class="text-muted font-normal">(visto hace ${durMin(i.prediccion.vistaHaceMin)} en ${esc(i.prediccion.desde)})</span></p>
            ${i.prediccion.siguientes.map((p) => `<div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>${esc(p.lugar)}${p.comuna ? `, ${esc(p.comuna)}` : ''} <span class="text-muted">· ${p.probabilidad}% de los vehículos · llegan en ~${p.minutos} min</span></span>
              ${p.intercepta ? `<button class="btn-mini ${p.intercepta.aTiempo ? 'text-ok border-ok/50' : ''}" data-interceptar="${i.id}" data-unidad="${esc(p.intercepta.id)}" data-lugar="${esc(p.lugar)}" data-lat="${p.lat}" data-lng="${p.lng}">${p.intercepta.aTiempo ? 'Interceptar con' : 'Enviar'} ${esc(p.intercepta.nombre)} · ${p.intercepta.etaMin} min</button>` : ''}
            </div>`).join('')}
          </div>` : ''}
        </div>
        <span class="${CLS_ESTADO_INC[i.estado] || 'badge-gris'}">${esc(i.nombreEstado)}</span>
      </div>
      <div class="flex flex-wrap gap-2 pl-5">
        ${i.estado === 'abierto' && sug.length ? sug.slice(0, 3).map((u, n) => `<button class="btn-mini ${n === 0 ? 'text-ok border-ok/50' : ''}" data-asignar="${i.id}" data-unidad="${esc(u.id)}">${n === 0 ? 'Asignar ' : ''}${esc(u.nombre)} · ${u.etaMin} min</button>`).join('') : ''}
        ${i.estado === 'abierto' && !sug.length ? '<span class="text-xs text-muted self-center">Sin unidades disponibles cerca</span>' : ''}
        ${i.lat != null ? `<button class="btn-mini" data-volar="${i.lng},${i.lat}">Ver en el mapa</button>` : ''}
        <button class="btn-mini" data-bitacora="${i.id}">Bitácora</button>
        ${i.origen === 'patente' ? `<button class="btn-mini" data-rastrear-inc="${esc(i.ref)}">Rastrear ${esc(i.ref)}</button>` : ''}
        ${abierto ? `<button class="btn-mini" data-cerrar-inc="${i.id}" data-estado="resuelto">Resolver</button><button class="btn-mini" data-cerrar-inc="${i.id}" data-estado="descartado">Descartar</button>` : ''}
      </div>
    </li>`;
  }).join('');

  $('unidades-vacio').classList.toggle('hidden', uns.length > 0);
  $('lista-unidades').innerHTML = uns.map((u) => `
    <li class="px-5 py-3 flex items-center gap-3">
      <span class="w-2.5 h-2.5 rounded-full shrink-0 ${!u.online ? 'bg-muted' : u.estado === 'ocupada' ? 'bg-precaucion' : u.estado === 'fuera' ? 'bg-muted' : 'bg-ok'}"></span>
      <div class="min-w-0 flex-1">
        <p class="text-sm font-semibold truncate">${esc(u.nombre)}</p>
        <p class="text-xs text-muted">${NOMBRE_TIPO_U[u.tipo] || esc(u.tipo)} · ${!u.online ? `sin señal, ${haceCuanto(u.ultimo_contacto)}` : u.estado === 'ocupada' ? `en incidente #${u.incidente ?? '—'}` : u.estado === 'fuera' ? 'fuera de servicio' : 'disponible'}</p>
      </div>
      ${u.lat != null ? `<button class="btn-mini" data-volar="${u.lng},${u.lat}">Ver</button>` : ''}
      ${yo.rol === 'admin' ? `<button class="btn-mini" data-rotar-unidad="${esc(u.id)}">Nuevo link</button>` : ''}
    </li>`).join('');
}
function marcarBadgeMando(n) {
  $('badge-mando').textContent = n;
  $('badge-mando').classList.toggle('hidden', !n);
}
function mostrarLinkUnidad(r) {
  $('clave-unidad-id').textContent = r.id;
  $('clave-unidad-link').textContent = `${location.origin}/terreno.html#k=${r.apiKey}`;
  $('clave-unidad').classList.remove('hidden');
  $('clave-unidad').scrollIntoView({ behavior: 'smooth' });
}
$('mando-filtro').addEventListener('change', () => cargarMando().catch((e) => toast(e.message, 'error')));
$('btn-copiar-unidad').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('clave-unidad-link').textContent); toast('Link copiado'); } catch { toast('Seleccione y copie el link', 'error'); }
});
$('form-unidad').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const r = await api('/api/unidades', { method: 'POST', body: { id: $('un-id').value, nombre: $('un-nombre').value, tipo: $('un-tipo').value, comuna: $('un-comuna').value } });
    ev.target.reset(); mostrarLinkUnidad(r); cargarMando();
  } catch (e) { toast(e.message, 'error'); }
});
$('ni-elegir').addEventListener('click', async () => {
  cambiarTab('vivo');
  toast('Haga clic en el mapa donde ocurre el incidente');
  const p = await window.NexusMapa.elegirPunto();
  $('ni-lat').value = p.lat.toFixed(6); $('ni-lng').value = p.lng.toFixed(6);
  cambiarTab('mando');
  $('ni-titulo').focus();
});
$('form-incidente').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const r = await api('/api/incidentes', { method: 'POST', body: { titulo: $('ni-titulo').value, lat: $('ni-lat').value, lng: $('ni-lng').value, prioridad: $('ni-prioridad').value } });
    ev.target.reset(); toast(`Incidente #${r.id} abierto`); cargarMando();
  } catch (e) { toast(e.message, 'error'); }
});
document.addEventListener('click', async (ev) => {
  const asg = ev.target.closest('[data-asignar]');
  if (asg) {
    try { await api(`/api/incidentes/${asg.dataset.asignar}/asignar`, { method: 'POST', body: { unidad: asg.dataset.unidad } }); toast('Unidad asignada. Ya lo ve en su celular'); cargarMando(); }
    catch (e) { toast(e.message, 'error'); }
    return;
  }
  const itc = ev.target.closest('[data-interceptar]');
  if (itc) {
    try {
      await api(`/api/incidentes/${itc.dataset.interceptar}/asignar`, { method: 'POST', body: { unidad: itc.dataset.unidad } });
      await api(`/api/incidentes/${itc.dataset.interceptar}`, { method: 'PATCH', body: { encuentro: { lat: Number(itc.dataset.lat), lng: Number(itc.dataset.lng), lugar: itc.dataset.lugar } } });
      toast(`Unidad enviada a ${itc.dataset.lugar}`); cargarMando();
    } catch (e) { toast(e.message, 'error'); }
    return;
  }
  const cer = ev.target.closest('[data-cerrar-inc]');
  if (cer) {
    const nota = prompt(cer.dataset.estado === 'resuelto' ? '¿Cómo se resolvió?' : 'Motivo del descarte (ej. falsa alarma)');
    if (nota === null) return;
    try { await api(`/api/incidentes/${cer.dataset.cerrarInc}`, { method: 'PATCH', body: { estado: cer.dataset.estado, nota } }); cargarMando(); }
    catch (e) { toast(e.message, 'error'); }
    return;
  }
  const rot = ev.target.closest('[data-rotar-unidad]');
  if (rot) {
    if (!confirm(`¿Generar un link nuevo para ${rot.dataset.rotarUnidad}? El celular actual quedará desvinculado.`)) return;
    try { mostrarLinkUnidad(await api(`/api/unidades/${encodeURIComponent(rot.dataset.rotarUnidad)}/rotar`, { method: 'POST' })); } catch (e) { toast(e.message, 'error'); }
    return;
  }
  const ras = ev.target.closest('[data-rastrear-inc]');
  if (ras) {
    cambiarTab('vivo');
    $('ruta-patente').value = ras.dataset.rastrearInc;
    window.NexusMapa.iniciar().then(() => window.NexusMapa.rastrear(ras.dataset.rastrearInc));
    return;
  }
  const bit = ev.target.closest('[data-bitacora]');
  if (bit) {
    try {
      const i = await api(`/api/incidentes/${bit.dataset.bitacora}`);
      abrirModal(`Incidente #${i.id}`, `
        <p class="font-semibold">${esc(i.titulo)}</p>
        <p class="text-sm text-muted mt-1 mb-4">${esc(i.nombreEstado)} · abierto hace ${durMin(i.minutos)}${i.unidad ? ` · ${esc(i.unidad.nombre)}` : ''}</p>
        <ol class="relative border-l border-linea ml-2 space-y-3">${i.bitacora.map((b) => `
          <li class="pl-4"><span class="absolute -left-[5px] mt-1.5 w-2.5 h-2.5 rounded-full bg-muted"></span>
            <p class="text-sm"><span class="font-vial text-muted mr-2">${hora(b.ts)}</span>${esc(b.accion)}${b.nota ? `: ${esc(b.nota)}` : ''}</p>
            <p class="text-xs text-muted">${esc(b.quien)}</p></li>`).join('')}</ol>
        ${i.mapa ? `<a class="btn-mini mt-4 inline-block" href="${esc(i.mapa)}" target="_blank" rel="noopener">Abrir en Google Maps</a>` : ''}`);
    } catch (e) { toast(e.message, 'error'); }
  }
});

// ------------------------------------------------- importar lista de encargos
$('btn-importar-hotlist').addEventListener('click', () => {
  abrirModal('Importar encargos', `
    <p class="text-sm text-muted mb-3">Una línea por vehículo: <span class="font-vial text-tinta">PATENTE; motivo; CRITICA o PRECAUCION; vencimiento AAAA-MM-DD</span>. Solo la patente es obligatoria; sin nivel se carga como crítica.</p>
    <textarea id="imp-texto" rows="10" class="input font-vial tracking-wide" placeholder="RJKT-83; Robo con violencia; CRITICA; 2027-01-31&#10;HL-4521; Vehículo no autorizado; PRECAUCION"></textarea>
    <div class="flex justify-end mt-3"><button id="imp-cargar" class="btn-primario">Cargar encargos</button></div>
    <p id="imp-resultado" class="text-sm mt-3"></p>`);
  $('imp-cargar').addEventListener('click', async () => {
    try {
      const r = await api('/api/hotlist/importar', { method: 'POST', body: { texto: $('imp-texto').value } });
      $('imp-resultado').textContent = `${r.agregadas} encargos cargados${r.invalidas.length ? `. Líneas con patente inválida: ${r.invalidas.join(', ')}` : ''}.`;
      if (typeof refrescarVivo === 'function') refrescarVivo();
    } catch (e) { $('imp-resultado').textContent = e.message; }
  });
});

// -------------------------------------------------------- guía de la demo
$('guia-cerrar').addEventListener('click', () => { $('guia-demo').classList.add('hidden'); try { sessionStorage.setItem('nexus-guia', 'no'); } catch { /* */ } });
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-guia-tab]');
  if (t) { cambiarTab(t.dataset.guiaTab); return; }
  const r = ev.target.closest('[data-guia-rastrear]');
  if (r) {
    cambiarTab('vivo');
    $('ruta-patente').value = r.dataset.guiaRastrear;
    window.NexusMapa.iniciar().then(() => window.NexusMapa.rastrear(r.dataset.guiaRastrear));
  }
});

// -------------------------------------------------------------- PANORAMA
let diasPanorama = 7;
const fmtN = (n) => Number(n || 0).toLocaleString('es-CL');
/** Barras verticales simples: una serie, una escala, tooltip nativo y la cifra máxima rotulada */
function barras(cont, datos, { etiqueta, valor, clase, titulo }) {
  const max = Math.max(1, ...datos.map(valor));
  const iMax = datos.findIndex((d) => valor(d) === max);
  cont.innerHTML = `<div class="barras">${datos.map((d, i) => `
    <div class="barra-col" title="${esc(titulo(d))}">
      <span class="barra-valor ${i === iMax && valor(d) > 0 ? '' : 'invisible'}">${fmtN(valor(d))}</span>
      <span class="barra ${clase}" style-h="${valor(d) > 0 ? Math.max(1, Math.round((valor(d) / max) * 100)) : 0}"></span>
      <span class="barra-eje">${esc(etiqueta(d, i))}</span>
    </div>`).join('')}</div>`;
  // Alturas vía CSSOM (la política de seguridad no permite estilos en línea en el HTML)
  cont.querySelectorAll('[style-h]').forEach((b) => { b.style.height = `${b.getAttribute('style-h')}%`; });
}
async function cargarPanorama() {
  document.querySelectorAll('[data-dias]').forEach((b) => b.classList.toggle('btn-mini-activo', Number(b.dataset.dias) === diasPanorama));
  const p = await api(`/api/panorama?dias=${diasPanorama}`);
  $('kp-lecturas').textContent = fmtN(p.totales.lecturas);
  $('kp-vehiculos').textContent = fmtN(p.totales.vehiculos);
  $('kp-alertas').textContent = fmtN(p.totales.alertas);
  $('kp-buscados').textContent = fmtN(p.totales.buscados);
  $('kp-comunas').textContent = fmtN(p.totales.comunas);
  // Días completos del período, aunque alguno no tenga lecturas
  const dias = [];
  for (let i = p.dias - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400e3).toLocaleDateString('en-CA', { timeZone: TZ });
    dias.push(p.porDia.find((x) => x.dia === d) || { dia: d, lecturas: 0, alertas: 0 });
  }
  const etDia = (d) => { const [, m, dd] = d.dia.split('-'); return p.dias > 14 ? (Number(dd) % 5 === 0 ? `${Number(dd)}` : '') : `${Number(dd)}/${Number(m)}`; };
  barras($('g-dia'), dias, { etiqueta: etDia, valor: (d) => d.lecturas, clase: 'barra-lecturas', titulo: (d) => `${d.dia}: ${fmtN(d.lecturas)} lecturas` });
  barras($('g-dia-alertas'), dias, { etiqueta: etDia, valor: (d) => d.alertas || 0, clase: 'barra-alertas', titulo: (d) => `${d.dia}: ${fmtN(d.alertas)} alertas` });
  barras($('g-hora'), p.porHora, { etiqueta: (d) => (d.hora % 3 === 0 ? `${d.hora}h` : ''), valor: (d) => d.lecturas, clase: 'barra-lecturas',
    titulo: (d) => `${d.hora}:00 a ${d.hora}:59 · ${fmtN(d.lecturas)} lecturas, ${fmtN(d.alertas)} alertas` });
  const maxR = Math.max(1, ...p.porRegion.map((r) => r.lecturas));
  $('t-regiones').innerHTML = p.porRegion.map((r) => `<tr>
    <td class="td">${esc(r.region)}</td>
    <td class="td"><div class="flex items-center gap-2"><span class="barra-h barra-lecturas" style-w="${Math.round((r.lecturas / maxR) * 100)}"></span><span class="text-xs text-muted">${fmtN(r.lecturas)}</span></div></td>
    <td class="td text-right ${r.alertas ? 'text-alerta' : 'text-muted'}">${fmtN(r.alertas)}</td><td class="td text-right text-muted">${r.camaras}</td></tr>`).join('');
  $('t-regiones').querySelectorAll('[style-w]').forEach((b) => { b.style.width = `${Math.max(2, Number(b.getAttribute('style-w')))}%`; });
  const vacio = '<li class="px-5 py-4 text-muted">Sin alertas en el período.</li>';
  $('l-comunas').innerHTML = p.comunasAlertas.map((c) => `<li class="px-5 py-2.5 flex justify-between gap-3"><span>${esc(c.comuna)} <span class="text-muted text-xs">${esc(c.region || '')}</span></span><span class="text-alerta">${fmtN(c.alertas)} <span class="text-muted text-xs">· ${c.vehiculos} veh.</span></span></li>`).join('') || vacio;
  $('l-camaras').innerHTML = p.camarasAlertas.map((c) => `<li class="px-5 py-2.5 flex justify-between gap-3"><span class="min-w-0 truncate">${esc(c.camara)} <span class="text-muted text-xs">${esc(c.lugar || '')}</span></span><span class="text-alerta shrink-0">${fmtN(c.alertas)}</span></li>`).join('') || vacio;
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-dias]');
  if (b) { diasPanorama = Number(b.dataset.dias); cargarPanorama().catch((e) => toast(e.message, 'error')); }
});

// ------------------------------------------------------------ EXPEDIENTES
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-expediente]');
  if (!b) return;
  const motivo = window.NexusMotivo();
  if (motivo === null) return;
  if (!confirm(`Se emitirá un expediente de evidencia de ${b.dataset.expediente} con las lecturas de los últimos 30 días, para la causa "${motivo}". Queda registrado en la auditoría. ¿Continuar?`)) return;
  try {
    const r = await api('/api/expedientes', { method: 'POST', body: { patente: b.dataset.expediente, motivo, dias: 30 } });
    toast(`Expediente ${r.folio} emitido`);
    window.open(`/expediente.html?folio=${encodeURIComponent(r.folio)}`, '_blank', 'noopener');
  } catch (e) { toast(e.message, 'error'); }
});

// ---------------------------------------------------------------- DRONES
const ESTADO_DET = { nueva: ['Sin atender', 'badge-termico'], revisada: ['Revisada', 'badge-gris'], rescate: ['Rescate en curso', 'badge-alerta'],
  rescatada: ['Rescatada', 'badge-ok'], descartada: ['Descartada', 'badge-gris'] };
const ICONO_TIPO = { persona: '🧍', vehiculo: '🚙', fuego: '🔥', calor: '♨️' };
async function cargarDrones() {
  const [res, flota, dets] = await Promise.all([api('/api/drones/resumen'), api('/api/drones'), api(`/api/drones/detecciones?horas=${$('d-horas').value}`)]);
  $('kd-vuelo').textContent = `${res.enVuelo}/${res.drones}`;
  $('kd-det').textContent = res.detecciones24h;
  $('kd-personas').textContent = res.personas24h;
  $('kd-rescates').textContent = res.rescatesEnCurso;
  $('kd-rescatadas').textContent = res.rescatadas24h;

  $('drones-vacio').classList.toggle('hidden', flota.length > 0);
  $('lista-drones').innerHTML = flota.map((d) => `
    <li class="px-5 py-3 flex items-center gap-3">
      <span class="w-2.5 h-2.5 rounded-full ${!d.online ? 'bg-muted' : d.enVuelo ? 'bg-ok' : 'bg-precaucion'}"></span>
      <div class="min-w-0 flex-1">
        <p class="text-sm font-semibold truncate">${esc(d.nombre)}</p>
        <p class="text-xs text-muted">${esc(d.id)} · ${!d.online ? `Sin señal, ${haceCuanto(d.ultimo_contacto)}` : d.enVuelo ? `En vuelo${d.altitud != null ? `, ${Math.round(d.altitud)} m` : ''}` : 'En base'}</p>
      </div>
      ${d.bateria != null ? `<span class="text-xs font-vial ${d.bateria < 25 ? 'text-alerta' : 'text-muted'}">${d.bateria}%</span>` : ''}
      ${d.lat != null ? `<button class="btn-mini" data-volar="${d.lng},${d.lat}">Ver</button>` : ''}
      ${yo.rol === 'admin' ? `<button class="btn-mini" data-rotar-dron="${esc(d.id)}">Nueva clave</button>` : ''}
    </li>`).join('');

  $('detecciones-vacio').classList.toggle('hidden', dets.length > 0);
  $('lista-detecciones').innerHTML = dets.map((d) => {
    const [txt, cls] = ESTADO_DET[d.estado] || [d.estado, 'badge-gris'];
    const abierta = ['nueva', 'revisada', 'rescate'].includes(d.estado);
    return `<li class="px-5 py-4 space-y-2">
      <div class="flex items-start gap-3">
        <span class="text-2xl leading-none" aria-hidden="true">${ICONO_TIPO[d.tipo] || '•'}</span>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold">${esc(d.nombreTipo)}${d.temp_c != null ? ` <span class="text-muted font-normal">· ${d.temp_c} °C</span>` : ''}${d.confianza != null ? ` <span class="text-muted font-normal">· ${Math.round(d.confianza * 100)}%</span>` : ''}</p>
          <p class="text-xs text-muted">${hora(d.timestamp)} · ${esc(d.dron)}${d.comuna ? ` · ${esc(d.comuna)}` : ''} · ${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}</p>
          ${d.nota ? `<p class="text-xs mt-1">${esc(d.nota)}${d.atendida_por ? ` <span class="text-muted">(${esc(d.atendida_por)})</span>` : ''}</p>` : ''}
        </div>
        <span class="${cls}">${txt}</span>
      </div>
      <div class="flex flex-wrap gap-2 pl-9">
        <button class="btn-mini" data-volar="${d.lng},${d.lat}">Ver en el mapa</button>
        <a class="btn-mini" href="${esc(d.mapa)}" target="_blank" rel="noopener">Abrir en Google Maps</a>
        ${d.foto ? `<button class="btn-mini" data-foto-aerea="${d.id}">Imagen térmica</button>` : ''}
        ${d.cruce && d.cruce.lecturas ? `<button class="btn-mini ${d.cruce.alertas ? 'text-alerta' : ''}" data-cruce="${d.id}">Patentes cerca: ${d.cruce.lecturas}${d.cruce.alertas ? ' (buscado)' : ''}</button>` : ''}
        ${abierta && d.tipo === 'persona' && d.estado !== 'rescate' ? `<button class="btn-mini text-alerta" data-estado-det="${d.id}" data-estado="rescate">Iniciar rescate</button>` : ''}
        ${d.estado === 'rescate' ? `<button class="btn-mini" data-estado-det="${d.id}" data-estado="rescate" data-ayuda="1">Registrar ayuda entregada</button>
          <button class="btn-mini text-ok" data-estado-det="${d.id}" data-estado="rescatada">Persona rescatada</button>` : ''}
        ${d.estado === 'nueva' ? `<button class="btn-mini" data-estado-det="${d.id}" data-estado="revisada">Marcar revisada</button>` : ''}
        ${abierta ? `<button class="btn-mini" data-estado-det="${d.id}" data-estado="descartada">Descartar</button>` : ''}
      </div>
    </li>`;
  }).join('');
}
$('d-horas').addEventListener('change', () => cargarDrones().catch((e) => toast(e.message, 'error')));
$('form-dron').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const r = await api('/api/drones', { method: 'POST', body: { id: $('dr-id').value, nombre: $('dr-nombre').value, comuna: $('dr-comuna').value, operador: $('dr-operador').value } });
    ev.target.reset();
    $('clave-dron-id').textContent = r.id; $('clave-dron-valor').textContent = r.apiKey; $('clave-dron').classList.remove('hidden');
    cargarDrones();
  } catch (e) { toast(e.message, 'error'); }
});
const AYUDAS = { botiquin: 'Botiquín', radio: 'Radio', manta: 'Manta térmica', agua: 'Agua', salvavidas: 'Salvavidas', guia: 'Guía al equipo de rescate' };
document.addEventListener('click', async (ev) => {
  const volar = ev.target.closest('[data-volar]');
  if (volar) {
    const [lng, lat] = volar.dataset.volar.split(',').map(Number);
    cambiarTab('vivo');
    window.NexusMapa.iniciar().then(() => window.NexusMapa.volar(lng, lat));
    return;
  }
  const rot = ev.target.closest('[data-rotar-dron]');
  if (rot) {
    if (!confirm(`¿Generar nueva clave para ${rot.dataset.rotarDron}? La anterior deja de funcionar.`)) return;
    try { const r = await api(`/api/drones/${encodeURIComponent(rot.dataset.rotarDron)}/rotar`, { method: 'POST' });
      $('clave-dron-id').textContent = r.id; $('clave-dron-valor').textContent = r.apiKey; $('clave-dron').classList.remove('hidden'); }
    catch (e) { toast(e.message, 'error'); }
    return;
  }
  const est = ev.target.closest('[data-estado-det]');
  if (est) {
    const estado = est.dataset.estado;
    let nota;
    if (est.dataset.ayuda) {
      const op = prompt(`¿Qué ayuda se entregó? Escriba una o más: ${Object.keys(AYUDAS).join(', ')}, o un texto libre`);
      if (!op) return;
      const partes = op.split(/[,\s]+/).map((x) => AYUDAS[x.toLowerCase()] || null).filter(Boolean);
      nota = `Ayuda entregada: ${partes.length ? partes.join(', ') : op}`;
    } else if (estado === 'rescate') {
      nota = prompt('Rescate: ¿quién va en camino? (ej. Bomberos 2ª Cía, Carabineros, brigada municipal)');
      if (nota === null) return;
      nota = nota ? `En camino: ${nota}` : 'Rescate iniciado';
    } else if (estado === 'descartada') {
      nota = prompt('Motivo del descarte (ej. animal, falso positivo)');
      if (nota === null) return;
    } else if (estado === 'rescatada') {
      nota = prompt('Cierre del rescate (estado de la persona, quién la recibió)', 'Persona rescatada sin lesiones');
      if (nota === null) return;
    }
    try { await api(`/api/drones/deteccion/${est.dataset.estadoDet}`, { method: 'PATCH', body: { estado, nota } });
      toast(estado === 'rescate' && !est.dataset.ayuda ? 'Rescate iniciado. Se envió la ubicación al equipo' : 'Detección actualizada'); cargarDrones(); }
    catch (e) { toast(e.message, 'error'); }
    return;
  }
  const cr = ev.target.closest('[data-cruce]');
  if (cr) {
    const motivo = window.NexusMotivo();
    if (motivo === null) return;
    try {
      const r = await api(`/api/drones/deteccion/${cr.dataset.cruce}/cruce?motivo=${encodeURIComponent(motivo)}`);
      abrirModal(`Patentes leídas cerca (${r.criterio.km} km, ±${r.criterio.minutos} min)`, `
        <p class="text-sm text-muted mb-4">${esc(r.deteccion.nombreTipo)} detectada el ${hora(r.deteccion.timestamp)}. La consulta queda registrada en la auditoría.</p>
        <ul class="divide-y divide-linea">${r.lecturas.map((l) => `
          <li class="py-3 flex items-center gap-3">
            ${placa(l.patente)}
            <div class="min-w-0 flex-1 text-sm">
              <p>${l.minutos < 0 ? `${-l.minutos} min antes` : l.minutos > 0 ? `${l.minutos} min después` : 'al mismo tiempo'}, a ${l.km} km</p>
              <p class="text-xs text-muted truncate">${esc(l.pasaje || l.camara)}${l.nivel ? ` · <span class="text-alerta">${esc(motivoAlerta(l))}</span>` : ''}</p>
            </div>
          </li>`).join('')}</ul>`);
    } catch (e) { toast(e.message, 'error'); }
    return;
  }
  const fa = ev.target.closest('[data-foto-aerea]');
  if (fa) {
    try {
      const r = await fetch(`/api/drones/deteccion/${fa.dataset.fotoAerea}/foto`, { credentials: 'same-origin' });
      if (!r.ok) throw new Error('Imagen no disponible');
      abrirModal('Imagen térmica', `<img alt="Imagen térmica" class="w-full rounded" src="${URL.createObjectURL(await r.blob())}">`);
    } catch (e) { toast(e.message, 'error'); }
  }
});

// -------------------------------------------------------------- USUARIOS
async function cargarUsuarios() {
  const us = await api('/api/usuarios');
  $('tabla-usuarios').innerHTML = us.map((u) => `
    <tr class="hover:bg-white/[0.03]">
      <td class="td font-medium">${esc(u.usuario)}</td>
      <td class="td">${u.rol === 'admin' ? '<span class="badge-precaucion">Admin</span>' : '<span class="badge-gris">Operador</span>'}</td>
      <td class="td text-sm">${u.comuna ? esc(u.comuna) : '<span class="text-muted">Nacional</span>'}</td>
      <td class="td">${u.activo ? '<span class="badge-ok">Activo</span>' : '<span class="badge-gris">Inactivo</span>'}</td>
      <td class="td"><div class="flex flex-wrap gap-1">${u.dosFactores ? '<span class="badge-ok">2 pasos</span>' : `<span class="${u.rol === 'admin' ? 'badge-alerta' : 'badge-gris'}">Sin 2 pasos</span>`}${u.bloqueado ? '<span class="badge-alerta">Bloqueado</span>' : ''}</div></td>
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
         <div><p class="font-medium text-ok">✓ Activa</p>
         <p class="text-xs text-muted mt-1">Quedan ${s.codigosRestantes} códigos de recuperación.${s.codigosRestantes < 3 ? ' <b class="text-alerta">Pocos: reinicie la verificación para obtener nuevos.</b>' : ''}</p></div>
         ${s.dosFactoresObligatorio ? '<span class="badge-gris">Obligatoria</span>' : '<button id="seg-desactivar" class="btn-mini">Desactivar</button>'}
       </div>`
    : `<p class="text-sm">${obligatorio ? '<b>Como administrador debe activarla antes de continuar.</b> ' : ''}Además de la contraseña, se pedirá un código de 6 dígitos de una app en su celular (Google Authenticator, Microsoft Authenticator, Authy…).</p>
       <form id="seg-iniciar" class="mt-3 flex gap-2"><input id="seg-pass" type="password" required placeholder="Su contraseña" class="input" autocomplete="current-password"><button class="btn-primario whitespace-nowrap">Activar</button></form>
       <div id="seg-paso2" class="hidden mt-4"></div>`;
  const sesiones = s.sesiones.map((x) => `
    <tr><td class="td">${esc(equipo(x.agente))}${x.actual ? ' <span class="badge-ok">Esta sesión</span>' : ''}</td>
    <td class="td font-vial tracking-wide text-xs">${esc(x.ip || '—')}</td><td class="td text-xs text-muted">${fechaHora(x.ultimo_uso || x.creada)}</td>
    <td class="td text-right">${x.actual ? '' : `<button class="btn-mini" data-cerrar-sesion="${x.id}">Cerrar</button>`}</td></tr>`).join('');
  abrirModal(obligatorio ? 'Active la verificación en dos pasos' : 'Seguridad de la cuenta', `
    <div class="space-y-6 max-w-xl">
      <section><h4 class="kpi-label mb-2">Verificación en dos pasos</h4>${dosPasos}</section>
      ${obligatorio ? '' : `<section>
        <div class="flex items-center justify-between mb-2"><h4 class="kpi-label">Sesiones abiertas</h4>
        ${s.sesiones.length > 1 ? '<button id="seg-cerrar-otras" class="btn-mini">Cerrar las demás</button>' : ''}</div>
        <table class="w-full text-sm"><tbody class="divide-y divide-linea">${sesiones}</tbody></table>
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
            <p class="text-xs text-muted">¿No puede escanear? Ingrese esta clave:<br><code class="font-vial tracking-wide text-xs break-all select-all">${esc(r.secreto.replace(/(.{4})/g, '$1 ').trim())}</code></p>
            <p>2. Escriba el código de 6 dígitos que muestra:</p>
            <form id="seg-activar" class="flex gap-2"><input id="seg-codigo" inputmode="numeric" maxlength="6" required placeholder="123456" class="input font-vial tracking-wide tracking-widest" autocomplete="one-time-code"><button class="btn-primario">Confirmar</button></form>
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
      <input id="off-cod" required placeholder="Código" class="input font-vial tracking-wide"><button class="btn-mini w-full">Confirmar desactivación</button></form>`;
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
      <p class="text-sm">La verificación en dos pasos quedó <b class="text-ok">activa</b>. Si pierde el celular, podrá entrar con uno de estos códigos (cada uno sirve una vez). <b>No se volverán a mostrar.</b></p>
      <div class="grid grid-cols-2 gap-2 rounded-lg bg-noche border border-linea p-4 font-vial tracking-wide text-sm text-center">${codigos.map((c) => `<span>${esc(c)}</span>`).join('')}</div>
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
    ? `Este servidor es un <b>nodo comunal</b> conectado al hub <span class="font-vial tracking-wide">${esc(f.hub)}</span>.
       Encargos nacionales recibidos: <b>${f.hotlistNacional}</b> · alertas pendientes de envío: <b>${f.pendientes}</b>
       ${f.ultimaSync ? ` · última sincronización ${haceCuanto(f.ultimaSync)}` : ''}${f.error ? ` · <span class="text-alerta">${esc(f.error)}</span>` : ''}`
    : `Este servidor funciona como <b>servidor principal</b>${nodos.length ? ` de una red de ${nodos.length} municipio(s)` : ''}. Los encargos que registre aquí se comparten con todos los municipios conectados, y sus alertas llegan a este panel.`;
  $('nodos-vacio').classList.toggle('hidden', nodos.length > 0);
  $('tabla-nodos').innerHTML = nodos.map((n) => `
    <tr class="hover:bg-white/[0.03]">
      <td class="td font-vial tracking-wide font-semibold">${esc(n.id)}</td><td class="td">${esc(n.nombre)}</td>
      <td class="td text-muted">${esc([n.comuna, n.region].filter(Boolean).join(', '))}</td>
      <td class="td">${!n.activo ? '<span class="badge-gris">Desactivado</span>' : n.online ? '<span class="badge-ok">Conectado</span>' : '<span class="badge-alerta">Sin contacto</span>'}</td>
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
    <tr class="hover:bg-white/[0.03]">
      <td class="td font-vial tracking-wide text-xs text-muted whitespace-nowrap">${fechaHora(a.ts)}</td>
      <td class="td">${esc(a.usuario)}</td><td class="td font-vial tracking-wide text-xs">${esc(a.accion)}</td>
      <td class="td text-xs text-muted break-all">${esc(a.detalle)}</td><td class="td text-xs text-muted">${esc(a.ip)}</td>
    </tr>`).join('');
}

$('btn-verificar-auditoria').addEventListener('click', async () => {
  const caja = $('auditoria-integridad');
  try {
    const r = await api('/api/auditoria/verificar');
    caja.className = `mx-5 mt-4 rounded-lg border px-4 py-3 text-sm ${r.ok ? 'border-ok/30 bg-ok/10 text-emerald-100' : 'border-alerta/50 bg-alerta/10 text-red-100'}`;
    caja.innerHTML = r.ok
      ? `✓ <b>Bitácora íntegra.</b> ${r.registros} registros firmados verificados; ninguno fue alterado ni borrado.`
      : `⚠ <b>Bitácora alterada</b> en el registro #${esc(r.rotoEn)}: ${esc(r.razon)}. Conserve una copia del equipo y revise los accesos al servidor.`;
    cargarAuditoria();
  } catch (e) { toast(e.message, 'error'); }
});

// ----------------------------------------------------------------- DEFENSA
const RAZON_TXT = { trampa: 'escaneo de rutas', ruta404: 'rutas inexistentes', auth: 'fuerza bruta', flood: 'inundación', cuerpo: 'cuerpo gigante', tipo: 'tipo inválido' };
const nombreRazon = (r) => r.startsWith('inyeccion') ? `inyección (${r.split(':')[1] || ''})` : (RAZON_TXT[r] || r);
async function cargarDefensa() {
  const d = await api('/api/seguridad/defensa');
  const c = d.centinela;
  $('kd-vetadas').textContent = c.vetadasAhora;
  $('kd-total').textContent = c.totalBloqueados;
  $('kd-sospechosos').textContent = c.sospechosos.length;
  $('kd-integridad').textContent = d.integridad.ok ? 'Íntegra' : 'Alterada';
  $('kd-integridad').className = `kpi-valor ${d.integridad.ok ? 'text-ok' : 'text-alerta'}`;
  $('vetadas-vacio').classList.toggle('hidden', c.vetadas.length > 0);
  $('lista-vetadas').innerHTML = c.vetadas.map((v) => `
    <li class="px-5 py-3 flex items-center gap-3">
      <div class="min-w-0 flex-1">
        <p class="font-vial tracking-wide">${esc(v.ip)}</p>
        <p class="text-xs text-muted">${v.razones.map(nombreRazon).join(', ')} · ${v.golpes} intentos · hasta ${hora(v.hasta)}${v.vetos > 1 ? ` · reincidente (${v.vetos})` : ''}</p>
      </div>
      <button class="btn-mini" data-levantar="${esc(v.ip)}">Levantar</button>
    </li>`).join('');
  $('ataques-vacio').classList.toggle('hidden', c.recientes.length > 0);
  $('lista-ataques').innerHTML = c.recientes.map((a) => `
    <li class="px-5 py-3">
      <p class="text-sm"><span class="font-vial tracking-wide">${esc(a.ip)}</span> <span class="text-muted">bloqueada</span></p>
      <p class="text-xs text-muted">${hora(a.desde)} · ${a.razones.map(nombreRazon).join(', ')}</p>
    </li>`).join('');
}
document.addEventListener('click', async (ev) => {
  const l = ev.target.closest('[data-levantar]');
  if (!l) return;
  if (!confirm(`¿Levantar el bloqueo de ${l.dataset.levantar}? Volverá a tener acceso.`)) return;
  try { await api('/api/seguridad/levantar-veto', { method: 'POST', body: { ip: l.dataset.levantar } }); toast('Bloqueo levantado'); cargarDefensa(); }
  catch (e) { toast(e.message, 'error'); }
});
$('btn-verificar-integridad').addEventListener('click', async () => {
  try { const r = await api('/api/seguridad/verificar', { method: 'POST' });
    toast(r.ok ? `Auditoría íntegra: ${r.registros} registros verificados` : `Auditoría alterada en #${r.rotoEn}`, r.ok ? 'ok' : 'error');
    cargarDefensa();
  } catch (e) { toast(e.message, 'error'); }
});

// --------------------------------------------------------------- general
const TITULOS = { vivo: 'En vivo · Mapa y rastreo', agentes: 'Agentes de inteligencia', mapa: 'En vivo', chat: 'Chat de equipos', hogar: 'NEXUS Hogar · Clientes', mando: 'Centro de mando', panorama: 'Panorama nacional', drones: 'Drones', investigacion: 'Investigación', historial: 'Historial', camaras: 'Cámaras', usuarios: 'Usuarios', red: 'Red nacional', auditoria: 'Auditoría', defensa: 'Defensa del sistema' };
function cambiarTab(tab) {
  tabActual = tab;
  $('titulo-vista').textContent = TITULOS[tab] || '';
  // Un solo mapa, que se muestra en "En vivo" o en "Mapa y rastreo"
  const hueco = tab === 'vivo' ? $('hueco-vivo') : null;
  if (hueco && $('mapa-div').parentElement !== hueco) hueco.appendChild($('mapa-div'));
  $('barra-motivo').classList.toggle('hidden', !['vivo', 'historial', 'investigacion', 'drones'].includes(tab));
  if (tab === 'investigacion') cargarInvestigacion().catch((e) => toast(e.message, 'error'));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('tab-activa', b.dataset.tab === tab));
  if (tab === 'panorama') cargarPanorama().catch((e) => toast(e.message, 'error'));
  if (tab === 'mando') cargarMando().catch((e) => toast(e.message, 'error'));
  if (tab === 'drones') cargarDrones().catch((e) => toast(e.message, 'error'));
  if (tab === 'camaras') cargarCamaras().catch((e) => toast(e.message, 'error'));
  if (tab === 'usuarios') cargarUsuarios().catch((e) => toast(e.message, 'error'));
  if (tab === 'auditoria') cargarAuditoria().catch((e) => toast(e.message, 'error'));
  if (tab === 'defensa') cargarDefensa().catch((e) => toast(e.message, 'error'));
  if (tab === 'historial') cargarCamaras().catch(() => {});
  if (tab === 'red') cargarRed().catch((e) => toast(e.message, 'error'));
  if (tab === 'hogar' && window.NexusHogar) window.NexusHogar.cargar();
  if (hueco) window.NexusMapa.iniciar().then(() => window.NexusMapa.refrescar()).catch((e) => toast(e.message, 'error'));
  if (window.Atenea && window.Atenea.enTab) window.Atenea.enTab(tab);
}
$('tabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-tab]'); if (b) cambiarTab(b.dataset.tab); });

// Búsqueda rápida: rastrear una patente desde cualquier vista
$('form-buscar-global').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const p = $('buscar-global').value.trim();
  if (!p) return;
  cambiarTab('vivo');
  $('ruta-patente').value = p;
  window.NexusMapa.iniciar().then(() => window.NexusMapa.rastrear(p));
});

$('banner-cerrar').addEventListener('click', () => $('banner').classList.add('hidden'));
$('modal-cerrar').addEventListener('click', () => { if (!modalObligatorio) cerrarModal(); });
$('modal').addEventListener('click', (ev) => { if (ev.target.id === 'modal' && !modalObligatorio) cerrarModal(); });
$('btn-seguridad').addEventListener('click', () => abrirSeguridad().catch((e) => toast(e.message, 'error')));
$('btn-sonido').addEventListener('click', () => {
  sonidoActivo = !sonidoActivo;
  localStorage.setItem('nexus_sonido', sonidoActivo ? 'on' : 'off');
  actualizarBotonSonido();
  if (window.__nexusVozData) window.__nexusVozData.sonido = sonidoActivo;
  if (sonidoActivo) beep();
  else if (window.NexusVoz) window.NexusVoz.silenciar();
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

window.NexusUI = { tab: cambiarTab };

(async function iniciar() {
  try { yo = await api('/api/yo'); } catch { return; }
  $('btn-usuario').innerHTML = `${esc(yo.usuario)}<span class="hidden sm:inline text-muted"> (${yo.rol === 'admin' ? 'administrador' : 'operador'})</span>`;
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
    esDemo = !!c.demo;
    if (c.demo) {
      $('banner-demo').classList.remove('hidden');
      if (!$('motivo').value) $('motivo').value = 'Demostración';
      let oculta = false; try { oculta = sessionStorage.getItem('nexus-guia') === 'no'; } catch { /* sin almacenamiento */ }
      if (!oculta) $('guia-demo').classList.remove('hidden');
      if (c.demoTerreno) $('guia-terreno').href = `/terreno.html#k=${encodeURIComponent(c.demoTerreno)}`;
      const feed = $('feed-dron'); if (feed) { feed.classList.remove('hidden'); const v = $('feed-dron-video'); if (v) v.play().catch(() => { /* autoplay bloqueado */ }); }
      // Primera impresión del demo: abrir directo en la consola táctica (Mapa + Vista táctica activa).
      cambiarTab('vivo');
      if (window.NexusMapa && window.NexusMapa.iniciar) {
        window.NexusMapa.iniciar().then(() => {
          setTimeout(() => { const bt = $('mapa-tactico'); if (bt && !bt.classList.contains('btn-activo')) bt.click(); }, 500);
        }).catch(() => { /* mapa no disponible */ });
      }
    }
    $('b-color').innerHTML = '<option value="">Cualquiera</option>' + c.colores.map((x) => `<option value="${x}">${NOMBRE_COLOR[x] || x}</option>`).join('');
    if (yo.comuna) { $('c-comuna').value = yo.comuna; $('c-comuna').disabled = true; }
    $('subtitulo').textContent = `${c.nodo}${yo.comuna ? `, comuna de ${yo.comuna}` : ''}`;
    $('pie').innerHTML = `${esc(c.nodo)}, versión ${esc(c.version)}<br>Lecturas guardadas ${c.retencionDias} días; alertas ${c.retencionAlertasDias} días.<br>Avisos por Telegram ${c.telegram ? 'activos' : 'sin configurar'}.`;
  } catch { /* opcional */ }
  refrescarVivo();
  setInterval(() => { if (tabActual === 'vivo' && !document.hidden) refrescarVivo(); }, 2000);
  setInterval(() => { if (document.hidden) return; if (tabActual === 'mando') cargarMando().catch(() => {}); else api('/api/mando/resumen').then((r) => marcarBadgeMando(r.sinAsignar)).catch(() => {}); }, 4000);
  setInterval(() => { if (tabActual === 'drones' && !document.hidden) cargarDrones().catch(() => {}); }, 5000);
  setInterval(() => { if (['vivo', 'mapa'].includes(tabActual) && !document.hidden) window.NexusMapa.refrescar(); }, 5000);
})();
