'use strict';
(function () {
  var LIST_LIMIT = 200, KIND = { pozycja: Jezyk.t('pozycja'), obiekt: Jezyk.t('obiekt'), pogoda: Jezyk.t('pogoda'), wiadomosc: Jezyk.t('depesza'),
    biuletyn: Jezyk.t('biuletyn'), status: Jezyk.t('status'), telemetria: Jezyk.t('telemetria'), inne: Jezyk.t('inne') };
  var SOURCE = { radio: Jezyk.t('Odebrana z eteru'), aprsis: Jezyk.t('Odebrana z internetu'), nadane: Jezyk.t('Nadana przez ten program') };
  var framesBusy = false, framesEnd = false, framesError = '', framesUnseen = 0, framesNext = null, framesAsk = 0, hiddenKinds = {}, frameText = '', frameTextTimer = 0;
  var $ = Pomoc.$, el = Pomoc.el, spin = Pomoc.spin, api = Pomoc.api, symbol = Pomoc.symbol, kmText = Pomoc.kmText, choice = Pomoc.choice;
  var twice = Pomoc.twice, failed = Pomoc.failed;
  var stations = Object.create(null), ownFrames = {}, frames = [], config = null, mapState = {}, clockShift = 0, tracksLoaded = false;
  var openBulletin = null;  // biuletyn otwarty w panelu stacji: { dir, sender, slot }, bo `id` zmienia się przy każdej powtórce
  var selected = null, stationFrom = 'stations', tab = 'stations', picking = false;
  var remote = null, remoteMe = null, shownRemote = null, following = false, followed = '', toldView = '', viewTimer = 0;
  var beaconState = {}, version = null, build = 0, boot = null, bulletins = [];
  var dirty = { map: Object.create(null), list: false, frames: false }, scheduled = false;

  // --- pomocnicze ---

  function now() { return Date.now() / 1000 + clockShift; }
  function ago(ts) {
    var s = Math.max(0, now() - ts);
    if (s < 60) return Jezyk.t('przed chwilą');
    if (s < 3600) return Jezyk.t('{0} min temu').replace('{0}', Math.floor(s / 60));
    if (s < 86400) return Jezyk.t('{0} godz. temu').replace('{0}', Math.floor(s / 3600));
    return Jezyk.t('{0} d temu').replace('{0}', Math.floor(s / 86400));
  }
  function clock(ts) {
    var d = new Date(ts * 1000);
    return d.toLocaleTimeString('pl-PL');
  }
  function stamp(ts) {
    var d = new Date(ts * 1000);
    return (d.toDateString() === new Date(now() * 1000).toDateString() ? '' : ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + ' ') + clock(ts);
  }
  function distance(s) {
    if (!config || config.lat === null || s.lat === undefined || s.own && s.name === config.call) return null;
    var r = Math.PI / 180, a = config.lat * r, b = s.lat * r, d = (s.lon - config.lon) * r;
    var h = Math.pow(Math.sin((b - a) / 2), 2) + Math.cos(a) * Math.cos(b) * Math.pow(Math.sin(d / 2), 2);
    var bearing = Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / r;
    return { km: 12742 * Math.asin(Math.min(1, Math.sqrt(h))), bearing: Math.round((bearing + 360) % 360) };
  }
  // raport w kawałkach: [rodzaj, napis]
  function weatherParts(w) {
    var out = [];
    function add(kind, key, unit, label) { if (w[key] !== undefined) out.push([kind, (label || '') + String(w[key]).replace('.', ',') + ' ' + unit]); }
    add('temp', 'temperature', '°C'); add('wilg', 'humidity', '%', Jezyk.t('wilg.') + ' '); add('cisn', 'pressure', 'hPa');
    add('wiatr', 'wind_speed', 'm/s', Jezyk.t('wiatr') + ' ' + (w.wind_direction !== undefined ? w.wind_direction + '° ' : '')); add('wiatr', 'wind_gust', 'm/s', Jezyk.t('porywy') + ' '); add('deszcz', 'rain_1h', 'mm/h', Jezyk.t('deszcz') + ' ');
    return out;
  }
  function weatherText(w) { return weatherParts(w).map(function (p) { return p[1]; }).join(', '); }
  // to samo, ale każda wielkość ma swój kolor (style.css, „.pogoda-…”)
  function weatherColored(w) {
    var box = el('span');
    weatherParts(w).forEach(function (p, i) {
      if (i) box.appendChild(document.createTextNode(', '));
      box.appendChild(el('span', 'pogoda-' + p[0], p[1]));
    });
    return box;
  }
  var COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function num(v) { return String(v).replace('.', ','); }
  // pełny raport do zakładki pogody: temperatura osobno, reszta w wierszach
  function weatherLines(w) {
    var air = [], wind = [], rain = [];
    if (w.humidity !== undefined) air.push(Jezyk.t('wilgotność') + ' ' + w.humidity + ' %');
    if (w.pressure !== undefined) air.push(Jezyk.t('ciśnienie') + ' ' + num(w.pressure) + ' hPa');
    if (w.wind_speed !== undefined) wind.push(Jezyk.t('wiatr') + ' ' + num(w.wind_speed) + ' m/s' +
      (w.wind_speed && w.wind_direction !== undefined ? ' ' + Jezyk.t('z {0}').replace('{0}', COMPASS[Math.round(w.wind_direction / 45) % 8]) + ' (' + w.wind_direction + '°)' : ''));
    if (w.wind_gust !== undefined) wind.push(Jezyk.t('porywy') + ' ' + num(w.wind_gust) + ' m/s');
    if (w.rain_1h !== undefined) rain.push(num(w.rain_1h) + ' ' + Jezyk.t('mm przez godzinę'));
    if (w.rain_24h !== undefined) rain.push(num(w.rain_24h) + ' ' + Jezyk.t('mm przez dobę'));
    if (w.rain_since_midnight !== undefined) rain.push(num(w.rain_since_midnight) + ' ' + Jezyk.t('mm od północy'));
    return [air.join(', '), wind.join(', '), rain.length ? Jezyk.t('deszcz') + ': ' + rain.join(', ') : ''].filter(Boolean);
  }
  // nazwy, jednostki i przeliczniki przychodzą osobnymi ramkami; bez nich pokazujemy surowe liczby
  function channels(t, def) {
    var names = def.PARM || [], units = def.UNIT || [], out = [];
    t.vals.forEach(function (v, i) {
      if (v === null) return;
      var e = def.EQNS && def.EQNS[i];
      if (e) v = e[0] * v * v + e[1] * v + e[2];
      out.push({ key: i, name: names[i] || Jezyk.t('Kanał {0}').replace('{0}', i + 1), unit: units[i] || '', value: Math.round(v * 1000) / 1000 });
    });
    return out;
  }
  function telemetryLines(s) {
    var t = s.telemetry, def = s.tdef || {}, names = def.PARM || [], units = def.UNIT || [];
    var lines = channels(t, def).map(function (c) { return c.name + ': ' + num(c.value) + (c.unit ? ' ' + c.unit : ''); });
    if (t.bits) {
      var named = [];
      for (var i = 0; i < 8; i++) {
        if (!names[5 + i]) continue;
        var on = t.bits.charAt(i) === (def.BITS ? def.BITS.charAt(i) : '1');
        named.push(names[5 + i] + ': ' + (on ? units[5 + i] || Jezyk.t('wł.') : Jezyk.t('wył.')));
      }
      lines.push(named.length ? named.join(', ') : Jezyk.t('bity') + ': ' + t.bits);
    }
    return lines;
  }
  function motionText(s) {
    if (!s.speed) return '';
    return s.speed + ' km/h' + (s.course ? ', ' + Jezyk.t('kurs') + ' ' + s.course + '°' : '');
  }
  // Moja stacja i włączone beacony są na mapie także wtedy, gdy nikt ich nie powtórzył:
  // miejsce, ikonę i opis mają z ustawień, a resztę z tego, co o nich słychać
  var pointed = null;  // miejsce stacji wskazane na mapie, jeszcze niezapisane: ikona stoi już tam
  function beaconOf(name) {
    if (!config || !name) return null;
    var b = config.beacons.filter(function (x) { return x.call === name; })[0];
    if (name !== config.call) return b && b.enabled ? b : null;
    // beacon stacji stojący tam, gdzie ona, przesunie się z nią po zapisaniu
    var at = pointed && (!b || b.lat === config.lat && b.lon === config.lon) ? pointed : b || config;
    return at.lat === null ? null : Object.assign({ symbol: '/-', comment: '' }, b, { lat: at.lat, lon: at.lon });
  }
  function ownNames() {
    if (!config) return [];
    var calls = config.beacons.map(function (b) { return b.call; });
    return (calls.indexOf(config.call) < 0 ? calls.concat(config.call) : calls).filter(beaconOf);
  }
  function station(name) {
    var b = beaconOf(name);
    if (!b) return stations[name];
    var s = Object.assign({ heard: {} }, stations[name]), f = ownFrames[name];
    if (f && !(s.ts > f.ts)) {  // nowsza od tego, co o mnie słychać, także nadana przeze mnie
      var last = fromFrame(f);
      Object.assign(s, { ts: last.ts, path: last.path, app: last.app, gate: last.gate, direct: last.direct,
        sent: f.source === 'nadane', heard: Object.assign({}, s.heard, last.heard) });
    }
    return Object.assign(s, { own: b, name: name, kind: 'stacja', symbol: b.symbol, comment: b.comment, lat: b.lat, lon: b.lon });
  }
  function isRadio(s) { return !!s.own || !!s.heard.radio; }
  // „z ostatnich”: jeden wybór dla mapy, listy stacji i ramek; pusty pokazuje wszystko, co program pamięta
  var savedPeriod = localStorage.getItem('okres-list'), period = savedPeriod === null ? 60 : +savedPeriod || 0;
  function recent(ts) { return !period || now() - ts <= period * 60; }
  function heardShown(s) { return isRadio(s) && $('show-radio').checked || !!s.heard.aprsis && $('show-aprsis').checked; }
  function shown(s) { return !!s.own || recent(s.ts) && heardShown(s); }
  function howHeard(s) {
    if (s.sent) return Jezyk.t('nadana przez Ciebie');
    if (!s.heard.radio) return Jezyk.t('z internetu');
    if (s.gate) return Jezyk.t('przez bramkę {0}').replace('{0}', s.gate);
    return s.direct ? Jezyk.t('z radia, bezpośrednio') : Jezyk.t('z radia, przez digi');
  }

  function heardText(s) {
    var beacon = s.own && config.transmit && s.own.enabled ? Jezyk.t('Beacon co {0} min').replace('{0}', s.own.minutes) : '';
    return [s.ts ? ago(s.ts) + ', ' + howHeard(s) : '', beacon].filter(Boolean).join(' · ');
  }

  // --- powiększenie: osobno tekst i osobno reszta interfejsu, pamiętane na tym komputerze ---

  // Powiększanie: każda rzecz osobno, wiersz −, wartość, +. Interfejs i rzeczy na mapie
  // są w jednym okienku, otwieranym z Ustawień → Interfejs i Ustawień → Mapa.
  // klucz, nazwa, co obejmuje
  var SCALE_ROWS = {
    interface: [['t', Jezyk.t('Rozmiar tekstu'), Jezyk.t('panel, listy, chmurki i skala mapy')], ['s', Jezyk.t('Odstępy'), Jezyk.t('marginesy')], ['u', Jezyk.t('Elementy'), Jezyk.t('przyciski, ikony i belki')]],
    map: [['a', Jezyk.t('Ikony stacji'), Jezyk.t('razem ze znakami')], ['z', Jezyk.t('Lokatory'), Jezyk.t('napisy na siatce')],
      ['d', Jezyk.t('Detale'), Jezyk.t('więcej lub mniej dróg i nazw, na końcu tereny i wody')]]
  };
  // wybór, przeliczanie i zmienne stylu są w wymiary.js, bo strona potrzebuje ich przed narysowaniem
  var scales = Wymiary.scales, real = Wymiary.real, usual = Wymiary.usual, textSize = Wymiary.textSize;
  // Rodzaj mapy (z mapa.js, setBase): „wektor” i „prosta” rysujemy sami, „plik” i „osm” to gotowe kafelki.
  // „Detale” działają na rysowanych przez nas.
  var mapKind = 'prosta';
  function choices(k) {
    if (k !== 'd' || mapKind === 'wektor') return Wymiary.choices[k];
    return mapKind === 'prosta' ? Wymiary.choices.d.slice(0, -1) : [];  // tereny i wody z +3 rysuje tylko wektorowa
  }
  function scaleOf(k) {  // wybór z innej mapy, przełożony na to, co da się na tej
    return k === 'd' && mapKind === 'prosta' ? Math.min(2, scales.d) : scales[k];
  }
  function applyScales() {
    Wymiary.apply();
    real.d = scaleOf('d');
  }
  var storedScales = Object.assign({}, scales);
  applyScales();

  // przy dużym powiększeniu pasek chowa mniej ważne pola, żeby reszta została w oknie
  function fitBar() {
    var bar = $('pasek'), boxes = ['.p-traffic', '#p-digi', '#p-range', '.p-lamps', '.p-clock', '#p-beacon', '#p-mode', '#p-last'].map(function (q) { return bar.querySelector(q); }).filter(Boolean);
    boxes.forEach(function (b) { b.classList.remove('ciasno'); });
    for (var i = 0; i < boxes.length && bar.scrollWidth > bar.clientWidth; i++) boxes[i].classList.add('ciasno');
  }
  function showScales() {
    Object.keys(SCALE_ROWS).forEach(function (name) {
      $(name + '-save').disabled = SCALE_ROWS[name].every(function (row) { return scales[row[0]] === storedScales[row[0]]; });
    });
    Object.keys(scales).forEach(function (k) {
      var able = choices(k), at = able.indexOf(scaleOf(k));
      $('scale-' + k).textContent = k === 'd' ? (scaleOf(k) > 0 ? '+' : '') + scaleOf(k) : Math.round(scaleOf(k) * 100) + '%';
      $('scale-' + k).disabled = !able.length;
      $('scale-' + k + '-less').disabled = at <= 0;
      $('scale-' + k + '-more').disabled = at === able.length - 1;
    });
    scaleNote('d', !choices('d').length && Jezyk.t('tylko mapa prosta i wektorowa'),
      Jezyk.t('Ta mapa to gotowe obrazki. „Detale” działają na mapie prostej i wektorowej.'));
  }
  // dopisek pod nazwą kontrolki, która na tej mapie może mniej; bez niego wraca zwykły opis
  function scaleNote(k, note, why) {
    var line = $('scale-' + k).parentNode;
    line.title = note ? why : '';
    line.querySelector('small').textContent = note || SCALE_ROWS.map.filter(function (row) { return row[0] === k; })[0][2];
  }
  function redrawScaled() {
    applyScales();
    showScales();
    fitBar();
    mapa.rescale();
    if (config) mapa.setBase();
    redrawAll();
    placeSizes.forEach(function (place) { place(); });
  }
  // zmiany widać od razu, ale zapisuje je dopiero „Zapisz” w okienku, każde swoje
  function storeScales(rows) {
    rows.forEach(function (row) { localStorage.setItem(Wymiary.storeKey(row[0]), storedScales[row[0]] = scales[row[0]]); });
    showScales();
  }
  function setScale(k, value) {
    if (value === undefined || value === scales[k]) return;
    scales[k] = value;
    redrawScaled();
  }
  function scaleRow(box, row) {
    var k = row[0], line = box.appendChild(el('div', 'line', '')), label = line.appendChild(el('span', 'what', row[1]));
    if (row[2]) label.appendChild(el('small', '', row[2]));
    function button(id, text, title, step) {
      var b = line.appendChild(el('button', step ? 'step' : 'now', text));
      b.type = 'button';
      b.id = id;
      b.title = row[1] + ': ' + title;
      b.setAttribute('aria-label', b.title);
      b.onclick = function () { setScale(k, step ? choices(k)[choices(k).indexOf(scaleOf(k)) + step] : usual(k)); };
    }
    button('scale-' + k + '-less', '−', k === 'd' ? Jezyk.t('mniej') : Jezyk.t('pomniejsz'), -1);
    button('scale-' + k, '', k === 'd' ? Jezyk.t('wróć do zwykłych') : Jezyk.t('wróć do 100%'), 0);
    button('scale-' + k + '-more', '+', k === 'd' ? Jezyk.t('więcej') : Jezyk.t('powiększ'), 1);
  }
  // wiersze jednego miejsca, a pod nimi przycisk zerujący tylko je
  function scaleList(box, rows) {
    rows.forEach(function (row) { scaleRow(box, row); });
    var reset = box.appendChild(el('div', 'foot', '')).appendChild(el('button', 'all', Jezyk.t('Zresetuj')));
    reset.type = 'button';
    reset.onclick = function () {
      rows.forEach(function (row) { scales[row[0]] = usual(row[0]); });
      redrawScaled();
    };
  }
  scaleList($('interface-sizes'), SCALE_ROWS.interface);
  scaleList($('map-sizes'), SCALE_ROWS.map);
  window.addEventListener('resize', function () { applyScales(); fitBar(); });
  showScales();
  fitBar();

  // --- mapa ---

  var wykresy = window.Wykresy({ api: api, stamp: stamp, channels: channels });
  var mapa = window.Mapa({
    stations: function () { return stations; }, station: station, config: function () { return config; }, selected: function () { return selected; }, mapState: function () { return mapState; },
    look: function () { return { map: field('map').value, map_tone: field('map_tone').value, theme: field('theme').value }; },  // także wybrane, a niezapisane
    scales: real, mapSize: Wymiary.mapSize, textSize: textSize, now: now, ago: ago, stamp: stamp, distance: distance, isRadio: isRadio, shown: shown, heardShown: heardShown,
    heardText: heardText, motionText: motionText, weatherText: weatherText, takesMessages: takesMessages, asks: asks,
    select: select, openSettings: openSettings,
    openChat: function (name) { depesze.write(name); }, ask: function (name) { zapytania.open(name); },
    openCharts: wykresy.open, chartTitles: wykresy.titles,
    useKind: function (kind) {
      if (kind === mapKind) return;
      mapKind = kind;
      applyScales();
      showScales();
    },
    moved: function () { redrawAll(); tellView(); }
  });
  var map = mapa.map;

  // --- podział okna: szerokość panelu, a na wąskim ekranie jego wysokość ---

  var split = $('split'), rootStyle = document.documentElement.style, splitQueued = null;
  function stacked() { return matchMedia('(orientation: portrait)').matches; }  // okno wyższe niż szersze
  function mainSize() { return stacked() ? split.parentNode.clientHeight : split.parentNode.clientWidth; }
  function sideName() { return stacked() ? '--side-h' : '--side'; }
  function markSplit() {  // schowana mapa albo panel: kreska ma większe pole chwytania (style.css)
    var share = rootStyle.getPropertyValue(sideName()).trim();
    split.classList.toggle(swapped() ? 'bez-panelu' : 'bez-mapy', share === '100%');
    split.classList.toggle(swapped() ? 'bez-mapy' : 'bez-panelu', share === '0%');
  }
  function listTab() {  // stacja i rozmowa należą do zakładki, z której je otwarto
    var at = tab === 'station' ? stationFrom : tab;
    return at === 'chat' ? 'chats' : at;
  }
  // gdzie zapisany jest podział; w telefonie trzymanym pionowo każda zakładka ma własną wysokość
  function splitKey(name) { return 'podzial' + name + (name === '--side-h' && Pomoc.phone() ? '-' + listTab() : ''); }
  function setSplit(size) {  // piksele, null przywraca podział domyślny
    var name = sideName(), full = mainSize();
    if (size === null) {
      rootStyle.removeProperty(name);
      localStorage.removeItem(splitKey(name));
    } else {
      // od zera (nie widać panelu) do całości (nie widać mapy)
      var share = size >= full - (stacked() ? split.offsetHeight : split.offsetWidth) ? 1 : Math.max(0, size) / full;
      var value = +(share * 100).toFixed(2) + '%';
      rootStyle.setProperty(name, value);
      localStorage.setItem(splitKey(name), value);
    }
    markSplit();
    map.invalidateSize({ pan: false });
  }
  // Wysokość panelu dla otwartej zakładki. Przy starcie ustawia ją wymiary.js, od razu dla zakładki sprzed przeładowania
  function showHeight() {
    if (!Pomoc.phone() || !placed) return;
    var share = Wymiary.tabHeight(listTab());
    if (share === rootStyle.getPropertyValue('--side-h').trim()) return;
    if (share) rootStyle.setProperty('--side-h', share); else rootStyle.removeProperty('--side-h');
    markSplit();
    map.invalidateSize({ pan: false });
  }
  function sideSize() { var r = document.querySelector('aside').getBoundingClientRect(); return stacked() ? r.height : r.width; }
  // W telefonie pionowo jaką część okna zajmuje panel; gdzie indziej nie wiadomo (NaN, więc żaden próg nie pasuje)
  function panelShare() { return Pomoc.phone() && stacked() ? sideSize() / mainSize() : NaN; }
  // spod wysokiego panelu mapy nie widać
  function uncoverMap() { if (panelShare() > 0.75) setSplit(0.75 * mainSize()); }
  ['--side', '--side-h'].forEach(function (name) {
    var saved = localStorage.getItem('podzial' + name);
    if (!saved || saved.slice(-1) === '%' || name !== sideName()) return;
    localStorage.removeItem('podzial' + name);  // dawny zapis w pikselach, nowy czyta wymiary.js
    setSplit(+saved);
  });
  // zamiana stron: panel przed mapą (z lewej, a w wysokim oknie na górze)
  function swapped() { return document.documentElement.classList.contains('zamienione'); }
  function showSwap() {
    $('zamiana').checked = Pomoc.kept('zamiana') === '1';
    document.documentElement.classList.toggle('zamienione', $('zamiana').checked);
    markSplit();
    map.invalidateSize({ pan: false });
  }
  // filtry nad listami mogą stać w miejscu przy przewijaniu
  function showPinned() {
    $('przypnij').checked = Pomoc.kept('przypnij') === '1';
    document.documentElement.classList.toggle('przypiete', $('przypnij').checked);
  }
  $('przypnij').onchange = function () {
    Pomoc.later(this, 'przypnij', this.checked ? '1' : '0');
    showPinned();
  };
  showPinned();
  $('zamiana').onchange = function () {
    Pomoc.later(this, 'zamiana', this.checked ? '1' : '0');
    showSwap();
  };
  showSwap();
  window.addEventListener('resize', markSplit);  // po obróceniu telefonu obowiązuje drugi podział
  // w telefonie pasek statusu można schować, żeby mapa i listy miały więcej miejsca
  function showStatusBar() {
    document.documentElement.classList.toggle('bez-paska', $('bez-paska').checked);
    map.invalidateSize({ pan: false });
  }
  if (Pomoc.phone()) {
    $('bez-paska').parentNode.hidden = false;
    $('bez-paska').checked = localStorage.getItem('bez-paska') !== '0';
    $('bez-paska').onchange = function () {
      Pomoc.later(this, 'bez-paska', this.checked ? '1' : '0');
      showStatusBar();
    };
    showStatusBar();
  }
  // Przeciąganie: start, move i stop dostają miejsce wskaźnika (clientX, clientY).
  // Mysz i dotyk osobno, bo WebKit z Ubuntu 16.04 nie zna zdarzeń pointer
  function draggable(handle, start, move, stop) {
    function point(e) { return e.touches ? e.touches[0] : e; }
    function moved(e) { e.preventDefault(); move(point(e)); }
    function stopped() {
      ['mousemove', 'touchmove'].forEach(function (k) { document.removeEventListener(k, moved, { passive: false, capture: true }); });
      ['mouseup', 'touchend', 'touchcancel'].forEach(function (k) { document.removeEventListener(k, stopped, true); });
      if (stop) stop();
    }
    handle.onmousedown = handle.ontouchstart = function (e) {
      if (e.button || start(point(e)) === false) return;  // false: to nie jest miejsce do chwytania
      e.preventDefault();
      // capture: okienko zakładek zatrzymuje u siebie dotyk (także jego koniec), żeby nie ruszać mapy
      ['mousemove', 'touchmove'].forEach(function (k) { document.addEventListener(k, moved, { passive: false, capture: true }); });
      ['mouseup', 'touchend', 'touchcancel'].forEach(function (k) { document.addEventListener(k, stopped, true); });
    };
  }
  // Stuknięcia kreski liczymy sami, bo przeciąganie zabiera dotykowi zwykłe kliknięcia. Dwa chowają mapę, następne dwa
  // panel, a kolejne wracają do podziału sprzed schowania. Sama kreska zostaje zawsze
  var grabbed = null, hold = null, lastTap = 0, shareBefore = {};  // podział sprzed schowania, osobno dla każdego zapisu
  function foldNext() {
    var key = splitKey(sideName()), full = mainSize(), bar = stacked() ? split.offsetHeight : split.offsetWidth, side = sideSize();
    if (side >= full - bar - 2) setSplit(0);
    else if (side > 2) {
      shareBefore[key] = side / full;
      setSplit(full);
    } else setSplit(shareBefore[key] ? shareBefore[key] * full : null);
  }
  function tapped() {
    var second = Date.now() - lastTap < 500;
    lastTap = second ? 0 : Date.now();
    if (second) foldNext();
  }
  draggable(split, function (p) {
    var s = split.getBoundingClientRect();
    grabbed = { x: p.clientX, y: p.clientY };
    hold = { x: p.clientX - s.left, y: p.clientY - s.top };  // kreska nie skacze pod palec chwycona obok
    document.body.classList.add('splitting');
  }, function (p) {
    if (grabbed && Math.abs(p.clientX - grabbed.x) < 6 && Math.abs(p.clientY - grabbed.y) < 6) return;  // drgnięcie palca to jeszcze nie przeciąganie
    grabbed = null;
    var r = split.parentNode.getBoundingClientRect();
    if (splitQueued === null) requestAnimationFrame(function () { setSplit(splitQueued); splitQueued = null; });
    var top = p.clientY - hold.y, left = p.clientX - hold.x;
    if (stacked()) splitQueued = swapped() ? top - r.top : r.bottom - top - split.offsetHeight;
    else splitQueued = swapped() ? left - r.left : r.right - left - split.offsetWidth;
  }, function () {
    document.body.classList.remove('splitting');
    if (grabbed) tapped(); else lastTap = 0;
  });
  split.onkeydown = function (e) {
    var step = { ArrowLeft: 20, ArrowUp: 20, ArrowRight: -20, ArrowDown: -20 }[e.key];
    if (step) { e.preventDefault(); setSplit(sideSize() + (swapped() ? -step : step)); }
  };

  // --- okienka: przesuwanie za nagłówek albo czterostrzałkę, rozmiar za rogi i zamykanie krzyżykiem ---

  // Nieruszone okienko stoi w miejscu z home() albo, bez niego, na środku. Miejsce liczone jest od prawej krawędzi,
  // żeby „+” w „Oknie ustawień” nie uciekał spod kursora, gdy okienko rośnie. Zwraca funkcję, która ustawia je od nowa.
  // Który róg okienka jest pod kursorem albo palcem ('nw', 'ne', 'sw', 'se' albo '')
  function corner(box, p) {
    if (Pomoc.phone()) return '';  // w telefonie rogi zachodziły na tytuł i przeciąganie rozciągało okienko
    if (p.target.closest && p.target.closest('.na-ekran')) return '';  // mapka rozciągnięta na cały ekran przykrywa rogi
    var r = box.getBoundingClientRect(), near = p.identifier !== undefined ? 28 : 14;
    var v = p.clientY - r.top < near ? 'n' : r.bottom - p.clientY < near ? 's' : '';
    var h = p.clientX - r.left < near ? 'w' : r.right - p.clientX < near ? 'e' : '';
    return v && h ? v + h : '';
  }

  // Rozmiar okienka za dowolny róg; `moved` ustawia je tak, żeby przeciwległy róg został na miejscu.
  function sizable(box, moved) {
    var from = null, queued = false;
    // klasa na okienku, żeby kursor rogu wygrał z kursorem tytułu, który w ten róg zachodzi
    box.addEventListener('mousemove', function (e) {
      var c = corner(box, e);
      if ((box.dataset.corner || '') !== c) box.dataset.corner = c;
    });
    box.addEventListener('mouseleave', function () { box.dataset.corner = ''; });
    // na przycisku w rogu (krzyżyk) klika się przycisk
    draggable(box, function (p) {
      var c = !(p.target.closest && p.target.closest('button, input, select, textarea, a')) && corner(box, p);
      if (!c) return false;
      var r = box.getBoundingClientRect();
      from = { c: c, x: p.clientX, y: p.clientY, width: r.width, height: r.height, right: innerWidth - r.right, top: r.top };
    }, function (p) {
      var dx = p.clientX - from.x, dy = p.clientY - from.y, west = from.c.charAt(1) === 'w', north = from.c.charAt(0) === 'n';
      var width = Math.max(Math.min(260, from.width), Math.min(innerWidth, from.width + (west ? -dx : dx)));
      var height = Math.max(Math.min(130, from.height), Math.min(innerHeight, from.height + (north ? -dy : dy)));
      box.style.maxWidth = box.style.maxHeight = 'none';
      box.style.width = width + 'px';
      box.style.height = height + 'px';
      box.classList.add('sized');
      moved(west ? from.right : from.right - (width - from.width), north ? from.top - (height - from.height) : from.top);
      if (queued) return;
      queued = true;  // mapki w okienkach przerysowują się na „resize” okna
      requestAnimationFrame(function () { queued = false; window.dispatchEvent(new Event('resize')); });
    });
  }

  // Okienko można odsunąć za krawędź ekranu, żeby zobaczyć, co jest pod nim; zostaje kawałek z tytułem.
  // `title` i `bar`: dla okienka bez <h2>, które ma własny pasek z tytułem i krzyżykiem
  function movable(box, home, title, bar) {
    var LEFT_WIDTH = 110, LEFT_HEIGHT = 60;
    var at = null, grabbed = null, close = !bar && box.querySelector('button[id$="-close"]');
    title = title || box.querySelector('h2');
    function place() {
      var r = box.getBoundingClientRect();
      if (!r.width && at) {  // zamknięte (bez szerokości): następne otwarcie zaczyna od zwykłego miejsca
        at = null;
        ['position', 'bottom', 'left', 'right', 'top'].forEach(function (k) { box.style[k] = ''; });
      }
      var to = at || home && home(), away = !!(at && at.away);
      if (!to || !r.width) return;
      var side = away ? r.width - LEFT_WIDTH : 0, below = away ? r.height - LEFT_HEIGHT : 0;
      box.style.position = 'fixed';
      box.style.bottom = box.style.left = 'auto';
      box.style.right = Math.max(-side, Math.min(innerWidth - r.width + side, to.right)) + 'px';
      box.style.top = Math.max(0, Math.min(innerHeight - r.height + below, to.top)) + 'px';
    }
    var belka = bar;
    if (!belka) {  // tytuł z przyciskami w belce nad przewijaną częścią, żeby przewijanie go nie ruszało
      var inside = el('div', 'wnetrze');
      belka = el('div', 'belka');
      belka.appendChild(title);
      while (box.firstChild) inside.appendChild(box.firstChild);
      box.appendChild(belka);
      box.appendChild(inside);
    }
    if (close) belka.appendChild(Pomoc.shutButton(function () { close.click(); }));  // robi to samo, co przycisk zamykający okienko
    var arrows = el('span', 'rog');  // czterostrzałka w rogu; nagłówek działa tak samo
    if (bar) bar.insertBefore(arrows, bar.lastChild); else belka.appendChild(arrows);
    arrows.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-przesun"/></svg>';
    [title, arrows].forEach(function (handle) {
      handle.classList.add('grip');
      handle.title = Jezyk.t('Przeciągnij, żeby przesunąć okienko');
      draggable(handle, function (p) {
        if (corner(box, p)) return false;  // róg rozciąga, nie przesuwa
        var r = box.getBoundingClientRect();
        grabbed = { x: innerWidth - r.right + p.clientX, y: r.top - p.clientY };
      }, function (p) {
        at = { right: grabbed.x - p.clientX, top: grabbed.y + p.clientY };
        at.away = at.right < 0 || at.right > innerWidth - box.offsetWidth || at.top > innerHeight - box.offsetHeight;
        place();
      });
    });
    sizable(box, function (right, top) { at = { right: right, top: top, away: !!at && at.away }; place(); });
    window.addEventListener('resize', place);
    // otwarcie i każda zmiana treści: okienko, które urosło, samo nie wychodzi za ekran
    new MutationObserver(place).observe(box.closest('.veil') || box,
      { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'open', 'height'] });
    return place;
  }
  // Na komputerze pole depeszy stoi w rozmowie, nad przyciskami, i to one ją wysyłają; w telefonie wyskakuje w okienku.
  // Musi to być przed `movable`, żeby pole w rozmowie nie dało się przeciągać.
  if (!Pomoc.phone()) {
    var send = $('chat-send');
    $('chat-tools').parentNode.insertBefore(send, $('chat-tools'));
    send.removeAttribute('role');
    send.removeAttribute('aria-modal');
    $('chat-more').hidden = false;
    $('chat-write').type = 'submit';
    $('chat-write').setAttribute('form', 'chat-send');
  } else $('chat-write').classList.add('z-ikona');
  document.querySelectorAll('.veil[id$="-dialog"] > .dialog').forEach(function (box) { movable(box); });
  document.querySelectorAll('.veil').forEach(function (veil) {
    var close = veil.querySelector('button[id$="-close"]');  // „Program zamknięty” go nie ma i zostaje
    if (close) Pomoc.onOutside(veil, function () { close.click(); });
  });
  var marks = document.querySelector('.bookmarks'), marksHead = marks.querySelector('.head');
  movable(marks, null, marksHead.querySelector('b'), marksHead);

  // --- okienka wielkości: stoją obok zakładek, żeby było widać, co zmieniają ---

  var SIZES = ['interface', 'map'], placeSizes = [];
  function sizesOpen(name) { return !$(name + '-window').hidden; }
  SIZES.forEach(function (name) {
    var veil = $(name + '-window'), box = veil.firstElementChild, opener = $(name + '-open');
    var place = movable(box, function () {
      var side = document.querySelector('aside').getBoundingClientRect();
      var beside = swapped() ? innerWidth - side.right - 60 - box.offsetWidth : innerWidth - side.left + 60;
      return { right: stacked() ? 12 : beside, top: $('map').getBoundingClientRect().top + 12 };
    });
    placeSizes.push(place);
    function show(open) {
      veil.hidden = !open;
      opener.setAttribute('aria-expanded', open);
    }
    function close() {
      show(false);
      opener.focus();
    }
    opener.onclick = function () {
      if (sizesOpen(name)) return close();
      show(true);
      box.querySelector('.sizes button:not(:disabled)').focus();
    };
    $(name + '-close').onclick = close;
    Pomoc.onEscape(3, function () { return sizesOpen(name); }, close);
    $(name + '-save').onclick = function () {
      storeScales(SCALE_ROWS[name]);
      saved(box);
    };
  });

  function gb(n) { return (n / 1e9).toFixed(2).replace('.', ',') + ' GB'; }
  function showMapInfo() {
    var m = mapState;
    var text = m.running && m.total ? m.message + ': ' + Jezyk.t('{0} z {1}').replace('{0}', gb(m.done)).replace('{1}', gb(m.total)) : m.message;
    $('map-info').textContent = m.running ? text : (m.message ? m.message + '. ' : '') +
      (m.size ? Jezyk.t('Pobrano {0}, {1}').replace('{0}', gb(m.size)).replace('{1}', new Date(m.version * 1000).toLocaleDateString('pl-PL')) : Jezyk.t('Nie pobrano'));
    $('map-update').textContent = m.running ? Jezyk.t('Wstrzymaj') : m.partial ? Jezyk.t('Wznów') : Jezyk.t('Pobierz');
  }
  function setMapState(state) {
    mapState = state;
    if (config) mapa.setBase();
    showMapInfo();
    if (state.running) setTimeout(function () { api('/api/map').then(setMapState, function () {}); }, 1000);
  }
  function mapStart() { api('/api/map/start', {}).then(setMapState); }
  function mapStop() { api('/api/map/stop', {}).then(setMapState); }

  // ta sama reguła na liście stacji i w chmurce: tylko stacja, która przyjmuje wiadomości
  function takesMessages(s) { return s.msg === true && s.kind !== 'obiekt' && !!config && s.name !== config.call; }
  function asks(s) { return s.kind !== 'obiekt' && !!config && s.name !== config.call; }
  // --- panel ---

  function icon(name) {
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#i-' + name);
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'href', '#i-' + name);  // stary WebKit zna tylko ten zapis
    svg.appendChild(use);
    return svg;
  }

  // po krótkim wyjściu z Ustawień ta sama sekcja jest otwarta w tym samym miejscu, po dłuższym wszystkie są zwinięte
  var settingsTop = 0, SETTINGS_KEEP = 5 * 60 * 1000;
  function leftSettings() { localStorage.setItem('ustawienia-wyjscie', Date.now()); }
  function foldOldSettings() {
    var left = Number(localStorage.getItem('ustawienia-wyjscie'));
    if (!left || Date.now() - left < SETTINGS_KEEP) return;
    sections().forEach(function (d) { d.open = false; });
    settingsTop = 0;
  }
  function openTab(name) {
    var from = tab;
    if (name === 'console' && monitorTab().hidden) name = 'stations';
    if (from === 'settings' && name !== 'settings') {
      settingsTop = scroller('settings').scrollTop;
      leftSettings();
      if (picking) pick(false);
    }
    tab = name;
    if (from === 'beacons' && name !== 'beacons') mapa.markPlace(null);
    localStorage.setItem('zakladka', listTab());  // po włączeniu programu otworzy się ta sama
    if (name !== 'station') openBulletin = null;
    ['stations', 'station', 'weather', 'telemetry', 'chats', 'chat', 'beacons', 'bulletins', 'frames', 'compose', 'console', 'settings'].forEach(function (t) { $('tab-' + t).hidden = t !== name; });
    showHeight();
    if (name === 'settings' && from !== 'settings') {
      foldOldSettings();
      scroller('settings').scrollTop = settingsTop;
    }
    document.querySelectorAll('nav button').forEach(function (b) {
      b.setAttribute('aria-selected', b.dataset.tab === name || ((name === 'station' ? stationFrom : name) === 'chat' ? b.dataset.tab === 'chats' : name === 'station' && b.dataset.tab === stationFrom));
    });
    dirty.list = dirty.frames = true;
    schedule();
    tellView();
    if (name === 'console') readConsole(true);
    if (name === 'bulletins') drawBulletins();
    if (name === 'settings') showSpammers();
    if (name === 'compose') kreator.open();
    else if (from === 'compose') kreator.close();
  }

  // w telefonie zakładki to same ikonki, więc po stuknięciu jej nazwa pokazuje się na chwilę tuż nad ich paskiem
  var tabNameTimer = 0;
  function showTabName(button) {
    var box = $('tab-name'), bar = button.parentNode.getBoundingClientRect();
    // sam napis, bez licznika i ikonki, które stoją w osobnych znacznikach
    box.textContent = Array.prototype.filter.call(button.childNodes, function (n) { return n.nodeType === 3; })
      .map(function (n) { return n.data; }).join('').trim();
    box.hidden = false;
    var at = button.getBoundingClientRect(), half = box.offsetWidth / 2, middle = at.left + at.width / 2;
    box.style.left = Math.max(half + 4, Math.min(innerWidth - half - 4, middle)) + 'px';  // przy skrajnych zakładkach nie wychodzi za ekran
    box.style.top = Math.max(box.offsetHeight + 4, bar.top - 18) + 'px';  // pasek przy samej górze: napis nie wychodzi za ekran
    clearTimeout(tabNameTimer);
    tabNameTimer = setTimeout(function () { box.hidden = true; }, 1200);
  }

  // sama ikonka drogi: `way` to klasa „eter” albo „net”, opis jest w dymku
  function via(way, name, title) {
    var tag = el('span', 'via ' + way);
    tag.appendChild(icon(name));
    tag.title = title;
    return tag;
  }

  // ikonki „eter” i „net” przy znaku, takie same na listach i w szczegółach stacji
  function addWays(title, s, air, net) {
    if (air) title.appendChild(via('eter', 'radio', Jezyk.t('Odebrana z eteru')));
    if (net) title.appendChild(via('net', 'aprsis', s.gate ? Jezyk.t('Z internetu, nadana w eter przez bramkę') : Jezyk.t('Odebrana z internetu')));
  }

  function ageColor(seconds) {
    var f = Math.min(Math.max(seconds, 0) / 1800, 1);
    return 'rgb(' + [[255, 128], [255, 128], [232, 80]].map(function (c) { return Math.round(c[0] - (c[0] - c[1]) * f); }).join(',') + ')';
  }

  function place(ul, rows, before, used) {
    Object.keys(before).forEach(function (n) { if (before[n] !== used[n] && before[n].parentNode === ul) ul.removeChild(before[n]); });
    var next = ul.firstChild;
    rows.forEach(function (row) {
      if (row === next) next = next.nextSibling; else ul.insertBefore(row, next);
    });
    while (next) { var gone = next; next = next.nextSibling; ul.removeChild(gone); }
  }

  // chorągiewka przy wierszu listy: klik przenosi mapę na ikonę stacji, a lista zostaje otwarta
  // at: skąd wziąć miejsce, gdy stacji nie ma już na liście (stara ramka)
  function flag(at) {
    var b = el('button', 'flag');
    b.type = 'button';
    b.dataset.name = at.name;
    b.at = at;
    b.title = Jezyk.t('Pokaż na mapie');
    b.setAttribute('aria-label', Jezyk.t('Pokaż {0} na mapie').replace('{0}', at.name));
    b.appendChild(icon('flag'));
    return b;
  }
  function followFlag(b) {
    var s = stations[b.dataset.name];
    uncoverMap();
    showOnMap(s && s.lat !== undefined ? s : b.at, 13);
  }
  function showOnMap(s, zoom) {
    if (s && s.lat !== undefined) map.setView([s.lat, s.lon], Math.max(map.getZoom(), zoom));
  }

  // kompasik jak na dolnej belce (pasek.js): północ u góry, strzałka wskazuje stację
  function compass(bearing) {
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    function part(tag, attrs) {
      var node = svg.appendChild(document.createElementNS(ns, tag));
      Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    }
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('class', 'compass');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', Jezyk.t('azymut') + ' ' + bearing + '°');
    part('circle', { cx: 16, cy: 16, r: 14.5 });
    part('path', { d: 'M16 1.5v4' });
    part('path', { 'class': 'arrow', d: 'M16 5l6 18-6-4-6 4z', transform: 'rotate(' + bearing + ' 16 16)' });
    return svg;
  }
  // odległość z kompasikiem, po nich `rest` (godzina albo wiek)
  function farText(node, d, rest) {
    node.textContent = '';
    if (d) {
      node.appendChild(document.createTextNode(kmText(d.km) + ' '));
      node.appendChild(compass(d.bearing));
    }
    node.appendChild(document.createTextNode(rest));
    return node;
  }
  // znak bez SSID i bez przedrostka bramek Echolink (EL-, ER-)
  function baseCall(name) { return name.replace(/^E[LR]-/, '').split('-')[0]; }

  var stationRows = Object.create(null);
  function stationRow(s) {
    var row = stationRows[s.name], d = distance(s), when = (d ? kmText(d.km) + ', ' : '') + ago(s.ts), radio = isRadio(s);
    var note = s.weather ? weatherText(s.weather) : motionText(s) || s.comment || s.status || (s.lat === undefined ? Jezyk.t('bez pozycji') : '');
    // eter: ostatnia ramka od samej stacji przyszła radiem; net: z internetu albo przez bramkę
    var air = radio && !s.gate, net = !!s.heard.aprsis || !!s.gate;
    var own = s.app === Pomoc.ETERION;
    var look = [s.symbol, air, net, own, s.lat !== undefined].join('|');
    if (!row || row.look !== look) {
      row = el('li');
      row.look = look;
      var b = el('button');
      b.dataset.name = s.name;
      var cells = b.appendChild(el('span', 'cells'));
      cells.appendChild(symbol(s.symbol));
      var title = cells.appendChild(el('span', 'name ' + (radio ? 'radio' : 'aprsis'), s.name));
      if (own) {  // glob z ikony programu
        var globe = title.appendChild(el('img', 'eterion'));
        globe.src = 'icon.svg';
        globe.alt = globe.title = Jezyk.t('Nadaje z Eteriona APRS');
      }
      addWays(title, s, air, net);
      row.when = cells.appendChild(el('small', '', ''));
      row.note = cells.appendChild(el('small', 'note', ''));
      row.path = cells.appendChild(el('span', 'path', ''));
      row.appendChild(b);
      if (s.lat !== undefined) row.appendChild(flag(s));
    }
    // jak w APRSdroidzie: znak i odległość blakną przez 30 minut, moja stacja ma zielone tło
    var color = document.documentElement.classList.contains('aprsdroid') ? ageColor(now() - s.ts) : '';
    if (row.color !== color) row.firstChild.querySelector('.name').style.color = row.when.style.color = row.color = color;
    row.classList.toggle('mine', !!beaconOf(s.name));
    if (row.whenText !== when) row.when.textContent = row.whenText = when;
    if (row.noteText !== note) row.note.textContent = row.noteText = note;
    var path = s.path + '|' + (s.gate || '') + '|' + s.direct;
    if (row.pathText !== path) {
      row.pathText = path;
      row.path.textContent = '';
      row.path.appendChild(pathBox(s.path ? s.path.split(',') : [], s.gate, s.direct));
    }
    return row;
  }

  // Czy miejsce `at` dzieli słowo, czyli po obu jego stronach stoi litera albo cyfra
  function insideWord(text, at) {
    function sign(c) { return /[0-9]/.test(c) || c.toLowerCase() !== c.toUpperCase(); }
    return at > 0 && at < text.length && sign(text[at - 1]) && sign(text[at]);
  }

  // Szukanie całych słów: SR9WX pasuje do SR9WX-5, ale do SR9WXY dopiero SR9WX*. Gwiazdka to dowolny ciąg znaków,
  // wielkość liter bez znaczenia (ramki starsze dopasowuje tak samo store.matches)
  function matches(text, pattern) {
    var low = text.toLowerCase(), at = 0;
    return pattern.toLowerCase().split('*').every(function (part, i, parts) {
      at = low.indexOf(part, at);
      while (part && at >= 0 && (i === 0 && insideWord(low, at) || i === parts.length - 1 && insideWord(low, at + part.length))) at = low.indexOf(part, at + 1);
      if (at < 0) return false;
      at += part.length;
      return true;
    });
  }

  var sortNear = localStorage.getItem('kolejnosc') === 'blisko';
  // pusta lista: dopisek, a gdy wiersze chowa filtr, także guzik, który go czyści
  function showEmpty(name, list, all, filtered, none) {
    $(name + '-empty').hidden = list.length > 0;
    $(name + '-empty').textContent = all.length ? filtered : none;
    $(name + '-unfilter').hidden = list.length > 0 || !all.length;
  }

  function drawList() {
    var find = $('search').value.trim().toUpperCase(), all = Object.keys(stations).map(function (k) { return stations[k]; });
    if (tab !== 'stations') return;
    var list = all.filter(function (s) { return shown(s) && matches(s.name, find); });
    var far = Object.create(null);  // odległość liczymy raz na stację; bez pozycji trafiają na koniec
    if (sortNear) list.forEach(function (s) { var d = distance(s); far[s.name] = d ? d.km : 1e9; });
    list.sort(function (a, b) { return (far[a.name] - far[b.name]) || b.ts - a.ts; });
    // Wiersze zostają między odświeżeniami; przestawiamy i zmieniamy tylko to, co się zmieniło
    var ul = $('stations'), used = Object.create(null);
    place(ul, list.slice(0, LIST_LIMIT).map(function (s) { return (used[s.name] = stationRow(s)); }), stationRows, used);
    stationRows = used;
    showEmpty('stations', list, all, Jezyk.t('Żadna stacja nie pasuje.'), Jezyk.t('Czekam na pierwszą stację.'));
    $('stations-clear').hidden = !all.length;
  }

  function weatherList(reports) {
    var list = el('div', 'historia');
    reports.forEach(function (r) {
      var line = list.appendChild(el('div'));
      line.appendChild(el('span', 'when', stamp(r[0]).slice(0, -3) + ' '));
      line.appendChild(weatherColored(r[1]));
    });
    return list;
  }
  var weatherOpen = Object.create(null);  // stacje z rozwiniętą historią i ich listy
  function loadWeatherHistory(name) {
    api('/api/station/' + encodeURIComponent(name)).then(function (data) {
      if (!weatherOpen[name]) return;
      var older = data.weather.slice(1);  // najnowszy raport stoi już nad listą
      var list = older.length ? weatherList(older) : el('small', 'historia', Jezyk.t('Nie ma jeszcze starszych raportów.'));
      weatherOpen[name].parentNode.replaceChild(list, weatherOpen[name]);
      weatherOpen[name] = list;
    }, function () {});
  }
  function toggleWeatherHistory(b) {
    var name = b.dataset.name, open = !weatherOpen[name];
    b.setAttribute('aria-expanded', open);
    if (open) {
      weatherOpen[name] = b.parentNode.appendChild(el('div', 'historia'));
      loadWeatherHistory(name);
    } else {
      b.parentNode.removeChild(weatherOpen[name]);
      delete weatherOpen[name];
    }
  }

  var weatherRows = Object.create(null);
  function weatherRow(s) {
    var row = weatherRows[s.name], w = s.weather, d = distance(s);
    var when = (d ? kmText(d.km) + ', ' : '') + ago(s.weather_ts || s.ts);
    var radio = isRadio(s), air = radio && !s.gate, net = !!s.heard.aprsis || !!s.gate;
    var look = JSON.stringify([w, s.symbol, air, net, s.comment, s.lat !== undefined]);
    if (!row || row.look !== look) {
      row = el('li');
      row.look = look;
      var b = row.appendChild(el('button'));
      b.dataset.name = s.name;
      var head = b.appendChild(el('span', 'head'));
      head.appendChild(symbol(s.symbol));
      var title = head.appendChild(el('span', 'name ' + (radio ? 'radio' : 'aprsis'), s.name));
      addWays(title, s, air, net);
      if (w.temperature !== undefined) head.appendChild(el('b', 'temp', num(w.temperature) + ' °C'));
      row.when = b.appendChild(el('small', '', ''));
      weatherLines(w).forEach(function (line) { b.appendChild(el('span', 'values', line)); });
      if (s.comment) b.appendChild(el('small', 'note', s.comment));
      if (s.lat !== undefined) row.appendChild(flag(s));
      var past = row.appendChild(el('button', 'dzieje', Jezyk.t('Historia pogody')));
      past.type = 'button';
      past.dataset.name = s.name;
      past.setAttribute('aria-expanded', !!weatherOpen[s.name]);
      if (weatherOpen[s.name]) {  // przyszedł nowy raport: poprzedni przechodzi do listy
        row.appendChild(weatherOpen[s.name]);
        loadWeatherHistory(s.name);
      }
    }
    if (row.whenText !== when) row.when.textContent = row.whenText = when;
    return row;
  }

  function drawWeather() {
    if (tab !== 'weather') return;
    var all = Object.keys(stations).map(function (k) { return stations[k]; }).filter(function (s) { return !!s.weather; });
    var text = $('weather-text').value;
    var list = all.filter(function (s) { return (s.own || recent(s.weather_ts || s.ts)) && (!text || matches([s.name, s.comment || ''].concat(s.weather.temperature === undefined ? [] : num(s.weather.temperature) + ' °C', weatherLines(s.weather)).join('\n'), text)); });
    list.sort(function (a, b) { return (b.weather_ts || b.ts) - (a.weather_ts || a.ts); });
    var used = Object.create(null);
    place($('weather'), list.slice(0, LIST_LIMIT).map(function (s) { return (used[s.name] = weatherRow(s)); }), weatherRows, used);
    weatherRows = used;
    showEmpty('weather', list, all, Jezyk.t('Żaden raport nie pasuje.'), Jezyk.t('Nie odebrano jeszcze żadnego raportu pogodowego.'));
  }

  var telemetryRows = Object.create(null);
  function telemetryRow(s) {
    var row = telemetryRows[s.name], t = s.telemetry, d = distance(s);
    var when = (d ? kmText(d.km) + ', ' : '') + ago(s.telemetry_ts || s.ts);
    var radio = isRadio(s), air = radio && !s.gate, net = !!s.heard.aprsis || !!s.gate;
    var look = JSON.stringify([t, s.tdef, s.symbol, air, net, s.lat !== undefined]);
    if (!row || row.look !== look) {
      row = el('li');
      row.look = look;
      var b = row.appendChild(el('button'));
      b.dataset.name = s.name;
      var head = b.appendChild(el('span', 'head'));
      head.appendChild(symbol(s.symbol));
      var title = head.appendChild(el('span', 'name ' + (radio ? 'radio' : 'aprsis'), s.name));
      addWays(title, s, air, net);
      row.when = b.appendChild(el('small', '', ''));
      if (s.tdef && s.tdef.title) b.appendChild(el('small', 'note', s.tdef.title));
      telemetryLines(s).forEach(function (line) { b.appendChild(el('span', 'values', line)); });
      if (s.lat !== undefined) row.appendChild(flag(s));
    }
    if (row.whenText !== when) row.when.textContent = row.whenText = when;
    return row;
  }

  function drawTelemetry() {
    if (tab !== 'telemetry') return;
    var all = Object.keys(stations).map(function (k) { return stations[k]; }).filter(function (s) { return !!s.telemetry; });
    var text = $('telemetry-text').value;
    var list = all.filter(function (s) { return (s.own || recent(s.telemetry_ts || s.ts)) && (!text || matches([s.name, s.tdef && s.tdef.title || ''].concat(telemetryLines(s)).join('\n'), text)); });
    list.sort(function (a, b) { return (b.telemetry_ts || b.ts) - (a.telemetry_ts || a.ts); });
    var used = Object.create(null);
    place($('telemetry'), list.slice(0, LIST_LIMIT).map(function (s) { return (used[s.name] = telemetryRow(s)); }), telemetryRows, used);
    telemetryRows = used;
    showEmpty('telemetry', list, all, Jezyk.t('Żaden raport nie pasuje.'), Jezyk.t('Nie odebrano jeszcze żadnej telemetrii.'));
  }

  function drawFrames() {
    if (tab !== 'frames') return;
    // Lista bywa długa, więc dokładamy tylko nowe wiersze z góry i starsze z dołu
    var list = $('frames'), view = $('tab-frames'), top = list.firstChild, height = view.scrollHeight;
    var atTop = view.scrollTop < 40, fresh = 0;
    while (top && fresh < frames.length && frames[fresh].node !== top) fresh++;
    if (!top || fresh === frames.length) {
      list.textContent = '';
      top = null;
      fresh = 0;
      framesUnseen = 0;
    }
    if (atTop && frames.length > LIST_LIMIT) {
      frames.length = LIST_LIMIT;
      framesEnd = false;
      framesNext = frames[LIST_LIMIT - 1].id;
    }
    if (fresh) {
      list.insertBefore(frameRows(0, fresh), top);
      if (!atTop) view.scrollTop += view.scrollHeight - height;  // czytany wiersz zostaje na miejscu
    }
    while (list.childNodes.length > frames.length) list.removeChild(list.lastChild);
    list.appendChild(frameRows(list.childNodes.length, frames.length));
    framesUnseen = atTop ? 0 : framesUnseen + fresh;
    drawFramesInfo();
    moreFrames();  // przy filtrze lista może nie wypełniać okna
  }
  function frameRows(from, to) {
    var box = document.createDocumentFragment();
    for (var i = from; i < to; i++) {
      var f = frames[i];
      if (!f.node) {
        f.node = el('li', f.source);
        f.node.title = SOURCE[f.source] || '';
        var b = el('button', '', f.name);
        b.dataset.name = f.name;
        if (f.lat !== undefined) f.node.appendChild(flag(f));  // tylko ramki z pozycją
        if (f.audio) f.node.appendChild(decoders(f));
        f.node.appendChild(icon(f.source));
        f.node.appendChild(b);
        f.node.appendChild(el('small', '', '  ' + stamp(f.ts) + ', ' + (KIND[kindOf(f)] || kindOf(f)) + (f.repeated ? ', ' + Jezyk.t('powtórka') : '')));
        f.node.appendChild(framePath(f));
        if (f.app) f.node.appendChild(el('div', 'path', Jezyk.t('Program') + ': ' + f.app));
        f.node.appendChild(el('code', '', f.raw));
      }
      box.appendChild(f.node);
    }
    return box;
  }
  // Klocek na każdy dekoder Direwolfa (znaki opisuje odbior.py); jedna ścieżka SVG na kolor, bo lista jest długa
  var DECODED = { '|': 'ok', '0': 'ok', ':': 'bit', '_': 'nic', '.': 'wiecej', '+': 'wiecej' };
  function decoders(f) {
    var marks = (f.decoders || '').split(''), paths = {}, count = { ok: 0, bit: 0, wiecej: 0, nic: 0 }, box = el('span', 'dekodery'), text = [];
    marks.forEach(function (m, i) {
      var kind = DECODED[m] || 'bit';  // cyfra: tyle poprawek w FX.25 albo IL2P
      count[kind]++;
      paths[kind] = (paths[kind] || '') + 'M' + i * 7 + ' 0h6v10h-6z';
    });
    if (marks.length) {
      var ns = 'http://www.w3.org/2000/svg', svg = box.appendChild(document.createElementNS(ns, 'svg')), width = marks.length * 7 - 1;
      svg.setAttribute('viewBox', '0 0 ' + width + ' 10');
      svg.style.width = 'calc(' + width + 'px * var(--u))';
      Object.keys(paths).forEach(function (kind) {
        var path = svg.appendChild(document.createElementNS(ns, 'path'));
        path.setAttribute('class', kind);
        path.setAttribute('d', paths[kind]);
      });
      text.push(Jezyk.t('Dekodery Direwolfa, które odebrały ramkę: {0} z {1}').replace('{0}', marks.length - count.nic).replace('{1}', marks.length));
      if (count.ok) text.push(Jezyk.t('zielone, bez błędu') + ': ' + count.ok);
      if (count.bit) text.push(Jezyk.t('żółte, po drobnej naprawie') + ': ' + count.bit);
      if (count.wiecej) text.push(Jezyk.t('pomarańczowe, po większej naprawie') + ': ' + count.wiecej);
      if (count.nic) text.push(Jezyk.t('szare, nic nie odebrały') + ': ' + count.nic);
    }
    var level = /^(\d+)\((\d+)\/(\d+)\)$/.exec(f.audio);
    text.push(Jezyk.t('Poziom audio') + ': ' + (level ? level[1] + ' ' + Jezyk.t('(ton 1200 Hz: {0}, ton 2200 Hz: {1})').replace('{0}', level[2]).replace('{1}', level[3]) : f.audio));
    box.title = text.join('\n');
    if (!marks.length) box.textContent = 'audio ' + f.audio;
    return box;
  }
  function framePath(f) {
    return pathBox(f.raw.slice(0, f.raw.indexOf(':')).split(',').slice(1), f.gate, f.source === 'radio');
  }
  function pathBox(hops, gate, radio) {
    var used = -1, box = el('div', 'path', Jezyk.t('Ścieżka') + ': ');
    hops.forEach(function (h, i) { if (h.slice(-1) === '*') used = i; });  // gwiazdka: tędy i wcześniej już przeszła
    hops.forEach(function (h, i) {
      if (i) box.appendChild(document.createTextNode(', '));
      box.appendChild(i <= used ? el('b', '', h) : document.createTextNode(h));
    });
    if (!hops.length) box.appendChild(document.createTextNode(Jezyk.t('brak')));
    if (gate) box.appendChild(document.createTextNode(' ' + Jezyk.t('(z internetu przez bramkę {0})').replace('{0}', gate)));
    else if (radio && used < 0) box.appendChild(document.createTextNode(' ' + Jezyk.t('(usłyszana bezpośrednio)')));
    box.title = Jezyk.t('Pogrubione: digi, przez które ramka już przeszła');
    return box;
  }
  function drawFramesInfo() {
    $('frames-empty').hidden = frames.length > 0 || !framesEnd;
    $('frames-empty').textContent = frameText || Object.keys(hiddenKinds).length ? Jezyk.t('Żadna ramka od uruchomienia nie pasuje do filtra.') : Jezyk.t('Nie odebrano jeszcze żadnej ramki.');
    $('frames-new').hidden = !framesUnseen;
    $('frames-new').textContent = Jezyk.t('Nowe ramki: {0}, pokaż').replace('{0}', framesUnseen);
    $('frames-more').hidden = !frames.length && framesEnd;
    var text = framesError || (framesEnd ? period ? Jezyk.t('Starsze ramki ukrywa wybór „z ostatnich”.') : Jezyk.t('To pierwsza ramka od uruchomienia. Wcześniejsze są w dzienniku w katalogu ~/.eterion/dziennik.') : '');
    if (text || !framesBusy) $('frames-more').textContent = text;  // kręciołek tylko podczas wczytywania
    else if (!$('frames-more').querySelector('.spin')) {
      $('frames-more').textContent = '';
      $('frames-more').appendChild(el('i', 'spin'));
      $('frames-more').appendChild(document.createTextNode(' ' + Jezyk.t('Doładowywanie...')));
    }
  }
  function moreFrames() {
    var view = $('tab-frames');
    if (tab !== 'frames' || framesBusy || framesEnd || framesNext === null || view.scrollHeight - view.scrollTop - view.clientHeight > 800) return;
    var from = framesNext, asked = ++framesAsk;
    framesBusy = true;
    drawFramesInfo();
    api('/api/frames/' + from + '?ukryte=' + Object.keys(hiddenKinds).join(',') + '&tekst=' + encodeURIComponent(frameText)).then(function (data) {
      if (asked !== framesAsk) return;  // w trakcie zmienił się filtr
      framesBusy = false;
      framesError = '';
      if (framesNext !== from) return;  // albo lista została skrócona
      framesEnd = data.next === null;
      framesNext = data.next;
      var known = frames.length ? frames[frames.length - 1].id : Infinity;
      var older = data.frames.filter(function (f) { return f.id < known && recent(f.ts); });
      if (data.frames.length && !recent(data.frames[data.frames.length - 1].ts)) framesEnd = true;
      frames = frames.concat(older);
      drawFrames();
    }, function () {
      if (asked !== framesAsk) return;
      framesBusy = false;
      framesError = Jezyk.t('Nie udało się wczytać starszych ramek. Przewiń jeszcze raz.');
      drawFramesInfo();
    });
  }
  $('tab-frames').onscroll = function () {
    if (tab !== 'frames') return;
    if (framesUnseen && this.scrollTop < 40) { framesUnseen = 0; drawFramesInfo(); }
    moreFrames();
  };
  // Filtr: ukryte źródła i rodzaje. Program pomija je też przy wczytywaniu starszych
  function sentWay(f) { return /^[^:]*,TCPIP\*/.test(f.raw) ? 'aprsis' : 'radio'; }  // nadana przez internet ma TCPIP*
  function kindOf(f) { return f.weather ? 'pogoda' : f.kind; }
  function frameShown(f) { return recent(f.ts) && !hiddenKinds[f.source] && !hiddenKinds[kindOf(f)] && matches(f.raw, frameText); }
  function drawFilter() {
    document.querySelectorAll('[data-hide]').forEach(function (b) { b.checked = !hiddenKinds[b.dataset.hide]; });
    $('filter-all').hidden = !frameText && !Object.keys(hiddenKinds).length;
  }
  function setFilter(hidden) {
    hiddenKinds = hidden;
    localStorage.setItem('ukryte', Object.keys(hidden).join(','));
    drawFilter();
    reloadFrames();
  }
  function reloadFrames() {
    framesAsk++;
    frames = [];
    framesBusy = framesEnd = false;
    framesError = '';
    framesUnseen = 0;
    framesNext = 999999999999999;
    $('frames').textContent = '';
    moreFrames();
  }
  $('frame-filter').onchange = function (e) {
    var box = e.target, next = Object.assign({}, hiddenKinds);
    if (!box.dataset.hide) return;  // pole szukania i czas mają własną obsługę
    if (box.checked) delete next[box.dataset.hide]; else next[box.dataset.hide] = 1;
    setFilter(next);
  };
  $('filter-all').onclick = function () {
    clearTimeout(frameTextTimer);
    $('frame-text').value = frameText = '';
    setFilter({});
  };
  (localStorage.getItem('ukryte') || '').split(',').forEach(function (k) { if (k) hiddenKinds[k] = 1; });
  drawFilter();
  $('frame-text').oninput = function () {
    var field = this;
    clearTimeout(frameTextTimer);
    frameTextTimer = setTimeout(function () {
      frameText = field.value;
      drawFilter();
      reloadFrames();
    }, 300);
  };
  $('frames-new').onclick = function () { $('tab-frames').scrollTop = 0; };

  var picked = null;  // ramka klikniętego punktu śladu: z niej, a nie z ostatnich danych stacji, powstaje cały panel
  function fromFrame(f) {
    var path = f.raw.slice(0, f.raw.indexOf(':')).split(',').slice(1), out = { heard: {}, path: path.join(',') };
    ['name', 'sender', 'symbol', 'comment', 'lat', 'lon', 'course', 'speed', 'altitude', 'weather', 'app', 'gate', 'ts'].forEach(function (k) {
      if (f[k] !== undefined) out[k] = f[k];
    });
    out.kind = f.kind === 'obiekt' ? 'obiekt' : 'stacja';
    out.heard[f.source] = f.ts;
    out.direct = !f.gate && !path.some(function (p) { return p.slice(-1) === '*'; });
    return out;
  }
  // `at`: z czego na mapie przyszło kliknięcie: czas punktu śladu (z boku tylko jego ramka), 0 to sam ślad
  function select(name, pan, at) {
    var before = selected;
    selected = name;
    picked = null;
    if (openBulletin) { openBulletin = null; $('tab-station').textContent = ''; }
    if (tab !== 'station') stationFrom = tab === 'weather' || tab === 'telemetry' || tab === 'settings' || tab === 'chat' ? tab : 'stations';
    [before, name].forEach(function (n) { if (n) dirty.map[n] = dirty.map[n] || 1; });
    openTab('station');
    drawDetails();
    if (pan) showOnMap(station(name), 12);
    api('/api/station/' + encodeURIComponent(name)).then(function (data) {
      if (selected !== name) return;
      if (data.track.length) {
        mapa.setTrack(name, data.track.map(function (p) { return [p[1], p[2], p[0]]; }));
        dirty.map[name] = 1;
        schedule();
      }
      if (!at) {
        drawDetails(data.frames, data.weather);
        if (at === 0) showFirstFrame();
        return;
      }
      api('/api/frame/' + encodeURIComponent(name) + '/' + at).then(function (point) {
        if (selected !== name) return;
        picked = point.frames[0] || null;
        drawDetails(picked ? point.frames : data.frames);
        if (!picked) $('tab-station').insertBefore(el('p', 'empty', Jezyk.t('Ramki z tego punktu już nie ma, to ostatnie dane stacji.')), $('tab-station').children[1]);
        else showFirstFrame();
      }, function () {});
    }, function () {});
  }

  function showFirstFrame() {
    var box = $('tab-station'), first = box.querySelector('.rows .raw, .rows .empty');
    if (first && first.getBoundingClientRect().bottom > scroller('station').getBoundingClientRect().bottom) first.scrollIntoView(false);
  }

  // przycisk z samym rysunkiem; nazwa jest w dymku
  function iconButton(cls, name, title) {
    var b = el('button', (cls + ' z-ikona').trim());
    b.type = 'button';
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-' + name + '"/></svg>';
    b.title = title;
    b.setAttribute('aria-label', title);
    return b;
  }
  function mapButton(box, s) {
    if (s && s.lat !== undefined) box.appendChild(iconButton('', 'pinezka', Jezyk.t('Pokaż na mapie'))).onclick = function () { showOnMap(s, 13); };
  }
  function writeButton(box, name) {
    if (!name || config && name === config.call) return;
    var write = box.appendChild(iconButton('main write-top', 'koperta', Jezyk.t('Wyślij depeszę do {0}').replace('{0}', name)));
    write.onclick = function () { depesze.write(name); };
  }
  // karta stacji wysłana depeszą; format czyta `cardLink` w depesze.js, więc słowa „Stacja” nie tłumaczymy
  function cardText(s) {
    var text = 'Stacja ' + s.name + ', ' + (s.lat === undefined ? 'bez pozycji' : s.lat.toFixed(5) + ',' + s.lon.toFixed(5));
    var room = 67 - text.length - 2;  // całość w jednej ramce
    return text + (s.comment && room > 5 ? ', ' + s.comment.slice(0, room).trim() : '');
  }
  function cardButton(box, s) {
    box.appendChild(el('button', 'ask-top', Jezyk.t('Wyślij kartę depeszą'))).onclick = function () { depesze.sendCard(cardText(s)); };
  }
  var card = null;  // stacja z depeszy, której nie ma na naszej liście: tylko znak i pozycja
  function openCard(name, lat, lon) {
    card = station(name) ? null : { name: name, lat: lat, lon: lon };
    select(name);
    var s = station(name) || card;
    if (s.lat !== undefined) showOnMap(s, 12);
  }
  function detailRow(dl, label, value) {
    if (!value) return;
    dl.appendChild(el('dt', '', label));
    var dd = dl.appendChild(el('dd', '', value.nodeType ? '' : value));
    if (value.nodeType) dd.appendChild(value);
  }
  // na zewnątrz: aprs.fi zna też obiekty, QRZ.com tylko znaki krótkofalarskie
  function addLinks(box, s) {
    var links = box.appendChild(el('div', 'links')), sign = baseCall(s.name);
    function link(text, url) {
      var a = links.appendChild(el('a', '', text));
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    link('aprs.fi', 'https://aprs.fi/#!call=a%2F' + encodeURIComponent(s.name));
    if (/^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{3,7}$/.test(sign)) link('QRZ.com', 'https://www.qrz.com/db/' + sign);
  }
  function blockIcon(title) {
    var b = el('button', 'z-ikona');
    b.type = 'button';
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-blokada"/></svg>';  // stały napis
    b.title = title;
    b.setAttribute('aria-label', title);
    return b;
  }
  function blockButton(box, call) {
    var hide = box.appendChild(blockIcon(Jezyk.t('Zablokuj {0}').replace('{0}', call)));
    hide.classList.add('na-koncu');
    hide.onclick = function () { openBlocks(); block(call, true); };
  }
  function addFrames(box, rows) {
    rows.forEach(function (f) {
      var line = box.appendChild(el('code', 'raw' + (f.source === 'nadane' ? ' nadane' : '')));
      if (f.audio) line.appendChild(decoders(f));
      line.appendChild(el('span', 'when', clock(f.ts) + ' '));
      line.title = SOURCE[f.source] || '';
      if (f.source === 'nadane') line.appendChild(icon('nadane'));
      line.appendChild(icon(f.source === 'nadane' ? sentWay(f) : f.source));
      line.appendChild(Pomoc.frameCode(f.raw)).className = 'frame';
      if (f.app) line.appendChild(el('div', '', Jezyk.t('Program') + ': ' + f.app));
    });
  }
  var historyShown = false;  // karta rysuje się od nowa przy każdej ramce, a rozwinięcie ma zostać
  function addWeatherHistory(box, reports) {
    var fold = box.appendChild(el('details', 'filtry dzieje-karty'));
    fold.open = historyShown;
    fold.ontoggle = function () { historyShown = fold.open; };
    fold.appendChild(el('summary', '', Jezyk.t('Historia pogody')));
    fold.appendChild(weatherList(reports));
  }
  function drawDetails(rows, reports) {
    if (openBulletin) { drawBulletin(); return; }
    var s = picked ? fromFrame(picked) : station(selected), box = $('tab-station'), old = box.querySelector('.rows');
    box.textContent = '';
    var back = el('button', '', Jezyk.t('Powrót'));
    back.onclick = function () {
      var was = selected;
      selected = null;
      if (was) dirty.map[was] = 1;
      openTab(stationFrom);
    };
    box.appendChild(back);
    if (!s) {
      box.appendChild(el('p', 'empty', Jezyk.t('Tej stacji już nie ma na liście.')));
      if (card && card.name === selected && card.lat !== undefined) {
        box.appendChild(el('p', '', Jezyk.t('Pozycja z depeszy:') + ' ' + card.lat.toFixed(5) + ', ' + card.lon.toFixed(5)));
      }
      var only = box.appendChild(el('div', 'akcje'));
      writeButton(only, selected);
      if (card && card.name === selected) mapButton(only, card);
      return;
    }
    // belka stacji jak w APRSdroidzie: znak, po prawej odległość z kierunkiem nad godziną, pod spodem opis
    var d = distance(s), head = box.appendChild(el('div', 'head'));
    var h = head.appendChild(el('h2'));
    h.appendChild(symbol(s.symbol));
    var title = h.appendChild(el('span', 'znak', s.name));
    addWays(title, s, isRadio(s) && !s.gate, !!s.heard.aprsis || !!s.gate);
    if (s.ts && document.documentElement.classList.contains('aprsdroid')) title.style.color = ageColor(now() - s.ts);
    farText(h.appendChild(el('small')), d, s.ts ? (d ? '\n' : '') + stamp(s.ts).slice(0, -3) : '');
    if (s.lat !== undefined) h.appendChild(flag(s)).onclick = function () { followFlag(this); };
    if (s.comment) head.appendChild(el('p', 'note', s.comment));
    if (s.status) head.appendChild(el('p', 'note status', s.status));  // u stacji pogodowych tu stoi prognoza
    head.appendChild(el('p', '', heardText(s)));
    // na górze, żeby nie trzeba było przewijać; tu także do stacji, która nie zgłosiła obsługi wiadomości
    var top = box.appendChild(el('div', 'akcje'));
    // obiekt sam nie odbiera, ale ten, kto go nadaje, już tak: „Depesza” idzie wtedy do niego, a pod spodem stoi, czemu
    var object = s.kind === 'obiekt' && s.sender !== s.name, from = s.sender || s.name;
    var answers = s.kind !== 'obiekt' && !(config && s.name === config.call);
    if (object) writeButton(top, s.sender);
    if (answers) writeButton(top, s.name);
    mapButton(top, s);
    if (answers) {
      var ask = top.appendChild(el('button', 'ask-top', Jezyk.t('Odpytaj')));
      ask.onclick = function () { zapytania.open(s.name); };
    }
    cardButton(top, s);
    ['weather', 'telemetry'].forEach(function (kind) {
      if (s[kind]) top.appendChild(el('button', 'ask-top', Jezyk.t(wykresy.titles[kind]))).onclick = function () { wykresy.open(s.name, kind); };
    });
    if (!s.own && from !== config.call) blockButton(top, from);
    if (object) box.appendChild(el('p', 'object-note', Jezyk.t('{0} to obiekt nadawany przez {1}.').replace('{0}', s.name).replace('{1}', s.sender)));
    var dl = el('dl');
    function row(label, value) { detailRow(dl, label, value); }
    row(Jezyk.t('Program'), s.app);
    row(Jezyk.t('Odległość'), d && kmText(d.km) + ', ' + Jezyk.t('azymut') + ' ' + d.bearing + '°');
    row(Jezyk.t('Pozycja'), s.lat !== undefined && s.lat.toFixed(5) + ', ' + s.lon.toFixed(5));
    row(Jezyk.t('Ruch'), motionText(s));
    row(Jezyk.t('Wysokość'), s.altitude && s.altitude + ' ' + Jezyk.t('m n.p.m.'));
    var weather = s.weather && weatherColored(s.weather);
    if (weather && s.ts - (s.weather_ts || s.ts) >= 60) weather.appendChild(document.createTextNode(' (' + ago(s.weather_ts) + ')'));
    row(Jezyk.t('Pogoda'), weather);
    row(Jezyk.t('Telemetria'), s.telemetry && telemetryLines(s).join('; ') + (s.ts - (s.telemetry_ts || s.ts) >= 60 ? ' (' + ago(s.telemetry_ts) + ')' : ''));
    row(Jezyk.t('Ścieżka'), s.path);
    row(Jezyk.t('Nadaje'), !object && s.sender !== s.name && s.sender);
    row(Jezyk.t('Ramki'), s.count && String(s.count));
    row(Jezyk.t('Ostatnia ramka'), s.ts && new Date(s.ts * 1000).toLocaleString('pl-PL'));
    box.appendChild(dl);
    addLinks(box, s);
    var sign = baseCall(s.name), others = Object.keys(stations).filter(function (n) { return n !== s.name && baseCall(n) === sign; }).sort();
    if (others.length) {
      box.appendChild(el('h3', '', Jezyk.t('Inne SSID tego znaku')));
      others.forEach(function (n) {
        var o = stations[n], far = distance(o), b = box.appendChild(el('button', 'ssid' + (beaconOf(n) ? ' mine' : '')));
        b.type = 'button';
        b.appendChild(symbol(o.symbol));
        b.appendChild(el('span', 'name', n));
        farText(b.appendChild(el('small')), far, (far ? ', ' : '') + ago(o.ts));
        b.onclick = function () { select(n, true); };
      });
    }
    if (rows) {
      old = el('div', 'rows');
      if (reports && reports.length > 1) addWeatherHistory(old, reports);
      var title = old.appendChild(el('div', 'naglowek'));  // „Wyczyść” w jednym wierszu z tytułem, z prawej
      title.appendChild(el('h3', '', Jezyk.t(picked ? 'Ramka z tego punktu' : 'Ostatnie ramki')));
      if (rows.length && !picked) {
        var clear = title.appendChild(el('button', 'z-ikona')), of = s.name;
        clear.type = 'button';
        clear.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-miotla"/></svg>';  // stały napis
        clear.title = Jezyk.t('Wyczyść listę ramek');
        clear.setAttribute('aria-label', clear.title);
        twice(clear, Jezyk.t('Na pewno wyczyścić?'), function (b) { api('/api/clear', { what: 'frames', name: of }).catch(failed(b)); });
      }
      addFrames(old, rows);
    }
    if (old) box.appendChild(old);
  }

  // --- ustawienia ---

  function field(name) { return choice($('tab-settings').elements[name]); }

  // --- znak i SSID: w ustawieniach to jeden napis (SP3ABC-7), na stronie dwa pola ---

  function setCall(call, ssid, value) {
    var parts = String(value || '').trim().split('-');
    call.value = parts[0];
    ssid.value = parts[1] || '';
  }
  function getCall(call, ssid) {
    var base = call.value.trim();
    return base && ssid.value && base.indexOf('-') < 0 ? base + '-' + ssid.value : base;
  }
  // przyjęte w APRS znaczenia końcówek; to zwyczaj, nie wymóg
  var SSID = [Jezyk.t('stacja domowa'), Jezyk.t('dodatkowa'), Jezyk.t('dodatkowa'), Jezyk.t('dodatkowa'), Jezyk.t('dodatkowa'), Jezyk.t('telefon, inne sieci'), Jezyk.t('teren, satelita'), Jezyk.t('ręczne radio'),
    Jezyk.t('łódź, drugi pojazd'), Jezyk.t('samochód'), Jezyk.t('bramka internetowa'), Jezyk.t('balon, samolot'), Jezyk.t('lokalizator'), Jezyk.t('stacja pogodowa'), Jezyk.t('ciężarówka'), Jezyk.t('dodatkowa')];
  function callFields(call, ssid) {
    SSID.forEach(function (about, n) {
      var option = ssid.appendChild(el('option', '', (n || Jezyk.t('brak')) + ' - ' + about));
      option.value = n || '';
    });
    // wpisany w całości „SP3ABC-7” rozchodzi się na oba pola
    call.addEventListener('change', function () { if (/-([1-9]|1[0-5])$/.test(call.value.trim())) setCall(call, ssid, call.value); });
  }
  callFields(field('call'), field('ssid'));
  // Każda sekcja z polami zapisuje się osobno. Zmieniona i niezapisana („zmienione”) zachowuje wpisane wartości.
  function namesIn(section) {
    var all = Array.prototype.map.call(section.querySelectorAll('[name]'), function (f) { return f.name; });
    return all.filter(function (n, i) { return all.indexOf(n) === i && n !== 'ssid'; });  // SSID to część znaku
  }
  function setting(c, name) {
    var at = name.split('.');
    return at[1] ? c[at[0]][at[1]] : c[name];
  }
  function unsaved() { return Array.prototype.slice.call(document.querySelectorAll('#tab-settings .zmienione')); }
  function say(section, text) { section.querySelector('.zapis').textContent = text && Jezyk.t(text); }
  function mark(section, on) {
    if (on) section.classList.remove('zapisane');
    section.classList.toggle('zmienione', on);
    section.querySelector('.zapisz').disabled = !on;
    say(section, '');
  }
  function fillSettings() {
    Array.prototype.forEach.call(document.querySelectorAll('#tab-settings .section:not(.zmienione)'), function (section) {
      namesIn(section).forEach(function (name) {
        var f = field(name), v = setting(config, name);
        if (name === 'call') setCall(f, field('ssid'), v);
        else if (f.type === 'checkbox') f.checked = v;
        else f.value = v === null || v === undefined ? '' : v;
      });
    });
    field('smtp.password').placeholder = config.smtp.password_set ? Jezyk.t('zapisane, puste = bez zmian') : '';
  }
  // całe obecne ustawienia z podmienionymi polami jednej sekcji; beacony zapisują się swoją drogą (zakładka „Beacony”)
  function readSection(section) {
    var out = JSON.parse(JSON.stringify(config));
    delete out.beacons;
    namesIn(section).forEach(function (name) {
      var f = field(name), at = name.split('.'), v = f.type === 'checkbox' ? f.checked : f.value.trim();
      if (name === 'call') v = getCall(f, field('ssid'));
      if (name === 'lat' || name === 'lon') v = v.replace(',', '.') || null;
      if (at[1]) out[at[0]][at[1]] = v; else out[name] = v;
    });
    return out;
  }
  // „Monitor” pokazuje dziennik Direwolfa tego komputera: bez działającego Direwolfa, z wyłączonym radiem albo z Direwolfem gdzie indziej zakładki nie ma
  var direwolfHere = false, radioUp = false;
  function monitorTab() { return document.querySelector('nav [data-tab=console]'); }
  function drawMonitorTab() {
    var radio = config.direwolf;
    monitorTab().hidden = !(direwolfHere && radioUp && radio.enabled && ['127.0.0.1', 'localhost', '::1'].indexOf(radio.host) >= 0);
    if (tab === 'console' && monitorTab().hidden) openTab('stations');
  }
  function useConfig(c) {
    var old = config;
    pointed = null;
    touchOwn();  // dotychczasowe: wyłączony beacon ma zniknąć z mapy
    config = c;
    if (window.Jezyk && Jezyk.set(c.lang || 'en')) { location.reload(); return; }
    drawBlocked();
    drawMonitorTab();
    beacony.draw();
    $('igate-beacon').hidden = !c.beacons.some(function (b) { return b.igate; });
    $('own').textContent = c.call || 'Eterion APRS';
    fillSettings();
    $('passcode-call').textContent = c.call ? '(' + c.call.split('-')[0] + ')' : '';
    unsaved().forEach(function (section) {
      var other = namesIn(section).some(function (name) { return setting(old, name) !== setting(c, name); });
      if (other) say(section, 'Ustawienia zmieniono w innym miejscu. Zapis je zastąpi.');
    });
    mapa.setBase();
    refresh();
  }
  // przez chwilę „✓ Zapisano” przy „Zapisz” sekcji albo okienka
  function saved(section) {
    section.classList.add('zapisane');
    clearTimeout(section.savedTimer);
    section.savedTimer = setTimeout(function () { section.classList.remove('zapisane'); }, 3000);
  }
  function saveSection(section) {
    var names = namesIn(section);
    // nowy język przeładowuje stronę: potwierdzenie pokaże się po niej
    if (names.indexOf('lang') >= 0 && field('lang').value !== config.lang) sessionStorage.setItem('zapisano', section.id);
    Pomoc.commit(section).then(function () { return names.length ? api('/api/config', readSection(section)) : null; }).then(function (c) {
      mark(section, Pomoc.waits(section));
      if (c) useConfig(c);
      saved(section);
    }).then(null, function (e) { sessionStorage.removeItem('zapisano'); say(section, e.message); section.scrollIntoView(); });  // błąd stoi pod tytułem
  }
  // Pole z nazwą to ustawienie programu, a bez nazwy czeka na zapis, gdy samo się zgłosiło (Pomoc.later, Pomoc.task)
  $('tab-settings').oninput = $('tab-settings').onchange = function (e) {
    var section = e.target.closest('details');
    if (e.target.name || Pomoc.waits(section)) mark(section, true);
  };
  $('tab-settings').onsubmit = function (e) { e.preventDefault(); };
  $('tab-settings').onkeydown = function (e) {
    if (e.key === 'Enter' && e.target.name && e.target.tagName === 'INPUT') { e.preventDefault(); saveSection(e.target.closest('details')); }
  };
  function controls(section) { return Array.prototype.slice.call(section.querySelectorAll('input, select, textarea')); }
  function state(f) { return f.type === 'checkbox' || f.type === 'radio' ? 'checked' : 'value'; }
  // „Anuluj” cofa pola do stanu sprzed pierwszej zmiany. Zapamiętujemy go, zanim ruch myszy czy klawiatury coś zmieni
  function remember(e) {
    var section = e.target.closest && e.target.closest('details');
    if (!section || section.classList.contains('zmienione')) return;
    section.snapshot = controls(section).filter(function (f) { return f.type !== 'file'; }).map(function (f) { return [f, f[state(f)]]; });
  }
  ['mousedown', 'touchstart', 'keydown', 'focusin'].forEach(function (type) { $('tab-settings').addEventListener(type, remember, true); });
  function restore(section) {
    var before = section.snapshot || [];
    function put() { before.forEach(function (p) { p[0][state(p[0])] = p[1]; }); }
    var changed = before.filter(function (p) { return p[0][state(p[0])] !== p[1]; });
    put();
    // te same zdarzenia co przy ręcznej zmianie, żeby podgląd (motyw, mapa, napisy) też wrócił
    changed.forEach(function (p) {
      if (p[0].type === 'radio' && !p[1]) return;
      ['input', 'change'].forEach(function (type) { p[0].dispatchEvent(new Event(type, { bubbles: true })); });
    });
    put();  // któreś pole mogło przy okazji ustawić inne (np. port)
    Pomoc.drop(section);
    mark(section, false);
    fillSettings();
  }
  Array.prototype.forEach.call(document.querySelectorAll('#tab-settings .zapisz'), function (b) {
    b.onclick = function () { saveSection(b.closest('details')); };
    var back = b.parentNode.appendChild(el('button', 'przywroc', Jezyk.t('Anuluj')));
    back.type = 'button';
    back.title = Jezyk.t('Cofa niezapisane zmiany w tej sekcji');
    back.onclick = function () { restore(back.closest('details')); };
  });
  // motyw i mapę widać od razu po wyborze, jeszcze przed zapisaniem
  ['map', 'map_tone', 'theme'].forEach(function (k) { field(k).onchange = function () { mapa.setBase(); }; });
  field('direwolf.type').onchange = function () {
    var port = field('direwolf.port');
    if (port.value === '8000' || port.value === '8001') port.value = this.value === 'kiss' ? '8001' : '8000';
  };
  field('smtp.encryption').onchange = function () {
    var port = field('smtp.port');
    if (port.value === '587' || port.value === '465') port.value = this.value === 'ssl' ? '465' : '587';
  };
  $('mail-test').onclick = function () {
    api('/api/mail/test', {}).catch(function (e) { $('mail-state').textContent = e.message; });
  };

  // --- obciążenie kanału ---

  var spammersAsk = 0;
  // lista jest w sekcji „Flood” ustawień: liczymy ją tylko, gdy widać
  function showSpammers() {
    if (tab !== 'settings' || !$('set-zamulacze').open) return;
    if (!$('spammers').firstChild) { $('spammers-empty').hidden = true; $('spammers').appendChild(spin(Jezyk.t('Doładowywanie...'))); }
    readSpammers();
  }
  $('set-zamulacze').addEventListener('toggle', showSpammers);
  function readSpammers() {
    var ask = ++spammersAsk;
    api('/api/spammers').then(function (data) {
      if (ask === spammersAsk) drawSpammers(data);
    }, function (e) {
      if (ask !== spammersAsk) return;
      $('spammers').textContent = '';
      $('spammers-empty').textContent = e.message;
      $('spammers-empty').hidden = false;
    });
  }
  function drawSpammers(data) {
    var box = document.createDocumentFragment();
    data.list.forEach(function (s) {
      var li = el('li'), who = el('button', 'who'), hide = blockIcon(Jezyk.t('Zablokuj {0}').replace('{0}', s.name));
      who.type = 'button';
      who.appendChild(el('span', 'name', s.name));
      who.appendChild(el('small', '', Jezyk.t('ramek') + ': ' + s.count + ', ' + Jezyk.t('średnio co {0}').replace('{0}', s.every < 120 ? Math.round(s.every) + ' s' : Math.round(s.every / 60) + ' min') + ', ' + Jezyk.t('ostatnia {0}').replace('{0}', ago(s.last))));
      if (stations[s.name]) who.onclick = function () { select(s.name, true); };
      else who.disabled = true;  // nadaje tylko obiekty: nie ma własnej stacji do pokazania
      hide.onclick = function () {
        hide.disabled = true;
        block(s.name, true).then(function (ok) {
          if (ok) readSpammers();
          else { hide.disabled = false; openBlocks(); }  // tam widać, czemu się nie udało
        });
      };
      li.appendChild(who);
      if (stations[s.name] && stations[s.name].lat !== undefined) {
        var pin = li.appendChild(flag(stations[s.name]));
        pin.onclick = function () { followFlag(this); };
      }
      li.appendChild(hide);
      box.appendChild(li);
    });
    $('spammers').textContent = '';
    $('spammers').appendChild(box);
    $('spammers-empty').textContent = Jezyk.t('Nikt nie nadaje za często.');
    $('spammers-empty').hidden = data.list.length > 0;
  }

  // --- blokady ---

  function block(call, on) {
    $('block-error').textContent = '';
    return api('/api/block', { call: call, on: on }).then(function (data) {
      config.blocked = data.blocked;
      drawBlocked();
      return true;
    }, function (e) { $('block-error').textContent = e.message; });
  }
  function drawBlocked() {
    var list = (config && config.blocked) || [], box = document.createDocumentFragment();
    list.forEach(function (call) {
      var li = el('li'), b = el('button', '', Jezyk.t('Odblokuj'));
      b.type = 'button';
      b.onclick = function () { block(call, false); };
      li.appendChild(el('span', 'name', call));
      li.appendChild(b);
      box.appendChild(li);
    });
    $('blocked').textContent = '';
    $('blocked').appendChild(box);
    $('blocked-empty').hidden = list.length > 0;
  }
  function addBlock() {
    var input = $('block-call'), call = input.value.trim();
    if (call) block(call, true).then(function (done) { if (done) input.value = ''; });
  }
  $('block-add').onclick = addBlock;
  $('block-call').onkeydown = function (e) {
    if (e.key === 'Enter') { e.preventDefault(); addBlock(); }  // Enter nie zapisuje ustawień
  };

  // rozwinięta sekcja ustawień zostaje po ponownym otwarciu: otwiera ją wymiary.js, a po dłuższej przerwie zwija foldOldSettings
  function sections() { return Array.prototype.slice.call(document.querySelectorAll('#tab-settings .section')); }
  sections().forEach(function (d) {
    d.addEventListener('toggle', function () {
      if (d.open) {
        sections().forEach(function (x) { if (x !== d) x.open = false; });  // jedna rozwinięta naraz
        // zwinięcie sekcji powyżej przesuwa listę: otwartej nie wolno zgubić
        if (d.getBoundingClientRect().top < scroller('settings').getBoundingClientRect().top) d.scrollIntoView();
      }
      localStorage.setItem('sekcje', sections().filter(function (x) { return x.open; }).map(function (x) { return x.id; }).join(',') || '-');
    });
  });
  $('beacon-setup').onclick = function () { openTab('beacons'); };
  function openSettings(section) {
    var low = /^set-mapa/.test(section) && panelShare() < 0.25;  // guzik na mapie przy zsuniętym panelu
    openTab('settings');
    if (low) setSplit(0.75 * mainSize());
    $(section).open = true;
    $(section).scrollIntoView();
  }

  function openBlocks() {  // blokady są w dolnej części sekcji „Flood”
    openSettings('set-zamulacze');
    $('block-head').scrollIntoView();
  }

  // pole „Tryb pracy” na pasku (tryb/pasek-tryb.js)
  window.addEventListener('pokaz-tryb', function (e) { e.preventDefault(); openSettings('set-tryb'); });

  // --- po przeładowaniu strony (restart programu, zmiana trybu, wersji) zostajemy tam, gdzie byliśmy, z tymi samymi okienkami ---

  function scroller(name) { var t = $('tab-' + name); return t.querySelector('.scroll') || t; }

  var placed = false;  // dopóki nie odtworzone, nie nadpisujemy zapisanego miejsca
  window.addEventListener('beforeunload', function () {
    if (!placed) return;
    if (tab === 'settings') leftSettings();
    // stacja i rozmowa zależą od danych: zapisujemy ich listę, a znak osobno
    var at = listTab();
    sessionStorage.setItem('miejsce', JSON.stringify({ tab: at, top: scroller(at).scrollTop,
      station: tab === 'station' ? selected : null, bulletin: openBulletin, chat: tab === 'chat' ? depesze.peer() : null,
      draft: $('chat-send').elements.text.value, writing: depesze.writing(), picture: !$('image-dialog').hidden, search: $('search').value,
      sizes: SIZES.filter(sizesOpen),
      packets: depesze.shownPackets(), query: zapytania.target() }));
  });
  // Okienka z niedokończonym wpisem: tego przeładowanie by nie odtworzyło, więc strona czeka z nim na ich zamknięcie.
  // Depesza i nietknięte okienko obrazka otwierają się po przeładowaniu same (restorePlace)
  function editing() {
    return unsaved().length > 0 || ['send', 'chat', 'beacon', 'bulletin'].some(function (name) { return !$(name + '-dialog').hidden; }) ||
      !$('image-dialog').hidden && depesze.pictureTouched();
  }
  var stale = false;  // program ruszył od nowa, a strona jeszcze nie
  setInterval(function () { if (stale && $('lost').hidden && !editing()) location.reload(); }, 1000);
  function restorePlace() {
    var was = null, done = $(sessionStorage.getItem('zapisano'));
    sessionStorage.removeItem('zapisano');
    if (done) saved(done);
    try { was = JSON.parse(sessionStorage.getItem('miejsce')); } catch (e) { /* zły zapis */ }
    placed = true;
    was = was || { tab: localStorage.getItem('zakladka'), top: 0 };  // program włączony od nowa: sama zakładka
    // wymiary.js otworzył sekcję, zanim ktokolwiek słuchał: teraz dociągnie ona swoje dane
    sections().forEach(function (d) { if (d.open) d.dispatchEvent(new Event('toggle')); });
    if (!was || !$('tab-' + was.tab)) { showHeight(); return; }
    if (was.tab === 'settings') settingsTop = was.top;
    if (was.search) { $('search').value = was.search; $('search').oninput(); }
    openTab(was.tab);
    setTimeout(function () { scroller(was.tab).scrollTop = was.top; }, 100);
    if (was.station && stations[was.station]) select(was.station);
    if (was.bulletin) showBulletin(was.bulletin);
    if (was.chat) {
      depesze.open(was.chat);
      $('chat-send').elements.text.value = was.draft || '';
      if (was.writing) depesze.write(was.chat);
      if (was.picture) depesze.picture();
    }
    SIZES.forEach(function (name) { if (was.sizes && was.sizes.indexOf(name) >= 0) $(name + '-open').click(); });
    if (was.packets) depesze.packets(was.packets[0], was.packets[1]);
    if (typeof was.query === 'string') zapytania.open(was.query);
  }

  // --- o programie ---

  function drawAbout() {
    if (!$('set-about').open) return;
    $('about-version').textContent = (version || '–') + (build ? ', ' + Jezyk.t('kompilacja') + ' ' + build : '');
    $('about-call').textContent = (config && config.call) || '–';
    var list = Object.keys(stations).map(function (k) { return stations[k]; });
    $('about-stations').textContent = list.length + ', ' + Jezyk.t('w tym z radia') + ' ' + list.filter(isRadio).length;
    $('about-address').textContent = location.host;
  }
  $('set-about').addEventListener('toggle', drawAbout);

  // --- beacon ---

  // Po wysłaniu przez chwilę samo „Wysłano”. Za ile można nadać następny, mówimy dopiero, gdy ktoś kliknie
  // za wcześnie i program odmówi: wtedy odliczamy sekundy.
  var SENT_SHOWN = 5000, beaconSending = false, beaconWaitEnd = 0, beaconSentEnd = 0, beaconTick = 0, beaconShown = '';
  // `parts`: czasy, z których widać tyle, ile się mieści (chowa je sam CSS); bez nich zwykły napis
  function showBeacon(text, parts) {
    var box = $('beacon-state'), key = parts ? parts.join('\n') : text;
    if (key === beaconShown) return;
    beaconShown = key;
    box.className = parts ? 'parts' : '';
    box.textContent = box.title = parts ? '' : text;
    (parts || []).forEach(function (p, i) { box.appendChild(el('span', '', (i ? '· ' : '') + p)); });
  }
  function drawBeacon(error) {
    var wait = /można znów nadać za (\d+) s/.exec(error || '');
    if (wait) {
      beaconWaitEnd = Date.now() + wait[1] * 1000;
      beaconSentEnd = 0;
    } else if (error) beaconWaitEnd = beaconSentEnd = 0;
    var b = beaconState, button = $('beacon');
    var left = Math.ceil((beaconWaitEnd - Date.now()) / 1000), fresh = Date.now() < beaconSentEnd;
    button.disabled = beaconSending;
    var hint = b.call === '' ? Jezyk.t('Nie ma żadnego beacona')
      : noDefaultBeacon() ? Jezyk.t('Ustaw domyślny beacon') : Jezyk.t('Nadaj teraz') + (b.call ? ': ' + b.call : '');
    if (button.title !== hint) { button.title = hint; button.setAttribute('aria-label', hint); }
    button.classList.toggle('liczy', left > 0);
    $('beacon-left').textContent = left > 0 ? left : '';
    if ((left > 0 || fresh) && !beaconTick) beaconTick = setInterval(drawBeacon, 1000);
    if (left > 0) {
      showBeacon(Jezyk.t('Beacon można znów nadać za {0} s').replace('{0}', left));
      $('beacon-state').classList.add('licznik');
      return;
    }
    if (fresh) return showBeacon(Jezyk.t('Wysłano'));
    clearInterval(beaconTick);
    beaconTick = 0;
    var sent = b.state === 'nadano' || b.state === 'przekazano', parts = [];
    if (error || (b.state && !sent)) { showBeacon(Jezyk.t(error || b.state)); return; }
    if (sent && b.last) parts.push(Jezyk.t('Wysłano {0}').replace('{0}', ago(b.last)));
    if (parts.length && b.echo.length) parts.push(Jezyk.t('powtórzył {0}').replace('{0}', b.echo.join(', ')));
    if (b.next) parts.push((parts.length ? Jezyk.t('następny o {0}') : Jezyk.t('Następny o {0}')).replace('{0}', clock(b.next).slice(0, 5)));
    showBeacon('', parts);
  }
  // piorun na górnej belce nadaje tylko beacon „Domyślny”; bez niego prowadzi do listy, żeby go zaznaczyć
  function noDefaultBeacon() { return !!config && !config.beacons.some(function (b) { return b['default']; }); }
  var beaconRed = 0;
  $('beacon').onclick = function () {
    var button = this;
    button.classList.add('klik');
    clearTimeout(beaconRed);
    beaconRed = setTimeout(function () { button.classList.remove('klik'); }, 1000);
    if (noDefaultBeacon()) {
      openTab('beacons');
      beacony.note(config.beacons.length ? 'Nie wybrano domyślnego beacona' : 'Utwórz nowy beacon i zaznacz przy nim „Domyślny”', true);
      return;
    }
    beaconSending = this.disabled = true;
    api('/api/beacon', {}).then(function (b) { beaconSending = false; beaconState = b; beaconWaitEnd = 0; beaconSentEnd = Date.now() + SENT_SHOWN; Pomoc.redBolt($('beacon')); drawBeacon(); },
      function (e) { beaconSending = false; drawBeacon(e.message); });
  };

  // --- wybór ścieżki ---

  var pathPicker = window.Sciezki({ config: function () { return config; }, stations: function () { return stations; }, ago: ago, distance: distance, decoders: decoders, showPath: mapa.showPath, hasPath: mapa.hasPath, pathMap: mapa.pathMap });
  pathPicker(field('path').parentNode, field('path'));

  // --- lista beaconów ---

  var beacony = window.Beacony({
    config: function () { return config; }, saved: useConfig, clock: clock, via: via,
    callFields: callFields, setCall: setCall, getCall: getCall, pathPicker: pathPicker, miniMap: mapa.mini, miniTools: mapa.miniTools, spot: mapa.spot,
    packets: function (url) { depesze.packets(url); },
    // beacon bez własnego miejsca stoi tam, gdzie stacja
    showBeacon: function (b) {
      var at = b.lat === null ? config : b;
      if (at.lat === null) return;
      uncoverMap();
      showOnMap(at, 13);
      mapa.markPlace([at.lat, at.lon], b.symbol);
    }
  });
  $('igate-beacon').onclick = beacony.showIgate;

  // --- kreator ramek ---

  var kreator = window.Kreator({ config: function () { return config; }, mapZoom: function () { return map.getZoom(); }, miniMap: mapa.mini, miniTools: mapa.miniTools, spot: mapa.spot, pathPicker: pathPicker, clock: stamp });

  // --- depesze ---

  var depesze = window.Depesze({
    version: function () { return version; }, config: function () { return config; }, tab: function () { return tab; }, openTab: openTab, pathPicker: pathPicker, ago: ago, clock: clock, select: select, openCard: openCard, via: via,
    programOf: function (name) { return (stations[name] || {}).app || ''; }  // pusty: nie wiadomo
  });

  // --- biuletyny ---

  var bulletinForm = $('bulletin-form').elements;
  var bulletinPaths = pathPicker(bulletinForm.path.parentNode, bulletinForm.path);
  Pomoc.options($('bulletin-more'), bulletinPaths);
  function bulletinWays() { return ['radio', 'aprsis'].filter(function (way) { return bulletinForm[way].checked; }); }
  bulletinForm.radio.onchange = function () { bulletinForm.path.disabled = !this.checked; };  // net idzie bez ścieżki
  // mój bez wybranej drogi idzie wszystkimi, które są włączone; `source` to wtedy główna z nich
  function addBulletinWays(title, b) {
    var mine = b.dir === 'out', way = b.ways || b.source, both = mine && !b.ways && config && config.aprsis.enabled;
    if (way === 'radio') title.appendChild(via('eter', 'radio', mine ? Jezyk.t('Nadawany w eter') : Jezyk.t('Odebrany z eteru')));
    if (way === 'aprsis' || both) title.appendChild(via('net', 'aprsis', mine ? Jezyk.t('Nadawany przez internet') : Jezyk.t('Odebrany z internetu')));
  }
  function bulletinState(b) {
    if (b.dir !== 'out') return ago(b.ts);
    if (!b.left) return Jezyk.t('zakończony') + ', ' + ago(b.ts);
    if (b.due <= now()) return Jezyk.t('czeka na nadanie');
    return Jezyk.t('nadano {0}, zostało nadań: {1}, następne o {2}').replace('{0}', ago(b.ts)).replace('{1}', b.left).replace('{2}', clock(b.due).slice(0, 5));
  }
  function addStop(box, b) {
    if (b.dir !== 'out' || !b.left) return;
    var stop = box.appendChild(el('button', '', Jezyk.t('Przerwij')));
    stop.onclick = function () { stop.disabled = true; api('/api/bulletin', { action: 'stop', id: b.id }); };
  }

  // Szczegóły biuletynu stoją w panelu stacji: ten sam układ, a do tego dane stacji, która go nadała
  function showBulletin(b) {
    var was = selected;
    selected = picked = null;
    if (was) dirty.map[was] = 1;
    stationFrom = 'bulletins';
    openBulletin = { dir: b.dir, sender: b.sender, slot: b.slot };
    openTab('station');
    drawBulletin();
    scroller('station').scrollTop = 0;
    loadBulletin();
  }
  function isOpen(b) { return !!openBulletin && b.dir === openBulletin.dir && b.sender === openBulletin.sender && b.slot === openBulletin.slot; }
  function loadBulletin() {
    var b = bulletins.filter(isOpen)[0];
    if (!b) { drawBulletin(); return; }
    api('/api/bulletin-frames/' + b.id).then(function (data) { if (isOpen(b)) drawBulletin(data); }, function () { if (isOpen(b)) drawBulletin(); });
  }
  function bulletinKind(slot) {
    if (/^[A-Z]/.test(slot)) return Jezyk.t('ogłoszenie');
    return slot.length > 1 ? Jezyk.t('dla grupy {0}').replace('{0}', slot.slice(1)) : Jezyk.t('ogólny');
  }
  function drawBulletin(data) {
    var b = bulletins.filter(isOpen)[0], box = $('tab-station');
    box.textContent = '';
    box.appendChild(el('button', '', Jezyk.t('Powrót'))).onclick = function () { openTab('bulletins'); };
    if (!b) { box.appendChild(el('p', 'empty', Jezyk.t('Tego biuletynu już nie ma na liście.'))); return; }
    var mine = b.dir === 'out', s = station(b.sender), d = s && distance(s), state = bulletinState(b);
    var head = box.appendChild(el('div', 'head')), h = head.appendChild(el('h2'));
    if (s) h.appendChild(symbol(s.symbol));
    addBulletinWays(h.appendChild(el('span', 'znak same-ikonki', b.sender + ', ' + Jezyk.t('nr') + ' ' + b.slot)), b);
    farText(h.appendChild(el('small')), d, (d ? '\n' : '') + stamp(b.ts).slice(0, -3));
    if (s && s.lat !== undefined) h.appendChild(flag(s)).onclick = function () { followFlag(this); };
    head.appendChild(el('p', 'note', b.text));
    head.appendChild(el('p', '', mine ? state : state + ', ' + howHeard({ heard: { radio: b.source === 'radio' }, direct: b.path.indexOf('*') < 0 })));

    var top = box.appendChild(el('div', 'akcje'));
    if (!mine) writeButton(top, b.sender);
    mapButton(top, s);
    if (!mine) {
      top.appendChild(el('button', 'ask-top', Jezyk.t('Odpytaj'))).onclick = function () { zapytania.open(b.sender); };
    }
    addStop(top, b);
    if (s) top.appendChild(el('button', 'ask-top', Jezyk.t('Szczegóły stacji {0}').replace('{0}', b.sender))).onclick = function () { select(b.sender); };
    if (!mine) blockButton(top, b.sender);

    var dl = box.appendChild(el('dl'));
    function row(label, value) { detailRow(dl, label, value); }
    row(Jezyk.t('Rodzaj'), bulletinKind(b.slot));
    row(Jezyk.t('Powtórki'), mine && b.every && Jezyk.t('co {0} min').replace('{0}', b.every));
    row(Jezyk.t('Ścieżka'), b.ways !== 'aprsis' && (b.path || Jezyk.t('brak')));
    row(Jezyk.t('Ramki'), data && data.count && String(data.count));
    row(Jezyk.t('Pierwsza ramka'), data && data.first && stamp(data.first));
    row(Jezyk.t('Program'), s && s.app);
    row(Jezyk.t('Odległość'), d && kmText(d.km) + ', ' + Jezyk.t('azymut') + ' ' + d.bearing + '°');
    row(Jezyk.t('Pozycja'), s && s.lat !== undefined && s.lat.toFixed(5) + ', ' + s.lon.toFixed(5));
    addLinks(box, s || { name: b.sender });

    var remove = box.appendChild(el('button', '', Jezyk.t('Usuń biuletyn')));
    remove.style.margin = '12px 8px 0 0';
    twice(remove, Jezyk.t('Na pewno?'), function (x) {
      api('/api/bulletin', { action: 'delete', id: b.id }).then(function () { if (isOpen(b)) openTab('bulletins'); }).catch(failed(x));
    });
    if (!data) return;
    var rows = box.appendChild(el('div', 'rows'));
    rows.appendChild(el('h3', '', Jezyk.t('Ostatnie ramki')));
    if (data.frames.length) addFrames(rows, data.frames);
    else rows.appendChild(el('p', 'empty', Jezyk.t('Tych ramek nie ma już w dzienniku.')));
  }
  function drawBulletins(rows) {
    bulletins = rows || bulletins;
    var unread = bulletins.filter(function (b) { return b.unread; }).length;
    $('bulletins-unread').hidden = !unread;
    $('bulletins-unread').textContent = unread;
    if (openBulletin) loadBulletin();
    if (tab !== 'bulletins') return;
    readBulletins();
    var box = document.createDocumentFragment();
    bulletins.forEach(function (b) {
      var li = el('li'), mine = b.dir === 'out', state = bulletinState(b);
      li.tabIndex = 0;
      li.title = Jezyk.t('Szczegóły biuletynu');
      li.onclick = function (e) { if (!e.target.closest('button')) showBulletin(b); };
      li.onkeydown = function (e) { if (e.key === 'Enter' && e.target === li) showBulletin(b); };
      var title = li.appendChild(el('span', 'name ' + (mine ? 'nadane' : b.source), (mine ? Jezyk.t('Ty') : b.sender) + ', ' + Jezyk.t('nr') + ' ' + b.slot));
      addBulletinWays(title, b);
      li.appendChild(el('div', '', b.text));
      if (b.ways !== 'aprsis') state += ', ' + Jezyk.t('ścieżka') + ': ' + (b.path || Jezyk.t('brak'));
      var small = el('small', '', state + ' ');
      addStop(small, b);
      li.appendChild(small);
      li.appendChild(Pomoc.cross('biuletyn ' + [b.dir, b.sender, b.slot, b.text].join(' '),
        mine && b.left ? Jezyk.t('Usuń biuletyn i przestań go nadawać') : Jezyk.t('Usuń biuletyn'),
        function (x) { api('/api/bulletin', { action: 'delete', id: b.id }).catch(failed(x)); }));
      box.appendChild(li);
    });
    $('bulletins').textContent = '';
    $('bulletins').appendChild(box);
    $('bulletins-empty').hidden = bulletins.length > 0;
  }
  function readBulletins() {
    if (tab === 'bulletins' && !document.hidden && !$('bulletins-unread').hidden) api('/api/bulletin', { action: 'read' });
  }
  document.addEventListener('visibilitychange', readBulletins);
  function closeBulletin() { $('bulletin-dialog').hidden = true; bulletinPaths.close(); }
  $('bulletin-new').onclick = function () {
    if (!bulletinForm.path.value && config) bulletinForm.path.value = config.path;
    bulletinForm.text.oninput();
    $('bulletin-dialog').hidden = false;
    $('bulletin-form').focus();  // samo okienko, żadne pole: w telefonie nie wyjeżdża klawiatura
  };
  $('bulletin-close').onclick = closeBulletin;
  Pomoc.onEscape(4, function () { return !$('bulletin-dialog').hidden; }, closeBulletin);
  bulletinForm.text.oninput = function () {
    $('bulletin-state').className = 'caption';
    $('bulletin-state').textContent = this.value ? Jezyk.t('{0} z 67').replace('{0}', this.value.length) : '';
  };
  $('bulletin-form').onsubmit = function (e) {
    e.preventDefault();
    var button = this.querySelector('button.main'), state = $('bulletin-state');
    button.disabled = true;
    api('/api/bulletin', { slot: bulletinForm.slot.value, text: bulletinForm.text.value, path: bulletinForm.path.value, repeat: bulletinForm.repeat.value, ways: bulletinWays() })
      .then(function () { bulletinForm.text.value = ''; closeBulletin(); },
        function (e) { state.className = 'caption bad'; state.textContent = e.message; })
      .then(function () { button.disabled = false; });
  };

  $('own').onclick = function () { openSettings('set-stacja'); };

  // --- podgląd zdalnego sterowania ---

  // Strona otwarta w trybie „interfejs” mówi serwerowi, co pokazuje. Okno na serwerze to wyświetla i może za nią podążać.
  var VIEWS = { stations: Jezyk.t('Stacje'), station: Jezyk.t('Stacja'), weather: Jezyk.t('Meteo'), telemetry: Jezyk.t('Telemetria'), chats: Jezyk.t('Depesze'), chat: Jezyk.t('Rozmowa z'),
    beacons: Jezyk.t('Beacony'), bulletins: Jezyk.t('Biuletyn'), frames: Jezyk.t('Ramki'), console: Jezyk.t('Monitor'), settings: Jezyk.t('Ustawienia') };
  function tellView() {
    if (!remoteMe || viewTimer) return;
    viewTimer = setTimeout(function () {
      viewTimer = 0;
      var c = map.getCenter(), data = JSON.stringify({ tab: openBulletin ? 'bulletins' : tab, name: tab === 'station' ? selected : tab === 'chat' ? depesze.peer() : null,
        map: [+c.lat.toFixed(5), +c.lng.toFixed(5), map.getZoom()] });
      if (data === toldView) return;
      toldView = data;
      // bez api(), żeby przesuwanie mapy nie pokazywało kręciołka
      fetch('/api/remote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: data }).catch(function () { toldView = ''; });
    }, 300);
  }
  function drawRemote(r) {
    if (!r) return;
    if (r.me !== undefined) { remoteMe = r.me; serwer.remote(!!r.me); }
    remote = r;
    var c = remoteMe ? null : r.clients[0], last = r.log[0];
    if ($('remote').hidden === !!c) {
      $('remote').hidden = !c;
      map.invalidateSize({ pan: false });
    }
    if (!c) { setFollow(false); return; }
    if (following && !r.clients.some(function (x) { return x.name === following; })) setFollow(false);
    // przy kilku interfejsach pokazujemy ten, za którym idziemy, albo ten, który coś ostatnio zrobił
    r.clients.forEach(function (x) { if (x.name === (following || (last && last.name))) c = x; });
    shownRemote = c.name;
    $('remote-who').textContent = '⇄ ' + c.name + (r.clients.length > 1 ? ' ' + Jezyk.t('(podłączonych: {0})').replace('{0}', r.clients.length) : '');
    $('remote-view').textContent = c.view ? Jezyk.t('ma otwarte') + ': ' + (VIEWS[c.view.tab] || c.view.tab) + (c.view.name ? ' ' + c.view.name : '') : Jezyk.t('jest podłączony');
    $('remote-last').textContent = last ? clock(last.ts) + ' ' + last.text : '';
    if (!$('remote-log').hidden) drawRemoteLog();
    if (following) follow(c.view);
  }
  function drawRemoteLog() {
    var box = $('remote-log');
    box.textContent = '';
    remote.log.forEach(function (l) { box.appendChild(el('li', '', clock(l.ts) + ' ' + l.name + ': ' + l.text)); });
  }
  function setFollow(name) {
    following = name;
    followed = '';
    $('remote-follow').setAttribute('aria-pressed', !!name);
  }
  function follow(view) {
    var place = view && JSON.stringify(view);
    if (!view || place === followed) return;
    var before = followed ? JSON.parse(followed) : {};
    followed = place;
    if (view.map) map.setView([view.map[0], view.map[1]], view.map[2]);
    if (view.tab === before.tab && view.name === before.name) return;
    if (view.tab === 'station') { if (view.name) select(view.name, false); }
    else if (view.tab === 'chat') { if (view.name) depesze.open(view.name); }
    else if (VIEWS[view.tab]) openTab(view.tab);
  }
  $('remote-follow').onclick = function () {
    setFollow(following ? false : shownRemote);
    drawRemote(remote);
  };
  $('remote-more').onclick = function () {
    var open = $('remote-log').hidden;
    $('remote-log').hidden = !open;
    this.setAttribute('aria-expanded', open);
    if (open) drawRemoteLog();
    map.invalidateSize({ pan: false });
  };

  // --- zamykanie programu ---

  var quitArmed = 0;
  // program kończy się z ikony przy zegarze; ten przycisk jest dla zwykłej przeglądarki
  if (window.aprsOkno) $('quit').hidden = true;
  function disarmQuit() {
    quitArmed = 0;
    $('quit').innerHTML = Pomoc.CROSS;
    $('quit').classList.remove('armed');
  }
  $('quit').onclick = function () {
    if (!quitArmed) {
      $('quit').textContent = Jezyk.t('Zamknąć program?');
      $('quit').classList.add('armed');
      quitArmed = setTimeout(disarmQuit, 4000);
      return;
    }
    clearTimeout(quitArmed);
    disarmQuit();
    closing = true;
    api('/api/quit', {}).then(function () {
      if (events) events.close();
      $('lost').hidden = true;
      $('closed').hidden = false;
      document.title = 'APRS-ZAMKNIJ';  // po tym tytule okno programu (aprs-okno) się zamyka
      window.close();  // w zwykłej przeglądarce zadziała, jeśli pozwoli
    }, function (e) { closing = false; drawBeacon(e.message); });
  };

  function pick(on) {
    picking = on;
    document.body.classList.toggle('picking', on);
    map.invalidateSize({ pan: false });  // w telefonie panel znika na czas wskazywania (style.css)
    $('pick-cancel').disabled = !on;
    $('pick-here').hidden = !on || !Pomoc.phone();
  }
  twice($('stations-clear'), Jezyk.t('Na pewno?'), function (b) { api('/api/clear', { what: 'stations' }).catch(failed(b)); });
  twice($('frames-clear'), Jezyk.t('Na pewno wyczyścić?'), function (b) { api('/api/clear', { what: 'frames' }).catch(failed(b)); });
  twice($('frames-old'), Jezyk.t('Na pewno usunąć ramki starsze niż 7 dni?'), function (b) { api('/api/clear', { what: 'old-frames' }).catch(failed(b)); });

  // Usuwanie z dysku trwa; koniec ogłasza zdarzenie frames-wiped, a napis na przycisku wraca po chwili
  function diskLabel(text, busy) { $('frames-disk').textContent = text; $('frames-disk').disabled = !!busy; }
  twice($('frames-disk'), Jezyk.t('Usunąć wszystkie ramki z dysku?'), function (b) {
    diskLabel(Jezyk.t('Usuwam…'), true);
    api('/api/clear', { what: 'disk-frames' }).catch(function (e) { b.disabled = false; failed(b)(e); });
  });
  function framesWiped(r) {
    diskLabel(r.error ? Jezyk.t('Nie udało się') + ': ' + r.error : Jezyk.t('Zwolniono:') + ' ' + (r.freed < 1e9 ? Math.round(r.freed / 1e6) + ' MB' : gb(r.freed)));
    setTimeout(function () { diskLabel(Jezyk.t('Usuń z dysku')); }, 10000);
  }

  // --- tryb pracy w ustawieniach (zawsze tego komputera, także w trybie „interfejs”) ---

  var localMode = '';
  function drawMode(m) {
    localMode = m;
    $('mode-now').textContent = Jezyk.t('Aktualny tryb') + ': ' + ({ normalny: Jezyk.t('Lokalny'), serwer: Jezyk.t('Serwer'), interfejs: Jezyk.t('Interfejs') }[m] || m);
  }
  function tellServer() {  // po przejściu w tryb serwer: okno można zamknąć, program działa dalej
    if (!localStorage.getItem('nowy-serwer')) return;
    localStorage.removeItem('nowy-serwer');
    $('nowy-serwer').hidden = false;
  }
  tellServer();
  $('nowy-serwer-ok').onclick = function () {
    $('nowy-serwer').hidden = true;
    map.invalidateSize({ pan: false });
  };
  function askMode() { fetch('/tryb/stan', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (s) {
    drawMode(s.mode);
    if (!Pomoc.waits($('set-tryb'))) $('autostart').checked = !!s.autostart;
  }).catch(function () {}); }
  $('autostart').onchange = function () {
    var box = this;
    Pomoc.task(box, 'autostart', function () { return api('/tryb/autostart', { on: box.checked }).then(function (s) { box.checked = s.autostart; }); });
  };
  askMode();
  // wybor.js jest z tego komputera; starszy program go nie ma, wtedy zostaje jego strona /tryb/
  var modePicker = window.WyborTrybu && window.WyborTrybu($('mode-pick'), function (s) {
    if (s.mode === 'serwer' && localMode !== 'serwer') localStorage.setItem('nowy-serwer', '1');
    // panel pochodzi teraz z innego komputera, więc trzeba go wczytać od nowa
    if (s.mode === 'interfejs' || localMode === 'interfejs') { location.reload(); return; }
    drawMode(s.mode);
    closeModeDialog();
    tellServer();
    map.invalidateSize({ pan: false });
    window.dispatchEvent(new Event('tryb-zmieniony'));
  });
  function openModeDialog() {
    if (!modePicker) { location.href = '/tryb/'; return; }
    $('mode-dialog').hidden = false;
    $('mode-close').focus();
    modePicker.open();
  }
  function closeModeDialog() {
    $('mode-dialog').hidden = true;
    if (modePicker.waiting()) location.reload();  // panelu pod spodem już nie ma, a nowy czeka na połączenie
    modePicker.close();
  }
  $('mode-open').onclick = openModeDialog;
  $('mode-close').onclick = closeModeDialog;
  Pomoc.onEscape(4, function () { return !$('mode-dialog').hidden; }, closeModeDialog);
  $('set-tryb').addEventListener('toggle', askMode);
  // przycisk z nazwą serwera na górze (tryb/wstawka.js)
  window.addEventListener('wybierz-tryb', function (e) { e.preventDefault(); openModeDialog(); });
  var serwer = window.Serwer({ api: api, twice: twice, fit: fitBar });
  $('pick-start').onclick = function () { pick(true); };
  $('pick-cancel').onclick = function () { pick(false); };
  // zwinięta sekcja chowa komunikat, więc kończy też wskazywanie
  $('set-stacja').addEventListener('toggle', function () { if (!this.open && picking) pick(false); });
  function placeStation(at) {
    if (!picking) return;
    pick(false);
    if (Pomoc.phone()) map.setView(at, map.getZoom());  // inaczej miejsce mógłby zakryć powracający panel
    var p = at.wrap();
    mark($('set-stacja'), true);
    field('lat').value = p.lat.toFixed(5);
    field('lon').value = p.lng.toFixed(5);
    pointed = { lat: p.lat, lon: p.lng };
    touchOwn();
    schedule();
    mapa.confirmPlace(at);
  }
  map.on('click', function (e) {  // w telefonie palec jest niedokładny: miejsce wskazuje celownik
    if (picking && !Pomoc.phone()) mapa.single(function () { placeStation(e.latlng); });  // dwuklik tylko przybliża
  });
  $('pick-here').onclick = function () { placeStation(map.getCenter()); };
  $('map-update').onclick = function () { (mapState.running ? mapStop : mapStart)(); };

  // --- konsola Direwolfa: dopytujemy o nowe linie tylko, gdy zakładka jest widoczna ---

  var consolePos = null, consoleId = '', consoleTimer = 0, consoleBusy = false, CONSOLE_LINES = 1500;
  var consoleColor = null;  // kolor z ostatniego kodu ANSI; obowiązuje też w następnych liniach

  // Direwolf koloruje kodami ANSI, np. ESC[0;32m; resztę kodów (tło, czyszczenie ekranu) pomijamy
  function consoleLine(line) {
    var row = el('div'), parts = line.split(/\x1b\[([0-9;]*[A-Za-z])/);
    parts.forEach(function (part, i) {
      if (i % 2) {
        if (part.slice(-1) !== 'm') return;
        var codes = part.slice(0, -1).split(';');
        if (codes[0] === '38' && codes[1] === '2') {  // Direwolf 1.6+: kolor jako RGB
          consoleColor = 'c' + (30 + (codes[2] > 127 ? 1 : 0) + (codes[3] > 127 ? 2 : 0) + (codes[4] > 127 ? 4 : 0));
        } else if (codes[0] !== '48') {  // 48 to tło
          codes.forEach(function (n) { if (/^3[0-7]$/.test(n)) consoleColor = 'c' + n; });
        }
      } else if (part) {
        // bez kolorów w logu (direwolf -t 0) wyróżniamy tylko nadane ramki
        row.appendChild(el('span', consoleColor || (/^\[\d[HL]\]/.test(part) ? 'c35' : ''), part));
      }
    });
    return row;
  }
  function readConsole(opened) {
    clearTimeout(consoleTimer);
    if (consoleBusy || tab !== 'console' || document.hidden) return;
    consoleBusy = true;
    var view = $('tab-console'), box = $('console');
    // przewinięte w górę zostaje na miejscu, na dole idzie za nowymi liniami
    var follow = opened === true || view.scrollHeight - view.scrollTop - view.clientHeight < 30;
    if (opened === true && !box.firstChild) box.appendChild(spin(Jezyk.t('Doładowywanie...')));
    var query = consolePos === null ? '' : '?od=' + consolePos + '&plik=' + consoleId;
    api('/api/console' + query).then(function (data) {
      consoleBusy = false;
      consolePos = data.exists ? data.pos : null;
      consoleId = data.id;
      if (data.reset) consoleColor = null;
      if (data.reset || box.querySelector('.empty')) box.textContent = '';
      var part = document.createDocumentFragment();
      data.lines.forEach(function (line) { part.appendChild(consoleLine(line)); });
      box.appendChild(part);
      while (box.childNodes.length > CONSOLE_LINES) box.removeChild(box.firstChild);
      $('console-info').textContent = data.exists ? Jezyk.t('Direwolf, ostatni wpis') + ': ' + stamp(data.time) + (consoleColor || !box.firstChild ? '' : ' · ' + Jezyk.t('log bez kolorów'))
        : Jezyk.t('Nie ma Direwolfa.');
      if (follow) view.scrollTop = view.scrollHeight;
      consoleTimer = setTimeout(readConsole, 2000);
    }, function () {
      consoleBusy = false;
      consoleTimer = setTimeout(readConsole, 5000);
    });
  }
  document.addEventListener('visibilitychange', function () { readConsole(); });

  // --- odświeżanie: zmiany zbieramy i rysujemy najwyżej raz na klatkę ---

  // ślady z bazy: mapa rysuje je od startu, a nie dopiero po kliknięciu stacji
  function loadTracks() {
    api('/api/tracks').then(function (data) {
      var names = Object.keys(data), at = 0;
      // po kilkadziesiąt stacji naraz, żeby tysiąc śladów nie zablokowało jednej klatki
      (function batch() {
        names.slice(at, at + 60).forEach(function (name) {
          mapa.setTrack(name, data[name]);
          dirty.map[name] = 1;
        });
        at += 60;
        schedule();
        if (at < names.length) setTimeout(batch, 30);
      })();
    }, function () {});
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(flush);
  }
  // Ramki z sieci mogą napływać po kilkadziesiąt na sekundę, więc rysujemy je zbiorczo
  var soon = 0;
  function scheduleSoon() {
    if (!soon) soon = setTimeout(function () { soon = 0; schedule(); }, 500);
  }
  var listDrawn = 0, listTimer = 0;
  // Przy wciśniętym przycisku myszy na liście nic nie przestawiamy: wiersz uciekłby spod kursora i klik by zginął
  var held = false;
  document.addEventListener('mousedown', function (e) { held = e.button === 0 && !!e.target.closest('#stations, #weather, #telemetry, #frames, #tab-station'); });
  window.addEventListener('mouseup', function () {
    if (!held) return;
    held = false;
    schedule();  // rysuje dopiero po zdarzeniu „click”
  });
  function flush() {
    scheduled = false;
    if (held) return;
    var changed = dirty.map;
    dirty.map = Object.create(null);
    Object.keys(changed).forEach(function (n) { mapa.drawStation(n, changed[n] === 2); });
    if (Object.keys(changed).length) { mapa.drawDots(); mapa.drawCrowd(); }
    if (selected && changed[selected] === 2) drawDetails();
    if (!dirty.list && !dirty.frames) return;
    var wait = 1500 - (Date.now() - listDrawn);
    if (wait > 0) {
      if (!listTimer) listTimer = setTimeout(function () { listTimer = 0; schedule(); }, wait);
      return;
    }
    listDrawn = Date.now();
    if (dirty.list) { drawList(); drawWeather(); drawTelemetry(); }
    if (dirty.frames) drawFrames();
    dirty.list = dirty.frames = false;
  }
  function touchOwn() { ownNames().forEach(function (n) { dirty.map[n] = dirty.map[n] || 1; }); }
  function redrawAll() {
    Object.keys(stations).forEach(function (n) { dirty.map[n] = dirty.map[n] || 1; });
    touchOwn();
    schedule();
  }
  function forgetOld() {
    var left = frames.filter(function (f) { return recent(f.ts); });
    if (left.length < frames.length) { frames = left; framesEnd = dirty.frames = true; }
  }
  function refresh() { forgetOld(); showSpammers(); drawAbout(); dirty.list = true; drawBeacon(); depesze.draw(); drawBulletins(); redrawAll(); }
  setInterval(refresh, 30000);

  // --- połączenie z programem ---

  function setLink(source, state) {
    var b = $('link-' + source);
    b.className = 'link ' + state.state;
    var text = Jezyk.t(state.text);  // tekst stanu przychodzi z programu po polsku
    b.title = b.textContent + ': ' + text;  // w małym oknie zostaje sama lampka, nazwę daje dymek
    b.setAttribute('aria-label', b.title);
    // bez łączności „eter” albo „net” jest wszędzie szary (style.css); wybór zostaje i czeka na jej powrót
    document.documentElement.classList.toggle('bez-' + source, state.state !== 'polaczono');
    if (source === 'radio') {
      radioUp = state.state === 'polaczono';
      if (config) drawMonitorTab();
    }
    if (source === 'radio') document.querySelectorAll('button.paths').forEach(function (b) { b.disabled = state.state !== 'polaczono'; });  // ścieżka dotyczy tylko radia
    if (source === 'mail') {
      // w Ustawieniach tylko to, na co trzeba zwrócić uwagę; pełny stan jest w dymku lampki na górnej belce
      $('mail-state').textContent = state.state === 'blad' || state.state === 'laczenie' ? text : '';
      if (state.state === 'laczenie') blink('mail');  // poczta „łączenie” to wysyłanie maila
    }
  }
  // dioda na górnej belce świeci chwilę na czerwono, gdy coś tą drogą wychodzi: ramka albo mail
  var blinking = {};
  function blink(way) {
    var lamp = $('link-' + way);
    lamp.classList.add('nadaje');
    clearTimeout(blinking[way]);
    blinking[way] = setTimeout(function () { lamp.classList.remove('nadaje'); }, 2000);
  }
  function addFrame(f) {
    if (!frameShown(f)) return;
    frames.unshift(f);
    if (tab !== 'frames' && frames.length > LIST_LIMIT) {
      frames.length = LIST_LIMIT;
      framesEnd = false;
      framesNext = frames[LIST_LIMIT - 1].id;
    }
    dirty.frames = true;
    scheduleSoon();
  }
  function removeStation(name) {
    delete stations[name];
    mapa.forget(name);
    dirty.map[name] = 1;
    dirty.list = true;
    schedule();
  }
  var pasek = window.Pasek({
    stations: function () { return stations; }, config: function () { return config; }, beacon: function () { return beaconState; }, version: function () { return version; }, build: function () { return build; },
    now: now, ago: ago, distance: distance, kmText: kmText, openTab: openTab, openBeacon: function () { openTab('beacons'); }, openAbout: function () { openSettings('set-about'); },
    select: function (name) { select(name, true); }
  });
  var zapytania = window.Zapytania({ config: function () { return config; }, api: api, el: el, clock: clock });
  var events = null, closing = false;
  var dzwieki = window.Dzwieki({ config: function () { return config; } });
  function connect() {
    var es = events = new EventSource('/api/events');
    var early = [];  // zdarzenia, które wyprzedziły migawkę
    var handlers = {
      station: function (s) {
        var before = (stations[s.name] || {}).app;
        stations[s.name] = s;
        if (before !== s.app) depesze.programChanged(s.name);
        dirty.map[s.name] = 2;
        dirty.list = true;
        scheduleSoon();
      },
      gone: removeStation,
      'stations-cleared': function () { Object.keys(stations).forEach(removeStation); },
      frame: function (f) {
        if (beaconOf(f.name)) ownFrames[f.name] = f;
        // pyknięcie tylko dla ramek, które przepuszcza filtr zakładki „Ramki”; nadawanie słychać zawsze
        if (f.source === 'nadane') { dzwieki.play('nadawanie'); blink(sentWay(f)); }
        else if (frameShown(f)) dzwieki.play('pakiet');
        pasek.frame(f);
        addFrame(f);
        mapa.radiate(f);
        zapytania.frame(f);
      },
      incoming: function () { dzwieki.play('wiadomosc'); },
      bulletin: function () { dzwieki.play('biuletyn'); },
      beacon: function (b) { beaconState = b; drawBeacon(); },
      gps: beacony.heard,
      place: function (p) {
        config.beacons.forEach(function (b) { if (b.call === p.call) { b.lat = p.lat; b.lon = p.lon; } });
        beacony.moved(p.call, p.lat, p.lon);
        mapa.extend(p.call, p.lat, p.lon, p.ts, p.keep);
        dirty.map[p.call] = 1;
        scheduleSoon();
      },
      bulletins: drawBulletins,
      chat: depesze.changed,
      'chat-gone': depesze.gone,
      'message-gone': depesze.removed,
      'chat-cleared': depesze.cleared,
      'frames-old-cleared': function (before) {
        frames = frames.filter(function (f) { return f.ts >= before; });
      },
      'frames-wiped': framesWiped,
      'frames-cleared': function (name) {
        if (!name) pasek.cleared();
        framesAsk++;
        frames = name ? frames.filter(function (f) { return f.name !== name; }) : [];
        framesBusy = false;
        framesEnd = true;
        framesNext = null;
        framesUnseen = 0;
        $('frames').textContent = '';
        dirty.frames = true;
        drawFrames();
        drawFramesInfo();
        if (tab === 'station' && (!name || name === selected)) drawDetails([]);
      },
      message: depesze.message,
      link: function (l) { setLink(l.source, l); },
      blocked: function (list) {
        config.blocked = list;  // listy pobieramy od nowa, już bez zablokowanych
        frames = [];
        $('frames').textContent = '';
        es.close();
        connect();
      },
      remote: drawRemote,
      config: function (c) { useConfig(c); dzwieki.redraw(); zapytania.redraw(); }
    };
    Object.keys(handlers).forEach(function (kind) {
      es.addEventListener(kind, function (e) {
        var data = JSON.parse(e.data);
        if (early) early.push([kind, data]); else handlers[kind](data);
      });
    });
    es.onopen = function () {
      early = early || [];
      api('/api/state').then(function (state) {
        $('lost').hidden = true;
        clockShift = state.now - Date.now() / 1000;
        var fresh = Object.create(null);
        state.stations.forEach(function (s) { fresh[s.name] = s; });
        Object.keys(stations).forEach(function (n) { if (!fresh[n]) removeStation(n); });
        stations = fresh;
        ownFrames = state.own_frames;
        if (!tracksLoaded) { tracksLoaded = true; loadTracks(); }  // historia śladów z bazy, żeby były od razu
        var at = frames.length ? state.frames.findIndex(function (f) { return f.id === frames[0].id; }) : -1;
        if (at < 0) {
          framesAsk++;
          framesBusy = false;
          framesEnd = state.frames.length < LIST_LIMIT;
          framesNext = framesEnd ? null : state.frames[state.frames.length - 1].id;
        }
        frames = at < 0 ? state.frames.filter(frameShown) : state.frames.slice(0, at).filter(frameShown).concat(frames);
        dirty.frames = true;
        Object.keys(state.links).forEach(function (k) { setLink(k, state.links[k]); });
        stale = stale || !!boot && boot !== state.boot;
        if (version && version !== state.version || stale && !editing()) { location.reload(); return; }
        version = state.version;
        build = state.build;
        boot = state.boot;
        drawRemote(state.remote);
        toldView = '';  // serwer mógł ruszyć od nowa
        tellView();
        depesze.seed(state.chats);
        beaconState = state.beacon;
        bulletins = state.bulletins;
        var first = !config, firstVisit = !localStorage.getItem('widok');
        config = state.config;
        direwolfHere = state.direwolf_here;
        beacony.heard(state.gps);
        setMapState(state.map);
        useConfig(config);
        dzwieki.redraw();
        if (first && firstVisit && config.lat !== null) map.setView([config.lat, config.lon], 10);
        if (first) restorePlace();
        if (first && location.hash === '#wyslij') { history.replaceState(null, '', '/'); depesze.takeFile(); }
        if (first && !config.call) openSettings('set-stacja');
        var seen = {}, waiting = early;
        frames.forEach(function (f) { seen[f.id] = 1; });
        early = null;
        pasek.seed(state.frames);
        waiting.forEach(function (e) { if (e[0] !== 'frame' || !seen[e[1].id]) handlers[e[0]](e[1]); });
      }, function () { es.onerror(); });
    };
    es.onerror = function () {
      if (closing) return;
      $('lost').hidden = false;
      early = [];
      if (es.readyState === 2) setTimeout(connect, 3000);
    };
  }

  document.querySelector('nav').onclick = function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    openTab(b.dataset.tab);
    if (!Pomoc.phone()) return;
    if (sideSize() <= 2) { foldNext(); showHeight(); }  // zakładki widać też przy schowanym panelu: stuknięcie go otwiera
    showTabName(b);
  };
  ['stations', 'weather', 'telemetry', 'frames'].forEach(function (id) {
    $(id).onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('flag')) followFlag(b);
      else if (b.classList.contains('dzieje')) toggleWeatherHistory(b);
      else select(b.dataset.name, true);
    };
  });
  [['radio', 'set-direwolf'], ['aprsis', 'set-aprsis'], ['mail', 'set-maile']].forEach(function (l) { $('link-' + l[0]).onclick = function () { openSettings(l[1]); }; });
  function setSort(near) {
    sortNear = near;
    $('sort-near').setAttribute('aria-pressed', near);
    $('sort-time').setAttribute('aria-pressed', !near);
  }
  setSort(sortNear);
  ['sort-time', 'sort-near'].forEach(function (id) {
    $(id).onclick = function () {
      setSort(id === 'sort-near');
      localStorage.setItem('kolejnosc', sortNear ? 'blisko' : '');
      $('tab-stations').scrollTop = 0;
      refresh();
    };
  });
  document.querySelectorAll('[data-okres]').forEach(function (select, i, all) {
    select.value = period || '';
    select.onchange = function () {
      period = +this.value;
      localStorage.setItem('okres-list', this.value);
      all.forEach(function (other) { other.value = select.value; });
      reloadFrames();
      dirty.list = true;
      redrawAll();
    };
  });
  var unchecked = (localStorage.getItem('filtry') || '').split(',');
  ['show-radio', 'show-aprsis', 'show-tracks'].forEach(function (id, i, all) {
    $(id).checked = unchecked.indexOf(id) < 0;
    $(id).onchange = function () {
      localStorage.setItem('filtry', all.filter(function (x) { return !$(x).checked; }).join(','));
      refresh();
    };
  });
  document.querySelectorAll('details.filtry').forEach(function (box) {
    var key = 'filtry-' + box.closest('.tab').id.slice(4);
    box.open = localStorage.getItem(key) === '1';
    box.addEventListener('toggle', function () { localStorage.setItem(key, box.open ? '1' : '0'); });
  });
  ['search', 'weather-text', 'telemetry-text'].forEach(function (id) {
    $(id).oninput = function () { dirty.list = true; schedule(); };
  });
  // listę stacji zawężają też „eter” i „net”, a każdą z tych list czas „z ostatnich”
  ['stations', 'weather', 'telemetry'].forEach(function (name) {
    $(name + '-unfilter').onclick = function () {
      if (name === 'stations') {
        $('search').value = '';
        $('show-radio').checked = $('show-aprsis').checked = true;
        $('show-radio').onchange();
      } else $(name + '-text').value = '';
      var okres = document.querySelector('[data-okres]');
      okres.value = '';
      okres.onchange();
    };
  });
  // Enter: jedna pasująca stacja (albo dokładny znak) od razu się otwiera, przy kilku zostaje lista
  $('search').onkeydown = function (e) {
    var find = this.value.trim().toUpperCase();
    if (e.key !== 'Enter' || !find) return;
    var fit = Object.keys(stations).filter(function (n) { return shown(stations[n]) && matches(n, find); });
    var exact = fit.filter(function (n) { return n.toUpperCase() === find; });
    if (exact.length || fit.length === 1) select(exact[0] || fit[0], true);
  };
  dirty.list = dirty.frames = true;
  schedule();
  connect();
}());
