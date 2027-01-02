"""Aktualizacja na życzenie: najnowsze wydanie z GitHuba, sprawdzenie sumy i instalacja na tym komputerze.

Nic nie dzieje się samo: strona pyta o wersję po otwarciu „O programie”, a instalacja rusza dopiero po kliknięciu.
"""
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

from . import VERSION, config

LATEST = 'https://api.github.com/repos/sq9atk/Eterion-Aprs/releases/latest'
FILES = 'https://github.com/sq9atk/Eterion-Aprs/releases/download/'  # tylko stąd pobieramy paczkę
MOST = 200 * 1024 * 1024
FRESH = 60  # tyle sekund nie pytamy GitHuba ponownie; dłużej „Sprawdź wersję” nie widziałoby nowego wydania
HERE = os.path.dirname(os.path.abspath(__file__))
INSIDE = '/usr/share/eterion/eterion'  # miejsce programu w paczce
# gdy pkexec nie ma jak zapytać o hasło, pyta o nie sudo w pierwszym z tych terminali
TERMINALS = ('mate-terminal', 'xfce4-terminal', 'x-terminal-emulator', 'xterm')
TERMINAL_OPENS, TERMINAL_WAIT = 20, 600  # sekund na otwarcie okna i na wpisanie hasła z instalacją


class UpdateError(Exception):
    pass


def number(version):
    return tuple(int(n) for n in re.findall(r'\d+', version))


def place():
    """('system', None): zainstalowany z paczki; ('katalog', gdzie): paczka rozpakowana w katalogu domowym;
    ('zrodla', None): uruchomiony ze źródeł, więc nie ma czego podmieniać."""
    if HERE == INSIDE:
        return 'system', None
    if HERE.endswith(INSIDE) and HERE.startswith(config.HOME + '/'):
        return 'katalog', HERE[:-len(INSIDE)]
    return 'zrodla', None


def _open(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Eterion'}), timeout=30)


def newest():
    """Najnowsze wydanie: {'version', 'url', 'size', 'sha256'}."""
    try:
        with _open(LATEST) as r:
            data = json.loads(r.read(1 << 20).decode('utf-8'))
        version = data['tag_name'].lstrip('v')
        for a in data['assets']:
            digest = a.get('digest') or ''
            # numer kompilacji w nazwie (eterion_1.4.2-7_all.deb) może być albo nie
            if re.match(r'eterion_{}(-\d+)?_all\.deb$'.format(re.escape(version)), a['name']) and a['browser_download_url'].startswith(FILES) \
                    and digest.startswith('sha256:') and 0 < a['size'] <= MOST:
                return {'version': version, 'url': a['browser_download_url'], 'size': a['size'], 'sha256': digest[7:]}
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        raise UpdateError('Nie udało się sprawdzić wersji na GitHubie: {}'.format(e))
    raise UpdateError('Najnowsze wydanie na GitHubie nie ma jeszcze paczki')


def download(release, path, progress):
    done, digest = 0, hashlib.sha256()
    try:
        with _open(release['url']) as r, open(path, 'wb') as f:
            while True:
                data = r.read(65536)
                if not data:
                    break
                done += len(data)
                if done > release['size']:
                    break
                digest.update(data)
                f.write(data)
                progress(done)
    except OSError as e:
        raise UpdateError('Pobieranie przerwane: {}'.format(e))
    if done != release['size'] or digest.hexdigest() != release['sha256']:
        raise UpdateError('Pobrana paczka jest uszkodzona (zła suma kontrolna), nic nie zainstalowano')


def _run(command):
    """Kod wyjścia i ostatnia linijka tego, co polecenie wypisało."""
    p = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    lines = p.communicate()[0].decode('utf-8', 'replace').strip().splitlines()
    return p.returncode, lines[-1] if lines else ''


def _ended(pid):
    try:
        os.kill(pid, 0)
    except OSError:
        return True
    return False


def in_terminal(command, directory):
    """Polecenie przez sudo w oknie terminala, w którym wpisuje się hasło. Zwraca kod wyjścia, None, gdy okno zamknięto."""
    terminal = next((t for t in TERMINALS if shutil.which(t)), None)
    if not terminal:
        return None
    pid, code = os.path.join(directory, 'pid'), os.path.join(directory, 'kod')
    # okno zostaje po instalacji, żeby było widać, co się stało
    script = ('echo $$ > "$1"; out=$2; shift 2; echo "Aktualizacja Eteriona. Wpisz hasło do sudo:"; sudo "$@"; '
              'echo $? > "$out"; echo; echo "Enter zamyka okno"; read x')
    env = dict(os.environ)
    env.setdefault('DISPLAY', ':0')  # program uruchomiony np. przez SSH nie wie, gdzie jest pulpit
    window = subprocess.Popen([terminal, '-e', "sh -c {} sh {}".format(
        shlex.quote(script), ' '.join(shlex.quote(a) for a in [pid, code] + command))], env=env, start_new_session=True)
    threading.Thread(target=window.wait, daemon=True).start()
    start = time.time()
    while time.time() - start < TERMINAL_WAIT:
        # terminal potrafi oddać sterowanie od razu, więc o końcu mówią pliki i proces powłoki w oknie
        shell = _read_number(pid)
        gone = shell is not None and _ended(shell)
        result = _read_number(code)
        if result is not None:
            return result
        if gone or shell is None and time.time() - start > TERMINAL_OPENS:
            break
        time.sleep(0.5)
    return None


def _read_number(path):
    try:
        with open(path) as f:
            return int(f.read())
    except (OSError, ValueError):
        return None


def install(path, say=lambda text: None):
    how, root = place()
    if how == 'system':
        if not shutil.which('pkexec'):
            raise UpdateError('Brakuje programu pkexec, który pyta o hasło. Zainstaluj paczkę ręcznie')
        # apt sprzed Ubuntu 16.04 nie przyjmuje pliku paczki
        old = number(_run(['dpkg-query', '-W', '-f', '${Version}', 'apt'])[1])[:2] < (1, 1)
        command = ['/usr/bin/dpkg', '-i', path] if old else ['/usr/bin/apt-get', 'install', '-y', path]
        code, text = _run(['pkexec'] + command)
        if code in (126, 127):
            # okienko zamknięto albo w ogóle się nie pokazało (brak agenta, start spoza pulpitu)
            print('pkexec: kod {}, {}'.format(code, text), file=sys.stderr)
            say('Okienko hasła nie zadziałało. Wpisz hasło w oknie terminala na komputerze z Eterionem')
            code, text = in_terminal(command, os.path.dirname(path)), 'szczegóły były w oknie terminala'
            if code is None:
                raise UpdateError('Bez hasła administratora nie da się zainstalować paczki. Na komputerze z Eterionem '
                                  'zainstaluj ją ręcznie: sudo dpkg -i')
        if code:
            raise UpdateError('Instalacja się nie udała: ' + text)
    elif how == 'katalog':
        fresh, old = root + '.nowa', root + '.stara'
        for d in (fresh, old):
            shutil.rmtree(d, ignore_errors=True)
        code, text = _run(['dpkg-deb', '-x', path, fresh])
        if code or not os.path.isfile(fresh + INSIDE + '/__init__.py'):
            shutil.rmtree(fresh, ignore_errors=True)
            raise UpdateError('Nie udało się rozpakować paczki: ' + text)
        os.rename(root, old)
        try:
            os.rename(fresh, root)
        except OSError:
            os.rename(old, root)
            raise
        shutil.rmtree(old, ignore_errors=True)
    else:
        raise UpdateError('Program działa ze źródeł. Zaktualizuje go git pull')


class Updater(object):
    def __init__(self, restart):
        self.restart = restart  # uruchamia program od nowa, już w nowej wersji
        self.lock = threading.Lock()
        self.release = None
        self.asked = 0
        self.busy = False
        self.text = ''
        self.failed = False

    def status(self):
        release = self.release
        return {'version': VERSION, 'place': place()[0], 'busy': self.busy, 'text': self.text, 'failed': self.failed,
                'newest': release and release['version'],
                'available': bool(release) and number(release['version']) > number(VERSION)}

    def check(self):
        with self.lock:
            if self.busy or self.release and time.time() - self.asked < FRESH:
                return
            self.text, self.failed = '', False
            try:
                self.release, self.asked = newest(), time.time()
            except UpdateError as e:
                self.text, self.failed = str(e), True

    def start(self):
        with self.lock:
            if self.busy or not self.status()['available']:
                return
            self.busy, self.failed, self.text = True, False, 'Pobieram paczkę'
        threading.Thread(target=self._work, name='aktualizacja', daemon=True).start()

    def _say(self, text):
        self.text = text

    def _progress(self, done):
        self.text = 'Pobieram paczkę: {} z {} MB'.format(done >> 20, self.release['size'] >> 20)

    def _work(self):
        directory = tempfile.mkdtemp(prefix='eterion-')
        try:
            os.chmod(directory, 0o755)  # apt czyta paczkę jako inny użytkownik
            path = os.path.join(directory, 'eterion_{}_all.deb'.format(self.release['version']))
            download(self.release, path, self._progress)
            os.chmod(path, 0o644)
            self.text = 'Instaluję. Jeśli pojawi się okienko, wpisz w nim hasło' if place()[0] == 'system' else 'Instaluję'
            install(path, self._say)
        except (UpdateError, OSError) as e:
            self.text, self.failed, self.busy = str(e), True, False
            return
        finally:
            shutil.rmtree(directory, ignore_errors=True)
        self.text = 'Zainstalowane, uruchamiam ponownie'
        self.restart()
