import os
import tempfile
import unittest

from eterion import config, core, igate
from eterion.ax25 import parse_tnc2
from eterion.store import Store

BASE = {'call': 'SP3ABC', 'lat': 52.4, 'lon': 16.9, 'transmit': True}


def line(text, gate=None, own=('SP3ABC',), now=1000):
    return (gate or igate.Gate()).line(parse_tnc2(text), 'SP3ABC', set(own), now)


class Lines(unittest.TestCase):
    def test_passes(self):
        self.assertEqual(line(b'SP1X>APRS,WIDE1-1,SR3NWS*:!5224.00N/01654.00E-hi'),
                         b'SP1X>APRS,WIDE1-1,SR3NWS*,qAR,SP3ABC:!5224.00N/01654.00E-hi\r\n')
        self.assertEqual(line(b'SR3NWS>APRS:}SP2Y>APRS,WIDE1*:>qrv'), b'SP2Y>APRS,WIDE1*,qAR,SP3ABC:>qrv\r\n')

    def test_stopped(self):
        for text in (b'SP1X>APRS,RFONLY:>a', b'SP1X>APRS,NOGATE*:>a', b'SP1X>APRS,TCPIP*:>a',
                     b'SP1X>APRS:?APRS?', b'SR3NWS>APRS:}SP2Y>APRS,TCPIP,SR3NWS*:>a', b'SP3ABC>APRS:>a'):
            self.assertIsNone(line(text), text)

    def test_repeat(self):
        gate = igate.Gate()
        self.assertTrue(line(b'SP1X>APRS:>a', gate))
        self.assertIsNone(line(b'SP1X>APRS,SR3NWS*:>a', gate, now=1010))
        self.assertTrue(line(b'SP1X>APRS:>a', gate, now=1031))


class Link(object):
    verified = True

    def __init__(self):
        self.lines = []

    def write(self, text):
        self.lines.append(text)


class Switch(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = os.path.join(folder.name, 'u.json')
        self.engine = core.Engine(Store(':memory:'), config.validate(BASE), path)

    def toggle(self, on):
        return self.engine.set_config(dict(self.engine.config, igate=on))

    def test_beacon_follows_switch(self):
        self.toggle(True)
        item = self.engine.config['beacons'][-1]
        self.assertEqual((item['call'], item['symbol'], item['lat'], item['enabled'], item['answer']),
                         ('SP3ABC-10', 'R&', 52.40036, True, True))
        self.toggle(False)
        self.assertFalse(self.engine.config['beacons'][-1]['enabled'])
        self.toggle(True)
        self.assertEqual(len(self.engine.config['beacons']), 1)
        self.assertTrue(self.engine.config['beacons'][0]['enabled'])

    def test_beacon_next_to_main_one(self):
        main = {'call': 'SP3ABC', 'lat': 52.5, 'lon': 16.9, 'radio': True, 'default': True}
        self.engine.set_beacons([main])
        self.toggle(True)
        item = self.engine.config['beacons'][-1]
        self.assertEqual((item['lat'], item['lon']), (52.50036, 16.9))

    def test_only_radio_when_on(self):
        link = self.engine.links['aprsis'] = Link()
        frame = parse_tnc2(b'SP1X>APRS:>a')
        self.engine.on_frame('radio', frame)
        self.assertEqual(link.lines, [])
        self.toggle(True)
        self.engine.links['aprsis'] = link
        self.engine.on_frame('aprsis', frame)
        self.engine.on_frame('radio', frame)
        self.assertEqual(link.lines, [b'SP1X>APRS,qAR,SP3ABC:>a\r\n'])


if __name__ == '__main__':
    unittest.main()
