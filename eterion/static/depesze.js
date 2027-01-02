'use strict';
// Zakładka „Depesze”: lista rozmów, otwarta rozmowa i jej ścieżka. Program przysyła zmiany zdarzeniami (changed, message…).
window.Depesze = function (app) {
  var $ = Pomoc.$, el = Pomoc.el, spin = Pomoc.spin, api = Pomoc.api, twice = Pomoc.twice, cross = Pomoc.cross, failed = Pomoc.failed, paint = Pomoc.paint;
  var ago = app.ago, clock = app.clock;
  var wysylka = window.Wysylka({
    show: function (form, peer) { showWays(form, waysOf(peer)); },  // te same „eter” i „net” co pod polem depeszy
    checked: checkedWays,
    save: saveWays,
    saved: function () { return waysSaved; }
  });
  var writing = $('write-dialog');  // okienko pisania depeszy
  var inline = !writing.contains($('chat-send'));  // na komputerze pole stoi w rozmowie (app.js)
  function composing() { return inline || !writing.hidden; }
  var drafts = Object.create(null), draftOf = null;  // niewysłany tekst każdej rozmowy
  var chats = Object.create(null), chatPeer = null, chatRows = [];  // chatPeer to klucz rozmowy, nie sam znak
  // klucz rozmowy, jak w programie: znak rozmówcy, a w rozmowie ze znaku beacona „ROZMÓWCA>BEACON”
  function keyOf(peer, mine) { return mine && mine !== app.config().call ? peer + '>' + mine : peer; }
  function peerOf(chat) { return chat.split('>')[0]; }
  function mineOf(chat) { return chat.split('>')[1] || ''; }
  function ownBeacon(call) {
    var config = app.config();
    return call !== config.call && config.beacons.some(function (b) { return b.call === call; });
  }
  // mój znak, na który ten program przyjmuje depesze: jak `message_calls` w core.py
  function receives(call) {
    var config = app.config();
    return call === config.call || config.beacons.some(function (b) { return b.call === call && b.messages; });
  }
  // mój beacon (znak inny niż stacji) jest zawsze czerwony; `node` to zamiast samego napisu np. odnośnik
  function sign(call, node) {
    var text = node || document.createTextNode(call);
    if (!ownBeacon(call)) return text;
    var red = el('span', 'adresat');
    red.appendChild(text);
    return red;
  }
  // rozmówca, a za nim drobniej znak, którym w tej rozmowie piszę (beacona na czerwono)
  function title(box, chat, peer) {
    box.appendChild(sign(peerOf(chat), peer));
    var as = box.appendChild(el('small', 'jako', Jezyk.t('ty:') + ' '));
    as.appendChild(sign(mineOf(chat) || app.config().call));
    return box;
  }
  function plainTitle(chat) {
    return peerOf(chat) + ' (' + Jezyk.t('ty:') + ' ' + (mineOf(chat) || app.config().call) + ')';
  }
  var STATE = { czeka: Jezyk.t('czeka na nadanie'), przekazano: Jezyk.t('w Direwolfie'), nadano: Jezyk.t('wysłane, czeka na potwierdzenie'), potwierdzono: Jezyk.t('potwierdził'), odrzucono: Jezyk.t('odrzucono'), brak: Jezyk.t('brak odpowiedzi'), anulowano: Jezyk.t('anulowano'), bez_odpowiedzi: Jezyk.t('wysłane w całości, bez czekania na odpowiedź'),
    wyslano: Jezyk.t('wysłane do siebie'), wrocilo: Jezyk.t('wróciła z eteru'), bez_nadawania: Jezyk.t('do siebie, bez nadawania'),
    zapowiedz: Jezyk.t('czekam na odpowiedź rozmówcy'), wysylanie: Jezyk.t('wysyłam'), odbieranie: Jezyk.t('odbieram'), odebrano: Jezyk.t('odebrane'), niepelny: Jezyk.t('niepełny') };

  function goingText(s) {
    if (s.packed && s.state !== 'wysylanie') return Jezyk.t('długa wiadomość, czeka na odpowiedź');
    if (s.packed) return s.left ? Jezyk.t('długa wiadomość, zostało części: {0} z {1}').replace('{0}', s.left).replace('{1}', s.count) : Jezyk.t('długa wiadomość, czeka na potwierdzenie');
    if (s.state === 'wysylanie') return s.left ? Jezyk.t('obrazek, zostało części: {0} z {1}').replace('{0}', s.left).replace('{1}', s.count) : Jezyk.t('obrazek, czeka na potwierdzenie');
    if (s.state === 'zapowiedz') return Jezyk.t('obrazek (części: {0}), czeka na odpowiedź').replace('{0}', s.count);
    return Jezyk.t('depesza, czeka na potwierdzenie') + (s.tries ? Jezyk.t(', próba {0} z 5').replace('{0}', s.tries) : '');
  }
  function drawChats() {
    var list = Object.keys(chats).map(function (k) { return chats[k]; }), unread = 0, box = document.createDocumentFragment();
    var going = [];
    list.sort(function (a, b) { return (b.last ? b.last.ts : 0) - (a.last ? a.last.ts : 0); });
    list.forEach(function (c) {
      unread += c.unread;
      (c.sending || []).forEach(function (s) { going.push(plainTitle(c.id) + ': ' + goingText(s)); });
      var li = el('li'), b = el('button');
      b.dataset.name = c.id;
      var cells = b.appendChild(el('span', 'cells'));
      var name = title(cells.appendChild(el('span', 'name')), c.id), route = c.last ? routeOf(c.last) : '';
      usedWays(route, c.last && c.last.dir).forEach(function (way) { name.appendChild(app.via(way[0], way[1], route)); });
      cells.appendChild(el('small', '', c.last ? ago(c.last.ts) : ''));
      cells.appendChild(el('small', 'note', c.last ? (c.last.dir === 'out' ? Jezyk.t('Ty:') + ' ' : '') + c.last.text : Jezyk.t('pusta rozmowa')));
      if (c.unread) cells.appendChild(el('b', 'badge', c.unread));
      li.appendChild(b);
      li.appendChild(cross('rozmowa ' + c.id, Jezyk.t('Usuń rozmowę z {0}').replace('{0}', plainTitle(c.id)), function (x) {
        api('/api/chat', { action: 'delete', peer: c.id }).catch(failed(x));
      }));
      box.appendChild(li);
    });
    $('chats').textContent = '';
    $('chats').appendChild(box);
    $('chats-empty').hidden = list.length > 0;
    $('chats-clear').hidden = !list.length;
    $('sending').hidden = !going.length;
    var tab = $('sending').parentNode;
    tab.title = going.length ? Jezyk.t('Wysyłam:') + '\n' + going.join('\n') : Jezyk.t('Rozmowy z innymi stacjami');
    $('unread').hidden = !unread;
    $('unread').textContent = unread;
    document.title = (unread ? '(' + unread + ') ' : '') + (app.config() && app.config().call ? app.config().call + ' ' : '') + 'Eterion APRS' + (app.version() ? ' ' + app.version() : '');
    if (chatPeer) drawPath();
  }
  function drawPath() {
    var own = chats[chatPeer] ? chats[chatPeer].path : null;
    $('chat-path').textContent = $('write-path').textContent = Jezyk.t('Ścieżka:') + ' ' + ((own === null ? app.config().path : own) || Jezyk.t('bez digi')) + ' ' + (own === null ? Jezyk.t('(domyślna)') : Jezyk.t('(własna)'));
    showWays($('chat-send').elements, waysOf(chatPeer));
  }
  // „Pisz jako”: znak stacji i beacony, które odbierają depesze
  function fillSender(from, peer) {
    var config = app.config(), calls = [config.call], chosen = from.value || config.call;
    config.beacons.forEach(function (b) { if (b.messages && b.call !== peer && calls.indexOf(b.call) < 0) calls.push(b.call); });
    from.textContent = '';
    calls.forEach(function (call) { from.appendChild(el('option', '', call === config.call ? call : call + ' beacon')).value = call; });
    from.value = calls.indexOf(chosen) < 0 ? config.call : chosen;
  }
  // „eter” / „net” rozmowy: program pamięta jedną drogę albo null, czyli obie
  function waysOf(peer) { return chats[peer] && chats[peer].ways || null; }
  function showWays(form, chosen) {
    form.radio.checked = chosen !== 'aprsis';
    form.aprsis.checked = chosen !== 'radio';
  }
  function checkedWays(form) { return ['radio', 'aprsis'].filter(function (way) { return form[way].checked; }); }
  // znak rozmówcy prowadzi do szczegółów jego stacji; „Powrót” wraca do rozmowy
  function stationLink(peer) {
    var a = el('a', 'do-stacji', peer);
    a.href = '#';
    a.title = Jezyk.t('Szczegóły stacji {0}').replace('{0}', peer);
    a.onclick = function (e) { e.preventDefault(); app.select(peer); };
    return a;
  }
  // „Stacja SQ9XYZ-7, 50.30000,18.90000, opis”: znak jest linkiem do karty tej stacji (pisze ją `cardText` w app.js)
  var CARD = /Stacja ([A-Z0-9][^,]{0,8}), (?:bez pozycji|(-?\d{1,2}\.\d{5}),(-?\d{1,3}\.\d{5}))/;
  function messageText(text) {
    var box = el('div', 'tresc'), found = CARD.exec(text);
    if (!found) { box.textContent = text; return box; }
    var name = found[1], at = found.index + 'Stacja '.length, a = el('a', 'karta', name);
    var lat = found[2] === undefined ? undefined : +found[2], lon = lat === undefined ? undefined : +found[3];
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) lat = lon = undefined;
    a.href = '#';
    a.title = Jezyk.t('Szczegóły stacji {0}').replace('{0}', name);
    a.onclick = function (e) { e.preventDefault(); app.openCard(name, lat, lon); };
    box.appendChild(document.createTextNode(text.slice(0, at)));
    box.appendChild(a);
    box.appendChild(document.createTextNode(text.slice(at + name.length)));
    return box;
  }
  // Długa wiadomość (dłuższa niż 400 znaków albo 10 wierszy) pokazuje początek i „Rozwiń”. Liczone z samego
  // tekstu, bez mierzenia strony; `opened` pamięta rozwinięte, bo rozmowa rysuje się od nowa przy każdej zmianie.
  var opened = {};
  function fold(text) {
    if (text.length <= 400 && text.split('\n').length <= 10) return '';
    var start = text.split('\n').slice(0, 8).join('\n');
    if (start.length > 300) start = start.slice(0, 300).replace(/\s+\S{0,30}$/, '');
    return start + '…';
  }
  function addText(li, m) {
    var short = fold(m.text), text = li.appendChild(messageText(short && !opened[m.id] ? short : m.text));
    if (!short) return;
    var more = li.appendChild(el('button', 'rozwin'));
    more.type = 'button';
    function label() { more.textContent = Jezyk.t(opened[m.id] ? 'Zwiń' : 'Rozwiń'); }
    more.onclick = function () {
      opened[m.id] = !opened[m.id];
      var next = messageText(opened[m.id] ? m.text : short);
      li.replaceChild(next, text);
      text = next;
      label();
      // po zwinięciu początek wiadomości nie może zostać nad widokiem
      var box = $('messages'), above = li.getBoundingClientRect().top - box.getBoundingClientRect().top;
      if (!opened[m.id] && above < 0) box.scrollTop += above;
    };
    label();
  }
  function openChat(peer) {
    chatPeer = peer;
    chatRows = [];
    pictures = {};
    $('chat-peer').textContent = '';
    title($('chat-peer'), peer, stationLink(peerOf(peer)));
    $('chat-options').open = false;
    drawMessages();
    drawPath();
    drawPictureButton();
    fillPath();
    chatPaths.close();
    writePaths.close();
    $('chat-pack').checked = packers().indexOf(peer) >= 0;
    showLength();
    var field = $('chat-send').elements.text;
    if (draftOf !== peer) {  // żeby tekst pisany do kogoś innego nie poszedł do tego rozmówcy
      if (draftOf) drafts[draftOf] = field.value;
      field.value = drafts[peer] || '';
      draftOf = peer;
    }
    app.openTab('chat');
    chatError();
    count();
    $('messages').appendChild(spin(Jezyk.t('Doładowywanie...')));
    loadChat();
  }
  function fillPath() {
    var own = ownPath(chatPeer), form = $('chat-path-form').elements;
    form.own.checked = own !== null;
    form.path.value = own === null ? app.config().path : own;
    showOwnPath();
  }
  function showOwnPath() {
    var form = $('chat-path-form'), off = !form.elements.own.checked;
    form.classList.toggle('wspolna', off);
    form.elements.path.disabled = off;
    if (off) chatPaths.close();
  }
  function loadChat() {
    var peer = chatPeer;
    api('/api/chat/' + encodeURIComponent(peer)).then(function (data) {
      if (peer !== chatPeer) return;
      chatRows = data.messages;
      drawMessages();
      markRead();
    }, function (e) { drawMessages(); chatError(e.message); });
  }
  function markRead() {
    if (app.tab() === 'chat' && !document.hidden && chats[chatPeer] && chats[chatPeer].unread) api('/api/chat', { action: 'read', peer: chatPeer });
  }
  var informed = {};  // wypowiedzi z rozwiniętymi danymi obrazka albo liczbą ramek (ikonka „i”)
  var pictures = {};  // gotowe obrazki otwartej rozmowy, żeby nie malować ich przy każdej zmianie listy
  function picture(m) {
    if (!pictures[m.id]) {
      var canvas = pictures[m.id] = el('canvas');
      paintPicture(canvas, m.image);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', m.text);
    }
    var box = el('div', 'obrazek'), b = el('button', 'pobierz');
    box.appendChild(pictures[m.id]);
    b.type = 'button';
    b.title = Jezyk.t('Pobierz obrazek');
    b.setAttribute('aria-label', b.title);
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-pobierz"/></svg>';
    b.onclick = function (e) { e.stopPropagation(); download(m); };  // sam zapis, bez powiększania
    box.appendChild(b);
    box.appendChild(el('span', 'lupa')).innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-lupa"/></svg>';  // w telefonie: obrazek da się powiększyć
    // powiększenie w okienku; w telefonie na liście jest tylko miniatura (rozmiar daje CSS) i zapis też jest w okienku
    box.onclick = function () { showPhoto(m); };
    return box;
  }
  var photo = null;  // wiadomość, której obrazek jest powiększony
  function showPhoto(m) {
    photo = m;
    paintPicture($('photo'), m.image, 4 * Math.max(m.image.w, m.image.h));
    $('photo-dialog').hidden = false;
    $('photo-close').focus();
  }
  function closePhoto() { photo = null; $('photo-dialog').hidden = true; }
  $('photo-png').onclick = function () { download(photo); };
  $('photo-zip').onclick = function () { packTalk([photo], fileName(photo.ts, sender(photo), '.zip'), this); };
  $('photo-close').onclick = closePhoto;
  Pomoc.onEscape(4, function () { return photo !== null; }, closePhoto);
  // odcień punktu i odebranego obrazka: 0 biały, odcienie - 1 czarny
  function shades(image) {
    var bytes = atob(image.bits), grey = image.levels > 2;
    return function (i) { return grey ? bytes.charCodeAt(i) : bytes.charCodeAt(i >> 3) >> (7 - (i & 7)) & 1; };
  }
  function paintPicture(canvas, image, most) {
    paint(canvas, image.w, image.h, shades(image), image.levels || 2, most);
  }
  function sender(m) { return m.dir === 'out' ? m.mine || app.config().call : peerOf(chatPeer); }
  // Zapis pliku z pytaniem, gdzie: własne okno pyta samo przy każdym pobieraniu (okno.py), Chrome ma na to swoje okienko,
  // a w reszcie przeglądarek decyduje ich ustawienie pobierania
  function deliver(blob, name) {
    function download() {
      var link = el('a'), url = URL.createObjectURL(blob);
      link.download = name;
      link.href = url;
      document.body.appendChild(link);  // Firefox klika tylko to, co jest na stronie
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 600000);  // okno pyta o miejsce, zanim przeczyta plik
    }
    if (!window.showSaveFilePicker) return download();
    window.showSaveFilePicker({ suggestedName: name }).then(function (file) {
      return file.createWritable().then(function (out) { return out.write(blob).then(function () { return out.close(); }); });
    }).catch(function (e) {
      // odmowa bez pytania, np. gdy od kliknięcia minęło za dużo czasu; „Anuluj” to nie błąd
      if (e.name !== 'AbortError') download();
    });
  }
  function fileName(ts, call, ending) {
    var at = new Date(ts * 1000);
    function two(n) { return ('0' + n).slice(-2); }
    return [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-') + '_' + [two(at.getHours()), two(at.getMinutes()), two(at.getSeconds())].join('-') + '_' + call.replace(/[^A-Za-z0-9-]/g, '_') + ending;
  }
  // PNG: punkt obrazka to jeden punkt pliku
  function pngBytes(image) {
    var canvas = el('canvas');
    paintPicture(canvas, image, 1);
    var raw = atob(canvas.toDataURL('image/png').split(',')[1]), bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  function download(m) {
    deliver(new Blob([pngBytes(m.image)], { type: 'image/png' }), fileName(m.ts, sender(m), '.png'));
  }
  // ZIP z wypowiedziami (całą rozmową albo jedną): tekst ze znaczkami, HTML i wszystkie obrazki jako PNG
  function pack(list, name, done) {
    var files = [['rozmowa.txt', asText(list) + '\n']], taken = {};
    list.forEach(function (m) {
      if (!m.image || !m.image.bits) return;
      var png = fileName(m.ts, sender(m), '');
      taken[png] = (taken[png] || 0) + 1;  // dwa obrazki z tej samej sekundy
      files.push([png + (taken[png] > 1 ? '_' + taken[png] : '') + '.png', pngBytes(m.image)]);
    });
    htmlTalk(list, function (html) {
      files.push(['rozmowa.html', html]);
      deliver(Paczka.zip(files, new Date()), name);
      done();
    });
  }
  function about(image) {
    var line = el('small', '', image.w + '×' + image.h + ' · ' + Jezyk.t('{0} odc.').replace('{0}', image.levels) + ' · ');
    // strzałki ściskające kreskę: po jednej kompresja zwykła, po dwie mocniejsza
    var strong = image.codec === '4', mark = line.appendChild(el('span', 'kompresja', strong ? '»|«' : '›|‹'));
    mark.title = strong ? Jezyk.t('kompresja mocniejsza') : Jezyk.t('kompresja zwykła');
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', mark.title);
    line.appendChild(document.createTextNode(' · '));
    var frames = line.appendChild(el('span', '', Jezyk.t('ramki:') + ' ' + image.count));
    if (image.part) frames.title = image.count + ' × ' + (image.part + 17) + ' B';  // z adresem i numerem części, jak HEAD w images.py
    return line;
  }
  // pasek: ile części obrazka albo długiej wiadomości już poszło lub przyszło; liczby są w dymku
  function bar(image) {
    var box = el('span', 'postep'), done = image.count - image.left;
    box.title = Jezyk.t('zostało części: {0} z {1}').replace('{0}', image.left).replace('{1}', image.count);
    box.setAttribute('role', 'progressbar');
    box.setAttribute('aria-label', box.title);
    box.setAttribute('aria-valuemax', image.count);
    box.setAttribute('aria-valuenow', done);
    box.appendChild(el('i')).style.width = 100 * done / image.count + '%';
    return box;
  }
  // Ptaszki: pierwszy to wysłanie (przy obrazku od rozmówcy odebranie), drugi potwierdzenie; biały czeka, błękitny gotowe
  function ticks(into, m) {
    if (/^(anulowano|bez_nadawania)$/.test(m.state)) return;
    var going = /^(czeka|przekazano|zapowiedz|wysylanie|odbieranie|niepelny)$/.test(m.state);
    // ponawiana depesza już raz poszła, a obrazek jest wysłany, gdy nie została żadna część
    var sent = m.image || m.packed ? m.state !== 'zapowiedz' && !(m.image || m.packed).left : !going || m.state === 'przekazano' && m.tries > 1;
    if (!sent && !going) return;
    var marks = [sent];
    if (sent && !/^(wyslano|wrocilo|bez_odpowiedzi)$/.test(m.state)) marks.push(/^(potwierdzono|odebrano)$/.test(m.state));  // tamte na potwierdzenie nie czekają, a odebrany obrazek program potwierdza sam
    var box = into.appendChild(el('span', 'ptaszki'));
    box.setAttribute('aria-hidden', 'true');  // to samo mówi napis obok
    marks.forEach(function (done) {
      box.appendChild(el('span', done ? 'gotowe' : '')).innerHTML = '<svg viewBox="0 0 16 12"><path class="obrys" d="M2 6.5l4 4L14 2"/><path d="M2 6.5l4 4L14 2"/></svg>';
    });
  }
  // --- okienko ramek: depeszy, obrazka albo beacona ---

  var shown = null, came = false;  // adres ramek, które są w okienku
  function iconButton(kind, icon, label, run) {
    var b = el('button', kind);
    b.type = 'button';
    b.title = Jezyk.t(label);
    b.setAttribute('aria-label', b.title);
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#' + icon + '"/></svg>';
    b.onclick = function () { run(b); };
    return b;
  }
  function packetsButton(id, received) {
    var b = el('button', 'pakiety');
    b.type = 'button';
    b.title = Jezyk.t('Pakiety');
    b.setAttribute('aria-label', b.title);
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-z-frames"/></svg>';
    b.onclick = function () { showPackets('/api/packets/' + id, received); };
    return b;
  }
  function showPackets(url, received) {
    shown = url;
    came = received;
    $('packets').textContent = '';
    $('packets').appendChild(spin(Jezyk.t('Doładowywanie...')));
    $('packets-dialog').hidden = false;
    $('packets-close').focus();
    loadPackets();
  }
  function loadPackets() {
    var url = shown, list = $('packets');
    api(url).then(function (data) {
      if (url !== shown) return;
      list.textContent = '';
      if (!data.packets.length) list.appendChild(el('li', '', url.indexOf('/api/beacon-frames/') === 0 ? Jezyk.t('Ten beacon jeszcze nic nie nadał.') : Jezyk.t('Tych ramek nie ma już w dzienniku.')));
      data.packets.forEach(function (p) {
        var li = list.appendChild(el('li', p.sent ? 'nadany' : ''));
        li.appendChild(Pomoc.frameCode(p.raw));
        li.appendChild(el('small', '', p.sent ? (came ? Jezyk.t('odebrano') : Jezyk.t('nadano')) + ' ' + clock(p.sent) : Jezyk.t('nie nadano')));
      });
    }, function (e) { if (url === shown) { list.textContent = ''; list.appendChild(el('li', '', e.message)); } });
  }
  function closePackets() { shown = null; $('packets-dialog').hidden = true; }
  $('packets-close').onclick = closePackets;
  Pomoc.onEscape(4, function () { return shown !== null; }, closePackets);

  // droga: swoje mówią tylko, którędy je nadaliśmy; u odebranych bez zapisanej drogi znamy tylko nasz koniec
  function routeOf(m) {
    var route = m.route ? m.route.split(',').join(', ') : '';
    if (m.dir === 'out') return route && route.split(', ').map(function (r) { return r + '→?'; }).join(', ');
    if (!route && !m.image && !m.packed && m.source !== 'wlasne') return '?→' + (m.source === 'aprsis' ? Jezyk.t('net') : Jezyk.t('eter'));
    return route;
  }
  // które z dróg „eter” i „net” są po naszej stronie: [napis, ikonka, klasa]
  function usedWays(route, dir) {
    var used = route.split(', ').map(function (r) { return dir === 'out' ? r.split('→')[0] : r.split('→').pop(); }).join('+').split('+');
    return [['eter', 'radio', 'radio'], ['net', 'aprsis', 'net']].filter(function (way) {
      return used.indexOf(way[0] === 'eter' ? Jezyk.t('eter') : Jezyk.t('net')) >= 0 || used.indexOf(way[0]) >= 0;
    });
  }
  // ikonki „eter” i „net” zamiast napisu z drogą; cała droga jest w dymku
  function ways(into, route, dir) {
    usedWays(route, dir).forEach(function (way) {
      var mark = into.appendChild(el('span', 'droga ' + way[2]));
      mark.title = route;
      mark.setAttribute('aria-label', route);
      mark.innerHTML = '<svg aria-hidden="true"><use xlink:href="#i-' + way[1] + '"/></svg>';
    });
  }

  // Długa wiadomość bez kompresji idzie kilkoma depeszami po 67 znaków, z kolejnymi numerami. Sklejamy te, z których
  // pierwsza jest pełna, czyli nie zmieściłoby się w niej już pierwsze słowo następnej. Tak dzieli `split` w chat.py.
  var LIMIT = 67;
  function follows(a, b) {
    return +b.number === +a.number % 99999 + 1 && a.mine === b.mine && Math.abs(b.ts - a.ts) < (a.dir === 'out' ? 2 : 3600) &&
      (a.text.length === LIMIT || a.text.length < LIMIT && a.text.length + 1 + b.text.split(' ')[0].length > LIMIT);
  }
  function glue(rows) {
    return rows.reduce(function (text, m, i) {
      var before = rows[i - 1];
      // słowo dłuższe niż pół depeszy jest cięte w środku, bez spacji
      return i ? text + (before.text.length === LIMIT && before.text.lastIndexOf(' ') < LIMIT >> 1 ? '' : ' ') + m.text : m.text;
    }, '');
  }
  // stan całości: najpierw to, co jeszcze idzie, potem porażki, na końcu sukces
  var ORDER = ['czeka', 'przekazano', 'nadano', 'odrzucono', 'brak', 'anulowano', 'wyslano', 'wrocilo', 'potwierdzono', 'odebrano'];
  function whole(rows) {
    if (rows.length === 1) return Object.assign({ rows: rows }, rows[0]);
    var worst = rows.slice().sort(function (a, b) { return ORDER.indexOf(a.state) - ORDER.indexOf(b.state); })[0], routes = [];
    rows.forEach(function (m) { (m.route ? m.route.split(',') : []).forEach(function (r) { if (routes.indexOf(r) < 0) routes.push(r); }); });
    return Object.assign({}, worst, { rows: rows, id: rows[0].id, ts: Math.min.apply(Math, rows.map(function (m) { return m.ts; })), text: glue(rows), route: routes.join(','),
      several: { count: rows.length, left: rows.filter(function (m) { return m.state !== 'potwierdzono'; }).length } });
  }
  function bubbles() {
    var groups = [];
    chatRows.forEach(function (m) {
      var plain = !m.image && !m.packed && /^\d+$/.test(m.number || ''), at = -1, i, g;
      for (i = groups.length - 1; plain && i >= Math.max(0, groups.length - 40) && at < 0; i--) {
        g = groups[i];
        if (!g.plain || g[0].dir !== m.dir) continue;
        if (follows(g[g.length - 1], m)) { g.push(m); at = i; } else if (follows(m, g[0])) { g.unshift(m); at = i; }
      }
      if (at < 0) { g = [m]; g.plain = plain; groups.push(g); return; }
      // spóźniona część mogła właśnie połączyć dwa kawałki
      for (i = groups.length - 1; i >= Math.max(0, groups.length - 40); i--) {
        var other = groups[i];
        if (i === at || !other.plain || other[0].dir !== m.dir) continue;
        g = groups[at];
        var joined = follows(g[g.length - 1], other[0]) ? g.concat(other) : follows(other[other.length - 1], g[0]) ? other.concat(g) : null;
        if (!joined) continue;
        joined.plain = true;
        groups[Math.min(at, i)] = joined;
        groups.splice(Math.max(at, i), 1);
        break;
      }
    });
    return groups.map(whole);
  }
  // to samo polecenie dla każdej części, której dotyczy
  function each(m, action, states) {
    m.rows.forEach(function (r) {
      if (!states || states.indexOf(r.state) >= 0) api('/api/chat', { action: action, id: r.id }).catch(function (e) { chatError(e.message); });
    });
  }

  // tekst z kompresją i obrazek odczyta tylko Eterion; rozmówcę bez niego zdradza nazwa programu w jego ramkach
  // albo to, że odpisał zwykłą depeszą, a o części nie poprosił
  function noEterion(peer) { var used = app.programOf(peer); return !receives(peer) && !!used && used !== Pomoc.ETERION; }
  function unreadable(m) {
    if (m.dir !== 'out' || !(m.image || m.packed) || !/^(zapowiedz|brak|bez_odpowiedzi)$/.test(m.state) || receives(peerOf(chatPeer))) return '';
    var why = noEterion(peerOf(chatPeer)) ? Jezyk.t('Rozmówca używa: {0}. Tego nie odczyta, bo nie ma Eteriona.').replace('{0}', app.programOf(peerOf(chatPeer))) :
      !app.programOf(peerOf(chatPeer)) && chatRows.some(function (r) { return r.dir === 'in' && !r.image && !r.packed && r.ts > m.ts; }) ?
        Jezyk.t('Rozmówca odpisał, ale jego program nie prosi o dalsze części. Pewnie nie ma Eteriona.') : '';
    return why && m.packed ? why + ' ' + Jezyk.t('Wyślij to bez kompresji.') : why;
  }
  // dlaczego w tej rozmowie nie da się wysłać obrazka; puste, gdy się da
  function noPicture(chat) {
    var peer = peerOf(chat);
    return noEterion(peer) ? Jezyk.t('Rozmówca używa: {0}. Tego nie odczyta, bo nie ma Eteriona.').replace('{0}', app.programOf(peer)) : '';
  }
  function drawPictureButton() {
    var why = noPicture(chatPeer), button = $('chat-image');
    button.setAttribute('aria-disabled', why ? 'true' : 'false');  // nie `disabled`: klik ma powiedzieć, o co chodzi
    button.title = why || Jezyk.t('Wyślij obrazek');
  }
  // otwiera okienko obrazka; false, gdy zamiast niego pokazało powód
  function openPicture() {
    var why = noPicture(chatPeer);
    if (why) { chatError(why); return false; }
    wysylka.open(chatPeer);
  }
  function programChanged(peer) {
    if (!chatPeer || peer !== peerOf(chatPeer)) return;
    drawMessages();
    count();
    drawPictureButton();
  }

  function drawMessages() {
    var box = $('messages'), bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.textContent = '';
    bubbles().forEach(function (m) {
      var li = el('li', m.dir), state = '', parts = m.image || m.packed;
      // z lewej kto napisał i którą drogą, z prawej przyciski, a ✕ w samym rogu; godzina jest na dole chmurki
      var who = li.appendChild(el('div', 'kto')), from = who.appendChild(el('span', 'od'));
      var mine = m.mine || app.config().call, name = from.appendChild(el('b'));
      name.appendChild(m.dir === 'out' ? sign(mine) : sign(peerOf(chatPeer), stationLink(peerOf(chatPeer))));
      var remove = el('button', 'usun', '✕');
      remove.type = 'button';
      remove.title = Jezyk.t('Usuń wiadomość');
      remove.setAttribute('aria-label', remove.title);
      twice(remove, Jezyk.t('Usunąć?'), function () { each(m, 'remove'); });
      var drawn = m.image && m.image.bits;
      if (!drawn) addText(li, m);  // przy obrazku mówi on sam, a opis jest pod nim
      if (m.image && m.image.bits) li.appendChild(picture(m));
      var details = null;  // chowane pod ikonką „i”
      if (m.image) details = about(m.image);
      else if (m.packed || m.several) details = el('small', '', (m.packed ? Jezyk.t('z kompresją') + ' · ' : '') + Jezyk.t('ramki:') + ' ' + (m.packed || m.several).count);
      if (details) {
        details.hidden = !informed[m.id];
        li.appendChild(details);
      }
      if (m.dir === 'out' || parts) {
        // obrazek i długą wiadomość rozmówca potwierdza, gdy ma już wszystkie części
        state = (parts && m.state === 'potwierdzono' ? Jezyk.t('odebrał') : STATE[m.state]) + (!parts && m.tries && !/^(potwierdzono|wyslano)$/.test(m.state) ? Jezyk.t(', próba {0} z 5').replace('{0}', m.tries) : '');
        if (parts && m.state === 'wysylanie' && !parts.left) state += Jezyk.t(', czekam na potwierdzenie');
        li.classList.add(m.state);
      }
      // rozmówca odbiera zapowiedź i prosi trzeci raz o części: długie ramki giną, a której digi to wina, nie słychać
      if (m.image && m.dir === 'out' && m.image.long && m.state !== 'potwierdzono' && m.image.rounds > 2) {
        li.appendChild(el('small', '', Jezyk.t('Części nie dochodzą. Skróć ramki i wyślij obrazek jeszcze raz.')));
      }
      var warning = unreadable(m);
      if (warning) li.appendChild(el('small', 'uwaga', warning));
      var small = el('small', 'stan');
      small.appendChild(document.createTextNode((m.state === 'odebrano' ? '' : state) + ' '));  // że dotarło, mówią ptaszki
      var going = parts && /^(wysylanie|odbieranie|niepelny)$/.test(m.state) ? parts : m.several && /^(czeka|przekazano|nadano)$/.test(m.state) ? m.several : null;
      if (going && going.left) {
        if (m.state !== 'niepelny') small.appendChild(el('i', 'spin'));
        small.appendChild(bar(going));
      }
      ways(from, routeOf(m), m.dir);  // droga przy samym znaku
      if (details) {
        var info = who.appendChild(iconButton('info', 'i-info', 'Szczegóły wiadomości', function (b) {
          details.hidden = !(informed[m.id] = details.hidden);
          b.setAttribute('aria-expanded', !details.hidden);
        }));
        info.setAttribute('aria-expanded', !details.hidden);
      }
      who.appendChild(iconButton('kopiuj', 'i-kopiuj', 'Kopiuj wypowiedź', function (b) { copyTalk([m], b); }));
      who.appendChild(iconButton('zip', 'i-pobierz', 'Pobierz wypowiedź (ZIP)', function (b) { packTalk([m], fileName(m.ts, sender(m), '.zip'), b); }));
      who.appendChild(packetsButton(m.rows.map(function (r) { return r.id; }).join(','), m.dir === 'in'));
      who.appendChild(remove);
      var action = { czeka: 'cancel', przekazano: 'cancel', nadano: 'cancel', brak: 'retry', anulowano: 'retry', odrzucono: 'retry' }[m.dir === 'out' ? m.state : ''] ||
        { zapowiedz: 'cancel', wysylanie: 'cancel', odbieranie: 'cancel', niepelny: 'retry' }[m.state];
      if (action === 'cancel') {
        // nadana depesza jeszcze się ponawia: dymek mówi, co krzyżyk przerywa
        small.appendChild(cross('przerwij ' + m.id, Jezyk.t(m.state === 'nadano' || m.state === 'przekazano' ? 'Przerwij ponawianie' : 'Przerwij'), function () {
          each(m, 'cancel', ['czeka', 'przekazano', 'nadano', 'zapowiedz', 'wysylanie', 'odbieranie']);
        }, Jezyk.t('Przerwać?')));
      } else if (action) {
        var b = el('button', '', m.dir === 'in' ? Jezyk.t('Poproś o resztę') : Jezyk.t('Wyślij ponownie'));
        b.onclick = function () { each(m, action, ['brak', 'anulowano', 'odrzucono', 'niepelny']); };
        small.appendChild(b);
      }
      if (parts && m.dir === 'out' && /^(zapowiedz|brak|bez_odpowiedzi)$/.test(m.state)) {
        var push = el('button', '', m.state === 'bez_odpowiedzi' ? Jezyk.t('Nadaj jeszcze raz') : Jezyk.t('Nie czekaj'));
        push.title = Jezyk.t('Nadaj zapowiedź i od razu wszystkie części, bez czekania na odpowiedź. Dla rozmówcy, który tylko odbiera.');
        push.onclick = function () { each(m, 'push'); };
        small.appendChild(push);
      }
      var hour = small.appendChild(el('span', 'godzina', clock(m.ts).slice(0, 5)));
      hour.title = new Date(m.ts * 1000).toLocaleDateString('pl-PL') + ' ' + clock(m.ts);
      if (state) ticks(small, m);  // przy samej prawej krawędzi
      li.appendChild(small);
      box.appendChild(li);
    });
    if (bottom) box.scrollTop = box.scrollHeight;
  }
  // --- rozmowa do schowka i do ZIP-a: dzień, a pod nim godzina, znak i treść każdej wypowiedzi ---

  function headOf(m, dated) {
    return (dated ? new Date(m.ts * 1000).toLocaleDateString('pl-PL') + ' ' : '') + clock(m.ts).slice(0, 5) + '  ' + sender(m);
  }
  // Wypowiedzi po kolei; `line(dzień albo '', nagłówek, wypowiedź)` składa każdą z nich
  function talk(list, line) {
    var day = '';
    return list.map(function (m) {
      var on = new Date(m.ts * 1000).toLocaleDateString('pl-PL'), fresh = on === day ? '' : on;
      day = on;
      return line(fresh, headOf(m), m);
    });
  }
  function asText(list) {
    return talk(list, function (day, head, m) {
      return (day ? '— ' + day + ' —\n\n' : '') + head + '\n' +
        (m.image && m.image.bits ? Znaczki.draw(m.image.w, m.image.h, shades(m.image), m.image.levels) : m.text);
    }).join('\n\n');
  }
  // treść przyszła z eteru, więc w HTML idzie tylko jako zwykłe znaki
  function plain(text) { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  // Strona HTML z kawałków: napisów albo obrazków. Obrazki liczą się porcjami, żeby program w tym czasie działał
  function htmlPage(parts, done) {
    var used = {}, body = [], part = 0, y = 0, shade = null;
    (function work() {
      var until = Date.now() + 30, image;
      for (; part < parts.length && Date.now() < until; ) {
        image = parts[part];
        if (typeof image === 'string') { body.push(image); part++; continue; }
        if (!y) { shade = shades(image); body.push('<pre>'); }
        body.push(Znaczki.row(image.w, y, shade, image.levels, used));
        if (++y === image.h) { body.push('</pre>\n'); y = 0; part++; }
      }
      if (part < parts.length) return setTimeout(work, 0);
      done('<!DOCTYPE html>\n<html lang="pl"><head><meta charset="utf-8"><title>Eterion APRS</title><style>' +
        'p.w{white-space:pre-wrap}' + Znaczki.css(used) + '</style></head><body>\n' + body.join('') + '</body></html>\n');
    })();
  }
  function htmlTalk(list, done) {
    var parts = [];
    talk(list, function (day, head, m) {
      parts.push((day ? '<h3>' + plain(day) + '</h3>\n' : '') + '<p><b>' + plain(head) + '</b></p>\n');
      parts.push(m.image && m.image.bits ? m.image : '<p class=w>' + plain(m.text) + '</p>\n');
    });
    htmlPage(parts, done);
  }
  function copyTalk(list, button) {
    if (!Pomoc.copy(asText(list))) return chatError(Jezyk.t('Nie udało się'));
    chatError();
    button.classList.add('skopiowane');  // na chwilę świeci na znak, że się udało
    setTimeout(function () { button.classList.remove('skopiowane'); }, 2000);
  }
  function packTalk(list, name, button) {
    button.disabled = true;
    pack(list, name, function () { button.disabled = false; });
  }
  $('chat-text').onclick = function () { copyTalk(bubbles(), this); };
  $('chat-zip').onclick = function () { packTalk(bubbles(), fileName(Date.now() / 1000, peerOf(chatPeer), '.zip'), this); };

  // komunikat rozmowy: przy polu depeszy, a gdy go nie widać, przy przyciskach pod rozmową
  function chatError(text) {
    var place = $(composing() ? 'chat-count' : 'chat-info');
    place.className = text ? 'bad' : '';
    place.textContent = text || '';
  }

  // --- okienko nowej depeszy ---

  var dialog = $('chat-dialog'), starting = dialog.firstElementChild, fields = starting.elements, status = starting.querySelector('[role=status]');
  var edited = {};  // pola ruszone ręką: wpisywanie znaku już ich nie zmienia
  function typed() { return fields.to.value.trim().toUpperCase(); }
  function ownPath(peer) { return chats[peer] ? chats[peer].path : null; }
  // znana rozmowa podpowiada swojego nadawcę, ścieżkę i drogi, nowa domyślne
  function picked() { return keyOf(typed(), fields.from.value); }
  function suggest() {
    fillSender(fields.from, typed());
    var peer = picked(), own = ownPath(peer);
    if (!edited.path) fields.path.value = own === null ? app.config().path : own;
    if (!edited.ways) showWays(fields, waysOf(peer));
  }
  function closeDialog() { dialog.hidden = true; newPaths.close(); }
  $('chat-new').firstElementChild.onclick = function () {
    starting.reset();
    fields.from.textContent = '';  // zawsze od znaku stacji
    edited = {};
    status.textContent = '';
    suggest();
    dialog.hidden = false;
    starting.focus();  // samo okienko, żadne pole: w telefonie nie wyjeżdża klawiatura
  };
  $('chat-dialog-close').onclick = closeDialog;
  Pomoc.onEscape(4, function () { return !dialog.hidden; }, closeDialog);
  fields.to.oninput = suggest;
  fields.path.oninput = function () { edited.path = true; };
  fields.from.onchange = suggest;
  fields.radio.onchange = fields.aprsis.onchange = function () { edited.ways = true; };
  starting.onsubmit = function (e) {
    e.preventDefault();
    var peer = picked(), path = fields.path.value.trim().toUpperCase(), ways = checkedWays(fields);
    if (!typed()) { fields.to.focus(); return; }
    var own = path === app.config().path ? null : path, chosen = ways.length === 1 ? ways[0] : null;
    function start() { closeDialog(); write(peer); }
    // nic własnego do zapisania: rozmowa powstanie z pierwszą depeszą
    if (ways.length && own === ownPath(peer) && chosen === waysOf(peer)) return start();
    api('/api/chat', { action: 'path', peer: peer, path: own, ways: ways }).then(function () {
      var chat = chats[peer] || (chats[peer] = { id: peer, peer: peerOf(peer), unread: 0, last: null });
      chat.path = own;
      chat.ways = chosen;
      start();
    }, function (e) { status.textContent = e.message; });
  };
  $('chats').onclick = function (e) { var b = e.target.closest('button'); if (b) openChat(b.dataset.name); };
  $('chat-back').onclick = function () { chatPeer = null; app.openTab('chats'); };
  $('chat-path-form').onsubmit = function (e) {
    e.preventDefault();
    api('/api/chat', { action: 'path', peer: chatPeer, path: this.elements.own.checked ? this.elements.path.value : null, ways: checkedWays($('chat-send').elements) })
      .then(function () { $('chat-options').open = false; chatError(); }, function (e) { chatError(e.message); });
  };
  $('chat-path-form').elements.own.onchange = showOwnPath;
  twice($('chat-delete'), Jezyk.t('Kliknij jeszcze raz, żeby usunąć'), function () {
    api('/api/chat', { action: 'delete', peer: chatPeer }).then(function () { chatPeer = null; app.openTab('chats'); });
  });
  var text = $('chat-send').elements.text;
  // „eter”, „net” i ścieżka z okienka depeszy zapisują się od razu; depesza czeka na ten zapis, żeby nie poszła starą drogą
  var waysSaved = Promise.resolve();
  function saveWays(peer, form, path) {  // bez `path` ścieżka zostaje, jaka była
    var chosen = checkedWays(form), own;
    waysSaved = waysSaved.then(function () {  // po kolei, żeby zapis drogi nie cofnął świeżo wybranej ścieżki
      own = path === undefined ? ownPath(peer) : path;
      return api('/api/chat', { action: 'path', peer: peer, path: own, ways: chosen });
    }).then(function () {
      var chat = chats[peer] || (chats[peer] = { id: peer, peer: peerOf(peer), unread: 0, last: null, path: null });
      chat.ways = chosen.length === 1 ? chosen[0] : null;
      chat.path = own;
      if (peer !== chatPeer) return;
      drawPath();
      if (path !== undefined) fillPath();
      chatError();
      count();
    }, function (e) { if (peer === chatPeer) { drawPath(); chatError(e.message); } });
  }
  $('chat-send').elements.radio.onchange = $('chat-send').elements.aprsis.onchange = function () { saveWays(chatPeer, $('chat-send').elements); };
  $('chat-send').elements.path.oninput = function () { saveWays(chatPeer, $('chat-send').elements, this.value === app.config().path ? null : this.value); };
  // Ptaszek kompresji pamiętamy osobno dla każdej rozmowy (rozmówca musi mieć nowego Eteriona), długość ramki wspólnie
  var counting = 0, asked = 0;
  var MOST = { plain: 500, packed: 5000 };  // znaków, jak MAX_PLAIN w core.py i MAX_CHARS w tekst.py
  var PASTE_LONG = 200;  // od tylu znaków wklejony tekst sam włącza kompresję
  function packers() { try { return JSON.parse(localStorage.getItem('kompresja')) || []; } catch (e) { return []; } }
  function showLength() {  // bez kompresji depesze mają stałą długość
    frames.disabled = !$('chat-pack').checked;
    frames.parentNode.classList.toggle('off', frames.disabled);
  }
  function packing() { return { packed: $('chat-pack').checked, frame: +frames.value }; }
  var frames = $('chat-long');
  frames.value = localStorage.getItem('kompresja-ramka') || '256';
  if (!frames.value) frames.value = '256';  // zapamiętana długość, której już nie ma
  frames.onchange = function () { localStorage.setItem('kompresja-ramka', this.value); count(); };
  $('chat-pack').onchange = function () {
    var list = packers().filter(function (p) { return p !== chatPeer; });
    if (this.checked) list.push(chatPeer);
    localStorage.setItem('kompresja', JSON.stringify(list.slice(-100)));
    showLength();
    count();
  };
  // --- pisanie depeszy: zamknięte okienko zachowuje niewysłany tekst ---

  function openWrite() {
    if (inline) return text.focus();
    $('chat-info').textContent = '';
    $('write-title').textContent = Jezyk.t('Depesza do {0}').replace('{0}', plainTitle(chatPeer));
    writing.hidden = false;
    count();
    $('chat-send').focus();  // jak w „Nowej depeszy”: bez klawiatury w telefonie
  }
  function closeWrite() {
    clearTimeout(counting);
    asked++;
    writing.hidden = true;
    writePaths.close();
  }
  function write(peer) { openChat(peer); openWrite(); }
  if (!inline) $('chat-write').onclick = openWrite;
  // drogi, kompresja i ścieżka są pod „Opcjami”: na komputerze przy polu w rozmowie, w telefonie w okienku
  $('chat-more').onclick = $('write-more').onclick = function () {
    var on = $('chat-send').classList.toggle('opcje');
    this.setAttribute('aria-expanded', on);
    if (!on) writePaths.close();
  };
  $('write-close').onclick = closeWrite;
  Pomoc.onEscape(4, function () { return !writing.hidden; }, closeWrite);
  // licznik pod polem: ile ramek pójdzie, bez potwierdzeń rozmówcy; liczy program, bo to on dzieli i kompresuje
  function showLeft() {
    var left = ($('chat-pack').checked ? MOST.packed : MOST.plain) - text.value.length;
    $('chat-left').className = left < 0 ? 'bad' : '';
    $('chat-left').textContent = left < 0 ? Jezyk.t('za dużo znaków:') + ' ' + -left : Jezyk.t('zostało znaków:') + ' ' + left;
  }
  function sizeOf(value, options) { return api('/api/message/size', Object.assign({ text: value }, options)); }
  // z kompresją liczba ramek wychodzi dopiero przy wysyłaniu, żeby nie kompresować przy każdej literze
  function count() {
    if (!composing()) return;
    showLeft();
    clearTimeout(counting);
    var mine = ++asked;
    if (!text.value.trim()) return chatError();
    if (packing().packed) return chatError(noEterion(peerOf(chatPeer)) ? Jezyk.t('Rozmówca nie ma Eteriona i tego nie odczyta') : '');
    counting = setTimeout(function () {
      sizeOf(text.value, packing()).then(function (size) {
        if (mine !== asked) return;
        if (size.plain === null) return chatError(Jezyk.t('Za długa bez kompresji, najwyżej znaków: {0}').replace('{0}', MOST.plain));
        chatError();
        $('chat-count').textContent = Jezyk.t('ramek:') + ' ' + size.plain;
      }, function () { /* starszy serwer nie liczy */ });
    }, 250);
  }
  /* Co pójdzie po kompresji: wynik /api/message/size */
  function packedSummary(size) {
    var less = size.packed && (size.plain === null || size.packed < size.plain);
    return Jezyk.t('ramek:') + ' ' + (less ? size.packed : size.plain) +
      (less ? size.plain === null ? '' : ', ' + Jezyk.t('bez kompresji:') + ' ' + size.plain : ', ' + Jezyk.t('kompresja nic nie zmniejszy'));
  }
  text.oninput = count;
  // po wklejeniu długiego tekstu kompresja zaznacza się sama, chyba że rozmówca jej nie odczyta
  text.onpaste = function () {
    setTimeout(function () {  // w chwili „paste” tekstu jeszcze nie ma w polu
      if (text.value.length > PASTE_LONG && !$('chat-pack').checked && !noEterion(peerOf(chatPeer))) $('chat-pack').click();
    });
  };
  text.onkeydown = function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chat-send').onsubmit(e); }
  };
  // okienko zamyka się dopiero, gdy program przyjmie depeszę; przy błędzie zostaje z tekstem i powodem
  $('chat-send').onsubmit = function (e) {
    e.preventDefault();
    var value = text.value, button = this.querySelector('button.main');
    if (!value.trim() || button.disabled) return;
    button.disabled = true;
    asked++;
    clearTimeout(counting);
    chatError();
    var options = packing(), message = Object.assign({ to: chatPeer, text: value }, options), mine = asked, ready = Promise.resolve();
    function fresh() { return mine === asked; }  // nikt już nie pisze i licznik jest nasz
    if (options.packed) {
      Pomoc.steps($('chat-count'), 0);
      ready = sizeOf(value, options).then(function (size) { if (fresh()) Pomoc.steps($('chat-count'), 1, packedSummary(size)); });
    }
    ready.then(function () { return waysSaved; }).then(function () { return api('/api/message', message); }).then(function () {
      if (drafts[message.to] === value) delete drafts[message.to];
      if (message.to === draftOf && text.value === value) {
        text.value = '';
        if (fresh()) closeWrite();
        count();
      }
    }, function (e) { chatError(e.message); }).then(function () { button.disabled = false; });
  };
  document.addEventListener('visibilitychange', markRead);
  $('chat-image').onclick = openPicture;
  wysylka.dropTarget($('messages').parentNode, openPicture);
  var newPaths = app.pathPicker(fields.path.parentNode, fields.path, function () { return typed() || null; });
  Pomoc.options($('chat-dialog-more'), newPaths);
  var chatPaths = app.pathPicker($('chat-path-form').elements.path, $('chat-path-form').elements.path, function () { return chatPeer && peerOf(chatPeer); });
  var writePaths = app.pathPicker($('chat-send').querySelector('.row .main'), $('chat-send').elements.path, function () { return chatPeer && peerOf(chatPeer); });
  twice($('chats-clear'), Jezyk.t('Usunąć wszystkie depesze?'), function (b) { api('/api/clear', { what: 'chats' }).catch(failed(b)); });
  twice($('chat-clear'), Jezyk.t('Usunąć depesze?'), function () {
    api('/api/chat', { action: 'clear', peer: chatPeer }).catch(function (e) { chatError(e.message); });
  });

  // --- wybór rozmowy: dla obrazka z menedżera plików („Wyślij Eterionem”) i dla karty stacji ---

  var sending = $('send-dialog'), sendForm = sending.firstElementChild, waitingFor = null;  // co zrobić z wybranym znakiem
  function closeSend() {
    sending.hidden = true;
    waitingFor = null;
    if ($('send-picture').src) URL.revokeObjectURL($('send-picture').src);
    $('send-picture').removeAttribute('src');
  }
  function sendTo(peer) {
    var go = waitingFor;
    closeSend();
    go(peer);
  }
  function sendFile(file) {
    askWhom(Jezyk.t('Do kogo wysłać obrazek?'), function (peer) { openChat(peer); if (openPicture() !== false) wysylka.useFile(file); });
    $('send-picture').src = URL.createObjectURL(file);
  }
  // karta trafia do pola depeszy, żeby można było coś dopisać; wysyła ją dopiero „Wyślij”
  function sendCard(card) {
    askWhom(Jezyk.t('Do kogo wysłać kartę stacji?'), function (peer) {
      write(peer);
      text.value = card;
      count();
    });
  }
  function askWhom(question, go) {
    closeSend();
    waitingFor = go;
    sendForm.reset();
    $('send-title').textContent = question;
    var box = $('send-chats');
    box.textContent = '';
    Object.keys(chats).sort(function (a, b) { return (chats[b].last ? chats[b].last.ts : 0) - (chats[a].last ? chats[a].last.ts : 0); }).forEach(function (peer) {
      var b = title(box.appendChild(el('button')), peer);
      b.type = 'button';
      b.onclick = function () { sendTo(peer); };
    });
    sending.hidden = false;
    (box.firstChild || sendForm.elements.to).focus();
  }
  function takeFile() {
    if (document.documentElement.classList.contains('z-telefonu')) return;  // plik czeka na komputerze, nie w telefonie
    fetch('/tryb/do-wyslania', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) return;
      var name = decodeURIComponent(r.headers.get('X-Nazwa') || 'obrazek');
      return r.blob().then(function (blob) {
        var file = blob;
        try { file = new File([blob], name, { type: blob.type }); } catch (e) { file.name = name; }  // stary WebKit
        sendFile(file);
      });
    }).catch(function () { /* program zamknięty */ });
  }
  sendForm.onsubmit = function (e) {
    e.preventDefault();
    var peer = sendForm.elements.to.value.trim().toUpperCase();
    if (peer) sendTo(peer); else sendForm.elements.to.focus();
  };
  $('send-close').onclick = closeSend;
  Pomoc.onEscape(4, function () { return !sending.hidden; }, closeSend);
  window.addEventListener('wyslij-plik', takeFile);  // od okna programu, gdy było już otwarte
  window.addEventListener('focus', takeFile);  // przeglądarka: strona, na którą wracasz

  // --- zdarzenia z programu ---

  function seed(list) {
    chats = Object.create(null);
    list.forEach(function (c) { chats[c.id] = c; });
    if (chatPeer) loadChat();
  }
  function changed(c) {
    chats[c.id] = c;
    drawChats();
    if (c.id === chatPeer) markRead();
  }
  function gone(peer) {
    delete chats[peer];
    if (peer === chatPeer) { chatRows = []; drawMessages(); }
    drawChats();
  }
  function cleared(peer) {
    if (peer !== chatPeer) return;
    chatRows = [];
    pictures = {};
    drawMessages();
  }
  function removed(id) {
    chatRows = chatRows.filter(function (r) { return r.id !== id; });
    drawMessages();
  }
  function message(m) {
    if (keyOf(m.peer, m.mine) !== chatPeer) return;
    var i = chatRows.findIndex(function (r) { return r.id === m.id; });
    if (i < 0) chatRows.push(m); else chatRows[i] = m;
    if (shown && shown.indexOf('/api/packets/') === 0 && shown.slice(13).split(',').indexOf(String(m.id)) >= 0) loadPackets();
    drawMessages();
  }

  return { sendCard: sendCard, takeFile: takeFile, open: openChat, write: write, writing: function () { return !writing.hidden; }, picture: openPicture, pictureTouched: wysylka.touched, packets: showPackets, shownPackets: function () { return shown && [shown, came]; }, draw: drawChats, peer: function () { return chatPeer; },
    programChanged: programChanged, seed: seed, changed: changed, gone: gone, cleared: cleared, removed: removed, message: message };
};
