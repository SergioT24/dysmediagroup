// Enlaces directos de contacto: eligen la app según el dispositivo.
// El formulario no necesita JS: envía por POST a FormSubmit.co.
document.addEventListener('DOMContentLoaded', () => {
  const esMovil = () => /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent);

  // WhatsApp: app en celular, WhatsApp Web en PC
  document.querySelectorAll('[data-wa]').forEach((a) => {
    const numero = a.dataset.wa; // 54 + 9 + area + numero, sin + ni espacios
    if (esMovil()) {
      a.href = `whatsapp://send?phone=${numero}`;
    } else {
      a.href = `https://web.whatsapp.com/send?phone=${numero}`;
      a.target = '_blank';
      a.rel = 'noopener';
    }
  });

  // Mail: app predeterminada en celular (mailto:), Gmail en PC
  document.querySelectorAll('[data-mail]').forEach((a) => {
    if (!esMovil()) {
      const mail = encodeURIComponent(a.dataset.mail);
      a.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${mail}`;
      a.target = '_blank';
      a.rel = 'noopener';
    }
  });

  // Si se llega desde Medios con ?medio=TV, preselecciona el rubro
  const medio = new URLSearchParams(window.location.search).get('medio');
  const select = document.getElementById('medio');
  if (medio && select) {
    const coincidencia = Array.from(select.options).find(
      (opt) => opt.value.toLowerCase() === medio.toLowerCase()
    );
    if (coincidencia) select.value = coincidencia.value;
  }
});
