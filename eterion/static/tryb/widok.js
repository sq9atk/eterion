// Stan kontrolek (rozmiary, filtry, sortowanie, dźwięki) trzymany w pliku ~/.eterion/widok.json, żeby przetrwał
// zamknięcie programu także wtedy, gdy okno zgubi swoją pamięć strony. Wczytywany przed resztą skryptów.
(function () {
  'use strict';
  var KEYS = ['skala3-t', 'skala3-u', 'skala3-s', 'skala3-a', 'skala3-d', 'skala-km', 'skala-mile', 'filtry', 'ukryte', 'okres-list', 'okres-sladow', 'kolejnosc', 'siatka', 'siatka-poziom', 'siatka-widac', 'lokatory', 'odczyt', 'zakladki', 'rzezba', 'temperatury', 'ramka', 'zamiana', 'fale', 'apla', 'gestosc', 'mapa-motywy', 'dzwieki', 'nowe-wersje', 'obrazek',
    'podzial--side', 'podzial--side-h'];
  var saved = window.zapisanyWidok || {}, have = Object.keys(saved).length > 0;
  function read() {
    var out = {};
    KEYS.forEach(function (k) { var v = localStorage.getItem(k); if (v !== null) out[k] = v; });
    return out;
  }
  if (have) {
    KEYS.forEach(function (k) {
      if (saved.hasOwnProperty(k)) localStorage.setItem(k, saved[k]); else if (k !== 'zakladki' && k !== 'gestosc') localStorage.removeItem(k);  // starszy program ich nie zapisywał, nie gubimy
    });
  }
  var last = have ? JSON.stringify(read()) : '{}';
  function save() {
    var now = JSON.stringify(read());
    if (now === last) return;
    last = now;
    fetch('/tryb/widok', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: now })
      .catch(function () { last = ''; });
  }
  function soon() { setTimeout(save, 100); }
  ['click', 'change', 'mouseup', 'touchend', 'keyup'].forEach(function (e) { document.addEventListener(e, soon, true); });
  setTimeout(save, 1000);  // za pierwszym razem przenosi to, co okno już pamiętało
}());
