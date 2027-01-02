'use strict';
// Okienko wysyłania obrazka: wybór, zmniejszanie do czarnych i białych punktów, napisy (litery z czcionka.js), wysłanie.
window.Wysylka = function (ways) {  // `ways`: którędy idzie rozmowa, którą prowadzi depesze.js
  var $ = Pomoc.$, el = Pomoc.el, api = Pomoc.api, paint = Pomoc.paint;
  var imageForm = $('image-dialog').querySelector('form').elements;
  /* Wybory nadawcy zostają na następny raz (localStorage, a przez widok.js także po zamknięciu programu) */
  var KEPT = ['side', 'look', 'font', 'levels', 'frames', 'packing'], KEPT_CHECKS = ['band', 'outline'];
  function remember(name, value) {
    var kept = restored();
    kept[name] = value;
    localStorage.setItem('obrazek', JSON.stringify(kept));
  }
  function keepChoices(e) {
    var name = e.target.name;
    if (KEPT_CHECKS.indexOf(name) >= 0) remember(name, e.target.checked);
    else if (KEPT.indexOf(name) >= 0) remember(name, e.target.value);
  }
  function restored() {
    try { return JSON.parse(localStorage.getItem('obrazek')) || {}; } catch (error) { return {}; }
  }
  function restoreChoices() {
    var kept = restored();
    KEPT.forEach(function (name) {
      var field = imageForm[name], now = field.value;
      if (kept[name]) field.value = kept[name];
      if (!field.value) field.value = now;  // zapamiętany wybór, którego już nie ma, np. dawny rozmiar
    });
    imageForm.band.checked = kept.band !== false;
    imageForm.outline.checked = kept.outline !== false;
    imageForm.at.value = kept.at === undefined ? 100 : kept.at;
    shade = +kept.shade || 0;
  }
  $('image-dialog').addEventListener('change', keepChoices);
  var photo = null, turned = 0, inverted = false, ready = null, drawTimer = 0, imageTo = null;
  var measureTimer = 0, run = 0;  // ramki liczą się same chwilę po ostatniej zmianie; ważny jest tylko ostatni przebieg
  var original = null;  // własny plik do zapisania w bibliotece po wysłaniu; sam napis i obrazki z biblioteki zostają bez niego
  var centerX = .5, centerY = .5;  // środek kadru jako część szerokości i wysokości zdjęcia
  var shade = 0;  // kolor apli: 0 biała, 1 czarna, pomiędzy szarości; ułamek, żeby pasował do każdej liczby odcieni
  var view = null;  // ostatni kadr: rozmiar w punktach zdjęcia i ile ich przypada na punkt obrazka
  /* busy: coś się liczy, więc kręciołek obok „Opcji” i na podglądzie */
  function imageInfo(text, bad, busy) {
    var info = $('image-info');
    info.className = bad ? 'bad' : '';
    info.textContent = text;
    $('image-busy').hidden = !busy;
    $('image-view').parentNode.classList.toggle('liczy', !!busy);
  }
  function canvasOf(w, h) { var c = el('canvas'); c.width = w; c.height = h; return c; }
  /* Zmniejsza po połowie, bo starsze przeglądarki przy dużej różnicy gubią cienkie linie */
  function shrink(source, box, w, h) {
    var sw = box[2], sh = box[3], first = true;
    while (true) {
      var last = sw <= w * 2 && sh <= h * 2;
      var nw = last ? w : Math.max(w, Math.ceil(sw / 2)), nh = last ? h : Math.max(h, Math.ceil(sh / 2));
      var c = canvasOf(nw, nh), g = c.getContext('2d');
      if (first) { g.fillStyle = '#fff'; g.fillRect(0, 0, nw, nh); }
      if (first) g.drawImage(source, box[0], box[1], sw, sh, 0, 0, nw, nh);
      else g.drawImage(source, 0, 0, nw, nh);
      if (last) return c;
      source = c; sw = nw; sh = nh; first = false;
    }
  }
  /* Krój liter dla każdego boku obrazka: im większy obrazek, tym większe litery i więcej w nich punktów.
     Liczba to wysokość kratki znaku, a „*2” to ten sam krój dwa razy większy. */
  var LETTERS = {
    mala: { 32: '4x6', 64: '5x7', 128: '12', 256: '17' },
    zwykla: { 32: '4x6', 64: '5x7', 128: '14', 256: '26' },
    duza: { 32: '5x7', 64: '12', 128: '20', 256: '40' },
    wielka: { 32: '10', 64: '14', 128: '26', 256: '52' }
  };
  /* Krój z LETTERS: czcionka z CZCIONKA i ile razy ją powiększyć */
  function font(name) {
    var part = name.split('*'), f = CZCIONKA[part[0]], times = +part[1] || 1;
    return { data: f, times: times, w: f.w * times, h: f.h * times };
  }
  /* Znak jako wiersze krycia od 0 do 3. `soft`: z wygładzonymi krawędziami, jeżeli krój je ma */
  function glyph(name, c, soft) {
    var big = font(name), data0 = big.data, bits = soft && data0.smooth ? 2 : 1, digits = Math.ceil(data0.w * bits / 4);
    var at = CZCIONKA.znaki.indexOf(c), rows = [], x, y;
    if (at < 0) at = CZCIONKA.znaki.indexOf('?');
    var data = bits > 1 ? data0.smooth : data0.rows;
    for (y = 0; y < data0.h; y++) {
      var row = parseInt(data.substr((at * data0.h + y) * digits, digits), 16), wide = [];
      for (x = 0; x < data0.w; x++) {
        var dot = Math.floor(row / Math.pow(2, (data0.w - 1 - x) * bits)) % (1 << bits);
        for (var i = 0; i < big.times; i++) wide.push(bits > 1 ? dot : dot * 3);
      }
      for (var j = 0; j < big.times; j++) rows.push(wide);
    }
    return rows;
  }
  /* Tekst literami z punktów: wiersze, które się mieszczą, i liczba znaków, które się nie zmieściły */
  function layout(side, width) {
    var name = LETTERS[imageForm.font.value][side], w = font(name).w, h = font(name).h;
    var step = h + (h < 7 ? 0 : Math.max(1, Math.round(h / 10)));
    var pad = Math.max(2, Math.round(h / 7));  // odstęp napisu od krawędzi obrazka
    var columns = Math.max(1, Math.floor((width - 2) / w)), lines = [], line = '', most = Math.floor(side / step);
    imageForm.caption.value.split('\n').forEach(function (row) {  // wiersze z pola zostają wierszami na obrazku
      row.split(/\s+/).forEach(function (word) {
        if (!word) return;
        if (line && line.length + 1 + word.length > columns) { lines.push(line); line = ''; }
        line += (line ? ' ' : '') + word;
        while (line.length > columns) { lines.push(line.slice(0, columns)); line = line.slice(columns); }
      });
      if (line) lines.push(line);
      line = '';
    });
    // apla: równy odstęp nad wielkimi literami i pod linią pisma; ogonki (g, y) i kreski (Ó) mieszczą się w nim
    var inked = glyph(name, 'H', false).map(function (row) { return row.some(Boolean); });
    var cap = inked.indexOf(true), base = inked.lastIndexOf(true), air = Math.max(2, Math.round(h / 4));
    return { name: name, w: w, h: h, step: step, pad: pad, cap: cap, letter: base - cap + 1, air: air, lines: lines.slice(0, most) };
  }
  /* `ink` to odcień liter, `outline` obwódki albo null; wygładzone brzegi liter mieszają się z tym, co jest pod nimi */
  function write(black, w, h, text, top, ink, outline, smooth) {
    var dots = [], edge = Math.max(1, Math.round(text.h / 14));  // obwódka grubsza przy dużych literach
    text.lines.forEach(function (line, n) {
      var left = Math.floor((w - line.length * text.w) / 2);
      line.split('').forEach(function (c, k) {
        if (c === ' ') return;
        glyph(text.name, c, smooth).forEach(function (row, y) {
          row.forEach(function (cover, x) {
            if (cover) dots.push([left + k * text.w + x, top + n * text.step + y, cover / 3]);
          });
        });
      });
    });
    function put(x, y, value, part) {
      var at = y * w + x;
      if (x >= 0 && y >= 0 && x < w && y < h) black[at] = Math.round(black[at] + (value - black[at]) * part);
    }
    if (outline !== null) dots.forEach(function (d) {  // żeby litery było widać na zdjęciu
      for (var y = -edge; y <= edge; y++) for (var x = -edge; x <= edge; x++) put(d[0] + x, d[1] + y, outline, 1);
    });
    dots.forEach(function (d) { put(d[0], d[1], ink, d[2]); });
  }
  /* Kadr zmniejszony do pola, w odcieniach szarości. Przy powiększeniu kadr wypełnia całe pole, jeśli zdjęcia starcza */
  function grays(maxW, maxH) {
    var pw = photo.naturalWidth, ph = photo.naturalHeight, side = turned % 2;
    var boxW = side ? maxH : maxW, boxH = side ? maxW : maxH;
    var scale = Math.min(boxW / pw, boxH / ph) * imageForm.zoom.value / 100;
    var cw = Math.min(pw, boxW / scale), ch = Math.min(ph, boxH / scale);
    centerX = Math.min(1 - cw / pw / 2, Math.max(cw / pw / 2, centerX));
    centerY = Math.min(1 - ch / ph / 2, Math.max(ch / ph / 2, centerY));
    view = { w: cw, h: ch, per: 1 / scale };
    var w = Math.max(8, Math.round(cw * scale)), h = Math.max(8, Math.round(ch * scale));
    var c = shrink(photo, [Math.max(0, centerX * pw - cw / 2), Math.max(0, centerY * ph - ch / 2), cw, ch], w, h);
    if (turned) {
      var t = side ? canvasOf(h, w) : canvasOf(w, h), g = t.getContext('2d');
      g.translate(t.width / 2, t.height / 2);
      g.rotate(turned * Math.PI / 2);
      g.drawImage(c, -w / 2, -h / 2);
      c = t;
    }
    view.rows = c.height;  // tyle wierszy obrazka zajmuje samo zdjęcie
    var d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, out = [];
    for (var i = 0; i < d.length; i += 4) out.push(d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114);
    return { w: c.width, h: c.height, v: out };
  }
  /* Próg, który najlepiej dzieli punkty na ciemne i jasne (metoda Otsu) */
  function threshold(v) {
    var hist = [], sum = 0, i, dark = 0, darkSum = 0, best = -1, first = 128, last = 128;
    for (i = 0; i < 256; i++) hist.push(0);
    v.forEach(function (x) { x = Math.round(x); hist[x]++; sum += x; });
    for (i = 0; i < 255; i++) {
      dark += hist[i];
      darkSum += i * hist[i];
      if (!dark || dark === v.length) continue;
      var d = darkSum / dark - (sum - darkSum) / (v.length - dark), score = dark * (v.length - dark) * d * d;
      if (score > best) { best = score; first = last = i; } else if (score === best) last = i;
    }
    return (first + last) / 2 + .5;
  }
  function dots(maxW, maxH) {
    var p = grays(maxW, maxH), look = imageForm.look.value, light = +imageForm.light.value, black;
    var top = imageForm.levels.value - 1;  // najciemniejszy odcień
    var hdr = +imageForm.hdr.value;
    if (look === 'kreska' && hdr) p.v = Foto.boost(p.v, p.w, p.h, hdr);
    if (look === 'kreska' && top === 1) {
      var limit = threshold(p.v) - light * 1.2;
      black = p.v.map(function (x) { return +(x < limit); });
    } else if (look === 'kreska') {
      black = p.v.map(function (x) { return Math.round((1 - Math.min(1, Math.max(0, (x + light * 1.2) / 255))) * top); });
    } else black = Foto.dots(p.v, p.w, p.h, look, light, hdr, top + 1);
    return { w: p.w, h: p.h, black: black.map(function (x) { return inverted ? top - x : x; }) };
  }
  /* Tyle kolorów apli, ile odcieni ma obrazek, od białego do czarnego */
  function drawShades(levels) {
    var box = $('image-shades'), top = levels - 1, now = Math.round(shade * top);
    if (box.childNodes.length !== levels) {
      box.textContent = '';
      for (var i = 0; i < levels; i++) {
        var b = box.appendChild(el('button')), gray = Math.round(255 * (1 - i / top));
        b.type = 'button';
        b.dataset.shade = i / top;
        b.style.backgroundColor = 'rgb(' + gray + ',' + gray + ',' + gray + ')';
        b.title = Jezyk.t(i === 0 ? 'Biała' : i === top ? 'Czarna' : 'Szara, czerni: {0}%').replace('{0}', Math.round(100 * i / top));
        b.setAttribute('aria-label', b.title);
      }
    }
    Array.prototype.forEach.call(box.childNodes, function (b, i) {
      b.setAttribute('aria-pressed', i === now);
    });
  }
  /* Kładzie napis na zdjęciu. Przy zdjęciu niższym niż pełny kadr może wyjść nad nie albo pod nie: `at` to miejsce
     między samą górą (0) a samym dołem (100), a obrazek rośnie o tyle, ile napis wystaje. */
  function caption(p, text, side, at, band, top) {
    var tall = (text.lines.length - 1) * text.step + text.letter + 2 * text.air, out = Math.min(tall, side - p.h);
    var from = Math.round(-out + Math.max(0, p.h - tall + 2 * out) * at / 100), above = Math.max(0, -from);
    var beside = from >= p.h || from + tall <= 0;  // cały napis poza zdjęciem
    var ground = band ? Math.round(shade * top) : top;  // bez apli obok zdjęcia jest czarno
    var h = Math.min(side, Math.max(p.h, from + tall) + above), black = [], i;
    for (i = 0; i < p.w * h; i++) black.push(band ? ground : top);
    for (i = 0; i < p.w * p.h; i++) black[i + p.w * above] = p.black[i];
    if (band) for (i = p.w * (from + above); i < p.w * Math.min(h, from + above + tall); i++) black[i] = ground;
    // litery czarne na jasnym i białe na ciemnym; na samym zdjęciu z obwódką zawsze czarne, a bez niej zależnie od tego, co pod nimi
    var outline = imageForm.outline.checked, under = black.slice(p.w * (from + above), p.w * (from + above + tall));
    var dark = band || beside ? ground * 2 > top : !outline && under.reduce(function (a, b) { return a + b; }, 0) * 2 > top * under.length;
    write(black, p.w, h, text, from + above + text.air - text.cap, dark ? 0 : top, outline ? (dark ? top : 0) : null, top > 1);
    return { w: p.w, h: h, black: black, above: above };
  }
  /* Bajty jako napis, po kawałku: duży obrazek nie mieści się w argumentach jednego wywołania */
  function binary(bytes) {
    for (var out = '', i = 0; i < bytes.length; i += 8192) out += String.fromCharCode.apply(null, bytes.slice(i, i + 8192));
    return out;
  }
  function drawImage() {
    clearTimeout(drawTimer);
    drawTimer = 0;
    forget();
    if (!photo) return;
    var side = +imageForm.side.value, levels = +imageForm.levels.value, bytes = [], i;
    var plain = photo === 'tekst', at = +imageForm.at.value;
    var p = plain ? null : dots(side, side), text = layout(side, plain ? side : p.w), tall = text.lines.length * text.step;
    function fit(height) {  // zostawia tyle wierszy, ile wejdzie w podaną wysokość
      text.lines = text.lines.slice(0, Math.max(0, Math.floor(height / text.step)));
      tall = text.lines.length * text.step;
    }
    var band = !plain && imageForm.band.checked;
    // apla zasłania zdjęcie, więc tekst dostaje najwyżej jego połowę i całe wolne miejsce obok
    if (!plain) fit((band ? p.h / 2 : p.h) + side - p.h - 2 * text.pad);
    drawShades(levels);
    imageForm.band.disabled = imageForm.outline.disabled = imageForm.look.disabled = $('image-turn').disabled = $('image-invert').disabled = plain;
    imageForm.zoom.disabled = $('image-zoom-out').disabled = $('image-zoom-in').disabled = plain;
    tuneLimits(plain);
    $('image-font-up').disabled = imageForm.font.value === 'wielka';
    $('image-font-down').disabled = imageForm.font.value === 'mala';
    $('image-text-up').disabled = plain || at <= 0;
    $('image-text-down').disabled = plain || at >= 100;
    if (plain) {
      var ground = Math.round(shade * (levels - 1));
      // bez napisu widać cały kwadrat w kolorze tła, z napisem obrazek ma tylko tyle wysokości, ile trzeba
      p = { w: side, h: tall ? Math.min(side, Math.max(8, tall + 2 * text.pad)) : side, black: [] };
      for (i = 0; i < p.w * p.h; i++) p.black.push(ground);
      if (tall) write(p.black, p.w, p.h, text, Math.min(text.pad, p.h - tall), ground * 2 > levels - 1 ? 0 : levels - 1, null, levels > 2);
    } else if (tall) p = caption(p, text, side, at, band, levels - 1);
    $('image-view').className = !plain && (view.w < photo.naturalWidth - .5 || view.h < photo.naturalHeight - .5) ? 'movable' : '';
    $('image-view').title = $('image-view').className && Jezyk.t('Przesuń');
    var w = p.w, black = p.black;
    for (i = 0; i < w * p.h; i++) {
      if (levels > 2) { bytes.push(black[i]); continue; }
      if (i % 8 === 0) bytes.push(0);
      if (black[i]) bytes[bytes.length - 1] |= 128 >> i % 8;
    }
    paint($('image-view'), w, p.h, function (k) { return black[k]; }, levels, 256);
    if (!plain) view.above = p.above || 0;  // wiersze nad zdjęciem, o które wystaje napis
    uncover();
    shift(0, 0);
    ready = { w: w, h: p.h, levels: levels, bits: btoa(binary(bytes)) };
    disable(plain && !tall);
    $('image-size').textContent = w + 'x' + p.h;
    imageInfo('');
    if (!plain || tall) measureTimer = setTimeout(recount, 800);
    fit();
  }
  /* W okienku rozciągniętym za róg pole ze zdjęciem rośnie razem z nim: kwadrat od 256 punktów, ile wejdzie wszerz
     obok pól i wzwyż nad resztą okienka */
  function fit() {
    var work = $('image-work'), look = work.querySelector('.look'), c = $('image-view'), pic = c.parentNode;
    var inner = work.parentNode, side = 256;
    look.style.width = pic.style.height = c.style.width = c.style.height = '';
    if (!$('image-dialog').querySelector('form').classList.contains('sized') || $('image-dialog').hidden) return;
    var last = inner.lastElementChild;
    var used = last.getBoundingClientRect().bottom - inner.getBoundingClientRect().top + inner.scrollTop +
      parseFloat(getComputedStyle(last).marginBottom) + parseFloat(getComputedStyle(inner).paddingBottom);
    var wide = work.clientWidth, beside = 0;
    Array.prototype.forEach.call(work.querySelectorAll('.controls'), function (x) {
      if (x.offsetWidth) beside += parseFloat(getComputedStyle(x).flexBasis) + parseFloat(getComputedStyle(x).marginRight);
    });
    if (beside) wide -= beside + parseFloat(getComputedStyle(look).marginRight);
    var high = inner.clientHeight - (used - work.offsetHeight + look.offsetHeight - pic.offsetHeight);
    side = Math.max(side, Math.floor(Math.min(wide, high)));
    if (side === 256) return;
    look.style.width = pic.style.height = side + 'px';
    c.style.width = c.width * side / 256 + 'px';
    c.style.height = c.height * side / 256 + 'px';
  }
  window.addEventListener('resize', fit);
  /* Odwołuje zaplanowane przeliczenie i pomija wynik tego, które trwa */
  function forget() { clearTimeout(measureTimer); run++; }
  function recount() {  // „Wyślij” zostaje czynne: samo przeliczy ramki jeszcze raz
    imageInfo('', false, true);
    $('image-view').parentNode.classList.remove('liczy');  // bez kręciołka na podglądzie, żeby nie migał
    measure(function (size) { imageInfo(size); }, true);
  }
  function disable(off) { $('image-ok').disabled = off; }
  function steps(now, more) {
    $('image-busy').hidden = true;  // kroki wysyłania mają własny opis
    Pomoc.steps($('image-info'), now, more);
    $('image-view').parentNode.classList.toggle('liczy', now < 2);
  }
  /* Co pójdzie w eter: wynik /api/image/size */
  function summary(r) {
    var time = r.seconds < 60 ? r.seconds + ' s' : Math.ceil(r.seconds / 60) + ' min';
    return Jezyk.t('ramek:') + ' ' + r.parts + ', ~' + time;
  }
  function strong() { return imageForm.packing.value === 'mocna'; }
  function resetZoom() {
    imageForm.zoom.value = 100;
    centerX = centerY = .5;
  }
  var waiting = false;  // przy przeciąganiu najwyżej jedno przerysowanie na klatkę
  function redrawSoon() {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(function () { waiting = false; drawImage(); });
  }
  /* Po serii szybkich kliknięć albo liter jedno przerysowanie; do tego czasu nie da się wysłać poprzedniej wersji */
  function drawLater() {
    if (!photo) return;
    clearTimeout(drawTimer);
    forget();
    drawTimer = setTimeout(drawImage, 400);
    disable(true);
  }
  /* Przesuwa zdjęcie pod kadrem o dx, dy punktów obrazka (tak jak na ekranie, także po obróceniu) */
  function move(dx, dy) {
    if (!photo || photo === 'tekst') return;
    var x = [dx, dy, -dx, -dy][turned] * view.per, y = [dy, -dx, -dy, dx][turned] * view.per;
    centerX -= x / photo.naturalWidth;
    centerY -= y / photo.naturalHeight;
    redrawSoon();
  }
  function zoomBy(times) {
    if (!photo || photo === 'tekst') return;
    imageForm.zoom.value = Math.round(Math.min(800, Math.max(100, imageForm.zoom.value * times)));
    drawLater();
  }
  /* Przy przeciąganiu jedzie sam gotowy podgląd (przesuwa go karta graficzna), a zdjęcie przelicza się raz, po puszczeniu.
     Przeliczanie przy każdym ruchu (zmniejszanie dużego zdjęcia, HDR, kropki) szarpało, zwłaszcza w telefonie. */
  var held = null;  // { x, y: gdzie wciśnięto kursor albo palec; dx, dy: o ile podgląd jest już przesunięty, w punktach ekranu }
  function grab(e) { held = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; }
  function shift(dx, dy) {
    var by = dx || dy ? 'translate(' + dx + 'px, ' + dy + 'px)' : '';
    $('image-view').style.transform = by;
    if (beneath) beneath.style.transform = by + ' rotate(' + turned * 90 + 'deg)';
  }
  /* Na czas przeciągania pod podglądem leży całe zdjęcie, w tej samej skali i obrocie: widać, co wjeżdża w kadr */
  var beneath = null;
  function lay() {
    var c = $('image-view'), s = c.offsetWidth / ready.w;  // punktów ekranu na punkt obrazka
    var k = s * (turned % 2 ? view.rows : ready.w) / view.w;  // punktów ekranu na punkt zdjęcia
    var x = centerX * photo.naturalWidth * k, y = centerY * photo.naturalHeight * k;
    beneath = photo;
    beneath.className = 'pod';
    beneath.style.width = photo.naturalWidth * k + 'px';
    beneath.style.height = photo.naturalHeight * k + 'px';
    beneath.style.left = c.offsetLeft + c.offsetWidth / 2 - x + 'px';
    beneath.style.top = c.offsetTop + (view.above + view.rows / 2) * s - y + 'px';
    beneath.style.transformOrigin = x + 'px ' + y + 'px';
    c.parentNode.insertBefore(beneath, c);
  }
  function uncover() {
    if (beneath && beneath.parentNode) beneath.parentNode.removeChild(beneath);
    beneath = null;
  }
  // o ile punktów ekranu wolno przesunąć: kadr nie może wyjechać poza zdjęcie (przeliczenie i obrót jak w `move`)
  function within(dx, dy, per) {
    var pw = photo.naturalWidth, ph = photo.naturalHeight, k = per * view.per;
    function clamp(v, size, centre, part) { return Math.min(centre * size - part / 2, Math.max(centre * size + part / 2 - size, v)); }
    var x = [dx, dy, -dx, -dy][turned] * k, y = [dy, -dx, -dy, dx][turned] * k;
    x = clamp(x, pw, centerX, view.w) / k;
    y = clamp(y, ph, centerY, view.h) / k;
    return [[x, y], [-y, x], [-x, -y], [y, -x]][turned];
  }
  function drag(e) {
    if (!held || !ready || !photo || photo === 'tekst') return;
    var per = ready.w / $('image-view').getBoundingClientRect().width;  // punktów obrazka na punkt ekranu
    var at = within(e.clientX - held.x, e.clientY - held.y, per);
    held.dx = at[0];
    held.dy = at[1];
    if (!beneath && $('image-view').className) lay();
    shift(held.dx, held.dy);
  }
  function drop() {
    var moved = held;
    held = null;
    if (!moved || !(moved.dx || moved.dy)) return uncover();
    var per = ready.w / $('image-view').getBoundingClientRect().width;
    move(moved.dx * per, moved.dy * per);  // przerysowanie samo zdejmie przesunięcie
  }
  (function (c) {
    c.onmousedown = function (e) { if (e.button === 0) { e.preventDefault(); c.focus(); grab(e); } };
    window.addEventListener('mousemove', drag);
    window.addEventListener('mouseup', drop);
    c.addEventListener('touchstart', function (e) { if (c.className) grab(e.touches[0]); });
    c.addEventListener('touchmove', function (e) { if (held) { e.preventDefault(); drag(e.touches[0]); } }, { passive: false });
    c.addEventListener('touchend', drop);
    c.addEventListener('touchcancel', drop);
    c.addEventListener('wheel', function (e) {
      if (imageForm.zoom.disabled || !e.deltaY) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    c.onkeydown = function (e) {
      var way = { ArrowLeft: [1, 0], Left: [1, 0], ArrowRight: [-1, 0], Right: [-1, 0], ArrowUp: [0, 1], Up: [0, 1], ArrowDown: [0, -1], Down: [0, -1] }[e.key];
      if (!way || !ready) return;
      e.preventDefault();
      var step = Math.max(1, ready.w / 16);
      move(way[0] * step, way[1] * step);
    };
  }($('image-view')));
  function closeImage() {
    clearTimeout(drawTimer);
    uncover();
    drawTimer = 0;
    forget();
    wanted++;
    photo = ready = original = null;
    imageForm.file.value = '';
    $('image-dialog').hidden = true;
  }
  function markPick(picked) {
    Array.prototype.forEach.call($('image-library').querySelectorAll('button[data-name]'), function (b) { b.setAttribute('aria-pressed', b === picked); });
  }
  function usePhoto(value) {
    photo = value;
    turned = 0;
    resetZoom();
    drawImage();
  }
  function loadPhoto(url, current, done) {
    var img = new Image();
    photo = ready = null;
    disable(true);
    $('image-size').textContent = '';
    imageInfo('', false, true);
    img.onload = function () { done(); if (current()) usePhoto(img); };
    img.onerror = function () {
      done();
      if (!current()) return;
      $('image-view').width = $('image-view').height = 0;
      imageInfo(Jezyk.t('Nie umiem otworzyć tego pliku. Wybierz obrazek PNG albo JPG.'), true);
    };
    img.src = url;
  }
  var wanted = 0;  // liczy się tylko ostatni wybór
  /* Biblioteka: oryginały wysłanych obrazków leżą na komputerze z radiem, na liście są miniatury */
  function showLibrary(list) {
    var box = $('image-library');
    while (box.children.length > 3) box.removeChild(box.lastElementChild);  // trzy pierwsze kwadraty są z programu, bez „×”
    list.forEach(function (p) {
      var item = el('span'), b = el('button'), img = el('img'), name = encodeURIComponent(p.name);
      b.type = 'button';
      b.title = p.title;
      b.dataset.name = p.name;
      img.alt = p.title;
      img.src = '/api/thumb/' + name;
      b.appendChild(img);
      item.appendChild(b);
      item.appendChild(Pomoc.cross('image ' + p.name, Jezyk.t('Usuń z biblioteki'), function (x) {
        api('/api/library/delete', { name: p.name }).then(function () {
          if (b.getAttribute('aria-pressed') === 'true') clearPicture();  // skasowany był właśnie wybrany
          loadLibrary();
        }, Pomoc.failed(x));
      }));
      box.appendChild(item);
    });
  }
  function loadLibrary() { api('/api/library').then(showLibrary, function () { showLibrary([]); }); }  // starszy serwer jej nie ma
  $('image-library').onclick = function (e) {
    var b = e.target.closest('button[data-name]');
    if (!b) return;
    showPicks(false);
    if (b !== $('image-none')) pick(b, '/api/library/' + encodeURIComponent(b.dataset.name));
  };
  function base64Of(file) {
    return new Promise(function (done, fail) {
      var reader = new FileReader();
      reader.onload = function () { done(reader.result.slice(reader.result.indexOf(',') + 1)); };
      reader.onerror = function () { fail(new Error(Jezyk.t('Nie można odczytać pliku'))); };
      reader.readAsDataURL(file);
    });
  }
  function thumbnail(img) {
    var pw = img.naturalWidth, ph = img.naturalHeight, scale = Math.min(1, 96 / Math.max(pw, ph));
    var c = shrink(img, [0, 0, pw, ph], Math.max(1, Math.round(pw * scale)), Math.max(1, Math.round(ph * scale)));
    var url = c.toDataURL('image/jpeg', .8);
    return url.slice(url.indexOf(',') + 1);
  }
  function keep(file, img) {
    var thumb = thumbnail(img);
    return base64Of(file).then(function (data) { return api('/api/library', { title: file.name, data: data, thumb: thumb }); });
  }
  function open(peer) {
    markPick(null);
    imageForm.caption.value = '';
    imageTo = peer;
    loadLibrary();
    turned = 0;
    inverted = false;
    $('image-invert').setAttribute('aria-pressed', false);
    imageForm.light.value = 0;
    imageForm.hdr.value = 50;
    resetZoom();
    restoreChoices();
    ways.show(imageForm, peer);
    $('image-title').textContent = Jezyk.t('Wyślij obrazek do {0}').replace('{0}', peer.replace('>', ' ↔ '));
    $('image-ok').title = Jezyk.t('Rozmówca też musi używać aktualnego Eterion APRS.');
    clearPicture();
    $('image-dialog').hidden = false;
    $('image-choose').focus();
  }
  // nic nie wybrane: pusty podgląd, „Wyślij” nieczynne
  function clearPicture() {
    clearTimeout(drawTimer);
    drawTimer = 0;
    forget();
    wanted++;
    markPick(null);
    photo = ready = original = null;
    imageForm.file.value = '';
    $('image-view').width = $('image-view').height = 0;
    $('image-view').className = '';
    $('image-size').textContent = '';
    disable(true);
    imageInfo('');
  }
  // podokienko z obrazkami do wyboru; po wyborze zamyka się samo
  function showPicks(on) {
    $('picks-dialog').hidden = !on;
    (on ? $('image-pick') : $('image-choose')).focus();
  }
  $('image-choose').onclick = function () { showPicks(true); };
  $('picks-close').onclick = function () { showPicks(false); };
  Pomoc.onEscape(5, function () { return !$('picks-dialog').hidden; }, function () { showPicks(false); });
  /* Gotowy obrazek zamiast własnego pliku: z biblioteki albo z programu */
  function pick(button, url) {
    var mine = ++wanted;
    markPick(button);
    imageForm.file.value = '';
    original = null;
    loadPhoto(url, function () { return mine === wanted; }, function () {});
  }
  function useFile(file) {
    var mine = ++wanted;
    if (!file) return;
    showPicks(false);
    var url = URL.createObjectURL(file);
    markPick(null);
    original = file;
    loadPhoto(url, function () { return mine === wanted; }, function () { URL.revokeObjectURL(url); });
  }
  $('image-pick').onclick = function () { imageForm.file.click(); };  // samo pole jest ukryte
  imageForm.file.onchange = function () { useFile(this.files[0]); };
  $('image-none').onclick = function () {
    showWords(true);  // bez zdjęcia jest tylko tekst
    wanted++;
    markPick(this);
    imageForm.file.value = '';
    original = null;
    usePhoto('tekst');
  };
  /* Zdjęcie upuszczone na element, inaczej przeglądarka otworzyłaby je zamiast programu. Przeciągany tekst
     zostaje, jak był. `before` otwiera okienko, gdy jeszcze go nie ma. */
  function dropTarget(node, before) {
    function files(e) { return Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0; }
    node.ondragover = function (e) { if (files(e)) e.preventDefault(); };
    node.ondrop = function (e) {
      if (!files(e)) return;
      e.preventDefault();
      var file = e.dataTransfer.files[0];
      if (!file) return;
      if (before && before() === false) return;
      imageForm.file.value = '';  // żeby ten sam plik dało się potem wybrać przyciskiem
      useFile(file);
    };
  }
  dropTarget($('image-dialog'));
  dropTarget($('picks-dialog'));
  imageForm.caption.oninput = drawLater;
  $('caption-clear').onclick = function () {
    imageForm.caption.value = '';
    imageForm.caption.focus();
    drawImage();
  };
  // suwaki przeliczają obrazek dopiero po puszczeniu
  imageForm.band.onchange = imageForm.outline.onchange = imageForm.side.onchange = imageForm.levels.onchange = imageForm.frames.onchange = imageForm.packing.onchange = imageForm.look.onchange = drawImage;
  $('image-shades').onclick = function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    shade = +b.dataset.shade;
    remember('shade', shade);
    if (!imageForm.band.disabled) remember('band', imageForm.band.checked = true);  // wybór koloru włącza tło tekstu
    drawImage();
  };
  var SIZES = ['mala', 'zwykla', 'duza', 'wielka'];  // kroje z LETTERS od najmniejszego
  function sizeText(by) {
    var next = SIZES[SIZES.indexOf(imageForm.font.value) + by];
    if (!next) return;
    imageForm.font.value = next;
    remember('font', next);
    drawImage();
  }
  $('image-font-up').onclick = function () { sizeText(1); };
  $('image-font-down').onclick = function () { sizeText(-1); };
  function moveText(by) {
    imageForm.at.value = Math.max(0, Math.min(100, +imageForm.at.value + by));
    remember('at', +imageForm.at.value);
    drawLater();
  }
  $('image-text-up').onclick = function () { moveText(-5); };
  $('image-text-down').onclick = function () { moveText(5); };
  // jasność i HDR: przyciski na obrazku; skoki w obie strony od środka listy (to ustawienie domyślne)
  var TUNES = { light: [-100, -75, -50, -25, 0, 25, 50, 75, 100], hdr: [0, 10, 20, 30, 40, 50, 68, 90, 118, 150, 175] };  // ostatni HDR mocniejszy
  function tuneLevel(name) { return TUNES[name].indexOf(+imageForm[name].value); }
  function tuneLimits(off) {  // przy napisie numer stopnia, 0 to ustawienie domyślne
    Object.keys(TUNES).forEach(function (name) {
      var step = tuneLevel(name) - (TUNES[name].length - 1) / 2;
      $('image-' + name + '-level').textContent = (step > 0 ? '+' : '') + step;
      $('image-' + name + '-down').disabled = off || tuneLevel(name) <= 0;
      $('image-' + name + '-up').disabled = off || tuneLevel(name) >= TUNES[name].length - 1;
    });
  }
  Object.keys(TUNES).forEach(function (name) {
    function by(step) {
      imageForm[name].value = TUNES[name][tuneLevel(name) + step];
      tuneLimits(false);
      drawLater();
    }
    $('image-' + name + '-down').onclick = function () { by(-1); };
    $('image-' + name + '-up').onclick = function () { by(1); };
  });
  $('image-zoom-in').onclick = function () { zoomBy(1.25); };
  $('image-zoom-out').onclick = function () { zoomBy(.8); };
  $('image-turn').onclick = function () { turned = (turned + 1) % 4; drawImage(); };
  function showWords(on) {
    $('image-text').hidden = !on;
    $('image-words').setAttribute('aria-expanded', on);
    $('image-words').form.classList.toggle('z-tekstem', on);
    fit();
  }
  $('image-words').onclick = function () { showWords($('image-text').hidden); };
  $('image-invert').onclick = function () { inverted = !inverted; this.setAttribute('aria-pressed', inverted); drawImage(); };
  $('image-close').onclick = closeImage;
  // drogi i ustawienia ramek są pod „Opcjami”
  $('image-more').onclick = function () { this.setAttribute('aria-expanded', this.form.classList.toggle('opcje')); fit(); };
  imageForm.radio.onchange = imageForm.aprsis.onchange = function () { ways.save(imageTo, imageForm); };
  Pomoc.onEscape(4, function () { return !$('image-dialog').hidden; }, closeImage);
  /* Kompresja: ile ramek i jak długo zajmie to, co widać. `done` dostaje opis, o ile da się to wysłać. */
  function measure(done, quiet) {
    clearTimeout(measureTimer);
    var mine = wanted, asked = ready, now = ++run;
    var sent = { w: asked.w, h: asked.h, levels: asked.levels, frame: +imageForm.frames.value, strong: strong(), bits: asked.bits };
    function stale() { return now !== run || mine !== wanted || asked !== ready || drawTimer; }  // zamknięte albo już inny obrazek
    function fail(message) { if (!stale()) { imageInfo(message, true); disable(false); } }
    if (!quiet) disable(true);
    ways.saved().then(function () { return api('/api/image/size', Object.assign({ to: imageTo, ways: ways.checked(imageForm) }, sent)); }).then(function (r) {
      if (stale()) return;
      if (r.parts > r.max) return fail(Jezyk.t('Za dużo, najwięcej {0}: zmniejsz rozmiar albo liczbę stopni.').replace('{0}', r.max) + ' ' + summary(r));
      if (r.way === 'wylaczone') return fail(Jezyk.t('Nadawanie jest wyłączone w Ustawieniach, obrazek nie pójdzie.'));
      if (r.way === 'brak') return fail(Jezyk.t(r.why));
      done(summary(r), sent, fail);
    }, function (e) { fail(e.message); });
  }
  $('image-dialog').querySelector('form').onsubmit = function (e) {
    e.preventDefault();
    if (!ready || drawTimer) return;
    var file = original, img = photo, mine = wanted;
    function done() { setTimeout(function () { if (mine === wanted) closeImage(); }, 1500); }  // żeby było widać ptaszki
    steps(0);
    measure(function (size, sent, fail) {
      steps(1, size);
      sent.to = imageTo;
      api('/api/image', sent).then(function () {
        if (mine !== wanted) return;
        steps(2, size);
        if (!file) return done();
        keep(file, img).then(done, function (e) {
          if (mine === wanted) imageInfo(Jezyk.t('Obrazek poszedł, ale oryginał nie zapisał się w bibliotece:') + ' ' + e.message, true);
        });
      }, function (e) { fail(e.message); });
    });
  };

  // własny plik, tekst albo inny obrazek niż domyślny: tego przeładowanie strony by nie odtworzyło
  function touched() { return !!original || !!imageForm.caption.value.trim() || !!$('image-library').querySelector('[aria-pressed=true]'); }

  return { open: open, touched: touched, useFile: useFile, dropTarget: dropTarget };
};
