'use strict';
// Małe narzędzia wspólne dla wszystkich części strony. Nie znają stanu programu.
window.Pomoc = (function () {
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  // krzyżyk w rogu okienka, chmurki i belki: ten sam rysunek i rozmiar (klasa rog)
  var CROSS = '<svg class="ico" aria-hidden="true"><use xlink:href="#i-zamknij"/></svg>';
  function shutButton(action) {
    var b = el('button', 'rog zamyka');
    b.type = 'button';
    b.title = Jezyk.t('Zamknij');
    b.setAttribute('aria-label', b.title);
    b.innerHTML = CROSS;  // stały napis
    b.onclick = action;
    return b;
  }
  // NADAWCA>CEL,ścieżka:treść; w depeszy przed treścią adresat „:ZNAK     :”, a po niej numer „{12”
  function frameCode(raw) {
    var code = el('code'), part = /^([^>:]*)(>[^:]*:)(:[^:]{9}:)?([\s\S]*)$/.exec(raw);
    if (!part) return el('code', '', raw);
    var number = part[3] ? /\{[\w}]{1,8}$/.exec(part[4]) : null;
    if (number) part[4] = part[4].slice(0, number.index);
    [['od', part[1]], ['droga', part[2]], ['do', part[3]], ['', part[4]], ['droga', number && number[0]]].forEach(function (p) {
      if (p[1]) code.appendChild(el('span', p[0], p[1]));
    });
    return code;
  }
  // `execCommand`, bo `navigator.clipboard` nie ma w starym oknie ani przez „Dostęp zdalny”
  function copy(text) {
    var field = document.body.appendChild(el('textarea', 'schowek')), done = false;
    field.value = text;
    field.select();
    try { done = document.execCommand('copy'); } catch (e) { /* brak zgody przeglądarki */ }
    document.body.removeChild(field);
    return done;
  }
  function spin(text) {
    var p = el('p', 'empty');
    p.appendChild(el('i', 'spin'));
    p.appendChild(document.createTextNode(' ' + text));
    return p;
  }

  var pending = 0, busyTimer = 0;
  function api(path, data) {
    var options = data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    };
    // Kręciołek dopiero po chwili, żeby nie migał przy szybkich odpowiedziach
    if (!pending++) busyTimer = setTimeout(function () { document.body.classList.add('busy'); }, 120);
    function done() {
      if (--pending) return;
      clearTimeout(busyTimer);
      document.body.classList.remove('busy');
    }
    var answer = fetch(path, options).then(function (r) {
      return r.json().then(function (body) {
        if (!r.ok) throw new Error(body.error);
        return body;
      });
    });
    answer.then(done, done);
    return answer;
  }
  function symbol(code) {
    var box = el('span', 'sym'), table = (code || '//')[0], sym = (code || '//')[1] || '/';
    function part(sheet, ch) {
      var n = ch.charCodeAt(0) - 33, u = el('u', 's' + sheet);
      if (n < 0 || n > 93) return;
      u.style.backgroundPosition = -(n % 16) * 24 + 'px ' + -Math.floor(n / 16) * 24 + 'px';
      box.appendChild(u);
    }
    part(table === '/' ? 0 : 1, sym);
    if (table !== '/' && table !== '\\') part(2, table);
    return box;
  }
  function kmText(km) { return (km < 10 ? km.toFixed(1).replace('.', ',') : Math.round(km)) + ' km'; }

  // Grupa pól radio udaje jedno pole (stary WebKit na części systemów rysował listy wyboru nieczytelnie)
  function choice(f) {
    if (!f || f.tagName) return f;
    var all = Array.prototype.slice.call(f);
    function picked() { return all.filter(function (r) { return r.checked; })[0]; }
    return {
      get value() { var r = picked(); return r ? r.value : ''; },
      set value(v) { all.forEach(function (r) { r.checked = r.value === String(v); }); },
      set onchange(go) { all.forEach(function (r) { r.onchange = go; }); },
      set disabled(off) { all.forEach(function (r) { r.disabled = off; }); }
    };
  }

  // Przycisk kasujący działa dopiero po drugim kliknięciu
  function twice(b, question, action) {
    var label, timer = 0;
    function reset() {
      clearTimeout(timer);
      timer = 0;
      b.textContent = '';
      label.forEach(function (node) { b.appendChild(node); });
      b.classList.remove('armed');
    }
    b.onclick = function () {
      if (timer) { reset(); action(b); return; }
      label = Array.prototype.slice.call(b.childNodes);  // napis albo ikonka; mogły się zmienić od ostatniego razu
      b.textContent = question;
      b.classList.add('armed');
      timer = setTimeout(reset, 4000);
    };
  }
  // Krzyżyk kasowania albo przerywania: pierwsze kliknięcie pyta (`question`, zwykle „Usuń?”), drugie to robi. Pytanie przetrwa przerysowanie listy.
  var armed = {};
  function cross(key, title, action, question) {
    var b = el('button', 'del');
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    function show() {
      var left = (armed[key] || 0) - Date.now();
      b.textContent = left > 0 ? question || Jezyk.t('Usuń?') : '✕';
      b.classList.toggle('armed', left > 0);
      if (left > 0) setTimeout(show, left + 20);
    }
    b.onclick = function (e) {
      e.stopPropagation();
      if (armed[key] > Date.now()) { delete armed[key]; action(b); return; }
      armed[key] = Date.now() + 4000;
      show();
    };
    show();
    return b;
  }
  function failed(b) { return function (e) { b.title = e.message; b.textContent = Jezyk.t('Nie udało się'); }; }

  // obrazek z punktów, powiększony całkowitą liczbę razy; black(i) mówi, czy punkt jest czarny
  /* shade(i): 0 albo false to biały punkt, levels - 1 (przy czarno-białym true) to czarny */
  function paint(canvas, w, h, shade, levels, most) {  // `most`: podgląd ma się zmieścić w tylu punktach ekranu
    var zoom = most ? Math.max(1, Math.floor(most / Math.max(w, h))) : Math.max(w, h) > 128 ? 1 : Math.max(w, h) > 100 ? 2 : Math.floor(200 / Math.max(w, h)), top = (levels || 2) - 1, g;
    canvas.width = w * zoom;
    canvas.height = h * zoom;
    g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (var i = 0; i < w * h; i++) {
      var v = +shade(i), tone = Math.round(255 - v * 255 / top);
      if (!v) continue;
      g.fillStyle = 'rgb(' + tone + ',' + tone + ',' + tone + ')';
      g.fillRect(i % w * zoom, Math.floor(i / w) * zoom, zoom, zoom);
    }
  }

  // Esc zamyka okienka po jednym, od wierzchu, bez względu na to, gdzie jest fokus. level: im wyżej okienko leży, tym więcej.
  var windows = [];
  function onEscape(level, isOpen, close) {
    windows.push({ level: level, isOpen: isOpen, close: close });
    windows.sort(function (a, b) { return b.level - a.level; });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    var top = windows.filter(function (w) { return w.isOpen(); })[0];
    if (!top) return;
    e.preventDefault();
    top.close();
  });

  // Kliknięcie przygaszonego tła zamyka okienko. Liczy się tylko wciśnięte na tle, a nie zaznaczanie tekstu albo rozciąganie
  // okienka zakończone poza nim; drugie z dwukliku, którym ktoś otworzył okienko, też nie
  function onOutside(veil, close) {
    var pressed = false;
    veil.addEventListener('mousedown', function (e) { pressed = e.target === veil && e.button === 0; }, true);
    veil.addEventListener('click', function (e) { if (pressed && e.target === veil && e.detail < 2) close(); });
  }

  /* Etapy wysyłania z kompresją w `box`: `now` to ten w toku, wcześniejsze dostają ptaszka; 2 to wszystko zrobione */
  function steps(box, now, more) {
    box.className = '';
    box.textContent = '';
    [Jezyk.t('Kompresowanie'), Jezyk.t('Wysyłanie')].forEach(function (name, i) {
      if (i) box.appendChild(document.createTextNode(' → '));
      var step = box.appendChild(el('span', 'krok' + (i < now ? ' jest' : i === now ? ' teraz' : '')));
      if (i === now) step.appendChild(el('i', 'spin'));
      step.appendChild(document.createTextNode((i < now ? '✓ ' : i === now ? ' ' : '') + name));
    });
    if (more) box.appendChild(el('div', '', more));
  }

  // po nadaniu piorun w przycisku świeci chwilę na czerwono
  function redBolt(button) {
    button.classList.add('nadaje');
    setTimeout(function () { button.classList.remove('nadaje'); }, 2000);
  }
  // Kreska na pełnych pikselach ekranu, także przy ułamkowym powiększeniu strony: grubość najbliższa 1 px i miejsce jej środka
  function hairline() { var ratio = window.devicePixelRatio || 1; return Math.max(1, Math.round(ratio)) / ratio; }
  function crisp(v) {
    var ratio = window.devicePixelRatio || 1, thick = Math.max(1, Math.round(ratio));
    return (Math.floor(v * ratio + .01) + thick % 2 / 2) / ratio;
  }
  // Wybory w Ustawieniach widać od razu, ale na stałe zapisuje je dopiero „Zapisz” swojej sekcji
  var waiting = {};  // klucz pamięci przeglądarki: [pole, wartość]; z trzecim elementem zamiast pamięci zapisuje funkcja
  function later(field, key, value) { waiting[key] = [field, value]; }
  function kept(key) { return key in waiting ? waiting[key][1] : localStorage.getItem(key); }
  function keysIn(section) { return Object.keys(waiting).filter(function (k) { return section.contains(waiting[k][0]); }); }
  function task(field, key, run) { waiting[key] = [field, null, run]; }  // run oddaje obietnicę
  function store(key, value) { delete waiting[key]; localStorage.setItem(key, value); }  // zapis od razu, np. z przycisku na mapie
  // obietnica: nieudane zapisy czekają dalej
  function commit(section) {
    return Promise.all(keysIn(section).map(function (k) {
      var entry = waiting[k];
      if (!entry[2]) return store(k, entry[1]);
      return entry[2]().then(function () { if (waiting[k] === entry) delete waiting[k]; });
    }));
  }
  function waits(section) { return keysIn(section).length > 0; }
  function drop(section) { keysIn(section).forEach(function (k) { delete waiting[k]; }); }  // rezygnacja z niezapisanych
  // telefon albo tablet: strona z dostępu zdalnego na ekranie dotykowym
  function phone() {
    return document.documentElement.classList.contains('z-telefonu') && (navigator.maxTouchPoints > 1 || /Mobi|Android/.test(navigator.userAgent));
  }
  // „Opcje” w okienku: pokazują i chowają pola `.pod-opcjami`; schowanie zamyka też listę ścieżek tego pola
  function options(button, paths) {
    button.onclick = function () {
      var on = button.form.classList.toggle('opcje');
      button.setAttribute('aria-expanded', on);
      if (!on) paths.close();
    };
  }
  // Róg pola tekstowego zmienia tylko wysokość, więc kursor to dwustrzałka pionowa; granice trzyma CSS (min i max-height)
  var CORNER = 18, pulled = null;
  function corner(e) {
    var t = e.target;
    if (t.tagName !== 'TEXTAREA') return null;
    var r = t.getBoundingClientRect();
    return r.right - e.clientX < CORNER && r.bottom - e.clientY < CORNER ? t : null;
  }
  document.addEventListener('mousedown', function (e) {
    var t = corner(e);
    if (!t || e.button) return;
    pulled = { box: t, y: e.clientY, height: t.offsetHeight };
    e.preventDefault();
  });
  document.addEventListener('mousemove', function (e) {
    if (pulled) pulled.box.style.height = pulled.height + e.clientY - pulled.y + 'px';
    else if (e.target.tagName === 'TEXTAREA') e.target.style.cursor = corner(e) ? 'ns-resize' : '';
  });
  document.addEventListener('mouseup', function () { pulled = null; });

  return { options: options, phone: phone, hairline: hairline, crisp: crisp, later: later, task: task, store: store, kept: kept, commit: commit, waits: waits, drop: drop, ETERION: 'Eterion APRS', $: $, el: el, CROSS: CROSS, shutButton: shutButton, frameCode: frameCode, copy: copy, spin: spin, api: api, symbol: symbol, kmText: kmText, choice: choice,
    redBolt: redBolt, twice: twice, cross: cross, failed: failed, paint: paint, onEscape: onEscape, onOutside: onOutside, steps: steps };
}());
