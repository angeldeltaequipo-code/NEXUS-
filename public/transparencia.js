'use strict';
(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('es-CL');
  try {
    const d = await (await fetch('/api/transparencia')).json();
    $('org').textContent = `${d.organizacion} · Sistema de lectura de patentes`;
    $('t-camaras').textContent = num(d.camaras);
    $('t-comunas').textContent = num(d.comunas);
    $('t-busquedas').textContent = num(d.busquedas30d);
    $('t-alertas').textContent = num(d.alertas30d);
    $('t-lecturas').textContent = num(d.lecturas30d);
    $('t-encargos').textContent = num(d.encargosVigentes);
    $('t-usuarios').textContent = num(d.usuariosActivos);
    const p = d.politica;
    const fila = (k, v) => `<div class="flex justify-between gap-4 py-2"><dt class="text-muted">${k}</dt><dd class="font-medium text-right">${v}</dd></div>`;
    $('t-politica').innerHTML = [
      fila('Lecturas sin alerta se borran tras', `${p.retencionLecturasDias} días`),
      fila('Alertas se borran tras', `${p.retencionAlertasDias} días`),
      fila('Fotos', p.fotosDeTodasLasLecturas ? `De todas las lecturas, borradas a los ${p.retencionFotosDias} días` : 'Solo de vehículos buscados (alertas)'),
      fila('Motivo obligatorio en cada búsqueda', p.motivoObligatorio ? 'Sí' : 'No'),
      fila('Registro de auditoría de accesos', p.auditoria ? 'Sí' : 'No'),
      fila('Marco legal', 'Ley 21.719 de Protección de Datos Personales'),
    ].join('');
    $('t-no').innerHTML = p.noSeRecolecta.map((x) => `<li class="flex gap-2"><span class="text-alerta font-bold">✕</span>${esc(x)}</li>`).join('');
    const max = Math.max(1, ...d.busquedasPorMes.map((m) => m.n));
    $('t-meses').innerHTML = d.busquedasPorMes.length ? d.busquedasPorMes.map((m) => {
      const alto = Math.max(4, Math.round((m.n / max) * 120));
      return `<div class="flex-1 flex flex-col items-center justify-end gap-1 h-full" title="${m.n} búsquedas">
        <span class="text-xs font-vial tracking-wide">${m.n}</span>
        <div class="w-full max-w-12 rounded-t bg-accent barra-${alto}"></div>
        <span class="text-[10px] text-muted">${m.mes.slice(5)}/${m.mes.slice(2, 4)}</span></div>`;
    }).join('') : '<p class="text-sm text-muted">Aún no hay búsquedas registradas.</p>';
    // Alturas de barra sin estilos en línea (la política de seguridad no los permite)
    const hoja = new CSSStyleSheet();
    hoja.replaceSync(d.busquedasPorMes.map((m) => {
      const alto = Math.max(4, Math.round((m.n / max) * 120));
      return `.barra-${alto}{height:${alto}px}`;
    }).join(''));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, hoja];
    $('t-actualizado').textContent = `Actualizado: ${new Date(d.actualizado).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}`;
  } catch {
    $('t-actualizado').textContent = 'No se pudo cargar la información.';
  }
})();
