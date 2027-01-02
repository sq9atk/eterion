'use strict';
// Zakładka „Kreator”: ramka APRS złożona z pól, podgląd przed nadaniem i zapisane ramki. Treść składa i sprawdza program.
window.Kreator = function (app) {
  var $ = Pomoc.$, el = Pomoc.el, api = Pomoc.api, cross = Pomoc.cross, symbol = Pomoc.symbol, t = Jezyk.t;
  var form = $('compose-form'), fields = form.elements, state = $('compose-state'), preview = $('compose-preview');
  var small = null, marker = null, edited = null;  // edited: numer zapisanej ramki w formularzu, null to nowa
  var rows = [], timer = 0, asked = 0, ticking = 0;
  var TICKS = ['stamp', 'messaging', 'radio', 'net'];

  var KINDS = {
    position: { name: t('Pozycja'), about: t('Każdy, kto ją odbierze, zobaczy Twój znak w ustawionym miejscu na mapie. Przez bramki trafia też do serwisów takich jak aprs.fi.') },
    object: { name: t('Obiekt'), about: t('Na mapach odbiorców pojawi się osobny punkt o tej nazwie, opisany Twoim znakiem. Program sam go nie powtarza.') },
    item: { name: t('Przedmiot'), about: t('Jak obiekt, ale bez czasu: stały punkt, np. defibrylator albo miejsce zbiórki.') },
    status: { name: t('Status'), about: t('Krótki opis przy Twoim znaku. Nie zmienia pozycji.'), label: t('Status'), hint: t('np. QRV na 145,500 MHz'), most: 62 },
    weather: { name: t('Pogoda'), about: t('Odbiorcy zobaczą te odczyty przy Twoim znaku, w podanym miejscu. Nadawaj tylko prawdziwe pomiary.') },
    telemetry: { name: t('Telemetria'), about: t('Pięć odczytów i osiem stanów włączone/wyłączone. Nazwy i jednostki kanałów nadaje „Opis telemetrii”.') },
    definition: { name: t('Opis telemetrii'), about: t('Nazywa kanały telemetrii stacji z pola „Adresat” (puste: Twojej). Odbiorcy opisują tym kolejne odczyty.'), label: t('Treść'), most: 62 },
    capabilities: { name: t('Możliwości stacji'), about: t('Mówi innym, co potrafi Twoja stacja. Tak odpowiada się na zapytanie ?IGATE?.'), label: t('Hasła po przecinku'), hint: 'IGATE,MSG_CNT=0', most: 200 },
    query: { name: t('Zapytanie') }
  };
  var GENERAL = ['APRS', 'IGATE', 'WX'];
  var CODES = {
    APRS: t('wszyscy: podajcie pozycję'), IGATE: t('wszystkie bramki: odezwijcie się'), WX: t('wszystkie stacje pogodowe: podajcie pogodę'),
    APRSP: t('stacja: podaj pozycję'), APRSS: t('stacja: podaj status'), APRSD: t('stacja: kogo słyszysz bezpośrednio'),
    APRSH: t('stacja: czy słyszysz znak'), APRSM: t('stacja: nadaj ponownie depesze do mnie'), APRSO: t('stacja: podaj obiekty'), APRST: t('stacja: którędy przyszło pytanie')
  };
  var DEFINITIONS = { PARM: 'Napiecie,Temp', UNIT: 'V,st.C', EQNS: '0,0.1,0,0,1,-50', BITS: '11111111,Stacja' };
  var EXAMPLES = {
    position: { comment: 'QRV 145.500', course: '', speed: '', altitude: '' },
    object: { name: 'ZLOT', comment: 'Spotkanie 145.500' }, item: { name: 'AED', comment: 'Defibrylator' },
    status: { text: 'QRV na 145.500 MHz' },
    weather: { temperature: '18', humidity: '60', pressure: '1013', wind_direction: '270', wind_speed: '3', wind_gust: '6', rain_1h: '0', comment: '' },
    telemetry: { sequence: '1', a1: '128', a2: '64', a3: '0', a4: '0', a5: '0', bits: '00000000' },
    definition: {}, capabilities: { text: 'IGATE,MSG_CNT=0' }, query: {}
  };

  if (Pomoc.phone()) $('compose-map-hint').textContent = t('Przesuń mapkę tak, żeby celownik stał w wybranym miejscu, i dotknij „Ustaw”.');
  Object.keys(KINDS).forEach(function (kind) { fields.kind.appendChild(el('option', '', KINDS[kind].name)).value = kind; });
  Object.keys(CODES).forEach(function (code) { fields.code.appendChild(el('option', '', '?' + code + ' – ' + CODES[code])).value = code; });

  function placed() { return ['position', 'object', 'item', 'weather'].indexOf(fields.kind.value) >= 0; }

  // pola, które nie dotyczą typu (`data-for`), znikają; reszta dostaje podpis i wzór właściwy dla typu
  function showFields() {
    var kind = fields.kind.value, k = KINDS[kind], code = fields.code.value;
    var directed = kind === 'query' && GENERAL.indexOf(code) < 0;
    Array.prototype.forEach.call(form.querySelectorAll('[data-for]'), function (box) {
      box.hidden = box.getAttribute('data-for').split(' ').indexOf(kind) < 0;
    });
    $('compose-to').hidden = !(directed || kind === 'definition');
    $('compose-heard').hidden = !(directed && code === 'APRSH');
    $('compose-about').textContent = k.about || (directed ? t('Prosi wybraną stację o odpowiedź. Odpowie, jeśli jej program to obsługuje; zobaczysz ją w „Ramkach” albo „Depeszach”.') : t('Prosi o odpowiedź wszystkie stacje w zasięgu. Obciąża kanał, więc powtórki są ograniczone.'));
    if (k.label) {
      $('compose-text-label').textContent = k.label;
      fields.text.maxLength = k.most;
      fields.text.placeholder = k.hint || DEFINITIONS[fields.definition.value];
    }
    if (placed()) showMap(); else dropMap();
    later();
  }

  // --- mapka ---

  function place() {
    var lat = parseFloat(fields.lat.value.replace(',', '.')), lon = parseFloat(fields.lon.value.replace(',', '.'));
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  }
  function point() {
    var at = place();
    if (!small) return;
    if (marker) small.map.removeLayer(marker);
    marker = null;
    if (!at) return;
    var code = fields.kind.value === 'weather' ? '/_' : fields.symbol.value;
    var icon = small.G.divIcon({ className: 'beacon-mark', iconSize: [24, 24], html: symbol(code) });
    marker = small.G.marker(at, { icon: icon, keyboard: false, interactive: false }).addTo(small.map);
  }
  function setPlace(lat, lon) {
    fields.lat.value = lat === null ? '' : lat.toFixed(5);
    fields.lon.value = lon === null ? '' : lon.toFixed(5);
    point();
  }
  function showMap() {
    if (small || $('tab-compose').hidden) return point();
    var at = place() || [52.1, 19.4];
    small = app.miniMap('compose-map', at[0], at[1], place() ? app.mapZoom() : 5);
    app.miniTools(small, toStation, centre);
    var mine = small;
    app.spot(small, function (p) {
      if (small !== mine) return;
      setPlace(p.lat, p.lng);
      later();
    });
    point();
  }
  function dropMap() {
    if (small) small.map.remove();
    small = marker = null;
  }
  function toStation() {
    var c = app.config();
    if (c.lat === null) return say('Stacja nie ma jeszcze pozycji w ustawieniach', true);
    setPlace(c.lat, c.lon);
    small.map.setView(place(), Math.max(small.map.getZoom(), 12));
    later();
  }
  function centre() { if (small && place()) small.map.setView(place(), small.map.getZoom()); }

  var icons = Ikony.picker($('compose-symbol-list'), $('compose-symbol-now'), function (code) {
    fields.symbol.value = code;
    point();
    later();
  });
  $('compose-symbols').onclick = function () {
    var list = $('compose-symbol-list');
    icons.build();
    list.hidden = !list.hidden;
    this.setAttribute('aria-expanded', !list.hidden);
  };

  // --- formularz i podgląd ---

  function entry(action) {
    var data = { action: action, id: edited };
    Array.prototype.forEach.call(fields, function (f) {
      if (!f.name) return;
      data[f.name] = TICKS.indexOf(f.name) >= 0 ? f.checked : f.value;
    });
    data.alive = fields.alive.value === '1';
    return data;
  }
  function fill(data) {
    Object.keys(data).forEach(function (key) {
      var f = fields[key];
      if (!f || data[key] === null) return;
      if (TICKS.indexOf(key) >= 0) f.checked = data[key] === true;
      else f.value = key === 'alive' ? (data[key] === false ? '0' : '1') : data[key];
    });
    icons.show(fields.symbol.value);
  }
  function say(text, bad) {
    var wait = /^(.* za )(\d+) s$/.exec(text), end = wait && Date.now() + wait[2] * 1000;
    clearTimeout(ticking);
    state.classList.toggle('bad', !!bad);
    if (!wait) {
      state.textContent = text ? t(text) : '';
      return;
    }
    // „… za 21 s” odlicza do zera i znika
    (function tick() {
      var left = Math.ceil((end - Date.now()) / 1000);
      state.textContent = left > 0 ? t(wait[1] + '{0} s').replace('{0}', left) : '';
      if (left > 0) ticking = setTimeout(tick, 1000);
    })();
  }
  function show(seen) {
    preview.textContent = '';
    preview.classList.toggle('bad', typeof seen === 'string');
    if (typeof seen === 'string') return preview.appendChild(el('small', '', t(seen)));
    preview.appendChild(el('code', '', seen.raw));
    preview.appendChild(el('small', '', t('bajtów treści: {0}').replace('{0}', seen.bytes)));
  }
  // podgląd po chwili przerwy w pisaniu; spóźniona odpowiedź przepada
  function later() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var mine = ++asked;
      api('/api/compose', entry('preview')).then(function (seen) { if (mine === asked) show(seen); },
        function (e) { if (mine === asked) show(e.message); });
    }, 300);
  }

  // nowa ramka: typ zostaje, pola wracają do domyślnych
  function reset() {
    var kind = fields.kind.value, config = app.config();
    form.reset();
    edited = null;
    fields.kind.value = kind;
    fields.path.value = config.path;
    fields.radio.checked = !fields.radio.disabled;
    fields.net.checked = config.aprsis.enabled;
    fields.symbol.value = '/-';
    icons.show('/-');
    setPlace(config.lat, config.lon);
    centre();
    say('');
    showFields();
    drawRows();
  }

  // „eter” mógł być zaznaczony, a radio nie przyjąć ramki
  function sent(data, out) {
    say(data.radio && out.ways.indexOf('radio') < 0 ? 'Wysłano tylko przez net: radio nie odpowiada' : 'Wysłano', data.radio && out.ways.indexOf('radio') < 0);
  }
  function send(data, done) {
    say('');
    return api('/api/compose', data).then(function (out) {
      rows = out.rows;
      done(out);
      drawRows();
    }, function (e) { say(e.message, true); });
  }

  // --- zapisane ramki ---

  function about(data) {
    if (data.kind === 'query') return '?' + data.code + (GENERAL.indexOf(data.code) < 0 && data.to ? ' → ' + data.to : '');
    if (data.kind === 'telemetry') return '#' + data.sequence;
    if (data.kind === 'definition') return data.definition + ' ' + data.text;
    if (data.kind === 'status' || data.kind === 'capabilities') return data.text;
    if (data.kind === 'weather') return [data.temperature && data.temperature + ' °C', data.pressure && data.pressure + ' hPa', data.comment].filter(Boolean).join(', ');
    return [data.name && (data.kind === 'object' || data.kind === 'item') ? data.name : '', data.comment].filter(Boolean).join(' · ');
  }
  function row(item) {
    var li = el('li'), open = li.appendChild(el('button')), again = li.appendChild(el('button', 'send main'));
    var data = item.fields, name = (KINDS[data.kind] || {}).name || data.kind;
    open.type = again.type = 'button';
    open.setAttribute('aria-pressed', item.id === edited);
    open.appendChild(el('b', '', name));
    open.appendChild(el('small', '', [about(data), data.src, item.sent ? t('nadano {0}').replace('{0}', app.clock(item.sent)) : t('nie nadano')].filter(Boolean).join(' · ')));
    open.onclick = function () {
      form.reset();
      edited = item.id;
      fill(data);
      centre();
      say('');
      showFields();
      drawRows();
      form.scrollIntoView();
    };
    again.title = t('Nadaj teraz');
    again.setAttribute('aria-label', t('Nadaj teraz') + ': ' + name);
    again.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-piorun"/></svg>';
    again.onclick = function () {
      var copy = JSON.parse(JSON.stringify(data));
      copy.action = 'send';
      copy.id = item.id;
      send(copy, function (out) { sent(copy, out); Pomoc.redBolt(again); });
    };
    li.appendChild(cross('composed ' + item.id, t('Usuń ramkę') + ': ' + name, function () {
      send({ action: 'delete', id: item.id }, function () { if (edited === item.id) edited = null; });
    }));
    return li;
  }
  function drawRows() {
    var box = $('composed');
    box.textContent = '';
    $('composed-box').hidden = !rows.length;
    rows.forEach(function (item) { box.appendChild(row(item)); });
  }

  // --- otwarcie zakładki ---

  function ownCalls() {
    var config = app.config(), calls = [config.call].concat(config.beacons.map(function (b) { return b.call; }));
    return calls.filter(function (call, i) { return call && calls.indexOf(call) === i; });
  }
  function open() {
    var calls = ownCalls(), was = fields.src.value, first = !fields.path.value && !edited;
    fields.src.textContent = '';
    calls.forEach(function (call) { fields.src.appendChild(el('option', '', call)).value = call; });
    if (calls.indexOf(was) >= 0) fields.src.value = was;
    fields.src.parentNode.hidden = calls.length < 2;
    fields.radio.disabled = !app.config().direwolf.enabled;
    paths.close();
    if (first) reset(); else showFields();
    api('/api/composed').then(function (data) { rows = data.rows; drawRows(); }, function (e) { say(e.message, true); });
  }
  function close() { paths.close(); dropMap(); }

  var paths = app.pathPicker(fields.path.parentNode, fields.path);
  Pomoc.options($('compose-more'), paths);
  form.addEventListener('input', function (e) {
    if (e.target === fields.lat || e.target === fields.lon) { point(); centre(); }
    later();
  });
  fields.path.oninput = later;  // także po wybraniu z podpowiedzi
  [fields.kind, fields.code, fields.definition].forEach(function (f) { f.addEventListener('change', showFields); });
  $('compose-example').onclick = function () {
    var values = EXAMPLES[fields.kind.value];
    fill(values);
    if (fields.kind.value === 'definition') fields.text.value = DEFINITIONS[fields.definition.value];
    later();
  };
  $('compose-save').onclick = function () {
    send(entry('save'), function (out) { edited = out.id; say('Zapisano'); });
  };
  $('compose-new').onclick = reset;
  form.onsubmit = function (e) {
    e.preventDefault();
    var data = entry('send');
    send(data, function (out) { edited = out.id; sent(data, out); });
  };

  return { open: open, close: close };
};
