(function () {
  'use strict';

  var API = 'https://dys-medios-gestion.dysmediagroupedition.workers.dev/api/public-medios';
  var ASSETS = 'https://dys-medios-gestion.dysmediagroupedition.workers.dev';

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function assetUrl(src) {
    return ASSETS + '/' + String(src || '').replace(/^\/+/, '');
  }

  function coverFor(medium) {
    if (medium.tipo === 'secciones') {
      var section = (medium.secciones || []).find(function (item) { return item.imagenes && item.imagenes.length; });
      if (section) return section.imagenes[0];
    }
    if (medium.tipo === 'ciudades') {
      var city = (medium.ciudades || []).find(function (item) { return item.imagenes && item.imagenes.length; });
      if (city) return city.imagenes[0];
    }
    return (medium.imagenes || []).find(function (image) { return image.src; }) || null;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var grid = document.querySelector('.medios-grid');
    if (!grid) return;

    fetch(API, { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('No se pudieron cargar los medios');
        return response.json();
      })
      .then(function (result) {
        var rubros = result.data && result.data.rubros;
        if (!Array.isArray(rubros) || !rubros.length) return;

        var html = rubros.map(function (medium) {
          var cover = coverFor(medium);
          var imgSrc = cover ? assetUrl(cover.src) : '';
          var alt = cover ? (cover.alt || cover.epigrafe || medium.titulo) : medium.titulo;
          return '<a class="medio-card" href="medios.html#' + esc(medium.slug) + '">' +
            '<div class="medio-card-img">' +
            (imgSrc ? '<img src="' + esc(imgSrc) + '" alt="' + esc(alt) + '" loading="lazy" />' : '') +
            '</div>' +
            '<div class="medio-card-body">' +
            '<h3>' + esc(medium.titulo) + '</h3>' +
            '<p>' + esc(medium.descripcion || '') + '</p>' +
            '</div></a>';
        }).join('\n');

        grid.innerHTML = html;
      })
      .catch(function (error) {
        console.warn(error.message);
      });
  });
})();
