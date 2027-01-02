import base64
import gzip
import http.client
import json
import os
import shutil
import tempfile
import time
import threading
import unittest
import urllib.parse
from unittest import mock

from eterion import config, mapget
from eterion.ax25 import Frame
from eterion.core import Engine
from eterion.store import Store
from eterion.web import Server

BOX = ((14.0, 49.0), (24.0, 49.0), (24.0, 55.0), (14.0, 55.0))


def tiny_map(maxzoom=8):
    """Mapa, w której treść kafelka to jego numer. Kafelki 100-140 są wspólne."""
    entries, data = [], b''
    for t in range(((1 << (2 * maxzoom + 2)) - 1) // 3):
        if 100 < t <= 140:
            entries[-1] = entries[-1][:3] + (t - 99,)
            continue
        body = str(t).encode()
        entries.append((t, len(data), len(body), 1))
        data += body
    leaves, root = b'', []
    for i in range(0, len(entries), 2000):
        leaf = mapget.write_directory(entries[i:i + 2000])
        root.append((entries[i][0], len(leaves), len(leaf), 0))
        leaves += leaf
    root, meta = mapget.write_directory(root), gzip.compress(b'{}')
    a = 127 + len(root)
    b = a + len(meta)
    c = b + len(leaves)
    return mapget.HEADER.pack(b'PMTiles', 3, 127, len(root), a, len(meta), b, len(leaves), c, len(data),
                              0, 0, 0, 1, 2, 2, 1, 0, maxzoom, 0, 0, 0, 0, 0, 0, 0) + root + meta + leaves + data


def tile(blob, wanted):
    h = mapget.HEADER.unpack(blob[:127])
    directory = mapget.read_directory(blob[h[2]:h[2] + h[3]])
    while True:
        e = [e for e in directory if e[0] <= wanted][-1]
        if e[3]:
            return blob[h[8] + e[1]:h[8] + e[1] + e[2]] if wanted < e[0] + e[3] else None
        directory = mapget.read_directory(blob[h[6] + e[1]:h[6] + e[1] + e[2]])


class Web(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir)
        self.map = os.path.join(self.dir, 'mapa.pmtiles')
        self.engine = Engine(Store(':memory:'), config.validate({'show_saved': True}), os.path.join(self.dir, 'u.json'))
        self.server = Server(('127.0.0.1', 0), self.engine, self.map)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ask(self, method, path, body=None, **headers):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        self.addCleanup(c.close)
        c.request(method, path, body, dict((k.replace('_', '-'), v) for k, v in headers.items()))
        r = c.getresponse()
        return r.status, r.read()

    def test_obrazek_z_menedzera_plikow(self):
        path = os.path.join(self.dir, 'zdjęcie.png')
        with open(path, 'wb') as f:
            f.write(b'\x89PNG\r\n\x1a\nreszta')
        send = lambda p: self.ask('POST', '/tryb/wyslij', json.dumps({'path': p}), Content_Type='application/json')[0]
        self.assertEqual(self.ask('GET', '/tryb/do-wyslania')[0], 404)
        self.assertEqual(send(path), 200)
        self.assertEqual(self.ask('GET', '/tryb/do-wyslania'), (200, b'\x89PNG\r\n\x1a\nreszta'))
        self.assertEqual(self.ask('GET', '/tryb/do-wyslania')[0], 404)  # tylko raz
        with open(os.path.join(self.dir, 'tajne.txt'), 'w') as f:
            f.write('nie obrazek')
        for bad in (os.path.join(self.dir, 'tajne.txt'), 'zdjęcie.png', self.dir, os.path.join(self.dir, 'brak'), None):
            self.assertEqual(send(bad), 400, bad)

    def test_otwarcie_przegladarki(self):
        opened = threading.Event()
        with mock.patch('eterion.web.webbrowser.open', side_effect=lambda url: (self.urls.append(url), opened.set())):
            self.urls = []
            self.assertEqual(self.ask('POST', '/tryb/przegladarka', '{}', Content_Type='application/json')[0], 200)
            self.assertTrue(opened.wait(5))
        self.assertEqual(self.urls, ['http://127.0.0.1:{}/'.format(self.port)])

    def test_instrukcje(self):
        for name in ('instrukcja', 'manual'):
            code, body = self.ask('GET', '/tryb/{}.pdf'.format(name))[:2]
            self.assertEqual(code, 200, name)
        with mock.patch('eterion.pomoc.subprocess.Popen') as popen:
            for lang, code in (('en', 200), ('pl', 200), ('../x', 404), (None, 404)):
                self.assertEqual(self.ask('POST', '/tryb/instrukcja', json.dumps({'lang': lang}), Content_Type='application/json')[0], code)
            self.assertEqual([os.path.basename(c[0][0][1]) for c in popen.call_args_list], ['manual.pdf', 'instrukcja.pdf'])

    def test_domyslny_jezyk(self):
        self.assertEqual(config.validate({})['lang'], 'en')
        self.assertEqual(config.validate({'lang': 'pl'})['lang'], 'pl')

    def test_strona_i_sciezki(self):
        self.assertEqual(self.ask('GET', '/')[0], 200)
        self.assertEqual(self.ask('GET', '/vendor/leaflet.js')[0], 200)
        for path in ('/../web.py', '/%2e%2e/web.py', '/vendor', '/api/station/BRAK', '/map.pmtiles'):
            self.assertEqual(self.ask('GET', path)[0], 404, path)

    def test_stan_kontrolek(self):
        with mock.patch.object(config, 'DIR', self.dir):
            body = json.dumps({'skala-t2': '1.15', 'zle': 5})
            self.assertEqual(self.ask('POST', '/tryb/widok', body, Content_Type='application/json')[0], 200)
            code, script = self.ask('GET', '/tryb/widok.js')
        self.assertEqual(code, 200)
        self.assertTrue(script.startswith(b'window.zapisanyWidok = {"skala-t2": "1.15"};\n'))

    def test_konsola_direwolfa(self):
        path = os.path.join(tempfile.mkdtemp(), 'direwolf.log')
        self.addCleanup(shutil.rmtree, os.path.dirname(path))
        self.server.console_path = path

        def ask(query=''):
            return json.loads(self.ask('GET', '/api/console' + query)[1].decode())

        self.assertFalse(ask()['exists'])
        with open(path, 'wb') as f:
            f.write(b'start\n[0.3] SP9ABC>APRS:test \xb3\nniepe')
        first = ask()
        self.assertEqual(first['lines'], ['start', '[0.3] SP9ABC>APRS:test \ufffd'])
        more = '?od={}&plik={}'.format(first['pos'], first['id'])
        with open(path, 'ab') as f:
            f.write(b'\xc5\x82na\n')
        second = ask(more)
        self.assertEqual((second['lines'], second['reset']), (['niepe\u0142na'], False))
        with open(path, 'wb') as f:  # log wyczyszczony po przekroczeniu rozmiaru
            f.write(b'od nowa\n')
        third = ask(more)
        self.assertEqual((third['lines'], third['reset']), (['od nowa'], True))
        with open(path, 'wb') as f:
            f.write(''.join('linia %06d\n' % i for i in range(10000)).encode())
        tail = ask()
        self.assertEqual(tail['lines'][-1], 'linia 009999')
        self.assertTrue(all(len(line) == 12 for line in tail['lines']))

    def test_obca_strona(self):
        good = {'Content_Type': 'application/json'}
        self.assertEqual(self.ask('GET', '/api/state', Host='zla.example')[0], 403)
        self.assertEqual(self.ask('POST', '/api/config', '{}', Origin='http://zla.example', **good)[0], 403)
        self.assertEqual(self.ask('POST', '/api/config', '{}', Content_Type='text/plain')[0], 403)

    def test_ustawienia(self):
        body = json.dumps({'call': 'sp3abc', 'direwolf': {'enabled': False}})
        code, answer = self.ask('POST', '/api/config', body, Content_Type='application/json')
        self.assertEqual((code, json.loads(answer.decode())['call']), (200, 'SP3ABC'))
        self.assertEqual(config.load(self.engine.config_path)['call'], 'SP3ABC')
        code, answer = self.ask('POST', '/api/config', '{"call": "?"}', Content_Type='application/json')
        self.assertEqual(code, 400)

    def test_zdarzenia(self):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        self.addCleanup(c.close)
        c.request('GET', '/api/events')
        r = c.getresponse()
        r.readline()
        r.readline()
        self.engine.on_frame('radio', Frame('SP3ABC', 'APRS', [], b'!5224.50N/01655.40E>'))
        self.assertEqual(r.readline(), b'event: frame\n')
        self.assertEqual(json.loads(r.readline()[6:].decode())['name'], 'SP3ABC')

    def test_ramki_sprzed_uruchomienia(self):
        store = self.engine.store
        store.add_frame({'ts': 1, 'name': 'SP3ABC', 'sender': 'SP3ABC', 'raw': 'SP3ABC>APRS:>x', 'source': 'radio'})
        engine = Engine(store, config.validate({}))
        store.add_frame({'ts': time.time(), 'name': 'SP3NOW', 'sender': 'SP3NOW', 'raw': 'SP3NOW>APRS:>x', 'source': 'radio'})
        self.assertEqual([f['name'] for f in engine.snapshot()['frames']], ['SP3NOW'])
        self.assertEqual(len(self.engine.snapshot()['frames']), 2)

    def test_starsze_ramki(self):
        for i in range(450):
            self.engine.store.add_frame({'ts': i, 'name': 'SP3ABC', 'sender': 'SP3ABC'})
        got, before = [], 451
        while True:
            page = json.loads(self.ask('GET', '/api/frames/{}'.format(before))[1].decode())
            got += [f['id'] for f in page['frames']]
            before = page['next']
            if before is None:
                break
        self.assertEqual(got, list(range(450, 0, -1)))
        self.assertEqual(self.ask('GET', '/api/frames/x')[0], 404)

    def test_filtr_ramek(self):
        for i in range(700):
            row = {'ts': i, 'name': 'SP3ABC', 'sender': 'SP3ABC', 'kind': 'pozycja', 'source': 'radio' if i % 2 else 'aprsis'}
            if i % 100 == 0:
                row['weather'] = {'temperature': 1}
            self.engine.store.add_frame(row)

        def ask(hidden):
            return json.loads(self.ask('GET', '/api/frames/9999?ukryte=' + hidden)[1].decode())
        page = ask('pozycja')
        self.assertEqual(([f['id'] for f in page['frames']], page['next']), ([601, 501, 401, 301, 201, 101, 1], None))
        page = ask('aprsis,telemetria')
        self.assertEqual((len(page['frames']), set(f['source'] for f in page['frames'])), (200, {'radio'}))
        self.assertEqual(ask('radio,aprsis')['frames'], [])
        frames, following = self.engine.store.older_frames(9999, ('radio', 'aprsis'), scan=400)
        self.assertEqual((frames, following), ([], 301))  # przerywa i mówi, skąd dalej

    def test_filtr_tekstowy_ramek(self):
        for i, raw in enumerate(('SP3ABC>APRS,WIDE2-1:>Dzien dobry', 'SQ9XYZ>APRS:>test', 'SP3ABC>APRS:>Żółw')):
            self.engine.store.add_frame({'ts': i, 'name': raw[:6], 'sender': raw[:6], 'raw': raw})

        def ask(text):
            page = self.ask('GET', '/api/frames/9999?tekst=' + urllib.parse.quote(text))[1]
            return [f['id'] for f in json.loads(page.decode())['frames']]
        self.assertEqual(ask('sp3*wide2'), [1])
        self.assertEqual(ask('*żół*'), [3])
        self.assertEqual(ask('dobry*sp3'), [])
        self.assertEqual(ask(''), [3, 2, 1])

    def test_obrazek(self):
        picture = {'w': 8, 'h': 8, 'bits': 'gYGBgYGBgYE=', 'to': 'SQ9XYZ'}
        headers = {'Content-Type': 'application/json'}
        code, body = self.ask('POST', '/api/image/size', json.dumps(picture), **headers)
        self.assertEqual((code, json.loads(body.decode())), (200, {'parts': 1, 'seconds': 5, 'max': 90, 'way': 'wylaczone'}))
        code, body = self.ask('POST', '/api/image', json.dumps(picture), **headers)
        self.assertEqual(code, 400)  # nadawanie jest na początku wyłączone
        self.assertIn('Nadawanie', json.loads(body.decode())['error'])

    def test_biblioteka(self):
        self.server.library = os.path.join(self.dir, 'biblioteka')
        data = b'\x89PNG\r\n\x1a\n' + b'x' * 200000  # więcej niż zwykłe zapytanie
        picture = {'title': 'a.png', 'data': base64.b64encode(data).decode(),
                   'thumb': base64.b64encode(b'\xff\xd8\xff').decode()}
        code, body = self.ask('POST', '/api/library', json.dumps(picture), **{'Content-Type': 'application/json'})
        self.assertEqual(code, 200, body)
        name = json.loads(body.decode())['name']
        self.assertEqual(json.loads(self.ask('GET', '/api/library')[1].decode()), [{'name': name, 'title': 'a'}])
        self.assertEqual(self.ask('GET', '/api/library/' + name), (200, data))
        self.assertEqual(self.ask('GET', '/api/thumb/' + name), (200, b'\xff\xd8\xff'))
        self.ask('POST', '/api/library/delete', json.dumps({'name': name}), **{'Content-Type': 'application/json'})
        self.assertEqual(self.ask('GET', '/api/library/' + name)[0], 404)

    def test_wycinanie_i_wznawianie_mapy(self):
        source = tiny_map()
        with open(self.map, 'wb') as f:
            f.write(source)
        self.assertEqual(self.ask('GET', '/map.pmtiles', Range='bytes=0-6'), (206, b'PMTiles'))
        url = 'http://127.0.0.1:{}/map.pmtiles'.format(self.port)
        target = os.path.join(self.dir, 'cel.pmtiles')
        gap, chunk = mapget.merge.__defaults__
        mapget.merge.__defaults__ = (50, 300)
        self.addCleanup(setattr, mapget.merge, '__defaults__', (gap, chunk))
        steps = []
        self.assertFalse(mapget.download(target, 7, url, BOX, stopped=lambda: len(steps) > 2,
                                         progress=lambda a, b: steps.append(a)))
        with open(target + '.part', 'ab') as f:
            f.write(b'x')  # urwany zapis
        first = []
        self.assertTrue(mapget.download(target, 7, url, BOX, progress=lambda a, b: first.append(a)))
        self.assertGreater(first[0], steps[-1])
        with open(target, 'rb') as f:
            blob = f.read()
        wanted = mapget.wanted_tiles(BOX, 7)
        self.assertGreater(len(wanted), 30)
        for t in wanted:
            self.assertEqual(tile(blob, t), b'100' if 100 < t <= 140 else str(t).encode())
        self.assertEqual(os.listdir(self.dir).count('cel.pmtiles.part'), 0)
