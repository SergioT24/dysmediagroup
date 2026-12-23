# D&S Mediagroup — Sitio web

Sitio institucional de **D&S Mediagroup**, agencia integral de medios / central de medios publicitarios en todo el país (Alejandro Tojo y Graciela Rodríguez).

## Estado

Versión inicial: estructura de carpetas y páginas base. Los datos de contacto, el logo y las fotos están **pendientes de confirmar** con los titulares (ver [`docs/pendientes.md`](docs/pendientes.md)).

## Estructura

```text
.
├── index.html                 # Inicio
├── medios.html                # Medios publicitarios
├── nosotros.html              # La agencia y sus titulares
├── contacto.html              # Contacto
├── assets/
│   ├── css/styles.css         # Estilos compartidos
│   ├── js/main.js             # Menú móvil y año del footer
│   ├── js/formulario.js       # Links de contacto según dispositivo
│   └── js/medios.js           # Pestañas por rubro
│   └── img/
│       ├── logo-ds.png        # logo HD (extraído del material de Canva)
│       ├── favicon.png
│       └── medios/            # 25 fotos WebP de los 10 rubros (ver docs/creditos.md)
├── docs/
│   ├── investigacion.md       # Datos relevados en internet
│   └── pendientes.md          # Checklist antes de publicar
└── .github/workflows/
    └── deploy-pages.yml       # Publicación automática en GitHub Pages
```

## Cómo verlo en local

No requiere instalación ni build. Abrí `index.html` en el navegador, o usá la extensión *Live Server* en VS Code.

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
