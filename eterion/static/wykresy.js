'use strict';
// Okienko z wykresami ostatniej doby: pogoda i telemetria jednej stacji. Rysuje samo, w SVG, bez bibliotek.
window.Wykresy = function (app) {
  var $ = Pomoc.$, el = Pomoc.el;
  var dialog = $('charts-dialog'), box = $('charts'), note = $('charts-note'), asked = 0;
  var titles = { weather: 'Historia pogody', telemetry: 'Telemetria' };
  var WEATHER = [
    { title: 'Temperatura', unit: '°C', series: [['temperature']] },
    { title: 'Wilgotność', unit: '%', series: [['humidity']] },
    { title: 'Ciśnienie', unit: 'hPa', series: [['pressure']] },
    { title: 'Wiatr', unit: 'm/s', series: [['wind_speed', 'wiatr'], ['wind_gust', 'porywy']] },
    { title: 'Deszcz w ostatniej godzinie', unit: 'mm', series: [['rain_1h']] }
  ];
  var HEIGHT = 130, LEFT = 40, RIGHT = 6, TOP = 8, BOTTOM = 18, GAP = 7200;  // dłuższa przerwa przerywa linię

  function num(v) { return String(Math.round(v * 100) / 100).replace('.', ','); }
  function hour(ts) { return app.stamp(ts).slice(0, -3); }
  function draw(parent, name, attrs, text) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', name);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text !== undefined) node.textContent = text;
    return parent.appendChild(node);
  }

  // `series`: [{ name, points: [[czas, wartość], …] od najstarszych }]
  function chart(title, unit, series) {
    var card = box.appendChild(el('div')), head = card.appendChild(el('h3', '', title)), value = head.appendChild(el('span'));
    if (series.length > 1) {
      var legend = card.appendChild(el('div', 'legenda'));
      series.forEach(function (s, i) {
        var item = legend.appendChild(el('span'));
        item.appendChild(el('i')).style.background = 'var(--seria' + (i + 1) + ')';
        item.appendChild(document.createTextNode(s.name));
      });
    }
    var svg = draw(card, 'svg', { height: HEIGHT, role: 'img', 'aria-label': title });
    var all = series.reduce(function (out, s) { return out.concat(s.points); }, []);
    var times = all.map(function (p) { return p[0]; }), values = all.map(function (p) { return p[1]; });
    var from = Math.min.apply(Math, times), to = Math.max.apply(Math, times);
    var low = Math.min.apply(Math, values), high = Math.max.apply(Math, values);
    if (high - low < 1) { low -= 0.5; high += 0.5; }
    var width = Math.max(200, Math.round(svg.getBoundingClientRect().width));
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + HEIGHT);  // pasek przewijania, który wyjdzie po narysowaniu, ścieśnia, a nie ucina
    function x(ts) { return to === from ? (LEFT + width - RIGHT) / 2 : LEFT + (ts - from) / (to - from) * (width - LEFT - RIGHT); }
    function y(v) { return TOP + (high - v) / (high - low) * (HEIGHT - TOP - BOTTOM); }
    [high, (high + low) / 2, low].forEach(function (v) {
      draw(svg, 'line', { 'class': 'siatka', x1: LEFT, x2: width - RIGHT, y1: y(v), y2: y(v) });
      draw(svg, 'text', { x: LEFT - 5, y: y(v) + 4, 'text-anchor': 'end' }, num(Math.round(v * 10) / 10));
    });
    draw(svg, 'text', { x: LEFT, y: HEIGHT - 4 }, hour(from));
    if (to !== from) draw(svg, 'text', { x: width - RIGHT, y: HEIGHT - 4, 'text-anchor': 'end' }, hour(to));
    var mark = draw(svg, 'line', { 'class': 'celownik-czasu', y1: TOP, y2: HEIGHT - BOTTOM, visibility: 'hidden' });
    series.forEach(function (s, i) {
      var color = 'var(--seria' + (i + 1) + ')', last = 0, path = '';
      s.points.forEach(function (p) {
        path += (p[0] - last > GAP ? 'M' : 'L') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1);
        last = p[0];
      });
      draw(svg, 'path', { 'class': 'linia', d: path, style: 'stroke: ' + color });
      // samotny punkt (przed i po przerwa) nie ma linii, więc dostaje kropkę; ostatni zawsze
      s.points.forEach(function (p, at) {
        var alone = (!at || p[0] - s.points[at - 1][0] > GAP) && (at === s.points.length - 1 || s.points[at + 1][0] - p[0] > GAP);
        if (alone || at === s.points.length - 1) draw(svg, 'circle', { 'class': 'punkt', cx: x(p[0]), cy: y(p[1]), r: 4, style: 'fill: ' + color });
      });
    });
    function read(ts) {
      value.textContent = (ts === undefined ? '' : hour(ts) + ' · ') + series.map(function (s) {
        var p = ts === undefined ? s.points[s.points.length - 1] : s.points.filter(function (q) { return q[0] === ts; })[0];
        return p ? num(p[1]) : '–';
      }).join(' / ') + (unit ? ' ' + unit : '');
      mark.setAttribute('visibility', ts === undefined ? 'hidden' : 'visible');
      if (ts !== undefined) { mark.setAttribute('x1', x(ts)); mark.setAttribute('x2', x(ts)); }
    }
    function point(e) {
      var rect = svg.getBoundingClientRect(), at = ((e.touches ? e.touches[0] : e).clientX - rect.left) * width / rect.width;
      read(times.reduce(function (best, ts) { return Math.abs(x(ts) - at) < Math.abs(x(best) - at) ? ts : best; }));
    }
    svg.addEventListener('mousemove', point);
    svg.addEventListener('touchstart', point, { passive: true });
    svg.addEventListener('touchmove', point, { passive: true });
    svg.addEventListener('mouseleave', function () { read(); });
    read();
  }

  // raporty przychodzą od najnowszych; `get` wyjmuje z raportu liczbę albo undefined
  function points(reports, get) {
    var out = [];
    reports.forEach(function (r) {
      var v = get(r[1]);
      if (typeof v === 'number' && isFinite(v)) out.unshift([r[0], v]);
    });
    return out;
  }
  function weather(reports) {
    WEATHER.forEach(function (c) {
      var series = c.series.map(function (s) {
        return { name: s[1] && Jezyk.t(s[1]), points: points(reports, function (w) { return w[s[0]]; }) };
      }).filter(function (s) { return s.points.length; });
      if (series.length) chart(Jezyk.t(c.title), c.unit, series);
    });
  }
  function telemetry(reports, def) {
    var read = reports.map(function (r) { return [r[0], app.channels(r[1], def)]; });
    var kinds = Object.create(null);
    read.forEach(function (r) { r[1].forEach(function (c) { kinds[c.key] = kinds[c.key] || c; }); });
    Object.keys(kinds).sort().forEach(function (key) {
      var c = kinds[key];
      var series = points(read, function (list) {
        var found = list.filter(function (one) { return one.key === c.key; })[0];
        return found && found.value;
      });
      if (series.length) chart(c.name, c.unit, [{ points: series }]);
    });
  }

  function close() {
    asked++;
    dialog.hidden = true;
    box.textContent = '';
  }
  function open(name, kind) {
    var now = ++asked;
    $('charts-title').textContent = Jezyk.t(titles[kind]) + ': ' + name;
    box.textContent = '';
    box.appendChild(Pomoc.spin(Jezyk.t('Doładowywanie...')));
    note.textContent = '';
    dialog.hidden = false;
    dialog.firstElementChild.focus();
    app.api('/api/station/' + encodeURIComponent(name)).then(function (data) {
      if (now !== asked) return;
      box.textContent = '';
      if (kind === 'weather') weather(data.weather);
      else telemetry(data.telemetry, data.station && data.station.tdef || {});
      note.textContent = Jezyk.t(box.firstChild ? 'Ostatnia doba. Dotknij wykresu albo wskaż go myszą, żeby odczytać wartość.' : 'Brak danych z ostatniej doby.');
    }, function (e) { if (now === asked) { box.textContent = ''; note.textContent = Jezyk.t(e.message); } });
  }
  $('charts-close').onclick = close;
  Pomoc.onEscape(4, function () { return !dialog.hidden; }, close);

  return { open: open, titles: titles };
};
