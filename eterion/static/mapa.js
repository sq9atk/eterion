'use strict';
// Mapa: tło i jego kolory, przyciski, siatka lokatorów, stacje z chmurkami, ślady, fale przy ramkach.
// Rysuje Leaflet albo wektor.js; reszta programu używa tylko tego, co jest na końcu w „return”.
window.Mapa = function (app) {
  var OLD = 3600;
  var $ = Pomoc.$, el = Pomoc.el, symbol = Pomoc.symbol, kmText = Pomoc.kmText;
  var now = app.now, ago = app.ago, stamp = app.stamp, distance = app.distance, isRadio = app.isRadio, shown = app.shown, heardShown = app.heardShown, scales = app.scales;
  var heardText = app.heardText, motionText = app.motionText, weatherText = app.weatherText, takesMessages = app.takesMessages, asks = app.asks;
  var markers = Object.create(null), tracks = Object.create(null), baseLayer = null, baseKey = '', oldLayer = null, area = null;
  function iconSize() { return [24 * scales.a, 24 * scales.a]; }
  function tipOptions() { return { direction: 'top', offset: [0, -18 * scales.a] }; }

  var view = {};
  try { view = JSON.parse(localStorage.getItem('widok')) || {}; } catch (e) { /* brak zapisanego widoku */ }
  // Lewy (i środkowy) przycisk przesuwa mapę, a prawy zaznacza obszar do powiększenia. Leaflet zaznacza tylko lewym
  // z Shiftem, stąd poprawki w jego dwóch uchwytach: dostają zdarzenie udające to, na które czekają.
  var boxProto = L.Map.BoxZoom.prototype, boxDown = boxProto._onMouseDown, boxMove = boxProto._onMouseMove;
  var dragDown = L.Draggable.prototype._onDown;
  function selects(e) { return e.button === 2; }
  boxProto._onMouseDown = function (e) {
    if (selects(e)) return boxDown.call(this, { shiftKey: true, which: 1, button: 0, clientX: e.clientX, clientY: e.clientY });
  };
  boxProto._onMouseMove = function (e) {  // drgnięcie przy kliknięciu to jeszcze nie ramka
    if (this._moved || this._map.mouseEventToContainerPoint(e).distanceTo(this._startPoint) >= 5) boxMove.call(this, e);
  };
  boxProto._onMouseUp = function (e) {  // jak w Leaflecie, ale bez animacji, żeby obraz był od razu
    if (!selects(e)) return;
    this._finish();
    if (!this._moved) return;
    this._clearDeferredResetState();
    this._resetStateTimeout = setTimeout(this._resetState.bind(this), 0);
    var at = this._map, from = this._startPoint, to = this._point;
    if (Math.abs(to.x - from.x) > 8 && Math.abs(to.y - from.y) > 8) {
      at.fitBounds(L.latLngBounds(at.containerPointToLatLng(from), at.containerPointToLatLng(to)), { animate: false });
    }
  };
  // W telefonie dwa stuknięcia w prawej połowie mapy przybliżają, a w lewej oddalają, zawsze względem środka mapy; tak samo
  // w wektor.js. Na komputerze i na mapkach w okienkach zwykły dwuklik: przybliża w miejscu kursora
  var doubleClick = L.Map.DoubleClickZoom.prototype._onDoubleClick;
  if (Pomoc.phone()) L.Map.DoubleClickZoom.prototype._onDoubleClick = function (e) {
    if (this._map.getContainer().id !== 'map') return doubleClick.call(this, e);
    var at = this._map, step = e.containerPoint.x < at.getSize().x / 2 ? -1 : 1;
    at.setZoom(at.getZoom() + step);
  };
  L.Draggable.prototype._onDown = function (e) {
    if (e.touches) return dragDown.call(this, e);
    if (!selects(e)) dragDown.call(this, { type: 'mousedown', which: 1, button: 0, target: e.target, clientX: e.clientX, clientY: e.clientY });
  };
  // Płótno linii ma dokładnie tyle pikseli, ile ekran pod nim, i stoi na pełnym pikselu. Leaflet zna tylko gęstość 1 i 2,
  // więc np. przy powiększeniu 110% przeglądarka ściskałaby gotowy obraz i go rozmywała.
  L.Canvas.prototype._update = function () {
    if (this._map._animatingZoom && this._bounds) return;
    L.Renderer.prototype._update.call(this);
    var ratio = window.devicePixelRatio || 1, min = this._bounds.min, size = this._bounds.getSize(), box = this._container;
    var pane = L.DomUtil.getPosition(this._map.getPane('mapPane'));
    L.DomUtil.setPosition(box, min.add([rest(pane.x + min.x), rest(pane.y + min.y)]));
    box.width = Math.ceil(size.x * ratio);
    box.height = Math.ceil(size.y * ratio);
    box.style.width = box.width / ratio + 'px';
    box.style.height = box.height / ratio + 'px';
    this._ctx.setTransform(ratio, 0, 0, ratio, -min.x * ratio, -min.y * ratio);
    this.fire('update');
  };
  // Opcja „crisp” (siatka): kreska zajmuje pełne piksele ekranu, zamiast rozmywać się na dwa sąsiednie
  var drawPoly = L.Canvas.prototype._updatePoly;
  L.Canvas.prototype._updatePoly = function (layer, closed) {
    if (!layer.options.crisp) return drawPoly.call(this, layer, closed);
    var min = this._bounds.min, parts = layer._parts;
    layer._parts = parts.map(function (ring) {
      return ring.map(function (p) { return { x: min.x + Pomoc.crisp(p.x - min.x), y: min.y + Pomoc.crisp(p.y - min.y) }; });
    });
    drawPoly.call(this, layer, closed);
    layer._parts = parts;
  };
  // Dwa silniki: Leaflet (kafelki, mapa z pliku i prosta) i wektor.js. Zmiana rodzaju mapy podmienia sam silnik
  // (useEngine), bez wczytywania strony od nowa. Reszta programu dostaje „front”, który zawsze sięga do bieżącego.
  var vector = false, G = L, map = null, zoomBox = null, mapTimer = 0;
  var listeners = [], buttons = [];
  var front = {
    on: function (type, f) { listeners.push([type, f]); map.on(type, f); return front; },
    // Leaflet po cichu gubi setView w trakcie animacji przybliżenia, więc ostatnie żądane miejsce czeka na jej koniec
    setView: function (at, zoom) {
      var m = map;
      if (!m._animatingZoom) m.setView(at, zoom);
      else {
        if (!m.waiting) m.once('zoomend', function () { var w = m.waiting; m.waiting = null; front.setView(w[0], w[1]); });
        m.waiting = [at, zoom];
      }
      return front;
    },
    getCenter: function () { return map.getCenter(); },
    getZoom: function () { return map.getZoom(); },
    invalidateSize: function (options) { align(map); map.invalidateSize(options); layTools(); }
  };

  // --- ostrość: jedna reguła dla wszystkich map, dużej i małych ---
  // Punkt kafelka zajmuje zawsze pełne piksele ekranu, więc przeglądarka nie ma czego rozmywać. Składają się na to:
  // rozmiar kafelka (grid), same pełne przybliżenia Leafleta i położenie (align). Silnik „wektor” rysuje cały obraz
  // w pikselach ekranu, także przy ułamkowym przybliżeniu, więc wystarcza mu położenie.

  // pixels: bok kafelka w pikselach ekranu, tile: na stronie, up: o ile poziomów dokładniejszy kafelek brać,
  // times: ile pikseli ekranu ma punkt bitmapy
  function grid(bitmap) {
    var ratio = window.devicePixelRatio || 1;
    // Bitmapy z internetu mają zawsze 256 punktów. Na gęstym ekranie byłyby nieczytelnie małe, więc punkt rośnie do 2, 3…
    // pełnych pikseli, w telefonie tak, żeby napisy były jak największe. Pozostałe mapy rysują kafelek w potrzebnym rozmiarze.
    var times = bitmap ? Math.max(1, Pomoc.phone() ? Math.floor(ratio + .01) : Math.round(ratio / 2)) : 1;
    var pixels = bitmap ? 256 * times : Math.round(256 * ratio), tile = pixels / ratio;
    return { pixels: pixels, tile: tile, times: times, up: Math.min(1, Math.round(Math.log(256 / tile) / Math.LN2)) };
  }
  // szerokość całego świata w pikselach strony; to samo ma wektor.js
  L.Map.prototype.worldSize = function () { return this.options.crs.scale(this.getZoom()); };
  // Świat ma tyle pikseli, ile wychodzi z kafelków, a nie zawsze 256 razy potęga dwójki. Oddaje, czy coś się zmieniło.
  function setGrid(at, g) {
    var world = g.tile * Math.pow(2, g.up);
    if (Math.abs(at.options.crs.scale(0) - world) < 1e-6) return false;
    var centre = at.getCenter();  // zanim zmieni się świat: potem mapa policzyłaby go w nowej skali, setki kilometrów dalej
    at.options.crs = L.extend({}, L.CRS.EPSG3857, {
      scale: function (zoom) { return world * Math.pow(2, zoom); },
      zoom: function (scale) { return Math.log(scale / world) / Math.LN2; }
    });
    at.setView(centre, at.getZoom(), { reset: true });
    at.fire('zoomend').fire('moveend');  // linie i znaki liczą swoje miejsca od nowa
    return true;
  }
  // ile brakuje (w pikselach strony) do następnego pełnego piksela ekranu
  function rest(v) {
    var ratio = window.devicePixelRatio || 1;
    return Math.ceil(v * ratio - .02) / ratio - v;
  }
  // Mapa stoi na pełnym pikselu strony dzięki left i top, a kafelki na pełnym pikselu mapy dzięki transform. Osobno, bo
  // przeglądarka tak samo osobno zaokrągla układ strony i przesunięcia.
  function align(at) {
    var box = at.getContainer(), style = box.style, edge = getComputedStyle(box);
    style.left = style.top = '';
    // ramka ma ułamkową grubość (1 px to przy 120% 0,83), a clientLeft by ją zaokrąglił
    function inside() {
      var r = box.getBoundingClientRect();
      return [r.left + parseFloat(edge.borderLeftWidth), r.top + parseFloat(edge.borderTopWidth)];
    }
    var spot = inside();
    style.left = rest(spot[0]) + 'px';
    style.top = rest(spot[1]) + 'px';
    if (!at.eachLayer) return;
    spot = inside();
    at.eachLayer(function (layer) {
      var level = layer instanceof L.GridLayer && layer._level;
      if (!level) return;
      var tiles = layer.getContainer().style;
      tiles.transform = '';
      var r = level.el.getBoundingClientRect();
      tiles.transform = 'translate(' + rest(r.left - spot[0] - level.origin.x) + 'px,' + rest(r.top - spot[1] - level.origin.y) + 'px)';
    });
  }
  var minis = [];  // otwarte mapki: { map, lay }; lay kładzie tło od nowa
  function openMinis() { return (minis = minis.filter(function (m) { return document.contains(m.map.getContainer()); })); }
  function alignMinis() { openMinis().forEach(function (m) { align(m.map); }); }
  var density = window.devicePixelRatio;
  window.addEventListener('resize', function () {
    if (density !== window.devicePixelRatio) {  // Ctrl i + albo okno przeniesione na inny ekran
      density = window.devicePixelRatio;
      if (baseKey) setBase();
      openMinis().forEach(function (m) { m.lay(); });
    }
    align(map);
    alignMinis();
  });
  window.addEventListener('load', function () { align(map); });  // są już czcionki, więc belki mają swoją wysokość
  // przesunięte okienko niesie mapkę w dowolne miejsce
  ['mouseup', 'touchend'].forEach(function (type) { window.addEventListener(type, function () { if (minis.length) setTimeout(alignMinis); }); });

  function showBusy(on) {
    clearTimeout(mapTimer);
    if (on) mapTimer = setTimeout(function () { $('map-busy').hidden = false; }, 250);
    else $('map-busy').hidden = true;
  }
  // Dwa kliknięcia prawym oddalają, tak jak dwa lewym przybliżają. Przeglądarka zgłasza „dblclick” tylko dla lewego.
  function zoomOutOnRight(at, own) {
    var box = at.getContainer(), down = null, last = null;
    function near(a, b) { return Math.abs(a.x - b.x) < 5 && Math.abs(a.y - b.y) < 5; }
    function spot(e) { return { x: e.clientX, y: e.clientY, t: Date.now() }; }
    box.addEventListener('mousedown', function (e) {
      down = selects(e) && !e.target.closest('.leaflet-control') ? spot(e) : null;
      if (!down) last = null;
    });
    box.addEventListener('mouseup', function (e) {
      var up = spot(e), first = last;
      last = null;
      if (!down || !selects(e) || !near(down, up)) return;  // przeciągnięcie to zaznaczanie
      if (!first || up.t - first.t > 500 || !near(first, up)) { last = up; return; }
      var r = box.getBoundingClientRect(), x = up.x - r.left, y = up.y - r.top;
      if (own) at.zoomBy(-1, x, y);
      else at.setZoomAround(L.point(x, y), at.getZoom() - 1);
    });
  }
  // Przytrzymany palec zaznacza obszar do powiększenia, tak jak prawy przycisk myszy: silnik dostaje zdarzenia udające
  // ten przycisk, a dotyku wtedy nie widzi, więc mapa stoi.
  function selectOnHold(at) {
    var box = at.getContainer(), from = null, timer = 0, selecting = false, veil = null;
    function mouse(type, target, p) {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 2, clientX: p.x, clientY: p.y }));
    }
    function spot(e) { return { x: e.touches[0].clientX, y: e.touches[0].clientY }; }
    // apla od razu po przytrzymaniu: pusta ramka pod palcem, dopóki silnik po pierwszym ruchu nie narysuje swojej
    function showVeil() {
      var r = box.getBoundingClientRect();
      veil = el('div', 'leaflet-zoom-box');
      veil.style.left = from.x - r.left + 'px';
      veil.style.top = from.y - r.top + 'px';
      box.appendChild(veil);
    }
    function dropVeil() {
      if (veil) box.removeChild(veil);
      veil = null;
    }
    function begin() {
      selecting = true;
      showVeil();
      if (at.dragging) at.dragging.disable();  // Leaflet zdążył już chwycić mapę
      if (navigator.vibrate) navigator.vibrate(30);
      mouse('mousedown', box, from);
    }
    function end(e, last) {
      clearTimeout(timer);
      if (selecting) {
        dropVeil();
        e.stopPropagation();
        if (e.cancelable) e.preventDefault();  // bez kliknięcia w mapę po puszczeniu
        if (!last) mouse('mousemove', document, from);  // przerwane dotknięcie: pusta ramka niczego nie powiększa
        mouse('mouseup', document, last || from);
        if (at.dragging) at.dragging.enable();
      }
      from = null;
      selecting = false;
    }
    box.addEventListener('touchstart', function (e) {
      if (selecting) { e.stopPropagation(); return; }  // drugi palec niczego nie zmienia
      clearTimeout(timer);
      from = e.touches.length === 1 && !e.target.closest('.leaflet-control, .leaflet-popup') ? spot(e) : null;
      if (from) timer = setTimeout(begin, 500);
    }, true);
    box.addEventListener('touchmove', function (e) {
      if (!from) return;
      var p = spot(e);
      if (!selecting && (Math.abs(p.x - from.x) > 10 || Math.abs(p.y - from.y) > 10)) {  // zwykłe przesuwanie mapy
        clearTimeout(timer);
        from = null;
        return;
      }
      e.stopPropagation();  // także drgnięcia palca w czasie przytrzymania
      if (e.cancelable) e.preventDefault();
      if (!selecting) return;
      mouse('mousemove', document, p);
      if (box.querySelectorAll('.leaflet-zoom-box').length > 1) dropVeil();
    }, { capture: true, passive: false });
    box.addEventListener('touchend', function (e) { end(e, { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY }); }, true);
    box.addEventListener('touchcancel', function (e) { end(e, null); }, true);
  }
  // to, co mają obie mapy, główna i mała: silnik, plus i minus (bez telefonu: tam przybliżają palce), prawy przycisk
  function create(own, id, lat, lon, zoom) {
    var G = own ? wektorSilnik : L;
    var made = G.map(id, { zoomControl: false, maxZoom: 18, minZoom: 3, preferCanvas: true, wheelPxPerZoomLevel: 120 }).setView([lat, lon], zoom);
    var box = G.control.zoom({ position: 'bottomright', zoomInTitle: Jezyk.t('Przybliż'), zoomOutTitle: Jezyk.t('Oddal') }).addTo(made).getContainer();
    if (Pomoc.phone()) box.textContent = '';
    made.attributionControl.setPrefix(false);
    made.getContainer().addEventListener('contextmenu', function (e) { e.preventDefault(); });  // prawy przycisk zaznacza
    zoomOutOnRight(made, own);
    selectOnHold(made);
    made.on('moveend', function () { align(made); });
    return { G: G, map: made, zoomBox: box };
  }
  // czysty element w miejsce starego: bez klas, stylów i zdarzeń poprzedniego silnika
  function blank(id) {
    var old = $(id), box = old.cloneNode(false);
    box.className = '';
    box.removeAttribute('style');
    box.removeAttribute('tabindex');
    old.parentNode.replaceChild(box, old);
  }
  function build(own, lat, lon, zoom) {
    var made = create(own, 'map', lat, lon, zoom);
    vector = own;
    G = made.G;
    map = made.map;
    zoomBox = made.zoomBox;
    routeOnHover(map.getContainer());
    calm(map.getContainer());
    var mine = map;
    map.getContainer().addEventListener('mousemove', function (e) {
      if (!e.target.closest('.leaflet-control')) odczyt.move(e, function (e) { return mine === map ? map.mouseEventToLatLng(e) : null; });
    });
    if (own) map.onBusy = showBusy;
    else {
      map.on('zoomend resize', showTipped);
      map.on('move', uncover);
      map.on('tooltipclose', function () { setTimeout(uncover); });  // w chwili zdarzenia chmurka jeszcze stoi
      // Leaflet przy zbliżaniu palcami przesuwa kolorowe pola, ale ich nie skaluje; wracają przerysowane (drawCrowd)
      map.on('zoomstart', function () { gestosc.canvas.style.visibility = 'hidden'; });
      // Przy oddalaniu napisy siatki maleją razem z oczkami, żeby z nich nie wystawały; potem drawGrid stawia dopasowane
      map.on('zoomanim', function (e) { shrinkGrid(e.zoom); placeFrame(e); });
      map.on('zoom', function () { shrinkGrid(map.getZoom()); });  // palcami
      map.on('resize', drawScale);  // silnik „wektor” zgłasza zmianę rozmiaru jako „move”
    }
    $('map').classList.toggle('far', map.getZoom() < 9);
  }
  function drawScale() {
    skala.draw(map, { unit: $('skala-jednostka').value, pion: $('skala-pion').checked }, 13 * app.textSize());
  }
  // przyciski, podziałka i okienko zakładek powstają raz i przechodzą na każdą następną mapę
  function mount() {
    var corner = map.getContainer().querySelector('.leaflet-bottom.leaflet-left');
    // na dole stoi podziałka, a w telefonie z lewej odczyt środka mapy
    map.getContainer().querySelector('.leaflet-top.leaflet-' + (Pomoc.phone() ? 'right' : 'left')).appendChild(gestosc.box);
    corner.appendChild(skala.box);
    drawScale();
    buttons.forEach(function (b) { zoomBox.appendChild(b); });
    var controls = map.getContainer().querySelector('.leaflet-control-container');
    [bookmarks.veil, bookmarks.panel, odczyt.box].forEach(function (part) { controls.appendChild(part); });
    if (odczyt.target) odczyt.box.parentNode.appendChild(odczyt.target);
  }
  function useEngine(own) {
    var c = map.getCenter(), zoom = map.getZoom();
    closeTip();
    showBusy(false);
    dropBase(baseLayer);
    dropBase(oldLayer);
    map.remove();
    blank('map');
    // wszystko, co leżało na starej mapie, zniknęło razem z nią; zostają same punkty śladów
    markers = Object.create(null);
    Object.keys(tracks).forEach(function (name) { tracks[name].line = null; tracks[name].dots = {}; });
    gridLayers = [];
    hover = [];
    hovered = null;
    crowdLayer = baseLayer = oldLayer = area = null;
    baseKey = '';
    build(own, c.lat, c.lng, zoom);
    mount();
    listeners.forEach(function (l) { map.on(l[0], l[1]); });
    app.moved();  // stacje i ślady rysują się od nowa z listy
  }
  // dawniej były to dwa pola, stąd dwa klucze; gdy zostały włączone oba, liczą się kilometry
  var oneScale = $('skala-jednostka');
  oneScale.value = localStorage.getItem('skala-km') !== '0' ? 'km' : localStorage.getItem('skala-mile') !== '0' ? 'mile' : '';
  oneScale.onchange = function () {
    Pomoc.later(this, 'skala-km', this.value === 'km' ? '1' : '0');
    Pomoc.later(this, 'skala-mile', this.value === 'mile' ? '1' : '0');
    drawScale();
  };
  $('skala-pion').checked = localStorage.getItem('skala-pion') === '1';
  $('skala-pion').onchange = function () { Pomoc.later(this, 'skala-pion', this.checked ? '1' : '0'); drawScale(); };
  var skala = window.Skala(), gestosc = window.Gestosc();
  build(localStorage.getItem('mapa-silnik') !== '', view.lat || 52.1, view.lon || 19.4, view.zoom || 6);

  // przyciski mapy w jednym słupku: + i − (na komputerze), moja lokalizacja, zakładki…; pełny ekran osobno w prawym górnym rogu
  function mapButton(title, icon, action) {
    var a = L.DomUtil.create('a', 'map-button');
    a.href = '#';
    a.title = title;
    a.setAttribute('role', 'button');
    a.setAttribute('aria-label', title);
    a.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + icon + '"/></svg>';  // stały napis
    L.DomEvent.on(a, 'click', function (e) { L.DomEvent.preventDefault(e); action(); });
    L.DomEvent.disableClickPropagation(a);  // inaczej kliknięcie przycisku liczy się też jako kliknięcie w mapę
    return a;
  }
  function locationButton(action) {
    return mapButton(Jezyk.t('Moja lokalizacja'),
      'M8 3.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9M8 .5v3M8 12.5v3M.5 8h3M12.5 8h3M8 7.2a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6', action);
  }
  var ownButton = locationButton(showOwn);
  // cieniowanie: przycisk na mapie chodzi w kółko (wyłączone, zwykłe, mocne), to samo wybiera się w Ustawieniach
  var reliefButton = mapButton(Jezyk.t('Rzeźba terenu'), 'M1 13.5l4.5-8 2.8 5 2.2-3.500 4.500 6.500zM5.5 5.5l1.5 2.7', function () {
    setRelief({ '0': '', '': '2', '2': '0' }[rzezba.level()]);
  });
  function setRelief(level) {
    Pomoc.store('rzezba', level);
    setBase();
  }
  function showRelief() {
    var level = rzezba.level(), title = Jezyk.t('Rzeźba terenu') + ': ' + { '0': Jezyk.t('wyłączone'), '': Jezyk.t('zwykłe'), '2': Jezyk.t('mocne') }[level];
    reliefButton.title = title;
    reliefButton.setAttribute('aria-label', title);
    reliefButton.setAttribute('aria-pressed', level !== '0');
    // na mapie bez cieniowania lista pokazuje „wyłączone”; wybór zostaje zapamiętany na powrót
    $('cieniowanie').value = $('cieniowanie').disabled ? '0' : level;
  }
  $('cieniowanie').onchange = function () { Pomoc.later(this, 'rzezba', this.value); setBase(); };
  showRelief();
  var bookmarkButton = mapButton(Jezyk.t('Zakładki mapy'), 'M4 1.5h8v13l-4-3.500-4 3.500z', function () { bookmarks.toggle(); });
  var bookmarks = window.Zakladki(front, bookmarkButton, locator);
  front.on('move', drawScale);
  front.on('move', placeFrame);
  front.on('moveend', function () {
    var c = map.getCenter();
    localStorage.setItem('widok', JSON.stringify({ lat: c.lat, lon: c.lng, zoom: map.getZoom() }));
    $('map').classList.toggle('far', map.getZoom() < 9);
    area = null;
    drawCrowd();  // od razu, żeby pola nie mignęły w starym miejscu
    app.moved();
    drawGrid();
  });

  // --- siatka lokatorów (QTH): pięć poziomów jak w lokatorze, od pola JO do JO90mg55ab ---

  var gridLayers = [], gridTexts = [], gridZoom = 0, gridDark = false, gridOn = false, gridLevel = 5;  // do którego poziomu
  $('lokatory').onchange = function () { Pomoc.later(this, 'lokatory', this.value); drawGrid(); };
  function locator(lat, lon, level) {
    var x = lon + 180, y = lat + 90, up = 'ABCDEFGHIJKLMNOPQR', low = 'abcdefghijklmnopqrstuvwx';
    var name = up.charAt(Math.floor(x / 20)) + up.charAt(Math.floor(y / 10));
    if (level > 0) name += '' + Math.floor(x % 20 / 2) + Math.floor(y % 10);
    if (level > 1) name += low.charAt(Math.floor(x % 2 * 12)) + low.charAt(Math.floor(y % 1 * 24));
    if (level > 2) name += '' + Math.floor(x % (1 / 12) * 120) + Math.floor(y % (1 / 24) * 240);
    if (level > 3) name += low.charAt(Math.floor(x % (1 / 120) * 2880)) + low.charAt(Math.floor(y % (1 / 240) * 5760));
    return name;
  }
  // oczka w stopniach: JO, JO90, JO90mg, JO90mg55, JO90mg55ab
  var GRID_LEVELS = [[20, 10], [2, 1], [1 / 12, 1 / 24], [1 / 120, 1 / 240], [1 / 2880, 1 / 5760]];
  // napis przy lewym dolnym rogu oczka: lokator oczka albo współrzędne samego rogu, tak dokładne, jak trzeba na tym poziomie
  function gridText(kind, lat, lon, k) {
    if (kind === '1') return locator(lat + GRID_LEVELS[k][1] / 2, lon + GRID_LEVELS[k][0] / 2, k);
    if (kind === '2') return lat.toFixed([0, 0, 4, 4, 5][k]) + ' ' + lon.toFixed([0, 0, 4, 4, 5][k]);
    return Odczyt.minutes(lat, 2, 'NS', [0, 0, 1, 2, 3][k]) + ' ' + Odczyt.minutes(lon, 3, 'EW', [0, 0, 1, 2, 3][k]);
  }
  function edges(b) {  // Leaflet i wektor.js inaczej podają brzegi obszaru
    return b.getNorth ? { north: b.getNorth(), west: b.getWest(), south: b.getSouth(), east: b.getEast() } : { north: b.n, west: b.w, south: b.s, east: b.e };
  }
  function shrinkGrid(zoom) {
    var scale = Math.min(1, Math.pow(2, zoom - gridZoom));
    gridTexts.forEach(function (span) { span.style.transform = 'scale(' + scale + ')'; });
  }
  // Kliknięty kwadrat mieści się cały w oknie mapy, a czerwona obwódka pokazuje go przez chwilę i sama się rozpływa (style.css)
  var frame = null;  // { box, square }
  function frameSquare(square) {
    dropFrame();
    map.fitBounds(G.polyline(square).getBounds(), { padding: [10, 10], animate: false });
    frame = { box: el('div', 'grid-frame'), square: square };
    frame.box.addEventListener('animationend', dropFrame);
    placeFrame();
    map.getContainer().appendChild(frame.box);
  }
  function dropFrame() {
    if (frame && frame.box.parentNode) frame.box.parentNode.removeChild(frame.box);
    frame = null;
  }
  // Także przy przesuwaniu mapy. Na początku animacji przybliżania Leaflet podaje w „e” miejsce docelowe (center, zoom)
  // i obwódka dojeżdża do niego razem z mapą.
  function placeFrame(e) {
    if (!frame) return;
    var target = e && e.center ? e : null;
    function point(lat, lng) {
      var at = { lat: lat, lng: lng };
      return target ? map.layerPointToContainerPoint(map._latLngToNewLayerPoint(at, target.zoom, target.center).round()) : map.latLngToContainerPoint(at);
    }
    frame.box.classList.toggle('zooming', !!target);
    var a = point(frame.square[1][0], frame.square[0][1]);  // lewy górny róg
    var b = point(frame.square[0][0], frame.square[1][1]), half = Pomoc.hairline() / 2, style = frame.box.style;
    var left = Pomoc.crisp(a.x) - half, top = Pomoc.crisp(a.y) - half;  // na kreskach siatki
    style.left = left + 'px';
    style.top = top + 'px';
    style.width = Pomoc.crisp(b.x) + half - left + 'px';
    style.height = Pomoc.crisp(b.y) + half - top + 'px';
  }
  function drawGrid() {
    gridZoom = map.getZoom();
    gridLayers.forEach(function (l) { map.removeLayer(l); });
    gridLayers = [];
    gridTexts = [];
    if (!gridOn) return;
    // Poziomy są w sobie zagnieżdżone: przy przybliżaniu grubsze linie zostają na miejscu, a między nimi dochodzą
    // drobniejsze, gdy ich oczko ma już 20 px. Najdrobniejsze widoczne są słabsze, a całkiem drobne ledwo widać.
    var perDegree = map.worldSize() / 360, finest = 0;
    GRID_LEVELS.slice(0, gridLevel).forEach(function (l, k) {
      if (l[0] * perDegree >= 20) finest = k;
    });
    var b = map.getBounds().pad(0.3), inner = map.getBounds();  // zapas na przeciąganie
    var e = edges(b), south = Math.max(-80, e.south), north = Math.min(80, e.north), west = Math.max(-180, e.west), east = Math.min(180, e.east);
    var thin = Pomoc.hairline();
    // wszystkie kreski mają 1 px; główne wyróżnia jaśniejszy kolor, a na jasnej mapie, gdzie taki by znikł, żywszy
    var main = { color: gridDark ? '#e6f3fa' : '#2b7fb8', weight: thin, opacity: .6, crisp: true, noClip: true, interactive: false };  // przycinanie zaokrągla punkty
    var fine = { color: gridDark ? '#a8c4d4' : '#2f5368', weight: thin, opacity: .22, crisp: true, noClip: true, interactive: false };
    var faint = { color: fine.color, weight: thin, opacity: .13, crisp: true, noClip: true, interactive: false };
    function line(points, style) { gridLayers.push(G.polyline(points, style).addTo(map)); }
    // od najdrobniejszych, żeby główne leżały na wierzchu
    for (var k = finest; k >= 0; k--) {
      var dx = GRID_LEVELS[k][0], dy = GRID_LEVELS[k][1], parts = k ? Math.round(GRID_LEVELS[k - 1][0] / dx) : 0;
      var style = k < finest || !k ? main : dx * perDegree < 30 ? faint : fine;
      var i0 = Math.ceil((west + 180) / dx), i1 = Math.floor((east + 180) / dx);
      var j0 = Math.ceil((south + 90) / dy), j1 = Math.floor((north + 90) / dy), i, j;
      if (i1 - i0 > 300 || j1 - j0 > 300) continue;
      // linie wspólne z grubszym poziomem rysuje tylko on
      for (i = i0; i <= i1; i++) if (!parts || i % parts) line([[south, i * dx - 180], [north, i * dx - 180]], style);
      for (j = j0; j <= j1; j++) if (!parts || j % parts) line([[j * dy - 90, west], [j * dy - 90, east]], style);
    }
    var kind = $('lokatory').value;
    if (kind === '0') return;
    var seen = edges(inner), fit = gridFit(kind, seen, perDegree, finest), k = fit.level, cx = GRID_LEVELS[k][0], cy = GRID_LEVELS[k][1];
    function label(at, name, square) {
      var text = el('div'), span = text.appendChild(el('span', gridDark ? 'dark' : '', name));
      span.style.fontSize = fit.size + 'px';
      gridTexts.push(span);
      var from = null;
      span.addEventListener('mousedown', function (e) { from = e; });
      // kliknięcie dopasowuje kwadrat do okna; przeciągnięcie za napis przesuwa mapę, a dwuklik przybliża jak wszędzie
      span.onclick = function (e) {
        e.stopPropagation();  // to nie jest kliknięcie w mapę
        if (from && Math.abs(e.clientX - from.clientX) + Math.abs(e.clientY - from.clientY) > 5) return;
        single(function () { frameSquare(square); });
      };
      gridLayers.push(G.marker(at, { icon: G.divIcon({ className: 'grid-label', iconSize: [0, 0], html: text }), keyboard: false, interactive: false }).addTo(map));
    }
    // Napis stoi w lewym dolnym rogu oczka, a gdy ten róg jest poza ekranem, w widocznej części: przy lewym brzegu mapy
    // i nad podziałką. Dzięki temu duży kwadrat też jest podpisany.
    var upDegree = perDegree / Math.cos(seen.south * Math.PI / 180), SCALE = 50;
    for (var x = Math.floor((seen.west + 180) / cx); x * cx - 180 < seen.east; x++) {
      for (var y = Math.floor((seen.south + 90) / cy); y * cy - 90 < seen.north; y++) {
        var lat = y * cy - 90, lon = x * cx - 180;
        var bottom = lat < seen.south ? seen.south + SCALE / upDegree : lat, left = Math.max(lon, seen.west);
        if ((Math.min(lon + cx, seen.east) - left) * perDegree < fit.width + 8) continue;
        if ((Math.min(lat + cy, seen.north) - bottom) * upDegree < fit.size + 4) continue;
        label([bottom, left], gridText(kind, lat, lon, k), [[lat, lon], [lat + cy, lon + cx]]);
      }
    }
  }
  // Najdrobniejszy poziom, którego napisy mieszczą się w oczkach, i wielkość liter: od zwykłej w dół, aż się zmieszczą.
  // Gdy byłyby już nieczytelne albo oczka są węższe niż CELL (napisy zasłaniałyby mapę), podpisany jest tylko kwadrat nadrzędny.
  function gridFit(kind, seen, perDegree, finest) {
    var USUAL = 10 * scales.z, LEAST = Math.min(USUAL, 8), LINE = 1.15, CELL = 100;  // LINE: wysokość wiersza, ta sama w style.css
    var ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '600 100px "Barlow", "DejaVu Sans", sans-serif';
    // oczka są najniższe tam, gdzie mapa jest najbliżej równika
    var low = seen.south < 0 && seen.north > 0 ? 0 : Math.min(Math.abs(seen.south), Math.abs(seen.north));
    for (var k = finest; ; k--) {
      if (k && GRID_LEVELS[k][0] * perDegree < CELL) continue;
      var wide = 0;
      [[seen.south, seen.west], [seen.north, seen.east]].forEach(function (at) {
        // najszersze znaki, jakie mogą tu stać, żeby wielkość nie skakała przy przesuwaniu
        var widest = gridText(kind, at[0], at[1], k).replace(/\d/g, '0').replace(/[a-x]/g, 'm');
        wide = Math.max(wide, ctx.measureText(widest).width / 100);
      });
      var width = GRID_LEVELS[k][0] * perDegree - 8, height = GRID_LEVELS[k][1] * perDegree / Math.cos(low * Math.PI / 180) - 4;
      var size = Math.min(USUAL, width / wide, height / LINE);
      if (size >= LEAST || !k) return { level: k, size: size, width: wide * size };
    }
  }
  // Przycisk i pole w Ustawieniach pokazują i chowają siatkę; liczbę poziomów (1 … 5) wybiera się tylko tam
  var gridButton = mapButton(Jezyk.t('Siatka lokatorów'), 'M1.5 1.5h13v13h-13zM5.8 1.5v13M10.2 1.5v13M1.5 5.8h13M1.5 10.2h13', function () {
    Pomoc.store('siatka-widac', gridOn ? '0' : '1');
    readGrid();
    drawGrid();
  });
  $('siatka').onchange = function () {
    if (localStorage.getItem('siatka-widac') === null) localStorage.setItem('siatka-widac', gridOn ? '1' : '0');  // starszy zapis miał widoczność w samym poziomie
    Pomoc.later(this, 'siatka-poziom', this.value);
    readGrid();
    drawGrid();
  };
  $('siatka-widac').onchange = function () {
    Pomoc.later(this, 'siatka-widac', this.checked ? '1' : '0');
    readGrid();
    drawGrid();
  };
  function readGrid() {
    var level = Pomoc.kept('siatka-poziom'), shown = Pomoc.kept('siatka-widac');
    // do 1.0.9 poziom 0 znaczył „bez siatki”, a jeszcze wcześniej była sama „siatka” (1 zwykła, 2 gęsta)
    gridOn = shown === null ? +(level === null ? localStorage.getItem('siatka') : level) > 0 : shown === '1';
    gridLevel = /^[1-5]$/.test(level) ? +level : 5;
    $('siatka').value = gridLevel;
    $('siatka-widac').checked = gridOn;
    var title = Jezyk.t('Siatka lokatorów') + ': ' + (gridOn ? Jezyk.t('włączona') : Jezyk.t('wyłączona'));
    gridButton.title = title;
    gridButton.setAttribute('aria-label', title);
    gridButton.setAttribute('aria-pressed', gridOn);
  }

  var odczyt = window.Odczyt(front, locator, seatTools);
  L.DomEvent.disableClickPropagation(odczyt.box);

  // przełączniki mapy tak, jak je ostatnio zostawiono; rzeźbę i tło pod znakiem pokazuje setBase
  readGrid();
  var text = localStorage.getItem('lokatory');  // „1” z dawnego pola wyboru to nadal lokatory
  $('lokatory').value = /^[0-3]$/.test(text) ? text : '1';
  $('temperatury').checked = localStorage.getItem('temperatury') === '1';
  $('dymki').checked = localStorage.getItem('dymki') !== '0';
  $('rozsuwanie').checked = localStorage.getItem('rozsuwanie') !== '0';
  showHover();
  $('slady-wiek').value = localStorage.getItem('okres-sladow') || '120';
  $('gestosc').checked = localStorage.getItem('gestosc') !== '0';
  drawScale();
  // Przyciski mapy leżą w rzędzie na górze mapy, gdy mapa jest za niska na słupek
  function tooLow() {
    var high = map.getContainer().clientHeight, visible = [].filter.call(zoomBox.children, function (b) { return !b.hidden; });
    if (!high || !visible.length) return false;  // mapa schowana albo przyciski jeszcze nie stoją
    var credit = map.getContainer().querySelector('.leaflet-control-attribution');  // napis o źródle mapy stoi pod słupkiem
    return visible.length * visible[0].offsetHeight + (credit ? credit.offsetHeight : 0) + 16 > high;
  }
  function layTools() {
    if (!odczyt) return;  // mapa dopiero powstaje
    var row = tooLow(), corner = map.getContainer().querySelector('.leaflet-bottom.leaflet-right');
    document.documentElement.classList.toggle('narzedzia-poziomo', row);
    // przenoszenie przelicza układ strony, a to woła się przy każdej klatce przeciągania podziału
    if (row && zoomBox.parentNode !== corner.parentNode) corner.parentNode.appendChild(zoomBox);
    else if (!row && zoomBox.parentNode !== corner) corner.insertBefore(zoomBox, corner.firstChild);
    seatTools();  // odczyt ma teraz inną szerokość
  }
  // Rząd przycisków stoi z prawej, na równi z odczytem współrzędnych, a gdy się obok niego nie mieści, pod nim.
  // Legenda gęstości schodzi wtedy w telefonie pod oba
  function seatTools() {
    if (!odczyt) return;
    zoomBox.style.top = '';
    if (!document.documentElement.classList.contains('narzedzia-poziomo')) return;
    var read = odczyt.box, beside = read.offsetLeft + read.offsetWidth + 4 <= zoomBox.offsetLeft;
    if (!read.hidden && !beside) zoomBox.style.top = read.offsetTop + read.offsetHeight + 4 + 'px';
    if (Pomoc.phone()) document.documentElement.style.setProperty('--narzedzia', zoomBox.offsetTop + zoomBox.offsetHeight + 'px');
  }
  window.addEventListener('resize', function () { requestAnimationFrame(layTools); });
  var gearNext = 'set-mapa-wyglad';  // kolejne kliknięcia otwierają na zmianę obie sekcje mapy
  var gearButton = mapButton(Jezyk.t('Ustawienia mapy'),
    'M6.81 2.84L7.00 0.87L9.00 0.87L9.19 2.84L10.81 3.51L12.33 2.25L13.75 3.67L12.49 5.19L13.16 6.81L15.13 7.00L15.13 9.00L13.16 9.19L12.49 10.81L13.75 12.33L12.33 13.75L10.81 12.49L9.19 13.16L9.00 15.13L7.00 15.13L6.81 13.16L5.19 12.49L3.67 13.75L2.25 12.33L3.51 10.81L2.84 9.19L0.87 9.00L0.87 7.00L2.84 6.81L3.51 5.19L2.25 3.67L3.67 2.25L5.19 3.51zM8 5.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8',
    function () { app.openSettings(gearNext); gearNext = gearNext === 'set-mapa-wyglad' ? 'set-mapa-opcje' : 'set-mapa-wyglad'; });
  buttons = [ownButton, bookmarkButton, reliefButton, gridButton, gearButton];
  mount();
  layTools();

  function showOwn() {
    var config = app.config();
    if (!config) return;
    if (config.lat === null) return app.openSettings('set-stacja');  // nie ma pozycji: tam się ją ustawia
    map.setView([config.lat, config.lon], Math.max(map.getZoom(), 13));
  }

  $('fullscreen').onclick = toggleFullscreen;
  function toggleFullscreen() {
    // okno programu (aprs-okno) samo przełącza pełny ekran po zmianie tytułu
    if (window.aprsOkno) {
      var title = document.title;
      if (title === 'APRS-EKRAN') return;
      document.title = 'APRS-EKRAN';
      setTimeout(function () { document.title = title; }, 300);
      return;
    }
    if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen).call(document);
    else enterFull(function (why) { window.alert(Jezyk.t('Przeglądarka nie pozwoliła na pełny ekran') + (why ? ': ' + why : '')); });
  }
  function isFull() { return !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement); }
  function enterFull(refused) {
    var root = document.documentElement, enter = root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen;
    if (!enter) return refused('');  // iPhone nie ma tego wcale
    var asked = enter.call(root);
    if (asked && asked.catch) asked.catch(function (e) { refused(e.message); });  // starsze przeglądarki nic nie zwracają
  }
  // Przeładowanie strony wyrzuca z pełnego ekranu, a wrócić wolno dopiero po dotknięciu: robi to pierwsze, gdziekolwiek trafi
  window.addEventListener('beforeunload', function () { if (isFull()) sessionStorage.setItem('pelny-ekran', '1'); });
  if (sessionStorage.getItem('pelny-ekran')) {
    sessionStorage.removeItem('pelny-ekran');
    document.addEventListener('click', function back(e) {
      document.removeEventListener('click', back, true);
      if (!$('fullscreen').contains(e.target) && !isFull()) enterFull(function () { /* zostaje ikonka na belce */ });
    }, true);
  }

  // Co rysuje tło przy obecnych ustawieniach: to samo biorą mapa główna i mała
  function chosen() {
    var config = app.look(), mapState = app.mapState();
    // „Dokładna” bez pobranego pliku: zamiast pustego tła mapa z paczki
    var offline = config.map === 'offline' && !!mapState.version;
    var simple = config.map === 'prosta' || config.map === 'offline' && !offline, own = config.map === 'wektor';
    var tiles = !simple && !own;  // gotowe obrazki przelicza kolory.js; mapa prosta i wektorowa mają palety
    var tone = config.map_tone, dark = wektorSilnik.dark(tone);
    var kind = own ? 'wektor' : simple ? 'prosta' : offline ? 'plik' : 'osm';
    return { kind: kind, own: own, simple: simple, offline: offline, tiles: tiles, tone: tone, dark: dark, grid: grid(kind === 'osm'), state: mapState };
  }
  function setBase() {
    var config = app.look(), look = chosen(), kind = look.kind, own = look.own, tiles = look.tiles, tone = look.tone;
    gridDark = look.dark;
    app.useKind(kind);
    reliefButton.hidden = $('cieniowanie').disabled = tiles;  // kafelki z internetu i z pliku mają swoje tło
    $('cieniowanie-blokada').hidden = !tiles;
    showRelief();
    window.Wyglad.set(config.theme, tone);
    localStorage.setItem('mapa-silnik', own ? 'wektor' : '');  // od tego silnika strona zacznie następnym razem
    if (own !== vector) useEngine(own);
    if (!own && setGrid(map, look.grid)) {  // stare kafelki nie pasują już rozmiarem
      dropBase(baseLayer);
      dropBase(oldLayer);
      baseLayer = oldLayer = null;
    }
    layTools();
    // Klucz ma tylko to, od czego zależy sam obrazek: zmiana samego motywu nie rusza mapy
    var key = [kind].concat(look.offline ? [look.state.version, tone, app.mapSize()] : tiles ? [tone] : [tone, app.mapSize(), scales.d, rzezba.level()])
      .concat(own ? [] : [look.grid.pixels, look.grid.tile]).join('|');
    drawPlate();
    drawGrid();
    drawCrowd();
    if (key === baseKey) return;
    var sameKind = baseKey.split('|')[0] === kind;
    baseKey = key;
    dropBase(oldLayer);
    oldLayer = null;
    // Ta sama mapa w innych kolorach: stara zostaje pod spodem, aż nowa się narysuje. Inny rodzaj znika od razu.
    if (sameKind && baseLayer) { quiet(baseLayer); oldLayer = baseLayer; } else dropBase(baseLayer);
    baseLayer = null;
    showBusy(false);
    if (vector) return map.setStyle(tone, app.mapSize(), scales.d);
    baseLayer = makeLayer(look);
    baseLayer.on('loading', function () { showBusy(true); });
    baseLayer.on('load', function () {
      showBusy(false);
      dropLater(300);  // nowe kafelki pojawiają się stopniowo przez 0,2 s
    });
    baseLayer.addTo(map);
    align(map);
    dropLater(8000);  // gdyby nowa mapa nie doszła
  }
  function makeLayer(look) {
    var g = look.grid;
    if (look.offline) {
      var layer = Kolory.file(protomapsL.leafletLayer({
        url: location.origin + '/map.pmtiles?v=' + look.state.version, flavor: look.dark ? 'dark' : 'light', lang: 'pl', maxDataZoom: look.state.zoom || 14,
        attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://protomaps.com">Protomaps</a>',
        updateWhenZooming: false, keepBuffer: 3, tileSize: g.tile
      }), look.tone);
      layer.tileSize = g.pixels;  // bok płótna
      wyraznaMapa(layer, look.dark);
      scaleLabels(layer.labelRules, scales.n);
      return layer;
    }
    if (look.simple) return prostaLayer(look.tone, app.mapSize(), scales.d, g);
    return Kolory.tiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, keepBuffer: 3, updateWhenZooming: false, tileSize: g.tile, zoomOffset: g.up, className: g.times > 1 ? 'powiekszone' : '',
      attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>'
    }, look.tone);
  }
  // Mała mapa w okienku (pozycja beacona): ten sam silnik i to samo tło co główna. Powstaje przy każdym otwarciu
  // od nowa, bo rodzaj mapy mógł się w międzyczasie zmienić.
  function mini(id, lat, lon, zoom) {
    var look = chosen(), layer = null;
    blank(id);
    var made = create(look.own, id, lat, lon, zoom);
    if (!made.zoomBox.firstChild) made.zoomBox.parentNode.removeChild(made.zoomBox);  // pusta ramka po plusie i minusie
    function lay() {
      if (look.own) return made.map.setStyle(look.tone, app.mapSize(), scales.d);
      look = chosen();
      if (layer) made.map.removeLayer(layer);
      setGrid(made.map, look.grid);
      layer = makeLayer(look).addTo(made.map);
    }
    lay();
    align(made.map);
    openMinis().push({ map: made.map, lay: lay });
    return made;
  }
  // Przyciski mapki okienka: pełny ekran (rozciąga ją na całą stronę, bo prawdziwego iPhone nie ma) i „Moja lokalizacja”.
  // Po zmniejszeniu `centre` ustawia wybrane miejsce na środku.
  var stretched = null;  // kliknięcie, które zmniejsza rozciągniętą mapkę
  Pomoc.onEscape(6, function () { return !!stretched; }, function () { stretched(); });
  function miniTools(made, locate, centre) {
    var box = made.map.getContainer(), bar = el('div', 'leaflet-control leaflet-bar');
    var button = bar.appendChild(mapButton(Jezyk.t('Pełny ekran'), 'M1.5 5.5v-4h4M10.5 1.5h4v4M14.5 10.5v4h-4M5.5 14.5h-4v-4', toggle));
    function toggle() {
      var on = box.classList.toggle('na-ekran');
      stretched = on ? toggle : null;
      button.setAttribute('aria-pressed', on);
      made.map.invalidateSize();
      if (!on) centre();
    }
    bar.appendChild(locationButton(locate));
    box.querySelector('.leaflet-top.leaflet-right').appendChild(bar);
  }
  // Wskazywanie miejsca na mapce okienka: myszą klik, a w telefonie, gdzie palec jest niedokładny, celownik i „Ustaw”
  function spot(made, action) {
    if (!Pomoc.phone()) {
      made.map.on('click', function (e) { single(function () { action(e.latlng); }); });  // dwuklik tylko przybliża
      return;
    }
    var controls = made.map.getContainer().querySelector('.leaflet-control-container');
    var button = el('button', 'main leaflet-control ustaw-miejsce', Jezyk.t('Ustaw'));
    button.type = 'button';
    button.onclick = function () { action(made.map.getCenter()); };
    L.DomEvent.disableClickPropagation(button);
    controls.appendChild(window.Odczyt.target());
    controls.appendChild(button);
  }
  // zdjęta warstwa nie może już ruszać napisu „Rysuję mapę”
  function quiet(layer) { layer.off('loading').off('load'); }
  function dropBase(layer) {
    if (!layer) return;
    quiet(layer);
    map.removeLayer(layer);
  }
  function dropLater(wait) {
    var layer = oldLayer;
    if (layer) setTimeout(function () {
      if (layer !== oldLayer) return;  // już zdjęta
      dropBase(layer);
      oldLayer = null;
    }, wait);
  }

  // apla pod znakiem stacji: dopóki nikt nie kliknął, tak jak dany wygląd miał ją dotąd (Ciemny i APRSdroid bez)
  function drawPlate() {
    var saved = Pomoc.kept('apla'), theme = app.look().theme;
    var on = saved ? saved === '1' : theme !== 'ciemny' && theme !== 'aprsdroid';
    $('apla').checked = on;
    document.documentElement.classList.toggle('apla', on);
    document.documentElement.classList.toggle('bez-apli', !on);
  }
  $('apla').onchange = function () { Pomoc.later(this, 'apla', this.checked ? '1' : '0'); drawPlate(); };

  // mapa z pliku sama rysuje napisy: każdy krój w jej regułach powiększamy o tyle, ile mówią „Nazwy”
  function scaleLabels(rules, k) {
    var done = [];
    function walk(o) {
      if (!o || typeof o !== 'object' || done.indexOf(o) >= 0) return;
      done.push(o);
      if (o.font && typeof o.font.get === 'function' && done.indexOf(o.font) < 0) {
        var get = o.font.get;
        done.push(o.font);
        o.font.get = function () {
          return String(get.apply(this, arguments)).replace(/([\d.]+)px/, function (all, px) { return (px * k) + 'px'; });
        };
      }
      Object.keys(o).forEach(function (name) { if (name !== 'font') walk(o[name]); });
    }
    (rules || []).forEach(walk);
  }

  // --- stacje ---

  // nagłówek chmurki: ikona APRS i znak; stacji punktu śladu może już nie być w programie
  function tipCall(s, name) {
    var call = el('b', s && !isRadio(s) ? 'aprsis' : 'radio', name);
    if (s) call.insertBefore(symbol(s.symbol), call.firstChild);
    return call;
  }
  function tip(s) {
    var box = el('div');
    var eterion = s.own || s.app === Pomoc.ETERION, call = tipCall(s, s.name);
    if (eterion) {  // ikonka programu przed znakiem zamiast wiersza „Program”
      var logo = call.insertBefore(el('img', 'logo'), call.lastChild);
      logo.src = 'icon.svg';
      logo.alt = Pomoc.ETERION;
    }
    box.appendChild(call);
    // każdy rodzaj wiadomości ma swój kolor (style.css, „.tip-…”), żeby dało się je złapać wzrokiem
    var d = distance(s);
    function line(kind, text) { if (text) box.appendChild(el('div', 'tip-' + kind, text)); }
    line('meta', heardText(s));
    if (d) line('where', Jezyk.t('{0} od Ciebie, azymut {1}°').replace('{0}', kmText(d.km)).replace('{1}', d.bearing));
    line('move', [motionText(s), s.altitude ? Jezyk.t('{0} m n.p.m.').replace('{0}', s.altitude) : ''].filter(Boolean).join(', '));
    if (s.weather) line('weather', weatherText(s.weather));
    line('comment', s.comment);
    line('status', s.status);
    if (s.app && !eterion) line('meta', Jezyk.t('Program') + ': ' + s.app);
    if (s.ts) line('meta', Jezyk.t('Ostatnia ramka') + ': ' + new Date(s.ts * 1000).toLocaleString('pl-PL'));
    if (s.path) box.appendChild(el('code', 'raw', s.path));
    var buttons = el('div', 'tip-buttons');
    function action(cls, text, run) {
      var b = buttons.appendChild(el('button', cls, text));
      L.DomEvent.disableClickPropagation(b);  // to nie jest kliknięcie w mapę
      b.onclick = function () { closeTip(); run(s.name); };
      return b;
    }
    if (takesMessages(s)) {
      var write = action('main write-tip', '', app.openChat);
      write.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-koperta"/></svg>';
      write.title = Jezyk.t('Wyślij depeszę');
      write.setAttribute('aria-label', write.title);
    }
    if (asks(s)) action('write-tip', Jezyk.t('Odpytaj'), app.ask);
    ['weather', 'telemetry'].forEach(function (kind) {
      if (s[kind]) action('write-tip', Jezyk.t(app.chartTitles[kind]), function (name) { app.openCharts(name, kind); });
    });
    if (buttons.firstChild) box.appendChild(buttons);
    return box;
  }

  // Chmurka stacji na mapie: po kliknięciu zostaje (zamyka ją klik w mapę albo Esc), po najechaniu, gdy tak wybrano
  var tipped = null;
  function withClose(box) {  // krzyżyk w rogu chmurki; ma stać przed treścią, żeby tekst go opływał
    var x = Pomoc.shutButton(closeTip);
    L.DomEvent.disableClickPropagation(x);
    box.insertBefore(x, box.firstChild);
    return box;
  }
  function clickTip(m, content) {
    m.bindTooltip(function () { return withClose(content()); }, tipOptions());
    // Leaflet sam pokazuje chmurkę po najechaniu i po kliknięciu; tu otwiera ją tylko openTip
    if (!vector) m.off('mouseover').off('mouseout').off('click');
  }
  // Dwuklik zmienia przybliżenie, więc nie może otworzyć chmurki: kliknięcie w obiekt czeka, czy nie przyjdzie drugie.
  // Chmurki z najechania nie ma też chwilę po dwukliku (mapa podsuwa ikony pod kursor) i po dotknięciu (telefon udaje mysz).
  var clicked = 0, noPeek = 0;
  function single(action) {
    var second = clicked;
    clearTimeout(clicked);
    clicked = second ? 0 : setTimeout(function () { clicked = 0; action(); }, 300);
  }
  function calm(container) {
    container.addEventListener('touchstart', function () { noPeek = Date.now() + 1000; }, { capture: true, passive: true });
    container.addEventListener('dblclick', function (e) {
      if (e.target.closest('.leaflet-tooltip, .leaflet-control')) return;
      clearTimeout(clicked);
      clicked = 0;
      noPeek = Date.now() + 1000;
      closeTip();
    });
  }
  function openTip(m) {
    if (tipped && tipped !== m) tipped.closeTooltip();
    tipped = m;
    showTipped();
  }
  function choose(name, m) {  // klik w ikonę stacji albo punkt jej śladu: cała trasa na czerwono i chmurka
    app.select(name);
    openTip(m);
  }
  // Leaflet zna tylko stałą stronę, więc miejsce wyliczamy sami i podajemy mu jako przesunięcie
  function showTipped() {
    if (!tipped || !$('dymki').checked) return;  // wyłączone dymki: szczegóły zostają w bocznym panelu
    tipped.openTooltip();
    if (vector || !tipped.isTooltipOpen()) return;  // wektor.js ustawia chmurkę sam
    var t = tipped.getTooltip(), node = t.getElement(), size = map.getSize();
    var point = map.latLngToContainerPoint(tipped.getLatLng()), gap = 18 * scales.a;
    var at = tipped.shift ? point.add(tipped.shift) : point;  // rozsunięta stacja stoi obok swojego punktu
    var spot = window.ustawChmurke(node, at.x, at.y, gap, size.x, size.y);
    window.ogonekChmurki(node, spot, gap);
    t.options.offset = L.point(Math.round(spot[0] - point.x + node.offsetWidth / 2), Math.round(spot[1] - point.y + node.offsetHeight));
    t.setLatLng(tipped.getLatLng());  // przelicza położenie bez budowania treści od nowa
    uncover();
  }
  // Leaflet trzyma chmurkę w warstwie mapy, pod guzikami i podziałką, więc te, na które zachodzi, na ten czas chowamy
  function uncover() {
    var t = tipped && tipped.isTooltipOpen && tipped.isTooltipOpen() && tipped.getTooltip().getElement(), box = t && t.getBoundingClientRect();
    Array.prototype.forEach.call(map.getContainer().querySelectorAll('.leaflet-control-container .leaflet-control, .celownik, .odczyt'), function (c) {
      var r = box && c.getBoundingClientRect();
      c.classList.toggle('pod-chmurka', !!box && r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom);
    });
  }
  function closeTip() {
    if (tipped) tipped.closeTooltip();
    tipped = peeked = null;
  }
  var peeked = null, before = null;  // chmurka z najechania znika po zjechaniu, z kliknięcia zostaje
  function peek(m) {
    if ($('najazd').value !== 'chmurka' || tipped === m || Date.now() < noPeek) return;
    before = tipped;
    openTip(m);
    peeked = m;
  }
  function unpeek(m) {
    if (peeked !== m || tipped !== m) return;
    peeked = null;
    if (before && map.hasLayer(before)) openTip(before);
    else closeTip();
  }
  front.on('click', closeTip);
  front.on('click', function (e) {
    if (document.body.classList.contains('picking')) return;  // wtedy klik wskazuje pozycję stacji
    var name = trackAt(map.latLngToContainerPoint(e.latlng));
    if (name) single(function () { app.select(name, false, 0); });  // wybór zapala ślad, z boku ostatnia ramka
  });
  Pomoc.onEscape(1, function () { return !!tipped; }, closeTip);

  // Przy dużym oddaleniu i wielu stacjach zamiast ikon i śladów są kolorowe pola z liczbą stacji (gestosc.js).
  // Gdy stacji jest mało, ikony mówią więcej. Dwa progi, żeby widok nie skakał, gdy liczba waha się przy jednym.
  var CROWD_ZOOM = 7, CROWD_FROM = 100, CROWD_TO = 70;
  var crowd = false, crowdLayer = null;
  function drawCrowd() {
    var config = app.config(), stations = app.stations(), view = map.getBounds(), points = [], all = [];
    if (!config) return;
    if ($('gestosc').checked && map.getZoom() <= CROWD_ZOOM) Object.keys(stations).forEach(function (name) {
      var s = stations[name];
      if (s.lat === undefined || !heardShown(s)) return;
      all.push([s.lat, s.lon]);
      if (shown(s)) points.push([s.lat, s.lon]);
    });
    // Pola albo ikony i skala kolorów nie zależą od „z ostatnich”: zmiana przedziału zmienia tylko barwy pól
    var seen = all.filter(function (p) { return view.contains(p); }).length, was = crowd;
    crowd = seen >= (crowd ? CROWD_TO : CROWD_FROM);
    gestosc.box.hidden = !crowd;
    if (crowd) {
      var a = edges(view.pad(0.3));  // zapas na przeciąganie
      var at = gestosc.draw(points, a, map.worldSize(), app.look().map_tone, all);
      gestosc.canvas.style.visibility = '';
      if (crowdLayer) crowdLayer.setLatLng(at);
      else {
        var html = el('div');
        html.appendChild(gestosc.canvas);
        crowdLayer = G.marker(at, { icon: G.divIcon({ className: 'crowd', iconSize: [0, 0], html: html }), keyboard: false, interactive: false, zIndexOffset: vector ? 0 : -10000 }).addTo(map);
      }
    } else if (crowdLayer) {
      map.removeLayer(crowdLayer);
      crowdLayer = null;
    }
    if (crowd !== was) app.moved();  // ikony i ślady znikają albo wracają
  }
  $('gestosc').onchange = function () {
    Pomoc.later(this, 'gestosc', this.checked ? '1' : '0');
    drawCrowd();
  };

  // ikona znika z mapy, a z rozsuniętej grupy razem ze swoją kreską; jedna pozostała wraca na miejsce
  function dropMarker(name) {
    var m = markers[name];
    if (!m) return;
    if (spreadOf(m)) {
      var i = spread.items.map(function (it) { return it.m; }).indexOf(m);
      spread.items.splice(i, 1);
      if (spread.items.length < 2) collapse();
      else drawSpokes();
    }
    map.removeLayer(m);
    delete markers[name];
  }
  function drawStation(name, fresh) {
    var s = app.station(name), m = markers[name];
    if (!s || s.lat === undefined || !shown(s)) {
      dropMarker(name);
      dropTrack(name);
      return;
    }
    if (!area) area = map.getBounds().pad(0.3);
    if (s.own && !s.own.gps) dropTrack(name);  // beacon stoi tam, gdzie go ustawiono; z lokalizacją z przeglądarki jedzie
    else growTrack(s);
    if (crowd && !s.own && name !== app.selected()) {  // przy kolorowych polach zostają tylko własne i wybrana
      dropMarker(name);
      return;
    }
    if (!area.contains([s.lat, s.lon]) && !spreadOf(m)) {  // ikony spoza ekranu nie są przetwarzane ani rysowane
      dropMarker(name);
      return;
    }
    var temp = temperature(s);
    var look = s.symbol + (isRadio(s) ? 'r' : 'n') + (temp === null ? '' : temp);
    if (!m) {
      var level = !s.own ? 0 : vector ? 1 : 1000;  // własne ikony nad pozostałymi
      m = markers[name] = G.marker([s.lat, s.lon], { keyboard: false, zIndexOffset: level });
      m.level = level;
      clickTip(m, function () { return tip(app.station(name)); });
      m.on('click', function () {
        single(function () {
          if (!map.hasLayer(m) || spiderfy(m)) return;
          peeked = null;
          choose(name, m);
        });
      });
    } else if (!spreadOf(m) && (m.getLatLng().lat !== s.lat || m.getLatLng().lng !== s.lon)) {
      m.setLatLng([s.lat, s.lon]);
    }
    if (m.look !== look) {
      m.look = look;
      var html = el('div');
      html.appendChild(symbol(s.symbol));
      html.appendChild(el('span', 'call', s.name));
      if (temp !== null) html.appendChild(el('span', 'temp ' + (temp <= 0 ? 'cold' : temp < 10 ? 'cool' : temp < 25 ? 'mild' : 'hot'), temp + '°'));
      m.setIcon(G.divIcon({ className: 'mark' + (isRadio(s) ? '' : ' net'), iconSize: iconSize(), html: html }));
      if (m.shift) shift(m, m.shift.x, m.shift.y);  // nowy obrazek wraca na środek punktu
    }
    if (!map.hasLayer(m)) m.addTo(map);
    if (tipped === m) showTipped();  // świeże dane w otwartej chmurce
    var node = m.getElement();
    node.classList.toggle('old', !s.own && now() - s.ts > OLD);
    if (fresh && mayPing(isRadio(s))) {
      m.odd = !m.odd;
      node.classList.toggle('new', m.odd);
      node.classList.toggle('again', !m.odd);
    }
  }
  // temperatura do pokazania przy stacji (całe stopnie) albo null; starszy niż godzina raport już nic nie mówi
  function temperature(s) {
    var w = s.weather;
    if (!$('temperatury').checked || !w || w.temperature === undefined || now() - (s.weather_ts || s.ts) > OLD) return null;
    return Math.round(w.temperature);
  }
  $('slady-wiek').onchange = function () {
    localStorage.setItem('okres-sladow', this.value);
    app.moved();  // ślady przerysowują się od razu
  };
  $('rozsuwanie').onchange = function () {
    Pomoc.later(this, 'rozsuwanie', this.checked ? '1' : '0');
    if (!this.checked) collapse();
  };
  /* Po najechaniu na stację jest jeden dymek albo żaden: sam znak (gdy znaków nie widać na stałe) albo chmurka z danymi */
  function showHover() {
    var hidden = Pomoc.kept('znaki-najechanie') === '1';
    var kept = Pomoc.kept('najazd') || (hidden ? 'znak' : 'chmurka');
    var mode = kept === 'znak' && !hidden ? 'nic' : kept;  // znak widoczny na stałe nie ma czego dodać
    $('znaki-stale').checked = !hidden;
    $('najazd').value = mode;
    $('najazd').querySelector('[value=znak]').disabled = !hidden;
    document.documentElement.classList.toggle('znaki-najechanie', hidden);
    document.documentElement.classList.toggle('najazd-znak', mode === 'znak');
  }
  $('znaki-stale').onchange = function () {
    Pomoc.later(this, 'znaki-najechanie', this.checked ? '0' : '1');
    showHover();
  };
  $('najazd').onchange = function () {
    Pomoc.later(this, 'najazd', this.value);
    showHover();
  };
  $('dymki').onchange = function () {
    Pomoc.later(this, 'dymki', this.checked ? '1' : '0');
    if (!this.checked) closeTip();
  };
  $('temperatury').onchange = function () {
    Pomoc.later(this, 'temperatury', this.checked ? '1' : '0');
    app.moved();
  };
  // Każda animacja odrysowuje mapę bez przerwy, a z APRS-IS ramki lecą po kilkanaście na sekundę. Radio pokazujemy
  // zawsze, z internetu najwyżej jedną falę i jedno kółko na kilkanaście sekund.
  var NET_PAUSE = 15000, nextNet = { wave: 0, ping: 0 }, pings = [];
  function netTurn(what) {
    var t = Date.now();
    if (t < nextNet[what]) return false;
    nextNet[what] = t + NET_PAUSE;
    return true;
  }
  function mayPing(radio) {
    var t = Date.now();
    pings = pings.filter(function (p) { return t - p < 1200; });
    return pings.length < 3 && (radio || netTurn('ping')) && pings.push(t) > 0;
  }
  // --- ramka na mapie: fala wokół nadającej stacji, kreski po drodze ramki i do adresata ---

  var waves = 0;
  $('fale').checked = localStorage.getItem('fale') !== '0';
  $('fale').onchange = function () { Pomoc.later(this, 'fale', this.checked ? '1' : '0'); };
  function placeOf(call) {
    var s = app.station(call);
    return s && s.lat !== undefined ? [s.lat, s.lon] : null;
  }
  // kreski połączeń: droga ramki, depesza i podpowiadana ścieżka; cieńsze od śladów stacji
  // Droga ramki od nadającego: digi, przez które przeszła, bramka, która oddała ją do internetu, a dla ramki
  // z radia na końcu my, w miejscu naszej ikony (beacon może stać gdzie indziej niż stacja w ustawieniach).
  // Stacje o nieznanej pozycji są pomijane.
  function frameRoute(tx, path, radio) {
    var me = app.config().call, mine = radio && tx !== me && placeOf(me), route = [], last = -1, q = -1;
    path.forEach(function (hop, i) {
      if (hop.slice(-1) === '*') last = i;
      if (/^qA/.test(hop)) q = i;
    });
    [tx].concat(path.slice(0, last + 1), q < 0 ? [] : path.slice(q + 1, q + 2)).forEach(function (hop) {
      var at = placeOf(hop.replace('*', ''));
      if (at) route.push(at);
    });
    if (mine) route.push(mine);
    return route;
  }

  // --- po najechaniu na ikonę: chmurka (gdy wybrana) i droga ostatniej ramki stacji, z kółkami na przystankach ---

  var hover = [], hovered = null;
  function hideRoute() {
    hover.forEach(function (layer) { map.removeLayer(layer); });
    hover = [];
    hovered = null;
  }
  function showRoute(name) {
    if (name === hovered) return;
    hideRoute();
    var s = app.stations()[name];
    if (!s || !app.config() || s.path === undefined) return;
    hovered = name;
    var heard = s.heard || {}, radio = (heard.radio || 0) >= (heard.aprsis || 0) && !!heard.radio;
    var route = frameRoute(s.gate || s.sender || s.name, s.path ? s.path.split(',') : [], radio);
    if (route.length < 2) return;
    hover.push(G.polyline(route, { color: '#e8590c', weight: 2 * 1.5, dashArray: '8 7', interactive: false }).addTo(map));
    route.slice(1).forEach(function (at) {
      var dot = el('div');
      hover.push(G.marker(at, { icon: G.divIcon({ className: 'przystanek', iconSize: [10, 10], html: dot }), keyboard: false, interactive: false }).addTo(map));
    });
  }
  function routeOnHover(container) {
    function iconOf(e) { return e.target.closest ? e.target.closest('.leaflet-marker-icon.mark') : null; }
    function nameOf(icon) { return Object.keys(markers).filter(function (n) { return markers[n].getElement() === icon; })[0]; }
    container.addEventListener('mouseover', function (e) {
      var icon = iconOf(e);
      if (!icon) return;
      var name = nameOf(icon);
      if (!name) return;
      showRoute(name);
      peek(markers[name]);
    });
    container.addEventListener('mouseout', function (e) {
      var icon = iconOf(e);
      if (!icon || icon.contains(e.relatedTarget)) return;
      hideRoute();
      var name = nameOf(icon);
      if (name) unpeek(markers[name]);
    });
  }

  // punkcik „ustawiono” w miejscu wskazanym na mapie; po 2 s znika
  function confirmPlace(at) {
    var html = el('div'), on = map;  // zanim zniknie, mapa może być już inna
    html.appendChild(el('i'));
    html.appendChild(el('span', '', Jezyk.t('ustawiono')));
    var dot = G.marker(at, { icon: G.divIcon({ className: 'ustawiono', iconSize: [0, 0], html: html }), keyboard: false, interactive: false, zIndexOffset: 10000 }).addTo(map);
    setTimeout(function () { on.removeLayer(dot); }, 2000);
  }
  // wskazany beacon: zostaje, dopóki ktoś nie kliknie mapy, innego beacona albo nie wyjdzie z listy
  var marked = null;
  function markPlace(at, code) {
    if (marked) marked.on.removeLayer(marked.mark);
    marked = null;
    if (!at) return;
    var html = el('div');
    html.appendChild(window.Odczyt.target());
    html.appendChild(symbol(code));
    var mark = G.marker(at, { icon: G.divIcon({ className: 'wskazany', iconSize: [0, 0], html: html }), keyboard: false, interactive: false, zIndexOffset: 10000 }).addTo(map);
    marked = { on: map, mark: mark };
  }
  front.on('click', function () { markPlace(null); });
  function radiate(f) {
    var config = app.config();
    if (!$('fale').checked || crowd || document.hidden || !config || waves >= 3) return;  // przy kolorowych polach bez fal i kresek
    if (f.source === 'radio' && !$('show-radio').checked || f.source === 'aprsis' && !$('show-aprsis').checked) return;
    // nadający to nadawca z nagłówka ramki (przy obiektach i bramkach inny niż stacja z treści)
    var path = f.raw.split(':')[0].split(/[>,]/), tx = path.shift(), from = placeOf(tx);
    path.shift();  // adres docelowy to nazwa programu, nie stacja
    if (!from) return;
    var route = frameRoute(tx, path, f.source === 'radio');
    var to = f.kind === 'wiadomosc' && f.to && placeOf(f.to), view = map.getBounds();
    if (!route.concat(to ? [to] : []).some(function (p) { return view.contains(p); })) return;  // poza ekranem
    if (f.source === 'aprsis' && !netTurn('wave')) return;
    var made = [], html = el('div'), on = map;  // zanim fala zgaśnie, mapa może być już inna
    html.appendChild(el('i'));
    html.appendChild(el('i'));
    made.push(G.marker(from, { icon: G.divIcon({ className: 'wave', iconSize: [0, 0], html: html }), keyboard: false, interactive: false }).addTo(map));
    if (route.length > 1) made.push(G.polyline(route, { color: '#f2780c', weight: 1.5, opacity: 0.85, interactive: false }).addTo(map));
    var writer = placeOf(f.sender) || from;
    if (to) made.push(G.polyline([writer, to], { color: '#d6246e', weight: 1.5, dashArray: '6 6', interactive: false }).addTo(map));
    waves++;
    setTimeout(function () {
      waves--;
      made.forEach(function (layer) { on.removeLayer(layer); });
    }, 2200);
  }
  // punkty śladu z wybranego okresu i jeden przed nim: tam stacja stała, gdy okres się zaczął. Bez niego stacja,
  // która w tym czasie ruszyła się raz, nie miałaby kreski wcale. Bez ruchu w tym okresie nie ma śladu.
  function trackPoints(t) {
    var age = +$('slady-wiek').value;
    if (!age) return t.points;
    var from = now() - age * 60, i = t.points.length;
    while (i && t.points[i - 1][2] >= from) i--;
    return i < t.points.length ? t.points.slice(Math.max(0, i - 1)) : [];
  }
  function growTrack(s) {
    var t = tracks[s.name], last = t && t.points[t.points.length - 1];
    if (!t) t = tracks[s.name] = { points: [], line: null, shown: 0 };
    var moved = !last || last[0] !== s.lat || last[1] !== s.lon;
    if (moved) t.points.push([s.lat, s.lon, s.ts]);
    if (t.points.length > 500) t.points.shift();
    var pts = trackPoints(t), changed = pts.length !== t.shown;
    t.shown = pts.length;
    // ślad rysujemy, gdy część jego punktów (co dziesiąty) jest na ekranie, nawet jeśli sama stacja już nie
    // ślad rysujemy, gdy jego obszar (choćby częściowo) leży na ekranie, także gdy nie widać wszystkich punktów
    var box = [90, 180, -90, -180];  // s, w, n, e
    pts.forEach(function (p) { box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]); });
    var v = area.getSouth ? [area.getSouth(), area.getWest(), area.getNorth(), area.getEast()] : [area.s, area.w, area.n, area.e];
    var seen = box[0] <= v[2] && box[2] >= v[0] && box[1] <= v[3] && box[3] >= v[1];
    var want = pts.length > 1 && ((!crowd && $('show-tracks').checked && seen) || s.name === app.selected());  // przy kolorowych polach ślad tylko wybranej stacji
    if (want && !t.line) t.line = G.polyline(pts, { interactive: false }).addTo(map);
    else if (want && (moved || changed)) t.line.setLatLngs(pts);
    else if (!want && t.line) { map.removeLayer(t.line); t.line = null; }  // ślad ma być i już jest: zostaje
    if (t.line) t.line.setStyle(s.name === app.selected() ? { color: '#e8590c', weight: 4, opacity: 1 } : { color: isRadio(s) ? '#0b7a75' : '#6a4fb3', weight: 2.5, opacity: .7 });
  }
  // beacon z pozycją z przeglądarki: ostatni punkt jedzie razem z nim, na stałe zostają tylko wskazane przez program
  function extend(name, lat, lon, ts, keep) {
    var t = tracks[name] || (tracks[name] = { points: [], line: null, shown: 0 }), point = [lat, lon, ts];
    if (t.points.length && t.points[t.points.length - 1].live) t.points.pop();
    point.live = !keep;
    t.points.push(point);
    t.shown = -1;  // liczba punktów bywa ta sama, a linię trzeba przerysować
  }
  // Ślad pod kliknięciem, z zapasem na palec; sprawdzamy sami, bo tak samo działa w obu silnikach
  function trackAt(at) {
    var found = null, best = 8;
    Object.keys(tracks).forEach(function (name) {
      if (!tracks[name].line) return;
      var before = null;
      trackPoints(tracks[name]).forEach(function (p) {
        var to = map.latLngToContainerPoint({ lat: p[0], lng: p[1] });
        if (before) {
          var dx = to.x - before.x, dy = to.y - before.y;
          var k = Math.max(0, Math.min(1, ((at.x - before.x) * dx + (at.y - before.y) * dy) / (dx * dx + dy * dy || 1)));
          var far = Math.hypot(before.x + k * dx - at.x, before.y + k * dy - at.y);
          if (far < best) { best = far; found = name; }
        }
        before = to;
      });
    });
    return found;
  }
  function dropTrack(name) {
    if (tracks[name] && tracks[name].line) { map.removeLayer(tracks[name].line); tracks[name].line = null; }
    if (tracks[name]) keepDots(tracks[name], {});
  }

  // --- punkty pośrednie śladów: kółka na załamaniach, po kliknięciu chmurka z godziną i prędkością ---

  var DOT_GAP = 14, DOTS_PER_TRACK = 60, DOTS_ALL = 250;  // gęściej i więcej tylko zapychałoby ekran i wyse
  function keepDots(t, wanted) {
    Object.keys(t.dots || {}).forEach(function (key) {
      if (!wanted[key]) { map.removeLayer(t.dots[key]); delete t.dots[key]; }
    });
  }
  function between(a, b) {  // kilometry
    var r = Math.PI / 180;
    var h = Math.pow(Math.sin((b[0] - a[0]) * r / 2), 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.pow(Math.sin((b[1] - a[1]) * r / 2), 2);
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function pointTip(name, i) {
    var t = tracks[name], p = t.points[i], before = t.points[i - 1], box = el('div');
    var s = app.stations()[name];
    box.appendChild(tipCall(s, name));
    var lines = [p[2] ? stamp(p[2]) + ', ' + ago(p[2]) : ''];
    if (before) {
      var km = between(before, p), sec = p[2] - before[2];
      // prędkość wynika z dwóch pozycji; przy odstępie kilku sekund byłaby przypadkowa
      if (sec >= 5) lines.push(Jezyk.t('średnio {0} km/h od poprzedniego punktu').replace('{0}', Math.round(km / sec * 3600)));
      lines.push((sec > 0 ? Jezyk.t('odcinek {0} w {1}').replace('{1}', sec < 90 ? Math.round(sec) + ' s' : Math.round(sec / 60) + ' min') : Jezyk.t('odcinek {0}')).replace('{0}', kmText(km)));
    }
    var far = distance({ lat: p[0], lon: p[1] });
    if (far) lines.push(Jezyk.t('{0} od Ciebie, azymut {1}°').replace('{0}', kmText(far.km)).replace('{1}', far.bearing));
    lines.push(Jezyk.t('punkt {0} z {1}').replace('{0}', i + 1).replace('{1}', t.points.length));
    lines.filter(Boolean).forEach(function (line) { box.appendChild(el('div', '', line)); });
    return box;
  }
  function addDot(name, p, color) {
    var dot = el('div'), s = app.stations()[name];
    dot.appendChild(el('i')).style.borderColor = color;
    // znak jak przy ikonie stacji (te same klasy, więc i kolory motywu); widać go po najechaniu
    dot.appendChild(el('div', 'mark' + (s && !isRadio(s) ? ' net' : ''))).appendChild(el('span', 'call', name));
    var m = G.marker([p[0], p[1]], { keyboard: false, zIndexOffset: vector ? 0 : -1000 });
    m.setIcon(G.divIcon({ className: 'track-dot', iconSize: [18, 18], html: dot }));
    clickTip(m, function () { return pointTip(name, Math.max(0, tracks[name].points.indexOf(p))); });
    m.on('click', function () {
      single(function () {
        if (!map.hasLayer(m)) return;
        peeked = null;
        app.select(name, false, p[2]);
        openTip(m);
      });
    });
    m.spot = name + ' ' + p[0] + ' ' + p[1];
    m.addTo(map);
    m.getElement().addEventListener('mouseenter', function () { peek(m); });
    m.getElement().addEventListener('mouseleave', function () { unpeek(m); });
    // wybór stacji rysuje punkty od nowa (inny kolor, pełny ślad z programu): otwarta chmurka przechodzi na nowy punkt
    if (tipped && tipped.spot === m.spot) {
      if (peeked === tipped) peeked = m;
      openTip(m);
    }
    return m;
  }
  function drawDots() {
    var scale = map.worldSize(), view = map.getBounds().pad(0.1), left = DOTS_ALL;
    function xy(p) {
      var sin = Math.sin(p[0] * Math.PI / 180);
      return [p[1] / 360 * scale, Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) * scale];
    }
    // wybrana stacja pierwsza, żeby limit nie zabrał jej punktów
    Object.keys(tracks).filter(function (name) {
      return tracks[name].line || Object.keys(tracks[name].dots || {}).length;
    }).sort(function (a, b) { return (b === app.selected()) - (a === app.selected()); }).forEach(function (name) {
      var t = tracks[name], wanted = {}, n = 0;
      var pts = t.line ? trackPoints(t) : [];  // te same punkty co linia: kółko bez kreski wyglądałoby na zgubiony ślad
      if (pts.length > 1) {  // zero, gdy od narysowania linii wszystkie zdążyły się zestarzeć
        var color = t.line.style ? t.line.style.color : t.line.options.color;
        var near = xy(pts[pts.length - 1]);  // najnowszy punkt zasłania ikona stacji
        for (var i = pts.length - 2; i >= 0 && n < DOTS_PER_TRACK && left > 0; i--) {
          var p = pts[i], at = xy(p);
          if (Math.abs(at[0] - near[0]) < DOT_GAP && Math.abs(at[1] - near[1]) < DOT_GAP) continue;
          near = at;
          if (!view.contains([p[0], p[1]])) continue;
          var key = p.join() + color;
          wanted[key] = true;
          n++;
          left--;
          t.dots = t.dots || {};
          if (!t.dots[key]) t.dots[key] = addDot(name, p, color);
        }
      }
      keepDots(t, wanted);
    });
  }

  // --- stacje leżące na sobie: klik rozkłada je w okrąg, z liniami do punktu wyjścia ---

  // Cała rozsunięta grupa wisi na jednym punkcie mapy (`center`), a na boki odsuwa ją tylko margines w pikselach,
  // więc przy zmianie przybliżenia, także w trakcie animacji, jedzie razem i się nie rozjeżdża.
  var spread = null;  // {center, items: [{m, at}], lines}: `at` to pozycja stacji sprzed rozłożenia
  // przesuwa znacznik o x, y pikseli od jego punktu na mapie; 0, 0 przywraca
  function shift(m, x, y) {
    var node = m.getElement();
    m.shift = x || y ? { x: x, y: y } : null;
    if (!node) return;
    node.style.marginLeft = x - parseFloat(node.style.width) / 2 + 'px';
    node.style.marginTop = y - parseFloat(node.style.height) / 2 + 'px';
  }
  function spreadOf(m) {
    return !!spread && spread.items.some(function (it) { return it.m === m; });
  }
  // rozsunięte stacje na wierzchu: Leaflet sam ustawia z-index przy każdym przesunięciu, więc używamy jego offsetu
  function raise(m, on) {
    var node = m.getElement();
    if (!node) return;  // stacja już zniknęła z mapy
    if (m.setZIndexOffset) m.setZIndexOffset(on ? 5000 : m.level);
    else node.style.zIndex = on ? 3 : m.level || '';  // wektor: wyżej niż zwykłe ikony, niżej niż chmurka
    node.classList.toggle('rozsuniety', on);  // cień, który przyciemnia to, co pod spodem
    // napis rozsuniętej stacji bez przezroczystości motywu (apla daje półprzezroczyste tło)
    var call = node.querySelector('.call');
    if (call) call.style.backgroundColor = on ? solid(getComputedStyle(call).backgroundColor) : '';
  }
  // kreski i kółko w środku grupy to znaczniki z DOM: leżą nad nieprzezroczystym tłem, którego nie da się narysować pod spodem na płótnie
  function decor(at, width, height, css, over) {
    var part = el('div');
    part.style.cssText = 'width:100%;height:100%;' + css;
    return G.marker(at, { icon: G.divIcon({ className: 'kreska-rozsuniecia', iconSize: [width, height], html: part }), keyboard: false, interactive: false, zIndexOffset: vector ? 2 : over || 4500 }).addTo(map);
  }
  // kreska ze środka grupy do punktu odsuniętego o x, y pikseli
  function spoke(at, x, y) {
    var line = decor(at, Math.hypot(x, y), 1.5, 'background:#8a8f96;transform:rotate(' + Math.atan2(y, x) * 180 / Math.PI + 'deg)');
    shift(line, x / 2, y / 2);
    return line;
  }
  function hub(at) {
    var d = 7;
    return decor(at, d, d, 'box-sizing:border-box;border-radius:50%;background:#fff;border:1.5px solid #8a8f96', 4600);  // Leaflet układa też według położenia: kółko nad końcami kresek
  }
  function solid(color) {
    var n = (color || '').match(/[\d.]+/g);
    if (!n || n.length < 3) return '';
    if (n.length === 4 && +n[3] === 0) return '';  // brak tła zostaje brakiem
    return 'rgb(' + n[0] + ', ' + n[1] + ', ' + n[2] + ')';
  }
  function collapse() {
    if (!spread) return;
    spread.items.forEach(function (it) {
      shift(it.m, 0, 0);
      it.m.setLatLng(it.at);
      raise(it.m, false);
    });
    spread.lines.forEach(function (line) { map.removeLayer(line); });
    spread = null;
  }
  // Miejsca napisu i temperatury znacznika względem środka jego ikony, tak jak je naprawdę rysuje przeglądarka
  function labels(m) {
    var node = m.getElement(), half = iconSize()[0] / 2;
    return ['.call', '.temp'].map(function (sel) { return node.querySelector(sel); }).filter(function (part) { return part && part.offsetWidth; })
      .map(function (part) {
        var a = part.getBoundingClientRect(), o = node.getBoundingClientRect();
        return { l: a.left - o.left - half, r: a.right - o.left - half, t: a.top - o.top - half, b: a.bottom - o.top - half };
      });
  }
  // wspólne pole dwóch prostokątów, z 2 px zapasu, żeby napisy się nie stykały
  function covered(a, b) {
    return Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l) + 2) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t) + 2);
  }
  // Punkty na okręgu wokół środka `c` (w pikselach ekranu). Obraca całą grupę i w razie potrzeby powiększa okrąg (tym
  // bardziej, im więcej stacji), tak żeby napisy jak najmniej zasłaniały inne napisy, ikony i kreski. Stacje spoza
  // grupy też omija, choć z mniejszą wagą niż własne.
  function ringPoints(group, c, step) {
    var size = iconSize()[0], n = group.length, base = Math.max(step, n * step / (2 * Math.PI));
    var parts = group.map(labels);
    function shift(box, x, y) { return { l: box.l + x, r: box.r + x, t: box.t + y, b: box.b + y }; }
    var square = { l: -size / 2, r: size / 2, t: -size / 2, b: size / 2 }, near = [];
    Object.keys(markers).forEach(function (name) {
      var o = markers[name], p = map.latLngToContainerPoint(o.getLatLng());
      if (group.indexOf(o) >= 0 || !map.hasLayer(o) || Math.hypot(p.x - c.x, p.y - c.y) > base * 2.1 + 200) return;
      [square].concat(labels(o)).forEach(function (box) { near.push(shift(box, p.x, p.y)); });
    });
    var best = null, bestScore = Infinity;
    [1, 1.2, 1.45, 1.75, 2.1].forEach(function (k) {
      var R = base * k;
      for (var deg = -90; deg < 270; deg += 3) {
        var pts = [], boxes = [], icons = [], spokes = [], score = (R - base) * n * 3;  // mniejszy okrąg, gdy nic to nie psuje
        for (var i = 0; i < n; i++) {
          var a = deg * Math.PI / 180 + 2 * Math.PI * i / n;
          var x = c.x + R * Math.cos(a), y = c.y + R * Math.sin(a);
          pts.push({ x: x, y: y });
          boxes.push(parts[i].map(function (box) { return shift(box, x, y); }));
          icons.push(shift(square, x, y));
          for (var f = 0.2; f < 0.7; f += 0.15) spokes.push({ l: c.x + f * (x - c.x) - 1, r: c.x + f * (x - c.x) + 1, t: c.y + f * (y - c.y) - 1, b: c.y + f * (y - c.y) + 1 });
        }
        boxes.forEach(function (mine, p) {
          mine.forEach(function (box) {
            for (var q = 0; q < n; q++) {
              if (p === q) continue;
              score += covered(box, icons[q]);
              if (q > p) boxes[q].forEach(function (other) { score += 2 * covered(box, other); });
            }
            spokes.forEach(function (dot) { score += covered(box, dot); });
            near.forEach(function (other) { score += covered(box, other) / 2; });
          });
        });
        icons.forEach(function (icon) { near.forEach(function (other) { score += covered(icon, other) / 2; }); });
        if (score < bestScore) { bestScore = score; best = pts; }
      }
    });
    return best;
  }
  // true, gdy klik rozłożył nakładające się stacje; klik w już rozłożoną albo samotną stację idzie do jej wyboru
  function spiderfy(m) {
    if (spreadOf(m)) return false;
    collapse();
    if (!$('rozsuwanie').checked || crowd) return false;  // przy agregacji (kolorowe pola) nie ma czego rozsuwać
    var size = iconSize()[0], c = map.latLngToContainerPoint(m.getLatLng());
    // ikona z nazwą wystaje poza kwadrat ikony, więc za nakładające się uznajemy stacje bliżej niż 30 px
    var near = Object.keys(markers).map(function (name) { return markers[name]; }).map(function (o) {
      var p = map.latLngToContainerPoint(o.getLatLng());
      return { m: o, d: Math.hypot(p.x - c.x, p.y - c.y) };
    }).filter(function (x) { return map.hasLayer(x.m) && x.d < 30; });
    // rozsuwamy najwyżej 5 najbliższych: reszta zostaje na swoim miejscu
    var group = near.sort(function (a, b) { return a.d - b.d; }).slice(0, 5).map(function (x) { return x.m; });
    if (group.length < 2) return false;
    // środek grupy: geometryczny środek ikon, które system złapał, a nie miejsce kliknięcia
    var sum = { x: 0, y: 0 };
    group.forEach(function (o) { var p = map.latLngToContainerPoint(o.getLatLng()); sum.x += p.x; sum.y += p.y; });
    c = { x: sum.x / group.length, y: sum.y / group.length };
    var center = map.containerPointToLatLng(c), step = size + 8 * scales.a;
    group.forEach(function (o) { raise(o, true); });  // wychodzą na wierzch i pokazują napisy, zanim je zmierzymy
    var points = ringPoints(group, c, step);
    spread = { center: center, items: [], lines: [] };
    group.forEach(function (o, i) {
      spread.items.push({ m: o, at: o.getLatLng() });
      o.setLatLng(center);
      shift(o, points[i].x - c.x, points[i].y - c.y);
    });
    drawSpokes();
    closeTip();  // chmurka dopiero przy drugim kliknięciu w rozsuniętą stację, nie zasłania rozsuniętych
    return true;
  }
  function drawSpokes() {
    spread.lines.forEach(function (line) { map.removeLayer(line); });
    spread.lines = spread.items.map(function (it) { return spoke(spread.center, it.m.shift.x, it.m.shift.y); }).concat(hub(spread.center));
  }
  // klik w mapę zwija grupę; z odczekaniem, bo dwuklik przybliża i grupy ma nie ruszać
  front.on('click', function () { single(collapse); });

  // --- droga ramki przy podpowiadaniu ścieżki ---

  var pathShown = null;  // ścieżka pokazana na mapce okienka: { on, layers, view }
  // Odcinki ścieżki od naszej stacji; bez znanych pozycji nie ma czego rysować. Digi przy ścieżce
  // podstawowej (`skill`) to możliwości, a nie kolejne skoki, więc do każdego idzie osobna kreska.
  function pathRoutes(item, digis, peer) {
    var config = app.config();
    if (!item || config.lat === null) return [];
    var me = [config.lat, config.lon], end = peer && app.stations()[peer];
    var points = item.digis.filter(function (n) { return digis[n] && digis[n].lat !== undefined; })
      .map(function (n) { return [digis[n].lat, digis[n].lon]; });
    if (item.skill) return points.map(function (p) { return [me, p]; });
    if (end && end.lat !== undefined) points.push([end.lat, end.lon]);
    return points.length ? [[me].concat(points)] : [];
  }
  function pathMark(on, name, at) {
    var icon = on.G.divIcon({ className: 'path-mark', iconSize: [0, 0], html: el('span', '', name) });
    return on.G.marker(at, { icon: icon, keyboard: false, interactive: false }).addTo(on.map);
  }
  // mapka okienka ścieżek: nasza stacja podpisana znakiem
  function pathMap(id) {
    var config = app.config(), known = config.lat !== null;
    var made = mini(id, known ? config.lat : 52.1, known ? config.lon : 19.4, known ? 9 : 6);
    if (known) pathMark(made, config.call, [config.lat, config.lon]);
    return made;
  }
  // Na mapce nie ma stacji, więc ścieżka dostaje ich znaki; po jej zdjęciu wraca poprzedni widok.
  function showPath(item, digis, peer, on) {
    if (pathShown) {
      pathShown.layers.forEach(function (layer) { pathShown.on.map.removeLayer(layer); });
      if (pathShown.view) pathShown.on.map.setView(pathShown.view[0], pathShown.view[1]);
      pathShown = null;
    }
    var routes = pathRoutes(item, digis, peer), all = [].concat.apply([], routes);
    if (!all.length) return;
    var lines = routes.map(function (points) {
      return on.G.polyline(points, { color: '#e8590c', weight: 1.5, dashArray: '8 7', interactive: false }).addTo(on.map);
    });
    var marks = item.digis.concat(peer || []).map(function (name) {
      var at = digis[name] && digis[name].lat !== undefined ? digis[name] : name === peer && app.stations()[name];
      return at && at.lat !== undefined ? pathMark(on, name, [at.lat, at.lon]) : null;
    }).filter(Boolean);
    pathShown = { on: on, layers: lines.concat(marks), view: null };
    var box = on.G.polyline(all).getBounds();  // granice umie policzyć każdy z silników mapy
    if (on.map.getBounds().contains(box)) return;
    pathShown.view = [on.map.getCenter(), on.map.getZoom()];
    on.map.fitBounds(box, { padding: [40, 40], maxZoom: on.map.getZoom() });
  }
  function hasPath(item, digis, peer) { return pathRoutes(item, digis, peer).length > 0; }


  // znaczniki mają rozmiar wpisany przy tworzeniu, więc po zmianie powiększenia powstają od nowa
  function rescale() {
    closeTip();
    Object.keys(tracks).forEach(function (name) { keepDots(tracks[name], {}); });
    collapse();
    Object.keys(markers).forEach(dropMarker);
    front.invalidateSize({ pan: false });
    drawGrid();
  }
  function setTrack(name, points) {
    dropTrack(name);
    tracks[name] = { points: points, line: null };
  }
  function forget(name) {
    dropTrack(name);
    delete tracks[name];
  }

  return { map: front, setBase: setBase, rescale: rescale, drawStation: drawStation, drawCrowd: drawCrowd, drawDots: drawDots,
    radiate: radiate, confirmPlace: confirmPlace, markPlace: markPlace, setTrack: setTrack, extend: extend, forget: forget, showPath: showPath, hasPath: hasPath, mini: mini, miniTools: miniTools, spot: spot, single: single, pathMap: pathMap };
};
