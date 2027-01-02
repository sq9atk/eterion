'use strict';
// Gęstość stacji: przy dużym oddaleniu kolorowe pola z liczbą stacji zamiast setek nachodzących na siebie ikon.
// Tylko liczy, rysuje na swoim płótnie i opisuje kolory; kiedy je pokazać i gdzie położyć, wie mapa.js.
window.Gestosc = function () {
  var el = window.Pomoc.el;
  var CELL = 32;  // piksele; połowa pola to dokładnie pole z następnego przybliżenia
  var MOST = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];  // skala kończy się na okrągłej liczbie, więc rzadko się zmienia
  // Od najmniej do najwięcej stacji. Im więcej, tym mocniej pole odcina się od danej mapy, więc kolejność
  // widać też bez rozróżniania barw.
  var COLORS = {
    jasna: ['rgba(92,107,240,.38)', 'rgba(110,70,215,.45)', 'rgba(150,40,165,.52)', 'rgba(190,20,90,.60)', 'rgba(205,0,20,.64)'],
    ciemna: ['rgba(70,110,225,.42)', 'rgba(135,95,225,.52)', 'rgba(205,85,175,.60)', 'rgba(190,200,215,.62)', 'rgba(245,248,255,.68)'],
    wojskowa: ['rgba(95,115,50,.50)', 'rgba(140,140,50,.58)', 'rgba(190,150,45,.66)', 'rgba(225,135,40,.64)', 'rgba(255,120,50,.72)'],
    morska: ['rgba(40,120,190,.45)', 'rgba(30,165,175,.52)', 'rgba(80,205,150,.58)', 'rgba(225,200,90,.64)', 'rgba(255,150,80,.72)'],
    stalowa: ['rgba(86,95,106,.40)', 'rgba(69,77,89,.50)', 'rgba(55,62,73,.60)', 'rgba(38,44,54,.68)', 'rgba(21,26,35,.76)']
  };
  var canvas = el('canvas', 'gestosc'), box = el('div', 'gestosc-opis leaflet-control'), drawn = '';
  box.hidden = true;
  box.appendChild(el('b', '', Jezyk.t('Stacje w polu')));
  var steps = COLORS.jasna.map(function () {
    var step = box.appendChild(el('span'));
    step.appendChild(el('i'));
    return { node: step, color: step.firstChild, text: step.appendChild(el('span')) };
  });

  // od ilu stacji zaczyna się każdy kolor: kroki rosną wielokrotnie, bo miasta mają ich dziesiątki razy więcej niż wsie
  function limits(top) {
    var most = MOST.filter(function (n) { return n >= top; })[0] || top, from = [];
    steps.forEach(function (step, i) {
      from.push(Math.max(i ? from[i - 1] + 1 : 1, Math.round(Math.pow(most, i / steps.length))));
    });
    return from;
  }

  // points: [szerokość, długość], area: obszar do narysowania {north, west, south, east}, size: szerokość świata w pikselach. Oddaje lewy górny róg płótna.
  // Kolory są skalowane do `all` (wszystkie stacje bez filtra czasu), więc krótszy przedział daje chłodniejsze pola.
  function draw(points, area, size, tone, all) {
    var top = 0;
    function column(lon) { return Math.floor((lon + 180) / 360 * size / CELL); }
    function row(lat) {
      var sin = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
      return Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size / CELL);
    }
    var x0 = column(area.west), y0 = row(area.north), columns = column(area.east) - x0 + 1, rows = row(area.south) - y0 + 1;
    function count(list) {
      var out = {};
      list.forEach(function (p) {
        var x = column(p[1]) - x0, y = row(p[0]) - y0;
        if (x < 0 || y < 0 || x >= columns || y >= rows) return;
        var key = y * columns + x;
        out[key] = (out[key] || 0) + 1;
      });
      return out;
    }
    var counts = count(points), whole = count(all);
    Object.keys(whole).forEach(function (key) { top = Math.max(top, whole[key]); });
    var corner = [Math.atan(Math.sinh(Math.PI * (1 - 2 * y0 * CELL / size))) * 180 / Math.PI, x0 * CELL / size * 360 - 180];
    var state = [tone, size, x0, y0, columns, rows, top, JSON.stringify(counts)].join('|');
    if (state === drawn) return corner;
    drawn = state;
    var from = limits(top), colors = COLORS[tone] || COLORS.jasna, ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = columns * CELL * ratio;  // nadanie rozmiaru czyści płótno
    canvas.height = rows * CELL * ratio;
    canvas.style.width = columns * CELL + 'px';
    canvas.style.height = rows * CELL + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    Object.keys(counts).forEach(function (key) {
      var step = steps.length - 1;
      while (counts[key] < from[step]) step--;
      ctx.fillStyle = colors[step];
      ctx.fillRect(key % columns * CELL, Math.floor(key / columns) * CELL, CELL - 1, CELL - 1);
    });
    steps.forEach(function (step, i) {
      var last = i === steps.length - 1 ? top : from[i + 1] - 1;
      step.node.hidden = from[i] > top;
      step.color.style.backgroundColor = colors[i];
      step.text.textContent = from[i] + (last > from[i] ? '-' + Math.min(last, top) : '');
    });
    return corner;
  }
  return { canvas: canvas, box: box, draw: draw };
};
