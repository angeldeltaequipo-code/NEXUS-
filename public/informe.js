/* NEXUS · Informe mensual imprimible (concejo municipal o directorio) */
(() => {
  const $ = (id) => document.getElementById(id);
  const n = (x) => Number(x || 0).toLocaleString('es-CL');
  const el = (tag, attrs = {}, ...hijos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k === 'class' ? 'class' : k, v);
    for (const h of hijos.flat()) if (h != null) e.append(h instanceof Node ? h : document.createTextNode(String(h)));
    return e;
  };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const ORIGEN = { patente: 'Vehículos buscados', dron: 'Detecciones de drones', sensor: 'Alarmas y pánico', manual: 'Avisos del operador' };
  const params = new URLSearchParams(location.search);
  $('mes').value = params.get('mes') || new Date().toISOString().slice(0, 7);

  async function cargar() {
    const doc = $('doc');
    const r = await fetch(`/api/informe?mes=${$('mes').value}`, { credentials: 'same-origin' });
    if (r.status === 401) { location.href = '/login.html'; return; }
    const d = await r.json();
    if (!r.ok) { doc.textContent = d.error || 'No se pudo generar el informe'; return; }
    const [a, m] = d.mes.split('-').map(Number);
    const titulo = `${MESES[m - 1][0].toUpperCase()}${MESES[m - 1].slice(1)} de ${a}`;
    document.title = `Informe ${titulo} · NEXUS LPR`;
    const inc = d.incidentes.reduce((s, x) => ({ total: s.total + x.total, resueltos: s.resueltos + (x.resueltos || 0) }), { total: 0, resueltos: 0 });
    const cifra = (valor, texto) => el('div', { class: 'cifra' }, el('strong', {}, valor), el('span', {}, texto));
    doc.innerHTML = '';
    doc.append(
      el('header', { class: 'cabecera' }, el('img', { src: '/marca/logo-claro.svg', alt: 'NEXUS LPR', class: 'logo' }),
        el('div', { class: 'folio' }, el('span', {}, 'Informe mensual'), el('strong', {}, titulo))),
      el('h1', {}, `Resultados de la red de seguridad, ${titulo.toLowerCase()}`),
      el('p', { class: 'bajada' }, `${d.organizacion || 'NEXUS LPR'} · alcance ${d.alcance}. Cifras agregadas: este informe no contiene patentes ni datos personales.`),
      el('div', { class: 'cifras' },
        cifra(n(d.lecturas.lecturas), 'lecturas de patentes'),
        cifra(n(d.lecturas.buscados), 'vehículos buscados detectados'),
        cifra(n(inc.resueltos), 'incidentes resueltos'),
        cifra(d.respuesta.medianaMin == null ? '—' : `${d.respuesta.medianaMin} min`, 'tiempo de respuesta (mediana)')),
      el('h2', {}, 'Detección'),
      el('p', {}, `Las cámaras leyeron ${n(d.lecturas.lecturas)} patentes de ${n(d.lecturas.vehiculos)} vehículos distintos. Se generaron ${n(d.lecturas.criticas)} alertas críticas y ${n(d.lecturas.precaucion)} de precaución${d.lecturas.clonaciones ? `, incluidas ${n(d.lecturas.clonaciones)} por posible patente clonada` : ''}. Al cierre, ${n(d.camaras.online)} de ${n(d.camaras.total)} cámaras estaban en línea.`),
      el('h2', {}, 'Respuesta'),
    );
    const t = el('table', { class: 'tabla' }, el('thead', {}, el('tr', {}, ['Origen', 'Incidentes', 'Resueltos', 'Descartados'].map((h) => el('th', {}, h)))));
    const tb = el('tbody');
    for (const x of d.incidentes) tb.append(el('tr', {}, el('td', {}, ORIGEN[x.origen] || x.origen), el('td', {}, n(x.total)), el('td', {}, n(x.resueltos)), el('td', {}, n(x.descartados))));
    if (!d.incidentes.length) tb.append(el('tr', {}, el('td', { colspan: '4' }, 'Sin incidentes en el mes.')));
    t.append(tb);
    doc.append(t,
      el('p', { class: 'nota' }, d.respuesta.casos ? `Tiempo desde la asignación hasta que la unidad llegó al lugar, en ${n(d.respuesta.casos)} casos: promedio ${d.respuesta.promedioMin} min, mediana ${d.respuesta.medianaMin} min.` : 'Aún no hay casos con llegada registrada para medir el tiempo de respuesta.'),
      d.aereo.personas || d.aereo.fuegos ? el('h2', {}, 'Módulo aéreo') : null,
      d.aereo.personas || d.aereo.fuegos ? el('p', {}, `Los drones detectaron ${n(d.aereo.personas)} ${d.aereo.personas === 1 ? 'persona' : 'personas'} y ${n(d.aereo.fuegos)} ${d.aereo.fuegos === 1 ? 'posible foco' : 'posibles focos'} de fuego. Personas rescatadas: ${n(d.aereo.rescatadas)}.`) : null,
      el('h2', {}, 'Comunas'),
    );
    const tc = el('table', { class: 'tabla' }, el('thead', {}, el('tr', {}, ['Comuna', 'Lecturas', 'Alertas'].map((h) => el('th', {}, h)))));
    const tcb = el('tbody');
    for (const c of d.comunas) tcb.append(el('tr', {}, el('td', {}, c.comuna), el('td', {}, n(c.lecturas)), el('td', {}, n(c.alertas))));
    tc.append(tcb);
    doc.append(tc,
      el('h2', {}, 'Control y transparencia'),
      el('p', {}, `Se realizaron ${n(d.busquedas)} búsquedas de patentes, todas con motivo registrado y auditadas. Se emitieron ${n(d.expedientes)} expedientes de evidencia a solicitud de la autoridad.`),
      el('p', { class: 'pie-doc' }, `Generado por NEXUS LPR el ${new Date(d.emitido).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' })}. La emisión de este informe quedó registrada en la auditoría.`));
  }
  $('mes').addEventListener('change', () => { history.replaceState(null, '', `?mes=${$('mes').value}`); cargar(); });
  $('btn-imprimir').addEventListener('click', () => window.print());
  cargar().catch((e) => { $('doc').textContent = e.message; });
})();
