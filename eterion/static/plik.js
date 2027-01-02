'use strict';
// „Dokładna, z pliku”: biblioteka rysuje wszystkie drogi jednym kolorem, prawie takim jak ląd, i cienko aż do bliska,
// więc z daleka widać było mniej niż na mapie prostej. Tu drogi dostają własne kolory i grubości, a napisy kontrast.
var wyraznaMapa = (function () {
  var LIGHT = { text: '#26343a', halo: '#f3f1ec', highway: '#d3977a', major_road: '#cdae6b', minor_road: '#aaa497', path: '#bab4a6' };
  var DARK = { text: '#d3dde0', halo: '#1f1f1f', highway: '#6e584c', major_road: '#665d45', minor_road: '#4a5055', path: '#3c4246' };  // drogi przygaszone: mają być tłem dla stacji
  // [przybliżenie, grubość w pikselach]; poniżej pierwszego progu drogi nie ma
  var ROADS = [
    ['path', [[14, 0.6], [18, 3]]],
    ['minor_road', [[11, 0.5], [13, 1.2], [15, 3], [18, 9]]],
    ['major_road', [[7, 0.8], [11, 2], [14, 4], [18, 12]]],
    ['highway', [[4, 1], [8, 2], [11, 3], [14, 5], [18, 15]]]
  ];
  function widthAt(steps, z) {
    if (z < steps[0][0]) return 0;
    for (var i = 1; i < steps.length; i++) {
      var a = steps[i - 1], b = steps[i];
      if (z < b[0]) return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]);
    }
    return steps[steps.length - 1][1];
  }
  // reguła biblioteki, która rysuje któryś z tych rodzajów dróg (tory, pasy lotniska i mola zostają jej)
  function plainRoad(rule) {
    return rule.dataLayer === 'roads' && ROADS.some(function (road) {
      return rule.filter(14, { props: { kind: road[0], kind_detail: '' } });
    });
  }
  function road(kind, steps, color) {
    return {
      dataLayer: 'roads', minzoom: steps[0][0],
      symbolizer: new protomapsL.LineSymbolizer({ color: color, width: function (z) { return widthAt(steps, z); } }),
      filter: function (z, f) { return f.props.kind === kind; }
    };
  }
  function recolor(symbolizer, colors) {
    if (!symbolizer) return;
    if (symbolizer.fill) symbolizer.fill.str = colors.text;
    if (symbolizer.stroke) symbolizer.stroke.str = colors.halo;
    (symbolizer.list || []).forEach(function (s) { recolor(s, colors); });
  }
  return function (layer, dark) {
    var colors = dark ? DARK : LIGHT;
    var rules = layer.paintRules.filter(function (rule) { return !plainRoad(rule); });
    var at = 0;
    while (at < rules.length && rules[at].dataLayer !== 'boundaries') at++;  // drogi pod granicami
    Array.prototype.splice.apply(rules, [at, 0].concat(ROADS.map(function (r) { return road(r[0], r[1], colors[r[0]]); })));
    layer.paintRules = rules;
    // tarcze z numerami dróg mają własne kolory; nazwy miejsc i ulic bierzemy z palety
    layer.labelRules.forEach(function (rule) { if (rule.dataLayer === 'roads' || rule.dataLayer === 'places') recolor(rule.symbolizer, colors); });
  };
}());
