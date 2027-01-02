'use strict';
// Wymiary i układ strony: wielkości z „Ustawień dodatkowych”, stopnie zwężenia, podział okna. Wczytywany w <head>, po widok.js
// i przed treścią, żeby strona od razu miała właściwy rozmiar, a nie projektowy aż do uruchomienia app.js.
window.Wymiary = (function () {
  var root = document.documentElement;
  function usual(k) { return k === 'd' ? 0 : 1; }  // „Detale” to nie procent, tylko ile więcej albo mniej
  function sizes(from) {  // od podanych procent do 250, co 5
    var out = [];
    for (var n = from; n <= 250; n += 5) out.push(n / 100);
    return out;
  }
  // kontrolki i ich dozwolone wartości; nazwy mają w app.js (SCALE_ROWS)
  var choices = { t: sizes(70), s: sizes(25), u: sizes(80), a: sizes(70), z: sizes(70), d: [-2, -1, 0, 1, 2, 3] };
  // tyle naprawdę znaczy „100%” w każdej kontrolce (wygląd, który Izera wybrał(a) 26.12.2026)
  var BASE = { t: 0.8, u: 0.8, s: 0.9, g: 1, b: 0.9, a: 1, c: 0.85, h: 0.8, n: 0.95, z: 1, p: 1.1 };
  // bez własnej kontrolki: górna belka, pasek statusu i przyciski mapy idą za „Elementami”, chmurki za tekstem, a znaki za ikonami stacji
  var FOLLOWS = { g: 'u', b: 'u', p: 'u', h: 't', c: 'a' };
  var TEXT = 1.3;  // tyle razy większy od projektowego jest tekst przy „100%” w kontrolce
  var scales = {};  // wybrane w kontrolkach
  var real = {};  // po przeliczeniu przez BASE; z nich rysują strona i mapa
  function storeKey(k) { return 'skala3-' + k; }  // nowa nazwa: dawne procenty liczyły się od innego 100%
  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  Object.keys(choices).forEach(function (k) {
    var saved = parseFloat(read(storeKey(k)));
    scales[k] = choices[k].indexOf(saved) >= 0 ? saved : usual(k);
  });
  function textSize() { return real.t * TEXT; }
  function mapSize() { return real.n * TEXT; }  // nazwy samej mapy
  function set(name, value) { root.style.setProperty(name, value); }
  function apply() {
    Object.keys(BASE).forEach(function (k) { real[k] = BASE[k] * (scales[FOLLOWS[k] || k] || 1); });
    set('--t', textSize());
    set('--u', real.u);
    set('--mi', real.a);              // ikony stacji
    set('--ct', real.c * TEXT);       // znaki przy ikonach
    set('--du', real.h);              // chmurki
    set('--dt', real.h * TEXT);
    set('--pu', real.p);              // przyciski mapy
    set('--gu', real.g);              // górna belka
    set('--bu', real.b);              // pasek statusu
    // małe okno: układ sam się zwęża (klasa „ciasne”), a „Odstępy” działają dodatkowo na tym
    var tight = matchMedia('(max-width: 820px), (max-height: 540px)').matches;
    root.classList.toggle('ciasne', tight);
    root.classList.toggle('zwarte', matchMedia('(max-width: 1100px), (max-height: 650px)').matches);  // pierwszy stopień
    root.classList.toggle('mini', matchMedia('(max-width: 520px), (max-height: 420px)').matches);  // trzeci stopień
    set('--s', tight ? real.s / 2 : real.s);
    var m = Math.max(textSize(), real.u);
    set('--m', m);
    // panel boczny rośnie razem z napisami, ale nie zabiera mapie więcej niż 55% okna
    set('--ms', Math.min(m, Math.max(1, innerWidth * 0.55 / 375)));
    root.classList.toggle('ostre-ikony', real.u > 1 || real.a > 1);  // powiększone ikony biorą dokładniejszy arkusz
  }

  // ten sam warunek, co Pomoc.phone(), którego tu jeszcze nie ma
  var phone = root.classList.contains('z-telefonu') && (navigator.maxTouchPoints > 1 || /Mobi|Android/.test(navigator.userAgent));

  // Dwa palce w telefonie zmieniają wielkość całej strony tak, jak Ctrl i plus albo minus w oknie (next_zoom w okno.py):
  // co 10%, od 50 do 200%. Układ przelicza się raz, po puszczeniu, a w trakcie widać same procenty. Na mapie palce przybliżają mapę.
  var pageZoom = 1;
  function setPageZoom(zoom) {  // bez „width” strona ma szerokość ekranu podzieloną przez skalę, także po obróceniu telefonu
    pageZoom = zoom;
    document.querySelector('meta[name=viewport]').content = zoom === 1 ? 'width=device-width, initial-scale=1' :
      'initial-scale=' + zoom + ', minimum-scale=' + zoom + ', maximum-scale=' + zoom;
  }
  function watchPinch() {
    var from = 0, next = 1, label = null;  // from: odstęp palców na początku, 0 to brak gestu
    function gap(e) {
      var a = e.touches[0], b = e.touches[1];
      return Math.sqrt(Math.pow(a.clientX - b.clientX, 2) + Math.pow(a.clientY - b.clientY, 2));
    }
    function onMap(touch) { return touch.target.closest && touch.target.closest('.leaflet-container'); }
    function finish(e) {
      if (!from) return;
      from = 0;
      if (label) document.body.removeChild(label);
      label = null;
      if (e.type === 'touchcancel' || next === pageZoom) return;
      setPageZoom(next);
      try { localStorage.setItem('wielkosc-strony', next); } catch (error) { /* bez zapisu zostaje do przeładowania */ }
    }
    document.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 2) { finish(e); return; }
      from = onMap(e.touches[0]) || onMap(e.touches[1]) ? 0 : gap(e);
      next = pageZoom;
    }, { capture: true, passive: true });
    document.addEventListener('touchmove', function (e) {
      if (!from || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();  // bez powiększania i przewijania przez przeglądarkę
      next = Math.min(2, Math.max(0.5, Math.round(pageZoom * gap(e) / from * 10) / 10));
      if (!label) {
        if (next === pageZoom) return;
        label = document.body.appendChild(document.createElement('div'));
        label.id = 'page-zoom';
      }
      label.textContent = Math.round(next * 100) + '%';
    }, { capture: true, passive: false });
    ['touchend', 'touchcancel'].forEach(function (type) { document.addEventListener(type, finish, true); });
  }
  if (phone) {
    var savedZoom = parseFloat(read('wielkosc-strony'));
    if (savedZoom >= 0.5 && savedZoom <= 2) setPageZoom(savedZoom);
    watchPinch();
  }
  apply();

  // Podział okna to udział w oknie, a domyślnie panel ma 375 px przy oknie na cały ekran. Zmienia go i pilnuje app.js
  set('--side-base', Math.min(50, 37500 / screen.width) + '%');
  // W telefonie każda zakładka ma własną wysokość panelu. Nieustawiona: Ustawienia 90% okna, inne połowa (style.css)
  function tabHeight(tab) { return read('podzial--side-h-' + tab) || (tab === 'settings' ? '90%' : ''); }
  var last = null;  // zakładka i przewinięcie, do których strona wróci po przeładowaniu albo włączeniu programu (restorePlace w app.js)
  try { last = JSON.parse(sessionStorage.getItem('miejsce')); } catch (e) { /* zły zapis */ }
  last = last || { tab: read('zakladka') || 'stations', top: 0 };
  var openSections = (read('sekcje') || 'set-stacja').split(',');  // rozwinięta sekcja ustawień, zapisuje ją app.js
  // Pokazuje je już w trakcie czytania strony, przed pierwszym rysowaniem, żeby nie mignęły „Stacje” ani zwinięta sekcja.
  // Resztę robi openTab w app.js
  function showLastPlace() {
    var name = last.tab;
    Array.prototype.forEach.call(document.querySelectorAll('aside > .tab'), function (t) { t.hidden = t.id !== 'tab-' + name; });
    Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) { b.setAttribute('aria-selected', b.dataset.tab === name); });
    openSections.forEach(function (id) {
      var section = document.getElementById(id);
      if (section) section.open = true;
    });
    if (!document.getElementById('pasek')) return;
    parsing.disconnect();  // pasek statusu stoi za panelem: zakładki są już wszystkie
    if (name === 'settings') document.querySelector('#tab-settings .scroll').scrollTop = last.top;
  }
  var parsing = new MutationObserver(showLastPlace);
  parsing.observe(root, { childList: true, subtree: true });
  ['--side', '--side-h'].forEach(function (name) {
    var saved = phone && name === '--side-h' ? tabHeight(last.tab) : read('podzial' + name);
    if (saved && saved.slice(-1) === '%') set(name, saved);
  });
  root.classList.toggle('zamienione', read('zamiana') === '1');
  root.classList.toggle('przypiete', read('przypnij') === '1');
  // w telefonie pasek statusu jest domyślnie schowany
  root.classList.toggle('bez-paska', phone && read('bez-paska') !== '0');

  return { scales: scales, real: real, choices: choices, usual: usual, storeKey: storeKey, textSize: textSize, mapSize: mapSize, tabHeight: tabHeight, apply: apply };
}());
