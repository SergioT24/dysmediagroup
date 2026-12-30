#!/usr/bin/env node
// Genera medios.html y la lista de medios del formulario de contacto a partir
// de data/medios.json. Sin dependencias: se ejecuta con `node scripts/build.mjs`.
// El panel /gestion/ escribe data/medios.json (vía Worker) y GitHub Actions
// vuelve a ejecutar este script antes de publicar en GitHub Pages.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = path.join(ROOT, 'data', 'medios.json');
const MEDIOS_FILE = path.join(ROOT, 'medios.html');
const CONTACTO_FILE = path.join(ROOT, 'contacto.html');
const START_MARK = '<!-- MEDIOS-OPTIONS:START -->';
const END_MARK = '<!-- MEDIOS-OPTIONS:END -->';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMG_RE = /^assets\/img\/medios\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:webp|png|jpe?g|svg)$/i;
const TIPOS = new Set(['galeria', 'logos', 'ciudades', 'secciones']);

function fallar(mensaje) {
  throw new Error(`[build] ${mensaje}`);
}

function esc(valor) {
  return String(valor ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function limpio(valor) {
  return String(valor ?? '').replace(/\s+/g, ' ').trim();
}

function slugify(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

function normalizarImagen(imagen, contexto) {
  if (!imagen || typeof imagen !== 'object') fallar(`${contexto}: imagen inválida`);
  const src = String(imagen.src ?? '').trim();
  if (!IMG_RE.test(src) || src.includes('..')) fallar(`${contexto}: ruta de imagen no permitida (${src})`);
  const epigrafe = limpio(imagen.epigrafe);
  const alt = limpio(imagen.alt) || epigrafe;
  const salida = { src, alt, epigrafe };
  const ancho = Number(imagen.ancho);
  const alto = Number(imagen.alto);
  if (Number.isInteger(ancho) && ancho > 0 && Number.isInteger(alto) && alto > 0) {
    salida.ancho = ancho;
    salida.alto = alto;
  }
  return salida;
}

function normalizarRubro(rubro, indice) {
  const contexto = `rubro #${indice + 1}`;
  if (!rubro || typeof rubro !== 'object') fallar(`${contexto}: inválido`);
  const slug = String(rubro.slug ?? '').trim();
  if (!SLUG_RE.test(slug)) fallar(`${contexto}: slug inválido (${slug || 'vacío'})`);
  const titulo = limpio(rubro.titulo);
  if (!titulo) fallar(`${contexto} (${slug}): falta el título`);
  const descripcion = limpio(rubro.descripcion);
  const tipo = String(rubro.tipo ?? 'galeria');
  if (!TIPOS.has(tipo)) fallar(`${contexto} (${slug}): tipo inválido (${tipo})`);
  const imagenes = (Array.isArray(rubro.imagenes) ? rubro.imagenes : []).map((img, i) =>
    normalizarImagen(img, `${titulo} / imagen ${i + 1}`)
  );
  if (tipo === 'ciudades') {
    const ciudades = (Array.isArray(rubro.ciudades) ? rubro.ciudades : []).map((ciudad, i) => {
      if (!ciudad || typeof ciudad !== 'object') fallar(`${titulo} / ciudad #${i + 1}: inválida`);
      const cslug = String(ciudad.slug ?? '').trim();
      if (!SLUG_RE.test(cslug)) fallar(`${titulo} / ciudad #${i + 1}: slug inválido (${cslug || 'vacío'})`);
      const nombre = limpio(ciudad.nombre);
      if (!nombre) fallar(`${titulo} / ${cslug}: falta el nombre`);
      return {
        slug: cslug,
        nombre,
        descripcion: limpio(ciudad.descripcion),
        imagenes: (Array.isArray(ciudad.imagenes) ? ciudad.imagenes : []).map((img, j) =>
          normalizarImagen(img, `${titulo} / ${nombre} / imagen ${j + 1}`)
        ),
      };
    });
    if (new Set(ciudades.map((c) => c.slug)).size !== ciudades.length) {
      fallar(`${titulo}: hay ciudades con slug repetido`);
    }
    return { slug, titulo, descripcion, tipo, imagenes: [], ciudades, secciones: [] };
  }
  if (tipo === 'secciones') {
    const secciones = (Array.isArray(rubro.secciones) ? rubro.secciones : []).map((seccion, i) => {
      if (!seccion || typeof seccion !== 'object') fallar(`${titulo} / título #${i + 1}: inválido`);
      const sslug = String(seccion.slug ?? '').trim();
      if (!SLUG_RE.test(sslug)) fallar(`${titulo} / título #${i + 1}: slug inválido (${sslug || 'vacío'})`);
      const nombre = limpio(seccion.nombre);
      if (!nombre) fallar(`${titulo} / ${sslug}: falta el nombre`);
      return {
        slug: sslug,
        nombre,
        descripcion: limpio(seccion.descripcion),
        imagenes: (Array.isArray(seccion.imagenes) ? seccion.imagenes : []).map((img, j) =>
          normalizarImagen(img, `${titulo} / ${nombre} / imagen ${j + 1}`)
        ),
      };
    });
    if (new Set(secciones.map((s) => s.slug)).size !== secciones.length) {
      fallar(`${titulo}: hay títulos internos con slug repetido`);
    }
    return { slug, titulo, descripcion, tipo, imagenes: [], ciudades: [], secciones };
  }
  return { slug, titulo, descripcion, tipo, imagenes, ciudades: [], secciones: [] };
}

function normalizarDatos(crudo) {
  if (!crudo || typeof crudo !== 'object' || !Array.isArray(crudo.rubros) || crudo.rubros.length === 0) {
    fallar('data/medios.json no tiene rubros');
  }
  const rubros = crudo.rubros.map(normalizarRubro);
  if (new Set(rubros.map((r) => r.slug)).size !== rubros.length) fallar('hay rubros con slug repetido');
  return { version: 1, rubros };
}

function renderGaleria(imagenes) {
  if (!imagenes.length) return '';
  const lineas = ['<div class="galeria">'];
  for (const img of imagenes) {
    const dims = img.ancho && img.alto ? ` width="${img.ancho}" height="${img.alto}"` : '';
    lineas.push(
      `  <button type="button" class="foto" data-src="${esc(img.src)}" data-caption="${esc(img.epigrafe)}">`,
      `    <img src="${esc(img.src)}" alt="${esc(img.alt)}"${dims} loading="lazy" decoding="async" />`,
      '  </button>'
    );
  }
  lineas.push('</div>');
  return lineas.join('\n');
}

function renderLogos(imagenes) {
  if (!imagenes.length) return '';
  const lineas = ['<div class="logos-medios">'];
  for (const img of imagenes) {
    const dims = img.ancho && img.alto ? ` width="${img.ancho}" height="${img.alto}"` : '';
    lineas.push(
      '  <figure class="logo-medio">',
      `    <img src="${esc(img.src)}" alt="${esc(img.alt)}"${dims} loading="lazy" decoding="async" />`,
      `    <figcaption>${esc(img.epigrafe || img.alt)}</figcaption>`,
      '  </figure>'
    );
  }
  lineas.push('</div>');
  return lineas.join('\n');
}

function urlContacto(valorMedio) {
  return `contacto.html?medio=${encodeURIComponent(valorMedio)}`;
}

function botonPropuesta(valorMedio, indentacion) {
  const pad = ' '.repeat(indentacion);
  return `${pad}<a class="btn btn-primary" href="${esc(urlContacto(valorMedio))}">Solicitar propuesta</a>`;
}

function renderSeccion(rubro, seccion, esPrimera) {
  const idBase = `${rubro.slug}-${seccion.slug}`;
  const valorMedio = `${rubro.titulo} - ${seccion.nombre}`;
  const attrs = [
    'type="button"', 'class="subtab"', 'role="tab"',
    `id="tab-${idBase}"`, `aria-controls="panel-${idBase}"`,
    `aria-selected="${esPrimera}"`, `tabindex="${esPrimera ? 0 : -1}"`,
  ].join(' ');
  const panelAttrs = [
    'class="subtabpanel"', 'role="tabpanel"', `id="panel-${idBase}"`,
    `aria-labelledby="tab-${idBase}"`, esPrimera ? '' : 'hidden',
  ].filter(Boolean).join(' ');
  return {
    tab: [`<button ${attrs}>`, `  ${esc(seccion.nombre)}`, '</button>'].join('\n'),
    panel: [
      `<div ${panelAttrs}>`,
      `  <h3>${esc(seccion.nombre)}</h3>`,
      seccion.descripcion ? `  <p>${esc(seccion.descripcion)}</p>` : '',
      renderGaleria(seccion.imagenes).split('\n').filter(Boolean).map((l) => `  ${l}`).join('\n'),
      botonPropuesta(valorMedio, 2),
      '</div>',
    ].filter(Boolean).join('\n'),
  };
}

function renderCiudad(rubro, ciudad, esPrimera) {
  const idBase = `${rubro.slug}-${ciudad.slug}`;
  const valorMedio = `${rubro.titulo} - ${ciudad.nombre}`;
  const attrs = [
    'type="button"',
    'class="subtab"',
    'role="tab"',
    `id="tab-${idBase}"`,
    `aria-controls="panel-${idBase}"`,
    `aria-selected="${esPrimera}"`,
    `tabindex="${esPrimera ? 0 : -1}"`,
  ].join(' ');
  const panelAttrs = [
    'class="subtabpanel"',
    'role="tabpanel"',
    `id="panel-${idBase}"`,
    `aria-labelledby="tab-${idBase}"`,
    esPrimera ? '' : 'hidden',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    tab: [
      `<button ${attrs}>`,
      `  ${esc(ciudad.nombre)}`,
      '</button>',
    ].join('\n'),
    panel: [
      `<div ${panelAttrs}>`,
      `  <h3>${esc(ciudad.nombre)}</h3>`,
      ciudad.descripcion ? `  <p>${esc(ciudad.descripcion)}</p>` : '',
      renderGaleria(ciudad.imagenes)
        .split('\n')
        .filter(Boolean)
        .map((l) => `  ${l}`)
        .join('\n'),
      botonPropuesta(valorMedio, 2),
      '</div>',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

function renderPanel(rubro, esPrimero) {
  const attrs = [
    'class="tabpanel"',
    'role="tabpanel"',
    `id="panel-${rubro.slug}"`,
    `aria-labelledby="tab-${rubro.slug}"`,
    esPrimero ? '' : 'hidden',
  ]
    .filter(Boolean)
    .join(' ');
  const partes = [`<div ${attrs}>`, `  <h2>${esc(rubro.titulo)}</h2>`];
  if (rubro.descripcion) partes.push(`  <p>${esc(rubro.descripcion)}</p>`);

  if (rubro.tipo === 'ciudades') {
    if (rubro.ciudades.length) {
      const ciudades = rubro.ciudades.map((c, i) => renderCiudad(rubro, c, i === 0));
      partes.push('  <div class="subtabs" role="tablist" aria-label="Ciudades de ' + esc(rubro.titulo) + '">');
      for (const c of ciudades) {
        partes.push(...c.tab.split('\n').map((l) => `    ${l}`));
      }
      partes.push('  </div>');
      for (const c of ciudades) {
        partes.push(...c.panel.split('\n').map((l) => `  ${l}`));
      }
    } else {
      partes.push(
        '  <p class="proximamente">Estamos sumando opciones para esta sección. Consultanos por alternativas.</p>'
      );
    }
  } else if (rubro.tipo === 'secciones') {
    if (rubro.secciones.length) {
      const secciones = rubro.secciones.map((s, i) => renderSeccion(rubro, s, i === 0));
      partes.push('  <div class="subtabs" role="tablist" aria-label="Títulos internos de ' + esc(rubro.titulo) + '">');
      for (const s of secciones) {
        partes.push(...s.tab.split('\n').map((l) => `    ${l}`));
      }
      partes.push('  </div>');
      for (const s of secciones) {
        partes.push(...s.panel.split('\n').map((l) => `  ${l}`));
      }
    } else {
      partes.push(
        '  <p class="proximamente">Estamos sumando títulos internos para esta sección. Consultanos por alternativas.</p>'
      );
    }
  } else if (rubro.tipo === 'logos') {
    const bloque = renderLogos(rubro.imagenes);
    if (bloque) partes.push(bloque.split('\n').map((l) => `  ${l}`).join('\n'));
    partes.push(botonPropuesta(rubro.titulo, 2));
  } else {
    const bloque = renderGaleria(rubro.imagenes);
    if (bloque) partes.push(bloque.split('\n').map((l) => `  ${l}`).join('\n'));
    partes.push(botonPropuesta(rubro.titulo, 2));
  }
  partes.push('</div>');
  return partes.join('\n');
}

function minusculaInicial(texto) {
  if (/^[A-ZÁÉÍÓÚÑ0-9]{2,}$/.test(texto)) return texto; // siglas como TV
  if (texto === 'Vía Pública') return 'vía pública';
  return texto.charAt(0).toLowerCase() + texto.slice(1);
}

function unirNombres(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

function metaDescripcion(rubros) {
  const partes = rubros.map((r) => {
    if (r.tipo === 'ciudades') {
      if (!r.ciudades.length) return minusculaInicial(r.titulo);
      return `${minusculaInicial(r.titulo)} en ${unirNombres(r.ciudades.map((c) => c.nombre))}`;
    }
    return minusculaInicial(r.titulo);
  });
  return `Medios publicitarios de D&S Mediagroup: ${partes.join(', ')}.`;
}

function renderMediosHtml(datos) {
  const { rubros } = datos;
  const tabs = rubros
    .map((rubro, i) =>
      [
        `<button type="button" class="tab" role="tab" id="tab-${rubro.slug}" aria-controls="panel-${rubro.slug}"`,
        `  aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">`,
        `  ${esc(rubro.titulo)}`,
        '</button>',
      ].join('\n')
    )
    .map((bloque) => bloque.split('\n').map((l) => `          ${l}`).join('\n'))
    .join('\n');

  const paneles = rubros
    .map((rubro, i) => renderPanel(rubro, i === 0))
    .map((bloque) => bloque.split('\n').map((l) => `        ${l}`).join('\n'))
    .join('\n\n');

  return `<!doctype html>
<html lang="es-AR">

<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Medios | D&amp;S Mediagroup</title>
  <meta name="description"
    content="${esc(metaDescripcion(rubros))}" />
  <link rel="icon" type="image/png" href="assets/img/favicon.png" />
  <link rel="stylesheet" href="assets/css/styles.css" />
</head>

<body>
  <a class="skip-link" href="#contenido">Ir al contenido</a>

  <header class="site-header">
    <div class="container header-inner">
      <a class="brand" href="index.html">
        <img class="brand-logo" src="assets/img/logo-ds.png" alt="D&amp;S Media Group" width="205" height="168" />
        <span class="brand-text"><small>Agencia integral de medios</small></span>
      </a>
      <button class="nav-toggle" type="button" aria-label="Abrir menú" aria-controls="menu-principal"
        aria-expanded="false">
        ☰
      </button>
      <nav class="site-nav" id="menu-principal" aria-label="Navegación principal">
        <ul>
          <li><a href="index.html">Inicio</a></li>
          <li><a href="medios.html" aria-current="page">Medios</a></li>
          <li><a href="nosotros.html">Nosotros</a></li>
          <li><a href="contacto.html">Contacto</a></li>
        </ul>
        <a class="nav-cta" href="contacto.html">Solicitar propuesta</a>
      </nav>
    </div>
  </header>

  <main id="contenido">
    <div class="hero hero-compacto">
      <div class="container">
        <p class="eyebrow">Nuestros medios</p>
        <h1>Elegí el formato para tu campaña</h1>
        <p>
          Seleccioná un rubro para ver las opciones disponibles. Tocá una foto
          para ampliarla.
        </p>
      </div>
    </div>

    <section>
      <div class="container">
        <!-- Pestañas principales de rubros (se generan desde data/medios.json) -->
        <div class="tabs" role="tablist" aria-label="Rubros de medios">
${tabs}
        </div>

        <!-- Paneles de cada rubro (se generan desde data/medios.json) -->
${paneles}
      </div>
    </section>

    <section class="section-alt">
      <div class="container">
        <div class="section-head">
          <h2>¿Buscás un formato puntual?</h2>
          <p>Contanos la zona y las fechas; te acercamos la propuesta y el presupuesto.</p>
        </div>
        <a class="btn btn-primary" href="contacto.html">Pedir propuesta</a>
      </div>
    </section>
  </main>

  <dialog class="lightbox" id="lightbox" aria-label="Imagen ampliada">
    <button type="button" class="lightbox-cerrar" id="lightbox-cerrar" aria-label="Cerrar imagen">×</button>
    <img id="lightbox-img" src="" alt="" />
    <p id="lightbox-caption"></p>
  </dialog>

  <footer class="site-footer">
    <div class="container">
      <div class="footer-grid">
        <div class="footer-brand">
          <a class="footer-logo-box" href="index.html" aria-label="D&amp;S Mediagroup - Inicio">
            <img src="assets/img/logo-ds.png" alt="D&amp;S Mediagroup" width="205" height="168" />
          </a>
          <p>
            Central de medios publicitarios. Planificamos y gestionamos pauta
            publicitaria en TV, vía pública, colectivos, cines y aeropuertos en
            todo el país.
          </p>
        </div>

        <div class="footer-col">
          <h3>Contacto</h3>
          <ul>
            <li>
              <p>WhatsApp</p>
              <a href="https://wa.me/5491133011495" target="_blank" rel="noopener">11 3301-1495</a> -
              <a href="https://wa.me/5491154007302" target="_blank" rel="noopener">11 5400-7302</a>
            </li>
            <li><a href="mailto:dysmedios.info@gmail.com">dysmedios.info@gmail.com</a></li>
            <li>CABA, Argentina</li>
          </ul>
        </div>

        <div class="footer-col">
          <h3>Secciones</h3>
          <ul>
            <li><a href="index.html">Inicio</a></li>
            <li><a href="medios.html">Medios</a></li>
            <li><a href="nosotros.html">Nosotros</a></li>
            <li><a href="contacto.html">Contacto</a></li>
          </ul>
        </div>

        <div class="footer-col">
          <h3>Redes</h3>
          <ul>
            <li><a href="https://www.instagram.com/dysmediagroupmkt/" target="_blank" rel="noopener">Instagram
                @dysmediagroupmkt</a></li>
            <li><a href="https://wa.me/5491133011495" target="_blank" rel="noopener">WhatsApp</a></li>
          </ul>
        </div>
      </div>

      <div class="footer-bottom">
        <p>© <span data-year>2026</span> D&amp;S Mediagroup. Todos los derechos reservados.</p>
        <p>Agencia integral de medios</p>
      </div>
    </div>
  </footer>

  <script src="assets/js/main.js"></script>
  <script src="assets/js/medios.js"></script>
  <script src="assets/js/live-medios.js"></script>
</body>

</html>
`;
}

function renderOpcionesContacto(rubros) {
  const opciones = ['          <option value="">Elegí una opción</option>'];
  for (const rubro of rubros) {
    if (rubro.tipo === 'ciudades') {
      for (const ciudad of rubro.ciudades) {
        const valor = `${rubro.titulo} - ${ciudad.nombre}`;
        opciones.push(`          <option>${esc(valor)}</option>`);
      }
    } else {
      opciones.push(`          <option>${esc(rubro.titulo)}</option>`);
    }
  }
  opciones.push('          <option>Otro</option>');
  return opciones.join('\n');
}

async function escribirSiCambia(archivo, contenido) {
  let actual = null;
  try {
    actual = await readFile(archivo, 'utf8');
  } catch {
    // archivo nuevo
  }
  if (actual === contenido) return false;
  await writeFile(archivo, contenido, 'utf8');
  return true;
}

async function main() {
  const crudo = JSON.parse(await readFile(DATA_FILE, 'utf8'));
  const datos = normalizarDatos(crudo);
  const htmlMedios = renderMediosHtml(datos);
  const cambioMedios = await escribirSiCambia(MEDIOS_FILE, htmlMedios);

  const contacto = await readFile(CONTACTO_FILE, 'utf8');
  const inicio = contacto.indexOf(START_MARK);
  const fin = contacto.indexOf(END_MARK);
  if (inicio === -1 || fin === -1 || fin < inicio) {
    fallar('contacto.html no contiene los marcadores MEDIOS-OPTIONS');
  }
  const opciones = renderOpcionesContacto(datos.rubros);
  const contactoNuevo =
    contacto.slice(0, inicio + START_MARK.length) + '\n' + opciones + '\n' + contacto.slice(fin);
  const cambioContacto = await escribirSiCambia(CONTACTO_FILE, contactoNuevo);

  const totalImagenes = datos.rubros.reduce(
    (total, rubro) =>
      total +
      rubro.imagenes.length +
      rubro.ciudades.reduce((suma, ciudad) => suma + ciudad.imagenes.length, 0),
    0
  );
  const totalCiudades = datos.rubros.reduce((suma, rubro) => suma + rubro.ciudades.length, 0);
  console.log(
    `[build] ${datos.rubros.length} rubros, ${totalCiudades} ciudades, ${totalImagenes} imágenes. ` +
      `medios.html: ${cambioMedios ? 'actualizado' : 'sin cambios'}; ` +
      `contacto.html: ${cambioContacto ? 'actualizado' : 'sin cambios'}.`
  );
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
