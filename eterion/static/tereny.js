'use strict';
// Lasy, łąki i zabudowa pod mapą wektorową („Detale” +3). Obrazki z mapa-tereny (tools/mapa_tereny.py) mają w pikselu
// tylko rodzaj terenu; kolory zależą od kolorów mapy, więc każdy obrazek przeliczamy raz, po wczytaniu.
var tereny = (function () {
  // las, łąka i zarośla, zabudowa; pola zostają w kolorze lądu
  var COLORS = {
    jasna: ['#c3dcb4', '#dfe9cc', '#dcd3cb'],
    ciemna: ['#24402e', '#2a3a2e', '#3f4044'],
    wojskowa: ['#182a10', '#15200d', '#2a2a1a'],
    morska: ['#103a3a', '#10323b', '#1f3649'],
    stalowa: ['#749a76', '#8fac8b', '#b3b0ae']
  };
  var MOST = 30, cache = {}, order = [], tone = null;  // obrazek po przeliczeniu to ok. 2 MB pamięci
  function rgb(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); }); }
  function paintKinds(img) {
    var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'), colors = COLORS[tone].map(rgb);
    canvas.width = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);
    var data = ctx.getImageData(0, 0, img.width, img.height), d = data.data;
    for (var i = 0; i < d.length; i += 4) {
      // paleta pliku: nic (0, 0, 0), las (0, 128, 0), łąka (160, 200, 80), zabudowa (160, 160, 160)
      var c = d[i + 1] < 64 ? null : colors[d[i] < 80 ? 0 : d[i + 2] < 120 ? 1 : 2];
      if (c) {
        d[i] = c[0];
        d[i + 1] = c[1];
        d[i + 2] = c[2];
      } else d[i + 3] = 0;
    }
    ctx.putImageData(data, 0, 0);
    return canvas;
  }
  // przeliczony obrazek albo null, gdy dopiero się wczytuje; ready woła się raz, po wczytaniu
  function get(name, wanted, ready) {
    if (tone !== wanted) {
      tone = wanted;
      cache = {};
      order = [];
    }
    if (cache[name]) return cache[name].img;
    var entry = cache[name] = { img: null }, img = new Image();
    order.push(name);
    if (order.length > MOST) delete cache[order.shift()];
    img.onload = function () {
      if (cache[name] !== entry) return;  // w międzyczasie zmieniły się kolory
      entry.img = paintKinds(img);
      ready();
    };
    img.src = 'mapa-tereny/' + name + '.png';
    return null;
  }
  return { get: get };
}());
