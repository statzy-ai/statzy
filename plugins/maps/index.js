/*
 * pt-map: an amount per place on a map, each place shaded by its value: the
 * countries of the world, or the regions inside a country. The shapes are data
 * files (geo/world.json here; maps of regions come from other plugins, one per
 * country), which the frame asks for only when a map is drawn.
 *
 * A map file is TopoJSON (its first object) or GeoJSON (a FeatureCollection) of
 * polygons. Each place's properties: code (how rows name it, unique), name
 * (shown), and optionally codes and names (other codes and spellings rows may
 * use). A place whose code is two capital letters is a country: it is also
 * found, and shown, by its name in the page's language.
 *
 * Country shapes (geo/world.json): Natural Earth 1:110m (public domain,
 * naturalearthdata.com), as prepared by world-atlas 2.0.2, without Antarctica
 * and with each country's ISO 3166 codes added:
 *
 *   Copyright 2013-2019 Michael Bostock
 *
 *   Permission to use, copy, modify, and/or distribute this software for any
 *   purpose with or without fee is hereby granted, provided that the above
 *   copyright notice and this permission notice appear in all copies.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 *   WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 *   MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
 *   SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 *   WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 *   ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
 *   IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
(function () {
  'use strict';

  var platform = window.platform;
  if (!platform) return;

  var TEXT = {
    en: {
      'map.kind': 'Map by country',
      'map.kindRegions': 'Map by region',
      'map.unknown': 'Not on the map: {list}.',
      'map.none': 'No country of the data is on the map: {list}. Write countries as ISO codes (ES, ESP) or by their names.',
      'map.noneRegions': 'No region of the data is on the map: {list}. Write them as the map names them, such as {example}.',
      'map.aria': '{n} countries, from {low} to {high}; the highest {top} ({value})',
      'map.ariaRegions': '{n} regions, from {low} to {high}; the highest {top} ({value})',
      'map.missing': 'Maps are not available in this frame.',
      'map.unavailable': 'The map {map} could not be loaded ({reason}).',
      'map.country': 'Country',
      'map.region': 'Region',
    },
    es: {
      'map.kind': 'Mapa por países',
      'map.kindRegions': 'Mapa por regiones',
      'map.unknown': 'No están en el mapa: {list}.',
      'map.none': 'Ningún país de los datos está en el mapa: {list}. Escribe los países como códigos ISO (ES, ESP) o por su nombre.',
      'map.noneRegions': 'Ninguna región de los datos está en el mapa: {list}. Escríbelas como las nombra el mapa, por ejemplo {example}.',
      'map.aria': '{n} países, de {low} a {high}; el más alto {top} ({value})',
      'map.ariaRegions': '{n} regiones, de {low} a {high}; la más alta {top} ({value})',
      'map.missing': 'Los mapas no están disponibles en este marco.',
      'map.unavailable': 'No se pudo cargar el mapa {map} ({reason}).',
      'map.country': 'País',
      'map.region': 'Región',
    },
    pt: {
      'map.kind': 'Mapa por países',
      'map.kindRegions': 'Mapa por regiões',
      'map.unknown': 'Não estão no mapa: {list}.',
      'map.none': 'Nenhum país dos dados está no mapa: {list}. Escreva os países como códigos ISO (BR, BRA) ou pelo nome.',
      'map.noneRegions': 'Nenhuma região dos dados está no mapa: {list}. Escreva-as como o mapa as nomeia, por exemplo {example}.',
      'map.aria': '{n} países, de {low} a {high}; o maior {top} ({value})',
      'map.ariaRegions': '{n} regiões, de {low} a {high}; a maior {top} ({value})',
      'map.missing': 'Os mapas não estão disponíveis neste quadro.',
      'map.unavailable': 'Não foi possível carregar o mapa {map} ({reason}).',
      'map.country': 'País',
      'map.region': 'Região',
    },
    fr: {
      'map.kind': 'Carte par pays',
      'map.kindRegions': 'Carte par région',
      'map.unknown': 'Absents de la carte : {list}.',
      'map.none': 'Aucun pays des données n’est sur la carte : {list}. Écrivez les pays en codes ISO (FR, FRA) ou par leur nom.',
      'map.noneRegions': 'Aucune région des données n’est sur la carte : {list}. Écrivez-les comme la carte les nomme, par exemple {example}.',
      'map.aria': '{n} pays, de {low} à {high} ; le plus élevé {top} ({value})',
      'map.ariaRegions': '{n} régions, de {low} à {high} ; la plus élevée {top} ({value})',
      'map.missing': 'Les cartes ne sont pas disponibles dans ce cadre.',
      'map.unavailable': 'Impossible de charger la carte {map} ({reason}).',
      'map.country': 'Pays',
      'map.region': 'Région',
    },
  };

  function text(ctx, key, vars) {
    // In the viewer's language (ctx.language, contract 3.2), not the one of the region numbers are written in.
    var table = TEXT[ctx.language || String(ctx.locale).split('-')[0]] || TEXT.en;
    return ctx.t(key, vars, table[key] || TEXT.en[key]);
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** A name as it is compared: no accents, no case, words apart by single spaces, in any script (Россия, 日本). */
  function norm(s) {
    return String(s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();
  }

  /** What a row's value is looked up by: its name as compared, and a number without its leading zeros (01 and 1 are one code). */
  function keyOf(value) {
    var n = norm(value);
    return /^\d+$/.test(n) ? n.replace(/^0+(?=\d)/, '') : n;
  }

  /** A place is a country when its code is two capital letters (ISO 3166): it has names in every language. */
  function isCountry(code) {
    return /^[A-Z]{2}$/.test(code);
  }

  function strings(list) {
    return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string' || typeof x === 'number'; }).map(String) : [];
  }

  /** A ring of points cut at the 180th meridian (Fiji, the tip of Russia) is put on the meridian, so it is not drawn across the whole map. */
  function unwrap(points) {
    var across = points.some(function (p, n) { return n > 0 && Math.abs(p[0] - points[n - 1][0]) > 180; });
    if (!across) return points;
    var east = points.filter(function (p) { return p[0] > 0; }).length >= points.length / 2;
    return points.map(function (p) { return east ? [p[0] > 0 ? p[0] : 180, p[1]] : [p[0] < 0 ? p[0] : -180, p[1]]; });
  }

  /** TopoJSON's first object as GeoJSON features: each arc decoded once (quantized or not), each ring joined from its arcs. */
  function fromTopology(topo) {
    var t = topo.transform;
    var arcs = (topo.arcs || []).map(function (arc) {
      if (!t) return arc.map(function (p) { return [p[0], p[1]]; });
      var x = 0;
      var y = 0;
      return arc.map(function (p) {
        x += p[0];
        y += p[1];
        return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]];
      });
    });
    function ring(indexes) {
      var points = [];
      indexes.forEach(function (i, k) {
        var arc = i >= 0 ? arcs[i] : arcs[~i].slice().reverse();
        // Each arc starts where the one before it ended.
        (k ? arc.slice(1) : arc).forEach(function (p) { points.push(p); });
      });
      return unwrap(points);
    }
    var first = topo.objects && topo.objects[Object.keys(topo.objects)[0]];
    var geometries = !first ? [] : first.type === 'GeometryCollection' ? first.geometries || [] : [first];
    return geometries
      .filter(function (g) { return g && (g.type === 'Polygon' || g.type === 'MultiPolygon'); })
      .map(function (g) {
        var coordinates = g.type === 'Polygon' ? g.arcs.map(ring) : g.arcs.map(function (polygon) { return polygon.map(ring); });
        return { properties: g.properties || {}, geometry: { type: g.type, coordinates: coordinates } };
      });
  }

  /** The places of a map file, TopoJSON or GeoJSON, as GeoJSON features. */
  function featuresOf(file) {
    if (file && file.type === 'Topology') return fromTopology(file);
    if (file && file.type === 'FeatureCollection' && Array.isArray(file.features)) {
      return file.features.filter(function (f) { return f && f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'); });
    }
    return [];
  }

  function visitPoints(coordinates, visit) {
    if (typeof coordinates[0] === 'number') return visit(coordinates);
    coordinates.forEach(function (c) { visitPoints(c, visit); });
  }

  /** The longitudes and latitudes some places cover: [west, east, south, north], or null. */
  function extentOf(features) {
    var e = [Infinity, -Infinity, Infinity, -Infinity];
    features.forEach(function (f) {
      visitPoints(f.geometry.coordinates, function (p) {
        if (p[0] < e[0]) e[0] = p[0];
        if (p[0] > e[1]) e[1] = p[0];
        if (p[1] < e[2]) e[2] = p[1];
        if (p[1] > e[3]) e[3] = p[1];
      });
    });
    return e[0] > e[1] ? null : e;
  }

  /** Maps ready to draw, by their name: registered with the chart library once per frame. */
  var maps = new Map();

  function prepared(echarts, name, file) {
    var hit = maps.get(name);
    if (hit) return hit;
    var features = [];
    var seen = new Set();
    featuresOf(file).forEach(function (f) {
      var p = f.properties || {};
      var code = p.code !== undefined && p.code !== null && p.code !== '' ? String(p.code) : p.name ? String(p.name) : '';
      if (!code || seen.has(code)) return;
      seen.add(code);
      features.push({
        type: 'Feature',
        // The chart library knows a place by its name: here, its code.
        properties: { name: code, label: p.name ? String(p.name) : code, codes: strings(p.codes), names: strings(p.names) },
        geometry: f.geometry,
      });
    });
    hit = {
      id: 'pt-map:' + name,
      features: features,
      extent: extentOf(features),
      countries: features.filter(function (f) { return isCountry(f.properties.name); }).length > features.length / 2,
      lookups: new Map(),
    };
    if (features.length) echarts.registerMap(hit.id, { type: 'FeatureCollection', features: features });
    maps.set(name, hit);
    return hit;
  }

  var LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'it'];

  /**
   * How places are found from what a column says: codes first (the map's, and its other codes), then names (its
   * own and its other spellings, and a country's in the page's language and a few others).
   */
  function lookupFor(map, locale) {
    var hit = map.lookups.get(locale);
    if (hit) return hit;
    var index = new Map();
    var add = function (value, code) {
      var k = keyOf(value);
      if (k && !index.has(k)) index.set(k, code);
    };
    map.features.forEach(function (f) {
      add(f.properties.name, f.properties.name);
      f.properties.codes.forEach(function (c) { add(c, f.properties.name); });
    });
    map.features.forEach(function (f) {
      add(f.properties.label, f.properties.name);
      f.properties.names.forEach(function (n) { add(n, f.properties.name); });
    });
    var namers = [locale].concat(LANGUAGES).map(function (l) {
      try {
        return new Intl.DisplayNames([l], { type: 'region' });
      } catch (err) {
        return null;
      }
    });
    map.features.forEach(function (f) {
      var code = f.properties.name;
      if (isCountry(code)) namers.forEach(function (namer) { if (namer) add(namer.of(code) || '', code); });
    });
    var shown;
    try {
      shown = new Intl.DisplayNames([locale], { type: 'region' });
    } catch (err) {
      shown = null;
    }
    var names = new Map(map.features.map(function (f) {
      var code = f.properties.name;
      var local = isCountry(code) && shown ? shown.of(code) : null;
      return [code, local && local !== code ? local : f.properties.label];
    }));
    hit = { find: function (value) { return index.get(keyOf(value)); }, nameOf: function (key) { return names.get(key) || key; } };
    map.lookups.set(locale, hit);
    return hit;
  }

  /** The longitudes and latitudes the places with data cover, with some room around, inside the map's own. */
  function boundsOf(map, keys) {
    var e = extentOf(map.features.filter(function (f) { return keys.has(f.properties.name); }));
    var all = map.extent;
    if (!e || !all) return null;
    // Room in proportion to what is framed, and at least a little of the whole map's (4° of the world's 360°).
    var least = Math.max(all[1] - all[0], all[3] - all[2]) * 0.011;
    var padX = Math.max((e[1] - e[0]) * 0.08, least);
    var padY = Math.max((e[3] - e[2]) * 0.08, least);
    return [
      [Math.max(all[0] - least, -180, e[0] - padX), Math.min(all[3] + least, 85, e[3] + padY)],
      [Math.min(all[1] + least, 180, e[1] + padX), Math.max(all[2] - least, -60, e[2] - padY)],
    ];
  }

  /**
   * Where the map goes in its box, keeping its shape: as large as the box allows above the scale, centred. A map of
   * countries keeps the chart library's usual proportion; a map of regions the true one at its latitude.
   */
  function placement(host, map, bounds) {
    var w = bounds ? [bounds[0][0], bounds[1][0], bounds[1][1], bounds[0][1]] : map.extent;
    var aspectScale = map.countries ? 0.75 : Math.max(0.5, Math.cos((((w[2] + w[3]) / 2) * Math.PI) / 180));
    var aspect = ((w[1] - w[0]) / Math.max(1e-6, w[3] - w[2])) * aspectScale;
    return function () {
      var width = host.clientWidth;
      var room = { w: Math.max(40, width - 16), h: Math.max(40, host.clientHeight - 48) };
      var fit = Math.min(room.w, room.h * aspect);
      return { layoutCenter: [width / 2, 8 + room.h / 2], layoutSize: Math.max(fit, fit / aspect), aspectScale: aspectScale };
    };
  }

  function axisFormat(ctx, format) {
    var keep = /^(pct|ratio|money0?|eur|usd)(:|$)/.test(format || '');
    var axis = keep ? (format || '').replace(/^money(?=:|$)/, 'money0').replace(/^eur$/, 'eur0') : 'compact';
    return function (v) { return ctx.format(v, axis); };
  }

  /**
   * The map's numbers for those who cannot use a drawing, as the core charts give them: a link under it that shows
   * them as a table, and the map focusable, its places one by one with the arrow keys (the tooltip follows).
   * order: the indexes of the places in the map's data, largest first.
   */
  function dataView(ctx, chart, host, data, order, nameOf, format, placeWord) {
    var bar = document.createElement('div');
    bar.className = 'pt-data-view';
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pt-link';
    var box = document.createElement('div');
    box.className = 'pt-data-table';
    box.id = 'pt-map-data-' + ++viewIds;
    box.hidden = true;
    toggle.setAttribute('aria-controls', box.id);
    bar.appendChild(toggle);
    host.insertAdjacentElement('afterend', bar);
    bar.insertAdjacentElement('afterend', box);
    var open = false;
    var label = function () {
      toggle.textContent = ctx.t(open ? 'chart.hideTable' : 'chart.showTable');
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', function () {
      open = !open;
      label();
      box.hidden = !open;
      box.textContent = '';
      if (!open) return;
      var table = document.createElement('table');
      table.className = 'pt-table';
      var caption = document.createElement('caption');
      caption.className = 'pt-sr-only';
      caption.textContent = ctx.attr('title') || placeWord.kind;
      table.appendChild(caption);
      var head = document.createElement('tr');
      [placeWord.column, ctx.attr('label') || ctx.attr('value')].forEach(function (t, i) {
        var th = document.createElement('th');
        th.scope = 'col';
        th.textContent = t;
        if (i) th.className = 'num';
        head.appendChild(th);
      });
      var thead = document.createElement('thead');
      thead.appendChild(head);
      table.appendChild(thead);
      var body = document.createElement('tbody');
      order.forEach(function (i) {
        var tr = document.createElement('tr');
        var th = document.createElement('th');
        th.scope = 'row';
        th.textContent = nameOf(data[i].name);
        var td = document.createElement('td');
        td.className = 'num';
        td.textContent = ctx.format(data[i].value, format, data[i].rows);
        tr.appendChild(th);
        tr.appendChild(td);
        body.appendChild(tr);
      });
      table.appendChild(body);
      box.appendChild(table);
    });
    label();
    var at = -1;
    host.tabIndex = 0;
    host.addEventListener('keydown', function (e) {
      var n = order.length;
      if (e.key === 'Escape') {
        at = -1;
        chart.dispatchAction({ type: 'hideTip' });
        return;
      }
      var next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(n - 1, at + 1)
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(0, at < 0 ? 0 : at - 1)
        : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
      if (next === null || !n) return;
      e.preventDefault();
      at = next;
      chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: order[at] });
    });
    host.addEventListener('blur', function () { chart.dispatchAction({ type: 'hideTip' }); });
  }

  var viewIds = 0;

  /** The map drawn in host, once its file arrived; returns its cleanup, or nothing when it says why it cannot. */
  function draw(ctx, echarts, name, map, table, host, format) {
    var regionCol = ctx.attr('region');
    var valueCol = ctx.attr('value');
    var agg = ctx.attr('aggregate') || 'sum';
    var title = ctx.attr('title');
    if (!map.features.length) return ctx.showError(text(ctx, 'map.unavailable', { map: name, reason: 'no places in it' }));
    var words = map.countries
      ? { kind: text(ctx, 'map.kind'), column: text(ctx, 'map.country'), aria: 'map.aria' }
      : { kind: text(ctx, 'map.kindRegions'), column: text(ctx, 'map.region'), aria: 'map.ariaRegions' };
    // A country's name in the viewer's language (ctx.language, contract 3.2).
    var places = lookupFor(map, ctx.language || ctx.locale);
    var groups = new Map();
    var unknown = [];
    table.rows.forEach(function (r) {
      var raw = r[regionCol];
      if (raw === null || raw === undefined || raw === '') return;
      var key = places.find(raw);
      if (!key) {
        if (unknown.indexOf(String(raw)) < 0) unknown.push(String(raw));
        return;
      }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    });
    var listOf = function (names) { return names.slice(0, 8).join(', ') + (names.length > 8 ? '…' : ''); };
    if (!groups.size) {
      if (map.countries) return ctx.showError(text(ctx, 'map.none', { list: listOf(unknown) || '–' }));
      var example = map.features.slice(0, 2).map(function (f) { return f.properties.name === f.properties.label ? f.properties.name : f.properties.name + ' (' + f.properties.label + ')'; }).join(', ');
      return ctx.showError(text(ctx, 'map.noneRegions', { list: listOf(unknown) || '–', example: example }));
    }
    var data = [];
    var low = Infinity;
    var high = -Infinity;
    groups.forEach(function (rows, key) {
      var v = ctx.toNumber(ctx.aggregate(rows.map(function (r) { return r[valueCol]; }), agg));
      if (v === null) return;
      data.push({ name: key, value: v, rows: rows });
      if (v < low) low = v;
      if (v > high) high = v;
    });
    // Places found, but none with a number: nothing to shade.
    if (!data.length) {
      host.remove();
      var none = document.createElement('div');
      none.className = 'pt-empty';
      none.textContent = ctx.t('data.empty');
      ctx.el.appendChild(none);
      return;
    }
    var c = ctx.theme.color;
    // Values that cross zero get a scale from the signal colour to the accent, even around zero.
    var span = Math.max(-low, high);
    var scale = low < 0 && high > 0 ? { min: -span, max: span, colors: [c.bad, c.surface, c.accent] } : { min: low, max: high > low ? high : low + 1, colors: [c.accentSoft, c.accent] };
    host.setAttribute('role', 'img');
    var chart = echarts.init(host, null, { renderer: 'svg' });
    var focus = ctx.attr('focus');
    var bounds = focus === 'all' || focus === 'world' ? null : boundsOf(map, new Set(data.map(function (d) { return d.name; })));
    var place = placement(host, map, bounds);
    ctx.onResize(function () {
      chart.resize();
      chart.setOption({ series: [place()] });
    });
    var fmt = axisFormat(ctx, format);
    var at = place();
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: ctx.theme.font, color: c.muted, fontSize: 12 },
      tooltip: {
        trigger: 'item',
        backgroundColor: c.surface,
        borderColor: c.line,
        borderWidth: 1,
        padding: [8, 10],
        textStyle: { color: c.ink, fontFamily: ctx.theme.font, fontSize: 12 },
        extraCssText: 'border-radius:6px;box-shadow:0 6px 20px rgba(0,0,0,.14);',
        formatter: function (p) {
          var shown = esc(places.nameOf(p.name));
          return p.data ? shown + '<br><strong>' + esc(ctx.format(p.data.value, format, p.data.rows)) + '</strong>' : shown;
        },
      },
      visualMap: {
        type: 'continuous',
        min: scale.min,
        max: scale.max,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 0,
        itemWidth: 10,
        itemHeight: 140,
        inRange: { color: scale.colors },
        text: [fmt(scale.max), fmt(scale.min)],
        textStyle: { color: c.muted, fontSize: 11 },
        formatter: function (v) { return fmt(v); },
      },
      series: [
        {
          type: 'map',
          map: map.id,
          roam: false,
          boundingCoords: bounds || undefined,
          layoutCenter: at.layoutCenter,
          layoutSize: at.layoutSize,
          aspectScale: at.aspectScale,
          data: data,
          label: { show: false },
          selectedMode: false,
          itemStyle: { areaColor: c.sunken, borderColor: c.surface, borderWidth: 0.6 },
          emphasis: { label: { show: false }, itemStyle: { borderColor: c.ink, borderWidth: 1 } },
        },
      ],
    });
    var top = data.reduce(function (a, b) { return b.value > a.value ? b : a; }, data[0]);
    host.setAttribute(
      'aria-label',
      words.kind + (title ? ': ' + title : '') + '. ' + text(ctx, words.aria, {
        n: ctx.format(data.length, 'int'),
        low: ctx.format(low, format),
        high: ctx.format(high, format),
        top: top ? places.nameOf(top.name) : '–',
        value: top ? ctx.format(top.value, format) : '–',
      }) + '.',
    );
    if (ctx.mark) ctx.mark(host, { label: title || words.kind });
    var order = data.map(function (_, i) { return i; }).sort(function (a, b) { return data[b].value - data[a].value; });
    dataView(ctx, chart, host, data, order, function (key) { return places.nameOf(key); }, format, words);
    if (unknown.length) {
      var note = document.createElement('div');
      note.className = 'pt-chart-note';
      note.textContent = text(ctx, 'map.unknown', { list: listOf(unknown) });
      ctx.el.appendChild(note);
    }
    return function () { chart.dispose(); };
  }

  platform.defineComponent('pt-map', {
    charts: true,
    // While its data is on the way, the room the map takes (contract 3.2).
    skeleton: { height: 360 },
    render: function (ctx) {
      var echarts = ctx.libs.echarts;
      var table = ctx.data();
      var format = ctx.attr('format');
      var title = ctx.attr('title');
      var name = ctx.attr('map') || 'world';
      if (title) {
        var h = document.createElement('div');
        h.className = 'pt-component-title';
        h.textContent = title;
        ctx.el.appendChild(h);
      }
      // A frame of an older platform hands over no files.
      if (!echarts || !echarts.registerMap || typeof ctx.file !== 'function') return ctx.showError(text(ctx, 'map.missing'));
      if (!table.rows.length) {
        var empty = document.createElement('div');
        empty.className = 'pt-empty';
        empty.textContent = ctx.t('data.empty');
        ctx.el.appendChild(empty);
        return;
      }
      if (ctx.resolveFormat) format = ctx.resolveFormat(format, table.rows);
      if (format === null) {
        var mixed = document.createElement('div');
        mixed.className = 'pt-notice';
        mixed.setAttribute('role', 'note');
        mixed.textContent = ctx.t('money.mixedChart');
        ctx.el.appendChild(mixed);
        return;
      }
      var host = document.createElement('div');
      host.className = 'pt-chart';
      host.style.height = ctx.number('height', 360) + 'px';
      // While its shapes arrive (the first map of the frame), the room it will take.
      var waiting = document.createElement('span');
      waiting.className = 'pt-skel pt-skel-area';
      waiting.style.display = 'block';
      waiting.style.height = '100%';
      host.appendChild(waiting);
      ctx.el.appendChild(host);
      return ctx.file(name).then(
        function (file) {
          if (ctx.signal && ctx.signal.aborted) return;
          host.textContent = '';
          return draw(ctx, echarts, name, prepared(echarts, name, file), table, host, format);
        },
        function (err) {
          if (ctx.signal && ctx.signal.aborted) return;
          ctx.showError(text(ctx, 'map.unavailable', { map: name, reason: err && err.message ? err.message : String(err) }));
        },
      );
    },
  });
})();
