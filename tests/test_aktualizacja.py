"""Aktualizacja: tylko nowsze wydanie, tylko z dobrą sumą, a nieudana niczego nie psuje. Bez internetu i bez pkexec."""
import hashlib
import io
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest import mock

from eterion import aktualizacja as a


class Aktualizacja(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.root = os.path.join(self.dir.name, 'opt', 'eterion')
        self.deb = self.package('99.0.0')
        self.files = {}
        self.publish('99.0.0', self.deb)
        self.patch('_open', lambda url: io.BytesIO(self.files[url]))
        os.makedirs(self.root + a.INSIDE)
        with open(self.root + a.INSIDE + '/stary', 'w'):
            pass
        self.patch('HERE', self.root + a.INSIDE)
        patch = mock.patch.object(a.config, 'HOME', self.dir.name)
        patch.start()
        self.addCleanup(patch.stop)
        self.restarts = []

    def patch(self, name, new):
        patch = mock.patch.object(a, name, new)
        patch.start()
        self.addCleanup(patch.stop)

    def package(self, version):
        tree = os.path.join(self.dir.name, 'paczka')
        os.makedirs(tree + '/DEBIAN')
        os.makedirs(tree + a.INSIDE)
        with open(tree + '/DEBIAN/control', 'w') as f:
            f.write('Package: eterion\nVersion: {}\nArchitecture: all\nMaintainer: x\nDescription: x\n'.format(version))
        with open(tree + a.INSIDE + '/__init__.py', 'w') as f:
            f.write("VERSION = '{}'\n".format(version))
        subprocess.check_call(['dpkg-deb', '-b', tree, tree + '.deb'], stdout=subprocess.DEVNULL)
        with open(tree + '.deb', 'rb') as f:
            return f.read()

    def publish(self, version, deb, url=None, digest=None):
        name = 'eterion_{}_all.deb'.format(version)
        url = url or a.FILES + 'v{}/{}'.format(version, name)
        self.files[url] = deb
        self.files[a.LATEST] = json.dumps({'tag_name': 'v' + version, 'assets': [{
            'name': name, 'size': len(deb), 'browser_download_url': url,
            'digest': 'sha256:' + (digest or hashlib.sha256(deb).hexdigest())}]}).encode()

    def run_update(self):
        u = a.Updater(lambda: self.restarts.append(1))
        u.check()
        u.start()
        end = time.time() + 10
        while u.busy and not self.restarts and time.time() < end:
            time.sleep(0.01)
        return u

    def names(self):
        return sorted(os.listdir(self.root + a.INSIDE)), sorted(os.listdir(os.path.dirname(self.root)))

    def test_podmienia_katalog_i_uruchamia_ponownie(self):
        self.assertFalse(self.run_update().failed)
        self.assertEqual(self.names(), (['__init__.py'], ['eterion']))
        self.assertEqual(self.restarts, [1])

    def test_zla_suma_niczego_nie_zmienia(self):
        self.publish('99.0.0', self.deb, digest='0' * 64)
        u = self.run_update()
        self.assertTrue(u.failed)
        self.assertIn('suma', u.text)
        self.assertEqual((self.names(), self.restarts), ((['stary'], ['eterion']), []))

    def test_zepsuta_paczka_niczego_nie_zmienia(self):
        self.publish('99.0.0', b'to nie paczka')
        self.assertTrue(self.run_update().failed)
        self.assertEqual((self.names(), self.restarts), ((['stary'], ['eterion']), []))

    def test_tylko_nowsza_i_tylko_z_tego_repozytorium(self):
        self.publish('1.0.0', self.deb)
        u = self.run_update()
        self.assertEqual((u.status()['available'], self.names()[0]), (False, ['stary']))
        self.publish('99.0.0', self.deb, url='https://example.com/eterion_99.0.0_all.deb')
        self.assertTrue(self.run_update().failed)
        self.assertEqual(self.restarts, [])
        self.assertGreater(a.number('1.0.10'), a.number('1.0.9'))

    def test_systemowa_pyta_o_haslo(self):
        self.patch('HERE', a.INSIDE)
        self.patch('shutil', mock.Mock(wraps=a.shutil, which=lambda name: '/usr/bin/' + name))
        calls = []
        self.patch('_run', lambda command: calls.append(command) or ((0, '2.7.14') if command[0] == 'dpkg-query' else (126, '')))
        self.patch('in_terminal', lambda command, directory: None)
        u = self.run_update()
        self.assertEqual(calls[1][:4], ['pkexec', '/usr/bin/apt-get', 'install', '-y'])
        self.assertEqual((u.failed, self.restarts), (True, []))
        self.assertIn('hasła', u.text)

    def test_bez_okienka_instaluje_przez_terminal(self):
        self.patch('HERE', a.INSIDE)
        self.patch('shutil', mock.Mock(wraps=a.shutil, which=lambda name: '/usr/bin/' + name))
        self.patch('_run', lambda command: (0, '2.7.14') if command[0] == 'dpkg-query' else (127, ''))
        commands = []
        self.patch('in_terminal', lambda command, directory: commands.append(command) or 0)
        u = self.run_update()
        self.assertEqual(commands[0][:3], ['/usr/bin/apt-get', 'install', '-y'])
        self.assertEqual((u.failed, self.restarts), (False, [True]))

    def test_terminal_zwraca_kod_albo_nic_po_zamknieciu(self):
        directory = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, directory)
        for name, text in (('sudo', '#!/bin/sh\nexit 3\n'), ('atrapa', '#!/bin/sh\necho | sh -c "$2"\n'),
                           ('zamkniety', '#!/bin/sh\nsh -c \'echo $$ > "$0"\' ' + directory + '/drugi/pid\n')):
            with open(os.path.join(directory, name), 'w') as f:
                f.write(text)
            os.chmod(os.path.join(directory, name), 0o755)
        os.mkdir(os.path.join(directory, 'drugi'))
        with mock.patch.dict(os.environ, PATH=directory + os.pathsep + os.environ['PATH']):
            self.patch('TERMINALS', ('atrapa',))
            self.assertEqual(a.in_terminal(['cokolwiek'], directory), 3)
            self.patch('TERMINALS', ('zamkniety',))
            self.assertIsNone(a.in_terminal(['cokolwiek'], os.path.join(directory, 'drugi')))

    def test_ze_zrodel(self):
        self.patch('HERE', '/gdzies/eterion')
        self.assertEqual(a.place()[0], 'zrodla')
        with self.assertRaises(a.UpdateError):
            a.install('/nie/ma')


if __name__ == '__main__':
    unittest.main()
