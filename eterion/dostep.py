"""Dostęp zdalny (z telefonu albo innego komputera): ta sama strona na osobnym porcie (domyślnie o jeden wyższym), po haśle.

Domyślnie wyłączony. Główny serwer dalej słucha tylko na 127.0.0.1. Ten wpuszcza adresy prywatne, a publiczne tylko
po włączeniu „z internetu”; przy osobnym porcie lokalnym (`lan_port`) ten jest tylko dla sieci lokalnej, a główny tylko
dla świata, a gościa z sieci lokalnej odsyła na tamten. Nie pozwala zmieniać niczego, co dotyczy samego komputera (tryb pracy, aktualizacja,
restart, ten dostęp). Ten sam port przyjmuje http i https. Po http hasło i ciasteczko idą otwartym tekstem; https ma
certyfikat wystawiony przez sam program, więc przeglądarka raz o niego pyta. Bez https telefon nie poda stronie pozycji.
"""
import hashlib
import hmac
import http.client
import http.cookies
import ipaddress
import json
import os
import socket
import ssl
import subprocess
import threading
import time
import urllib.parse
import urllib.request

from . import config, dzwiek, web
from .config import ConfigError

DAYS = 30        # tyle pamięta zalogowany telefon
DEVICES = 20     # najwyżej tylu zalogowanych
ROUNDS = 100000  # na słabym komputerze ok. pół sekundy na próbę
TRIES, TRIES_ALL = 5, 30  # błędnych haseł na minutę: z jednego adresu i razem
SHORTEST = 8
PAGE_URL = 'http://{}:{}/'
WHOAMI = 'https://api.ipify.org'  # odpowiada samym adresem, z którego przyszło pytanie
COOKIE = 'eterion'
# z plików i adresów /tryb/ telefon potrzebuje tylko tych
OPEN = ('/tryb/stan', '/tryb/pasek-tryb.js', '/tryb/wybor.js', '/tryb/wybor.css', '/tryb/aktualizacja.js', '/tryb/dostep.js',
        '/tryb/wyglad.js', '/tryb/instrukcja.pdf', '/tryb/manual.pdf')
ICONS = ('/icon.svg', '/apple-touch-icon.png')  # bez hasła, żeby zakładka miała ikonę już przy logowaniu
PAGE = '''<!DOCTYPE html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Eterion APRS</title><link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><style>
body { margin: 0; background: #071a29; color: #e6f4fa; font: 18px/1.4 sans-serif; }
form { max-width: 20em; margin: 18vh auto 0; padding: 0 1.2em; }
input, button { box-sizing: border-box; width: 100%%; margin-top: .7em; padding: .7em; border: 1px solid #54809a; border-radius: 4px; font: inherit; }
button { border: 0; background: #ffb454; color: #071a29; font-weight: bold; }
p { color: #ffb454; min-height: 1.4em; }
</style></head><body><form method="post" action="/logowanie"><h1>Eterion APRS</h1>
<label for="h">Hasło</label><input id="h" name="haslo" type="password" autocomplete="off" autofocus required>
<button>Zaloguj</button><p role="alert">%s</p></form></body></html>'''


def private(address):
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return ip.version == 4 and (ip.is_private or ip.is_link_local)


def own(client, server):
    """Ten sam komputer wszedł przez swój adres w sieci: źródło i cel połączenia są te same."""
    return client == server and not client.startswith('127.')


def addresses():
    try:
        out = subprocess.check_output(['hostname', '-I'], stderr=subprocess.DEVNULL, timeout=5).decode()
    except (OSError, subprocess.SubprocessError):
        return []
    return [a for a in out.split() if private(a)]


def _hex(data):  # bytes.hex() jest dopiero od Pythona 3.5
    return ''.join('%02x' % b for b in data)


def _hash(password, salt):
    return _hex(hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), bytes.fromhex(salt), ROUNDS))


def _digest(token):
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


def _random():
    return _hex(os.urandom(32))


class Access(object):
    def __init__(self, main, path=None):
        self.main = main
        self.path = path or os.path.join(config.DIR, 'dostep.json')
        self.lock = threading.Lock()
        self.server = None
        self.home = None  # drugi serwer, tylko dla sieci lokalnej: gdy router psuje połączenia z portem przekierowanym ze świata
        self.public, self.ask_again = '', 0  # publiczny adres i kiedy można znów o niego zapytać
        self.error = ''
        self.tls = None  # ssl.SSLContext od pierwszego połączenia po https
        self.wrong = []  # (czas, adres) błędnych haseł z ostatniej minuty
        self.data = {'enabled': False, 'internet': False, 'port': 0, 'lan_port': 0, 'salt': '', 'hash': '', 'devices': {},
                     'password': ''}  # jawne, do podejrzenia w ustawieniach; logowanie sprawdza skrót
        try:
            with open(self.path, encoding='utf-8') as f:
                saved = json.load(f)
            self.data.update((k, saved[k]) for k, v in list(self.data.items()) if type(saved.get(k)) is type(v))
        except (OSError, ValueError, AttributeError):
            pass

    def _save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        temporary = self.path + '.tmp'
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w', encoding='utf-8') as f:
            json.dump(self.data, f)
        os.replace(temporary, self.path)

    def secure(self):
        """Ustawienia https; klucz i certyfikat powstają przy pierwszym użyciu (program openssl)."""
        with self.lock:
            if not self.tls:
                path = os.path.splitext(self.path)[0] + '.pem'
                if not os.path.exists(path):
                    self._certificate(path)
                context = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
                context.load_cert_chain(path)
                self.tls = context
            return self.tls

    def _certificate(self, path):
        parts = [path + '.klucz', path + '.cert']
        try:
            os.close(os.open(parts[0], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600))
            subprocess.check_call(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650',
                                   '-subj', '/CN=Eterion APRS', '-keyout', parts[0], '-out', parts[1]],
                                  stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
            with open(parts[1]) as f:
                cert = f.read()
            with open(parts[0], 'a') as f:
                f.write(cert)
            os.chmod(parts[0], 0o600)
            os.replace(parts[0], path)
        finally:
            for part in parts:
                if os.path.exists(part):
                    os.remove(part)

    def port(self):
        return self.data['port'] or self.default_port()

    def split(self):
        """Osobne porty: główny tylko dla świata. Gdy lokalnego nie udało się otworzyć, główny zostaje dla obu."""
        return bool(self.data['internet'] and self.home)

    def default_port(self):
        return self.main.server_address[1] + 1

    def ports(self, lan):
        """Porty, z których program teraz korzysta: (port, rodzaj, do czego, adresy); lan to adresy tego komputera w sieci."""
        main, found = self.main, []

        def add(port, what, hosts, kind='TCP', form='{}:{}'):
            found.append((port, kind, what, [form.format(host, port) for host in hosts]))
        add(main.server_address[1], 'strona programu lokalnie', ['127.0.0.1'], form=PAGE_URL)
        answerer = main.panel and main.panel.answerer
        if answerer and answerer.sock:
            add(answerer.where[1], 'szukanie tego serwera w sieci lokalnej', lan, 'UDP')
        if self.server:
            if self.split():
                add(self.port(), 'dostęp zdalny ze świata', [self.public or '[YOUR_EXTERNAL_IP]'], form=PAGE_URL)
            elif self.data['internet']:
                add(self.port(), 'dostęp lokalny i zdalny ze świata', lan + [self.public or '[YOUR_EXTERNAL_IP]'], form=PAGE_URL)
            else:
                add(self.port(), 'dostęp lokalny', lan, form=PAGE_URL)
        if self.home:
            add(self.data['lan_port'], 'dostęp lokalny', lan, form=PAGE_URL)
        if main.tunnel:
            if main.tunnel.port:
                add(main.tunnel.port, 'tunel do serwera, tylko na tym komputerze (numer losowy)', ['127.0.0.1'])
            add(main.tunnel.ssh['port'], 'połączenie wychodzące: SSH do serwera', [main.tunnel.ssh['host']])
        if main.engine:
            for name, what in (('direwolf', 'Direwolf'), ('aprsis', 'APRS-IS')):
                part = main.engine.config[name]
                if part['enabled']:
                    add(part['port'], what, [part['host']])
        return found

    def look_up(self):
        """Pyta serwis w internecie o publiczny adres; tylko przy włączonym dostępie ze świata i nie częściej, niż trzeba."""
        if not (self.server and self.data['internet']) or time.time() < self.ask_again:
            return
        self.ask_again = time.time() + 60
        try:
            with urllib.request.urlopen(urllib.request.Request(WHOAMI, headers={'User-Agent': 'Mozilla/5.0'}), timeout=8) as r:
                self.public = str(ipaddress.IPv4Address(r.read(64).decode('ascii').strip()))
            self.ask_again += 3540
        except (OSError, ValueError, http.client.HTTPException):
            self.public = ''

    def lan_hosts(self, lan=None):
        """Adresy z portem, pod którymi stronę widać w sieci lokalnej; pusto przy wyłączonym dostępie."""
        if not (self.home or self.server):
            return []
        port = self.data['lan_port'] if self.home else self.port()
        return ['{}:{}'.format(a, port) for a in (addresses() if lan is None else lan)]

    def status(self):
        lan = addresses()
        return {'enabled': self.data['enabled'], 'internet': self.data['internet'], 'port': self.port(), 'lan_port': self.data['lan_port'], 'default': self.default_port(), 'password': bool(self.data['hash']), 'error': self.error, 'public': self.public,
                'devices': len(self.data['devices']), 'ports': self.ports(lan),
                'addresses': ['http://{}/'.format(host) for host in self.lan_hosts(lan)]}

    def change(self, data):
        password = data.get('password')
        port = data.get('port', self.data['port']) or 0  # 0: domyślny, idzie za portem strony
        lan_port = data.get('lan_port', self.data['lan_port']) or 0  # 0: wyłączony
        for p in (port, lan_port):
            if type(p) is not int or p and not 1024 <= p <= 65535 or p == self.main.server_address[1]:
                raise ConfigError('Port musi być liczbą od 1024 do 65535, inną niż {}'.format(self.main.server_address[1]))
        if lan_port == (port or self.default_port()):
            raise ConfigError('Port w sieci lokalnej musi być inny niż {}'.format(lan_port))
        port = 0 if port == self.default_port() else port
        with self.lock:
            if password:
                if not isinstance(password, str) or not SHORTEST <= len(password) <= 200:
                    raise ConfigError('Hasło musi mieć co najmniej {} znaków'.format(SHORTEST))
                salt = _random()
                self.data.update(salt=salt, hash=_hash(password, salt), devices={}, password=password)
            if data.get('enabled') is True and not self.data['hash']:
                raise ConfigError('Najpierw wpisz hasło')
            self.data['enabled'] = data.get('enabled') is True
            closed = self.data['internet'] and data.get('internet') is False
            self.data['internet'] = data.get('internet', self.data['internet']) is True
            moved = (port, lan_port) != (self.data['port'], self.data['lan_port'])
            self.data.update(port=port, lan_port=lan_port)
            self._save()
        if password or closed or moved:
            self.stop()  # nowe hasło, port i odcięcie internetu rozłączają także już połączonych
        self.apply()

    def apply(self):
        if not self.data['enabled']:
            return self.stop()
        if not self.data['hash']:
            return
        self.error = ''
        self.server = self.server or self._open(self.port())
        if self.data['lan_port']:
            self.home = self.home or self._open(self.data['lan_port'], True)

    def _open(self, port, home=False):
        try:
            server = LanServer(('0.0.0.0', port), self, home)
        except OSError as e:
            self.error = ' '.join(filter(None, (self.error, 'Port {} jest zajęty: {}.'.format(port, e.strerror or e))))
            return None
        threading.Thread(target=server.serve_forever, name='dostep', daemon=True).start()
        return server

    def stop(self):
        servers, self.server, self.home, self.error = (self.server, self.home), None, None, ''
        for server in filter(None, servers):
            server.shutdown()
            server.server_close()
            server.drop()

    def login(self, password, address):
        """Nowy klucz do ciasteczka albo None. Zgłasza ConfigError przy zbyt wielu próbach."""
        with self.lock:  # po kolei, żeby zgadywanie nie zajęło całego procesora
            now = time.time()
            self.wrong = [w for w in self.wrong if now - w[0] < 60]
            # razem osobno dla sieci lokalnej i internetu, żeby zgadujący z zewnątrz nie zablokował domowników
            if sum(private(w[1]) == private(address) for w in self.wrong) >= TRIES_ALL or sum(w[1] == address for w in self.wrong) >= TRIES:
                raise ConfigError('Za dużo błędnych prób. Spróbuj za minutę')
            if not self.data['hash'] or len(password) > 200 \
                    or not hmac.compare_digest(_hash(password, self.data['salt']), self.data['hash']):
                self.wrong.append((now, address))
                return None
            token = _random()
            devices = sorted(((e, d) for d, e in self.data['devices'].items() if e > now), reverse=True)[:DEVICES - 1]
            self.data['devices'] = dict((d, e) for e, d in devices)
            self.data['devices'][_digest(token)] = now + DAYS * 86400
            self._save()
            return token

    def valid(self, token):
        return bool(token) and self.data['devices'].get(_digest(token), 0) > time.time()


# Połączenia naraz: z jednego adresu i razem. Każde to osobny wątek, także przed zalogowaniem.
PER_ADDRESS, CONNECTIONS = 16, 64


class LanServer(web.ThreadingMixIn, web.HTTPServer):
    daemon_threads = True
    request_queue_size = 32
    home = False  # port tylko dla sieci lokalnej, także przy włączonym dostępie z internetu

    def __init__(self, address, access, home=False):
        self.access = access
        self.home = home
        self.open = {}  # połączenie -> adres
        super(LanServer, self).__init__(address, LanHandler)

    def __getattr__(self, name):  # silnik, tunel, mapa i reszta są wspólne z głównym serwerem
        if name in ('access', 'open'):
            raise AttributeError(name)
        return getattr(self.access.main, name)

    def internet(self):
        return self.access.data['internet'] and not self.home

    def verify_request(self, request, client_address):
        address = client_address[0]
        wanted = private(address) or self.internet()
        others = list(self.open.values())
        return wanted and len(others) < CONNECTIONS and others.count(address) < PER_ADDRESS

    def process_request(self, request, client_address):
        self.open[request] = client_address[0]
        super(LanServer, self).process_request(request, client_address)

    def shutdown_request(self, request):
        self.open.pop(request, None)
        super(LanServer, self).shutdown_request(request)

    def drop(self):
        for s in list(self.open):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def handle_error(self, request, client_address):
        pass


class LanHandler(web.Handler):
    timeout = 20  # niedokończone zapytanie nie może długo zajmować miejsca

    def setup(self):
        """Https poznajemy po pierwszym bajcie (22: początek uzgadniania TLS), więc oba działają na jednym porcie."""
        plain = self.request
        plain.settimeout(self.timeout)
        if plain.recv(1, socket.MSG_PEEK) == b'\x16':
            context = self.server.access.secure()
            self.request = context.wrap_socket(plain, server_side=True, do_handshake_on_connect=False)
            self.server.open.pop(plain, None)  # wrap_socket zabrał mu połączenie
            self.server.open[self.request] = self.client_address[0]
            try:
                self.request.do_handshake()
            except Exception:
                self._close_tls()
                raise
        super(LanHandler, self).setup()

    def finish(self):
        try:
            super(LanHandler, self).finish()
        finally:
            self._close_tls()

    def _close_tls(self):
        if isinstance(self.request, ssl.SSLSocket):
            self.server.open.pop(self.request, None)
            self.request.close()

    def parse_request(self):
        """Na porcie tylko dla świata gość z sieci lokalnej dostaje wyłącznie przekierowanie na jej port."""
        if not super(LanHandler, self).parse_request():
            return False
        access = self.server.access
        if self.server.home or not access.split() or not private(self.client_address[0]):
            return True
        self.close_connection = True
        host = urllib.parse.urlsplit('//' + self.headers.get('Host', '')).hostname or ''
        if self.command in ('GET', 'HEAD') and private(host):
            scheme = 'https' if isinstance(self.request, ssl.SSLSocket) else 'http'
            self.redirect('{}://{}:{}/'.format(scheme, host, access.data['lan_port']))
        else:
            self._send(403, {'error': 'Niedozwolony adres'})
        return False

    def _client(self):
        return None

    def _allowed(self):
        """W samej sieci lokalnej tylko adres liczbowy: nazwa mogłaby należeć do obcej strony (DNS rebinding).

        Z internetu dozwolona jest każda (np. DynDNS), bo i tak można wejść wprost, a ciasteczko nie przejdzie na obcą."""
        host = self.headers.get('Host', '')
        origin = self.headers.get('Origin')
        return (self.server.internet() or private(urllib.parse.urlsplit('//' + host).hostname or '')) \
            and (origin is None or urllib.parse.urlsplit(origin).netloc == host)

    def _logged(self):
        try:
            cookie = http.cookies.SimpleCookie(self.headers.get('Cookie', '')).get(COOKIE)
        except http.cookies.CookieError:
            return False
        return self.server.access.valid(cookie and cookie.value)

    def _login_page(self, code=200, text=''):
        self._send(code, (PAGE % text).encode('utf-8'), 'text/html; charset=utf-8')

    def do_GET(self):
        if not self._allowed():
            return self._send(403, {'error': 'Niedozwolony adres'})
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        # na tym komputerze pełna strona lokalna, a nie okrojona i po haśle
        if path in ('/', '/index.html', '/logowanie') and own(self.client_address[0], self.connection.getsockname()[0]):
            return self.redirect('http://127.0.0.1:{}/'.format(self.server.access.main.server_address[1]))
        if not self._logged() and path not in ICONS:
            return self._login_page() if path in ('/', '/index.html', '/logowanie') else self._send(401, {'error': 'Zaloguj się'})
        if path in ('/logowanie', '/tryb', '/tryb/'):
            return self.redirect('/')
        if path == '/tryb/widok.js':  # wygląd telefonu jest jego własny, nie z okna na komputerze
            return self._send(200, b"document.documentElement.classList.add('z-telefonu');", 'application/javascript')
        if path.startswith('/tryb/') and path not in OPEN:
            return self._send(403, {'error': 'Z telefonu niedostępne'})
        if path.startswith('/dzwieki/') and path[9:-4] in dzwiek.KINDS and path.endswith('.wav'):  # gra je telefon
            with open(dzwiek.sound_file(path[9:-4]), 'rb') as f:
                return self._send(200, f.read(), 'audio/wav')
        if path == '/api/events':  # bez liczenia: przy samym telefonie dźwięki w tle grają dalej
            return self._remote() or self._get_events()
        super(LanHandler, self).do_GET()

    do_HEAD = do_GET

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == '/logowanie':
            return self._login()
        if not self._logged() or path in web.POST_HERE or path.startswith('/tryb') or path == '/api/serwer':
            self.close_connection = True
            return self._send(403 if self._logged() else 401, {'error': 'Z telefonu niedostępne' if self._logged() else 'Zaloguj się'})
        super(LanHandler, self).do_POST()

    def _login(self):
        self.close_connection = True
        try:
            length = int(self.headers.get('Content-Length', ''))
        except ValueError:
            length = -1
        if not self._allowed() or not 0 <= length <= 4096:
            return self._send(403, {'error': 'Niedozwolone zapytanie'})
        password = urllib.parse.parse_qs(self.rfile.read(length).decode('utf-8', 'replace')).get('haslo', [''])[0]
        try:
            token = self.server.access.login(password, self.client_address[0])
        except ConfigError as e:
            return self._login_page(429, str(e))
        if not token:
            return self._login_page(401, 'Złe hasło')
        self._send(303, b'', 'text/plain', [('Location', '/'), ('Cache-Control', 'no-store'), (
            'Set-Cookie', '{}={}; Path=/; Max-Age={}; HttpOnly; SameSite=Strict'.format(COOKIE, token, DAYS * 86400))])
