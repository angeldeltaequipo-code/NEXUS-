(() => {
  const $ = (id) => document.getElementById(id);
  const p = new URLSearchParams(location.search);
  if (p.get('folio')) $('folio').value = p.get('folio');
  if (p.get('hash')) $('hash').value = p.get('hash');
  const fecha = (iso) => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'long', timeStyle: 'short' });
  async function verificar() {
    const r = $('resultado');
    r.className = 'resultado'; r.textContent = 'Verificando…';
    try {
      const res = await fetch(`/api/verificar?folio=${encodeURIComponent($('folio').value)}&hash=${encodeURIComponent($('hash').value)}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'No se pudo verificar');
      r.className = `resultado ${j.valido ? 'resultado-ok' : 'resultado-mal'}`;
      r.innerHTML = '';
      const t = document.createElement('strong');
      t.textContent = j.valido ? 'Documento auténtico e íntegro' : 'No verificado';
      const d = document.createElement('p');
      d.textContent = j.valido ? `Folio ${j.folio}, emitido el ${fecha(j.emitido)}, con ${j.lecturas} lecturas. El contenido no ha sido modificado.` : j.razon;
      r.append(t, d);
    } catch (e) { r.className = 'resultado resultado-mal'; r.textContent = e.message; }
  }
  $('form').addEventListener('submit', (ev) => { ev.preventDefault(); verificar(); });
  if (p.get('folio') && p.get('hash')) verificar();
})();
