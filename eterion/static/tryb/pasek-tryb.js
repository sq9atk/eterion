// Pole „Tryb pracy” na pasku statusu. Zawsze z tego komputera (/tryb/), więc w trybie „interfejs” pokazuje
// tutejsze połączenie, także gdy reszta strony idzie ze starszego panelu na serwerze.
(function () {
  'use strict';
  var bar = document.getElementById('pasek');
  if (window.paskowyTryb || !bar) return;
  window.paskowyTryb = true;
  function tr(text) { return window.Jezyk ? Jezyk.t(text) : text; }
  var NAMES = { normalny: tr('Lokalny'), serwer: tr('Serwer'), interfejs: tr('Interfejs') };
  var box = document.createElement('button'), label = document.createElement('small'),
    name = document.createElement('b'), info = document.createElement('small'), port = document.createElement('span'), shown = '';
  box.type = 'button';
  box.className = 'p-box';
  box.id = 'p-mode';
  box.hidden = true;
  box.style.display = 'none';  // starszy styl z serwera nie zna [hidden] na pasku
  label.textContent = tr('Tryb pracy');
  name.style.color = 'var(--p-glow)';
  name.style.fontSize = 'calc(17px * var(--t, 1))';
  box.appendChild(label);
  box.appendChild(name);
  box.appendChild(info);
  port.style.textDecoration = 'underline';
  port.title = tr('Otwórz tę stronę w przeglądarce');
  // Położenie kursora zamiast zdarzenia na samym napisie: Firefox nie oddaje kliknięć elementom wewnątrz przycisku
  function onPort(e) {
    var r = port.getBoundingClientRect();
    return r.width > 0 && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }
  function openBrowser() {
    if (!window.aprsOkno) { window.open('/', '_blank'); return; }  // już jesteśmy w przeglądarce: nowa karta
    fetch('/tryb/przegladarka', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  }
  box.onclick = function (e) {
    if (onPort(e)) return openBrowser();
    // panel sam rozwija Ustawienia → Tryb pracy i odwołuje zdarzenie
    if (!window.dispatchEvent(new Event('pokaz-tryb', { cancelable: true }))) return;
    // starszy panel na serwerze tego nie umie: osobna strona wyboru, której trzeba przekazać wygląd
    var look = document.documentElement.classList;
    localStorage.setItem('wyglad', look.contains('wojsko') ? 'wojskowy' : look.contains('droid') ? 'aprsdroid' : look.contains('aprsdroid') ? 'ciemny' : look.contains('morski') ? 'morski' : look.contains('stalowy') ? 'stalowy' : look.contains('droid-jasny') ? 'aprsdroid-jasny' : 'jasny');
    location.href = '/tryb/';
  };
  bar.insertBefore(box, bar.firstChild);

  function describe(s) {
    if (s.mode === 'interfejs') {
      if (!s.ssh) return [tr('bez serwera'), tr('Nie wpisano danych serwera.')];
      var there = s.ssh.user + '@' + s.ssh.host, state = s.tunnel && s.tunnel.state;
      var link = state === 'polaczono' ? '' : state === 'laczenie' ? tr('łączę:') + ' ' : tr('brak połączenia:') + ' ';
      return [link + there, tr('Strona z panelu na {0} (port SSH {1}, port panelu {2}). Nadaje tamto radio.')
        .replace('{0}', there).replace('{1}', s.ssh.port).replace('{2}', s.ssh.panel_port)];
    }
    // adres w sieci lokalnej, a bez dostępu zdalnego sam port; napis jest osobno, bo kliknięcie go otwiera przeglądarkę
    return [s.mode === 'serwer' || s.remote ? ' · ' + tr('zdalne okna:') + ' ' + s.remote : '', (s.mode === 'serwer' ? tr('Po starcie program nie otwiera okna.') : tr('Program i okno na tym komputerze.')) + ' ' +
      tr('Zdalne okna to otwarte strony interfejsów z innych komputerów.'), s.lan && s.lan[0] || tr('port') + ' ' + s.port];
  }

  function show(s) {
    var d = describe(s), now = s.mode + '\n' + d[0] + d[2];
    box.title = d[1] + ' ' + tr('Kliknij, żeby otworzyć ustawienia trybu pracy.');
    if (now === shown) return;
    shown = now;
    name.textContent = NAMES[s.mode] || s.mode;
    info.textContent = '';
    if (d[2]) { port.textContent = d[2]; info.appendChild(port); }
    info.appendChild(document.createTextNode(d[0]));
    box.hidden = false;
    box.style.display = '';
    window.dispatchEvent(new Event('resize'));  // pasek sprawdza od nowa, czy wszystko się mieści
  }

  function ask() {
    if (document.hidden) return;
    fetch('/tryb/stan', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(show).catch(function () { /* program zamknięty: zostaje ostatni napis */ });
  }
  ask();
  setInterval(ask, 5000);
  window.addEventListener('tryb-zmieniony', ask);
}());
