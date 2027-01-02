'use strict';
// Lista beaconów w zakładce „Beacony” i okienko jednego z nich, z mapką. Program zapisuje zawsze całą listę.
window.Beacony = function (app) {
  var $ = Pomoc.$, el = Pomoc.el, api = Pomoc.api, cross = Pomoc.cross, symbol = Pomoc.symbol, twice = Pomoc.twice;
  var dialog = $('beacon-dialog'), form = dialog.firstElementChild, fields = form.elements, status = form.querySelector('[role=status]');
  var small = null, marker = null, at = null, edited = -1;  // edited: numer z listy, -1 to nowy
  // znak: do kiedy przy nim napis „Wysłano” (sent) albo odliczanie po kliknięciu za wcześnie (wait)
  var notes = {};

  function list() { return (app.config() && app.config().beacons || []).slice(); }
  function save(items) { return api('/api/beacons', { beacons: items }).then(app.saved); }
  function failed(e) { $('beacons-state').textContent = Jezyk.t(e.message); }

  function row(b, i) {
    var li = el('li'), on = li.appendChild(el('input', 'on')), open = li.appendChild(el('button')), send = li.appendChild(el('button', 'send main'));
    var frames = li.appendChild(el('button', 'pakiety'));
    if (b['default']) {
      var mark = li.insertBefore(el('span', 'domyslny', '✓'), send);
      mark.title = Jezyk.t('Domyślny') + ': ' + Jezyk.t('Ten beacon nadaje przycisk na górnej belce');
      mark.setAttribute('aria-label', mark.title);
    }
    li.appendChild(cross('beacon ' + b.call, Jezyk.t('Usuń beacon') + ': ' + b.call, function () {
      var items = list();
      items.splice(i, 1);
      save(items).catch(failed);
    }));
    on.type = 'checkbox';
    on.checked = b.enabled;
    on.title = Jezyk.t(b.enabled ? 'Włączony – wyłącz' : 'Wyłączony – włącz');
    on.setAttribute('aria-label', Jezyk.t('Włączony') + ': ' + b.call);
    on.onchange = function () {
      var items = list();
      items[i] = JSON.parse(JSON.stringify(b));
      items[i].enabled = on.checked;
      save(items).catch(function (e) { on.checked = !on.checked; failed(e); });
    };
    frames.type = 'button';
    frames.title = Jezyk.t('Pakiety');
    frames.setAttribute('aria-label', Jezyk.t('Pakiety') + ': ' + b.call);
    frames.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-z-frames"/></svg>';
    frames.onclick = function () { app.packets('/api/beacon-frames/' + encodeURIComponent(b.call)); };
    open.type = 'button';
    open.appendChild(symbol(b.symbol));
    var text = open.appendChild(el('span', 'text'));
    var name = text.appendChild(el('b', '', b.call));
    // klasa „droga-…” wyszarza ikonkę, gdy tej łączności nie ma
    if (b.radio) name.appendChild(app.via('eter', 'radio', Jezyk.t('Nadawany w eter'))).classList.add('droga-radio');
    if (b.net) name.appendChild(app.via('net', 'aprsis', Jezyk.t('Nadawany przez internet'))).classList.add('droga-aprsis');
    if (sourceOf(b)) {
      var fix = name.appendChild(el('span', 'gps'));
      fix.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-gps"/></svg>';
      fix.title = gpsState(b);
      fix.classList.toggle('cisza', !talks(b));
      fix.setAttribute('role', 'img');
      fix.setAttribute('aria-label', fix.title);
    }
    var note = name.appendChild(el('em')), timer = 0;
    var about = [b.comment, Jezyk.t('interwał: {0}min').replace('{0}', b.minutes), b.radio || b.net ? '' : Jezyk.t('wyłączony')];
    text.appendChild(el('small', '', about.filter(Boolean).join(' · ')));
    open.onclick = function () { show(i); };
    send.type = 'button';
    send.title = Jezyk.t('Nadaj teraz');
    send.setAttribute('aria-label', Jezyk.t('Nadaj teraz') + ': ' + b.call);
    send.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-piorun"/></svg>';
    function paint() {
      var n = notes[b.call] || {}, left = Math.ceil(((n.wait || 0) - Date.now()) / 1000);
      note.textContent = left > 0 ? Jezyk.t('Nowy za {0} s').replace('{0}', left) : n.sent > Date.now() ? Jezyk.t('Wysłano') : '';
      clearTimeout(timer);
      if (note.textContent) timer = setTimeout(function () { if (document.contains(note)) paint(); }, 1000);
    }
    send.onclick = function () {
      send.disabled = true;
      $('beacons-state').textContent = '';
      api('/api/beacon', { call: b.call }).then(function () {
        send.disabled = false;
        notes[b.call] = { sent: Date.now() + 5000 };
        Pomoc.redBolt(send);
        paint();
      }, function (e) {
        var wait = /można znów nadać za (\d+) s/.exec(e.message);
        send.disabled = false;
        if (wait) notes[b.call] = { wait: Date.now() + wait[1] * 1000 };
        else failed(e);
        paint();
      });
    };
    paint();
    return li;
  }
  function draw() {
    var box = $('beacons'), items = list();
    box.textContent = '';
    items.forEach(function (b, i) { box.appendChild(row(b, i)); });
    note(items.length ? '' : 'Nie ma żadnego beacona');
    gps.update(items);
  }
  var gps = window.Lokalizacja({ note: note });
  fields.gps.closest('label').hidden = !gps.phone;
  // urządzenie, które podaje pozycję beacona; dawny wybór komputera się nie liczy
  function sourceOf(b) { return b.gps && (gps.phone || b.gps !== gps.id) ? b.gps : ''; }
  var phones = {};  // znak beacona -> czy telefon podaje teraz pozycję (live) i kiedy się odezwał (last)
  function talks(b) { return !!(phones[b.call] && phones[b.call].live); }
  function gpsState(b) {
    if (talks(b)) return Jezyk.t('Lokalizacja czytana z urządzenia mobilnego');
    var last = phones[b.call] && phones[b.call].last;
    return Jezyk.t('Urządzenie mobilne nie podaje teraz lokalizacji') + (last ? ', ' + Jezyk.t('ostatnio o {0}').replace('{0}', app.clock(last).slice(0, 5)) : '');
  }
  function showGps() {
    var b = list()[edited];
    if (!other || gps.phone || !b) return;
    gpsNote(gpsState(b));
    $('beacon-gps-note').classList.toggle('cisza', !talks(b));
  }
  function heard(state) {
    phones = state || {};
    if (!app.config()) return;
    draw();
    if (!dialog.hidden) showGps();
  }
  var other = '';  // w otwartym okienku: inne urządzenie, które podaje pozycję
  // napis pod listą; `warn` wyróżnia go kolorem, a każde następne odrysowanie listy to zdejmuje
  function note(text, warn) {
    $('beacons-state').textContent = text && Jezyk.t(text);
    $('beacons-state').classList.toggle('uwaga', !!warn);
  }

  // --- okienko ---

  function place(lat, lon) {
    at = { lat: lat, lon: lon };
    if (marker) small.map.removeLayer(marker);
    var icon = small.G.divIcon({ className: 'beacon-mark', iconSize: [24, 24], html: symbol(fields.symbol.value) });
    marker = small.G.marker([lat, lon], { icon: icon, keyboard: false, interactive: false }).addTo(small.map);
  }
  function centre() { small.map.setView([at.lat, at.lon], small.map.getZoom()); }
  // mapka powstaje przy otwarciu okienka, gdy ma już wymiary, i znika razem z nim
  function showMap(lat, lon, zoom) {
    dropMap();
    small = app.miniMap('beacon-map', lat, lon, zoom);
    app.miniTools(small, gps.phone ? locate : toStation, centre);
    var mine = small;
    app.spot(small, function (p) { if (small === mine && byHand()) place(p.lat, p.lng); });
    place(lat, lon);
  }
  // Miejsce wskazane ręcznie odłącza beacon od lokalizacji, bo inaczej program zostałby przy pozycji z telefonu.
  // Inne urządzenie, które właśnie ją podaje, ma pierwszeństwo.
  function byHand() {
    if (!other && !fields.gps.checked) {
      if (stopPreview) {  // wskazanie na mapce przerywa czekanie na „Moją lokalizację”
        endPreview();
        gpsNote('');
      }
      return true;
    }
    if (other && talks(list()[edited])) {
      gpsNote('Pozycję podaje teraz urządzenie mobilne. Żeby wskazać ją na mapce, odznacz na nim czytanie lokalizacji');
      return false;
    }
    other = '';
    fields.gps.checked = false;
    endPreview();
    $('beacon-gps-note').classList.remove('cisza');
    gpsNote('Po zapisaniu beacon zostanie w tym miejscu i przestanie czytać lokalizację z urządzenia mobilnego');
    return true;
  }
  // „Moja lokalizacja” na komputerze: miejsce stacji z ustawień, jak na dużej mapie, bo komputer swojego nie podaje
  function toStation() {
    var c = app.config();
    if (c.lat === null) gpsNote('Stacja nie ma jeszcze pozycji w ustawieniach');
    else if (byHand()) showFix(c.lat, c.lon, true);
  }
  // to samo w telefonie: jednorazowo stawia beacon tam, gdzie teraz jest telefon
  function locate() {
    if (!canLocate()) return;
    if (fields.gps.checked) { small.map.setView([at.lat, at.lon]); return; }  // znacznik już idzie za telefonem
    endPreview();
    gpsNote('Czekam na lokalizację…');
    stopPreview = gps.preview(function (c) {
      endPreview();
      gpsNote('');
      if (!byHand()) return;
      showFix(c.latitude, c.longitude, true);
      if (!$('beacon-gps-note').textContent) accuracy(c);
    }, function (why) {
      endPreview();
      gpsNote(why);
    });
  }
  function dropMap() {
    if (small) small.map.remove();
    small = marker = null;
  }

  var icons = Ikony.picker($('beacon-symbol-list'), $('beacon-symbol-now'), function (code) {
    fields.symbol.value = code;
    if (small) place(at.lat, at.lon);
  });
  function showIcons(on) {
    if (on) icons.build();
    $('symbols-dialog').hidden = !on;
  }
  function hideIcons() { showIcons(false); }
  $('beacon-symbol-now').onclick = function () { showIcons(true); };
  $('symbols-close').onclick = hideIcons;
  Pomoc.onEscape(5, function () { return !$('symbols-dialog').hidden; }, hideIcons);
  // wybrana ikona zamyka okienko; wpisywanie nakładki go nie zamyka
  $('beacon-symbol-list').addEventListener('click', function (e) { if (e.target.closest('button')) hideIcons(); });

  // własny znak, z dowolnym SSID, korzysta z passcode z sekcji APRS-IS, więc pole jest tylko przy innym znaku
  function foreign() {
    var call = app.getCall(fields.call, fields.ssid).toUpperCase().split('-')[0];
    return !!call && call !== app.config().call.split('-')[0];
  }
  function showFields() {
    $('beacon-passcode').hidden = !foreign() || !fields.net.checked;
    // depesze na znak stacji przychodzą zawsze
    $('beacon-messages').hidden = $('beacon-answer').hidden = app.getCall(fields.call, fields.ssid).toUpperCase() === app.config().call;
  }
  // telefon podaje stronie pozycję tylko po https; ten sam port przyjmuje jedno i drugie
  function gpsNote(text, link) {
    var box = $('beacon-gps-note');
    box.textContent = text && Jezyk.t(text);
    if (link) {
      box.appendChild(document.createTextNode(' '));
      box.appendChild(el('a', '', Jezyk.t('Otwórz przez https'))).href = 'https://' + location.host + '/';
    }
  }
  function accuracy(c) {
    $('beacon-gps-note').textContent = Jezyk.t('Lokalizacja z tej przeglądarki, dokładność: {0} m').replace('{0}', Math.round(c.accuracy));
  }
  function canLocate() {
    if (window.isSecureContext && navigator.geolocation) return true;
    gpsNote('Przeglądarka podaje lokalizację tylko stronie otwartej przez https', !window.isSecureContext);
    return false;
  }
  var stopPreview = null;
  function endPreview() {
    if (stopPreview) stopPreview();
    stopPreview = null;
  }
  // lokalizacja na mapce: pierwsza na środek, a dalej mapka przesuwa się dopiero, gdy znacznik z niej wyjedzie
  function showFix(lat, lon, first) {
    place(lat, lon);
    if (first || !small.map.getBounds().contains([lat, lon])) small.map.setView([lat, lon]);
  }
  function startPreview(chosen) {  // chosen: pole zaznaczone właśnie teraz, a nie zapisane wcześniej
    var first = true;
    endPreview();
    gpsNote('Czekam na lokalizację…');
    stopPreview = gps.preview(function (c) {
      showFix(c.latitude, c.longitude, first);
      first = false;
      accuracy(c);
    }, function (why) {
      if (chosen && first) {
        fields.gps.checked = false;  // zapis nie odbierze beacona urządzeniu, które pozycję podaje
        endPreview();
      }
      gpsNote(why);
    });
  }
  // nowa pozycja beacona z programu; gdy podaje ją inne urządzenie, mapka też za nią idzie
  function moved(call, lat, lon) {
    var b = !dialog.hidden && small && list()[edited];
    if (b && b.call === call && other && !fields.gps.checked) showFix(lat, lon);
  }
  fields.gps.onchange = function () {
    gpsNote('');
    endPreview();
    if (!fields.gps.checked) return;
    if (canLocate()) startPreview(true);
    else fields.gps.checked = false;
  };
  function show(i) {
    var config = app.config(), items = list(), base = config.call.split('-')[0];
    var taken = items.some(function (x) { return x.call === config.call; });  // nowy dostaje znak stacji, jeżeli jest wolny
    var b = items[i] || { call: taken ? base : config.call, symbol: '/-', comment: '', path: config.path,
      minutes: 30, radio: true, net: true, enabled: true, messages: true, answer: true, lat: config.lat, lon: config.lon };
    edited = i;
    form.reset();
    app.setCall(fields.call, fields.ssid, b.call);
    ['comment', 'path', 'minutes', 'symbol'].forEach(function (k) { fields[k].value = b[k]; });
    ['radio', 'net', 'enabled', 'messages', 'answer', 'default'].forEach(function (k) { fields[k].checked = !!b[k]; });
    fields.passcode.value = b.passcode || '';
    fields.gps.checked = gps.phone && b.gps === gps.id;
    other = fields.gps.checked ? '' : sourceOf(b);
    gpsNote(other && gps.phone ? 'Lokalizację podaje teraz inne urządzenie. Zaznacz, żeby podawało ją to' : '');
    $('beacon-gps-note').classList.remove('cisza');
    showGps();
    showFields();
    icons.show(b.symbol);
    $('beacon-delete').hidden = i < 0;
    $('beacon-dialog-title').textContent = Jezyk.t(i < 0 ? 'Utwórz nowy beacon' : 'Beacon');
    status.textContent = '';
    dialog.hidden = false;
    form.scrollTop = 0;
    showMap(b.lat === null ? 52.1 : b.lat, b.lon === null ? 19.4 : b.lon, b.lat === null ? 12 : 16);
    if (fields.gps.checked && window.isSecureContext && navigator.geolocation) startPreview(false);
    form.focus();  // samo okienko, żadne pole; bez tego Enter klikałby dalej wiersz listy pod spodem
  }
  function close() { dialog.hidden = true; paths.close(); endPreview(); dropMap(); }
  function done(saving) {
    return saving.then(function () { close(); draw(); }, function (e) { status.textContent = Jezyk.t(e.message); });
  }

  app.callFields(fields.call, fields.ssid);
  form.addEventListener('input', showFields);
  form.addEventListener('change', showFields);
  var paths = app.pathPicker(fields.path.parentNode, fields.path, null, true);
  Pomoc.options($('beacon-more'), paths);
  $('beacon-add').onclick = function () { show(-1); };
  $('beacon-close').onclick = close;
  twice($('beacon-delete'), Jezyk.t('Na pewno?'), function () {
    var items = list();
    items.splice(edited, 1);
    done(save(items));
  });
  Pomoc.onEscape(4, function () { return !dialog.hidden; }, close);
  form.onsubmit = function (e) {
    e.preventDefault();
    var entry = { call: app.getCall(fields.call, fields.ssid).toUpperCase(), comment: fields.comment.value, path: fields.path.value,
      minutes: fields.minutes.value, symbol: fields.symbol.value, passcode: foreign() ? fields.passcode.value.trim() : '',
      radio: fields.radio.checked, net: fields.net.checked, enabled: fields.enabled.checked,
      messages: fields.messages.checked, answer: fields.answer.checked, lat: at.lat, lon: at.lon, 'default': fields['default'].checked,
      igate: edited >= 0 && !!list()[edited].igate };
    entry.gps = fields.gps.checked ? gps.id : other;  // cudzego wyboru nie kasujemy
    var items = list();
    if (entry['default']) items.forEach(function (x) { x['default'] = false; });  // domyślny jest jeden
    if (edited < 0) items.push(entry); else items[edited] = entry;
    done(save(items));
  };

  // okienko beacona iGate, otwierane z jego sekcji w Ustawieniach
  function showIgate() {
    list().forEach(function (b, i) { if (b.igate) show(i); });
  }

  return { draw: draw, note: note, moved: moved, heard: heard, showIgate: showIgate };
};
