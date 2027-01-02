'use strict';
// Mapa wektorowa rysowana wprost na canvasie, bez Leafleta: drogi z numerami i nazwami, miejscowości i granice kraju.
// Dane z mapa-prosta, mapa-napisy i mapa-ulice (z paczki), więc działa bez internetu. Udaje ten kawałek API Leafleta,
// którego używa app.js; klasy CSS leaflet-* są tylko po to, żeby motywy wyglądały tak samo.
var wektorSilnik = (function () {
  var DIR = 'mapa-prosta/', MINZ = 4, MAXZ = 18, DETAIL = 10, STREETS = 12;
  var COLORS = {
    jasna: { water: '#a9cfe6', border: '#8a6d9e', text: '#26343a', road: ['#e2703a', '#e8913f', '#e5b13f', '#b9b3a4', '#ccc7bb'] },
    ciemna: { water: '#16405a', border: '#9b7fb0', text: '#dbe5e7', road: ['#b5643a', '#a87a34', '#968a3e', '#6d7478', '#535a5f'] },
    wojskowa: { water: '#0c2320', border: '#6e6b5a', text: '#a8a07a', road: ['#484838', '#3f3f31', '#424028', '#3d3b25', '#2d2d1c'] },
    morska: { water: '#124a61', border: '#2f8a79', text: '#a9bfca', road: ['#5c5438', '#4e4c3b', '#3d504a', '#33526a', '#254259'] },
    stalowa: { water: '#6f9cc0', border: '#7a4f8f', text: '#16202a', road: ['#a9705c', '#b08a62', '#bca870', '#d3d7da', '#c0c5ca'] }
  };
  Object.keys(COLORS).forEach(function (tone) { Object.assign(COLORS[tone], window.Wyglad.tones[tone]); });  // ląd i „dark”

  // --- współrzędne: świat Mercatora 0..256 przy zoomie 0 ---

  function toX(lng) { return (lng + 180) / 360 * 256; }
  function toY(lat) {
    var sin = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
    return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256;
  }
  function toLng(x) { return x / 256 * 360 - 180; }
  function toLat(y) { return Math.atan(Math.sinh(Math.PI * (1 - y / 128))) * 180 / Math.PI; }
  function latLng(a) {
    var p = a.lat === undefined ? { lat: a[0], lng: a[1] } : { lat: a.lat, lng: a.lng };
    p.wrap = function () { return latLng([p.lat, ((p.lng + 180) % 360 + 360) % 360 - 180]); };
    return p;
  }
  function bounds(s, w, n, e) {
    return {
      s: s, w: w, n: n, e: e,
      pad: function (r) {
        var h = (n - s) * r, b = (e - w) * r;
        return bounds(s - h, w - b, n + h, e + b);
      },
      contains: function (a) {
        if (a.s !== undefined) return a.s >= s && a.n <= n && a.w >= w && a.e <= e;
        var p = latLng(a);
        return p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e;
      }
    };
  }

  // --- dane ---

  var index = null, info = null, cells = {};  // spis i komórki wspólne dla każdej kolejnej mapy
  var live = [];  // odrysowania istniejących map (głównej i małej): dane są wspólne, mogą dojść po podmianie którejś
  function repaint(part) { live.forEach(function (redraw) { redraw(part); }); }
  // prostokąt komórki ze spisu we współrzędnych mapy
  function cellBox(info, name) {
    var at = name.split('_'), w = info.w + at[0] * info.dx, s = info.s + at[1] * info.dy;
    return [toX(w), toY(s + info.dy), toX(w + info.dx), toY(s)];
  }
  // prostokąt obejmujący też linie: drogi i ulice wystają poza swoją komórkę
  function around(box, lists) {
    lists.forEach(function (list) {
      list.forEach(function (f) {
        box = [Math.min(box[0], f.box[0]), Math.min(box[1], f.box[1]), Math.max(box[2], f.box[2]), Math.max(box[3], f.box[3])];
      });
    });
    return box;
  }
  function get(name) {
    return fetch(DIR + name + '.json').then(function (r) {
      if (!r.ok) throw new Error(name);
      return r.json();
    });
  }
  function project(packed, k) {
    var out = new Float64Array(packed.length), x = 0, y = 0;
    for (var i = 0; i < packed.length; i += 2) {
      x += packed[i];
      y += packed[i + 1];
      out[i] = toX(x / k);
      out[i + 1] = toY(y / k);
    }
    return { p: out, box: boxAround(out) };
  }
  function boxAround(p) {
    var box = [1e9, 1e9, -1e9, -1e9];
    for (var i = 0; i < p.length; i += 2) {
      if (p[i] < box[0]) box[0] = p[i];
      if (p[i + 1] < box[1]) box[1] = p[i + 1];
      if (p[i] > box[2]) box[2] = p[i];
      if (p[i + 1] > box[3]) box[3] = p[i + 1];
    }
    return box;
  }
  // Z pliku bierzemy tylko to, co ta mapa rysuje: drobne drogi od razu odpadają
  function prepare(data, k) {
    var ready = null;
    function water() {  // przeliczane dopiero, gdy wody są włączone
      return ready || (ready = {
        rivers: data.w.map(function (w) { return project(w, k); }),
        lakes: data.a.map(function (rings) {  // pierwszy pierścień to brzeg, następne to wyspy
          var all = rings.map(function (r) { return project(r, k); });
          return { rings: all, box: all[0].box };
        })
      });
    }
    var roads = [[], [], [], [], []];
    data.r.forEach(function (r) { if (r[0] < 5) roads[r[0]].push(project(r[1], k)); });
    return {
      roads: roads,
      water: water,
      borders: data.b.filter(function (b) { return b[0] === 0; }).map(function (b) { return project(b[1], k); }),
      places: data.p.map(function (p) { return { x: toX(p[0] / k), y: toY(p[1] / k), rank: p[2], name: p[3] }; })
    };
  }

  // --- warstwy na mapie: znaczniki (elementy HTML) i linie (na górnym canvasie) ---

  // Miejsce chmurki przy punkcie (x, y) na mapie, dla obu silników: nad nim, a gdy tam się nie mieści,
  // pod nim, w końcu z boku; zawsze w granicach mapy. Za duży na mapę dostaje całą jej szerokość.
  window.ustawChmurke = function (node, x, y, gap, width, height) {
    node.style.maxWidth = '';
    if (node.offsetWidth > width - 8 || node.offsetHeight > height - 8) node.style.maxWidth = (width - 8) + 'px';
    var w = node.offsetWidth, h = node.offsetHeight;
    function fit(v, size, room) { return Math.max(4, Math.min(room - size - 4, v)); }
    // [lewy, górny, strona ogonka, położenie ogonka w px]: ogonek wskazuje ikonę, którą chmurka dotyczy
    function tail(v, start, size) { return Math.max(8, Math.min(size - 8, v - start)); }
    var left, top;
    if (y - gap - h >= 4) {
      left = fit(x - w / 2, w, width); top = fit(y - gap - h, h, height);
      return [left, top, 'down', tail(x, left, w)];
    }
    if (y + gap + h <= height - 4) {
      left = fit(x - w / 2, w, width); top = fit(y + gap, h, height);
      return [left, top, 'up', tail(x, left, w)];
    }
    var right = x + gap + w <= width - 4;
    left = right ? x + gap : x - gap - w; top = fit(y - h / 2, h, height);
    return [fit(left, w, width), top, right ? 'left' : 'right', tail(y, top, h)];
  };
  // ogonek chmurki i jego położenie; wspólne dla obu silników
  // gap: odstęp chmurki od środka ikony. Promień ikony to 2/3 gap, więc klin od chmurki kończy się na jej brzegu (+1 px w ikonę)
  window.ogonekChmurki = function (node, spot, gap) {
    node.dataset.side = spot[2];
    node.style.setProperty('--tail', Math.round(spot[3]) + 'px');
    node.style.setProperty('--len', Math.round(gap / 3) + 1 + 'px');
    node.style.setProperty('--half', Math.round(gap * 0.4) + 'px');
  };

  function marker(at, options) {
    var m = { point: latLng(at), node: null, map: null, tipText: null, tipOptions: null, clicks: [] };
    function node() {
      if (m.node) return m.node;
      m.node = document.createElement('div');
      m.node.addEventListener('click', function (e) {
        e.stopPropagation();
        if (m.map && !m.map.dragged) m.clicks.forEach(function (f) { f(); });
      });
      return m.node;
    }
    m.setIcon = function (icon) {
      var n = node();
      // klik w znacznik z interactive: false ma trafić w mapę, jak w Leaflecie
      n.className = 'leaflet-marker-icon ' + (options && options.interactive === false ? '' : 'leaflet-interactive ') + icon.className;
      n.style.width = icon.iconSize[0] + 'px';
      n.style.height = icon.iconSize[1] + 'px';
      n.style.marginLeft = -icon.iconSize[0] / 2 + 'px';
      n.style.marginTop = -icon.iconSize[1] / 2 + 'px';
      n.textContent = '';
      n.appendChild(icon.html);
      return m;
    };
    if (options && options.zIndexOffset) node().style.zIndex = options.zIndexOffset;
    if (options && options.icon) m.setIcon(options.icon);
    m.getElement = node;
    m.getLatLng = function () { return m.point; };
    m.setLatLng = function (p) { m.point = latLng(p); if (m.map) m.map.place(m); return m; };
    m.bindTooltip = function (text, opts) { m.tipText = text; m.tipOptions = opts; return m; };
    m.openTooltip = function () { if (m.map && m.tipText) m.map.showTip(m); return m; };
    m.closeTooltip = function () { if (m.map) m.map.hideTip(m); return m; };
    m.on = function (type, f) { if (type === 'click') m.clicks.push(f); return m; };
    m.addTo = function (map) { map.addMarker(m); return m; };
    m.remove = function (map) { map.removeMarker(m); };
    return m;
  }

  function polyline(points, style) {
    var line = { points: points, style: {}, map: null };
    line.setStyle = function (s) {
      var changed = Object.keys(s).filter(function (k) { return line.style[k] !== s[k]; });
      changed.forEach(function (k) { line.style[k] = s[k]; });
      if (line.map && changed.length) line.map.lineChanged(line);
      return line;
    };
    line.setLatLngs = function (p) {
      line.points = p;
      line.track = null;
      if (line.map) line.map.lineChanged(line);
      return line;
    };
    // punkty we współrzędnych mapy, liczone raz
    line.projected = function () {
      if (!line.track) {
        var out = [];
        line.points.forEach(function (p) {
          if (p.lat === undefined) out.push(toX(p[1]), toY(p[0]));
          else out.push(toX(p.lng), toY(p.lat));
        });
        line.track = { p: out, box: boxAround(out) };
      }
      return line.track;
    };
    line.getBounds = function () {
      var all = line.points.map(latLng);
      function of(f, k) { return f.apply(Math, all.map(function (p) { return p[k]; })); }
      return bounds(of(Math.min, 'lat'), of(Math.min, 'lng'), of(Math.max, 'lat'), of(Math.max, 'lng'));
    };
    line.addTo = function (map) { map.addLine(line); return line; };
    line.remove = function (map) { map.removeLine(line); };
    return line.setStyle(style || {});
  }

  // --- kontrolki ---

  function el(tag, cls, parent) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  }
  var control = {
    zoom: function (options) {
      var box = el('div', 'leaflet-control-zoom leaflet-bar leaflet-control'), api = { getContainer: function () { return box; } };
      api.addTo = function (map) {
        [['in', '+', options.zoomInTitle, 1], ['out', '−', options.zoomOutTitle, -1]].forEach(function (b) {
          var a = el('a', 'leaflet-control-zoom-' + b[0], box);
          a.href = '#';
          a.title = b[2];
          a.setAttribute('role', 'button');
          a.textContent = b[1];
          a.onclick = function (e) { e.preventDefault(); map.zoomSoon(b[3]); };
        });
        map.corner.right.insertBefore(box, map.corner.right.firstChild);
        return api;
      };
      return api;
    }
  };

  // --- mapa ---

  function create(id) {
    var box = document.getElementById(id);
    box.className += ' leaflet-container leaflet-grab wektor';
    box.tabIndex = 0;
    box.style.position = 'relative';
    box.style.overflow = 'hidden';
    var ratio, MARGIN;
    // Płótno jest o MARGIN większe z każdej strony, więc przeciąganie i zmiana rozmiaru okna tylko je przesuwa.
    // Równo w pikselach ekranu, żeby dorysowywane kawałki stykały się bez śladu
    function measureScreen() {
      ratio = window.devicePixelRatio || 1;
      MARGIN = Math.round(128 * ratio) / ratio;
    }
    measureScreen();
    var pane = el('div', '', box);
    pane.style.cssText = 'position:absolute;left:0;top:0';
    var base = el('canvas', '', pane), over = el('canvas', '', pane), icons = el('div', '', pane);
    base.style.cssText = over.style.cssText = 'position:absolute';
    icons.style.cssText = 'position:absolute;left:0;top:0';
    var tip = el('div', 'leaflet-tooltip', box);
    tip.style.cssText = 'z-index:1100;display:none';
    var controls = el('div', 'leaflet-control-container', box);
    var map = {
      corner: {
        top: el('div', 'leaflet-top leaflet-right', controls),
        topLeft: el('div', 'leaflet-top leaflet-left', controls),
        right: el('div', 'leaflet-bottom leaflet-right', controls),
        left: el('div', 'leaflet-bottom leaflet-left', controls)
      },
      attributionControl: { setPrefix: function () {} }, dragged: false, onBusy: null
    };
    el('div', 'leaflet-control-attribution leaflet-control', map.corner.right).textContent = '© OpenStreetMap, Overture Maps';

    var cx = toX(19.4), cy = toY(52.1), zoom = 6, width = 0, height = 0;
    var detail = 0;  // „Detale” z Ustawień → Mapa: o tyle przybliżeń wcześniej (albo później) pojawiają się drogi i nazwy
    var NATURE = 3, nature = false;  // od tego stopnia „Detali” także tereny, rzeki i jeziora
    var tone = 'jasna', colors = COLORS.jasna, size = 1, markers = [], lines = [], events = { move: [], moveend: [], click: [] }, queued = false, loading = 0, gone = false;

    function scale() { return Math.pow(2, zoom); }
    function screen(lat, lng) {
      var s = scale();
      return [(toX(lng) - cx) * s + width / 2, (toY(lat) - cy) * s + height / 2];
    }
    function fire(type, e) { events[type].forEach(function (f) { f(e); }); }
    // Nadanie rozmiaru czyści płótno, więc robi to dopiero ten, kto zaraz po tym je zamaluje
    function fit(canvas) {
      var w = Math.round((width + 2 * MARGIN) * ratio), h = Math.round((height + 2 * MARGIN) * ratio);
      if (canvas.width === w && canvas.height === h) return;
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = w / ratio + 'px';
      canvas.style.height = h / ratio + 'px';
    }
    // o ile obraz na płótnie jest przesunięty względem pola mapy
    function lay(canvas, x, y) {
      canvas.style.left = x - MARGIN + 'px';
      canvas.style.top = y - MARGIN + 'px';
    }
    function context(canvas) {
      var ctx = canvas.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, MARGIN * ratio, MARGIN * ratio);
      ctx.lineJoin = ctx.lineCap = 'round';
      return ctx;
    }
    function busy() { if (map.onBusy) map.onBusy(loading > 0); }
    // Napisy przy drogach (numery i nazwy ulic) w osobnych plikach, dociągane, gdy są potrzebne
    var captions = {};
    function caption(name) {
      if (captions[name]) return captions[name].data;
      var entry = captions[name] = { data: null };
      get('../mapa-napisy/' + name).then(function (d) {
        return index.then(function (info) {
          entry.data = d.n.map(function (n) {
            return { x: toX(n[0] / info.k), y: toY(n[1] / info.k), street: n[2], road: n[3], text: n[4], turn: n[5] * Math.PI / 180 };
          });
          redraw(boxOf(name));
        });
      }).catch(function () { delete captions[name]; });
      return null;
    }
    function boxOf(name) { return name === 'ogolna' ? null : cellBox(info, name); }
    function cell(name) {
      if (cells[name]) return cells[name].data;
      var entry = cells[name] = { data: null };
      loading++;
      busy();
      get(name).then(function (d) {
        return index.then(function (info) { entry.data = prepare(d, info.k); });
      }).then(done, function () { delete cells[name]; loading--; busy(); });
      function done() {
        loading--;
        busy();
        if (name === 'ogolna') return repaint(null);
        var lists = entry.data.roads.concat([entry.data.borders]);
        if (nature) lists.push(entry.data.water().rivers, entry.data.water().lakes);
        repaint(around(cellBox(info, name), lists));
      }
      return null;
    }
    // Przy oddaleniu jeden plik przeglądowy, z bliska komórki, które widać
    // przy „Detalach” na plus dokładne komórki wchodzą wcześniej; na minus zostają, tylko rysujemy mniej
    function nearFrom() { return DETAIL - Math.max(0, detail); }
    // Jeden stopień „Detali” to dwa przybliżenia. Na minus liczymy najwyżej od 14, żeby także z bardzo
    // bliska coś znikało (przy 16 wszystko byłoby nadal powyżej progów i kontrolka wyglądałaby na martwą)
    function eff() { return (detail < 0 ? Math.min(zoom, 14) : zoom) + 2 * detail; }
    function visible() {
      if (!index) {
        index = get('spis');
        index.then(function (i) { info = i; repaint(); }, function () { index = null; });
      }
      if (!info) return [];
      var names = [];
      if (zoom < nearFrom()) names.push('ogolna');
      else {
        var s = scale(), w = width / 2 + MARGIN, h = height / 2 + MARGIN;
        var i0 = Math.floor((toLng(cx - w / s) - info.w) / info.dx), i1 = Math.floor((toLng(cx + w / s) - info.w) / info.dx);
        var j0 = Math.floor((toLat(cy + h / s) - info.s) / info.dy), j1 = Math.floor((toLat(cy - h / s) - info.s) / info.dy);
        for (var i = i0; i <= i1; i++) {
          for (var j = j0; j <= j1; j++) if (info.komorki.indexOf(i + '_' + j) >= 0) names.push(i + '_' + j);
        }
      }
      shownCells = names;
      return names.map(cell).filter(Boolean);
    }

    // Małe ulice: osobne, drobniejsze komórki, czytane dopiero z bliska i tylko te, które widać
    var streetIndex = null, streetInfo = null, streets = {};
    function streetCells() {
      // więcej plików niż przy jednym przybliżeniu wcześniej zamuliłoby słaby komputer
      if (eff() < STREETS || zoom < STREETS - 1) return [];
      if (!streetIndex) {
        streetIndex = get('../mapa-ulice/spis');
        streetIndex.then(function (i) { streetInfo = i; redraw(); }, function () { streetIndex = null; });
      }
      if (!streetInfo) return [];
      var i = streetInfo, s = scale(), w = width / 2 + MARGIN, h = height / 2 + MARGIN, names = [];
      var i0 = Math.floor((toLng(cx - w / s) - i.w) / i.dx), i1 = Math.floor((toLng(cx + w / s) - i.w) / i.dx);
      var j0 = Math.floor((toLat(cy + h / s) - i.s) / i.dy), j1 = Math.floor((toLat(cy - h / s) - i.s) / i.dy);
      for (var x = i0; x <= i1; x++) {
        for (var y = j0; y <= j1; y++) if (i.komorki.indexOf(x + '_' + y) >= 0) names.push(x + '_' + y);
      }
      // przy długim przeglądaniu mapy pamięć nie może rosnąć bez końca
      if (Object.keys(streets).length > 60) Object.keys(streets).forEach(function (n) { if (names.indexOf(n) < 0 && streets[n].data) delete streets[n]; });
      return names.map(street).filter(Boolean);
    }
    function street(name) {
      if (streets[name]) return streets[name].data;
      var entry = streets[name] = { data: null };
      loading++;
      busy();
      get('../mapa-ulice/' + name).then(function (d) {
        entry.data = d.u.map(function (packed) { return project(packed, streetInfo.k); });
        loading--;
        busy();
        redraw(around(cellBox(streetInfo, name), [entry.data]));
      }).catch(function () { delete streets[name]; loading--; busy(); });
      return null;
    }

    var shownCells = [];
    // Gotowy obraz zostaje: po przesunięciu przenosimy go na drugie płótno i dorysowujemy tylko to, co się odsłoniło
    // albo właśnie doszło z pliku. Całość od nowa (na komputerze z radiem ponad pół sekundy) tylko po zmianie
    // przybliżenia i wyglądu.
    var drawn = null, fresh = [], labels = [];  // drawn: co jest na płótnie; fresh: prostokąty mapy z nowymi danymi
    var spare = base.cloneNode(false);
    function draw() {
      cancel();
      var job = plan();
      job.steps.forEach(function (step) { step(); });
      job.done();
    }
    // Rozkłada odrysowanie na kroki, żeby przy przeciąganiu dało się je zrobić w kilku klatkach (ahead). Przesunięty
    // obraz powstaje na drugim płótnie; na ekran trafia dopiero w done(), więc do tej chwili można się wycofać.
    function plan() {
      var s = scale(), ox = cx * s - width / 2, oy = cy * s - height / 2, right = width + MARGIN, bottom = height + MARGIN;
      var areas = [], target = base, steps = [], news = fresh, old = labels, kept = [];
      function snap(v, up) { return (up ? Math.ceil(v * ratio) : Math.floor(v * ratio)) / ratio; }
      function area(x0, y0, x1, y1) {
        x0 = Math.max(-MARGIN, snap(x0));
        y0 = Math.max(-MARGIN, snap(y0));
        x1 = Math.min(right, snap(x1, true));
        y1 = Math.min(bottom, snap(y1, true));
        if (x1 > x0 && y1 > y0) areas.push([x0, y0, x1, y1]);
      }
      var same = drawn && drawn.zoom === zoom, resized = same && (drawn.width !== width || drawn.height !== height);
      if (same) {
        var px = Math.round((drawn.ox - ox) * ratio), py = Math.round((drawn.oy - oy) * ratio), dx = px / ratio, dy = py / ratio;
        // prostokąt, który już jest narysowany
        var x0 = dx - MARGIN, y0 = dy - MARGIN, x1 = snap(dx + drawn.width + MARGIN), y1 = snap(dy + drawn.height + MARGIN);
        same = Math.abs((drawn.ox - ox) * ratio - px) < 0.02 && Math.abs((drawn.oy - oy) * ratio - py) < 0.02 &&
          x0 < right && y0 < bottom && x1 > -MARGIN && y1 > -MARGIN;
      }
      var parts = visible(), small = streetCells();
      if (same) {
        if (px || py || resized) {
          target = spare;
          steps.push(function () {
            fit(spare);
            var copy = spare.getContext('2d');
            copy.setTransform(1, 0, 0, 1, 0, 0);
            copy.drawImage(base, px, py);
          });
        }
        area(-MARGIN, -MARGIN, x0, bottom);
        if (x1 < right) area(x1, -MARGIN, right, bottom);
        area(-MARGIN, -MARGIN, right, y0);
        if (y1 < bottom) area(-MARGIN, y1, right, bottom);
        fresh.forEach(function (b) { area(b[0] * s - ox - 4, b[1] * s - oy - 4, b[2] * s - ox + 4, b[3] * s - oy + 4); });
      } else {
        old = [];
        steps.push(function () { fit(base); });
        areas.push([-MARGIN, -MARGIN, right, bottom]);
      }
      fresh = [];
      var state = { ox: ox, oy: oy, zoom: zoom, width: width, height: height };
      // napisy, które już są, przecięte brzegiem dorysowanego kawałka, trzeba w nim powtórzyć
      if (areas.length) kept = old.filter(function (l) {
        l.sx = l.x * s - ox;
        l.sy = l.y * s - oy;
        return l.sx + l.half > -MARGIN - 20 && l.sx - l.half < right + 20 && l.sy + l.high > -MARGIN - 20 && l.sy - l.high < bottom + 20;
      });
      else kept = old;
      areas.forEach(function (a) {
        steps.push(function () {
          var ctx = context(target);
          ctx.save();
          ctx.beginPath();
          ctx.rect(a[0], a[1], a[2] - a[0], a[3] - a[1]);
          ctx.clip();
          ground(ctx, a, parts, small, s, ox, oy);
          paintLabels(ctx, kept.filter(function (l) {
            return l.sx + l.half > a[0] - 20 && l.sx - l.half < a[2] + 20 && l.sy + l.high > a[1] - 20 && l.sy - l.high < a[3] + 20;
          }));
          ctx.restore();
        });
      });
      if (areas.length) steps.push(function () {
        var added = names(kept, areas, parts, s, ox, oy);
        paintLabels(context(target), added);
        kept = kept.concat(added);
      });
      return {
        same: same, cx: cx, cy: cy, steps: steps,
        done: function () {
          labels = kept;
          drawn = state;
          lay(target, 0, 0);
          if (target === base) return;
          pane.replaceChild(spare, base);
          spare = base;
          base = target;
        },
        undo: function () { fresh = news.concat(fresh); }
      };
    }
    // Przy przeciąganiu: następny kawałek mapy rysuje się po jednym kroku na klatkę, zanim skończy się zapas za brzegiem.
    var AHEAD = 40, coming = null;  // coming: rozpoczęte rysowanie dla miejsca, do którego mapa właśnie jedzie
    function cancel() {
      if (coming) coming.undo();
      coming = null;
    }
    function ahead(x, y) {
      var was = [cx, cy];
      shift(x, y);
      var job = plan();
      cx = was[0];
      cy = was[1];
      if (!job.same) return job.undo();  // całość od nowa: zrobi to draw()
      coming = job;
      requestAnimationFrame(function next() {
        if (coming !== job || gone) return;
        if (job.steps.length) {
          job.steps.shift()();
          requestAnimationFrame(next);
        } else arrive();
      });
    }
    // Dorysowany kawałek na ekran: środek mapy przeskakuje, a przeciąganie liczy się dalej od nowego miejsca
    function arrive() {
      var job = coming, s = scale();
      coming = null;
      job.steps.forEach(function (step) { step(); });
      job.done();
      drag.from = [drag.from[0] + (cx - job.cx) * s, drag.from[1] + (cy - job.cy) * s];
      drag.far = true;
      cx = job.cx;
      cy = job.cy;
      refresh();
      slide(drag.to[0] - drag.from[0], drag.to[1] - drag.from[1]);
    }
    // ląd, rzeźba, granice i drogi w prostokącie a płótna
    function ground(ctx, a, parts, small, s, ox, oy) {
      // z zapasem na grubość linii
      var x0 = a[0] - 8, y0 = a[1] - 8, x1 = a[2] + 8, y1 = a[3] + 8;
      var view = [(ox + x0) / s, (oy + y0) / s, (ox + x1) / s, (oy + y1) / s];
      ctx.fillStyle = colors.land;
      ctx.fillRect(a[0], a[1], a[2] - a[0], a[3] - a[1]);
      function seen(f) { return f.box[2] >= view[0] && f.box[0] <= view[2] && f.box[3] >= view[1] && f.box[1] <= view[3]; }
      function trace(f) {
        if (!seen(f)) return;
        var p = f.p, px = p[0] * s - ox, py = p[1] * s - oy, last = p.length - 2, pen = false;
        for (var i = 2; i <= last; i += 2) {
          var nx = p[i] * s - ox, ny = p[i + 1] * s - oy;
          if (i < last && Math.abs(nx - px) < 1.5 && Math.abs(ny - py) < 1.5) continue;  // punkty prawie w miejscu
          if (px < x0 && nx < x0 || px > x1 && nx > x1 || py < y0 && ny < y0 || py > y1 && ny > y1) pen = false;  // odcinek obok
          else {
            if (!pen) ctx.moveTo(px, py);
            pen = true;
            ctx.lineTo(nx, ny);
          }
          px = nx;
          py = ny;
        }
      }
      // brzeg do wypełnienia musi zostać cały, więc odcinków poza widokiem nie pomijamy
      function ring(f) {
        var p = f.p, px = p[0] * s - ox, py = p[1] * s - oy;
        ctx.moveTo(px, py);
        for (var i = 2; i < p.length; i += 2) {
          var nx = p[i] * s - ox, ny = p[i + 1] * s - oy;
          if (Math.abs(nx - px) < 1.5 && Math.abs(ny - py) < 1.5) continue;
          ctx.lineTo(px = nx, py = ny);
        }
        ctx.closePath();
      }
      // tereny i rzeźba pod drogami; obrazek rysuje się, gdy już dojdzie
      var lngX = function (lng) { return toX(lng) * s - ox; }, latY = function (lat) { return toY(lat) * s - oy; };
      if (nature && info) {
        // z daleka jeden przeglądowy: kilkadziesiąt dokładnych zajęłoby za dużo pamięci
        (zoom < DETAIL ? ['ogolna'] : shownCells).forEach(function (name) {
          var img = tereny.get(name, tone, function () { redraw(boxOf(name)); });
          if (img) rzezba.place(ctx, img, name, info, lngX, latY);
        });
      }
      if (rzezba.on() && info) {
        shownCells.forEach(function (name) {
          var r = rzezba.load(name);
          if (r.img) rzezba.paint(ctx, r.img, name, info, lngX, latY, colors.dark);
          else if (!r.waiting) { r.waiting = true; r.promise.then(function () { redraw(boxOf(name)); }); }
        });
      }
      function stroke(pick, color, wide) {
        ctx.beginPath();
        parts.forEach(function (part) { pick(part).forEach(trace); });
        line(color, wide);
      }
      function line(color, wide) {
        var thin = wide < 2.5;  // na cienkich liniach zaokrągleń nie widać, a kosztują
        ctx.lineJoin = thin ? 'bevel' : 'round';
        ctx.lineCap = thin ? 'butt' : 'round';
        ctx.strokeStyle = color;
        ctx.lineWidth = wide;
        ctx.stroke();
      }
      if (nature) {
        ctx.beginPath();
        parts.forEach(function (part) { part.water().lakes.filter(seen).forEach(function (f) { f.rings.forEach(ring); }); });
        ctx.fillStyle = colors.water;
        ctx.fill('evenodd');
        stroke(function (p) { return p.water().rivers; }, colors.water, zoom < 9 ? 1 : zoom < 13 ? 1.6 : 3);
      }
      stroke(function (p) { return p.borders; }, colors.border, zoom < 8 ? 1.5 : 2.5);
      // pod większymi drogami
      if (small.length) {
        ctx.beginPath();
        small.forEach(function (list) { list.forEach(trace); });
        line(colors.road[4], zoom < 13 ? 1 : zoom < 15 ? 1.6 : 3.5);
      }
      var wide = zoom < 7 ? 1 : zoom < 9 ? 1.5 : zoom < 11 ? 2 : zoom < 13 ? 3 : zoom < 15 ? 4.5 : 7;
      [4, 3, 2, 1, 0].forEach(function (c) {
        if (c === 2 && eff() < 8 || c === 3 && eff() < 10 || c === 4 && eff() < 12) return;
        stroke(function (p) { return p.roads[c]; }, colors.road[c], c < 3 ? wide : wide * (c === 3 ? 0.7 : 0.55));
      });
    }
    // Nowe napisy, których środek wypada w dorysowanych kawałkach; te, które już są na mapie, zostają na miejscu.
    // Najpierw miejscowości, potem numery dróg, na końcu nazwy ulic; nic na nic nie nachodzi.
    function names(labels, areas, parts, s, ox, oy) {
      var level = eff(), most = level < 8 ? 0 : level < 13 ? 1 : 2, taken = labels.slice(), added = [], same = {};
      labels.forEach(function (l) { if (!l.place) remember(l.text, l.sx, l.sy); });
      function remember(text, x, y) { (same[text] || (same[text] = [])).push([x, y]); }
      function inside(x, y) {
        for (var i = 0; i < areas.length; i++) if (x >= areas[i][0] && x <= areas[i][2] && y >= areas[i][1] && y <= areas[i][3]) return true;
        return false;
      }
      function free(x, y, half, high) {
        for (var i = 0; i < taken.length; i++) {
          if (Math.abs(taken[i].sx - x) < taken[i].half + half && Math.abs(taken[i].sy - y) < taken[i].high + high) return false;
        }
        return true;
      }
      // ten sam napis najwyżej co 260 px
      function repeated(text, x, y) {
        return (same[text] || []).some(function (at) { return Math.abs(at[0] - x) + Math.abs(at[1] - y) < 260 / (1 + Math.max(0, detail)); });
      }
      function add(from, text, x, y, half, high, more) {
        if (!free(x, y, half, high) || !more.place && repeated(text, x, y)) return;
        more.x = from.x;
        more.y = from.y;
        more.sx = x;
        more.sy = y;
        more.half = half;
        more.high = high;
        more.text = text;
        if (!more.place) remember(text, x, y);
        taken.push(more);
        added.push(more);
      }
      function each(list, take) {
        list.forEach(function (n) {
          var x = n.x * s - ox, y = n.y * s - oy;
          if (inside(x, y)) take(n, x, y);
        });
      }
      for (var rank = 0; rank <= most; rank++) {
        parts.forEach(function (part) {
          each(part.places, function (p, x, y) {
            if (p.rank === rank) add(p, p.name, x, y, (p.name.length * 3.6 + 4) * size, 9 * size, { place: true, rank: rank });
          });
        });
      }
      if (level < 8) return added;
      var lists = (zoom < nearFrom() ? ['ogolna'] : shownCells).map(caption).filter(Boolean);
      lists.forEach(function (list) {
        each(list, function (n, x, y) {
          if (n.street || n.road > (level < 11 ? 2 : level < 13 ? 3 : 4)) return;
          add(n, n.text, x, y, (n.text.length * 3.3 + 4) * size, 8 * size, { road: n.road });
        });
      });
      if (level < 13) return added;
      lists.forEach(function (list) {
        each(list, function (n, x, y) {
          if (!n.street) return;
          var long = (n.text.length * 3 + 2) * size;
          add(n, n.text, x, y, Math.abs(Math.cos(n.turn)) * long + 6, Math.abs(Math.sin(n.turn)) * long + 6, { turn: n.turn });
        });
      });
      return added;
    }
    function paintLabels(ctx, list) {
      function font(px, bold) { ctx.font = (bold ? 'bold ' : '') + px * size + 'px "Barlow", "DejaVu Sans", sans-serif'; }
      ctx.textAlign = 'center';
      list.forEach(function (l) {
        var x = l.sx, y = l.sy, road = l.road !== undefined;
        ctx.textBaseline = l.place ? 'alphabetic' : 'middle';
        ctx.lineWidth = road ? 1.5 : 3;
        ctx.strokeStyle = road ? colors.road[l.road] : colors.land;
        ctx.fillStyle = colors.text;
        if (l.place) {
          font(13 - l.rank, !l.rank);
          ctx.strokeText(l.text, x, y - 5);
          ctx.fillText(l.text, x, y - 5);
          ctx.fillRect(x - 2, y - 2, 4, 4);
        } else if (road) {
          font(10, true);
          ctx.fillStyle = colors.land;
          ctx.fillRect(x - l.half, y - l.high, 2 * l.half, 2 * l.high);
          ctx.strokeRect(x - l.half, y - l.high, 2 * l.half, 2 * l.high);
          ctx.fillStyle = colors.text;
          ctx.fillText(l.text, x, y);
        } else {
          font(11);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(l.turn);
          ctx.strokeText(l.text, 0, 0);
          ctx.fillText(l.text, 0, 0);
          ctx.restore();
        }
      });
    }
    // part: prostokąt mapy z nowymi danymi; bez niego całość od nowa
    function redraw(part) {
      if (part) fresh.push(part);
      else drawn = null;
      later();
    }
    function later() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; if (!gone) draw(); });
    }

    // siatka dodaje dziesiątki linii naraz, więc rysujemy je razem w następnej klatce
    var linesQueued = false;
    function near(line) {
      var b = line.projected().box, s = scale(), w = (width / 2 + MARGIN) / s, h = (height / 2 + MARGIN) / s;
      return b[0] <= cx + w && b[2] >= cx - w && b[1] <= cy + h && b[3] >= cy - h;
    }
    // ślady stacji spoza ekranu zmieniają się stale, a niczego na nim nie zmieniają
    map.lineChanged = function (line) {
      if (linesQueued || !line.shown && !near(line)) return;
      linesQueued = true;
      requestAnimationFrame(function () { linesQueued = false; paintLines(); });
    };
    function paintLines() {
      fit(over);
      var ctx = context(over), s = scale(), ox = cx * s - width / 2, oy = cy * s - height / 2;
      ctx.clearRect(-MARGIN, -MARGIN, width + 2 * MARGIN, height + 2 * MARGIN);
      lines.forEach(function (line) {
        line.shown = near(line);
        if (!line.shown) return;
        var st = line.style, p = line.projected().p;
        ctx.beginPath();
        for (var i = 0; i < p.length; i += 2) {
          var x = p[i] * s - ox, y = p[i + 1] * s - oy;
          if (st.crisp) { x = Pomoc.crisp(x); y = Pomoc.crisp(y); }
          ctx[i ? 'lineTo' : 'moveTo'](x, y);
        }
        ctx.strokeStyle = st.color || '#3388ff';
        ctx.lineWidth = st.weight || 3;
        ctx.globalAlpha = st.opacity || 1;
        ctx.setLineDash(st.dashArray ? st.dashArray.split(' ').map(Number) : []);
        ctx.stroke();
      });
    }
    map.place = function (m) {
      var at = screen(m.point.lat, m.point.lng), n = m.getElement();
      n.style.left = Math.round(at[0]) + 'px';
      n.style.top = Math.round(at[1]) + 'px';
    };
    map.addMarker = function (m) {
      if (m.map) return;
      m.map = map;
      markers.push(m);
      icons.appendChild(m.getElement());
      map.place(m);
    };
    map.removeMarker = function (m) {
      var i = markers.indexOf(m);
      if (i < 0) return;
      map.hideTip(m);
      markers.splice(i, 1);
      icons.removeChild(m.node);
      m.map = null;
    };
    map.addLine = function (line) {
      if (line.map) return;
      line.map = map;
      lines.push(line);
      map.lineChanged(line);
    };
    map.removeLine = function (line) {
      var i = lines.indexOf(line);
      if (i < 0) return;
      lines.splice(i, 1);
      line.map = null;
      map.lineChanged(line);
      line.shown = false;
    };
    map.removeLayer = function (layer) { layer.remove(map); };
    map.hasLayer = function (layer) { return layer.map === map; };

    var tipFor = null;
    map.showTip = function (m) {
      var text = m.tipText(), at = screen(m.point.lat, m.point.lng);
      if (m.shift) at = [at[0] + m.shift.x, at[1] + m.shift.y];  // stacja rozsunięta z grupy
      tipFor = m;
      tip.textContent = '';
      tip.appendChild(text);
      tip.style.display = 'block';
      tip.style.left = tip.style.top = '0';  // w rogu ma pełną szerokość do zmierzenia
      var spot = window.ustawChmurke(tip, at[0], at[1], -m.tipOptions.offset[1], width, height);
      window.ogonekChmurki(tip, spot, -m.tipOptions.offset[1]);
      tip.style.left = Math.round(spot[0]) + 'px';
      tip.style.top = Math.round(spot[1]) + 'px';
    };
    map.hideTip = function (m) {
      if (m && m !== tipFor) return;
      tipFor = null;
      tip.style.display = 'none';
    };

    function slide(x, y) { pane.style.transform = pane.style.webkitTransform = x || y ? 'translate(' + x + 'px,' + y + 'px)' : ''; }
    // stacje, linie i podziałka po zmianie środka mapy
    function refresh() {
      markers.forEach(map.place);
      paintLines();
      fire('move');
    }
    // Po zmianie miejsca albo przybliżenia
    function update() {
      cancel();
      slide(0, 0);
      refresh();
      if (tipFor && !drag) map.showTip(tipFor);  // otwarta chmurka jedzie za stacją
      later();
    }
    function shift(x, y) {
      cx = x;
      cy = Math.max(0, Math.min(256, y));
    }
    function moved(x, y, z) {
      shift(x, y);
      zoom = z;
      update();
      fire('moveend');
    }
    function clamp(z) { return Math.max(MINZ, Math.min(MAXZ, z)); }  // bywa ułamkowe, po zaznaczeniu obszaru
    map.setView = function (at, z) {
      var p = latLng(at);
      moved(toX(p.lng), toY(p.lat), clamp(z === undefined ? zoom : z));
      return map;
    };
    // przybliżenie tak, żeby punkt ekranu (px, py) został na swoim miejscu
    map.zoomBy = function (step, px, py) {
      var z = clamp(step > 0 ? Math.floor(zoom + step) : Math.ceil(zoom + step));
      if (!step || z === zoom) return;
      var dx = px === undefined ? 0 : px - width / 2, dy = py === undefined ? 0 : py - height / 2;
      var f = 1 / scale() - 1 / Math.pow(2, z);
      moved(cx + dx * f, cy + dy * f, z);
    };
    // Przyciski + i −: kilka szybkich kliknięć zbiera się w jedno rysowanie, bo ono trwa
    var wanted = null;
    map.zoomSoon = function (step) {
      var from = wanted === null ? zoom : wanted;
      var z = clamp(step > 0 ? Math.floor(from + step) : Math.ceil(from + step));
      if (z === from) return;
      if (wanted === null) requestAnimationFrame(function () {
        setTimeout(function () {
          var to = wanted;
          wanted = null;
          if (!gone && to !== zoom) moved(cx, cy, to);
        });
      });
      wanted = z;
    };
    map.fitBounds = function (b, options) {
      var pad = options && options.padding || [0, 0];
      var w = toX(b.e) - toX(b.w), h = toY(b.s) - toY(b.n);
      var z = Math.log(Math.min((width - 2 * pad[0]) / (w || 1e-9), (height - 2 * pad[1]) / (h || 1e-9))) / Math.LN2;
      moved((toX(b.w) + toX(b.e)) / 2, (toY(b.n) + toY(b.s)) / 2, clamp(Math.min(Math.floor(z), options && options.maxZoom || MAXZ)));
    };
    map.getContainer = function () { return box; };
    map.getCenter = function () { return latLng([toLat(cy), toLng(cx)]); };
    map.getZoom = function () { return zoom; };
    map.worldSize = function () { return 256 * scale(); };
    map.getBounds = function () {
      var s = scale(), w = width / 2 / s, h = height / 2 / s;
      return bounds(toLat(cy + h), toLng(cx - w), toLat(cy - h), toLng(cx + w));
    };
    // Zmiana rozmiaru pola mapy. Obraz stoi na ekranie i odsłania się z zapasu; dorysowujemy go od razu tylko wtedy,
    // gdy zapas się kończy, a resztę, gdy rozmiar przestanie się zmieniać.
    var RESERVE = 64, settling = 0, spot = null;  // spot: gdzie pole mapy leżało na stronie
    function measure() {
      spot = box.getBoundingClientRect();
      if (ratio !== (window.devicePixelRatio || 1)) {  // inna gęstość ekranu: dotychczasowy obraz byłby rozmyty
        measureScreen();
        drawn = null;
      }
      if (!box.clientWidth || !box.clientHeight) return;  // schowane pole; mapa czeka na powrót z poprzednim rozmiarem
      width = box.clientWidth;
      height = box.clientHeight;
    }
    // jak w Leaflecie: { pan: false } zostawia mapę w miejscu, bez tego zostaje jej środek
    map.invalidateSize = function (options) {
      var was = spot, w = width, h = height, before = ratio;
      measure();
      if (w === width && h === height && ratio === before) return;
      cancel();
      var still = options && options.pan === false;
      // część zmiany rozmiaru przypadająca na lewy albo górny brzeg: 1, gdy przeciwny stoi (panel przed mapą)
      function part(near, far) { return !still ? 0.5 : Math.abs(spot[near] - was[near]) > 1 && Math.abs(spot[far] - was[far]) <= 1 ? 1 : 0; }
      // zaokrąglamy położenia, nie różnice, żeby wiele małych zmian nie przesunęło mapy
      function grown(from, to, share) { return (Math.round(from * share * ratio) - Math.round(to * share * ratio)) / ratio; }
      var x = w ? grown(w, width, part('left', 'right')) : -width / 2, y = h ? grown(h, height, part('top', 'bottom')) : -height / 2, s = scale();
      shift(cx + (x + (width - w) / 2) / s, cy + (y + (height - h) / 2) / s);
      var left = 0, top = 0, enough = drawn && drawn.zoom === zoom;
      if (enough) {
        left = drawn.ox - cx * s + width / 2;
        top = drawn.oy - cy * s + height / 2;
        lay(base, left, top);
        var most = MARGIN - RESERVE;
        enough = left <= most && top <= most && left + drawn.width + most >= width && top + drawn.height + most >= height;
      }
      if (x || y || !enough) refresh();
      else fire('move');
      if (!enough) draw();
      if (tipFor && !drag) map.showTip(tipFor);
      clearTimeout(settling);
      settling = setTimeout(function () {
        paintLines();
        draw();
        fire('moveend');
      }, 150);
    };
    map.setStyle = function (name, textSize, more) {
      detail = Math.min(more || 0, NATURE - 1);  // przyroda to osobny stopień: dróg i nazw jest na nim tyle samo
      nature = more >= NATURE;
      tone = COLORS[name] ? name : 'jasna';
      colors = COLORS[tone];
      size = textSize || 1;
      redraw();
    };
    map.on = function (type, f) { if (events[type]) events[type].push(f); return map; };  // zdarzeń Leafleta, których ten silnik nie zgłasza (np. zoomstart), po prostu nie ma

    // --- mysz i dotyk (WebKit z Ubuntu 16.04 nie zna zdarzeń pointer) ---

    var drag = null, wheel = 0;
    function local(e) {
      var r = box.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    map.mouseEventToLatLng = function (e) {
      var at = local(e);
      return map.containerPointToLatLng({ x: at[0], y: at[1] });
    };
    // to samo co w Leafletcie: punkt na ekranie (od lewego górnego rogu mapy) i z powrotem
    map.latLngToContainerPoint = function (p) {
      var at = screen(p.lat, p.lng);
      return { x: at[0], y: at[1] };
    };
    map.containerPointToLatLng = function (pt) {
      var s = scale();
      return latLng([toLat(cy + (pt.y - height / 2) / s), toLng(cx + (pt.x - width / 2) / s)]);
    };
    function outside(target) { return !controls.contains(target) && !tip.contains(target); }
    function start(at, select) {
      map.dragged = false;
      drag = { from: at, to: at, select: select, box: null };
    }
    function move(at) {
      var dx = at[0] - drag.from[0], dy = at[1] - drag.from[1];
      if (!map.dragged && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      map.dragged = true;
      drag.to = at;
      tip.style.display = 'none';  // wróci po puszczeniu
      if (drag.select) {
        if (!drag.box) drag.box = el('div', 'leaflet-zoom-box', box);
        var st = drag.box.style;
        st.left = Math.min(at[0], drag.from[0]) + 'px';
        st.top = Math.min(at[1], drag.from[1]) + 'px';
        st.width = Math.abs(dx) + 'px';
        st.height = Math.abs(dy) + 'px';
        return;
      }
      if (coming && Math.max(Math.abs(dx), Math.abs(dy)) > MARGIN) {  // szybki ruch: kończymy rysowanie od razu
        arrive();
        dx = at[0] - drag.from[0];
        dy = at[1] - drag.from[1];
      }
      var far = Math.max(Math.abs(dx), Math.abs(dy)), s = scale();
      if (far > MARGIN) {
        // koniec narysowanego zapasu: dorysowujemy od nowego miejsca; stacje i siatka poczekają na puszczenie, jak w Leaflecie
        drag.from = at;
        drag.far = true;
        shift(cx - dx / s, cy - dy / s);
        update();
      } else {
        slide(dx, dy);
        if (far > AHEAD && !coming && !queued) ahead(cx - dx / s, cy - dy / s);
      }
    }
    function stop() {
      var d = drag;
      drag = null;
      cancel();
      if (!d) return;
      var dx = d.to[0] - d.from[0], dy = d.to[1] - d.from[1], s = scale();
      if (tipFor) map.showTip(tipFor);
      if (d.box) {
        box.removeChild(d.box);
        if (Math.abs(dx) > 8 && Math.abs(dy) > 8) {
          var x = cx + ((d.from[0] + d.to[0] - width) / 2) / s, y = cy + ((d.from[1] + d.to[1] - height) / 2) / s;
          var z = Math.log(Math.min(width / Math.abs(dx), height / Math.abs(dy))) / Math.LN2;
          moved(x, y, clamp(zoom + z));
        }
      } else if (map.dragged && (dx || dy || d.far)) {
        moved(cx - dx / s, cy - dy / s, zoom);
      }
    }
    function mouseMove(e) { move(local(e)); }
    function mouseUp() {
      document.removeEventListener('mousemove', mouseMove);
      document.removeEventListener('mouseup', mouseUp);
      stop();
    }
    box.addEventListener('mousedown', function (e) {
      if (!outside(e.target)) return;
      e.preventDefault();
      box.focus();
      start(local(e), e.button === 2);  // prawy zaznacza, jak w mapa.js
      document.addEventListener('mousemove', mouseMove);
      document.addEventListener('mouseup', mouseUp);
    });
    box.addEventListener('click', function (e) {
      if (map.dragged || !outside(e.target)) return;
      fire('click', { latlng: map.mouseEventToLatLng(e) });
    });
    box.addEventListener('dblclick', function (e) {
      if (!outside(e.target)) return;
      var at = local(e);
      if (Pomoc.phone() && box.id === 'map') map.zoomBy(at[0] < width / 2 ? -1 : 1);  // jak w mapa.js: lewa połowa oddala, prawa przybliża, względem środka
      else map.zoomBy(1, at[0], at[1]);
    });
    function onWheel(e) {
      e.preventDefault();
      var at = local(e), delta = e.deltaY * (e.deltaMode === 1 ? 40 : 1);
      wheel += delta;
      if (Math.abs(wheel) < 40) return;
      map.zoomBy(wheel < 0 ? 1 : -1, at[0], at[1]);
      wheel = 0;
    }
    box.addEventListener('wheel', onWheel);
    var pinch = null;
    function spread(e) {
      var a = e.touches[0], b = e.touches[1];
      return Math.sqrt(Math.pow(a.clientX - b.clientX, 2) + Math.pow(a.clientY - b.clientY, 2));
    }
    box.addEventListener('touchstart', function (e) {
      if (!outside(e.target)) return;
      if (e.touches.length === 2) {
        stop();
        pinch = { from: spread(e), to: spread(e) };
        map.dragged = true;
      } else start(local(e.touches[0]));
    });
    box.addEventListener('touchmove', function (e) {
      e.preventDefault();
      if (pinch && e.touches.length === 2) pinch.to = spread(e);
      else if (drag) move(local(e.touches[0]));
    });
    function touchEnd() {
      if (pinch) map.zoomBy(Math.round(Math.log(pinch.to / pinch.from) / Math.LN2));
      pinch = null;
      stop();
    }
    box.addEventListener('touchend', touchEnd);
    box.addEventListener('touchcancel', touchEnd);
    box.addEventListener('keydown', function (e) {
      var pan = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[e.key];
      if (pan) moved(cx + pan[0] / scale(), cy + pan[1] / scale(), zoom);
      else if (e.key === '+' || e.key === '=') map.zoomBy(1);
      else if (e.key === '-') map.zoomBy(-1);
      else return;
      e.preventDefault();
    });
    function resized() { map.invalidateSize(); }
    window.addEventListener('resize', resized);
    // Koniec tej mapy (zmiana na Leafleta); element strony wymienia mapa.js, razem ze zdarzeniami na nim
    map.remove = function () {
      window.removeEventListener('resize', resized);
      clearTimeout(settling);
      document.removeEventListener('mousemove', mouseMove);
      document.removeEventListener('mouseup', mouseUp);
      map.onBusy = null;
      gone = true;
      live.splice(live.indexOf(redraw), 1);
    };

    live.push(redraw);
    lay(base, 0, 0);
    lay(over, 0, 0);
    measure();
    return map;
  }

  return {
    dark: function (tone) { return !!(COLORS[tone] || COLORS.jasna).dark; },
    map: create, marker: marker, polyline: polyline, control: control,
    divIcon: function (options) { return options; }
  };
}());
