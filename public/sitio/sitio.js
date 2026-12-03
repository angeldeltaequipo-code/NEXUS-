/* NEXUS · sitio público: menú "Plataforma" (clic y hover) */
(() => {
  const menu = document.querySelector('.menu');
  if (!menu) return;
  const boton = menu.querySelector('.menu-boton');
  const abrir = (v) => { menu.toggleAttribute('data-abierto', v); boton.setAttribute('aria-expanded', v ? 'true' : 'false'); };
  boton.addEventListener('click', (e) => { e.stopPropagation(); abrir(!menu.hasAttribute('data-abierto')); });
  menu.addEventListener('mouseenter', () => abrir(true));
  menu.addEventListener('mouseleave', () => abrir(false));
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) abrir(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') abrir(false); });
  menu.querySelectorAll('.menu-panel a').forEach((a) => a.addEventListener('click', () => abrir(false)));
})();
