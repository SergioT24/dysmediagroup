// Pestañas de medios.html (patrón ARIA con navegación por teclado).
// Cada [role="tablist"] se maneja por separado: así funcionan tanto los rubros
// principales (TV, Vía Pública, etc.) como las ciudades dentro de Vía Pública.
document.addEventListener('DOMContentLoaded', () => {
  const tablists = Array.from(document.querySelectorAll('[role="tablist"]'));

  tablists.forEach((tablist) => {
    // Solo las pestañas hijas directas de ESTE grupo (ignora las pestañas anidadas).
    const tabs = Array.from(tablist.querySelectorAll(':scope > [role="tab"]'));

    function activar(tab) {
      tabs.forEach((t) => {
        const seleccionado = t === tab;
        t.setAttribute('aria-selected', String(seleccionado));
        t.tabIndex = seleccionado ? 0 : -1;
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !seleccionado;
      });
    }

    tabs.forEach((tab, indice) => {
      tab.addEventListener('click', () => activar(tab));

      tab.addEventListener('keydown', (e) => {
        let destino = null;
        if (e.key === 'ArrowRight') destino = (indice + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') destino = (indice - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') destino = 0;
        else if (e.key === 'End') destino = tabs.length - 1;

        if (destino !== null) {
          e.preventDefault();
          tabs[destino].focus();
          activar(tabs[destino]);
        }
      });
    });
  });

  // Visor ampliado de fotos (lightbox)
  const lightbox = document.getElementById('lightbox');
  const lbImg = document.getElementById('lightbox-img');
  const lbCaption = document.getElementById('lightbox-caption');
  const cerrar = document.getElementById('lightbox-cerrar');

  document.addEventListener('click', (e) => {
    const boton = e.target.closest('.foto');
    if (!boton || !lightbox) return;
    lbImg.src = boton.dataset.src;
    lbImg.alt = boton.querySelector('img')?.alt || '';
    lbCaption.textContent = boton.dataset.caption || '';
    lightbox.showModal();
  });

  cerrar?.addEventListener('click', () => lightbox.close());
  lightbox?.addEventListener('click', (e) => {
    if (e.target === lightbox) lightbox.close();
  });

  // Si se llega desde Inicio con un hash (ej. medios.html#via-publica),
  // se abre la pestaña correspondiente y se hace scroll hasta las pestañas.
  function activarDesdeHash() {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const tab = document.getElementById(`tab-${hash}`);
    if (!tab) return;
    tab.click();
    const grupo = tab.closest('.tabs');
    if (grupo) grupo.scrollIntoView({ block: 'start' });
  }

  activarDesdeHash();
  window.addEventListener('hashchange', activarDesdeHash);
});
