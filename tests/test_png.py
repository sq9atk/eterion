import base64
import os
import shutil
import struct
import tempfile
import unittest
import zlib

from eterion import config, core, png
from eterion.store import Store


def pixels(data):
    width, height = struct.unpack('>II', data[16:24])
    raw = bytearray(zlib.decompress(data[41:-16]))
    return width, height, [raw[y * (width + 1) + 1:(y + 1) * (width + 1)] for y in range(height)]


class PngTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir)

    def engine(self):
        engine = core.Engine(Store(os.path.join(self.dir, 'historia.db')), config.validate({'call': 'SP3ABC-1'}))
        self.addCleanup(engine.store.close)
        return engine

    def files(self):
        folder = os.path.join(self.dir, 'obrazki')
        return sorted(os.listdir(folder)) if os.path.isdir(folder) else []

    def test_bity_i_szarosci(self):
        two = {'w': 8, 'h': 8, 'bits': base64.b64encode(b'\x80' + b'\0' * 7).decode()}
        width, height, rows = pixels(png.encode(two))
        self.assertEqual((width, height), (8, 8))
        self.assertEqual(list(rows[0][:2]), [0, 255])
        grey = {'w': 128, 'h': 1, 'levels': 4, 'bits': base64.b64encode(bytes(bytearray([0, 1, 2, 3] * 32))).decode()}
        self.assertEqual(list(pixels(png.encode(grey))[2][0][:4]), [255, 170, 85, 0])

    def test_znak_z_eteru_i_bez_nadpisywania(self):
        image = {'w': 8, 'h': 8, 'bits': base64.b64encode(b'\0' * 8).decode()}
        first = png.save(self.dir, '../X', 0, image)
        second = png.save(self.dir, '../X', 0, image)
        self.assertNotIn('/', first)
        self.assertTrue(second.endswith('___X-2.png'), second)

    def test_odebrany_raz_i_zalegle_przy_starcie(self):
        engine = self.engine()
        bits = bytes(bytearray(32 * 32 // 8))
        engine.chat.images.send('SP3ABC-1', 32, 32, bits, 'b')  # do siebie: od razu odebrany
        self.assertEqual(len(self.files()), 1)
        self.assertIn('_SP3ABC-1.png', self.files()[0])
        os.remove(os.path.join(self.dir, 'obrazki', self.files()[0]))
        self.engine()
        self.assertEqual(self.files(), [])  # skasowany nie wraca
        row, image = engine.store.active_images(('odebrano',))[0]
        del image['file']  # jak z wersji bez zapisu do plików
        engine.store.save_image(row['id'], image)
        self.engine()
        self.assertEqual(len(self.files()), 1)

    def test_szarosci_przez_program(self):
        engine = self.engine()
        engine.chat.images.send('SP3ABC-1', 32, 32, bytes(bytearray([3]) * 1024), 'b', 4)
        with open(os.path.join(self.dir, 'obrazki', self.files()[0]), 'rb') as file:
            self.assertEqual(pixels(file.read())[2][0][0], 0)
