/* NEXUS · Expediente de evidencia (documento imprimible) */
(() => {
  const $ = (id) => document.getElementById(id);
  const TZ = 'America/Santiago';
  const folio = new URLSearchParams(location.search).get('folio');
  const fh = (iso) => new Date(iso).toLocaleString('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const el = (tag, attrs = {}, ...hijos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else e.setAttribute(k, v); }
    for (const h of hijos.flat()) if (h != null) e.append(h instanceof Node ? h : document.createTextNode(String(h)));
    return e;
  };
  const placa = (p) => { const x = String(p).replace(/[^A-Z0-9]/gi, ''); return el('span', { class: 'placa' }, `${x.slice(0, 2)}·${x.slice(2, 4)}·${x.slice(4)}`); };
  const NOMBRE_COLOR = { blanco: 'Blanco', gris: 'Gris', negro: 'Negro', rojo: 'Rojo', azul: 'Azul', verde: 'Verde', cafe: 'Café', amarillo: 'Amarillo', naranjo: 'Naranjo', morado: 'Morado' };

  /** Recorrido en SVG, proyección simple (suficiente para la escala de una región) */
  function mapaRecorrido(lecturas) {
    const pts = lecturas.filter((l) => l.lat != null);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 600 360'); svg.setAttribute('class', 'recorrido'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Esquema del recorrido según las cámaras que leyeron la patente');
    if (!pts.length) return svg;
    const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
    const cos = Math.cos(((Math.max(...lats) + Math.min(...lats)) / 2) * Math.PI / 180);
    let [x0, x1, y0, y1] = [Math.min(...lngs) * cos, Math.max(...lngs) * cos, Math.min(...lats), Math.max(...lats)];
    const pad = Math.max(x1 - x0, y1 - y0, 0.01) * 0.12; x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const esc = Math.min(560 / (x1 - x0), 320 / (y1 - y0));
    const ox = (600 - (x1 - x0) * esc) / 2, oy = (360 - (y1 - y0) * esc) / 2;
    const xy = (p) => [ox + (p.lng * cos - x0) * esc, oy + (y1 - p.lat) * esc];
    const linea = document.createElementNS(NS, 'polyline');
    linea.setAttribute('points', pts.map((p) => xy(p).join(',')).join(' '));
    linea.setAttribute('class', 'recorrido-linea'); svg.append(linea);
    pts.forEach((p, i) => {
      if (i > 0 && pts[i - 1].camara === p.camara && i < pts.length - 1) return; // un número por cámara consecutiva
      const [x, y] = xy(p);
      const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 11); c.setAttribute('class', 'recorrido-punto');
      const t = document.createElementNS(NS, 'text'); t.setAttribute('x', x); t.setAttribute('y', y + 4); t.setAttribute('class', 'recorrido-num'); t.textContent = p.n;
      svg.append(c, t);
    });
    return svg;
  }

  async function foto(l) {
    try {
      const r = await fetch(`/api/eventos/${l.evento}/foto`, { credentials: 'same-origin' });
      if (!r.ok) return null;
      return el('img', { src: URL.createObjectURL(await r.blob()), alt: `Foto de la lectura ${l.n}`, class: 'foto' });
    } catch { return null; }
  }

  async function cargar() {
    const doc = $('doc');
    if (!folio) { doc.textContent = 'Falta el folio del expediente.'; return; }
    const r = await fetch(`/api/expedientes/${encodeURIComponent(folio)}`, { credentials: 'same-origin' });
    if (r.status === 401) { location.href = '/login.html'; return; }
    const j = await r.json();
    if (!r.ok) { doc.textContent = j.error || 'No se pudo cargar el expediente'; return; }
    const c = j.contenido;
    document.title = `Expediente ${c.folio} · ${c.patente}`;
    doc.innerHTML = '';

    const poner = (...xs) => doc.append(...xs.filter((x) => x != null));
    poner(
      el('header', { class: 'cabecera' },
        el('img', { src: '/marca/logo-claro.svg', alt: 'NEXUS LPR', class: 'logo' }),
        el('div', { class: 'folio' }, el('span', {}, 'Folio'), el('strong', {}, c.folio))),
      el('h1', {}, 'Expediente de evidencia: lecturas de patente'),
      el('p', { class: 'bajada' }, 'Registro automático de las cámaras de lectura de patentes de la red NEXUS, emitido a solicitud de la autoridad indicada en el motivo.'),
      !j.integro ? el('p', { class: 'aviso-mal' }, 'Atención: el registro no supera la verificación de integridad del servidor.') : null,
      el('dl', { class: 'ficha' },
        el('div', {}, el('dt', {}, 'Patente'), el('dd', {}, placa(c.patente))),
        el('div', {}, el('dt', {}, 'Motivo o causa'), el('dd', {}, c.motivo)),
        el('div', {}, el('dt', {}, 'Período consultado'), el('dd', {}, `${fh(c.periodo.desde)} a ${fh(c.periodo.hasta)}`)),
        el('div', {}, el('dt', {}, 'Emitido'), el('dd', {}, `${fh(c.emitido)} por ${c.emisor.usuario} (${c.emisor.alcance})`)),
        c.encargo ? el('div', {}, el('dt', {}, 'Encargo vigente'), el('dd', {}, `${c.encargo.motivo} · nivel ${c.encargo.nivel.toLowerCase()}`)) : null,
        el('div', {}, el('dt', {}, 'Sistema'), el('dd', {}, `${c.sistema}${c.nodo ? ` · ${c.nodo}` : ''}`))),
      el('h2', {}, 'Resumen'),
      el('p', { class: 'resumen' }, `${c.resumen.lecturas} lecturas entre el ${fh(c.resumen.primera)} y el ${fh(c.resumen.ultima)}, en ${c.resumen.comunas.length} comuna(s): ${c.resumen.comunas.join(', ') || 'sin comuna registrada'}. Recorrido aproximado de ${c.resumen.kmTotal} km entre cámaras.${c.resumen.tramosImposibles ? ` Se detectaron ${c.resumen.tramosImposibles} tramo(s) imposibles de recorrer a tiempo por un solo vehículo: posible patente clonada.` : ''}`),
      mapaRecorrido(c.lecturas),
      el('h2', {}, 'Lecturas'),
    );

    const tabla = el('table', { class: 'tabla' },
      el('thead', {}, el('tr', {}, ['N°', 'Fecha y hora', 'Cámara y lugar', 'Coordenadas', 'Confianza', 'Color', 'Foto (SHA-256)'].map((h) => el('th', {}, h)))));
    const cuerpo = el('tbody');
    for (const l of c.lecturas) {
      cuerpo.append(el('tr', {},
        el('td', {}, l.n), el('td', { class: 'nowrap' }, fh(l.timestamp)),
        el('td', {}, el('strong', {}, l.camara), el('br'), [l.ubicacion, l.comuna].filter(Boolean).join(', ')),
        el('td', { class: 'mono' }, l.lat != null ? `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}` : '—'),
        el('td', {}, l.confianza != null && l.confianza !== '' ? (/%$/.test(String(l.confianza)) ? String(l.confianza) : `${Number(l.confianza).toFixed(1)}%`) : '—'),
        el('td', {}, NOMBRE_COLOR[l.color] || '—'),
        el('td', { class: 'mono hash-corto' }, l.foto ? (l.foto.sha256 || l.foto.nota) : 'Sin foto')));
    }
    tabla.append(cuerpo);
    doc.append(tabla);

    const conFoto = c.lecturas.filter((l) => l.foto && l.foto.sha256);
    if (conFoto.length) {
      doc.append(el('h2', {}, 'Fotografías'));
      const grilla = el('div', { class: 'fotos' });
      doc.append(grilla);
      for (const l of conFoto.slice(0, 24)) {
        const img = await foto(l);
        grilla.append(el('figure', {}, img || el('div', { class: 'foto foto-vacia' }, 'No disponible'),
          el('figcaption', {}, `Lectura ${l.n} · ${fh(l.timestamp)} · ${l.camara}`)));
      }
    }

    const urlVerif = `${location.origin}/verificar.html?folio=${encodeURIComponent(c.folio)}&hash=${j.hash}`;
    doc.append(
      el('h2', {}, 'Integridad y cadena de custodia'),
      el('p', {}, 'Las lecturas fueron generadas automáticamente por las cámaras de la red y registradas en el servidor al momento de su captura. Este expediente congela ese contenido; su huella digital SHA-256 se guarda junto a una firma del servidor. Cualquier modificación del contenido cambia la huella.'),
      el('p', {}, 'Para verificar que este documento es auténtico e íntegro, ingrese el folio y el código en:'),
      el('p', { class: 'mono enlace-verif' }, `${location.origin}/verificar.html`),
      el('dl', { class: 'ficha ficha-sello' },
        el('div', {}, el('dt', {}, 'Folio'), el('dd', { class: 'mono' }, c.folio)),
        el('div', {}, el('dt', {}, 'Código de integridad (SHA-256)'), el('dd', { class: 'mono hash' }, j.hash))),
      el('p', { class: 'pie-doc' }, 'Documento emitido por NEXUS LPR. La consulta que originó este expediente quedó registrada en la auditoría del sistema con usuario, hora y motivo. Uso exclusivo para la investigación indicada.'),
      el('a', { href: urlVerif, class: 'no-imprimir enlace' }, 'Verificar este expediente ahora'),
    );
  }

  $('btn-imprimir').addEventListener('click', () => window.print());
  cargar().catch((e) => { $('doc').textContent = e.message; });
})();
