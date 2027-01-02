// Wybór ikony APRS: obie tablice symboli z polskimi nazwami i nakładką (cyfra albo litera na ikonie z tablicy dodatkowej).
// Na liście są tylko symbole z własnym rysunkiem; bez „|” i „~”, zastrzeżonych do sterowania TNC.
var Ikony = (function () {
  'use strict';
  var el = Pomoc.el, symbol = Pomoc.symbol;
  var BASIC = {
    '!': Jezyk.t('Policja'), '#': Jezyk.t('Digi'), '$': Jezyk.t('Telefon'), '%': Jezyk.t('DX cluster'), '&': Jezyk.t('Bramka KF'), "'": Jezyk.t('Mały samolot'), '(': Jezyk.t('Ruchoma stacja satelitarna'),
    ')': Jezyk.t('Wózek inwalidzki'), '*': Jezyk.t('Skuter śnieżny'), '+': Jezyk.t('Czerwony Krzyż'), ',': Jezyk.t('Skauci'), '-': Jezyk.t('Dom'), '.': Jezyk.t('Znak X'), '/': Jezyk.t('Czerwona kropka'),
    '0': Jezyk.t('Numer 0'), '1': Jezyk.t('Numer 1'), '2': Jezyk.t('Numer 2'), '3': Jezyk.t('Numer 3'), '4': Jezyk.t('Numer 4'), '5': Jezyk.t('Numer 5'), '6': Jezyk.t('Numer 6'), '7': Jezyk.t('Numer 7'),
    '8': Jezyk.t('Numer 8'), '9': Jezyk.t('Numer 9'), ':': Jezyk.t('Pożar'), ';': Jezyk.t('Kemping'), '<': Jezyk.t('Motocykl'), '=': Jezyk.t('Pociąg'), '>': Jezyk.t('Samochód'), '?': Jezyk.t('Serwer plików'),
    '@': Jezyk.t('Prognoza huraganu'), A: Jezyk.t('Punkt pomocy'), B: Jezyk.t('BBS'), C: Jezyk.t('Kajak'), E: Jezyk.t('Oko'), F: Jezyk.t('Traktor'), G: Jezyk.t('Siatka lokatorów'), H: Jezyk.t('Hotel'),
    I: Jezyk.t('Sieć TCP/IP'), K: Jezyk.t('Szkoła'), L: Jezyk.t('Komputer'), M: Jezyk.t('Mac'), N: Jezyk.t('Stacja NTS'), O: Jezyk.t('Balon'), P: Jezyk.t('Radiowóz'), Q: Jezyk.t('Okręgi'), R: Jezyk.t('Kamper'),
    S: Jezyk.t('Prom kosmiczny'), T: Jezyk.t('SSTV'), U: Jezyk.t('Autobus'), V: Jezyk.t('Telewizja ATV'), W: Jezyk.t('Służba pogodowa'), X: Jezyk.t('Śmigłowiec'), Y: Jezyk.t('Żaglówka'), Z: Jezyk.t('Windows'),
    '[': Jezyk.t('Pieszy'), '\\': Jezyk.t('Namierzanie (DF)'), ']': Jezyk.t('Poczta'), '^': Jezyk.t('Duży samolot'), _: Jezyk.t('Stacja pogodowa'), '`': Jezyk.t('Antena satelitarna'),
    a: Jezyk.t('Karetka'), b: Jezyk.t('Rower'), c: Jezyk.t('Punkt dowodzenia'), d: Jezyk.t('Remiza'), e: Jezyk.t('Koń'), f: Jezyk.t('Wóz strażacki'), g: Jezyk.t('Lotnia, szybowiec'), h: Jezyk.t('Szpital'),
    i: Jezyk.t('Wyspa (IOTA)'), j: Jezyk.t('Jeep'), k: Jezyk.t('Pickup'), l: Jezyk.t('Laptop'), m: Jezyk.t('Mic-E'), n: Jezyk.t('Węzeł'), o: Jezyk.t('Centrum kryzysowe'), p: Jezyk.t('Pies'),
    q: Jezyk.t('Kwadrat lokatora'), r: Jezyk.t('Maszt z anteną'), s: Jezyk.t('Statek'), t: Jezyk.t('Postój ciężarówek'), u: Jezyk.t('Ciężarówka'), v: Jezyk.t('Furgonetka'), w: Jezyk.t('Wodociągi'),
    x: Jezyk.t('X (Unix)'), y: Jezyk.t('Dom z anteną Yagi'), z: Jezyk.t('Schronienie')
  };
  var EXTRA = {
    '!': Jezyk.t('Zagrożenie'), '#': Jezyk.t('Digi'), '$': Jezyk.t('Bank, bankomat'), '&': Jezyk.t('Bramka'), "'": Jezyk.t('Miejsce wypadku'), '(': Jezyk.t('Chmury'), ')': Jezyk.t('Firenet'),
    '*': Jezyk.t('Śnieg'), '+': Jezyk.t('Kościół'), ',': Jezyk.t('Skautki'), '-': Jezyk.t('Dom z anteną KF'), '.': Jezyk.t('Pozycja nieznana'), '/': Jezyk.t('Punkt docelowy'), '0': Jezyk.t('Kółko (EchoLink, IRLP)'),
    '9': Jezyk.t('Stacja paliw'), ':': Jezyk.t('Grad'), ';': Jezyk.t('Park, piknik'), '<': Jezyk.t('Ostrzeżenie (flaga)'), '>': Jezyk.t('Samochód'), '?': Jezyk.t('Informacja'), '@': Jezyk.t('Huragan'),
    A: Jezyk.t('Kwadrat'), B: Jezyk.t('Zamieć'), C: Jezyk.t('Straż przybrzeżna'), D: Jezyk.t('Mżawka'), E: Jezyk.t('Dym'), F: Jezyk.t('Marznący deszcz'), G: Jezyk.t('Przelotny śnieg'), H: Jezyk.t('Zamglenie'),
    I: Jezyk.t('Przelotny deszcz'), J: Jezyk.t('Błyskawica'), K: Jezyk.t('Kenwood'), L: Jezyk.t('Latarnia morska'), N: Jezyk.t('Boja'), O: Jezyk.t('Rakieta'), P: Jezyk.t('Parking'),
    Q: Jezyk.t('Trzęsienie ziemi'), R: Jezyk.t('Restauracja'), S: Jezyk.t('Satelita'), T: Jezyk.t('Burza'), U: Jezyk.t('Słońce'), V: Jezyk.t('Beacon VORTAC'), W: Jezyk.t('Służba pogodowa'),
    X: Jezyk.t('Apteka'), '[': Jezyk.t('Chmura stropowa'), '^': Jezyk.t('Samolot'), _: Jezyk.t('Stacja pogodowa'), '`': Jezyk.t('Deszcz'), a: Jezyk.t('Romb (ARES)'), b: Jezyk.t('Pył, piasek'),
    c: Jezyk.t('Obrona cywilna'), d: Jezyk.t('Spot DX'), e: Jezyk.t('Deszcz ze śniegiem'), f: Jezyk.t('Lej kondensacyjny'), g: Jezyk.t('Ostrzeżenie o wichurze'), h: Jezyk.t('Sklep'),
    i: Jezyk.t('Ciekawe miejsce'), j: Jezyk.t('Roboty'), k: Jezyk.t('SUV'), m: Jezyk.t('Tablica z liczbą'), n: Jezyk.t('Trójkąt'), o: Jezyk.t('Małe kółko'), p: Jezyk.t('Częściowe zachmurzenie'),
    r: Jezyk.t('Toalety'), s: Jezyk.t('Statek z góry'), t: Jezyk.t('Tornado'), u: Jezyk.t('Ciężarówka'), v: Jezyk.t('Furgonetka'), w: Jezyk.t('Powódź'), y: Jezyk.t('Skywarn'), z: Jezyk.t('Schronienie'), '{': Jezyk.t('Mgła')
  };

  // list: miejsce na ikony, now: podgląd wybranej, picked: co zrobić po kliknięciu ikony albo zmianie nakładki
  function picker(list, now, picked) {
    var value = '', overlay = null, buttons = [];
    function paint(b, table) {
      var code = table + b.dataset.symbol[1];
      b.dataset.symbol = code;
      b.title = (table === '/' ? BASIC : EXTRA)[code[1]] + ' (' + code + ')';
      b.textContent = '';
      b.appendChild(symbol(code));
    }
    function table() { return overlay.value || '\\'; }
    function repaint() {
      buttons.forEach(function (b) { if (b.dataset.symbol[0] !== '/') paint(b, table()); });
    }
    function mark() {
      now.textContent = '';
      now.appendChild(symbol(value));
      buttons.forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.symbol === value); });
    }
    function group(names, first) {
      var box = el('div', 'icons');
      // po kodach znaków, bo klucze-cyfry obiekt podaje przed innymi
      Object.keys(names).sort().forEach(function (ch) {
        var b = el('button');
        b.type = 'button';
        b.dataset.symbol = first + ch;
        paint(b, first);
        buttons.push(b);
        box.appendChild(b);
      });
      list.appendChild(box);
    }
    function sync() {
      if (!overlay) return;
      overlay.value = /[0-9A-Z]/.test(value[0]) ? value[0] : '';
      repaint();
    }
    function set(code) {
      value = code;
      mark();
      if (picked) picked(code);
    }
    function build() {
      if (overlay) return;
      list.appendChild(el('p', 'caption', Jezyk.t('Podstawowe')));
      group(BASIC, '/');
      var head = el('div', 'extra'), label = el('label', 'overlay', Jezyk.t('Nakładka (0-9,A-Z)'));
      overlay = el('input');
      overlay.maxLength = 1;
      overlay.autocomplete = 'off';
      overlay.placeholder = Jezyk.t('brak');
      label.appendChild(overlay);
      head.appendChild(el('p', 'caption', Jezyk.t('Dodatkowe')));
      head.appendChild(label);
      list.appendChild(head);
      group(EXTRA, '\\');
      overlay.oninput = function () {
        overlay.value = overlay.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
        repaint();
        if (value[0] === '/') mark(); else set(table() + value[1]);
      };
      list.onclick = function (e) {
        var b = e.target.closest('button');
        if (b) set(b.dataset.symbol);
      };
      sync();
      mark();
    }
    return {
      build: build,
      show: function (code) { value = code; sync(); mark(); }
    };
  }

  // Wybór jest wszędzie w tym samym osobnym okienku; każde miejsce ma w nim swoją listę z własnym zaznaczeniem i nakładką.
  // button: otwiera okienko; now i picked jak w picker
  function inDialog(button, now, picked) {
    var $ = Pomoc.$, veil = $('symbols-dialog'), list = $('symbols-lists').appendChild(el('div', 'symbols'));
    var icons = picker(list, now, picked);
    list.hidden = true;
    function close() { veil.hidden = list.hidden = true; }
    button.onclick = function () {
      icons.build();
      veil.hidden = list.hidden = false;
    };
    // wybrana ikona zamyka okienko; wpisywanie nakładki go nie zamyka
    list.addEventListener('click', function (e) { if (e.target.closest('button')) close(); });
    $('symbols-close').addEventListener('click', close);
    Pomoc.onEscape(5, function () { return !list.hidden; }, close);
    return icons;
  }

  return { inDialog: inDialog };
})();
