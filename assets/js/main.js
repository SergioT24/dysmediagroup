// Menú móvil y año automático del footer.
document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.querySelector('.nav-toggle');
  const nav = document.querySelector('.site-nav');

  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const abierto = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(abierto));
    });
  }

  const yearEl = document.querySelector('[data-year]');
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  const footerBottom = document.querySelector('.footer-bottom');
  if (footerBottom) {
    const counter = document.createElement('p');
    counter.className = 'visit-counter';
    counter.textContent = 'Visitas: cargando';
    footerBottom.appendChild(counter);

    fetch('https://dys-medios-gestion.dysmediagroupedition.workers.dev/api/visit', {
      method: 'POST',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then((response) => {
        if (!response.ok) throw new Error('No se pudo cargar el contador');
        return response.json();
      })
      .then((result) => {
        if (Number.isFinite(result.total)) {
          counter.textContent = `Visitas: ${result.total.toLocaleString('es-AR')}`;
        }
      })
      .catch(() => {
        counter.textContent = '';
        counter.remove();
      });
  }
});
