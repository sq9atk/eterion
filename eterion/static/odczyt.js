'use strict';
// Odczyt na górze mapy: lokator i współrzędne miejsca pod myszką. Klik w mapę zatrzymuje go w tym miejscu, żeby dało się
// dojechać do paska i skopiować; następny klik albo Esc puszcza. Pasek („box”) wkłada na mapę mapa.js.
// W telefonie myszki nie ma: odczyt pokazuje stale środek mapy, zaznaczony celownikiem.
// Co na nim jest, wybiera lista w Ustawieniach → „Mapa - opcje” (klucz „odczyt”), a całość włącza „Pokazuj współrzędne
// na górze mapy” (klucz „odczyt-widac”). „fitted” woła się, gdy pasek mógł zmienić rozmiar.
window.Odczyt = function (map, locator, fitted) {
  var $ = Pomoc.$, el = Pomoc.el, box = el('div', 'odczyt leaflet-control'), held = false, next = null;
  box.hidden = true;
  var qth = box.appendChild(el('span', 'qth')), pairs = [];
  for (var i = 0; i < 5; i++) pairs.push(part(qth, Jezyk.t('Kopiuj lokator do tego miejsca'), i));
  var decimal = part(box, Jezyk.t('Kopiuj współrzędne dziesiętne')), marine = part(box, Jezyk.t('Kopiuj stopnie i minuty'));
  var kinds = [qth, decimal, marine], any = true;
  // w pamięci jest po jednej cyfrze 0 albo 1 na rodzaj: dawniej dało się wybrać kilka naraz i wtedy liczy się pierwszy
  var which = $('odczyt-co'), saved = localStorage.getItem('odczyt');
  which.value = /^[01]{3}$/.test(saved) ? Math.max(0, saved.indexOf('1')) : 0;
  which.onchange = function () {
    Pomoc.later(this, 'odczyt', ['100', '010', '001'][this.value]);
    choose();
  };
  var master = $('odczyt-widac');
  master.checked = localStorage.getItem('odczyt-widac') !== '0';
  master.onchange = function () { Pomoc.later(this, 'odczyt-widac', this.checked ? '1' : '0'); choose(); };
  var target = null, waiting = false;
  if (Pomoc.phone()) {
    target = Odczyt.target();
    map.on('move', centre);
    map.on('moveend', centre);
    ['resize', 'load'].forEach(function (type) { window.addEventListener(type, function () { requestAnimationFrame(fitted); }); });  // „load”: są już czcionki
  }
  map.on('click', function (e) {
    if (!any || target) return;
    hold(!held);
    show(e.latlng);
  });
  choose();

  function centre() {  // najwyżej raz na klatkę
    if (waiting || !any) return;
    waiting = true;
    requestAnimationFrame(function () {
      var fresh = box.hidden;
      waiting = false;
      if (!any) return;
      show(map.getCenter());
      if (fresh) fitted();
    });
  }

  function choose() {
    kinds.forEach(function (k, i) { k.hidden = i !== +which.value; });
    which.disabled = !master.checked;
    any = master.checked;
    if (!any) hold(false);
    box.hidden = !any || !decimal.textContent;  // pusty, dopóki myszka nie była nad mapą
    if (!target) return;
    target.hidden = !master.checked;
    centre();
    fitted();
  }

  function part(parent, title, pair) {
    var b = parent.appendChild(el('span', 'kopia'));
    b.title = title;
    b.onclick = function () {
      var marked = window.getSelection();
      if (String(marked) && box.contains(marked.anchorNode)) return;  // ktoś zaznacza myszą tekst paska
      var parts = pair === undefined ? [b] : pairs.slice(0, pair + 1);
      if (Pomoc.copy(parts.map(function (p) { return p.textContent; }).join(''))) flash(parts);
    };
    return b;
  }
  function flash(parts) {
    parts.forEach(function (p) { p.classList.add('gotowe'); });
    setTimeout(function () { parts.forEach(function (p) { p.classList.remove('gotowe'); }); }, 700);
  }

  function show(at) {
    var p = at.wrap(), name = locator(p.lat, p.lng, 4);
    pairs.forEach(function (b, i) { b.textContent = name.substr(2 * i, 2); });
    decimal.textContent = p.lat.toFixed(5) + ', ' + p.lng.toFixed(5);
    marine.textContent = Odczyt.minutes(p.lat, 2, 'NS', 3) + ' ' + Odczyt.minutes(p.lng, 3, 'EW', 3);
    box.hidden = false;
  }
  function hold(on) {
    held = on;
    box.classList.toggle('stoi', on);
  }
  Pomoc.onEscape(0, function () { return held; }, function () { hold(false); });

  return {
    box: box,
    target: target,  // celownik na środek mapy, tylko w telefonie
    // ruch myszy nad mapą; najwyżej raz na klatkę, a przy przeciąganiu wcale
    move: function (e, toLatLng) {
      if (target || !any || held || e.buttons || box.contains(e.target)) return;
      if (!next) requestAnimationFrame(function () {
        var at = next();
        next = null;
        if (at && any && !held) show(at);
      });
      next = function () { return toLatLng(e); };
    }
  };
};
// celownik na środek mapy: dużej i mapek, na których wskazuje się miejsce (spot w mapa.js)
window.Odczyt.target = function () {
  var target = Pomoc.el('div', 'celownik leaflet-left');  // leaflet-left: kolory kresek takie jak w podziałce
  target.innerHTML = '<svg viewBox="0 0 40 40" aria-hidden="true"><path class="obwodka" d="M20 1v13M20 26v13M1 20h13M26 20h13M20 19.500v1"/><path d="M20 1v13M20 26v13M1 20h13M26 20h13M20 19.500v1"/></svg>';
  return target;
};
// stopnie i minuty z ułamkiem, jak na mapach morskich i w APRS: 50°18.074'N; bez „places” same stopnie. Także dla siatki w mapa.js
window.Odczyt.minutes = function (value, digits, letters, places) {
  var unit = places ? Math.pow(10, places) : 1 / 60, degree = Math.round(60 * unit), all = Math.round(Math.abs(value) * degree);
  var rest = places ? (all % degree / unit).toFixed(places) : '';
  return ('00' + Math.floor(all / degree)).slice(-digits) + '°' + (rest && (rest.length < places + 3 ? '0' : '') + rest + "'") + letters.charAt(value < 0 ? 1 : 0);
};
