// Panel de gestión de Medios (/gestion/).
// - En producción: login con Google (ID token) contra un Cloudflare Worker que
//   valida que el mail esté autorizado y publica los cambios en GitHub.
// - En localhost: modo demo sin publicación real (no guarda nada en el repo).
(function () {
  'use strict';

  var CONFIG = window.DYS_ADMIN_CONFIG || {};
  var app = document.getElementById('admin-app');
  var toastEl = document.getElementById('admin-toast');
  var fileInput = document.getElementById('admin-file-input');

  var SESSION_KEY = 'dys-medios-admin-session';
  var MAX_ORIGINAL = 25 * 1024 * 1024;
  var MAX_WEBP = 2.5 * 1024 * 1024;
  var MAX_LADO = 1600;
  var CALIDAD = 0.82;
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var IMG_RE = /^assets\/img\/medios\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:webp|png|jpe?g|svg)$/i;
  var TIPOS_GALERIA = ['galeria', 'logos', 'secciones'];

  var esLocal = ['127.0.0.1', 'localhost', '::1', '[::1]'].indexOf(location.hostname) !== -1;
  var params = new URLSearchParams(location.search);
  var configurado = Boolean(CONFIG.workerUrl && CONFIG.googleClientId);
  var MODO = esLocal && (params.get('demo') === '1' || !configurado) ? 'demo' : (configurado ? 'live' : 'sin-config');

  var state = {
    modo: MODO,
    session: null,
    data: null,
    original: null,
    sha: null,
    selectedRubro: null,
    selectedCity: null,
    selectedSection: null,
    dirty: false,
    saving: false,
    savingStatus: '',
    deployWarning: '',
    converting: 0,
    loginError: '',
    fileMode: null,
    replaceIndex: -1,
  };

  // ---------- Utilidades ----------

  function esc(valor) {
    return String(valor == null ? '' : valor)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function dormir(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function slugify(texto) {
    return String(texto == null ? '' : texto)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-{2,}/g, '-');
  }

  function slugUnico(base, usados) {
    var raiz = slugify(base) || 'medio';
    if (!usados.has(raiz)) return raiz;
    for (var i = 2; i < 1000; i++) {
      var candidato = raiz + '-' + i;
      if (!usados.has(candidato)) return candidato;
    }
    return raiz + '-' + Date.now();
  }

  function hexAleatorio(bytes) {
    var a = new Uint8Array(bytes);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function formatoPeso(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    return (bytes / (1024 * 1024)).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB';
  }

  function formatoPesoExacto(bytes) {
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' MB';
  }

  function nombreEpigrafe(fileName) {
    var base = String(fileName || '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!base) return '';
    return base.charAt(0).toUpperCase() + base.slice(1);
  }

  function nombreWebp(slugBase, originalName) {
    var base = slugify(String(originalName || '').replace(/\.[^.]+$/, '')) || 'imagen';
    var prefijo = slugBase || 'medios';
    var recortado = (prefijo + '-' + base).slice(0, 58).replace(/-+$/, '');
    return recortado + '-' + hexAleatorio(3) + '.webp';
  }

  function clonar(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function icono(nombre) {
    if (nombre === 'mapa') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21s7-5.3 7-11a7 7 0 1 0-14 0c0 5.7 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
    }
    if (nombre === 'logos') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5L5 20"/></svg>';
  }

  function iconoRubro(r) {
    if (r.tipo === 'ciudades') return icono('mapa');
    if (r.tipo === 'logos') return icono('logos');
    return icono('galeria');
  }

  function iconoTexto(nombre) {
    if (nombre === 'mas') {
      return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>';
    }
    return '';
  }

  var toastTimer = null;
  function toast(mensaje, tipo, ms) {
    if (!toastEl) return;
    toastEl.textContent = mensaje;
    toastEl.className = 'admin-toast is-visible' + (tipo === 'success' ? ' is-success' : tipo === 'error' ? ' is-error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-visible');
    }, ms || 4500);
  }

  // ---------- Sesión ----------

  function guardarSesion(sesion) {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(sesion)); } catch (e) { /* sin storage */ }
  }

  function leerSesion() {
    try {
      var s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (s && s.token && s.exp && s.exp * 1000 > Date.now() + 5000) return s;
    } catch (e) { /* ignorar */ }
    return null;
  }

  function borrarSesion() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* ignorar */ }
  }

  // ---------- Backends ----------

  function backendDemo() {
    return {
      login: function () {
        return dormir(300).then(function () {
          return { token: 'demo', email: 'Modo demo', exp: Math.floor(Date.now() / 1000) + 3600 };
        });
      },
      load: function () {
        return fetch('data/medios.json', { cache: 'no-store' }).then(function (r) {
          if (!r.ok) throw new Error('No se pudo leer data/medios.json (' + r.status + ').');
          return r.json();
        }).then(function (data) { return { data: data, sha: 'demo' }; });
      },
      upload: function (blob, filename) {
        return dormir(200).then(function () { return { path: 'assets/img/medios/' + filename, bytes: blob.size }; });
      },
      save: function () {
        return dormir(550).then(function () { return { sha: 'demo-' + Date.now() }; });
      },
    };
  }

  function workerBase() {
    return String(CONFIG.workerUrl || '').replace(/\/+$/, '');
  }

  function apiWorker(path, opciones) {
    var opts = opciones || {};
    var headers = Object.assign({}, opts.headers || {});
    if (state.session && state.session.token) headers.Authorization = 'Bearer ' + state.session.token;
    var payload = opts.body;
    if (payload !== undefined && !opts.raw) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(payload);
    }
    return fetch(workerBase() + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: payload,
      cache: 'no-store',
    }).catch(function () {
      throw new Error('No se pudo conectar con el servidor de publicación. Revisá tu conexión e intentá de nuevo.');
    }).then(function (resp) {
      return resp.json().catch(function () { return null; }).then(function (json) {
        if (!resp.ok) {
          var err = new Error((json && json.error) || 'Error del servidor (' + resp.status + ').');
          err.status = resp.status;
          throw err;
        }
        return json;
      });
    });
  }

  function backendLive() {
    return {
      login: function (credential) {
        return apiWorker('/api/login', { method: 'POST', body: { credential: credential } });
      },
      load: function () {
        return apiWorker('/api/medios');
      },
      upload: function (blob, filename) {
        return apiWorker('/api/upload?name=' + encodeURIComponent(filename), {
          method: 'POST',
          raw: true,
          body: blob,
          headers: { 'Content-Type': 'image/webp' },
        });
      },
      save: function (data, sha) {
        return apiWorker('/api/medios', { method: 'PUT', body: { data: data, sha: sha } });
      },
    };
  }

  function backend() {
    return state.modo === 'demo' ? backendDemo() : backendLive();
  }

  // ---------- Datos ----------

  function normalizarCargados(crudo) {
    if (!crudo || typeof crudo !== 'object' || !Array.isArray(crudo.rubros)) {
      throw new Error('El archivo data/medios.json no tiene el formato esperado.');
    }
    var copia = clonar(crudo);
    copia.rubros.forEach(function (r) {
      if (!Array.isArray(r.imagenes)) r.imagenes = [];
      if (!Array.isArray(r.ciudades)) r.ciudades = [];
      if (!Array.isArray(r.secciones)) r.secciones = [];
      r.ciudades.forEach(function (c) {
        if (!Array.isArray(c.imagenes)) c.imagenes = [];
      });
      r.secciones.forEach(function (s) {
        if (!Array.isArray(s.imagenes)) s.imagenes = [];
      });
    });
    return copia;
  }

  function serializarImagen(img, fallback) {
    var epigrafe = String(img.epigrafe || '').trim();
    var alt = String(img.alt || '').trim() || epigrafe || String(fallback || '');
    var salida = { src: img.src, alt: alt, epigrafe: epigrafe };
    if (Number.isInteger(img.ancho) && img.ancho > 0 && Number.isInteger(img.alto) && img.alto > 0) {
      salida.ancho = img.ancho;
      salida.alto = img.alto;
    }
    return salida;
  }

  function serializar(data) {
    return {
      version: 1,
      rubros: data.rubros.map(function (r) {
        var base = {
          slug: r.slug,
          titulo: String(r.titulo || '').trim(),
          descripcion: String(r.descripcion || '').trim(),
          tipo: r.tipo,
        };
        if (r.tipo === 'ciudades') {
          base.imagenes = [];
          base.ciudades = r.ciudades.map(function (c) {
            return {
              slug: c.slug,
              nombre: String(c.nombre || '').trim(),
              descripcion: String(c.descripcion || '').trim(),
              imagenes: c.imagenes.map(function (img) { return serializarImagen(img, r.titulo + ' - ' + c.nombre); }),
            };
          });
          base.secciones = [];
        } else if (r.tipo === 'secciones') {
          base.imagenes = [];
          base.ciudades = [];
          base.secciones = r.secciones.map(function (s) {
            return {
              slug: s.slug,
              nombre: String(s.nombre || '').trim(),
              descripcion: String(s.descripcion || '').trim(),
              imagenes: s.imagenes.map(function (img) { return serializarImagen(img, r.titulo + ' - ' + s.nombre); }),
            };
          });
        } else if (r.tipo === 'secciones') {
          var slugsSecciones = new Set();
          r.secciones.forEach(function (s, si) {
            s.nombre = String(s.nombre || '').trim();
            s.descripcion = String(s.descripcion || '').trim();
            var etiquetaSeccion = s.nombre || ('título #' + (si + 1));
            if (!s.nombre) registrar({ mensaje: 'Un título interno de «' + r.titulo + '» necesita un nombre.', rubro: r, seccion: s, campo: 'seccion-nombre' });
            if (!SLUG_RE.test(s.slug || '')) registrar({ mensaje: 'El enlace público de «' + etiquetaSeccion + '» no es válido.', rubro: r, seccion: s, campo: 'seccion-nombre' });
            if (slugsSecciones.has(s.slug)) registrar({ mensaje: 'El título «' + etiquetaSeccion + '» tiene un enlace repetido dentro de ' + r.titulo + '.', rubro: r, seccion: s, campo: 'seccion-nombre' });
            slugsSecciones.add(s.slug);
            s.imagenes.forEach(function (img, ii) {
              if (!img._blob && !IMG_RE.test(img.src || '')) {
                registrar({ mensaje: 'Falta la imagen #' + (ii + 1) + ' de «' + etiquetaSeccion + '». Reemplazala o eliminala.', rubro: r, seccion: s, imgIndex: ii });
              }
            });
          });
        } else {
          base.imagenes = r.imagenes.map(function (img) { return serializarImagen(img, r.titulo); });
          base.ciudades = [];
          base.secciones = [];
        }
        return base;
      }),
    };
  }

  function imagenesDe(data) {
    var lista = [];
    data.rubros.forEach(function (r) {
      r.imagenes.forEach(function (img) { lista.push(img); });
      r.ciudades.forEach(function (c) {
        c.imagenes.forEach(function (img) { lista.push(img); });
      });
      r.secciones.forEach(function (s) {
        s.imagenes.forEach(function (img) { lista.push(img); });
      });
    });
    return lista;
  }

  function contarImagenesRubro(r) {
    if (r.tipo === 'secciones') {
      return (Array.isArray(r.secciones) ? r.secciones : []).reduce(function (total, seccion) {
        return total + (Array.isArray(seccion.imagenes) ? seccion.imagenes.length : 0);
      }, 0);
    }
    return Array.isArray(r.imagenes) ? r.imagenes.length : 0;
  }

  function liberarPreviews() {
    if (!state.data) return;
    imagenesDe(state.data).forEach(function (img) {
      if (img._preview) {
        try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ }
      }
    });
  }

  function contenedorActivo() {
    var r = state.selectedRubro;
    if (!r) return null;
    if (r.tipo === 'ciudades') {
      var c = state.selectedCity;
      if (!c) return null;
      return {
        tipo: 'ciudad', rubro: r, ciudad: c, imagenes: c.imagenes,
        slugBase: r.slug + '-' + c.slug, fallbackAlt: r.titulo + ' - ' + c.nombre,
      };
    }
    if (r.tipo === 'secciones') {
      var s = state.selectedSection;
      if (!s) return null;
      return {
        tipo: 'seccion', rubro: r, ciudad: null, seccion: s, imagenes: s.imagenes,
        slugBase: r.slug + '-' + s.slug, fallbackAlt: r.titulo + ' - ' + s.nombre,
      };
    }
    return { tipo: 'rubro', rubro: r, ciudad: null, imagenes: r.imagenes, slugBase: r.slug, fallbackAlt: r.titulo };
  }

  function indiceDeRubro(rubro) {
    return state.data.rubros.indexOf(rubro);
  }

  // ---------- Render: estados simples ----------

  function renderCargando(texto) {
    app.innerHTML = '<main class="admin-cargando" role="status"><span class="admin-spinner" aria-hidden="true"></span> ' + esc(texto || 'Cargando…') + '</main>';
  }

  function renderEstado(titulo, html) {
    app.innerHTML = '<main class="admin-estado"><div class="admin-estado-card">' +
      '<p class="admin-eyebrow">Gestión de Medios</p><h1>' + esc(titulo) + '</h1>' + html + '</div></main>';
  }

  function renderSinConfig() {
    renderEstado('Panel de gestión sin configurar',
      '<p>Este panel todavía no está conectado para publicar cambios. Falta cargar el <strong>Client ID de Google</strong> y la <strong>URL del Worker</strong> en <code>assets/js/admin-config.js</code> y desplegar el Worker.</p>' +
      '<p>La guía paso a paso está en <code>docs/panel-medios.md</code>.</p>' +
      '<p>En tu PC podés probar el modo demo local abriendo <code>/gestion/?demo=1</code>.</p>' +
      '<p><a class="btn-admin btn-admin--ghost" href="medios.html">Volver a Medios</a></p>');
  }

  // ---------- Render: login ----------

  function renderLogin() {
    var demo = state.modo === 'demo';
    var error = state.loginError || '';
    var html = '<main class="admin-login-wrap"><div class="admin-login-card">' +
      '<img class="admin-login-logo" src="assets/img/logo-ds.png" alt="D&amp;S Mediagroup" width="205" height="168" />' +
      '<p class="admin-eyebrow">Acceso privado</p>' +
      '<h1>Gestión de Medios</h1>' +
      '<p>Ingresá para editar fotos, epígrafes, rubros y ciudades de la sección Medios.</p>';
    if (demo) {
      html += '<div class="demo-box"><strong>Modo demostración local</strong>' +
        '<p>Podés probar la edición y la conversión de fotos a WebP. Los cambios <strong>no se publican</strong> ni se guardan al recargar.</p>' +
        '<button type="button" class="btn-admin btn-admin--publish" data-action="demo-login">Entrar al modo demo</button></div>';
    } else {
      html += '<div class="google-slot" id="google-slot"></div>' +
        '<p class="login-foot">Solo pueden ingresar las cuentas de Google autorizadas. Si tu cuenta no tiene permiso, avisale a la administradora del sitio.</p>';
    }
    html += '<p class="login-error" id="login-error" role="alert">' + esc(error) + '</p>' +
      '<p class="login-foot"><a href="medios.html">← Volver al sitio</a></p>' +
      '</div></main>';
    app.innerHTML = html;
    if (!demo) montarGoogle();
  }

  function mostrarErrorLogin(mensaje) {
    state.loginError = mensaje || '';
    var el = document.getElementById('login-error');
    if (el) el.textContent = mensaje || '';
  }

  var googleLoader = null;
  function cargarGoogle() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (!googleLoader) {
      googleLoader = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true;
        s.defer = true;
        s.onload = function () { resolve(); };
        s.onerror = function () {
          googleLoader = null;
          reject(new Error('No se pudo cargar el inicio de sesión de Google. Revisá tu conexión y recargá la página.'));
        };
        document.head.appendChild(s);
      });
    }
    return googleLoader;
  }

  function montarGoogle() {
    cargarGoogle().then(function () {
      var slot = document.getElementById('google-slot');
      if (!slot || !window.google || !window.google.accounts) return;
      window.google.accounts.id.initialize({
        client_id: CONFIG.googleClientId,
        callback: alRecibirCredencial,
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      window.google.accounts.id.renderButton(slot, {
        theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'es',
      });
    }).catch(function (err) {
      mostrarErrorLogin(err.message || 'No se pudo iniciar el login con Google.');
    });
  }

  function alRecibirCredencial(response) {
    if (!response || !response.credential) {
      mostrarErrorLogin('No se recibió la credencial de Google. Intentá de nuevo.');
      return;
    }
    mostrarErrorLogin('');
    toast('Verificando tu cuenta de Google…', 'info', 2500);
    backendLive().login(response.credential).then(function (resp) {
      state.session = { token: resp.token, email: resp.email, exp: resp.exp };
      guardarSesion(state.session);
      state.loginError = '';
      return cargarDatos();
    }).catch(function (err) {
      if (err.status === 401) {
        mostrarErrorLogin('No se pudo validar tu cuenta de Google. Intentá de nuevo.');
      } else if (err.status === 403) {
        mostrarErrorLogin(err.message || 'Esta cuenta no está autorizada para editar Medios.');
      } else {
        mostrarErrorLogin(err.message || 'No se pudo iniciar sesión.');
      }
    });
  }

  // ---------- Carga y pintado general ----------

  function cargarDatos() {
    renderCargando('Cargando medios…');
    return backend().load().then(function (res) {
      liberarPreviews();
      var datos = normalizarCargados(res.data);
      state.data = datos;
      state.original = serializar(datos);
      state.sha = res.sha;
      state.dirty = false;
      state.saving = false;
      state.deployWarning = '';
      state.selectedRubro = datos.rubros[0] || null;
      state.selectedCity = datos.rubros[0] && datos.rubros[0].tipo === 'ciudades' ? (datos.rubros[0].ciudades[0] || null) : null;
      state.selectedSection = datos.rubros[0] && datos.rubros[0].tipo === 'secciones' ? (datos.rubros[0].secciones[0] || null) : null;
      pintarApp();
    }).catch(function (err) {
      if (err && (err.status === 401 || err.status === 403)) {
        state.session = null;
        borrarSesion();
        state.loginError = err.status === 401 ? 'Tu sesión venció. Volvé a ingresar con Google.' : (err.message || 'Esta cuenta no está autorizada.');
        renderLogin();
        return;
      }
      renderEstado('No se pudieron cargar los medios',
        '<p>' + esc((err && err.message) || 'Error inesperado.') + '</p>' +
        '<p><button type="button" class="btn-admin btn-admin--primary" data-action="reload">Reintentar</button></p>');
    });
  }

  function pintarApp() {
    app.innerHTML =
      '<header class="admin-topbar">' +
        '<a class="admin-brand" href="medios.html" target="_blank" rel="noopener">' +
          '<img class="admin-brand-logo" src="assets/img/logo-ds.png" alt="" width="205" height="168" />' +
          '<span class="admin-brand-text"><small>D&amp;S Mediagroup</small><h1 class="admin-brand-title">Gestión de Medios</h1></span>' +
        '</a>' +
        '<div class="admin-topbar-right">' +
          (state.modo === 'demo' ? '<span class="admin-chip admin-chip--demo">Demo local · no publica</span>' : '') +
          '<span class="admin-chip admin-chip--user" title="' + esc(state.session && state.session.email) + '">' + esc(state.session && state.session.email) + '</span>' +
          '<a class="btn-admin btn-admin--ghost btn-admin--sm" href="medios.html" target="_blank" rel="noopener">Ver Medios ↗</a>' +
          '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="logout">Salir</button>' +
        '</div>' +
      '</header>' +
      '<div class="admin-shell">' +
        '<aside class="admin-sidebar" id="admin-sidebar" aria-label="Rubros de medios"></aside>' +
        '<main class="admin-main" id="admin-main"></main>' +
      '</div>' +
      '<div class="admin-actionbar">' +
        '<div class="admin-actionbar-inner">' +
          '<p class="action-status" id="action-status" role="status" aria-live="polite"></p>' +
          '<div class="action-buttons">' +
            '<button type="button" class="btn-admin btn-admin--ghost" data-action="discard" id="btn-discard">Descartar cambios</button>' +
            '<button type="button" class="btn-admin btn-admin--publish" data-action="publish" id="btn-publish">Publicar cambios</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    pintarSidebar();
    pintarEditor();
    pintarAcciones();
  }

  function pintarSidebar() {
    var aside = document.getElementById('admin-sidebar');
    if (!aside || !state.data) return;
    var rubros = state.data.rubros;
    var items = rubros.map(function (r, i) {
      var activo = r === state.selectedRubro;
      var cantidadImagenes = contarImagenesRubro(r);
      var detalle = r.tipo === 'ciudades'
        ? (r.ciudades.length + (r.ciudades.length === 1 ? ' ciudad' : ' ciudades'))
        : (cantidadImagenes + (cantidadImagenes === 1 ? ' imagen' : ' imágenes'));
      return '<li><button type="button" class="rubro-item' + (activo ? ' is-active' : '') + '" data-action="rubro-select" data-index="' + i + '"' +
        (activo ? ' aria-current="true"' : '') + '>' +
        '<span class="rubro-item-icon">' + iconoRubro(r) + '</span>' +
        '<span class="rubro-item-text"><strong>' + esc(r.titulo || 'Sin título') + '</strong><small>' + esc(detalle) + '</small></span>' +
        '</button></li>';
    }).join('');
    aside.innerHTML =
      '<div class="sidebar-head"><h2>Rubros</h2><span class="sidebar-count" title="' + rubros.length + ' rubros">' + rubros.length + '</span></div>' +
      '<ul class="rubro-list">' + items + '</ul>' +
      '<button type="button" class="btn-admin btn-admin--add" data-action="rubro-add">' + iconoTexto('mas') + ' Agregar medio</button>' +
      '<p class="sidebar-help">Los cambios se publican en el sitio al confirmar. Las fotos se convierten a WebP automáticamente (máx. 1600 px).</p>';
  }

  function renderGaleriaHtml(imagenes, contexto) {
    return imagenes.map(function (img, i) {
      var esNueva = Boolean(img._preview || img._blob);
      var vista = img._preview || img.src;
      var info = '';
      if (esNueva) {
        var partes = [];
        if (img._blob) partes.push('WebP pendiente de publicar');
        else partes.push('WebP subida');
        if (img._w && img._h) partes.push(img._w + '×' + img._h + ' px');
        if (img._blob) partes.push(formatoPeso(img._blob.size));
        else if (img._convertedSize) partes.push(formatoPeso(img._convertedSize));
        if (img._origSize) partes.push('original ' + formatoPeso(img._origSize));
        info = '<p class="img-conversion"><strong>' + esc(partes[0]) + '</strong>' + (partes.length > 1 ? ' · ' + esc(partes.slice(1).join(' · ')) : '') + '</p>';
      }
      return '<li class="img-card' + (esNueva ? ' img-card--nueva' : '') + '" data-img-index="' + i + '">' +
        '<div class="img-thumb">' +
          (vista
            ? '<img src="' + esc(vista) + '" alt="Vista previa de ' + esc(img.epigrafe || contexto.fallbackAlt) + '" loading="lazy" />'
            : '<p class="vacio">Sin vista previa</p>') +
          (esNueva ? '<span class="img-badge img-badge--nueva">WebP nueva</span>' : '') +
        '</div>' +
        '<div class="img-fields">' +
          '<label class="campo"><span>Epígrafe</span>' +
            '<input type="text" data-img-field="epigrafe" value="' + esc(img.epigrafe || '') + '" maxlength="160" autocomplete="off" placeholder="Texto que se ve al ampliar la foto" />' +
          '</label>' +
          '<label class="campo"><span>Texto alternativo <em>(accesibilidad)</em></span>' +
            '<input type="text" data-img-field="alt" value="' + esc(img.alt || '') + '" maxlength="160" autocomplete="off" placeholder="Si lo dejás vacío se usa el epígrafe" />' +
          '</label>' +
          info +
          '<div class="img-actions">' +
            '<button type="button" class="btn-mini" data-action="img-replace">Reemplazar imagen</button>' +
            '<button type="button" class="btn-mini btn-mini--icono" data-action="img-up" aria-label="Mover imagen ' + (i + 1) + ' hacia atrás"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" class="btn-mini btn-mini--icono" data-action="img-down" aria-label="Mover imagen ' + (i + 1) + ' hacia adelante"' + (i === imagenes.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="btn-mini btn-mini--peligro" data-action="img-delete">Eliminar</button>' +
          '</div>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  function renderImagenesBloque(imagenes, contexto) {
    var titulo = contexto.tipo === 'logos' ? 'Logos e imágenes' : 'Fotos';
    var etiquetaBoton = contexto.tipo === 'logos' ? 'Agregar logo' : 'Agregar fotos';
    var ayuda = contexto.tipo === 'logos'
      ? 'Se convierten automáticamente a <strong>WebP</strong> (máx. 1600 px, calidad 82 %). Si el logo tiene fondo transparente, se conserva.'
      : 'Se convierten automáticamente a <strong>WebP</strong> (máx. 1600 px, calidad 82 %), conservando la proporción original.';
    var infoConv = state.converting > 0
      ? '<p class="admin-info" role="status" id="conv-info">Convirtiendo imágenes a WebP… (' + state.converting + ' restante' + (state.converting === 1 ? '' : 's') + ')</p>'
      : '';
    return '<div class="imagenes-bloque">' +
      '<div class="imagenes-head">' +
        '<div><h3>' + titulo + '</h3><p>' + ayuda + '</p></div>' +
        '<button type="button" class="btn-admin btn-admin--primary" data-action="img-add">' + iconoTexto('mas') + ' ' + etiquetaBoton + '</button>' +
      '</div>' +
      infoConv +
      (imagenes.length
        ? '<ol class="img-grid">' + renderGaleriaHtml(imagenes, contexto) + '</ol>'
        : '<p class="vacio">Todavía no hay imágenes en ' + esc(contexto.fallbackAlt) + '. Usá «' + etiquetaBoton + '» para sumar la primera.</p>') +
    '</div>';
  }

  function renderEditorSeccion(r, s, indiceSeccion) {
    var ctx = {
      tipo: 'galeria', rubro: r, seccion: s, imagenes: s.imagenes,
      slugBase: r.slug + '-' + s.slug, fallbackAlt: r.titulo + ' - ' + s.nombre,
    };
    return '<div class="city-editor" data-seccion-editor>' +
      '<div class="editor-head editor-head--sub">' +
        '<div>' +
          '<p class="admin-eyebrow">Título interno</p>' +
          '<h3 id="seccion-titulo-vivo">' + esc(s.nombre || 'Sin nombre') + '</h3>' +
          '<p class="editor-meta">Enlace público: <code data-slug-seccion>medios.html#' + esc(r.slug + '-' + s.slug) + '</code></p>' +
        '</div>' +
        '<div class="editor-head-actions">' +
          '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="seccion-up"' + (indiceSeccion === 0 ? ' disabled' : '') + '>↑ Subir</button>' +
          '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="seccion-down"' + (indiceSeccion === r.secciones.length - 1 ? ' disabled' : '') + '>↓ Bajar</button>' +
          '<button type="button" class="btn-admin btn-admin--danger btn-admin--sm" data-action="seccion-delete">Quitar título</button>' +
        '</div>' +
      '</div>' +
      '<div class="campo-grid">' +
        '<label class="campo"><span>Título interno</span>' +
          '<input type="text" id="seccion-nombre" value="' + esc(s.nombre || '') + '" maxlength="60" autocomplete="off" placeholder="Ej.: Canal 13, TN, FM Principal..." />' +
        '</label>' +
        '<label class="campo"><span>Descripción</span>' +
          '<input type="text" id="seccion-descripcion" value="' + esc(s.descripcion || '') + '" maxlength="180" autocomplete="off" placeholder="Texto breve de esta sección." />' +
        '</label>' +
      '</div>' +
      renderImagenesBloque(s.imagenes, ctx) +
    '</div>';
  }

  function renderEditorCiudad(r, c, indiceCiudad) {
    var ctx = {
      tipo: 'galeria', rubro: r, ciudad: c, imagenes: c.imagenes,
      slugBase: r.slug + '-' + c.slug, fallbackAlt: r.titulo + ' - ' + c.nombre,
      tipoContenedor: c.imagenes.length && r.tipo === 'logos' ? 'logos' : 'galeria',
    };
    return '<div class="city-editor" data-ciudad-editor>' +
      '<div class="editor-head editor-head--sub">' +
        '<div>' +
          '<p class="admin-eyebrow">Ciudad / provincia</p>' +
          '<h3 id="ciudad-titulo-vivo">' + esc(c.nombre || 'Sin nombre') + '</h3>' +
          '<p class="editor-meta">Enlace público: <code data-slug-ciudad>medios.html#' + esc(r.slug + '-' + c.slug) + '</code></p>' +
        '</div>' +
        '<div class="editor-head-actions">' +
          '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="ciudad-up"' + (indiceCiudad === 0 ? ' disabled' : '') + '>↑ Subir</button>' +
          '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="ciudad-down"' + (indiceCiudad === r.ciudades.length - 1 ? ' disabled' : '') + '>↓ Bajar</button>' +
          '<button type="button" class="btn-admin btn-admin--danger btn-admin--sm" data-action="ciudad-delete">Quitar ciudad</button>' +
        '</div>' +
      '</div>' +
      '<div class="campo-grid">' +
        '<label class="campo"><span>Nombre de la ciudad o provincia</span>' +
          '<input type="text" id="ciudad-nombre" value="' + esc(c.nombre || '') + '" maxlength="60" autocomplete="off" />' +
        '</label>' +
        '<label class="campo"><span>Descripción</span>' +
          '<input type="text" id="ciudad-descripcion" value="' + esc(c.descripcion || '') + '" maxlength="180" autocomplete="off" placeholder="Ej.: Ubicaciones y soportes de vía pública en Pilar." />' +
        '</label>' +
      '</div>' +
      renderImagenesBloque(c.imagenes, ctx) +
    '</div>';
  }

  function pintarEditor() {
    var main = document.getElementById('admin-main');
    if (!main || !state.data) return;
    var r = state.selectedRubro;
    if (!r) {
      main.innerHTML = '<div class="panel-card"><p class="vacio">No hay medios cargados. Agregá el primero desde la barra lateral.</p></div>';
      return;
    }
    if (r.tipo === 'ciudades' && r.ciudades.indexOf(state.selectedCity) === -1) {
      state.selectedCity = r.ciudades[0] || null;
    }
    if (r.tipo === 'secciones' && r.secciones.indexOf(state.selectedSection) === -1) {
      state.selectedSection = r.secciones[0] || null;
    }
    var i = indiceDeRubro(r);
    var esCiudades = r.tipo === 'ciudades';
    var esSecciones = r.tipo === 'secciones';
    var html = '';

    html += '<div class="editor-head">' +
      '<div>' +
        '<p class="admin-eyebrow">' + (esCiudades ? 'Rubro con ciudades' : esSecciones ? 'Rubro · títulos internos' : r.tipo === 'logos' ? 'Rubro · logos' : 'Rubro · galería') + '</p>' +
        '<h2 id="editor-titulo">' + esc(r.titulo || 'Sin título') + '</h2>' +
        '<p class="editor-meta">Enlace público: <code data-slug-rubro>medios.html#' + esc(r.slug) + '</code></p>' +
      '</div>' +
      '<div class="editor-head-actions">' +
        '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="rubro-up"' + (i === 0 ? ' disabled' : '') + '>↑ Subir</button>' +
        '<button type="button" class="btn-admin btn-admin--ghost btn-admin--sm" data-action="rubro-down"' + (i === state.data.rubros.length - 1 ? ' disabled' : '') + '>↓ Bajar</button>' +
        '<button type="button" class="btn-admin btn-admin--danger btn-admin--sm" data-action="rubro-delete">Eliminar medio</button>' +
      '</div>' +
    '</div>';

    html += '<section class="panel-card" aria-label="Datos del medio">' +
      '<h3>Datos del medio</h3>' +
      '<div class="campo-grid">' +
        '<label class="campo"><span>Título del medio</span>' +
          '<input type="text" id="rubro-titulo" value="' + esc(r.titulo || '') + '" maxlength="60" autocomplete="off" placeholder="Ej.: TV, Colectivos, Radio..." />' +
        '</label>' +
        '<label class="campo"><span>Tipo de contenido</span>' +
          '<select id="rubro-tipo"' + (esCiudades ? ' disabled' : '') + '>' +
            '<option value="galeria"' + (r.tipo === 'galeria' ? ' selected' : '') + '>Galería de fotos</option>' +
            '<option value="logos"' + (r.tipo === 'logos' ? ' selected' : '') + '>Logos de canales / marcas</option>' +
            '<option value="secciones"' + (r.tipo === 'secciones' ? ' selected' : '') + '>Títulos internos con fotos</option>' +
            (esCiudades ? '<option value="ciudades" selected>Ciudades y provincias (Vía Pública)</option>' : '') +
          '</select>' +
          '<small>' + (esCiudades ? 'Vía Pública se organiza en ciudades o provincias.' : 'Galería: fotos ampliables. Logos: tarjetas con logo y nombre.') + '</small>' +
        '</label>' +
        '<label class="campo campo--full"><span>Descripción</span>' +
          '<textarea id="rubro-descripcion" rows="2" maxlength="240" placeholder="Texto breve que explica qué ofrece este medio.">' + esc(r.descripcion || '') + '</textarea>' +
        '</label>' +
      '</div>' +
    '</section>';

    if (esCiudades) {
      var chips = r.ciudades.map(function (c, idx) {
        var activa = c === state.selectedCity;
        return '<button type="button" class="city-chip' + (activa ? ' is-active' : '') + '" data-action="ciudad-select" data-index="' + idx + '" aria-pressed="' + (activa ? 'true' : 'false') + '">' +
          '<span class="city-chip-nombre">' + esc(c.nombre || 'Sin nombre') + '</span>' +
          '<span class="city-chip-count" aria-hidden="true">' + c.imagenes.length + '</span>' +
        '</button>';
      }).join('');
      html += '<section class="panel-card" aria-label="Ciudades y provincias">' +
        '<div class="panel-card-head">' +
          '<div><h3>Ciudades y provincias</h3><p>Elegí una ciudad para editar sus fotos y textos, o agregá una nueva. El formulario de contacto se actualiza automáticamente al publicar.</p></div>' +
          '<button type="button" class="btn-admin btn-admin--add" data-action="ciudad-add">' + iconoTexto('mas') + ' Agregar ciudad / provincia</button>' +
        '</div>' +
        (r.ciudades.length
          ? '<div class="city-chips" role="group" aria-label="Ciudades de ' + esc(r.titulo) + '">' + chips + '</div>' +
            (state.selectedCity ? renderEditorCiudad(r, state.selectedCity, r.ciudades.indexOf(state.selectedCity)) : '')
          : '<p class="vacio">Todavía no hay ciudades o provincias. Agregá la primera para empezar.</p>') +
      '</section>';
    } else if (esSecciones) {
      var sectionChips = r.secciones.map(function (s, idx) {
        var activa = s === state.selectedSection;
        return '<button type="button" class="city-chip' + (activa ? ' is-active' : '') + '" data-action="seccion-select" data-index="' + idx + '" aria-pressed="' + (activa ? 'true' : 'false') + '">' +
          '<span class="city-chip-nombre">' + esc(s.nombre || 'Sin nombre') + '</span>' +
          '<span class="city-chip-count" aria-hidden="true">' + s.imagenes.length + '</span>' +
        '</button>';
      }).join('');
      html += '<section class="panel-card" aria-label="Títulos internos">' +
        '<div class="panel-card-head">' +
          '<div><h3>Títulos internos</h3><p>Agregá subtítulos como Canal 13, TN o cualquier canal; cada uno tendrá su propia galería de fotos.</p></div>' +
          '<button type="button" class="btn-admin btn-admin--add" data-action="seccion-add">' + iconoTexto('mas') + ' Agregar título interno</button>' +
        '</div>' +
        (r.secciones.length
          ? '<div class="city-chips" role="group" aria-label="Títulos internos de ' + esc(r.titulo) + '">' + sectionChips + '</div>' +
            (state.selectedSection ? renderEditorSeccion(r, state.selectedSection, r.secciones.indexOf(state.selectedSection)) : '')
          : '<p class="vacio">Todavía no hay títulos internos. Agregá el primero para empezar.</p>') +
      '</section>';
    } else {
      var seccionesExistentes = Array.isArray(r.secciones) ? r.secciones : [];
      html += '<section class="panel-card" aria-label="Cabeceras internas">' +
        '<div class="panel-card-head">' +
          '<div><h3>Cabeceras internas</h3><p>Agregá subtítulos como canales, emisoras, marcas o estaciones. Cada cabecera tendrá su propia galería.</p></div>' +
          '<button type="button" class="btn-admin btn-admin--add" data-action="seccion-add">' + iconoTexto('mas') + ' Agregar cabecera</button>' +
        '</div>' +
        (seccionesExistentes.length
          ? '<p>Cabeceras cargadas: ' + seccionesExistentes.map(function (s) { return esc(s.nombre || 'Sin nombre'); }).join(', ') + '</p>'
          : '<p class="vacio">Este medio todavía no tiene cabeceras internas.</p>') +
      '</section>';
      var ctx = {
        tipo: r.tipo === 'logos' ? 'logos' : 'galeria', rubro: r, ciudad: null, imagenes: r.imagenes,
        slugBase: r.slug, fallbackAlt: r.titulo || 'este medio',
      };
      html += '<section class="panel-card" aria-label="Imágenes del medio">' + renderImagenesBloque(r.imagenes, ctx) + '</section>';
    }

    main.innerHTML = html;

    // Si veníamos de un error de validación, marcar el primer campo con problema.
    // (La marca se aplica en validar()/enfocarError() después de repintar).
  }

  function pintarAcciones() {
    var status = document.getElementById('action-status');
    var discard = document.getElementById('btn-discard');
    var publish = document.getElementById('btn-publish');
    if (!status || !discard || !publish) return;
    status.classList.remove('is-dirty', 'is-saving');
    if (state.saving) {
      status.classList.add('is-saving');
      status.innerHTML = '<span class="admin-spinner" aria-hidden="true"></span> <strong>' + esc(state.savingStatus || 'Publicando…') + '</strong>';
    } else if (state.dirty) {
      status.classList.add('is-dirty');
      status.innerHTML = 'Tenés <strong>cambios sin publicar</strong>.';
    } else if (state.deployWarning) {
      status.classList.add('is-dirty');
      status.textContent = 'Cambios guardados en GitHub; falta ejecutar la publicación.';
    } else {
      status.textContent = state.modo === 'demo'
        ? 'Modo demo: los cambios no se publican en el sitio.'
        : 'Todo publicado y al día.';
    }
    discard.disabled = !state.dirty || state.saving;
    publish.disabled = !state.dirty || state.saving || state.converting > 0;
    publish.textContent = state.saving ? 'Publicando…' : (state.modo === 'demo' ? 'Simular publicación' : 'Publicar cambios');
  }

  function marcarSucio() {
    if (!state.dirty) {
      state.dirty = true;
    }
    pintarAcciones();
  }

  // ---------- Conversión a WebP ----------

  function crearBitmap(file) {
    if (typeof createImageBitmap !== 'function') {
      return Promise.reject(new Error('Tu navegador no permite procesar imágenes.'));
    }
    return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
      return createImageBitmap(file);
    });
  }

  function convertirAWebp(file) {
    return Promise.resolve().then(function () {
      var tipo = String(file.type || '').toLowerCase();
      if (!/^image\/(png|jpeg|webp|avif|gif)$/.test(tipo)) {
        if (tipo.indexOf('svg') !== -1) throw new Error('Los SVG no se convierten a WebP. Subí un PNG o JPG.');
        throw new Error('Formato no admitido. Usá PNG, JPG, WebP, AVIF o GIF.');
      }
      if (file.size > MAX_ORIGINAL) {
        throw new Error('La imagen supera los 25 MB (' + formatoPeso(file.size) + ').');
      }
      return crearBitmap(file).catch(function () {
        throw new Error('No se pudo leer la imagen. Probá con un JPG, PNG o WebP.');
      });
    }).then(function (bitmap) {
      var intentos = [
        { max: MAX_LADO, calidad: CALIDAD },
        { max: MAX_LADO, calidad: 0.70 },
        { max: 1280, calidad: 0.72 },
      ];
      var ultimo = null;
      function intento(idx) {
        if (idx >= intentos.length) return Promise.resolve(ultimo);
        var cfg = intentos[idx];
        var escala = Math.min(1, cfg.max / Math.max(bitmap.width, bitmap.height));
        var w = Math.max(1, Math.round(bitmap.width * escala));
        var h = Math.max(1, Math.round(bitmap.height * escala));
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No se pudo preparar la imagen para convertirla.');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, w, h);
        return new Promise(function (resolve, reject) {
          canvas.toBlob(function (blob) {
            if (!blob) { reject(new Error('No se pudo convertir la imagen a WebP.')); return; }
            if (blob.type && blob.type !== 'image/webp') {
              reject(new Error('Este navegador no permite convertir a WebP. Probá desde Chrome, Edge o Firefox actualizado.'));
              return;
            }
            ultimo = { blob: blob, width: w, height: h };
            resolve(blob.size <= MAX_WEBP ? ultimo : intento(idx + 1));
          }, 'image/webp', cfg.calidad);
        });
      }
      return intento(0);
    }).then(function (resultado) {
      return resultado;
    });
  }

  function actualizarInfoConvirtiendo() {
    var el = document.getElementById('conv-info');
    if (!el) return;
    if (state.converting > 0) {
      el.textContent = 'Convirtiendo imágenes a WebP… (' + state.converting + ' restante' + (state.converting === 1 ? '' : 's') + ')';
    } else {
      el.remove();
    }
  }

  fileInput.addEventListener('change', function () {
    var files = Array.prototype.slice.call(fileInput.files || []);
    fileInput.value = '';
    if (!files.length) return;
    var ctx = contenedorActivo();
    if (!ctx) return;
    var modoArchivo = state.fileMode;
    var replaceIndex = state.replaceIndex;
    state.fileMode = null;
    state.replaceIndex = -1;

    state.converting = files.length;
    pintarEditor();
    var errores = [];
    var cadena = Promise.resolve();

    files.forEach(function (file, indice) {
      cadena = cadena.then(function () {
        return convertirAWebp(file).then(function (conv) {
          var nombre = nombreWebp(ctx.slugBase, file.name);
          var preview = URL.createObjectURL(conv.blob);
          if (modoArchivo === 'replace' && replaceIndex >= 0 && ctx.imagenes[replaceIndex]) {
            var vieja = ctx.imagenes[replaceIndex];
            if (vieja._preview) {
              try { URL.revokeObjectURL(vieja._preview); } catch (e) { /* ignorar */ }
            }
            vieja._blob = conv.blob;
            vieja._preview = preview;
            vieja._name = nombre;
            vieja._origSize = file.size;
            vieja._origName = file.name;
            vieja._w = conv.width;
            vieja._h = conv.height;
            vieja.ancho = conv.width;
            vieja.alto = conv.height;
            delete vieja._convertedSize;
          } else {
            ctx.imagenes.push({
              src: '',
              alt: '',
              epigrafe: nombreEpigrafe(file.name),
              _blob: conv.blob,
              _preview: preview,
              _name: nombre,
              _origSize: file.size,
              _origName: file.name,
              _w: conv.width,
              _h: conv.height,
              ancho: conv.width,
              alto: conv.height,
            });
          }
          marcarSucio();
        }).catch(function (err) {
          errores.push((file.name || 'Imagen ' + (indice + 1)) + ': ' + ((err && err.message) || 'no se pudo convertir.'));
        }).then(function () {
          state.converting = Math.max(0, state.converting - 1);
          actualizarInfoConvirtiendo();
        });
      });
    });

    cadena.then(function () {
      state.converting = 0;
      pintarSidebar();
      pintarEditor();
      pintarAcciones();
      if (errores.length) {
        toast(errores[0] + (errores.length > 1 ? ' (y ' + (errores.length - 1) + ' más)' : ''), 'error', 7000);
      } else if (files.length === 1) {
        toast(modoArchivo === 'replace' ? 'Imagen reemplazada y convertida a WebP.' : 'Imagen agregada y convertida a WebP.', 'success', 3500);
      } else {
        toast(files.length + ' imágenes agregadas y convertidas a WebP.', 'success', 3500);
      }
    });
  });

  // ---------- Validación y publicación ----------

  function limpiarMarcasError() {
    Array.prototype.forEach.call(document.querySelectorAll('.img-card.is-invalid'), function (el) { el.classList.remove('is-invalid'); });
    Array.prototype.forEach.call(document.querySelectorAll('[aria-invalid="true"]'), function (el) { el.removeAttribute('aria-invalid'); });
  }

  function validar() {
    limpiarMarcasError();
    if (state.converting > 0) return { ok: false, mensaje: 'Esperá a que terminen de convertirse las imágenes a WebP.' };
    var rubros = state.data.rubros;
    if (!rubros.length) return { ok: false, mensaje: 'Tiene que haber al menos un medio.' };

    var error = null;
    var slugsRubros = new Set();

    function registrar(err) {
      if (!error) error = err;
    }

    rubros.forEach(function (r, ri) {
      r.titulo = String(r.titulo || '').trim();
      r.descripcion = String(r.descripcion || '').trim();
      if (!r.titulo) registrar({ mensaje: 'El medio #' + (ri + 1) + ' necesita un título.', rubro: r, campo: 'rubro-titulo' });
      if (!SLUG_RE.test(r.slug || '')) registrar({ mensaje: 'El enlace público de «' + (r.titulo || 'medio #' + (ri + 1)) + '» no es válido.', rubro: r, campo: 'rubro-titulo' });
      if (slugsRubros.has(r.slug)) registrar({ mensaje: 'El enlace público «' + r.slug + '» está repetido. Cambiá el título.', rubro: r, campo: 'rubro-titulo' });
      slugsRubros.add(r.slug);

      if (r.tipo === 'ciudades') {
        var slugsCiudades = new Set();
        r.ciudades.forEach(function (c, ci) {
          c.nombre = String(c.nombre || '').trim();
          c.descripcion = String(c.descripcion || '').trim();
          var etiquetaCiudad = c.nombre || ('ciudad #' + (ci + 1));
          if (!c.nombre) registrar({ mensaje: 'Una ciudad de «' + r.titulo + '» necesita un nombre.', rubro: r, ciudad: c, campo: 'ciudad-nombre' });
          if (!SLUG_RE.test(c.slug || '')) registrar({ mensaje: 'El enlace público de «' + etiquetaCiudad + '» no es válido.', rubro: r, ciudad: c, campo: 'ciudad-nombre' });
          if (slugsCiudades.has(c.slug)) registrar({ mensaje: 'La ciudad «' + etiquetaCiudad + '» tiene un enlace repetido dentro de ' + r.titulo + '.', rubro: r, ciudad: c, campo: 'ciudad-nombre' });
          slugsCiudades.add(c.slug);
          c.imagenes.forEach(function (img, ii) {
            if (!img._blob && !IMG_RE.test(img.src || '')) {
              registrar({ mensaje: 'Falta la imagen #' + (ii + 1) + ' de «' + etiquetaCiudad + '». Reemplazala o eliminala.', rubro: r, ciudad: c, imgIndex: ii });
            }
          });
        });
      } else {
        r.imagenes.forEach(function (img, ii) {
          if (!img._blob && !IMG_RE.test(img.src || '')) {
            registrar({ mensaje: 'Falta la imagen #' + (ii + 1) + ' de «' + (r.titulo || 'medio #' + (ri + 1)) + '». Reemplazala o eliminala.', rubro: r, imgIndex: ii });
          }
        });
      }
    });

    if (error) {
      // Llevar al usuario al rubro/ciudad donde está el primer problema.
      state.selectedRubro = error.rubro;
      if (error.rubro.tipo === 'ciudades') {
        state.selectedCity = error.ciudad || state.selectedCity;
      }
      if (error.rubro.tipo === 'secciones') {
        state.selectedSection = error.seccion || state.selectedSection;
      }
      pintarSidebar();
      pintarEditor();
      if (error.rubro.tipo === 'ciudades' && error.ciudad && error.rubro.ciudades.length > 0) {
        // Asegurar que la ciudad con error sea la visible.
        state.selectedCity = error.ciudad;
        pintarEditor();
      }
      var marca;
      var card;
      if (error.imgIndex !== undefined && error.imgIndex !== null) {
        card = document.querySelector('.img-card[data-img-index="' + error.imgIndex + '"]');
        if (card) {
          card.classList.add('is-invalid');
          card.scrollIntoView({ block: 'center' });
          var boton = card.querySelector('[data-action="img-replace"]');
          if (boton) boton.focus();
        }
      } else if (error.campo) {
        marca = document.getElementById(error.campo);
        if (marca) {
          marca.setAttribute('aria-invalid', 'true');
          marca.focus();
          marca.scrollIntoView({ block: 'center' });
          if (typeof marca.select === 'function' && marca.tagName === 'INPUT') marca.select();
        }
      }
      return { ok: false, mensaje: error.mensaje };
    }
    return { ok: true };
  }

  function actualizarEstadoGuardado(texto) {
    state.savingStatus = texto;
    var status = document.getElementById('action-status');
    if (status) {
      status.classList.add('is-saving');
      status.innerHTML = '<span class="admin-spinner" aria-hidden="true"></span> <strong>' + esc(texto) + '</strong>';
    }
  }

  function publicar() {
    if (state.saving || state.converting > 0) return;
    var val = validar();
    if (!val.ok) {
      toast(val.mensaje, 'error', 6000);
      return;
    }
    state.saving = true;
    state.savingStatus = 'Preparando publicación…';
    state.deployWarning = '';
    pintarAcciones();

    var api = backend();
    var pendientes = imagenesDe(state.data).filter(function (img) { return Boolean(img._blob); });
    var indice = 0;

    function subirSiguiente() {
      if (indice >= pendientes.length) return Promise.resolve();
      var img = pendientes[indice];
      indice += 1;
      actualizarEstadoGuardado('Subiendo imagen ' + indice + ' de ' + pendientes.length + '…');
      return api.upload(img._blob, img._name || nombreWebp('medios', img._origName || 'imagen')).then(function (res) {
        if (!res || typeof res.path !== 'string' || !IMG_RE.test(res.path)) {
          throw new Error('El servidor devolvió una ruta de imagen inválida.');
        }
        img.src = res.path;
        img._convertedSize = img._blob.size;
        delete img._blob;
        return subirSiguiente();
      });
    }

    subirSiguiente().then(function () {
      actualizarEstadoGuardado('Guardando cambios…');
      var datos = serializar(state.data);
      return api.save(datos, state.sha).then(function (res) {
        state.sha = (res && res.sha) || state.sha;
        state.saving = false;
        state.dirty = false;
        if (state.modo !== 'demo' && res && res.deployTriggered === false) {
          state.deployWarning = res.warning || 'Los cambios se guardaron, pero no se pudo iniciar la publicación automática.';
          toast(state.deployWarning, 'error', 10000);
        } else {
          toast(state.modo === 'demo'
            ? 'Publicación simulada: en el modo demo no se modifica el sitio.'
            : 'Cambios publicados en vivo. El sitio puede tardar unos segundos en actualizarlos.', 'success', 6000);
        }
        pintarSidebar();
        pintarEditor();
        pintarAcciones();
      });
    }).catch(function (err) {
      state.saving = false;
      pintarAcciones();
      toast('No se pudo publicar: ' + ((err && err.message) || 'error inesperado.'), 'error', 7500);
      if (err && err.status === 401) {
        cerrarSesion('Tu sesión venció. Volvé a ingresar con Google.');
      }
    });
  }

  function descartar() {
    if (!state.dirty || state.saving) return;
    if (!window.confirm('¿Descartar los cambios sin publicar?')) return;
    cargarDatos().then(function () {
      if (state.data) toast('Cambios descartados.', 'info', 2500);
    });
  }

  function cerrarSesion(mensaje) {
    if (state.dirty && !state.saving) {
      if (!window.confirm('Tenés cambios sin publicar. ¿Salir igual y descartarlos?')) return;
    }
    liberarPreviews();
    state.session = null;
    state.data = null;
    state.original = null;
    state.sha = null;
    state.dirty = false;
    state.saving = false;
    state.selectedRubro = null;
    state.selectedCity = null;
    borrarSesion();
    state.loginError = mensaje || '';
    renderLogin();
  }

  // ---------- Selección / acciones ----------

  function seleccionarRubro(r, enfocar) {
    if (!r) return;
    state.selectedRubro = r;
    state.selectedCity = r.tipo === 'ciudades' ? (r.ciudades[0] || null) : null;
    state.selectedSection = r.tipo === 'secciones' ? (r.secciones[0] || null) : null;
    pintarSidebar();
    pintarEditor();
    if (enfocar) {
      var main = document.getElementById('admin-main');
      if (main && window.matchMedia('(max-width: 960px)').matches) {
        main.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    }
  }

  function enfocar(id) {
    var el = document.getElementById(id);
    if (el) {
      el.focus();
      if (el.tagName === 'INPUT' && typeof el.select === 'function') el.select();
    }
  }

  function moverEnLista(lista, indice, delta) {
    var destino = indice + delta;
    if (destino < 0 || destino >= lista.length) return false;
    var tmp = lista[indice];
    lista[indice] = lista[destino];
    lista[destino] = tmp;
    return true;
  }

  function manejarAccion(accion, btn) {
    var ctx = contenedorActivo();
    var r = state.selectedRubro;

    if (accion === 'demo-login') {
      backendDemo().login().then(function (sesion) {
        state.session = sesion;
        return cargarDatos();
      });
      return;
    }
    if (accion === 'reload') { cargarDatos(); return; }
    if (accion === 'logout') { cerrarSesion(''); return; }

    if (accion === 'rubro-select') {
      seleccionarRubro(state.data.rubros[Number(btn.dataset.index)], true);
      return;
    }
    if (accion === 'rubro-add') {
      var usados = new Set(state.data.rubros.map(function (x) { return x.slug; }));
      var nuevo = {
        slug: slugUnico('nuevo-medio', usados),
        titulo: 'Nuevo medio',
        descripcion: '',
        tipo: 'galeria',
        imagenes: [],
        ciudades: [],
        secciones: [],
        _nuevo: true,
      };
      state.data.rubros.push(nuevo);
      state.selectedRubro = nuevo;
      state.selectedCity = null;
      marcarSucio();
      pintarSidebar();
      pintarEditor();
      enfocar('rubro-titulo');
      return;
    }
    if (accion === 'rubro-up' || accion === 'rubro-down') {
      if (!r) return;
      var idx = indiceDeRubro(r);
      if (moverEnLista(state.data.rubros, idx, accion === 'rubro-up' ? -1 : 1)) {
        marcarSucio();
        pintarSidebar();
        pintarEditor();
        var sel = document.querySelector('.rubro-item[aria-current="true"]');
        if (sel) sel.focus();
      }
      return;
    }
    if (accion === 'rubro-delete') {
      if (!r) return;
      if (state.data.rubros.length <= 1) {
        toast('Tiene que quedar al menos un medio.', 'error', 3500);
        return;
      }
      var nombreR = r.titulo || 'este medio';
      if (!window.confirm('¿Eliminar el medio «' + nombreR + '»? Las fotos no se borran del repositorio; solo dejan de mostrarse.')) return;
      (r.imagenes || []).forEach(function (img) { if (img._preview) { try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ } } });
      r.ciudades.forEach(function (c) { c.imagenes.forEach(function (img) { if (img._preview) { try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ } } }); });
      (r.secciones || []).forEach(function (s) { s.imagenes.forEach(function (img) { if (img._preview) { try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ } } }); });
      var pos = indiceDeRubro(r);
      state.data.rubros.splice(pos, 1);
      var siguiente = state.data.rubros[Math.min(pos, state.data.rubros.length - 1)];
      state.selectedRubro = siguiente;
      state.selectedCity = siguiente && siguiente.tipo === 'ciudades' ? (siguiente.ciudades[0] || null) : null;
      state.selectedSection = siguiente && siguiente.tipo === 'secciones' ? (siguiente.secciones[0] || null) : null;
      marcarSucio();
      pintarSidebar();
      pintarEditor();
      return;
    }

    if (accion === 'ciudad-add') {
      if (!r || r.tipo !== 'ciudades') return;
      var usadosC = new Set(r.ciudades.map(function (c) { return c.slug; }));
      var nueva = {
        slug: slugUnico('nueva-ciudad', usadosC),
        nombre: 'Nueva ciudad',
        descripcion: '',
        imagenes: [],
        _nuevo: true,
      };
      r.ciudades.push(nueva);
      state.selectedCity = nueva;
      marcarSucio();
      pintarEditor();
      enfocar('ciudad-nombre');
      return;
    }
    if (accion === 'ciudad-select') {
      if (!r || r.tipo !== 'ciudades') return;
      var csel = r.ciudades[Number(btn.dataset.index)];
      if (csel) {
        state.selectedCity = csel;
        pintarEditor();
      }
      return;
    }
    if (accion === 'ciudad-up' || accion === 'ciudad-down') {
      if (!r || r.tipo !== 'ciudades' || !state.selectedCity) return;
      var cix = r.ciudades.indexOf(state.selectedCity);
      if (moverEnLista(r.ciudades, cix, accion === 'ciudad-up' ? -1 : 1)) {
        marcarSucio();
        pintarEditor();
        var chip = document.querySelector('.city-chip.is-active');
        if (chip) chip.focus();
      }
      return;
    }
    if (accion === 'ciudad-delete') {
      if (!r || r.tipo !== 'ciudades' || !state.selectedCity) return;
      var ciudad = state.selectedCity;
      if (!window.confirm('¿Quitar la ciudad «' + (ciudad.nombre || 'sin nombre') + '» de ' + (r.titulo || 'este rubro') + '? Las fotos no se borran del repositorio.')) return;
      ciudad.imagenes.forEach(function (img) { if (img._preview) { try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ } } });
      var cpos = r.ciudades.indexOf(ciudad);
      r.ciudades.splice(cpos, 1);
      state.selectedCity = r.ciudades[Math.min(cpos, r.ciudades.length - 1)] || null;
      marcarSucio();
      pintarEditor();
      return;
    }

    if (accion === 'seccion-add') {
      if (!r) return;
      if (!Array.isArray(r.secciones)) r.secciones = [];
      if (r.tipo !== 'secciones') {
        if (r.imagenes && r.imagenes.length) {
          r.secciones.push({
            slug: 'general',
            nombre: 'General',
            descripcion: '',
            imagenes: r.imagenes.map(function (img) { return clonar(img); }),
          });
        }
        r.tipo = 'secciones';
        r.imagenes = [];
      }
      var usadosS = new Set(r.secciones.map(function (s) { return s.slug; }));
      var nuevaSeccion = {
        slug: slugUnico('nuevo-titulo', usadosS),
        nombre: 'Nuevo título',
        descripcion: '',
        imagenes: [],
        _nuevo: true,
      };
      r.secciones.push(nuevaSeccion);
      state.selectedSection = nuevaSeccion;
      marcarSucio();
      pintarEditor();
      enfocar('seccion-nombre');
      return;
    }
    if (accion === 'seccion-select') {
      if (!r || r.tipo !== 'secciones') return;
      var ssel = r.secciones[Number(btn.dataset.index)];
      if (ssel) {
        state.selectedSection = ssel;
        pintarEditor();
      }
      return;
    }
    if (accion === 'seccion-up' || accion === 'seccion-down') {
      if (!r || r.tipo !== 'secciones' || !state.selectedSection) return;
      var six = r.secciones.indexOf(state.selectedSection);
      if (moverEnLista(r.secciones, six, accion === 'seccion-up' ? -1 : 1)) {
        marcarSucio();
        pintarEditor();
        var sectionChip = document.querySelector('.city-chip.is-active');
        if (sectionChip) sectionChip.focus();
      }
      return;
    }
    if (accion === 'seccion-delete') {
      if (!r || r.tipo !== 'secciones' || !state.selectedSection) return;
      var seccion = state.selectedSection;
      if (!window.confirm('¿Quitar el título «' + (seccion.nombre || 'sin nombre') + '» de ' + (r.titulo || 'este rubro') + '? Las fotos no se borran del repositorio.')) return;
      seccion.imagenes.forEach(function (img) { if (img._preview) { try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ } } });
      var spos = r.secciones.indexOf(seccion);
      r.secciones.splice(spos, 1);
      state.selectedSection = r.secciones[Math.min(spos, r.secciones.length - 1)] || null;
      marcarSucio();
      pintarEditor();
      return;
    }

    // Acciones sobre imágenes del contenedor activo
    if (!ctx) return;
    var card = btn.closest('.img-card');
    var imgIndex = card ? Number(card.dataset.imgIndex) : -1;

    if (accion === 'img-add') {
      state.fileMode = 'add';
      state.replaceIndex = -1;
      fileInput.value = '';
      fileInput.click();
      return;
    }
    if (accion === 'img-replace') {
      if (imgIndex < 0 || !ctx.imagenes[imgIndex]) return;
      state.fileMode = 'replace';
      state.replaceIndex = imgIndex;
      fileInput.value = '';
      fileInput.click();
      return;
    }
    if (accion === 'img-up' || accion === 'img-down') {
      if (imgIndex < 0) return;
      if (moverEnLista(ctx.imagenes, imgIndex, accion === 'img-up' ? -1 : 1)) {
        marcarSucio();
        pintarEditor();
        var tarjetas = document.querySelectorAll('.img-card');
        var destino = tarjetas[imgIndex + (accion === 'img-up' ? -1 : 1)];
        var botonMover = destino && destino.querySelector('[data-action="' + accion + '"]');
        if (botonMover && !botonMover.disabled) botonMover.focus();
      }
      return;
    }
    if (accion === 'img-delete') {
      if (imgIndex < 0 || !ctx.imagenes[imgIndex]) return;
      var img = ctx.imagenes[imgIndex];
      if (img._preview) { try { URL.revokeObjectURL(img._preview); } catch (e) { /* ignorar */ } }
      ctx.imagenes.splice(imgIndex, 1);
      marcarSucio();
      pintarSidebar();
      pintarEditor();
      return;
    }
    if (accion === 'discard') { descartar(); return; }
    if (accion === 'publish') { publicar(); return; }
  }

  app.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn || !app.contains(btn) || btn.disabled) return;
    manejarAccion(btn.dataset.action, btn);
  });

  app.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.id && !t.dataset.imgField) return;
    var r = state.selectedRubro;
    if (!r) return;

    if (t.id === 'rubro-titulo') {
      r.titulo = t.value;
      marcarSucio();
      var itemActivo = document.querySelector('.rubro-item[aria-current="true"] strong');
      if (itemActivo) itemActivo.textContent = t.value.trim() || 'Sin título';
      var tituloVivo = document.getElementById('editor-titulo');
      if (tituloVivo) tituloVivo.textContent = t.value.trim() || 'Sin título';
      if (r._nuevo) {
        var usados = new Set(state.data.rubros.filter(function (x) { return x !== r; }).map(function (x) { return x.slug; }));
        r.slug = slugUnico(t.value, usados);
        var codeR = document.querySelector('[data-slug-rubro]');
        if (codeR) codeR.textContent = 'medios.html#' + r.slug;
      }
      return;
    }
    if (t.id === 'rubro-descripcion') {
      r.descripcion = t.value;
      marcarSucio();
      return;
    }
    if (t.id === 'ciudad-nombre') {
      var c = state.selectedCity;
      if (!c) return;
      c.nombre = t.value;
      marcarSucio();
      var h3 = document.getElementById('ciudad-titulo-vivo');
      if (h3) h3.textContent = t.value.trim() || 'Sin nombre';
      var chipIdx = r.ciudades.indexOf(c);
      var chipNombre = document.querySelector('.city-chip[data-index="' + chipIdx + '"] .city-chip-nombre');
      if (chipNombre) chipNombre.textContent = t.value.trim() || 'Sin nombre';
      if (c._nuevo) {
        var usadosC = new Set(r.ciudades.filter(function (x) { return x !== c; }).map(function (x) { return x.slug; }));
        c.slug = slugUnico(t.value || 'nueva-ciudad', usadosC);
        var codeC = document.querySelector('[data-slug-ciudad]');
        if (codeC) codeC.textContent = 'medios.html#' + r.slug + '-' + c.slug;
      }
      return;
    }
    if (t.id === 'ciudad-descripcion') {
      if (!state.selectedCity) return;
      state.selectedCity.descripcion = t.value;
      marcarSucio();
      return;
    }
    if (t.id === 'seccion-nombre') {
      var s = state.selectedSection;
      if (!s) return;
      s.nombre = t.value;
      marcarSucio();
      var sectionTitle = document.getElementById('seccion-titulo-vivo');
      if (sectionTitle) sectionTitle.textContent = t.value.trim() || 'Sin nombre';
      var sectionIdx = r.secciones.indexOf(s);
      var sectionName = document.querySelector('.city-chip[data-index="' + sectionIdx + '"] .city-chip-nombre');
      if (sectionName) sectionName.textContent = t.value.trim() || 'Sin nombre';
      if (s._nuevo) {
        var usadosS = new Set(r.secciones.filter(function (x) { return x !== s; }).map(function (x) { return x.slug; }));
        s.slug = slugUnico(t.value || 'nuevo-titulo', usadosS);
        var codeS = document.querySelector('[data-slug-seccion]');
        if (codeS) codeS.textContent = 'medios.html#' + r.slug + '-' + s.slug;
      }
      return;
    }
    if (t.id === 'seccion-descripcion') {
      if (!state.selectedSection) return;
      state.selectedSection.descripcion = t.value;
      marcarSucio();
      return;
    }
    if (t.dataset.imgField) {
      var ctx = contenedorActivo();
      if (!ctx) return;
      var card = t.closest('.img-card');
      if (!card) return;
      var indice = Number(card.dataset.imgIndex);
      var imagen = ctx.imagenes[indice];
      if (!imagen) return;
      imagen[t.dataset.imgField] = t.value;
      marcarSucio();
      return;
    }
  });

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.id === 'rubro-tipo') {
      var r = state.selectedRubro;
      if (!r || r.tipo === 'ciudades') return;
      if (TIPOS_GALERIA.indexOf(t.value) === -1) return;
      if (r.tipo !== t.value) {
        r.tipo = t.value;
        if (!Array.isArray(r.secciones)) r.secciones = [];
        if (r.tipo === 'secciones' && r.secciones.length === 0) r.secciones = [{ slug: 'nueva-seccion', nombre: 'Nueva sección', descripcion: '', imagenes: [] }];
        state.selectedSection = r.tipo === 'secciones' ? r.secciones[0] : null;
        marcarSucio();
        pintarEditor();
      }
    }
  });

  window.addEventListener('beforeunload', function (e) {
    if (state.dirty && !state.saving) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---------- Inicio ----------

  function iniciar() {
    if (state.modo === 'sin-config') {
      renderSinConfig();
      return;
    }
    if (state.modo === 'demo') {
      renderLogin();
      return;
    }
    state.session = leerSesion();
    if (state.session) {
      cargarDatos();
    } else {
      renderLogin();
    }
  }

  iniciar();
})();
