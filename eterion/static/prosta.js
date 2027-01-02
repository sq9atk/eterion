'use strict';
// Prosta mapa wektorowa wbudowana w program: drogi, rzeki, jeziora, granice i nazwy miejscowości.
// Dane (mapa-prosta/*.json) są pocięte na komórki i przeliczane raz, potem kafelek to samo rysowanie linii.
var prostaLayer = (function () {
  var DIR = 'mapa-prosta/', cache = {}, index = null;
  var LIGHT = { land: '#f3f1ec', water: '#a9cfe6', country: '#8a6d9e', region: '#c3b1d0', text: '#26343a', halo: '#f3f1ec',
    road: ['#e2703a', '#e8913f', '#e5b13f', '#b9b3a4', '#ccc7bb'] };
  var DARK = { dark: true, land: '#232a2e', water: '#16405a', country: '#9b7fb0', region: '#594a68', text: '#dbe5e7', halo: '#232a2e',
    road: ['#b5643a', '#a87a34', '#968a3e', '#6d7478', '#535a5f'] };
  var ARMY = { dark: true, land: '#10160b', water: '#0c2320', country: '#6e6b5a', region: '#3d3b2d', text: '#a8a07a', halo: '#10160b',
    road: ['#484838', '#3f3f31', '#424028', '#3d3b25', '#2d2d1c'] };
  var SEA = { dark: true, land: '#0e2a3d', water: '#124a61', country: '#2f8a79', region: '#22505c', text: '#a9bfca', halo: '#0a2030',
    road: ['#5c5438', '#4e4c3b', '#3d504a', '#33526a', '#254259'] };
  var STEEL = { land: '#9ea5ab', water: '#6f9cc0', country: '#7a4f8f', region: '#7d858d', text: '#16202a', halo: '#c9ced3',
    road: ['#a9705c', '#b08a62', '#bca870', '#d3d7da', '#c0c5ca'] };

  function get(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url);
      return r.json();
    });
  }
  // Współrzędne świata Mercatora przy zoomie 0 (0..256), żeby rysowanie było samym mnożeniem
  function project(packed, k) {
    var out = new Float64Array(packed.length), x = 0, y = 0, box = [1e9, 1e9, -1e9, -1e9];
    for (var i = 0; i < packed.length; i += 2) {
      x += packed[i];
      y += packed[i + 1];
      var sin = Math.sin(y / k * Math.PI / 180);
      var X = (x / k + 180) / 360 * 256, Y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256;
      out[i] = X;
      out[i + 1] = Y;
      if (X < box[0]) box[0] = X;
      if (Y < box[1]) box[1] = Y;
      if (X > box[2]) box[2] = X;
      if (Y > box[3]) box[3] = Y;
    }
    return { p: out, box: box };
  }
  function prepare(data, k) {
    function line(c, packed) { var f = project(packed, k); f.c = c; return f; }
    return {
      r: data.r.map(function (r) { return line(r[0], r[1]); }),
      b: data.b.map(function (b) { return line(b[0], b[1]); }),
      w: data.w.map(function (w) { return line(0, w); }),
      a: data.a.map(function (rings) {
        var parts = rings.map(function (r) { return project(r, k); });
        return { rings: parts, box: parts[0].box };
      }),
      places: data.p.map(function (p) {
        var f = project([p[0], p[1]], k);
        return { x: f.p[0], y: f.p[1], rank: p[2], name: p[3] };
      }),
      labels: {}
    };
  }
  function load(name, k) {
    if (!cache[name]) {
      cache[name] = get(DIR + name + '.json').then(function (d) { return prepare(d, k); });
      cache[name].catch(function () { delete cache[name]; });
    }
    return cache[name];
  }
  function spis() {
    if (!index) {
      index = get(DIR + 'spis.json');
      index.catch(function () { index = null; });
    }
    return index;
  }
  // także sąsiednie komórki, których napisy mogą wejść na ten kafelek
  function cellsFor(info, z, x, y, size) {
    var n = Math.pow(2, z), pad = 0.25 * size;
    function lon(tx) { return tx / n * 360 - 180; }
    function lat(ty) { return Math.atan(Math.sinh(Math.PI * (1 - 2 * ty / n))) * 180 / Math.PI; }
    var names = [];
    for (var i = Math.floor((lon(x - pad) - info.w) / info.dx); i <= Math.floor((lon(x + 1 + pad) - info.w) / info.dx); i++) {
      for (var j = Math.floor((lat(y + 1 + pad) - info.s) / info.dy); j <= Math.floor((lat(y - pad) - info.s) / info.dy); j++) {
        if (info.komorki.indexOf(i + '_' + j) >= 0) names.push(i + '_' + j);
      }
    }
    return names;
  }
  // Napisy wybierane raz na zoom: ważniejsze najpierw, bez nachodzenia na siebie
  // jak w wektor.js: stopień „Detali” to dwa przybliżenia, na minus liczone najwyżej od 14
  function eff(z, detail) { return (detail < 0 ? Math.min(z, 14) : z) + 2 * detail; }
  function labels(part, z, size, detail) {
    var key = z + ' ' + size + ' ' + detail;
    if (part.labels[key]) return part.labels[key];
    var most = eff(z, detail) < 7 ? 0 : eff(z, detail) < 11 ? 1 : 2, scale = Math.pow(2, z), taken = [], out = [];
    part.places.slice().sort(function (a, b) { return a.rank - b.rank; }).forEach(function (p) {
      if (p.rank > most) return;
      var x = p.x * scale, y = p.y * scale, half = (p.name.length * 3.6 + 4) * size;
      for (var i = 0; i < taken.length; i++) {
        if (Math.abs(taken[i][0] - x) < taken[i][2] + half && Math.abs(taken[i][1] - y) < 16 * size) return;
      }
      taken.push([x, y, half]);
      out.push(p);
    });
    return (part.labels[key] = out);
  }

  function draw(ctx, parts, z, x, y, colors, size, relief, detail) {
    var scale = Math.pow(2, z), ox = x * 256, oy = y * 256, m = 6 / scale;
    var view = [ox / scale - m, oy / scale - m, (ox + 256) / scale + m, (oy + 256) / scale + m];
    function seen(f) { return f.box[2] >= view[0] && f.box[0] <= view[2] && f.box[3] >= view[1] && f.box[1] <= view[3]; }
    function trace(p) {
      var px = p[0] * scale - ox, py = p[1] * scale - oy, last = p.length - 2;
      ctx.moveTo(px, py);
      for (var i = 2; i <= last; i += 2) {
        var nx = p[i] * scale - ox, ny = p[i + 1] * scale - oy;
        if (i < last && Math.abs(nx - px) < 1 && Math.abs(ny - py) < 1) continue;  // punkty bliżej niż piksel
        ctx.lineTo(nx, ny);
        px = nx;
        py = ny;
      }
    }
    function lines(kind, cls, color, width, dash) {
      ctx.beginPath();
      parts.forEach(function (part) {
        part[kind].forEach(function (f) { if (f.c === cls && seen(f)) trace(f.p); });
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.stroke();
    }
    ctx.fillStyle = colors.land;
    ctx.fillRect(0, 0, 256, 256);
    ctx.lineJoin = ctx.lineCap = 'round';
    function lngX(lng) { return (lng + 180) / 360 * 256 * scale - ox; }
    function latY(lat) {
      var sin = Math.sin(lat * Math.PI / 180);
      return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256 * scale - oy;
    }
    relief.forEach(function (r) { if (r.img) rzezba.paint(ctx, r.img, r.name, r.info, lngX, latY, colors.dark); });
    ctx.fillStyle = colors.water;
    parts.forEach(function (part) {
      part.a.forEach(function (f) {
        if (!seen(f)) return;
        ctx.beginPath();
        f.rings.forEach(function (r) { trace(r.p); ctx.closePath(); });
        ctx.fill('evenodd');
      });
    });
    lines('w', 0, colors.water, z < 9 ? 1 : z < 13 ? 1.6 : 3);
    if (z >= 7) lines('b', 1, colors.region, 1, [5, 4]);
    lines('b', 0, colors.country, z < 8 ? 1.5 : 2.5);
    var wide = z < 7 ? 1 : z < 9 ? 1.5 : z < 11 ? 2 : z < 13 ? 3 : z < 15 ? 4.5 : 7;
    var from = [0, 0, 7, 9, 11];
    for (var c = 4; c >= 0; c--) {
      if (eff(z, detail) >= from[c]) lines('r', c, colors.road[c], c < 3 ? wide : wide * 0.7);
    }
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = colors.halo;
    ctx.fillStyle = colors.text;
    ctx.setLineDash([]);
    parts.forEach(function (part) {
      labels(part, z, size, detail).forEach(function (p) {
        var px = p.x * scale - ox, py = p.y * scale - oy;
        // napis wychodzący poza kafelek dorysowuje też sąsiad, więc zapas rośnie z długością i wielkością liter
        var half = (p.name.length * 4.5 + 4) * size;
        if (px < -half || px > 256 + half || py < -5 * size || py > 256 + 15 * size) return;
        ctx.font = (p.rank ? '' : 'bold ') + (p.rank ? (p.rank === 1 ? 12 : 11) : 13) * size + 'px "Barlow", "DejaVu Sans", sans-serif';
        ctx.strokeText(p.name, px, py);
        ctx.fillText(p.name, px, py);
      });
    });
  }

  var Layer = L.GridLayer.extend({
    createTile: function (c, done) {
      var tile = document.createElement('canvas'), pixels = this.options.pixels;
      var layer = this, colors = this.options.colors, size = this.options.size, detail = this.options.detail;
      tile.width = tile.height = pixels;
      var ctx = tile.getContext('2d');
      ctx.scale(pixels / 256, pixels / 256);
      var n = Math.pow(2, c.z), x = ((c.x % n) + n) % n;
      spis().then(function (info) {
        var names = c.z < 9 ? ['ogolna'] : cellsFor(info, c.z, x, c.y, size);
        var relief = !rzezba.on() ? [] : names.map(function (name) {
          return rzezba.load(name).promise.then(function (img) { return { img: img, name: name, info: info }; });
        });
        return Promise.all([Promise.all(names.map(function (name) { return load(name, info.k); })), Promise.all(relief)]);
      }).then(function (got) {
        if (!layer._map) return done(null, tile);  // przy szybkim klikaniu tę mapę zastąpiła już następna
        draw(ctx, got[0], c.z, x, c.y, colors, size, got[1], detail);
        done(null, tile);
      }).catch(function (e) { done(e, tile); });
      return tile;
    }
  });

  // grid: rozmiar kafelka z mapa.js
  return function (tone, size, detail, grid) {
    return new Layer({
      colors: { jasna: LIGHT, ciemna: DARK, wojskowa: ARMY, morska: SEA, stalowa: STEEL }[tone], size: size || 1, detail: detail || 0, maxZoom: 18, keepBuffer: 3, updateWhenZooming: false, tileSize: grid.tile, pixels: grid.pixels,
      attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://overturemaps.org">Overture Maps</a>'
    });
  };
}());
