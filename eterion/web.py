"""Interfejs w przeglądarce: pliki, API i strumień zdarzeń (Server-Sent Events)."""
import json
import logging
import mimetypes
import os
import queue
import re
import shutil
import sqlite3
import sys
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn

from . import aktualizacja, autostart, BUILD, SERVER_NAMES, VERSION, console, dzwiek, komputer, library, mapget, modes, png, podsluch, pomoc, remote, szukaj, tlo, tray, tunnel, widok
from .config import DATA_DIR, ConfigError
from .core import Engine
from .decode import finite

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static')
mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('font/woff', '.woff')
RANGE = re.compile(r'^bytes=(\d+)-(\d*)$')
BIG = (library.MAX + library.MAX_THUMB) * 4 // 3 + 4096  # oryginał i miniatura w base64

# Adresy i metody klasy Handler. HERE: zawsze odpowiada ten komputer, także w trybie „interfejs”;
# pozostałe w tym trybie idą tunelem do serwera. Nowy adres wystarczy dopisać tutaj.
GET_HERE = {
    '/tryb': '_get_mode_page',
    '/tryb/stan': '_get_mode',
    '/tryb/dzwiek': '_get_sounds',
    '/tryb/aktualizacja': '_get_update',
    '/tryb/do-wyslania': '_get_outgoing',
    '/tryb/dostep': '_get_access',
    '/tryb/adres': '_get_public',
    '/tryb/haslo': '_get_password',
    '/tryb/ikona': '_get_icon',
    '/tryb/podsluch': '_get_listen',
    '/tryb/widok.js': '_get_view',
    '/tryb/instrukcja.pdf': '_get_manual_pl',
    '/tryb/manual.pdf': '_get_manual_en',
}
GET = {
    '/api/state': '_get_state',
    '/api/events': '_get_events',
    '/api/nieprzeczytane': '_get_unread',
    '/api/podsluch': '_get_radio',
    '/api/serwer': '_get_abilities',
    '/api/spammers': '_get_spammers',
    '/api/tracks': '_get_tracks',
    '/api/console': '_get_console',
    '/api/map': '_get_map_state',
    '/api/library': '_get_library',
    '/api/paths': '_get_paths',
    '/api/composed': '_get_composed',
    '/map.pmtiles': '_get_map',
    '/wyglad.js': '_get_look',
}
GET_UNDER = (  # reszta adresu jest argumentem metody
    ('/api/frames/', '_get_frames'),
    ('/api/station/', '_get_station'),
    ('/api/frame/', '_get_frame'),
    ('/api/paths/', '_get_paths'),
    ('/api/chat/', '_get_chat'),
    ('/api/packets/', '_get_packets'),
    ('/api/beacon-frames/', '_get_beacon_frames'),
    ('/api/bulletin-frames/', '_get_bulletin_frames'),
    ('/api/library/', '_get_library_file'),
    ('/api/thumb/', '_get_library_thumb'),
)
POST_HERE = {
    '/api/quit': '_post_quit',
    '/tryb/restart': '_post_restart_here',
    '/tryb/przegladarka': '_post_browser',
    '/tryb/instrukcja': '_post_manual',
    '/tryb/wyslij': '_post_outgoing',
    '/tryb/widok': '_post_view',
    '/tryb/obrazek': '_post_picture',
    '/tryb/autostart': '_post_autostart',
    '/tryb/dzwiek': '_post_sound',
    '/tryb/aktualizacja': '_post_update',
    '/tryb/dostep': '_post_access',
    '/tryb/ikona': '_post_icon',
    '/tryb/szukaj': '_post_search',
    '/tryb/ustaw': '_post_mode',
    '/tryb/zaufaj': '_post_mode',
}
POST = {
    '/api/remote': '_post_look',
    '/api/serwer': '_post_restart',
    '/api/clear': '_post_clear',
    '/api/config': '_post_config',
    '/api/beacons': '_post_beacons',
    '/api/block': '_post_block',
    '/api/beacon': '_post_beacon',
    '/api/place': '_post_place',
    '/api/message': '_post_message',
    '/api/message/size': '_post_message_size',
    '/api/chat': '_post_chat',
    '/api/image': '_post_image',
    '/api/image/size': '_post_image_size',
    '/api/library': '_post_library',
    '/api/library/delete': '_post_library_delete',
    '/api/mail/test': '_post_mail_test',
    '/api/bulletin': '_post_bulletin',
    '/api/query': '_post_query',
    '/api/compose': '_post_compose',
    '/api/map/start': '_post_map_start',
    '/api/map/stop': '_post_map_stop',
}


class MapFile(object):
    """Plik mapy offline i jego pobieranie."""

    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.running = False
        self.cancel = False
        self.message = ''
        self.done = self.total = 0

    def status(self):
        try:
            size = os.path.getsize(self.path)
            version = int(os.path.getmtime(self.path))
        except OSError:
            size = version = 0
        return {'size': size, 'version': version, 'running': self.running, 'message': self.message,
                'done': self.done, 'total': self.total, 'path': self.path,
                'partial': os.path.exists(self.path + '.part')}

    def start(self):
        with self.lock:
            if self.running:
                return
            self.running, self.cancel, self.done, self.total = True, False, 0, 0
            self.message = 'Sprawdzam, co trzeba pobrać'
        thread = threading.Thread(target=self._run, name='mapa')
        thread.daemon = True
        thread.start()

    def _run(self):
        def progress(done, total):
            self.done, self.total, self.message = done, total, 'Pobieram mapę Polski'
        try:
            finished = mapget.download(self.path, progress=progress, stopped=lambda: self.cancel)
            self.message = 'Mapa jest gotowa' if finished else 'Pobieranie wstrzymane'
        except Exception as e:  # wątek w tle: błąd ma zobaczyć użytkownik
            self.message = str(e) or type(e).__name__
        self.running = False


def to_json(data):
    """Bezpiecznik: inf i NaN to nie JSON, więc w razie czego usuwamy je zamiast wysłać stronie błąd."""
    try:
        return json.dumps(data, allow_nan=False)
    except ValueError:
        return json.dumps(finite(data))


class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    request_queue_size = 32

    def __init__(self, address, engine, map_path):
        self.engine = engine  # None w trybie „interfejs” i przed wyborem trybu
        self.tunnel = None
        self.remote = remote.Remote(self._publish)  # podłączone interfejsy z innych komputerów
        self.panel = None  # modes.Panel, gdy można zmieniać tryb pracy
        self.icon = None  # tray.Ikona: ikona przy zegarze
        self.access = None  # dostep.Access: dostęp zdalny w sieci lokalnej
        self.map = MapFile(map_path)
        self.library = os.path.join(DATA_DIR, 'biblioteka')
        self.updater = aktualizacja.Updater(self._restart)
        self.outgoing = None  # obrazek z menedżera plików, który odbierze pierwsza strona: (nazwa, rodzaj, bajty)
        self.pages = 0  # strony otwarte na tym komputerze: przy żadnej dźwięki gra tlo.py
        self.pages_lock = threading.Lock()
        self.console_path = os.path.join(DATA_DIR, 'direwolf.log')
        super(Server, self).__init__(address, Handler)

    def _publish(self, kind, data):
        engine = self.engine
        if engine:
            engine._publish(kind, data)

    def _restart(self):
        if self.panel and self.panel.restart:
            self.panel.restart()
            self.shutdown()

    def count_page(self, change):
        with self.pages_lock:
            self.pages += change

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):  # zerwane połączenia przeglądarki to nie błąd
            logging.getLogger(__name__).warning('Błąd przy zapytaniu', exc_info=True)


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = SERVER_NAMES[0] + VERSION
    timeout = 60
    wbufsize = -1  # bez bufora zapis w Pythonie do 3.5 wysyła czasem tylko początek, a duża odpowiedź dochodzi ucięta

    def log_message(self, *args):
        pass

    def end_headers(self):
        # obca strona nie pokaże panelu w ramce; drugi nagłówek CSP zaostrza pierwszy, nie zastępuje go
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        super(Handler, self).end_headers()

    def _allowed(self):
        """Broni przed obcą stroną otwartą w tej samej przeglądarce (DNS rebinding, CSRF)."""
        name = urllib.parse.urlsplit('//' + self.headers.get('Host', '')).hostname
        if name not in ('localhost', '127.0.0.1', self.server.server_address[0]):
            return False
        origin = self.headers.get('Origin')
        return origin is None or urllib.parse.urlsplit(origin).netloc == self.headers.get('Host')

    def _send(self, code, body, kind='application/json; charset=utf-8', headers=()):
        if not isinstance(body, bytes):
            body = to_json(body).encode('utf-8')
        self.code = code
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        for k, v in headers or (('Cache-Control', 'no-store'),):
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)
        self.wfile.flush()  # po odpowiedzi program bywa od razu zamykany

    def do_GET(self):
        if not self._allowed():
            return self._send(403, {'error': 'Niedozwolony adres'})
        refused = self._refused()
        if refused:
            return self._send(*refused)
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        action = GET_HERE.get(path)
        if action:
            return getattr(self, action)()
        if path.startswith('/tryb/'):  # zawsze z tego komputera, także gdy reszta strony idzie z serwera
            return self._static('/tryb/index.html' if path == '/tryb/' else path)
        if path == '/api/events' and not self._query('tlo') and not self._client():
            self.server.count_page(1)
            try:
                return self._remote() or self._get_events()
            finally:
                self.server.count_page(-1)
        if self._remote():
            return
        action = GET.get(path)
        if action:
            return getattr(self, action)()
        for start, action in GET_UNDER:
            if path.startswith(start):
                return getattr(self, action)(path[len(start):])
        self._static(path)

    do_HEAD = do_GET

    def _client(self):
        return remote.client(self.headers.get(tunnel.MARK))

    def _refused(self):
        """(kod, treść) odmowy dla interfejsu z innego komputera albo None. Przyjmuje je tylko tryb serwer."""
        name = self._client()
        if not name:
            return None
        if self.server.panel and self.server.panel.mode != 'serwer':
            return 409, {'error': 'Ten komputer nie jest w trybie Serwer, więc nie przyjmuje interfejsów'}
        if self.server.remote.full(name):
            return 503, {'error': remote.FULL}

    def do_POST(self):
        self.code, self.posted = None, None
        try:
            self._post()
        except sqlite3.Error as e:  # np. pełny dysk
            if self.code is None:
                self._send(500, {'error': 'Nie można zapisać w bazie: {}'.format(e)})
        except Exception:  # błąd w programie ma dojść do strony jako błąd, a nie jako zerwane połączenie
            if self.code is not None:
                raise
            logging.getLogger(__name__).warning('Błąd przy zapytaniu %s', self.path, exc_info=True)
            self._send(500, {'error': 'Błąd programu. Szczegóły są w dzienniku na komputerze z radiem.'})
        if self.code == 200 and self._client() and self.server.engine:
            self.server.remote.action(self._client(), self.path, self.posted)

    def _post(self):
        try:
            length = int(self.headers.get('Content-Length', ''))
        except ValueError:
            length = -1
        most = BIG if self.path == '/api/library' and self._allowed() else 524288  # obrazek 600×600 w szarościach to 480 kB
        if not 0 <= length <= most:
            self.close_connection = True
            return self._send(400, {'error': 'Złe zapytanie'})
        body = self.rfile.read(length)
        if not self._allowed() or not self.headers.get('Content-Type', '').startswith('application/json'):
            return self._send(403, {'error': 'Niedozwolone zapytanie'})
        refused = self._refused()
        if refused:
            return self._send(*refused)
        try:
            data = self.posted = json.loads(body.decode('utf-8'))
        except ValueError:
            return self._send(400, {'error': 'Złe zapytanie'})
        if self.path in POST_HERE:
            return getattr(self, POST_HERE[self.path])(data if isinstance(data, dict) else {})
        if self._remote(body):
            return
        if self.path not in POST:
            return self._send(404, {'error': 'Nie ma takiego adresu'})
        try:
            getattr(self, POST[self.path])(data if isinstance(data, dict) else {})
        except ConfigError as e:
            self._send(400, {'error': str(e)})

    def _query(self, name):
        """Parametr z adresu, '' gdy go nie ma."""
        return urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get(name, [''])[0]

    # --- GET: ten komputer ---

    def _get_mode_page(self):
        self.redirect('/tryb/')

    def _get_mode(self):
        panel = self.server.panel
        if not panel:
            return self._send(404, {'error': 'Nie ma takiej strony'})
        access = self.server.access
        self._send(200, dict(panel.status(), version=VERSION, port=self.server.server_address[1],
                             lan=access.lan_hosts() if access else [],
                             remote=self.server.remote.windows, autostart=autostart.enabled()))

    def _get_sounds(self):
        self._send(200, dict(dzwiek.status(), mode=self._mode_name()))

    def _get_view(self):
        """Zapisany stan kontrolek, a za nim skrypt, który go przywraca."""
        with open(os.path.join(STATIC, 'tryb', 'widok.js'), 'rb') as f:
            body = 'window.zapisanyWidok = {};\n'.format(json.dumps(widok.load())).encode('utf-8') + f.read()
        self._send(200, body, 'application/javascript; charset=utf-8')

    # --- GET: program z radiem ---

    def _get_look(self):
        """Motyw i kolory mapy z ustawień, a za nimi skrypt, który je zakłada, zanim strona się pokaże."""
        look = dict((k, self.server.engine.config[k]) for k in ('theme', 'map_tone'))
        with open(os.path.join(STATIC, 'wyglad.js'), 'rb') as f:
            body = 'window.zapisanyWyglad = {};\n'.format(json.dumps(look)).encode('utf-8') + f.read()
        self._send(200, body, 'application/javascript; charset=utf-8')

    def _get_state(self):
        wolf = self.server.engine.direwolf
        self._send(200, dict(
            self.server.engine.snapshot(), direwolf_here=bool(wolf and shutil.which(wolf.program)),  # bez niego nie ma „Monitora”
            map=self.server.map.status(), version=VERSION, build=BUILD, boot=modes.BOOT,
            mode=self._mode_name(), remote=dict(self.server.remote.snapshot(), me=self._client())))

    def _get_unread(self):
        self._send(200, self.server.engine.store.unread())

    def _get_abilities(self):
        self._send(200, self._abilities())

    def _get_tracks(self):
        self._send(200, self.server.engine.tracks())

    def _get_spammers(self):
        self._send(200, self.server.engine.spammers())

    def _get_console(self):
        position = self._query('od')
        position = int(position) if re.match(r'^[0-9]{1,15}$', position) else None
        self._send(200, console.read(self.server.console_path, position, self._query('plik')))

    def _get_map_state(self):
        self._send(200, self.server.map.status())

    def _get_paths(self, peer=''):
        self._send(200, self.server.engine.paths(peer.upper() or None))

    def _get_composed(self):
        self._send(200, {'rows': self.server.engine.store.composed()})

    def _get_frames(self, before):
        """Starsze ramki przy przewijaniu listy."""
        if not re.match(r'^[0-9]{1,15}$', before):
            return self._send(404, {'error': 'Nie ma takiej ramki'})
        frames, following = self.server.engine.listed_frames(int(before), hidden=self._query('ukryte').split(','),
                                                             text=self._query('tekst'))
        self._send(200, {'frames': frames, 'next': following})

    def _get_station(self, name):
        data = self.server.engine.station(name)
        self._send(200 if data else 404, data or {'error': 'Nie ma takiej stacji'})

    def _get_frame(self, rest):
        name, _, ts = rest.rpartition('/')  # nazwa obiektu może mieć w sobie „/”
        try:
            ts = float(ts)
        except ValueError:
            return self._send(404, {'error': 'Nie ma takiej ramki'})
        self._send(200, self.server.engine.point_frame(name, ts))

    def _get_packets(self, message_id):
        self._send(200, self.server.engine.message_packets(message_id))

    def _get_beacon_frames(self, call):
        self._send(200, self.server.engine.beacon_frames(call))

    def _get_bulletin_frames(self, bulletin_id):
        self._send(200, self.server.engine.bulletin_frames(bulletin_id))

    def _get_chat(self, peer):
        self._send(200, self.server.engine.chat_messages(peer))

    # --- POST: ten komputer ---

    def _post_quit(self, data):  # w trybie „interfejs” zamyka tylko interfejs, serwer działa dalej
        self._send(200, {})
        self._shutdown()

    def _post_outgoing(self, data):
        """Obrazek wskazany w menedżerze plików (eterion --wyslij); strona pyta potem, do kogo go wysłać."""
        path = data.get('path')
        try:
            if not isinstance(path, str) or not os.path.isabs(path) or not os.path.isfile(path):
                raise ValueError('Nie ma takiego pliku')
            if os.path.getsize(path) > library.MAX:
                raise ValueError('Plik jest za duży')
            with open(path, 'rb') as f:
                body = f.read()
        except (OSError, ValueError) as e:
            return self._send(400, {'error': str(e)})
        kind = library.kind(body)
        if not kind:
            return self._send(400, {'error': 'To nie jest obrazek, który umiem otworzyć'})
        self.server.outgoing = os.path.basename(path), library.KINDS[kind], body
        self._send(200, {})

    def _get_outgoing(self):
        """Oddaje obrazek raz, żeby odświeżona strona nie pytała o niego ponownie."""
        if self.command != 'GET' or not self.server.outgoing:
            return self._send(404, {'error': 'Nie ma obrazka do wysłania'})
        (name, kind, body), self.server.outgoing = self.server.outgoing, None
        self._send(200, body, kind, [('Cache-Control', 'no-store'), ('X-Nazwa', urllib.parse.quote(name))])

    def _post_browser(self, data):
        """Ta sama strona w zwykłej przeglądarce: z własnego okna adresy panelu do niej nie wychodzą."""
        url = 'http://127.0.0.1:{}/'.format(self.server.server_address[1])
        threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()  # przeglądarka potrafi długo wstawać
        self._send(200, {})

    def _get_manual_pl(self):
        self._get_manual('pl')

    def _get_manual_en(self):
        self._get_manual('en')

    def _get_manual(self, lang):
        found = pomoc.path(lang)
        if not found:
            return self._send(404, {'error': 'Nie ma tej instrukcji'})
        with open(found, 'rb') as f:
            self._send(200, f.read(), 'application/pdf')

    def _post_manual(self, data):
        """Z własnego okna, które PDF-ów nie pokazuje: otwiera ją program do PDF na tym komputerze."""
        lang = data.get('lang')
        if lang not in ('pl', 'en') or not pomoc.path(lang):
            return self._send(404, {'error': 'Nie ma tej instrukcji'})
        try:
            process = pomoc.show(lang)
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się otworzyć instrukcji: {}'.format(e)})
        threading.Thread(target=process.wait, daemon=True).start()
        self._send(200, {})

    def _post_restart_here(self, data):  # program na tym komputerze; ten z radiem restartuje /api/serwer
        if not self.server.panel or not self.server.panel.restart:
            return self._send(400, {'error': 'Program nie może sam się uruchomić ponownie'})
        self._send(200, {})
        self.server.panel.restart()
        self._shutdown()

    def _post_picture(self, data):
        """Obrazek z rozmowy do „Pobranych” na tym komputerze: własne okno nie umie pobierać plików jak przeglądarka."""
        try:
            Engine.picture(data)
            path = png.downloads()
            name = png.save(path, str(data.get('peer'))[:20], float(data.get('ts')), data)
        except ConfigError as e:
            return self._send(400, {'error': str(e)})
        except (TypeError, ValueError, OverflowError):
            return self._send(400, {'error': 'Złe zapytanie'})
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się zapisać: {}'.format(e)})
        self._send(200, {'path': os.path.join(path, name)})

    def _post_view(self, data):
        try:
            widok.save(data)
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się zapisać: {}'.format(e)})
        self._send(200, {})

    def _post_autostart(self, data):
        if not self.server.panel:
            return self._send(404, {'error': 'Nie ma takiego adresu'})
        try:
            autostart.set_enabled(data.get('on') is True)
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się zapisać autostartu: {}'.format(e)})
        self._send(200, {'autostart': autostart.enabled()})

    def _post_sound(self, data):  # gra na tym komputerze, nie na serwerze
        self._send(200, {'played': dzwiek.play(data.get('kind'), data.get('speaker') is True)})

    def _get_update(self):
        self._send(200, self.server.updater.status())

    def _post_update(self, data):
        if data.get('what') == 'instaluj':
            self.server.updater.start()
        else:
            self.server.updater.check()
        self._send(200, self.server.updater.status())

    def _get_access(self):
        self._send(200, self.server.access.status())

    def _get_public(self):
        self.server.access.look_up()
        self._get_access()

    def _get_password(self):
        self._send(200, {'password': self.server.access.data['password']})

    def _post_access(self, data):
        try:
            self.server.access.change(data)
        except ConfigError as e:
            return self._send(400, {'error': str(e)})
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się zapisać: {}'.format(e)})
        self._send(200, self.server.access.status())

    def _get_icon(self):
        self._send(200, {'miejsce': tray.miejsce_ikony()})

    def _post_icon(self, data):
        if not self.server.icon:
            return self._send(404, {'error': 'Nie ma takiego adresu'})
        try:
            self.server.icon.change(data.get('miejsce'))
        except ConfigError as e:
            return self._send(400, {'error': str(e)})
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się zapisać: {}'.format(e)})
        self._get_icon()

    def _post_search(self, data):  # serwery w sieci, dla strony wyboru trybu
        try:
            self._send(200, {'servers': szukaj.search()})
        except OSError:
            self._send(503, {'error': 'Ten komputer nie jest podłączony do sieci'})

    # --- POST: program z radiem. ConfigError zamienia na odpowiedź _post ---

    def _post_look(self, data):  # co ma otwarte interfejs z innego komputera
        if self._client() and isinstance(self.posted, dict):
            self.server.remote.look(self._client(), data)
        self._send(200, {})

    def _post_clear(self, data):
        if data.get('what') == 'frames':
            name = data.get('name')
            self.server.engine.clear_frames(name if isinstance(name, str) else None)
        elif data.get('what') == 'old-frames':
            self.server.engine.clear_old_frames()
        elif data.get('what') == 'disk-frames':
            self.server.engine.wipe_frames()
        elif data.get('what') == 'stations':
            self.server.engine.clear_stations()
        elif data.get('what') == 'chats':
            self.server.engine.clear_chats()
        else:
            return self._send(400, {'error': 'Złe zapytanie'})
        self._send(200, {})

    def _save_settings(self, action):
        try:
            self._send(200, action())
        except OSError as e:
            self._send(500, {'error': 'Nie udało się zapisać ustawień: {}'.format(e)})

    def _post_config(self, data):
        self._save_settings(lambda: self.server.engine.set_config(self.posted))

    def _post_beacons(self, data):
        self._save_settings(lambda: self.server.engine.set_beacons(data.get('beacons')))

    def _post_block(self, data):
        self._save_settings(lambda: {'blocked': self.server.engine.block(data.get('call'), data.get('on') is not False)})

    def _post_beacon(self, data):
        self._send(200, self.server.engine.send_beacon(data.get('call') or None))

    def _post_place(self, data):
        self.server.engine.locate(data.get('source'), data.get('lat'), data.get('lon'), data.get('accuracy'))
        self._send(200, {})

    def _post_message(self, data):
        self._send(200, self.server.engine.chat_send(data.get('to'), data.get('text') or '', data))

    def _post_message_size(self, data):
        self._send(200, self.server.engine.message_size(data.get('text') or '', data))

    def _post_chat(self, data):
        if data.get('action') not in ('path', 'read', 'clear', 'delete', 'cancel', 'retry', 'push', 'remove'):
            return self._send(400, {'error': 'Złe zapytanie'})
        message_id = data.get('id')
        self.server.engine.chat_action(data['action'], data.get('peer'), data.get('path'),
                                       message_id if isinstance(message_id, int) else None, data.get('ways'))
        self._send(200, {})

    def _post_image(self, data):
        self._send(200, self.server.engine.image_send(data.get('to'), data))

    def _post_image_size(self, data):
        self._send(200, self.server.engine.image_size(data))

    def _post_library(self, data):
        try:
            name = library.add(self.server.library, data.get('title'), data.get('data'), data.get('thumb'))
        except ValueError as e:
            return self._send(400, {'error': str(e)})
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się zapisać pliku: {}'.format(e)})
        self._send(200, {'name': name})

    def _post_library_delete(self, data):
        try:
            library.remove(self.server.library, data.get('name'))
        except OSError as e:
            return self._send(500, {'error': 'Nie udało się usunąć pliku: {}'.format(e)})
        self._send(200, {})

    def _post_mail_test(self, data):
        self.server.engine.mail_test()
        self._send(200, {})

    def _post_bulletin(self, data):
        engine = self.server.engine
        action, bulletin_id = data.get('action'), data.get('id') if isinstance(data.get('id'), int) else None
        if action == 'stop':
            engine.bulletin_stop(bulletin_id)
        elif action == 'delete':
            engine.bulletin_delete(bulletin_id)
        elif action == 'read':
            engine.bulletins_read()
        else:
            engine.bulletin_send(data.get('slot'), data.get('text'), data.get('path'), data.get('repeat'),
                                 data.get('ways'))
        self._send(200, {})

    def _post_query(self, data):
        self._send(200, self.server.engine.query(str(data.get('code')), data.get('to'), data.get('heard'),
                                                 data.get('digi') is True))

    def _post_compose(self, data):
        self._send(200, self.server.engine.composer.action(data))

    def _post_map_start(self, data):
        self.server.map.start()
        self._get_map_state()

    def _post_map_stop(self, data):
        self.server.map.cancel = True
        self._get_map_state()

    # --- wspólne ---

    def _mode_name(self):
        return self.server.panel.mode if self.server.panel else 'normalny'

    def _shutdown(self):
        threading.Thread(target=self.server.shutdown).start()

    def redirect(self, where):
        self._send(302, b'', 'text/plain', [('Location', where), ('Cache-Control', 'no-store')])

    def _remote(self, body=None):
        """Zwraca True, gdy odpowiedział serwer albo gdy nie ma jeszcze kto odpowiadać."""
        there = self.server.tunnel
        if there is None and self.server.engine is not None:
            return False
        if there is None or self.headers.get(tunnel.MARK):  # znacznik: interfejs połączony sam ze sobą
            if self.path == '/':
                self.redirect('/tryb/?czekam')
            else:
                self._send(503, {'error': 'Wybierz tryb pracy'})
        else:
            tunnel.forward(self, there, body)
        return True

    def _post_mode(self, data):
        if not self.server.panel:
            return self._send(404, {'error': 'Nie ma takiego adresu'})
        try:
            if self.path == '/tryb/zaufaj':
                self.server.panel.trust(data)
            else:
                self.server.panel.choose(data)
            self._send(200, self.server.panel.status())
        except ConfigError as e:
            return self._send(400, {'error': str(e)})
        except Exception as e:  # np. baza albo zapis pliku: powód ma zobaczyć użytkownik
            return self._send(500, {'error': 'Nie udało się zmienić trybu: {}'.format(e)})

    def _get_events(self):
        engine = self.server.engine
        q = engine.subscribe()
        self.close_connection = True
        background = self._query('tlo')  # tylko dźwięki, bez okna: nie liczy się jako podłączony interfejs
        name = None if background else self._client()
        if name:
            self.server.remote.opened(name)
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(b'retry: 2000\n\n')
            self.wfile.flush()
            while not getattr(q, 'closed', False):
                try:
                    kind, data = q.get(timeout=15)
                    if background:
                        if kind not in tlo.EVENTS:
                            continue
                        data = tlo.slim(kind, data)
                    text = 'event: {}\ndata: {}\n\n'.format(kind, to_json(data))
                except queue.Empty:
                    text = ': \n\n'
                self.wfile.write(text.encode('utf-8'))
                self.wfile.flush()
        except OSError:
            pass
        finally:
            engine.unsubscribe(q)
            if name:
                self.server.remote.closed(name)

    def _abilities(self):
        """Co da się uruchomić ponownie na tym komputerze: None albo powód, dla którego się nie da."""
        wolf, panel = self.server.engine.direwolf, self.server.panel
        return {'direwolf': wolf.obstacle() if wolf else 'Direwolf nie działa na tym komputerze',
                'program': None if panel and panel.restart else 'Program nie może sam się uruchomić ponownie',
                'komputer': None if komputer.can_reboot() else 'System na to nie pozwala. Eterion APRS musi być uruchomiony '
                                                               'z pulpitu zalogowanego użytkownika',
                'autostart': autostart.enabled()}

    def _post_restart(self, data):
        what = data.get('what')
        able = self._abilities()
        if what not in ('direwolf', 'program', 'komputer'):
            return self._send(400, {'error': 'Złe zapytanie'})
        if able[what]:
            return self._send(400, {'error': able[what]})
        if what == 'direwolf':
            self.server.engine.direwolf.restart()
        elif what == 'komputer' and not komputer.reboot():
            return self._send(500, {'error': 'System odmówił ponownego uruchomienia komputera'})
        self._send(200, {'boot': modes.BOOT})
        if what == 'program':
            self.server.panel.restart()
            self._shutdown()

    def _get_radio(self):
        """Dźwięk z radia dla programu na innym komputerze."""
        try:
            recording = podsluch.Recording()
        except podsluch.AudioError as e:
            return self._send(503, {'error': str(e)})
        self.close_connection = True
        name = self._client()
        if name:
            self.server.remote.note(name, 'Słucha radia')
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Connection', 'close')
            self.end_headers()
            data = recording.first
            while data:
                self.wfile.write(data)
                self.wfile.flush()
                data = recording.read()
        except OSError:
            pass
        finally:
            recording.close()
            if name:
                self.server.remote.note(name, 'Przestał słuchać radia')

    def _get_listen(self):
        """Gra tutaj dźwięk z serwera, dopóki strona trzyma to połączenie; w nim idzie poziom dźwięku."""
        if self.command != 'GET' or self.headers.get('Accept') != 'text/event-stream':  # nie z obrazka na obcej stronie
            return self._send(400, {'error': 'Złe zapytanie'})
        self.close_connection = True

        def tell(kind, data):
            self.wfile.write('event: {}\ndata: {}\n\n'.format(kind, json.dumps(data)).encode('utf-8'))
            self.wfile.flush()
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Connection', 'close')
            self.end_headers()
            try:
                podsluch.listen(self.server.tunnel, lambda value: tell('poziom', value))
            except podsluch.AudioError as e:
                tell('koniec', str(e))
        except OSError:
            pass  # zamknięta strona

    def _get_library(self):
        self._send(200, library.entries(self.server.library))

    def _get_library_file(self, name, thumb=False):
        found = library.read(self.server.library, name, thumb)
        if not found:
            return self._send(404, {'error': 'Nie ma takiego obrazka'})
        # sandbox: plik SVG otwarty wprost nie może uruchomić skryptów
        self._send(200, found[0], found[1], [('Cache-Control', 'no-cache'),
                                             ('Content-Security-Policy', "sandbox; default-src 'none'")])

    def _get_library_thumb(self, name):
        self._get_library_file(name, True)

    def _get_map(self):
        match = RANGE.match(self.headers.get('Range', ''))
        try:
            f = open(self.server.map.path, 'rb')
        except OSError:
            return self._send(404, {'error': 'Brak pliku z mapą'})
        with f:
            stat = os.fstat(f.fileno())
            start = int(match.group(1)) if match else 0
            end = min(int(match.group(2)) if match and match.group(2) else stat.st_size - 1, stat.st_size - 1)
            if start > end:
                return self._send(416, {'error': 'Zły zakres'})
            self.send_response(206 if match else 200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Length', str(end - start + 1))
            self.send_header('Accept-Ranges', 'bytes')
            self.send_header('ETag', '"{}-{}"'.format(int(stat.st_mtime), stat.st_size))
            self.send_header('Cache-Control', 'no-cache')
            if match:
                self.send_header('Content-Range', 'bytes {}-{}/{}'.format(start, end, stat.st_size))
            self.end_headers()
            if self.command == 'HEAD':
                return
            f.seek(start)
            if end - start < 1 << 20:
                self.wfile.write(f.read(end - start + 1))
            elif not match:
                shutil.copyfileobj(f, self.wfile)
            else:
                left = end - start + 1
                while left:
                    data = f.read(min(left, 65536))
                    if not data:
                        break
                    self.wfile.write(data)
                    left -= len(data)

    def _static(self, path):
        full = os.path.normpath(os.path.join(STATIC, (path.lstrip('/') or 'index.html')))
        if not full.startswith(STATIC + os.sep) or not os.path.isfile(full):
            return self._send(404, {'error': 'Nie ma takiej strony'})
        with open(full, 'rb') as f:
            body = f.read()
        kind = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if kind.startswith('text/') or kind == 'application/javascript':
            kind += '; charset=utf-8'
        headers = [('Cache-Control', 'max-age=86400' if path.startswith('/vendor/') else 'no-cache')]
        if kind.startswith('text/html'):
            headers.append(('Content-Security-Policy',
                            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                            "img-src 'self' data: blob: https://tile.openstreetmap.org; worker-src 'self' blob:"))
        self._send(200, body, kind, headers)
