'use strict';
// Kolorystyki map z gotowych obrazków: z internetu (osm) i z pliku (plik). Kolory kafelka liczą się raz, przy jego
// narysowaniu. Filtr CSS liczyłby je przy każdym odświeżeniu ekranu: bez akceleracji (komputer z radiem) to pół sekundy.
window.Kolory = (function () {
  // kroki o tych samych nazwach i wzorach co filtry CSS (Filter Effects); jasna nie zmienia nic
  var TONES = {
    osm: {
      ciemna: [['invert', 1], ['hue', 180], ['brightness', 0.95], ['contrast', 0.9], ['saturate', 0.75]],
      wojskowa: [['saturate', 0], ['invert', 0.92], ['sepia', 1], ['hue', 40], ['brightness', 0.7]],
      morska: [['saturate', 0], ['invert', 0.92], ['sepia', 1], ['hue', 165], ['saturate', 2.2], ['brightness', 0.6]],
      stalowa: [['saturate', 0.25], ['sepia', 0.18], ['hue', 170], ['brightness', 0.8]]
    },
    plik: {
      wojskowa: [['saturate', 0], ['sepia', 1], ['hue', 40], ['brightness', 0.85]],
      morska: [['saturate', 0], ['sepia', 1], ['hue', 165], ['saturate', 2.4], ['brightness', 1.1]],
      stalowa: [['saturate', 0.25], ['sepia', 0.18], ['hue', 170], ['brightness', 0.8]]
    }
  };
  function scale(k, add) { return [k, 0, 0, 0, k, 0, 0, 0, k, add]; }
  // macierz 3 na 3 i na końcu to, co dodać do każdej barwy
  var STEPS = {
    brightness: function (k) { return scale(k, 0); },
    contrast: function (k) { return scale(k, 127.5 * (1 - k)); },
    invert: function (k) { return scale(1 - 2 * k, 255 * k); },
    saturate: function (k) {
      return [0.213 + 0.787 * k, 0.715 - 0.715 * k, 0.072 - 0.072 * k, 0.213 - 0.213 * k, 0.715 + 0.285 * k, 0.072 - 0.072 * k,
        0.213 - 0.213 * k, 0.715 - 0.715 * k, 0.072 + 0.928 * k, 0];
    },
    sepia: function (k) {
      var r = 1 - k;
      return [0.393 + 0.607 * r, 0.769 - 0.769 * r, 0.189 - 0.189 * r, 0.349 - 0.349 * r, 0.686 + 0.314 * r, 0.168 - 0.168 * r,
        0.272 - 0.272 * r, 0.534 - 0.534 * r, 0.131 + 0.869 * r, 0];
    },
    hue: function (degrees) {
      var c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
      return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
        0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
        0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0];
    }
  };
  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }

  // funkcja przeliczająca kolory płótna albo null, gdy ta mapa w tej kolorystyce zostaje bez zmian
  function painter(kind, tone) {
    var steps = TONES[kind][tone];
    if (!steps) return null;
    var chain = steps.map(function (s) { return STEPS[s[0]](s[1]); });
    // kafelek ma mało różnych kolorów, więc każdy liczymy raz i pamiętamy
    var SIZE = 8192, from = new Int32Array(SIZE).fill(-1), to = new Int32Array(SIZE);
    function convert(rgb) {
      var r = rgb & 255, g = rgb >> 8 & 255, b = rgb >> 16;
      chain.forEach(function (m) {
        var x = r, y = g, z = b;
        r = clamp(m[0] * x + m[1] * y + m[2] * z + m[9]);
        g = clamp(m[3] * x + m[4] * y + m[5] * z + m[9]);
        b = clamp(m[6] * x + m[7] * y + m[8] * z + m[9]);
      });
      return r | g << 8 | b << 16;
    }
    return function (canvas) {
      var ctx = canvas.getContext('2d'), image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var pixels = new Int32Array(image.data.buffer);  // bajty od najmłodszego: czerwony, zielony, niebieski, krycie
      for (var i = 0, n = pixels.length; i < n; i++) {
        var rgb = pixels[i] & 0xffffff, at = (rgb ^ rgb >> 11) & SIZE - 1;
        if (from[at] !== rgb) { to[at] = convert(rgb); from[at] = rgb; }
        pixels[i] = pixels[i] & 0xff000000 | to[at];
      }
      ctx.putImageData(image, 0, 0);
    };
  }

  var Tiles = L.TileLayer.extend({
    createTile: function (coords, done) {
      var canvas = document.createElement('canvas'), img = new Image(), paint = this.options.paint;
      canvas.width = canvas.height = 0;  // dopóki obrazka nie ma, nie zajmuje pamięci
      img.crossOrigin = 'anonymous';  // bez tego przeglądarka nie da odczytać kolorów obrazka z innego serwera
      img.onload = function () {
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        paint(canvas);
        canvas.complete = true;  // Leaflet przy zmianie przybliżenia wyrzuca niewczytane obrazki
        done(null, canvas);
      };
      img.onerror = function (e) { done(e, canvas); };
      img.src = this.getTileUrl(coords);
      return canvas;
    }
  });

  return {
    // kafelki z internetu
    tiles: function (url, options, tone) {
      options.paint = painter('osm', tone);
      return options.paint ? new Tiles(url, options) : L.tileLayer(url, options);
    },
    // mapa z pliku rysuje płótna sama, także drugi raz, gdy dojdą napisy: kolory zmieniamy po każdym rysowaniu
    file: function (layer, tone) {
      var paint = painter('plik', tone), render = layer.renderTile;
      if (paint) layer.renderTile = function (coords, canvas, key, done) {
        return render.call(this, coords, canvas, key, function () { paint(canvas); if (done) done(); });
      };
      return layer;
    }
  };
}());
