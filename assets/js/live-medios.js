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

  function mediaButtons(images) {
    return (images || []).map(function (image) {
      var src = assetUrl(image.src);
      var alt = esc(image.alt || image.epigrafe);
      var caption = esc(image.epigrafe);
      return '          <button type="button" class="foto" data-src="' + esc(src) +
        '" data-caption="' + caption + '">' +
        '<img src="' + esc(src) + '" alt="' + alt + '" loading="lazy" decoding="async" />' +
        '</button>';
    }).join('\n');
  }

  function renderMedium(medium, index) {
    var mediumId = 'panel-' + medium.slug;
    var tabId = 'tab-' + medium.slug;
    var panel;

    if (medium.tipo === 'ciudades') {
      var cities = medium.ciudades || [];
      var tabs = cities.map(function (city, cityIndex) {
        var id = medium.slug + '-' + city.slug;
        return '            <button type="button" class="subtab" role="tab" id="tab-' + id +
          '" aria-controls="panel-' + id + '" aria-selected="' + (cityIndex === 0) +
          '" tabindex="' + (cityIndex === 0 ? 0 : -1) + '">' + esc(city.nombre) + '</button>';
      }).join('\n');
      var panels = cities.map(function (city, cityIndex) {
        var id = medium.slug + '-' + city.slug;
        var proposal = encURIComponent(medium.titulo + ' - ' + city.nombre);
        return '          <div class="subtabpanel" role="tabpanel" id="panel-' + id +
          '" aria-labelledby="tab-' + id + '"' + (cityIndex === 0 ? '' : ' hidden') + '>' +
          '<h3>' + esc(city.nombre) + '</h3>' +
          (city.descripcion ? '<p>' + esc(city.descripcion) + '</p>' : '') +
          '<div class="galeria">\n' + mediaButtons(city.imagenes) + '\n          </div>' +
          '<a class="btn btn-primary" href="contacto.html?medio=' + proposal +
          '">Solicitar propuesta</a></div>';
      }).join('\n');
      panel = '        <div class="tabpanel" role="tabpanel" id="' + mediumId +
        '" aria-labelledby="' + tabId + '"' + (index === 0 ? '' : ' hidden') + '>' +
        '<h2>' + esc(medium.titulo) + '</h2>' +
        (medium.descripcion ? '<p>' + esc(medium.descripcion) + '</p>' : '') +
        '<div class="subtabs" role="tablist" aria-label="Ciudades de ' + esc(medium.titulo) + '">' +
        tabs + '</div>\n' + panels + '</div>';
    } else if (medium.tipo === 'secciones') {
      var sections = medium.secciones || [];
      var sectionTabs = sections.map(function (section, sectionIndex) {
        var id = medium.slug + '-' + section.slug;
        return '            <button type="button" class="subtab" role="tab" id="tab-' + id +
          '" aria-controls="panel-' + id + '" aria-selected="' + (sectionIndex === 0) +
          '" tabindex="' + (sectionIndex === 0 ? 0 : -1) + '">' + esc(section.nombre) + '</button>';
      }).join('\n');
      var sectionPanels = sections.map(function (section, sectionIndex) {
        var id = medium.slug + '-' + section.slug;
        var proposal = encodeURIComponent(medium.titulo + ' - ' + section.nombre);
        return '          <div class="subtabpanel" role="tabpanel" id="panel-' + id +
          '" aria-labelledby="tab-' + id + '"' + (sectionIndex === 0 ? '' : ' hidden') + '>' +
          '<h3>' + esc(section.nombre) + '</h3>' +
          (section.descripcion ? '<p>' + esc(section.descripcion) + '</p>' : '') +
          '<div class="galeria">\n' + mediaButtons(section.imagenes) + '\n          </div>' +
          '<a class="btn btn-primary" href="contacto.html?medio=' + proposal +
          '">Solicitar propuesta</a></div>';
      }).join('\n');
      panel = '        <div class="tabpanel" role="tabpanel" id="' + mediumId +
        '" aria-labelledby="' + tabId + '"' + (index === 0 ? '' : ' hidden') + '>' +
        '<h2>' + esc(medium.titulo) + '</h2>' +
        (medium.descripcion ? '<p>' + esc(medium.descripcion) + '</p>' : '') +
        '<div class="subtabs" role="tablist" aria-label="Títulos internos de ' + esc(medium.titulo) + '">' +
        sectionTabs + '</div>\n' + sectionPanels + '</div>';
    } else {
      var galleryClass = medium.tipo === 'logos' ? 'logos-medios' : 'galeria';
      var items = (medium.imagenes || []).map(function (image) {
        var src = assetUrl(image.src);
        if (medium.tipo === 'logos') {
          return '          <figure class="logo-medio"><img src="' + esc(src) + '" alt="' +
            esc(image.alt || image.epigrafe) + '" loading="lazy" decoding="async" />' +
            '<figcaption>' + esc(image.epigrafe || image.alt) + '</figcaption></figure>';
        }
        return '          <button type="button" class="foto" data-src="' + esc(src) +
          '" data-caption="' + esc(image.epigrafe) + '">' +
          '<img src="' + esc(src) + '" alt="' + esc(image.alt || image.epigrafe) +
          '" loading="lazy" decoding="async" /></button>';
      }).join('\n');
      panel = '        <div class="tabpanel" role="tabpanel" id="' + mediumId +
        '" aria-labelledby="' + tabId + '"' + (index === 0 ? '' : ' hidden') + '>' +
        '<h2>' + esc(medium.titulo) + '</h2>' +
        (medium.descripcion ? '<p>' + esc(medium.descripcion) + '</p>' : '') +
        '<div class="' + galleryClass + '">\n' + items + '\n          </div>' +
        '<a class="btn btn-primary" href="contacto.html?medio=' +
        encodeURIComponent(medium.titulo) + '">Solicitar propuesta</a></div>';
    }
    return panel;
  }

  function encURIComponent(value) {
    return encodeURIComponent(value);
  }

  function bindTabs() {
    var tablists = Array.from(document.querySelectorAll('[role="tablist"]'));
    tablists.forEach(function (tablist) {
      var tabs = Array.from(tablist.querySelectorAll(':scope > [role="tab"]'));
      tabs.forEach(function (tab, index) {
        tab.onclick = function () {
          tabs.forEach(function (item) {
            var selected = item === tab;
            item.setAttribute('aria-selected', String(selected));
            item.tabIndex = selected ? 0 : -1;
            var panel = document.getElementById(item.getAttribute('aria-controls'));
            if (panel) panel.hidden = !selected;
          });
        };
        tab.onkeydown = function (event) {
          var target = null;
          if (event.key === 'ArrowRight') target = (index + 1) % tabs.length;
          if (event.key === 'ArrowLeft') target = (index - 1 + tabs.length) % tabs.length;
          if (event.key === 'Home') target = 0;
          if (event.key === 'End') target = tabs.length - 1;
          if (target !== null) {
            event.preventDefault();
            tabs[target].focus();
            tabs[target].click();
          }
        };
      });
    });

    var hash = decodeURIComponent(location.hash.slice(1));
    if (hash) {
      var tab = document.getElementById('tab-' + hash);
      if (tab) tab.click();
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    fetch(API, { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('No se pudieron cargar los medios');
        return response.json();
      })
      .then(function (result) {
        var rubros = result.data && result.data.rubros;
        if (!Array.isArray(rubros) || !rubros.length) return;
        var tabs = rubros.map(function (medium, index) {
          return '          <button type="button" class="tab" role="tab" id="tab-' + medium.slug +
            '" aria-controls="panel-' + medium.slug + '" aria-selected="' + (index === 0) +
            '" tabindex="' + (index === 0 ? 0 : -1) + '">' + esc(medium.titulo) + '</button>';
        }).join('\n');
        var panels = rubros.map(renderMedium).join('\n');
        var tabsNode = document.querySelector('.tabs');
        var container = tabsNode && tabsNode.parentElement;
        if (!container) return;
        var oldPanels = container.querySelectorAll(':scope > .tabpanel');
        oldPanels.forEach(function (panel) { panel.remove(); });
        tabsNode.innerHTML = tabs;
        container.insertAdjacentHTML('beforeend', '\n' + panels);
        bindTabs();
      })
      .catch(function (error) {
        console.warn(error.message);
      });
  });
})();
