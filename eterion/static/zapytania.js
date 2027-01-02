/* Okienko zapytań APRS: przyciski i odpowiedzi, które przyszły po zapytaniu. */
window.Zapytania = function (app) {
  var GENERAL = [
    ['APRS', Jezyk.t('Kto tu jest?'), Jezyk.t('Wszystkie stacje w zasięgu odpowiadają pozycją')],
    ['IGATE', Jezyk.t('Gdzie są bramki internetowe?'), Jezyk.t('Bramki (iGate) podają, ile przekazują')],
    ['WX', Jezyk.t('Jaka pogoda?'), Jezyk.t('Stacje pogodowe nadają raport')]
  ];
  var DIRECTED = [
    ['APRSP', Jezyk.t('Gdzie jesteś?'), Jezyk.t('Prośba o pozycję')],
    ['APRSS', Jezyk.t('Jaki masz status?'), Jezyk.t('Prośba o status')],
    ['APRSD', Jezyk.t('Kogo słyszysz?'), Jezyk.t('Stacje odbierane bezpośrednio')],
    ['APRSH', Jezyk.t('Czy słyszysz…?'), Jezyk.t('Czy słyszy stację wpisaną wyżej i kiedy')],
    ['APRSM', Jezyk.t('Masz dla mnie depesze?'), Jezyk.t('Nada ponownie te, których nie potwierdziłem')],
    ['APRSO', Jezyk.t('Jakie masz obiekty?'), Jezyk.t('Obiekty nadawane przez tę stację')],
    ['APRST', Jezyk.t('Jaką drogą mnie słyszysz?'), Jezyk.t('Trasa ramki od Ciebie do tej stacji (to samo co ?PING?)')]
  ];
  var LISTEN = 300, LIMIT = 50;  // ile sekund po zapytaniu zbieramy odpowiedzi i ile ich trzymamy
  function $(id) { return document.getElementById(id); }
  var el = app.el, asked = Object.create(null), target = '', sending = false;

  function info(f) { return f.raw.slice(f.raw.indexOf(':') + 1); }

  // Czy odebrana ramka może być odpowiedzią. Zwykłe beacony też tu trafią, bo niczym się nie różnią.
  function answers(f, to, codes) {
    var call = app.config().call;
    if (f.source === 'nadane' || f.sender === call) return false;
    if (to) return (f.sender === to || f.name === to) && (f.kind !== 'wiadomosc' || (f.to === call && !!f.text));
    if (f.source !== 'radio' && app.config().direwolf.enabled) return false;  // bez radia odpowiedź może przyjść tylko z sieci
    if (codes.APRS && ['pozycja', 'status', 'obiekt', 'pogoda'].indexOf(f.kind) >= 0) return true;
    if (codes.IGATE && info(f).charAt(0) === '<') return true;
    return !!codes.WX && (f.kind === 'pogoda' || !!f.weather);
  }

  function frame(f) {
    if (!app.config()) return;
    var now = Date.now() / 1000;
    Object.keys(asked).forEach(function (to) {
      var q = asked[to], codes = {}, open = false;
      Object.keys(q.codes).forEach(function (c) { if (now - q.codes[c] < LISTEN) codes[c] = open = true; });
      if (!open || !answers(f, to, codes)) return;
      q.list.unshift(f);
      q.list.length = Math.min(q.list.length, LIMIT);
      if (to === target && !$('query-dialog').hidden) drawAnswers();
    });
  }

  function drawAnswers() {
    var q = asked[target], list = $('query-answers');
    list.textContent = '';
    $('query-answers-title').textContent = !q ? '' : q.list.length ?
      (target ? Jezyk.t('Od {0} po zapytaniu (najnowsze u góry)').replace('{0}', target) : Jezyk.t('Odebrane po zapytaniu (najnowsze u góry)')) :
      Jezyk.t('Czekam na odpowiedź, do 5 minut…');
    (q ? q.list : []).forEach(function (f) {
      var li = list.appendChild(el('li'));
      li.appendChild(el('b', '', app.clock(f.ts) + '  ' + f.name));
      li.appendChild(el('div', '', f.kind === 'wiadomosc' ? f.text : info(f)));
    });
  }

  function redraw() {
    var c = app.config();
    if (!c || $('query-dialog').hidden) return;
    var radio = c.direwolf.enabled;
    var note = !c.transmit ? Jezyk.t('Nadawanie jest wyłączone w Ustawieniach, więc o nic nie można zapytać.') :
      !radio && !target ? Jezyk.t('Pytanie pójdzie tylko przez internet, gdzie odpowiada na nie mało która stacja. Można je powtórzyć po 5 minutach.') :
      !target ? Jezyk.t('Pytanie do wszystkich. Odpowiada wiele stacji naraz, więc każde wymaga drugiego kliknięcia i można je powtórzyć po 5 minutach.') : '';
    $('query-note').textContent = note;
    $('query-digi-row').hidden = !!target || !radio;
    var off = !c.transmit || sending;
    Array.prototype.forEach.call($('query-buttons').children, function (b) { b.disabled = off; });
  }

  function send(code) {
    sending = true;
    redraw();
    var to = target;
    $('query-status').textContent = Jezyk.t('Wysyłam…');
    app.api('/api/query', { code: code, to: to || null, heard: $('query-heard').value.trim(), digi: !to && $('query-digi').checked })
      .then(function (r) {
        var q = asked[to] || (asked[to] = { codes: {}, list: [] });
        q.codes[code] = Date.now() / 1000;
        $('query-status').textContent = Jezyk.t('Wysłano') + ' ' + r.info.replace(/^:.{9}:/, '');
        drawAnswers();
        toTop();  // odpowiedzi są nad przyciskami
      }, function (e) { $('query-status').textContent = e.message; toTop(); })
      .then(function () { sending = false; redraw(); });
  }

  function button(q, confirm) {
    var b = el('button'), label = q[1], timer = 0;
    b.type = 'button';
    var title = b.appendChild(el('b', '', label));
    b.appendChild(el('small', '', q[2] + ' · ?' + q[0] + (confirm ? '?' : '')));
    function reset() { clearTimeout(timer); timer = 0; title.textContent = label; b.classList.remove('armed'); }
    b.onclick = function () {
      if (!confirm) { send(q[0]); return; }
      if (timer) { reset(); send(q[0]); return; }
      title.textContent = Jezyk.t('Na pewno zapytać wszystkich?');
      b.classList.add('armed');
      timer = setTimeout(reset, 4000);
    };
    return b;
  }

  function open(name) {
    if (!app.config()) return;
    target = name || '';
    $('query-title').textContent = target ? Jezyk.t('Zapytaj {0}').replace('{0}', target) : Jezyk.t('Odpytaj');
    $('query-digi-row').hidden = !!target;
    $('query-heard-row').hidden = !target;
    if (!$('query-heard').value) $('query-heard').value = app.config().call || '';
    $('query-status').textContent = '';
    var box = $('query-buttons');
    box.textContent = '';
    (target ? DIRECTED : GENERAL).forEach(function (q) { box.appendChild(button(q, !target)); });
    $('query-dialog').hidden = false;
    drawAnswers();
    redraw();
    $('query-close').focus();
    toTop();  // przycisk jest na dole, a czyta się od góry
  }

  function toTop() { $('query-dialog').querySelector('.wnetrze').scrollTop = 0; }
  function close() { $('query-dialog').hidden = true; }
  $('query-close').onclick = close;
  Pomoc.onEscape(4, function () { return !$('query-dialog').hidden; }, close);
  $('ask-air').onclick = function () { open(''); };

  return { open: open, frame: frame, redraw: redraw, target: function () { return $('query-dialog').hidden ? null : target; } };
};
