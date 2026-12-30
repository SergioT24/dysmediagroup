# D&S Mediagroup — Sitio web

Sitio institucional de **D&S Mediagroup**, agencia integral de medios / central de medios publicitarios en todo el país (Alejandro Tojo y Graciela Rodríguez).

## Estado

Versión inicial: estructura de carpetas y páginas base. Los datos de contacto, el logo y las fotos están **pendientes de confirmar** con los titulares (ver [`docs/pendientes.md`](docs/pendientes.md)).

## Estructura

```text
.
├── index.html                 # Inicio
├── medios.html                # Medios publicitarios (generado desde data/medios.json)
├── nosotros.html              # La agencia y sus titulares
├── contacto.html              # Contacto (opciones de medios generadas por build.mjs)
├── data/
│   └── medios.json            # Datos editables de medios, ciudades e imágenes
├── scripts/
│   └── build.mjs              # Regenera medios.html y las opciones de contacto.html
├── gestion/                   # Panel oculto de gestión de Medios (no enlazado en el menú)
├── worker/                    # Cloudflare Worker del panel (login Google + publicación)
├── assets/
│   ├── css/styles.css         # Estilos compartidos
│   ├── css/admin.css          # Estilos del panel de gestión
│   ├── js/main.js             # Menú móvil y año del footer
│   ├── js/formulario.js       # Links de contacto según dispositivo
│   ├── js/medios.js           # Pestañas por rubro y enlaces directos por hash
│   ├── js/admin.js            # Editor de medios (conversión a WebP incluida)
│   ├── js/admin-config.js     # Client ID de Google y URL del Worker
│   └── img/
│       ├── logo-ds.png        # logo HD (extraído del material de Canva)
│       ├── favicon.png
│       └── medios/            # Fotos y logos de los rubros (ver docs/creditos.md)
├── docs/
│   ├── investigacion.md       # Datos relevados en internet
│   ├── panel-medios.md        # Guía del panel de gestión y su activación
│   └── pendientes.md          # Checklist antes de publicar
└── .github/workflows/
    └── deploy-pages.yml       # Build + publicación automática en GitHub Pages
```

## Cómo verlo en local

No requiere instalación para ver el sitio: abrí `index.html` en el navegador, o usá la extensión *Live Server* en VS Code (o `python .vscode\preview-server.py --ensure` y entrá a `http://127.0.0.1:8765/`).

Para editar medios:

- **Panel de gestión (modo demo local):** `http://127.0.0.1:8765/gestion/` (ver [`docs/panel-medios.md`](docs/panel-medios.md)).
- **A mano:** editá `data/medios.json` y ejecutá `node scripts/build.mjs` para regenerar `medios.html` y la lista de medios de `contacto.html`. El workflow de Pages también lo hace al publicar.

## Cómo publicarlo

El workflow de GitHub Pages publica automáticamente la rama `main` cuando se hace `git push`:

1. En GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Hacer push a `main`.
3. La URL queda en `https://sergiot24.github.io/dysmediagroup/` (o el dominio propio que se configure más adelante).
4. GitHub Pages ya está activado con *Source: GitHub Actions*, así que cada push a `main` republica el sitio automáticamente.

## PENDIENTE

- Confirmar teléfonos, email y WhatsApp vigentes.
- Obtener logo oficial y fotos de Alejandro y Graciela.
- Definir dominio final (`dysmediagroup.com.ar` u otro). Ver `docs/pendientes.md`.
