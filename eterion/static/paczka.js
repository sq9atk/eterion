// ZIP bez kompresji, bez bibliotek: pliki [nazwa, napis (pójdzie jako UTF-8) albo bajty]
var Paczka = (function () {
  'use strict';
  var table = [];

  function crc(bytes) {
    var c, i, k;
    for (i = table.length; i < 256; i++) {
      for (c = i, k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c;
    }
    for (c = -1, i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }

  function zip(files, when) {
    var parts = [], list = [], offset = 0, size = 0;
    var time = when.getHours() << 11 | when.getMinutes() << 5 | when.getSeconds() >> 1;
    var date = when.getFullYear() - 1980 << 9 | when.getMonth() + 1 << 5 | when.getDate();
    function record(fields, name) {  // pola: [wartość, ile bajtów], od najmłodszego
      var out = [];
      fields.forEach(function (f) { for (var i = 0, v = f[0]; i < f[1]; i++, v >>>= 8) out.push(v & 255); });
      return [new Uint8Array(out), name];
    }
    files.forEach(function (file) {
      var text = new TextEncoder(), name = text.encode(file[0]), body = typeof file[1] === 'string' ? text.encode(file[1]) : file[1];
      // wspólne dla nagłówka pliku i spisu: wersja, znacznik UTF-8, bez kompresji, czas, suma, rozmiary, długość nazwy
      var common = [[20, 2], [0x800, 2], [0, 2], [time, 2], [date, 2], [crc(body), 4], [body.length, 4], [body.length, 4], [name.length, 2], [0, 2]];
      var head = record([[0x04034b50, 4]].concat(common), name).concat(body);
      var entry = record([[0x02014b50, 4], [20, 2]].concat(common, [[0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), name);
      parts = parts.concat(head);
      list = list.concat(entry);
      offset += head[0].length + name.length + body.length;
      size += entry[0].length + name.length;
    });
    var end = record([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2]], new Uint8Array(0));
    return new Blob(parts.concat(list, end), { type: 'application/zip' });
  }

  return { zip: zip };
})();
if (typeof module !== 'undefined') module.exports = Paczka;
