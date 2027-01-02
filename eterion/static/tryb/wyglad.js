// Wygląd panelu na stronie trybu pracy. Panel zapisuje go w przeglądarce, więc strona od razu ma dobre kolory.
window.wyglad = function (theme) {
  var saved = null;
  try { saved = localStorage.getItem('wyglad'); } catch (e) { /* zablokowana pamięć strony */ }
  theme = saved || theme || 'morski';  // domyślny, zanim program poda swój
  // te same klasy co THEMES w ../wyglad.js; osobno, bo ta strona jest zawsze z tego komputera, a panel bywa z serwera
  document.documentElement.className = { jasny: 'jasny plaski', ciemny: 'aprsdroid ciemny plaski', aprsdroid: 'aprsdroid droid plaski', 'aprsdroid-jasny': 'jasny droid-jasny plaski', wojskowy: 'wojsko', morski: 'morski plaski', stalowy: 'stalowy plaski'}[theme] || 'jasny plaski';
};
window.wyglad();
