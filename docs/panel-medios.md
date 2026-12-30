# Panel de gestión de Medios (`/gestion/`)

Panel oculto para editar la sección **Medios** del sitio sin tocar código: títulos,
descripciones, fotos, epígrafes, logos, ciudades de Vía Pública y medios nuevos.
Las fotos que se suben se convierten automáticamente a **WebP** antes de publicarse.

- URL pública (no enlazada en el menú, con `noindex`): `https://sergiot24.github.io/dysmediagroup/gestion/`
- Acceso habilitado solo para las cuentas de Google autorizadas en el Worker.
- Código: `gestion/index.html`, `assets/js/admin.js`, `assets/js/admin-config.js`,
  `assets/css/admin.css`, `worker/` y `scripts/build.mjs`.

> **Estado actual:** el panel funciona completo en modo demo local. Para publicar
> cambios de verdad falta cargar las credenciales externas (Google, token de GitHub
> y Worker de Cloudflare), que no se guardan en este repositorio. Seguí los pasos de
> [Activación en producción](#activación-en-producción).

---

## 1. Probar ahora mismo (modo demo local)

En tu PC, con el servidor local levantado:

```powershell
python .vscode\preview-server.py --ensure
```

y abrí:

```text
http://127.0.0.1:8765/gestion/
```

(en localhost, si el panel todavía no está configurado, entra directo en modo demo;
también podés forzarlo con `?demo=1`).

En el modo demo podés probar todo:

1. **Entrar al modo demo**.
2. En **TV**, cambiar el título del medio, la descripción, el epígrafe o el texto
   alternativo de una foto.
3. **Agregar logo / Agregar fotos**: elegí un PNG o JPG. El panel muestra el peso
   original, el peso final y las dimensiones; el archivo se convierte a WebP en el
   navegador (podés verificar que el nombre termina en `.webp` y que la vista previa
   es `image/webp`).
4. **Vía Pública → Agregar ciudad / provincia**: por ejemplo «Mar del Plata». Cambiale
   el nombre y agregale fotos.
5. **Agregar medio**: por ejemplo «Radio», elegí «Logos de canales / marcas» o
   «Galería de fotos» y sumale imágenes.
6. **Simular publicación**: valida todo, simula la subida de las imágenes nuevas y
   el guardado.

En modo demo **nada se publica ni se guarda**: al recargar vuelve el contenido real.
El modo demo solo existe en `localhost` / `127.0.0.1`.

---

## 2. Qué se puede editar

| Sección | Qué se puede hacer |
| --- | --- |
| Cualquier medio | Cambiar título, descripción y tipo (galería o logos). Reordenar medios. Eliminar un medio (dejando al menos uno). Agregar un medio nuevo. |
| Cabeceras internas | Desde cualquier medio, tocar «Agregar cabecera» para crear subtítulos como Canal 13, TN, una emisora o una estación. Cada cabecera tiene descripción, fotos y enlace propio. |
| Fotos / logos | Agregar, reemplazar, reordenar, eliminar. Editar epígrafe y texto alternativo. |
| Vía Pública | Agregar ciudades o provincias, cambiar nombre y descripción, reordenar, quitar y editar sus fotos. |

Al publicar, `data/medios.json` es la fuente de verdad. El workflow de GitHub
Actions ejecuta `node scripts/build.mjs`, que regenera:

- `medios.html` (pestañas, paneles, galerías y enlaces directos `medios.html#...`),
- la lista de **Medios de interés** del formulario de `contacto.html` (entre los
  marcadores `MEDIOS-OPTIONS`).

Los enlaces directos usan el slug del rubro y de la ciudad, por ejemplo
`medios.html#via-publica` o `medios.html#via-publica-mar-del-plata`. El slug se
genera automáticamente al crear el medio o la ciudad y después no cambia aunque se
cambie el título, para no romper enlaces existentes.

---

## 3. Conversión a WebP

La conversión se hace **en el navegador** antes de subir la imagen, para no mandar
archivos pesados al servidor:

- Formatos de entrada: PNG, JPG/JPEG, WebP, AVIF y GIF. **SVG no se acepta** (se pide
  PNG o JPG).
- Salida: **WebP**, lado máximo **1600 px**, calidad **82 %**.
- Si el WebP supera **2,5 MB**, reintenta con calidad 70 % y luego con lado máximo
  1280 px.
- Se conserva la transparencia (logos PNG con fondo transparente) y la proporción.
- Se respeta la orientación EXIF en los navegadores que lo soportan (Chrome, Edge,
  Firefox y Safari actualizados).
- Si la imagen original supera **25 MB**, se rechaza.
- GIF: se convierte el primer cuadro.
- Nombre generado: `<slug-del-medio>-<nombre-del-archivo>-<hex>.webp` en
  `assets/img/medios/`.
- El Worker verifica que el archivo recibido sea realmente WebP (firma `RIFF…WEBP`),
  que el nombre sea seguro y que no supere **5 MB** antes de guardarlo en GitHub.
- Las dimensiones finales se guardan en `data/medios.json` (`ancho` / `alto`) y se
  usan en el HTML para reducir saltos de maquetación.

Las imágenes existentes no se reconvierten solas: solo las que se suben o reemplazan
desde el panel pasan por este proceso.

---

## 4. Cómo funciona

```text
/gestion/ (HTML + JS)
   │  1. Login con Google Identity Services (ID token)
   ▼
Cloudflare Worker (worker/src/index.mjs)
   │  - Verifica el ID token con Google (aud, iss, exp, email_verified)
   │  - Comprueba que el mail esté en ALLOWED_EMAILS (secreto del Worker)
   │  - Devuelve una sesión HMAC propia de 7 días
   │
   │  2. GET /api/medios → lee data/medios.json desde GitHub
   │  3. POST /api/upload?name=... → commitea el WebP en assets/img/medios/
   │  4. PUT /api/medios → commitea data/medios.json (con control de versión sha)
   │  5. Dispara el workflow "Deploy a GitHub Pages"
   ▼
GitHub Actions: node scripts/build.mjs → regenera medios.html y contacto.html → publica en Pages
```

- Los commits del Worker llevan `[skip ci]` para no lanzar un deploy por cada imagen.
- Cuando termina de guardar `data/medios.json`, el Worker dispara
  `workflow_dispatch` del workflow `deploy-pages.yml` (por eso el token necesita
  permiso de **Actions** además de **Contents**).
- Si el guardado se hace con un token de GitHub con permiso de Actions, el deploy se
  inicia solo. Si ese paso falla, el panel avisa: los cambios quedaron guardados en
  GitHub pero hay que ejecutar el workflow a mano o corregir el permiso.

---

## 5. Activación en producción

Hacen falta tres cosas externas. Ninguna clave se guarda en el repositorio.

### 5.1. Google (login)

1. Entrá a [Google Cloud Console](https://console.cloud.google.com/) y creá (o
   reutilizá) un proyecto.
2. Configurá la pantalla de consentimiento (**Google Auth Platform → Branding /
   Audience**). Para limitar todavía más, podés dejar la app en modo **Testing** y
   agregar los 3 mails autorizados como *test users*.
3. Creá un **OAuth client ID** de tipo **Web application**.
4. En **Authorized JavaScript origins** agregá:
   - `https://sergiot24.github.io`
   - `http://127.0.0.1:8765` (opcional, para probar el login real en local)
   - `http://localhost:8765` (opcional)
   
   No hace falta cargar *Authorized redirect URIs* para el botón de Google Identity
   Services.
5. Copiá el **Client ID** (termina en `.apps.googleusercontent.com`).

### 5.2. Token de GitHub

1. En GitHub: **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**.
2. **Repository access:** solo `SergioT24/dysmediagroup`.
3. **Repository permissions:**
   - **Contents:** Read and write (leer y commitear datos e imágenes).
   - **Actions:** Read and write (disparar el workflow de publicación).
   - **Metadata:** Read (se marca sola).
4. Poné una expiración razonable (por ejemplo 6 o 12 meses) y anotá el vencimiento
   para renovarlo. Copiá el token (`github_pat_...`).

### 5.3. Worker de Cloudflare

Requisitos: cuenta gratuita de Cloudflare y Node.js instalado. Desde la carpeta
`worker/`:

```powershell
cd worker
npx wrangler login
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put ALLOWED_EMAILS
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put SESSION_SECRET
npx wrangler deploy
```

Valores de los secretos:

| Secreto | Valor |
| --- | --- |
| `GOOGLE_CLIENT_ID` | El Client ID del paso 5.1. |
| `ALLOWED_EMAILS` | Los 3 mails autorizados que acordó la agencia, separados por coma y sin espacios. Es la lista real de autorizados y no se publica en el repo. |
| `GITHUB_TOKEN` | El token fine-grained del paso 5.2. |
| `SESSION_SECRET` | Texto aleatorio largo (mínimo 32 caracteres). Por ejemplo: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |

`wrangler deploy` imprime la URL del Worker, con forma
`https://dys-medios-gestion.<tu-subdominio>.workers.dev`. Verificá que responda:

```powershell
curl https://dys-medios-gestion.<tu-subdominio>.workers.dev/api/health
# {"ok":true,"service":"dys-medios-gestion"}
```

Las variables públicas están en `worker/wrangler.toml`:

- `GITHUB_REPO = "SergioT24/dysmediagroup"`
- `GITHUB_BRANCH = "main"`
- `WORKFLOW_FILE = "deploy-pages.yml"`
- `ALLOWED_ORIGINS = "https://sergiot24.github.io,http://127.0.0.1:8765,http://localhost:8765"`

Si cambiás de repo, rama, workflow, dominio o usás un dominio propio, actualizá esos
valores y volvé a desplegar con `npx wrangler deploy`.

### 5.4. Conectar el panel con el Worker

Editá `assets/js/admin-config.js` y completá:

```js
window.DYS_ADMIN_CONFIG = {
  googleClientId: '1234567890-xxxxxxxx.apps.googleusercontent.com',
  workerUrl: 'https://dys-medios-gestion.<tu-subdominio>.workers.dev',
};
```

Hacé commit y push a `main` (o desplegá el sitio). El workflow de Pages publica el
panel en `https://sergiot24.github.io/dysmediagroup/gestion/`.

### 5.5. Probar

1. Abrí `/gestion/` en una ventana privada. Debe aparecer el botón **Sign in with
   Google** (no el modo demo).
2. Ingresá con una de las 3 cuentas autorizadas. Si la cuenta no está autorizada, el
   Worker responde 403 y el panel muestra «Esta cuenta de Google no está autorizada
   para editar Medios».
3. Hacé un cambio chico (por ejemplo un epígrafe), **Publicar cambios** y esperá 1–2
   minutos. Revisá:
   - que en GitHub aparezca un commit `Actualizar medios desde panel de gestión [skip ci]`,
   - que en **Actions** se haya ejecutado «Deploy a GitHub Pages»,
   - que el cambio se vea en el sitio.
4. Probá subir una foto: en GitHub debe quedar un `.webp` nuevo en
   `assets/img/medios/` y el HTML publicado debe referenciarlo.

---

## 6. Seguridad

- `/gestion/` no está enlazado en el menú, lleva `noindex, nofollow, noarchive` y no
  se menciona en el sitio público. **Ocultarlo no es la seguridad**: la seguridad real
  está en el Worker.
- El Worker valida el ID token de Google contra `oauth2.googleapis.com/tokeninfo`
  (emisor, audiencia = Client ID, vencimiento y `email_verified`) y recién después
  aplica la lista `ALLOWED_EMAILS`, que vive como secreto del Worker.
- La sesión que devuelve el Worker está firmada con HMAC-SHA256 usando
  `SESSION_SECRET`, dura 7 días y se guarda en `sessionStorage`. Si se saca un mail de
  `ALLOWED_EMAILS`, su sesión deja de servir inmediatamente. Cambiar
  `SESSION_SECRET` invalida todas las sesiones.
- El token de GitHub (`GITHUB_TOKEN`) y los secretos viven **solo** en Cloudflare.
  El navegador nunca los ve. `assets/js/admin-config.js` solo contiene el Client ID
  (público por diseño) y la URL del Worker.
- El Worker limita el CORS a los orígenes configurados en `ALLOWED_ORIGINS` y rechaza
  pedidos con otros orígenes.
- Antes de guardar, el Worker valida el esquema completo de `data/medios.json`:
  slugs, títulos, descripciones, tipos, rutas de imágenes dentro de
  `assets/img/medios/`, longitudes máximas y totales. No acepta rutas arbitrarias.
- Las imágenes subidas se validan como WebP real por firma binaria, con nombre seguro
  y tamaño máximo de 5 MB.
- El guardado de `data/medios.json` usa el `sha` del archivo: si otra persona publicó
  cambios mientras tanto, GitHub devuelve conflicto, el panel avisa y no pisa lo que
  hizo la otra persona. Hay que recargar el panel para partir de la versión nueva.
- `data/medios.json` y las imágenes son públicos (el sitio los necesita para
  mostrarse); lo que está protegido es la escritura.
- Si el token de GitHub se filtra, revocalo en GitHub y generá uno nuevo con
  `npx wrangler secret put GITHUB_TOKEN`.

---

## 7. Uso diario y mantenimiento

- Para editar: entrar a `/gestion/`, elegir el medio en la barra lateral, hacer los
  cambios y tocar **Publicar cambios**. El estado de la barra inferior indica si hay
  cambios sin publicar, si se está publicando o si falta ejecutar la publicación.
- **Descartar cambios** recarga los datos publicados y pierde lo no publicado.
- Las imágenes subidas que después no se publican (porque se descartó el cambio o
  falló el guardado) pueden quedar como archivos sin usar en `assets/img/medios/`; no
  se muestran en el sitio. Se pueden borrar a mano desde GitHub si molestan.
- Para editar `data/medios.json` a mano: correr `node scripts/build.mjs` antes de
  commitear para actualizar `medios.html` y `contacto.html`.
- El workflow de Pages también ejecuta `node scripts/build.mjs` en cada deploy.

### Problemas frecuentes

| Síntoma | Causa probable / solución |
| --- | --- |
| «Panel de gestión sin configurar» | `assets/js/admin-config.js` está vacío o incompleto. |
| No aparece el botón de Google | Client ID incorrecto o el origen no está autorizado en Google Cloud. |
| «Esta cuenta no está autorizada» (403) | El mail no está en `ALLOWED_EMAILS` (revisar mayúsculas/espacios; se compara en minúsculas). |
| «El panel no está configurado en el servidor» (500) | Faltan secretos en el Worker (`wrangler secret list`). |
| «No se pudo autenticar con GitHub» / error 502 | `GITHUB_TOKEN` vencido o sin permisos de Contents/Actions; revisar `GITHUB_REPO` y `GITHUB_BRANCH`. |
| «Otra persona publicó cambios…» (409) | Recargar el panel; alguien publicó antes. |
| «Cambios guardados en GitHub; falta ejecutar la publicación» | El token no tiene permiso de Actions o el workflow no existe en la rama. Corregir el permiso o ejecutar «Deploy a GitHub Pages» a mano en Actions. |
| «Este navegador no permite convertir a WebP» | Usar Chrome, Edge o Firefox actualizado. |
| La imagen no se convierte | Formato no admitido (SVG no), archivo dañado o más de 25 MB. |
| El login de Google no aparece en localhost | En local se usa el modo demo; para probar el login real cargá `admin-config.js` y usá `http://127.0.0.1:8765/gestion/` (sin `?demo=1`). |
