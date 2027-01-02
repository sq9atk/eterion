'use strict';
// Ustawienia → „Tryb pracy i dostęp zdalny”. Dotyczy tego komputera, także gdy strona idzie z serwera.
(function () {
  function tr(text) { return window.Jezyk ? Jezyk.t(text) : text; }
  var $ = function (id) { return document.getElementById(id); };
  if (!$('telefon-wlacz')) return;  // strona ze starszego serwera
  function call(data, path) {
    return fetch(path || '/tryb/dostep', data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (s) { if (!r.ok) throw new Error(s.error); return s; }); });
  }
  function say(text, bad) {
    $('telefon-stan').textContent = text;
    $('telefon-stan').classList.toggle('bad', !!bad);
  }
  // Hasła program nie oddaje, więc zapisane udaje stała liczba kropek. Wejście w pole je czyści, a puste nie zmienia hasła.
  var field = $('telefon-haslo'), MASK = '********', shown = null, saved = false, standard = 0;
  function mask() { if (saved && !field.value) field.value = MASK; }
  field.onfocus = function () { if (field.value === MASK) field.value = ''; };
  field.onblur = mask;
  var lan = $('telefon-port-lan');  // tych pól nie ma strona ze starszego serwera
  function link(address) {
    var a = document.createElement('a');
    a.href = a.textContent = address;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
  }
  function ports(list) {
    var box = $('porty');
    if (!box) return;
    $('porty-ile').textContent = tr('Używane porty') + ': ' + list.length;
    box.textContent = '';
    list.forEach(function (p) {
      box.appendChild(document.createElement('dt')).textContent = tr(p[2]);
      var cell = box.appendChild(document.createElement('dd'));
      (p[3].length ? p[3] : [String(p[0])]).forEach(function (address, i) {
        if (i) cell.appendChild(document.createTextNode(', '));
        // zwykły tekst: nie strona albo nieznany adres publiczny w nawiasie
        var page = address.indexOf('http://') === 0;
        if (page && address.indexOf('[') < 0) cell.appendChild(link(address));
        else cell.appendChild(document.createElement('span')).textContent = page ? address : address + ' ' + p[1];
      });
    });
  }
  // Port ma sens tylko przy włączonym przełączniku, a dostęp ze świata tylko razem z lokalnym.
  function allow() {
    if (!lan) return;
    var home = $('telefon-wlacz').checked, world = home && $('telefon-internet').checked;
    lan.disabled = $('telefon-port-lan-domyslny').disabled = !home;
    $('telefon-internet').disabled = !home;
    $('telefon-port').disabled = $('telefon-port-domyslny').disabled = !world;
  }
  $('telefon-wlacz').onchange = $('telefon-internet').onchange = allow;
  // Podejrzane hasło (shown) nie jest nowym: zapis z nim nikogo nie wylogowuje.
  var peek = $('telefon-pokaz');
  function reveal(on) {
    if (!on && field.value === shown) field.value = '';
    if (!on) shown = null;
    field.type = on ? 'text' : 'password';
    if (peek) {
      peek.title = tr(on ? 'Ukryj hasło' : 'Pokaż hasło');
      peek.setAttribute('aria-label', peek.title);
    }
    if (!on) mask();
  }
  if (peek) peek.onclick = function () {
    if (field.type === 'text') return reveal(false);
    if (field.value !== MASK) return reveal(true);
    call(null, '/tryb/haslo').then(function (s) {
      if (!s.password) return say(tr('Tego hasła nie da się pokazać: zapisała je starsza wersja programu. Wpisz je jeszcze raz i zapisz.'), true);
      field.value = shown = s.password;
      reveal(true);
    }, failed);
  };
  function show(s) {
    saved = s.password;
    if (document.activeElement !== field) mask();
    $('telefon-wlacz').checked = s.enabled;
    $('telefon-internet').checked = s.internet;
    standard = s.default;
    $('telefon-port').value = !lan || s.internet ? s.port : standard;
    if (lan) lan.value = s.lan_port || s.port;
    allow();
    ports(s.ports);
    // publiczny adres przychodzi osobno, bo pytanie do internetu może potrwać
    if (s.enabled && s.internet) call(null, '/tryb/adres').then(function (s) { ports(s.ports); }, function () {});
    if (s.error) return say(s.error, true);
    say(!s.enabled ? tr('Wyłączony.') : s.addresses.length ? tr('Z domu:') + ' ' : tr('Włączony, ale ten komputer nie ma adresu w sieci lokalnej.'));
    s.addresses.forEach(function (address, i) {
      if (i) $('telefon-stan').appendChild(document.createTextNode(' ' + tr('albo') + ' '));
      $('telefon-stan').appendChild(link(address));
    });
    if (s.enabled && s.internet && s.addresses.length) {  // na routerze: ten port na adres tego komputera w sieci
      var host = s.addresses[0].replace(/^\w+:\/\//, '').replace(/[:\/].*$/, '');
      $('telefon-stan').appendChild(document.createElement('br'));
      $('telefon-stan').appendChild(document.createTextNode(tr('Z internetu: przekieruj na routerze port {0} na {1}').replace('{0}', s.port).replace('{1}', host + ':' + s.port)));
    }
  }
  var section = field.closest('details');
  function failed(e) { say(e.message || tr('Program nie odpowiada.'), true); }
  function store() {
    var password = field.value === MASK || field.value === shown ? '' : field.value;
    var data = { enabled: $('telefon-wlacz').checked, internet: $('telefon-internet').checked, port: Number($('telefon-port').value), password: password };
    if (lan) {  // program zna port główny i dodatkowy, tylko lokalny: ten jest potrzebny, gdy oba wejścia mają różne porty
      var home = Number(lan.value) || standard;
      if (!data.internet) data.port = home;
      data.lan_port = home === (data.port || standard) ? 0 : home;
    }
    return call(data).then(function (s) { field.value = ''; field.blur(); saved = s.password; reveal(false); show(s); });
  }
  // zmienione pola czekają na „Zapisz” na dole sekcji; strona ze starszego serwera ma tu sam przycisk
  if (window.Pomoc && Pomoc.task) [$('telefon-wlacz'), $('telefon-internet'), $('telefon-port'), lan, field].forEach(function (input) {
    if (input) ['input', 'change'].forEach(function (kind) { input.addEventListener(kind, function () { Pomoc.task(field, 'dostep', store); }); });
  });
  else $('telefon-zapisz').onclick = function () { store().then(null, failed); };
  [field, $('telefon-port'), lan].forEach(function (input) {
    if (input) input.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('telefon-zapisz').click(); } };
  });
  [$('telefon-port'), lan].forEach(function (input) {
    if (input) $(input.id + '-domyslny').onclick = function () {
      input.value = standard || '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      $('telefon-zapisz').click();
    };
  });
  // niezapisane zmiany zostają po zwinięciu sekcji
  section.addEventListener('toggle', function () { if (this.open && !this.classList.contains('zmienione')) call().then(show, failed); });
}());
