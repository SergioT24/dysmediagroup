// Cloudflare Worker del panel de gestión de Medios (/gestion/).
//
// Responsabilidades:
//  - Validar el inicio de sesión con Google (ID token) y aplicar una lista de
//    mails autorizados que vive SOLO en el servidor (secreto ALLOWED_EMAILS).
//  - Emitir una sesión firmada con HMAC (7 días) para no revalidar Google en
//    cada operación.
//  - Leer y escribir data/medios.json y las imágenes WebP en GitHub usando un
//    token fine-grained que también vive SOLO en el servidor.
//  - Disparar el workflow de GitHub Pages después de guardar, porque los
//    commits hechos con token propio no siempre inician workflows.
//
// Secretos (wrangler secret put ...):
//   GOOGLE_CLIENT_ID, GITHUB_TOKEN, SESSION_SECRET, ALLOWED_EMAILS
// Variables (wrangler.toml o dashboard):
//   GITHUB_REPO, GITHUB_BRANCH, WORKFLOW_FILE, ALLOWED_ORIGINS

const DEFAULT_REPO = 'SergioT24/dysmediagroup';
const DEFAULT_BRANCH = 'main';
const DEFAULT_WORKFLOW = 'deploy-pages.yml';
const DEFAULT_ORIGINS = 'https://sergiot24.github.io,http://127.0.0.1:8765,http://localhost:8765';
const DATA_PATH = 'data/medios.json';
const MEDIA_DIR = 'assets/img/medios/';

const SESSION_DAYS = 7;
const MAX_LOGIN_BODY = 8 * 1024;
const MAX_SAVE_BODY = 1024 * 1024;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_RUBROS = 50;
const MAX_CIUDADES = 100;
const MAX_IMAGENES_POR_BLOQUE = 200;
const MAX_IMAGENES_TOTAL = 1500;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMG_RE = /^assets\/img\/medios\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:webp|png|jpe?g|svg)$/;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,79}\.webp$/;
const SHA_RE = /^[0-9a-f]{40,64}$/;
const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const TIPOS = new Set(['galeria', 'logos', 'ciudades', 'secciones']);

const enc = new TextEncoder();
const dec = new TextDecoder();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

// ---------- Utilidades generales ----------

function b64url(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deb64url(texto) {
  const pad = '='.repeat((4 - (texto.length % 4)) % 4);
  const bin = atob(texto.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesABase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ABytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function limpio(valor) {
  return String(valor ?? '').replace(/\s+/g, ' ').trim();
}

// ---------- Configuración / CORS ----------

function origenesPermitidos(env) {
  return String(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsPermitido(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  if (!origenesPermitidos(env).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function emailsPermitidos(env) {
  return String(env.ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => EMAIL_RE.test(s));
}

function configuracion(env) {
  const faltan = [];
  for (const clave of ['GOOGLE_CLIENT_ID', 'GITHUB_TOKEN', 'SESSION_SECRET', 'ALLOWED_EMAILS']) {
    if (!env[clave] || !String(env[clave]).trim()) faltan.push(clave);
  }
  const repo = String(env.GITHUB_REPO || DEFAULT_REPO).trim();
  if (!REPO_RE.test(repo)) faltan.push('GITHUB_REPO');
  if (emailsPermitidos(env).length === 0 && !faltan.includes('ALLOWED_EMAILS')) {
    faltan.push('ALLOWED_EMAILS');
  }
  if (String(env.SESSION_SECRET || '').length < 32) faltan.push('SESSION_SECRET (mínimo 32 caracteres)');
  if (faltan.length) {
    console.error('[config] Faltan o son inválidos: ' + faltan.join(', '));
    throw new HttpError(500, 'El panel no está configurado en el servidor. Avisá a quien administra el sitio.');
  }
  return {
    repo,
    branch: String(env.GITHUB_BRANCH || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH,
    workflow: String(env.WORKFLOW_FILE || DEFAULT_WORKFLOW).trim() || DEFAULT_WORKFLOW,
    googleClientId: String(env.GOOGLE_CLIENT_ID).trim(),
    allowedEmails: emailsPermitidos(env),
  };
}

// ---------- Sesión HMAC ----------

async function importarClaveSesion(env, usos) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(String(env.SESSION_SECRET)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usos
  );
}

async function firmarSesion(email, env) {
  const ahora = Math.floor(Date.now() / 1000);
  const exp = ahora + SESSION_DAYS * 86400;
  const payload = b64url(enc.encode(JSON.stringify({ sub: email, iat: ahora, exp })));
  const clave = await importarClaveSesion(env, ['sign']);
  const firma = await crypto.subtle.sign('HMAC', clave, enc.encode(payload));
  return { token: payload + '.' + b64url(new Uint8Array(firma)), exp };
}

async function verificarSesion(token, env) {
  if (!token || token.length > 4096) return null;
  const partes = String(token).split('.');
  if (partes.length !== 2) return null;
  try {
    const clave = await importarClaveSesion(env, ['verify']);
    const valida = await crypto.subtle.verify('HMAC', clave, deb64url(partes[1]), enc.encode(partes[0]));
    if (!valida) return null;
    const data = JSON.parse(dec.decode(deb64url(partes[0])));
    const ahora = Math.floor(Date.now() / 1000);
    if (!data || typeof data.sub !== 'string' || !Number.isInteger(data.exp) || data.exp <= ahora) return null;
    const email = data.sub.toLowerCase();
    if (!emailsPermitidos(env).includes(email)) return null;
    return { email, exp: data.exp };
  } catch {
    return null;
  }
}

async function requerirSesion(request, env) {
  configuracion(env);
  const h = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(h.trim());
  if (!match) throw new HttpError(401, 'Sesión inválida o vencida. Volvé a ingresar con Google.');
  const sesion = await verificarSesion(match[1], env);
  if (!sesion) throw new HttpError(401, 'Sesión inválida o vencida. Volvé a ingresar con Google.');
  return sesion;
}

// ---------- Validación de entrada ----------

async function leerJson(request, maxBytes) {
  const largo = Number(request.headers.get('content-length') || 0);
  if (largo && largo > maxBytes) throw new HttpError(413, 'El contenido enviado es demasiado grande.');
  const texto = await request.text();
  if (enc.encode(texto).length > maxBytes) throw new HttpError(413, 'El contenido enviado es demasiado grande.');
  try {
    return JSON.parse(texto);
  } catch {
    throw new HttpError(400, 'El contenido enviado no es un JSON válido.');
  }
}

async function leerBytes(request, maxBytes) {
  const largo = Number(request.headers.get('content-length') || 0);
  if (largo && largo > maxBytes) throw new HttpError(413, 'La imagen supera el tamaño máximo permitido (5 MB).');
  const buffer = await request.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) throw new HttpError(400, 'No se recibió ninguna imagen.');
  if (bytes.length > maxBytes) throw new HttpError(413, 'La imagen supera el tamaño máximo permitido (5 MB).');
  return bytes;
}

function esWebp(bytes) {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  );
}

function normalizarImagen(imagen, contexto) {
  if (!imagen || typeof imagen !== 'object') throw new HttpError(400, `${contexto}: imagen inválida.`);
  const src = String(imagen.src ?? '').trim();
  if (!IMG_RE.test(src) || src.includes('..')) {
    throw new HttpError(400, `${contexto}: la ruta de la imagen no es válida.`);
  }
  const epigrafe = limpio(imagen.epigrafe);
  const alt = limpio(imagen.alt) || epigrafe;
  if (epigrafe.length > 200 || alt.length > 200) {
    throw new HttpError(400, `${contexto}: el epígrafe o el texto alternativo superan los 200 caracteres.`);
  }
  const salida = { src, alt, epigrafe };
  const ancho = Number(imagen.ancho);
  const alto = Number(imagen.alto);
  if (Number.isInteger(ancho) && ancho > 0 && ancho <= 20000 && Number.isInteger(alto) && alto > 0 && alto <= 20000) {
    salida.ancho = ancho;
    salida.alto = alto;
  }
  return salida;
}

function normalizarDatos(crudo) {
  if (!crudo || typeof crudo !== 'object' || !Array.isArray(crudo.rubros)) {
    throw new HttpError(400, 'Los datos de medios no tienen el formato esperado.');
  }
  if (crudo.rubros.length < 1) throw new HttpError(400, 'Tiene que haber al menos un medio.');
  if (crudo.rubros.length > MAX_RUBROS) throw new HttpError(400, `No se pueden superar los ${MAX_RUBROS} medios.`);

  let totalImagenes = 0;
  const slugsRubros = new Set();

  const rubros = crudo.rubros.map((rubro, indice) => {
    const ctx = `medio #${indice + 1}`;
    if (!rubro || typeof rubro !== 'object') throw new HttpError(400, `${ctx}: datos inválidos.`);
    const slug = String(rubro.slug ?? '').trim();
    if (!SLUG_RE.test(slug) || slug.length > 80) throw new HttpError(400, `${ctx}: el enlace público no es válido.`);
    if (slugsRubros.has(slug)) throw new HttpError(400, `Hay dos medios con el mismo enlace público («${slug}»).`);
    slugsRubros.add(slug);

    const titulo = limpio(rubro.titulo);
    if (!titulo) throw new HttpError(400, `${ctx}: falta el título.`);
    if (titulo.length > 80) throw new HttpError(400, `${ctx}: el título supera los 80 caracteres.`);
    const descripcion = limpio(rubro.descripcion);
    if (descripcion.length > 300) throw new HttpError(400, `«${titulo}»: la descripción supera los 300 caracteres.`);
    const tipo = String(rubro.tipo ?? 'galeria');
    if (!TIPOS.has(tipo)) throw new HttpError(400, `«${titulo}»: tipo de contenido inválido.`);

    if (tipo === 'ciudades') {
      const crudas = Array.isArray(rubro.ciudades) ? rubro.ciudades : [];
      if (crudas.length > MAX_CIUDADES) throw new HttpError(400, `«${titulo}»: no se pueden superar las ${MAX_CIUDADES} ciudades.`);
      const slugsCiudades = new Set();
      const ciudades = crudas.map((ciudad, i) => {
        if (!ciudad || typeof ciudad !== 'object') throw new HttpError(400, `«${titulo}» / ciudad #${i + 1}: datos inválidos.`);
        const cslug = String(ciudad.slug ?? '').trim();
        if (!SLUG_RE.test(cslug) || cslug.length > 80) throw new HttpError(400, `«${titulo}» / ciudad #${i + 1}: enlace público inválido.`);
        if (slugsCiudades.has(cslug)) throw new HttpError(400, `«${titulo}»: hay dos ciudades con el mismo enlace público («${cslug}»).`);
        slugsCiudades.add(cslug);
        const nombre = limpio(ciudad.nombre);
        if (!nombre) throw new HttpError(400, `«${titulo}» / ciudad #${i + 1}: falta el nombre.`);
        if (nombre.length > 80) throw new HttpError(400, `«${titulo}» / «${nombre}»: el nombre supera los 80 caracteres.`);
        const cdesc = limpio(ciudad.descripcion);
        if (cdesc.length > 300) throw new HttpError(400, `«${titulo}» / «${nombre}»: la descripción supera los 300 caracteres.`);
        const crudasImg = Array.isArray(ciudad.imagenes) ? ciudad.imagenes : [];
        if (crudasImg.length > MAX_IMAGENES_POR_BLOQUE) throw new HttpError(400, `«${titulo}» / «${nombre}»: demasiadas imágenes.`);
        totalImagenes += crudasImg.length;
        const imagenes = crudasImg.map((img, j) => normalizarImagen(img, `«${titulo}» / «${nombre}» / imagen #${j + 1}`));
        return { slug: cslug, nombre, descripcion: cdesc, imagenes };
      });
      return { slug, titulo, descripcion, tipo, imagenes: [], ciudades, secciones: [] };
    }

    if (tipo === 'secciones') {
      const crudas = Array.isArray(rubro.secciones) ? rubro.secciones : [];
      if (crudas.length > MAX_CIUDADES) throw new HttpError(400, `«${titulo}»: no se pueden superar las ${MAX_CIUDADES} secciones.`);
      const slugsSecciones = new Set();
      const secciones = crudas.map((seccion, i) => {
        if (!seccion || typeof seccion !== 'object') throw new HttpError(400, `«${titulo}» / título #${i + 1}: datos inválidos.`);
        const sslug = String(seccion.slug ?? '').trim();
        if (!SLUG_RE.test(sslug) || sslug.length > 80) throw new HttpError(400, `«${titulo}» / título #${i + 1}: enlace público inválido.`);
        if (slugsSecciones.has(sslug)) throw new HttpError(400, `«${titulo}»: hay dos títulos internos con el mismo enlace público («${sslug}»).`);
        slugsSecciones.add(sslug);
        const nombre = limpio(seccion.nombre);
        if (!nombre) throw new HttpError(400, `«${titulo}» / título #${i + 1}: falta el nombre.`);
        if (nombre.length > 80) throw new HttpError(400, `«${titulo}» / «${nombre}»: el nombre supera los 80 caracteres.`);
        const sdesc = limpio(seccion.descripcion);
        if (sdesc.length > 300) throw new HttpError(400, `«${titulo}» / «${nombre}»: la descripción supera los 300 caracteres.`);
        const crudasImg = Array.isArray(seccion.imagenes) ? seccion.imagenes : [];
        if (crudasImg.length > MAX_IMAGENES_POR_BLOQUE) throw new HttpError(400, `«${titulo}» / «${nombre}»: demasiadas imágenes.`);
        totalImagenes += crudasImg.length;
        const imagenes = crudasImg.map((img, j) => normalizarImagen(img, `«${titulo}» / «${nombre}» / imagen #${j + 1}`));
        return { slug: sslug, nombre, descripcion: sdesc, imagenes };
      });
      return { slug, titulo, descripcion, tipo, imagenes: [], ciudades: [], secciones };
    }

    const crudasImg = Array.isArray(rubro.imagenes) ? rubro.imagenes : [];
    if (crudasImg.length > MAX_IMAGENES_POR_BLOQUE) throw new HttpError(400, `«${titulo}»: demasiadas imágenes.`);
    totalImagenes += crudasImg.length;
    const imagenes = crudasImg.map((img, i) => normalizarImagen(img, `«${titulo}» / imagen #${i + 1}`));
    return { slug, titulo, descripcion, tipo, imagenes, ciudades: [], secciones: [] };
  });

  if (totalImagenes > MAX_IMAGENES_TOTAL) throw new HttpError(400, `No se pueden superar las ${MAX_IMAGENES_TOTAL} imágenes en total.`);
  return { version: 1, rubros };
}

// ---------- Google ----------

async function verificarCredencialGoogle(credential, env, cfg) {
  if (typeof credential !== 'string' || !credential || credential.length > 6000) {
    throw new HttpError(400, 'No se recibió la credencial de Google.');
  }
  let resp;
  try {
    resp = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential), {
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new HttpError(502, 'No se pudo contactar a Google para validar la cuenta. Intentá de nuevo.');
  }
  const info = await resp.json().catch(() => null);
  if (!resp.ok || !info || typeof info.email !== 'string') {
    throw new HttpError(401, 'No se pudo validar la cuenta de Google. Intentá de nuevo.');
  }
  const emisorOk = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  if (!emisorOk || info.aud !== cfg.googleClientId) {
    throw new HttpError(401, 'La credencial de Google no corresponde a este sitio.');
  }
  if (!(info.email_verified === true || info.email_verified === 'true')) {
    throw new HttpError(403, 'Tu cuenta de Google no tiene el email verificado.');
  }
  if (!(Number(info.exp) * 1000 > Date.now())) {
    throw new HttpError(401, 'La credencial de Google venció. Intentá de nuevo.');
  }
  const email = info.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(401, 'La cuenta de Google no tiene un email válido.');
  if (!cfg.allowedEmails.includes(email)) {
    throw new HttpError(403, 'Esta cuenta de Google no está autorizada para editar Medios.');
  }
  return email;
}

// ---------- GitHub ----------

function ghHeaders(env, extra = {}) {
  return {
    Authorization: 'Bearer ' + String(env.GITHUB_TOKEN).trim(),
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'dys-medios-gestion',
    ...extra,
  };
}

function ghRepo(env, cfg) {
  return `https://api.github.com/repos/${cfg.repo}`;
}

function errorGitHub(status, detalle, contexto) {
  console.error(`[github:${contexto}] ${status} ${String(detalle || '').slice(0, 300)}`);
  if (status === 401) {
    return new HttpError(502, 'El servidor no pudo autenticarse con GitHub. Revisá el token configurado.');
  }
  if (status === 403) {
    return new HttpError(502, 'GitHub rechazó la operación. Revisá los permisos del token (Contents y Actions).');
  }
  if (status === 404) {
    return new HttpError(502, 'No se encontró el repositorio, la rama o el archivo en GitHub. Revisá la configuración.');
  }
  if (status === 409) {
    return new HttpError(409, 'Otra persona publicó cambios mientras editabas. Recargá el panel para ver la versión más reciente.');
  }
  if (status === 422) {
    if (contexto === 'upload') return new HttpError(409, 'Ya existe una imagen con ese nombre. Volvé a intentar la carga.');
    return new HttpError(409, 'Otra persona publicó cambios mientras editabas. Recargá el panel para ver la versión más reciente.');
  }
  return new HttpError(502, `GitHub respondió con un error (${status}). Intentá de nuevo.`);
}

async function ghGetArchivo(env, cfg, ruta) {
  const url = `${ghRepo(env, cfg)}/contents/${ruta.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(cfg.branch)}`;
  const resp = await fetch(url, { headers: ghHeaders(env), cache: 'no-store' });
  const body = await resp.json().catch(() => null);
  if (!resp.ok) throw errorGitHub(resp.status, body && body.message, 'read');
  if (!body || typeof body.sha !== 'string' || typeof body.content !== 'string') {
    throw new HttpError(502, 'GitHub devolvió una respuesta inesperada al leer los datos.');
  }
  return { sha: body.sha, texto: dec.decode(base64ABytes(body.content.replace(/\s+/g, ''))) };
}

async function ghPutArchivo(env, cfg, ruta, bytes, mensaje, sha, contexto) {
  const payload = {
    message: mensaje,
    content: bytesABase64(bytes),
    branch: cfg.branch,
  };
  if (sha) payload.sha = sha;
  const url = `${ghRepo(env, cfg)}/contents/${ruta.split('/').map(encodeURIComponent).join('/')}`;
  const resp = await fetch(url, {
    method: 'PUT',
    headers: ghHeaders(env, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const body = await resp.json().catch(() => null);
  if (!resp.ok) throw errorGitHub(resp.status, body && body.message, contexto);
  return body;
}

async function dispararDeploy(env, cfg) {
  const url = `${ghRepo(env, cfg)}/actions/workflows/${encodeURIComponent(cfg.workflow)}/dispatches`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: ghHeaders(env, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ ref: cfg.branch }),
    });
    if (resp.status === 204 || resp.ok) return true;
    const body = await resp.text().catch(() => '');
    console.error(`[github:dispatch] ${resp.status} ${body.slice(0, 300)}`);
    return false;
  } catch (err) {
    console.error('[github:dispatch] error de red: ' + (err && err.message));
    return false;
  }
}

// ---------- Handlers ----------

async function handleLogin(request, env) {
  const cfg = configuracion(env);
  const body = await leerJson(request, MAX_LOGIN_BODY);
  const email = await verificarCredencialGoogle(body && body.credential, env, cfg);
  const sesion = await firmarSesion(email, env);
  return { token: sesion.token, email, exp: sesion.exp };
}

async function handleGetMedios(env, cfg) {
  const archivo = await ghGetArchivo(env, cfg, DATA_PATH);
  let data;
  try {
    data = JSON.parse(archivo.texto);
  } catch {
    throw new HttpError(502, 'data/medios.json en GitHub no es un JSON válido. Revisalo antes de continuar.');
  }
  return { data, sha: archivo.sha };
}

async function handleUpload(request, env, cfg) {
  const url = new URL(request.url);
  const name = String(url.searchParams.get('name') || '').trim();
  if (!NAME_RE.test(name)) {
    throw new HttpError(400, 'Nombre de archivo inválido. Debe ser un .webp en minúsculas, sin espacios ni barras.');
  }
  const bytes = await leerBytes(request, MAX_UPLOAD_BYTES);
  if (!esWebp(bytes)) throw new HttpError(400, 'El archivo recibido no es una imagen WebP válida.');
  const ruta = MEDIA_DIR + name;
  const res = await ghPutArchivo(
    env,
    cfg,
    ruta,
    bytes,
    `Agregar imagen ${name} desde panel de gestión [skip ci]`,
    undefined,
    'upload'
  );
  if (!res || !res.content) throw new HttpError(502, 'GitHub no confirmó la carga de la imagen.');
  return { path: ruta, bytes: bytes.length };
}

async function handleSave(request, env, cfg) {
  const body = await leerJson(request, MAX_SAVE_BODY);
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Los datos enviados no son válidos.');
  const sha = String(body.sha || '').trim();
  if (!SHA_RE.test(sha)) throw new HttpError(400, 'Falta el identificador de versión del archivo (sha).');
  const data = normalizarDatos(body.data);
  const texto = JSON.stringify(data, null, 2) + '\n';
  const bytes = enc.encode(texto);
  const res = await ghPutArchivo(
    env,
    cfg,
    DATA_PATH,
    bytes,
    'Actualizar medios desde panel de gestión [skip ci]',
    sha,
    'save'
  );
  if (!res || !res.content || typeof res.content.sha !== 'string') {
    throw new HttpError(502, 'GitHub no confirmó el guardado de los cambios.');
  }
  return { sha: res.content.sha, deployTriggered: true, live: true };
}

async function handleVisit(env) {
  if (!env.VISIT_COUNTS) throw new HttpError(500, 'El contador de visitas no está configurado.');
  const actual = Number.parseInt(await env.VISIT_COUNTS.get('total') || '0', 10);
  const total = (Number.isFinite(actual) ? actual : 0) + 1;
  await env.VISIT_COUNTS.put('total', String(total));
  return { total };
}

async function manejar(request, env) {
  const cors = corsPermitido(request, env);
  const origin = request.headers.get('Origin');

  if (request.method === 'OPTIONS') {
    if (origin && !origenesPermitidos(env).includes(origin)) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: cors });
  }

  if (origin && !origenesPermitidos(env).includes(origin)) {
    return json({ error: 'Origen no autorizado.' }, 403);
  }

  const url = new URL(request.url);
  const ruta = url.pathname.replace(/\/+$/, '') || '/';

  try {
    if (ruta === '/assets/js/main.js') {
      const mainJs = [
        "document.addEventListener('DOMContentLoaded', function () {",
        "  var toggle = document.querySelector('.nav-toggle');",
        "  var nav = document.querySelector('.site-nav');",
        "  if (toggle && nav) {",
        "    toggle.addEventListener('click', function () {",
        "      var abierto = nav.classList.toggle('is-open');",
        "      toggle.setAttribute('aria-expanded', String(abierto));",
        "    });",
        "  }",
        "  var yearEl = document.querySelector('[data-year]');",
        "  if (yearEl) yearEl.textContent = String(new Date().getFullYear());",
        "  var footerBottom = document.querySelector('.footer-bottom');",
        "  if (!footerBottom) return;",
        "  var counter = document.createElement('p');",
        "  counter.className = 'visit-counter';",
        "  counter.textContent = 'Visitas: cargando';",
        "  var style = document.createElement('style');",
        "  style.textContent = '.visit-counter{min-width:7.5rem;text-align:right;color:#8ea4b8;font-variant-numeric:tabular-nums}';",
        "  document.head.appendChild(style);",
        "  footerBottom.appendChild(counter);",
        "  fetch('https://dys-medios-gestion.dysmediagroupedition.workers.dev/api/visit', {",
        "    method: 'POST', cache: 'no-store', headers: { Accept: 'application/json' }",
        "  }).then(function (response) {",
        "    if (!response.ok) throw new Error('No se pudo cargar el contador');",
        "    return response.json();",
        "  }).then(function (result) {",
        "    if (Number.isFinite(result.total)) counter.textContent = 'Visitas: ' + result.total.toLocaleString('es-AR');",
        "  }).catch(function () { counter.remove(); });",
        "});",
      ].join('\n');
      return new Response(mainJs, {
        status: 200,
        headers: {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    }

    if (ruta === '/' || ruta === '/gestion' || ruta === '/gestion/' ||
        ruta.startsWith('/assets/') || ruta === '/data/medios.json' ||
        ruta === '/medios.html' || ruta === '/index.html' ||
        ruta === '/contacto.html' || ruta === '/nosotros.html') {
      if (request.method !== 'GET') throw new HttpError(405, 'Método no permitido.');
      const cfg = configuracion(env);
      let repoRuta = ruta;
      if (ruta === '/' || ruta === '/gestion' || ruta === '/gestion/') repoRuta = '/gestion/index.html';
      const rawUrl = `https://raw.githubusercontent.com/${cfg.repo}/${encodeURIComponent(cfg.branch)}${repoRuta}?cb=${Date.now()}`;
      const resp = await fetch(rawUrl, { cache: 'no-store' });
      if (!resp.ok) throw new HttpError(404, 'Archivo no encontrado.');
      const headers = new Headers({
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      if (ruta.endsWith('.html') || ruta === '/' || ruta === '/gestion') headers.set('content-type', 'text/html; charset=utf-8');
      else if (ruta.endsWith('.js')) headers.set('content-type', 'application/javascript; charset=utf-8');
      else if (ruta.endsWith('.css')) headers.set('content-type', 'text/css; charset=utf-8');
      else if (ruta.endsWith('.json')) headers.set('content-type', 'application/json; charset=utf-8');
      else if (ruta.endsWith('.webp')) headers.set('content-type', 'image/webp');
      else if (ruta.endsWith('.png')) headers.set('content-type', 'image/png');
      else if (ruta.endsWith('.jpg') || ruta.endsWith('.jpeg')) headers.set('content-type', 'image/jpeg');
      else if (ruta.endsWith('.svg')) headers.set('content-type', 'image/svg+xml');
      if (ruta === '/medios.html') {
        const html = await resp.text();
        const htmlConLive = html.includes('assets/js/live-medios.js')
          ? html
          : html.replace(
              '</html>',
              '  <script src="assets/js/live-medios.js"></script>\n</html>'
            );
        return new Response(htmlConLive, { status: 200, headers });
      }
      return new Response(resp.body, { status: 200, headers });
    }

    if (ruta === '/api/public-medios' && request.method === 'GET') {
      const cfg = configuracion(env);
      return json(await handleGetMedios(env, cfg), 200, cors);
    }

    if (ruta === '/api/health' && request.method === 'GET') {
      return json({ ok: true, service: 'dys-medios-gestion' }, 200, cors);
    }

    if (ruta === '/api/visit' && request.method === 'POST') {
      return json(await handleVisit(env), 200, cors);
    }

    if (ruta === '/api/login') {
      if (request.method !== 'POST') throw new HttpError(405, 'Método no permitido.');
      const res = await handleLogin(request, env);
      return json(res, 200, cors);
    }

    if (ruta === '/api/medios') {
      if (request.method !== 'GET' && request.method !== 'PUT') throw new HttpError(405, 'Método no permitido.');
      await requerirSesion(request, env);
      const cfg = configuracion(env);
      if (request.method === 'GET') {
        return json(await handleGetMedios(env, cfg), 200, cors);
      }
      return json(await handleSave(request, env, cfg), 200, cors);
    }

    if (ruta === '/api/upload') {
      if (request.method !== 'POST') throw new HttpError(405, 'Método no permitido.');
      await requerirSesion(request, env);
      const cfg = configuracion(env);
      return json(await handleUpload(request, env, cfg), 200, cors);
    }

    throw new HttpError(404, 'Ruta no encontrada.');
  } catch (err) {
    if (err instanceof HttpError) {
      return json({ error: err.message }, err.status, cors);
    }
    console.error('[worker] Error inesperado: ' + (err && err.stack ? err.stack : err));
    return json({ error: 'Error interno del servidor. Intentá de nuevo.' }, 500, cors);
  }
}

export default {
  async fetch(request, env) {
    return manejar(request, env);
  },
};
