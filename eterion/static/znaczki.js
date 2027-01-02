// Obrazek jako tekst: znaki Braille'a do zwykłego notatnika (jeden znak to 2×4 kropki, ciemne punkty to kropki)
// albo HTML, w którym punkt obrazka to dwie spacje na tle w jego odcieniu
var Znaczki = (function () {
  'use strict';
  var GAMMA = 1.6;  // o ile rozjaśnić cienie
  var COLS = 64;  // najwyżej tyle znaków w wierszu; mniejszy obrazek nie jest powiększany wszerz
  var TALL = 1.21;  // w notatniku kropki stoją w poziomie rzadziej niż w pionie, więc obrazek jest o tyle wyższy
  // bit znaku U+2800 dla kropki w kolumnie x i wierszu y jego kratki
  var DOTS = [[1, 2, 4, 64], [8, 16, 32, 128]];

  // przeskalowanie: każdy nowy punkt to średnia z pola, które zakrywa, z ułamkami na brzegach
  function shrink(dark, w, h, nw, nh) {
    var out = [], sx = w / nw, sy = h / nh, x, y, i, j, sum, wide, high;
    for (y = 0; y < nh; y++) {
      for (x = 0; x < nw; x++) {
        sum = 0;
        for (j = Math.floor(y * sy); j < h && j < (y + 1) * sy; j++) {
          high = Math.min(j + 1, (y + 1) * sy) - Math.max(j, y * sy);
          for (i = Math.floor(x * sx); i < w && i < (x + 1) * sx; i++) {
            wide = Math.min(i + 1, (x + 1) * sx) - Math.max(i, x * sx);
            sum += dark(j * w + i) * wide * high;
          }
        }
        out.push(sum / (sx * sy));
      }
    }
    return out;
  }

  // wyostrzenie: punkt odsuwa się od średniej z sąsiadów, więc kreski po pomniejszeniu nie rozmywają się
  function sharpen(a, w, h) {
    return a.map(function (v, i) {
      var x = i % w, y = (i - x) / w, sum = 0, n = 0, dx, dy;
      for (dy = -1; dy <= 1; dy++) {
        for (dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
          sum += a[i + dy * w + dx];
          n++;
        }
      }
      return Math.max(0, Math.min(1, v + 0.8 * (v - sum / n)));
    });
  }

  // szarości na kropki rozpraszaniem błędu (Floyd-Steinberg wężykiem: cały błąd zostaje, więc cienie mają szczegóły)
  function dither(a, w, h) {
    var x, y, i, step, on, rest;
    function add(dx, dy, part) {
      if (x + dx >= 0 && x + dx < w && y + dy < h) a[(y + dy) * w + x + dx] += rest * part / 16;
    }
    for (y = 0; y < h; y++) {
      step = y & 1 ? -1 : 1;
      for (x = step > 0 ? 0 : w - 1; x >= 0 && x < w; x += step) {
        i = y * w + x;
        on = a[i] >= 0.5 ? 1 : 0;
        rest = a[i] - on;
        a[i] = on;
        add(step, 0, 7);
        add(-step, 1, 3);
        add(0, 1, 5);
        add(step, 1, 1);
      }
    }
    return a;
  }

  /* shade(i): 0 albo false to biały punkt, levels - 1 (przy czarno-białym true) to czarny, jak w Pomoc.paint */
  function draw(w, h, shade, levels) {
    var top = (levels || 2) - 1, nw = Math.min(w, 2 * COLS), nh = Math.max(1, Math.round(h * nw / w * TALL)), a, x, y, dx, dy;
    function dark(p) { return shade(p) / top; }
    a = shrink(dark, w, h, nw, nh);
    if (nw < w) a = sharpen(a, nw, nh);
    // cienie w górę, bo pełne kratki zlewają się w czarną plamę; sama czerń i biel zostają, jak były
    a = dither(a.map(function (v) { return Math.pow(v, GAMMA); }), nw, nh);
    var lines = [];
    for (y = 0; y < nh; y += 4) {
      var line = '';
      for (x = 0; x < nw; x += 2) {
        var bits = 0;
        for (dx = 0; dx < 2; dx++) {
          for (dy = 0; dy < 4; dy++) {
            if (x + dx < nw && y + dy < nh && a[(y + dy) * nw + x + dx]) bits |= DOTS[dx][dy];
          }
        }
        // puste miejsce to też znak Braille'a, nie spacja: w czcionce zastępczej mają różne szerokości
        line += String.fromCharCode(0x2800 + bits);
      }
      lines.push(line);
    }
    return lines.join('\n');
  }

  // Wiersz `y` obrazka jako HTML, w pełnej rozdzielczości. Kawałek punktów w jednym odcieniu to sam znacznik
  // otwierający, np. <ac>: pierwsza litera to odcień, druga długość (a = 1 … z = 26). Spacje, czyli szerokość,
  // daje css(). Znaczników się nie zamyka: siedzą jeden w drugim, a następny <p> (wiersz) zamyka wszystkie.
  // `used` zbiera dla css(): used.tones (odcień → litera) i used.tags (nazwa → true).
  var LETTERS = 'acfgijkmnpqsv';  // z żadną z nich nie wychodzi prawdziwy znacznik HTML, jak br, em czy td

  function row(w, y, shade, levels, used) {
    var top = (levels || 2) - 1, out = '<p>', x, from, v, tone, name;
    used.tones = used.tones || {};
    used.tags = used.tags || {};
    for (x = from = 0; x < w; x++) {
      v = +shade(y * w + x);
      if (x + 1 < w && x + 1 - from < 26 && +shade(y * w + x + 1) === v) continue;
      tone = Math.round(255 - v * 255 / top);
      if (!used.tones[tone]) used.tones[tone] = LETTERS[Object.keys(used.tones).length];
      name = used.tones[tone] + String.fromCharCode(97 + x - from);
      used.tags[name] = true;
      out += '<' + name + '>';
      from = x + 1;
    }
    return out;
  }

  // wysokość wiersza jak dwie spacje czcionki o stałej szerokości, więc punkt jest kwadratem
  function css(used) {
    var tags = Object.keys(used.tags || {}), out = 'pre{font:2px/1.15 "DejaVu Sans Mono",Consolas,monospace;color:#000}pre p{margin:0}';
    function rule(list, ending, body) {
      if (list.length) out += list.join(ending + ',') + ending + '{' + body + '}';
    }
    Object.keys(used.tones || {}).forEach(function (t) {
      // 1 px pod spód zakrywa szparę między wierszami z zaokrągleń; następny wiersz rysuje się na nim
      rule(tags.filter(function (n) { return n[0] === used.tones[t]; }), '', 'padding-bottom:1px;background:rgb(' + t + ',' + t + ',' + t + ')');
    });
    'abcdefghijklmnopqrstuvwxyz'.split('').forEach(function (letter, i) {
      rule(tags.filter(function (n) { return n[1] === letter; }), '::before', 'content:"' + new Array(2 * i + 3).join(' ') + '"');
    });
    return out;
  }

  return { draw: draw, row: row, css: css };
})();
if (typeof module !== 'undefined') module.exports = Znaczki;
