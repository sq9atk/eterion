'use strict';
// Wygląd strony: klasy motywu na <html> i kolor pod mapą. Wczytywany w <head>, przed treścią, żeby strona
// od pierwszej chwili miała wygląd z ustawień.
// Klasy motywu zależą tylko od motywu, a „mapa-…” i „kolor-…” tylko od kolorów mapy.
window.Wyglad = (function () {
  var root = document.documentElement;
  var THEMES = { jasny: 'jasny plaski', ciemny: 'aprsdroid ciemny plaski', aprsdroid: 'aprsdroid droid plaski', 'aprsdroid-jasny': 'jasny droid-jasny plaski', wojskowy: 'wojsko plaski', morski: 'morski plaski', stalowy: 'stalowy plaski' };
  var ALL = ['jasny', 'aprsdroid', 'ciemny', 'droid', 'droid-jasny', 'wojsko', 'morski', 'stalowy', 'plaski', 'mapa-ciemna',
    'kolor-jasna', 'kolor-ciemna', 'kolor-wojskowa', 'kolor-morska', 'kolor-stalowa'];
  // kolor lądu widać, zanim mapa się narysuje; bierze je stąd także wektor.js
  var TONES = {
    jasna: { land: '#f3f1ec' }, ciemna: { dark: true, land: '#232a2e' }, wojskowa: { dark: true, land: '#10160b' },
    morska: { dark: true, land: '#0e2a3d' }, stalowa: { land: '#9ea5ab' }
  };
  function paint(classes, land) {
    ALL.forEach(function (name) {
      var on = classes.indexOf(name) >= 0;
      if (root.classList.contains(name) !== on) root.classList.toggle(name, on);
    });
    root.style.setProperty('--mapa-tlo', land);
  }
  // Ciemny i APRSdroid to te same okna jak w telefonie
  function classesOf(theme) { return (THEMES[theme] || '').split(' '); }

  function show(theme, tone) {
    var look = TONES[tone] || TONES.jasna;
    paint(classesOf(theme).concat('kolor-' + tone, look.dark ? 'mapa-ciemna' : []), look.land);
    try { localStorage.setItem('wyglad', theme); } catch (e) { /* zablokowana pamięć strony */ }  // dla strony „Tryb pracy”
  }

  // Zapisany wygląd dopisuje na początku tego pliku program (web.py), więc nie ma czego zgadywać z pamięci przeglądarki
  var saved = window.zapisanyWyglad;
  show(saved.theme, saved.map_tone);

  return { set: show, tones: TONES };
}());
