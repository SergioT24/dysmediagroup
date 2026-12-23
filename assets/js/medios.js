// Pestañas por rubro en medios.html (patrón ARIA con navegación por teclado).
document.addEventListener('DOMContentLoaded', () => {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));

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

  // Visor ampliado de fotos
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
});
