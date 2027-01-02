import unittest

from eterion import config, core
from eterion.ax25 import Frame
from eterion.store import Store, matches


class EngineTest(unittest.TestCase):
    def setUp(self):
        self.engine = core.Engine(Store(':memory:'), config.validate({}))
        self.time = 1e9
        core.time = self
        self.addCleanup(setattr, core, 'time', __import__('time'))

    def time_(self):
        return self.now

    def send(self, info, at, source='radio', src='SP3ABC', path=()):
        self.now = at
        self.engine.on_frame(source, Frame(src, 'APRS', list(path), info.encode()))
        return self.engine.stations.get(src)

    def test_powtorka_przez_digi_i_internet(self):
        events = self.engine.subscribe()
        self.send('!5224.50N/01655.40E>', 1e9)
        self.send('!5224.50N/01655.40E>', 1e9 + 2, path=['SP3YDE*'])
        s = self.send('!5224.50N/01655.40E>', 1e9 + 3, 'aprsis')
        self.assertEqual((s['count'], s['direct'], sorted(s['heard'])), (1, True, ['aprsis', 'radio']))
        frames = [e[1]['repeated'] for e in list(events.queue) if e[0] == 'frame']
        self.assertEqual(frames, [False, True, True])

    def test_slad_i_skok(self):
        self.send('!5224.50N/01655.40E>', 1e9)
        self.send('!5225.50N/01655.40E>', 1e9 + 60)
        self.assertEqual(self.send('!1225.50N/01655.40E>', 1e9 + 120)['lat'], 52.425)
        self.assertEqual(self.send('!5226.50N/01655.40E>', 1e9 + 180)['lat'], 52.441667)
        self.send('!1225.50N/01655.40E>', 1e9 + 240)
        self.assertEqual(self.send('!1225.60N/01655.40E>', 1e9 + 300)['lat'], 12.426667)
        self.assertEqual(len(self.engine.store.track('SP3ABC', 0)), 4)

    def test_pozycja_nie_kasuje_pogody(self):
        self.send('_10090556c220s004g005t077h50b09900', 1e9)
        s = self.send('!5224.50N/01655.40E>', 1e9 + 60)
        self.assertEqual((s['weather']['temperature'], s['weather_ts']), (25.0, 1e9))

    def test_historia_pogody(self):
        report = '!5224.50N/01655.40E_220/004g005t0{}h50b09900'
        for minute, warmth in ((0, 50), (20, 60), (21, 60), (40, 70)):  # po minucie ta sama ramka wraca z radia
            self.send(report.format(warmth), 1e9 + minute * 60)
        self.send('>"weather": bez pogody', 1e9 + 3000)
        reports = self.engine.store.reports('SP3ABC', 'weather', 1e9)
        self.assertEqual([w['temperature'] for _, w in reports], [21.1, 15.6, 10.0])
        self.assertEqual(len(self.engine.store.reports('SP3ABC', 'weather', 1e9 + 1230)), 2)
        self.assertEqual(self.engine.store.reports('SP3XYZ', 'weather', 0), [])

    def test_usuniety_obiekt(self):
        self.send(')ITEM!5224.50N/01655.40E>', 1e9)
        self.assertIn('ITEM', self.engine.stations)
        self.send(')ITEM_5224.50N/01655.40E>', 1e9 + 60)
        self.assertNotIn('ITEM', self.engine.stations)

    def test_odleglosc(self):
        km, bearing = core.distance(52.2297, 21.0122, 50.0647, 19.9450)
        self.assertAlmostEqual(km, 252, delta=1)
        self.assertAlmostEqual(bearing, 197, delta=1)


EngineTest.time = property(lambda self: self.time_, lambda self, v: setattr(self, 'now', v))


class TelemetryTest(unittest.TestCase):
    def setUp(self):
        self.engine = core.Engine(Store(':memory:'), config.validate({}))

    def hear(self, src, info):
        self.engine.on_frame('radio', Frame(src, 'APRS', [], info.encode()))

    def test_report_and_definitions(self):
        self.hear('SP1T', ':SP1T     :PARM.Napiecie,Temp,,,,Drzwi')
        self.hear('SP1T', ':SP1T     :EQNS.0,0.1,0,0,1,-50')
        self.hear('SP1T', 'T#005,138,072,,,,10000000,opis')
        self.hear('SP1T', ':SP1T     :UNIT.V,C')
        self.hear('SP1T', ':SP1T     :BITS.10110000,Projekt')
        s = self.engine.stations['SP1T']
        self.assertEqual((s['tdef']['BITS'], s['tdef']['title']), ('10110000', 'Projekt'))
        self.assertEqual(s['telemetry'], {'seq': '005', 'vals': [138.0, 72.0], 'bits': '10000000'})
        self.assertEqual((s['tdef']['PARM'][0], s['tdef']['UNIT'][1], s['tdef']['EQNS'][1]), ('Napiecie', 'C', [0, 1, -50]))

    def test_definitions_sent_by_another_station_first(self):
        self.hear('SP1A', ':SP1T     :PARM.Napiecie')
        self.hear('SP1T', 'T#MIC199,000,255,073,123,01101001')
        self.assertEqual(self.engine.stations['SP1T']['tdef']['PARM'][0], 'Napiecie')

    def test_in_position_comment_and_garbage(self):
        self.hear('SP1B', '!5213.00N/02100.00E-test|!!"!|')
        self.assertEqual(self.engine.stations['SP1B']['telemetry']['vals'], [91])
        self.assertNotIn('bits', self.engine.stations['SP1B']['telemetry'])
        self.hear('SP1C', 'T#abc,nan,inf,x')
        self.assertNotIn('telemetry', self.engine.stations['SP1C'])


class BlockTest(unittest.TestCase):
    def setUp(self):
        self.engine = core.Engine(Store(':memory:'), config.validate({'call': 'SQ9ATK', 'transmit': True}))

    def frame(self, src, info):
        self.engine.on_frame('radio', Frame(src, 'APRS', [], info.encode()))

    def names(self, key):
        return sorted(r['name'] for r in self.engine.snapshot()[key])

    def test_wlasny_beacon_bez_echa(self):
        """Ikonę własnej stacji można kliknąć, zanim ktoś ją powtórzy: są dla niej ramki, choć nie ma jej na liście."""
        self.engine.config['call'] = 'SQ9ATK'
        self.assertEqual(self.engine.station('SQ9ATK'), {'station': None, 'track': [], 'frames': [], 'weather': [], 'telemetry': []})
        self.assertIsNone(self.engine.station('SP0BRAK'))

    def test_blokada_i_odblokowanie(self):
        self.frame('SP3ABC-7', '!5224.50N/01655.40E>')
        self.frame('SP3XYZ', '!5224.50N/01655.40E>')
        events = self.engine.subscribe()
        self.assertEqual(self.engine.block('sp3abc'), ['SP3ABC'])
        self.frame('SP3ABC-9', '!5224.50N/01655.40E>')
        self.frame('SP3ABC-7', ':SQ9ATK   :hej{1')
        self.frame('SP3ABC', ':BLN1     :tekst')
        self.assertEqual(self.names('stations'), ['SP3XYZ'])
        self.assertEqual(self.names('frames'), ['SP3XYZ'])
        self.assertEqual(self.engine.snapshot()['chats'], [])
        self.assertEqual(self.engine.snapshot()['bulletins'], [])
        # „frame”, „incoming” i „bulletin” to jedyne zdarzenia, po których strona pika
        self.assertEqual([e[0] for e in list(events.queue) if e[0] in ('station', 'frame', 'message', 'incoming', 'bulletin')], [])
        self.assertIsNone(self.engine.station('SP3ABC-7'))
        self.assertRaises(config.ConfigError, self.engine.chat_send, 'SP3ABC-7', 'x')
        self.engine.block('SP3ABC', False)
        self.assertEqual(self.names('stations'), ['SP3ABC', 'SP3ABC-7', 'SP3ABC-9', 'SP3XYZ'])

    def test_ssid_wlasny_i_zapis_ustawien(self):
        self.engine.block('SP3ABC-7')
        self.assertFalse(self.engine.hidden('SP3ABC-9'))
        self.assertRaises(config.ConfigError, self.engine.block, 'SQ9ATK')
        self.engine.set_config({'call': 'SQ9ATK'})
        self.assertEqual(self.engine.config['blocked'], ['SP3ABC-7'])

    def test_gwiazdka(self):
        self.engine.set_config({'call': 'SQ9ATK'})
        self.assertEqual(self.engine.block('sp3*'), ['SP3*'])
        self.engine.block('SQ9*')
        self.assertTrue(self.engine.hidden('SP3ABC-7'))
        self.assertFalse(self.engine.hidden('SP9ABC'))
        self.assertFalse(self.engine.hidden('SQ9ATK'))
        self.assertTrue(config.is_blocked(['*-9'], 'SP9ABC-9'))
        self.assertTrue(config.is_blocked(['SP*ABC'], 'SP9ABC-7'))
        self.assertFalse(config.is_blocked(['SP3.*'], 'SP3ABC'))
        self.assertRaises(config.ConfigError, self.engine.block, '*')

    def test_czekajaca_wiadomosc(self):
        self.engine.chat_send('SP3ABC', 'hej')
        self.engine.block('SP3ABC')
        self.assertEqual(self.engine.chat_messages('SP3ABC')['messages'][0]['state'], 'anulowano')


class MatchesTest(unittest.TestCase):
    def test_cale_slowa(self):
        for text, pattern in (('SR9WX-5', 'sr9wx'), ('SR9WXY', 'SR9WX*'), ('SP3ABC-7', 'SP3*-7'), ('A>B,WIDE2-1:!52', 'WIDE2*:!'),
                              ('SR9WXY>A,SR9WX*:!', 'SR9WX'), ('XSR9WX', '*SR9WX'), ('abc', '')):
            self.assertTrue(matches(text, pattern), (text, pattern))
        for text, pattern in (('SR9WXY', 'SR9WX'), ('XSR9WX', 'SR9WX'), ('SP3ABC-70', 'SP3*-7')):
            self.assertFalse(matches(text, pattern), (text, pattern))


class ConfigTest(unittest.TestCase):
    def test_zle(self):
        for bad in ({'call': 'ąę'}, {'lat': 'x', 'lon': 1}, {'lat': 95, 'lon': 1}, {'direwolf': {'port': 0}},
                    {'direwolf': []}, [], {'map': 'x'}, {'aprsis': {'enabled': True}}, {'lat': float('nan'), 'lon': 1},
                    {'aprsis': {'host': 'a b'}}):
            self.assertRaises(config.ConfigError, config.validate, bad)

    def test_dobre(self):
        c = config.validate({'call': ' sp3abc-7', 'lat': '52.4', 'lon': '16.9', 'aprsis': {'enabled': True}})
        self.assertEqual((c['call'], c['lat'], c['aprsis']['port']), ('SP3ABC-7', 52.4, 14580))
