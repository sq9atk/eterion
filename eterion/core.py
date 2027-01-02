"""Serce programu. Nie zna przeglądarki: interfejs dostaje migawkę i strumień zdarzeń."""
import base64
import math
import queue
import sqlite3
import threading
import time
import traceback

from . import answer, beacon, bitmap, config as cfg, igate, query, tekst
from .ax25 import Frame, FrameError, parse_tnc2
from .bulletin import Bulletins
from .chat import Chat, in_parts, parse, split
from .composer import Composer
from .store import FRAME_DAYS, chat_key
from .decode import decode, finite
from .digis import Digis, used_hops, real
from .direwolf import LOCAL
from .images import FRAMES, MAX_INFO, MAX_PARTS, PARTS, frame_parts, gap, part_count, text_frames
from .links import AgwLink, AprsIsLink, BeaconLink, KissLink
from .mail import Mail
from .odbior import Reception
from .programs import TOCALL

DUPLICATE_SECONDS = 30
MAX_PLAIN = 500  # znaków w długiej wiadomości bez kompresji, czyli ok. 8 ramek
STATION_HOURS = 24  # tyle cicha stacja zostaje na liście i mapie
BEACON_GAP = 30  # najkrótszy odstęp między beaconami, tyle przekaźniki pamiętają powtórki
FIRST_BEACON = 30  # po starcie dajemy chwilę na sprawdzenie ustawień
BEACON_RETRY = 10  # tyle po nieudanej próbie
# Beacon w ruchu (pozycja z przeglądarki): droga -> (sekund, metrów na prostej, sekund po skręcie)
SMART = {'radio': (120, 300, 60), 'aprsis': (30, 150, 30)}
TURN, TURN_METERS = 30, 50  # skręt: o tyle stopni i nie bliżej niż tyle metrów od miejsca poprzedniej ramki
STILL_METERS = 20  # mniejszy ruch (albo mniejszy niż błąd pomiaru) to drganie pozycji na postoju
WORST_METERS = 1000  # pozycji z większym błędem nie bierzemy
PLACE_SILENT = 30  # telefon odzywa się co 5 s; po takiej ciszy uznajemy, że już nie podaje pozycji
PLACE_SAVE = 60  # co tyle najczęściej pozycja w ruchu trafia do pliku ustawień
JUMP_KMH = 1500  # szybszy ruch to błąd dekodowania albo GPS
DATABASE_WAIT = 60  # po błędzie bazy tyle czekamy z nadawaniem, żeby nie powtarzać w kółko tej samej ramki
PAUSED = 'Nadawanie wstrzymane na minutę'
FIELDS = ('lat', 'lon', 'symbol', 'course', 'speed', 'altitude', 'comment', 'weather')


def distance(lat1, lon1, lat2, lon2):
    """Kilometry i azymut w stopniach."""
    a, b, d = math.radians(lat1), math.radians(lat2), math.radians(lon2 - lon1)
    h = math.sin((b - a) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(d / 2) ** 2
    km = 12742 * math.asin(min(1, math.sqrt(h)))
    y = math.sin(d) * math.cos(b)
    x = math.cos(a) * math.sin(b) - math.sin(a) * math.cos(b) * math.cos(d)
    return km, math.degrees(math.atan2(y, x)) % 360


def _angle(a, b):
    return abs((a - b + 180) % 360 - 180)


def _route(source, frame, report):
    """Skąd depesza wyszła i którędy do nas dotarła, np. „net→eter”; „?”, gdy ramka tego nie mówi."""
    if source == 'radio':
        # bramka z internetu pakuje ramkę w „}ZNAK>CEL,TCPIP,BRAMKA*:treść”
        header = frame.info.partition(b':')[0] if 'gate' in report else b''
        return ('net' if b'TCPIP' in header or b'TCPXX' in header else 'eter') + '→eter'
    if any(hop.startswith(('TCPIP', 'TCPXX')) for hop in frame.path):
        return 'net→net'
    gated = any(hop in ('qAR', 'qAr', 'qAO', 'qAo') for hop in frame.path)
    return ('eter' if gated else '?') + '→net'


class Engine(object):
    def __init__(self, store, config, config_path=None, journal=None, direwolf=None):
        self.direwolf = direwolf  # None: nie uruchamiamy i nie zatrzymujemy Direwolfa
        self.reception = Reception(direwolf.log) if direwolf else None
        self.store = store
        self.config = config
        self.config_path = config_path
        self.list_since = 0 if config['show_saved'] else time.time()  # od kiedy ramki trafiają na listę
        self.journal = journal
        self.lock = threading.RLock()
        self.previews = 0  # numer ostatnio zamówionego podglądu obrazka
        self.config_lock = threading.RLock()
        self.links = {}
        self.beacon_links = {}  # znak bez SSID -> BeaconLink, dla beaconów z innym znakiem niż stacja
        self.states = {}
        self.recent = {}
        self.gate = igate.Gate()
        self._next_forget = 0
        self.listeners = []
        self._stop = threading.Event()
        self._thread = None
        self.sending = []  # (znak, bajty treści, id wiadomości albo None), czekają na potwierdzenie nadania
        self.queries = {}  # (kod, adresat): kiedy nadane zapytanie
        self.beacon_states = {}  # znak beacona -> stan (_beacon_state)
        self.place_saved = 0  # kiedy pozycja z przeglądarki trafiła do pliku
        self.beacon_free = 0  # od kiedy wolno nadać z rozkładu następny beacon
        self.paused = ''  # dlaczego całe nadawanie stoi
        self.chat = Chat(self)
        self.mail = Mail(self)
        self.bulletins = Bulletins(self)
        self.answers = answer.Answers(self)
        self.composer = Composer(self)
        self.digis = Digis(store)
        self.own_paths = {}  # treść naszej ramki -> (czas, ścieżka), żeby ocenić jej powrót
        if not self.digis.known:
            self._learn_history()
        self.stations = dict((s['name'], finite(s)) for s in store.stations(self._since()))
        self.tdefs = {}  # opisy kanałów telemetrii, także dla stacji jeszcze niesłyszanych

    def _since(self):
        return time.time() - STATION_HOURS * 3600

    # --- uruchamianie ---

    def start(self):
        for source in ('radio', 'aprsis'):
            self._start_link(source)
        self._start_beacon_links()
        if self.direwolf:
            self.direwolf.apply(self.config)
        self._plan_beacons()
        self.mail.start()
        self._thread = threading.Thread(target=self._maintain, name='porzadki')
        self._thread.daemon = True
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self.direwolf:
            self.direwolf.close()
        for link in list(self.links.values()) + list(self.beacon_links.values()):
            link.stop()
        self.mail.stop()
        if self._thread:
            self._thread.join(3)  # po zmianie trybu program działa dalej, a baza jest już zamknięta
        with self.lock:
            for q in self.listeners:
                q.closed = True
        self.store.close()

    def _start_link(self, source):
        old = self.links.pop(source, None)
        if old:
            old.stop()
        c = self.config
        if source == 'radio':
            part = c['direwolf']
            kind = AgwLink if part['type'] == 'agwpe' else KissLink
            args = ()
        else:
            part = c['aprsis']
            kind = AprsIsLink
            args = (c['call'], c['lat'], c['lon'], part['radius'], part['passcode'])
        if not part['enabled']:
            self.on_state(source, 'wylaczono', 'Wyłączone')
            return
        self.links[source] = kind(part['host'], part['port'], self.on_frame, self.on_state, *args)
        self.links[source].on_sent = self.on_sent
        self.links[source].start()

    def _start_beacon_links(self):
        c, wanted = self.config, {}
        if c['aprsis']['enabled'] and c['transmit']:
            for b in c['beacons']:
                if (b['enabled'] or b['messages']) and b['net'] and b['passcode']:
                    wanted[cfg.base(b['call'])] = (c['aprsis']['host'], c['aprsis']['port'], cfg.base(b['call']), b['passcode'])
        for call, link in list(self.beacon_links.items()):
            if wanted.get(call) != link.args:
                del self.beacon_links[call]
                link.stop()
        for call, args in wanted.items():
            if call not in self.beacon_links:
                link = self.beacon_links[call] = BeaconLink(*args, on_frame=self._on_beacon_frame)
                link.args = args
                link.start()

    def set_beacons(self, items):
        """Zapisuje całą listę beaconów."""
        with self.config_lock:
            live = dict((b['call'], b) for b in self.config['beacons'] if b['gps'])
            if isinstance(items, list):  # strona może mieć starszą pozycję niż ta z telefonu
                items = [dict(b, lat=live[b['call']]['lat'], lon=live[b['call']]['lon'])
                         if isinstance(b, dict) and b.get('gps') and b.get('call') in live else b for b in items]
            return self.set_config(dict(self.config, beacons=items))

    def locate(self, source, lat, lon, accuracy):
        """Pozycja z przeglądarki `source` dla beaconów, które z niej korzystają. Nadaje je potem _due_beacon."""
        lat, lon = cfg._number(lat, -90, 90, 'Szerokość', float), cfg._number(lon, -180, 180, 'Długość', float)
        accuracy = cfg._number(accuracy, 0, 1e9, 'Dokładność', float)
        if accuracy > WORST_METERS:
            raise cfg.ConfigError('Pozycja z przeglądarki jest za mało dokładna')
        now = time.time()
        with self.config_lock, self.lock:
            items, moved = [], False
            for item in self.config['beacons']:
                if source and item['gps'] == source and item['enabled']:
                    state = self._beacon_state(item['call'])
                    state['heard'] = now
                    if not state['talking']:
                        state['talking'] = True
                        self._publish('gps', self.gps())
                    km, course = distance(item['lat'], item['lon'], lat, lon)
                    if km * 1000 >= max(STILL_METERS, accuracy):
                        item, moved = dict(item, lat=round(lat, 6), lon=round(lon, 6)), True
                        self._place(item, state, course if state['located'] else None, now)
                    state['located'] = True
                items.append(item)
            if moved:
                self.config = dict(self.config, beacons=items)
                if self.config_path and now - self.place_saved >= PLACE_SAVE:
                    self.place_saved = now
                    cfg.save(self.config_path, self.config)

    def gps(self):
        """Beacony z pozycją z telefonu: czy teraz ją podaje i kiedy odezwał się ostatnio (None: nie od startu programu)."""
        with self.lock:
            states = [(b['call'], self._beacon_state(b['call'])) for b in self.config['beacons'] if b['gps']]
            return dict((call, {'live': s['talking'], 'last': s['heard']}) for call, s in states)

    def _gps_silence(self, now):
        quiet = [s for s in self.beacon_states.values() if s['talking'] and now - s['heard'] > PLACE_SILENT]
        for state in quiet:
            state['talking'] = False
        if quiet:
            self._publish('gps', self.gps())

    def _place(self, item, state, course, now):
        """Nowe miejsce beacona w ruchu. Do śladu na stałe trafiają początek, zakręty i punkt co kilometr."""
        lat, lon, node = item['lat'], item['lon'], state['node']
        state['course'] = course
        keep = not node or course is None or distance(node[0], node[1], lat, lon)[0] >= 1 \
            or node[2] is None or _angle(course, node[2]) > 15
        if keep:
            state['node'] = lat, lon, course
            self.store.add_track(item['call'], now, lat, lon)
        self._publish('place', {'call': item['call'], 'lat': lat, 'lon': lon, 'ts': now, 'keep': keep})

    def _beacons_after(self, raw):
        """Lista beaconów po zapisaniu stacji: beacon ze znakiem stacji dostaje jej nowy znak, a gdy stał tam,
        gdzie ona, także nową pozycję. Przy pierwszym zapisie znaku i pozycji dochodzi pierwszy, wyłączony."""
        old, out = self.config, []
        call = str(raw.get('call') or '').strip().upper()
        unset = not old['call'] or old['lat'] is None
        if unset and not old['beacons'] and call and None not in (raw.get('lat'), raw.get('lon')):
            return [{'call': call, 'lat': raw['lat'], 'lon': raw['lon'], 'path': raw.get('path', old['path']),
                     'radio': True, 'net': True, 'answer': True}]
        for item in old['beacons']:
            if item['call'] == old['call']:
                if call:
                    item = dict(item, call=call)
                elif item['enabled']:  # inaczej po wpisaniu innego znaku nadawałby dalej starym
                    raise cfg.ConfigError('Beacon {} nadaje znakiem stacji. Najpierw go wyłącz albo usuń'.format(item['call']))
                if (item['lat'], item['lon']) == (old['lat'], old['lon']) and None not in (raw.get('lat'), raw.get('lon')):
                    item = dict(item, lat=raw['lat'], lon=raw['lon'])
            elif item['igate'] and call and cfg.base(item['call']) == cfg.base(old['call']):
                item = dict(item, call=cfg.base(call) + item['call'][len(cfg.base(item['call'])):])
            out.append(item)
        return out

    def _igate_beacons(self, raw):
        """Lista beaconów po włączeniu albo wyłączeniu iGate. Jego beacon włącza się razem z nim; gdy go nie ma,
        powstaje: główny znak z wolnym SSID (najpierw -10), ok. 40 m od głównego beacona (domyślnego albo ze znakiem
        stacji), a bez niego od pozycji stacji."""
        on, items = bool(raw['igate']), [dict(b) for b in raw['beacons']]
        mine = [b for b in items if b.get('igate')]
        if mine:
            mine[0]['enabled'] = on
        elif on:
            call = str(raw.get('call') or '').strip().upper()
            if not call or raw.get('lat') is None or raw.get('lon') is None:
                raise cfg.ConfigError('Najpierw wpisz znak i wskaż pozycję stacji')
            taken = set(str(b['call']).upper() for b in items) | {call}
            names = ['{}-{}'.format(cfg.base(call), n) for n in [10] + list(range(1, 16))]
            main = next((b for b in items if b.get('default')), None) or next(
                (b for b in items if str(b['call']).upper() == call), raw)
            items.append({'call': next(n for n in names if n not in taken), 'symbol': 'R&', 'comment': 'iGate Eterion',
                          'lat': float(main['lat']) + 0.00036, 'lon': float(main['lon']), 'path': raw.get('path', ''),
                          'radio': True, 'net': True, 'enabled': True, 'answer': True, 'igate': True})
        return items

    def beacon_frames(self, call):
        """Ostatnie nadane ramki beacona o znaku `call`, bez depesz i innych ramek tego znaku."""
        call = str(call or '').upper()
        if call not in [b['call'] for b in self.config['beacons']]:
            raise cfg.ConfigError('Nie ma takiego beacona')
        sent = [f for f in self.store.frames(200, call) if f['source'] == 'nadane' and f['raw'].partition(':')[2].startswith('=')][:50]
        return {'packets': [{'raw': f['raw'], 'sent': f['ts']} for f in reversed(sent)]}

    def set_config(self, raw):
        """Zgłasza ConfigError, gdy ustawienia są złe."""
        with self.config_lock:
            if isinstance(raw, dict):  # formularz ich nie wysyła: zmieniają je block() i set_beacons()
                raw = dict(raw, blocked=self.config['blocked'])
                if 'beacons' not in raw:
                    raw['beacons'] = self._beacons_after(raw)
                if bool(raw.get('igate')) != self.config['igate']:
                    raw['beacons'] = self._igate_beacons(raw)
            new = cfg.validate(raw, self.config)
            old, self.config = self.config, new
            if self.config_path:
                cfg.save(self.config_path, new)
            if old['direwolf'] != new['direwolf']:
                self._start_link('radio')
            place = ('call', 'lat', 'lon', 'aprsis')
            if [old[k] for k in place] != [new[k] for k in place]:
                self._start_link('aprsis')
            self._start_beacon_links()
            # dopiero po rozłączeniu radia, i tylko gdy zmieniło się coś, od czego Direwolf zależy
            if self.direwolf and (old['direwolf'] != new['direwolf']
                                  or old['aprsis']['enabled'] != new['aprsis']['enabled']):
                self.direwolf.apply(new)
            self._plan_beacons(old)
            if old['smtp'] != new['smtp']:
                self.mail.error = ''
                self.mail.report()
                self.mail.wake.set()
        self._publish('config', cfg.public(new))
        return cfg.public(new)

    # --- blokady ---

    def hidden(self, *names):
        """Czy ramkę, stację albo biuletyn od tych nazw pominąć. Własnego znaku nie blokujemy."""
        blocked, mine = self.config['blocked'], self.config['call']
        return bool(blocked) and mine not in names[:1] and any(cfg.is_blocked(blocked, n) for n in names)

    def _hidden_row(self, row):
        return self.hidden(row.get('sender'), row.get('name'))

    def _bulletin_rows(self, rows):
        return [r for r in rows if r['dir'] == 'out' or not self.hidden(r['sender'])]

    def block(self, name, on=True):
        """Dodaje albo zdejmuje blokadę. Zwraca nową listę."""
        name = cfg.valid_blocked(name)
        with self.config_lock:
            # wzór z gwiazdką może pasować do własnego znaku: hidden() i tak go przepuszcza
            if on and '*' not in name and cfg.is_blocked([name], self.config['call']):
                raise cfg.ConfigError('To Twój własny znak')
            names = set(self.config['blocked']) - {name}
            if on:
                names.add(name)
            new = cfg.validate(dict(self.config, blocked=list(names)))
            if self.config_path:
                cfg.save(self.config_path, new)
            self.config = new
        with self.lock:
            if on:  # nie ponawiamy nadawania do kogoś, czyich potwierdzeń już nie przyjmiemy
                self.chat.drop(self.hidden)
            self._publish('blocked', new['blocked'])
        return new['blocked']

    def _maintain(self):
        self._next_purge = self._pause = 0
        broken = False
        while not self._stop.wait(1):
            now = time.time()
            if now < self._pause:
                continue
            try:
                self._step(now)
            except sqlite3.Error as e:  # np. pełny dysk
                if self._stop.is_set():
                    return
                traceback.print_exc()
                self._pause, broken = now + DATABASE_WAIT, True
                self._pause_note(PAUSED + ', nie można zapisać w bazie: {}'.format(e))
            except Exception:  # błąd nie może zatrzymać beacona i ponowień
                traceback.print_exc()
            else:
                if broken:
                    broken = False
                    self._pause_note('')

    def _step(self, now):
        try:
            with self.lock:
                self.chat.tick(now)
                self.bulletins.tick(now)
                self.answers.tick(now)
                self._gps_silence(now)
                self._due_beacon(now)
        except sqlite3.Error:
            raise
        except Exception:  # błąd nadawania nie może zatrzymać porządków
            traceback.print_exc()
        self.store.commit()
        if now < self._next_purge:
            return
        self._next_purge = now + 300
        since = self._since()
        with self.lock:
            gone = [n for n, s in self.stations.items() if s['ts'] < since]
            for name in gone:
                del self.stations[name]
        for name in gone:
            self._publish('gone', name)
        self.store.purge(now, since)

    # --- zdarzenia dla interfejsu ---

    def subscribe(self):
        q = queue.Queue(2000)
        with self.lock:
            self.listeners.append(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.listeners:
                self.listeners.remove(q)

    def _publish(self, kind, data):
        if kind in ('station', 'frame') and self._hidden_row(data):
            return
        if kind == 'bulletins':
            data = self._bulletin_rows(data)
        with self.lock:
            for q in list(self.listeners):
                try:
                    q.put_nowait((kind, data))
                except queue.Full:  # interfejs przestał czytać; połączy się ponownie po migawkę
                    self.listeners.remove(q)
                    q.closed = True

    def _own_calls(self):
        return set([self.config['call']] + [b['call'] for b in self.config['beacons']]) - {''}

    def message_calls(self):
        """Znaki, na które przyjmujemy depesze: stacji i beaconów z „Odbieraj depesze”, także wyłączonych
        (pozycję takiego znaku może nadawać inny program)."""
        return set([self.config['call']] + [b['call'] for b in self.config['beacons'] if b['messages']]) - {''}

    def _own_frames(self):
        """Ostatnia ramka każdego mojego znaku: moje ramki nie są stacjami, a dymek ma pokazać ich czas i ścieżkę."""
        return dict((c, f) for c in self._own_calls() for f in self.store.frames(1, c))

    def snapshot(self):
        with self.lock:
            frames = self.listed_frames(1 << 62, scan=100000)[0]
            return {
                'config': cfg.public(self.config),
                'links': dict(self.states),
                'stations': [dict(s) for s in self.stations.values() if not self._hidden_row(s)],
                'frames': frames,
                'own_frames': self._own_frames(),
                'chats': self.store.chats(),
                'beacon': self.beacon(),
                'gps': self.gps(),
                'bulletins': self._bulletin_rows(self.store.bulletins()),
                'now': time.time(),
            }

    def listed_frames(self, before, **filters):
        """Ramki listy starsze niż `before`; argumenty i wynik jak w Store.older_frames."""
        return self.store.older_frames(before, skip=self._hidden_row, since=self.list_since, **filters)

    def station(self, name):
        with self.lock:
            station = self.stations.get(name)
        # własnych beaconów nie ma na liście stacji, dopóki ktoś ich nie powtórzy, a ich ramki są w bazie
        if name not in self._own_calls() and (station is None or self._hidden_row(station)):
            return None
        return {'station': station, 'track': self.store.track(name, self._since()),
                'frames': self.store.frames(30, name),
                'weather': self.store.reports(name, 'weather', self._since()) if station and 'weather' in station else [],
                'telemetry': self.store.reports(name, 'telemetry', self._since()) if station and 'telemetry' in station else []}

    def point_frame(self, name, ts):
        """Ramka, z której pochodzi punkt śladu."""
        return {'frames': self.store.frame_at(name, ts)}

    def tracks(self):
        """Ślady wszystkich stacji z ostatnich STATION_HOURS: najwyżej 500 ostatnich punktów na stację."""
        out = {}
        for name, ts, lat, lon in self.store.tracks_since(self._since()):
            out.setdefault(name, []).append([lat, lon, ts])
        return dict((name, pts[-500:]) for name, pts in out.items())

    def spammers(self, now=None):
        """Stacje, które same nadały przez radio za dużo ramek w ostatnich spam_minutes minutach."""
        now = now or time.time()
        limit, minutes = self.config['spam_count'], self.config['spam_minutes']
        heard = {}  # znak -> czasy kolejnych nadań
        for row in self.store.frames_since(now - minutes * 60):
            # ramka z internetu przez bramkę ('gate') nie jest nadaniem tej stacji w eterze
            if row['source'] != 'radio' or 'gate' in row:
                continue
            # ta sama ramka powtórzona przez przekaźnik to nie nowe nadanie
            if row.get('repeated') and '*' in row['raw'].partition(':')[0]:
                continue
            heard.setdefault(row['sender'], []).append(row['ts'])
        out = [{'name': name, 'count': len(times), 'every': (times[-1] - times[0]) / (len(times) - 1), 'last': times[-1]}
               for name, times in heard.items()
               if len(times) >= limit and name != self.config['call'] and not self.hidden(name)]
        out.sort(key=lambda s: (-s['count'], s['name']))
        return {'list': out, 'count': limit, 'minutes': minutes}

    def clear_frames(self, name=None):
        """Czyści listę ramek (całą albo jednej stacji). Dziennik na dysku zostaje."""
        with self.lock:
            self.store.clear_frames(name)
            self._publish('frames-cleared', name or '')

    def clear_old_frames(self):
        """Usuwa ramki starsze niż tydzień; nowsze zostają."""
        before = time.time() - FRAME_DAYS * 86400
        with self.lock:
            self.store.clear_frames_before(before)
            self._publish('frames-old-cleared', before)

    def wipe_frames(self):
        """Usuwa zapisane ramki z bazy i z dziennika i zwalnia miejsce na dysku. Ustawienia, rozmowy, stacje i digi zostają.

        W tle, bo przy dużej bazie i wolnym dysku trwa; odbiór w tym czasie czeka."""
        def work():
            freed, error = 0, ''
            with self.lock:
                try:
                    freed = self.journal.wipe_frames() if self.journal else 0
                    freed += self.store.wipe_frames()
                except (OSError, sqlite3.Error) as e:
                    error = str(e)
                self._publish('frames-cleared', '')
            self._publish('frames-wiped', {'freed': freed, 'error': error})
        thread = threading.Thread(target=work, name='usuwanie-ramek', daemon=True)
        thread.start()
        return thread

    def clear_stations(self):
        """Czyści listę stacji i ślady. Ramki, rozmowy i biuletyny zostają."""
        with self.lock:
            self.stations.clear()
            self.store.clear_stations()
            self._publish('stations-cleared', '')

    def clear_chats(self):
        with self.lock:
            for chat in self.store.chats():
                self.store.delete_chat(chat['id'])
                self._publish('chat-gone', chat['id'])

    # --- nadawanie ---

    def clean(self, text):
        return beacon.clean(text)

    def via(self):
        """Główna droga nadawania: radio, a gdy jest wyłączone w ustawieniach, APRS-IS."""
        return 'radio' if self.config['direwolf']['enabled'] else 'aprsis'

    def ways(self):
        """Wszystkie drogi nadawania. Przy włączonym radiu własne ramki idą też prosto do APRS-IS, jeżeli serwer
        przyjął passcode. Nie wystarczy liczyć na bramki: serwer odrzuca przyniesione przez nie ramki znaku,
        który jest u niego zalogowany z passcode."""
        if self.via() == 'aprsis':
            return ['aprsis']
        return ['radio', 'aprsis'] if getattr(self.links.get('aprsis'), 'verified', False) else ['radio']

    def ways_for(self, src):
        """Drogi nadawania ze znaku `src`: inny znak niż stacji idzie przez internet własnym logowaniem."""
        if not self._is_foreign(src):
            return self.ways()
        ways = [] if self.via() == 'aprsis' else ['radio']
        if getattr(self.beacon_links.get(cfg.base(src)), 'verified', False):
            ways.append('aprsis')
        return ways

    def transmit(self, info, path, message_id=None, ways=None, src=None):
        """Oddaje własną ramkę Direwolfowi, który sam czeka na wolny kanał i kluczuje radio, i serwerowi
        APRS-IS. Zwraca drogi, którymi poszła; pusta lista znaczy, że żadną."""
        if not self.config['call'] or not self.config['transmit']:
            return []
        frame = Frame(src or self.config['call'], TOCALL, [p for p in path.split(',') if p], info.encode('utf-8'))
        used = []
        with self.lock:
            for way in self.ways() if ways is None else ways:
                if self._transmit_by(way, frame, message_id, bool(used)):
                    used.append(way)
        return used

    def _transmit_by(self, way, frame, message_id, again):
        link = self.links.get(way)
        if way == 'aprsis' and self._is_foreign(frame.src):
            link = self.beacon_links.get(cfg.base(frame.src))
        if not link:
            return False
        # przez internet ramka idzie bez ścieżki radiowej
        shown = Frame(frame.src, frame.dst, ['TCPIP*'] if way == 'aprsis' else frame.path, frame.info)
        sent = decode(shown)
        row = {'kind': sent['kind'], 'app': sent.get('app'), 'name': frame.src, 'sender': frame.src, 'ts': time.time(),
               'source': 'nadane', 'raw': shown.tnc2(), 'repeated': again}
        row.update((k, sent[k]) for k in ('lat', 'lon', 'symbol', 'comment', 'weather') if k in sent)  # to pokazuje lista ramek
        # najpierw zapis: gdy baza nie działa, ramka nie wychodzi, bo program nie pamiętałby, że ją nadał
        row['id'] = self.store.add_frame(row)
        self.store.commit()
        entry = (frame.src, frame.info, message_id)
        if way == 'radio':
            self.sending = self.sending[-50:] + [entry]
        if not link.send(frame):
            if way == 'radio':
                self.sending.remove(entry)
            self.store.drop_frame(row['id'])
            return False
        if not again:  # ścieżka radiowa, jeżeli ramka poszła przez radio
            if len(self.own_paths) > 200:
                self.own_paths = dict((k, v) for k, v in self.own_paths.items() if time.time() - v[0] < 60)
            self.own_paths[frame.info] = (time.time(), shown.path)
        if self.journal:
            self.journal.frame(row['ts'], 'nadane', row['raw'])
        self._publish('frame', row)
        if 'tdef' in sent:
            self._define_telemetry(sent['to'], sent['tdef'])
        if 'weather' in sent or 'telemetry' in sent:  # własna ramka nie wraca, a „Meteo” i „Telemetria” mają ją pokazać
            station = self._update_station(way, shown, sent, row['ts'], False)
            station.pop('direct', None)  # siebie nie liczymy do słyszanych bezpośrednio
            self.store.save_station(station)
            self._publish('station', station)
        return True

    def _may_transmit(self, foreign=False):
        """`foreign`: beacon z innym znakiem, który przez internet idzie własnym logowaniem."""
        if not self.config['transmit']:
            raise cfg.ConfigError('Nadawanie jest wyłączone. Włącz je w Ustawieniach')
        part = self.config['aprsis']
        if not foreign and self.via() == 'aprsis' and not (part['enabled'] and part['passcode']):
            raise cfg.ConfigError('Bez radia nadaje się przez internet: włącz APRS-IS i wpisz passcode w Ustawieniach')

    def query(self, code, to=None, heard=None, digi=False):
        """Zapytanie APRS: ogólne (to=None) albo do stacji. Program sam go nie powtarza."""
        self._may_transmit()
        if not self.config['call']:
            raise cfg.ConfigError('Najpierw wpisz znak stacji')
        if to is not None:
            to = self._peer(to)
        query.check(code, to)
        if to is None:
            info, path = query.general(code), self.config['path'] if digi and self.via() == 'radio' else ''
        else:
            if to == self.config['call']:
                raise cfg.ConfigError('To Twoja własna stacja')
            self._not_blocked(to)
            if code == 'APRSH':
                heard = self._peer(heard)
            info, path = query.directed(code, to, heard), self.chat.path(to)
        with self.lock:
            now = time.time()
            left = query.wait(self.queries, code, to, now)
            if left:
                raise cfg.ConfigError('To zapytanie można znów nadać za {} s'.format(left))
            if not self.transmit(info, path):
                raise cfg.ConfigError('Brak połączenia z ' + ('Direwolfem' if self.via() == 'radio' else 'APRS-IS'))
            self.queries = dict((k, t) for k, t in self.queries.items() if now - t < query.GENERAL_SAME)
            self.queries[code, to] = now
        return {'info': info, 'ts': now}

    def on_sent(self, call, body):
        with self.lock:
            for entry in self.sending:
                sender, info, message_id = entry
                if info in body and call == sender:
                    self.sending.remove(entry)
                    if message_id is not None:
                        self.chat.sent(message_id)
                    elif info == self.beacon_states.get(call, {}).get('info'):
                        self.beacon_states[call]['state'] = 'nadano'
                        self._publish_beacon()
                    return

    def mail_test(self):
        if not self.config['smtp']['enabled']:
            raise cfg.ConfigError('Najpierw włącz maile i zapisz ustawienia')
        self.mail.test()

    def bulletin_send(self, slot, text, path=None, repeat='0x1', ways=None):
        self._may_transmit()
        way = self._chosen_way(ways)
        with self.lock:
            self.bulletins.send(slot, text, path, repeat, way)

    def bulletin_stop(self, bulletin_id):
        with self.lock:
            self.bulletins.stop(bulletin_id)

    def bulletin_frames(self, bulletin_id):
        """Ramki biuletynu od najnowszej (najwyżej 50), ile ich jest razem i czas pierwszej."""
        row = self.store.bulletin(int(bulletin_id)) if str(bulletin_id).isdigit() else None
        if not row:
            raise cfg.ConfigError('Nie ma takiego biuletynu')
        head = ':{:<9}:'.format('BLN' + row['slot'])
        found = [f for f in self.store.frames(1000, row['sender']) if head in f['raw'] and row['text'] in f['raw'].partition(head)[2]]
        return {'frames': found[:50], 'count': len(found), 'first': found[-1]['ts'] if found else None}

    def bulletins_read(self):
        with self.lock:
            self.bulletins.read()

    def bulletin_delete(self, bulletin_id):
        with self.lock:
            self.bulletins.delete(bulletin_id)

    # --- beacony ---

    def _top_beacon(self):
        """Beacon, którego dotyczą przycisk i odliczanie: „Domyślny”, a bez niego ze znakiem stacji albo pierwszy."""
        items = self.config['beacons']
        return next((b for b in items if b['default']), None) or next(
            (b for b in items if b['call'] == self.config['call']), items[0] if items else None)

    def _beacon_state(self, call):
        return self.beacon_states.setdefault(call, {'last': None, 'state': '', 'echo': [], 'next': None, 'info': None,
                                                    # w ruchu: droga -> (czas, miejsce i kierunek) ostatniej ramki; węzeł śladu
                                                    'sent': {}, 'located': False, 'course': None, 'node': None, 'retry': 0,
                                                    'heard': None, 'talking': False})  # telefon z pozycją: kiedy się odezwał i czy jeszcze się odzywa

    def beacon(self):
        """Stan beacona z górnego paska; pusty znak znaczy, że nie ma żadnego."""
        with self.lock:
            item = self._top_beacon()
            state = self._beacon_state(item['call']) if item else {}
            return {'call': item['call'] if item else '', 'last': state.get('last'), 'next': state.get('next'),
                    'echo': state.get('echo', []), 'state': self.paused or state.get('state', '')}

    def _publish_beacon(self):
        self._publish('beacon', self.beacon())

    def _pause_note(self, text):
        self.paused = text
        self._publish_beacon()

    def _plan_beacons(self, before=None):
        """Ustala, kiedy nadać który beacon. Ten sam co w ustawieniach `before` zachowuje swój czas."""
        now = time.time()
        with self.lock:
            c, states = self.config, {}
            same = before['beacons'] if before and before['transmit'] == c['transmit'] else []
            for item in c['beacons']:
                state = states[item['call']] = self._beacon_state(item['call'])
                if item not in same:
                    state['next'] = None
                    if item['enabled'] and c['transmit']:
                        state['next'] = max(now + FIRST_BEACON, (state['last'] or 0) + item['minutes'] * 60)
            self.beacon_states = states
            self._publish_beacon()

    def _due_beacon(self, now):
        """Nadaje najwyżej jeden zaległy beacon, z odstępem od poprzedniego."""
        if now < self.beacon_free:
            return
        due = [(self._beacon_state(b['call'])['next'], b['call']) for b in self.config['beacons']]
        for _, call in sorted((d for d in due if d[0] and d[0] <= now), key=lambda d: d[0]):
            try:
                self.send_beacon(call)
                return
            except cfg.ConfigError:
                pass  # powód zostaje w stanie beacona
        for item in self.config['beacons']:
            state = self._beacon_state(item['call'])
            if not item['gps'] or not state['next'] or now < state['retry']:
                continue
            ways = [way for way in self._beacon_ways(item) if self._moved(way, item, state, now)]
            if ways:
                state['retry'] = now + BEACON_RETRY
                try:
                    self.send_beacon(item['call'], ways)
                    return
                except cfg.ConfigError:
                    pass

    def _moved(self, way, item, state, now):
        """Czy beacon odjechał albo skręcił tak, że warto nadać go tą drogą przed czasem. Przez radio rzadziej."""
        if not state['sent']:
            return False
        ts, lat, lon, course = state['sent'].get(way) or max(state['sent'].values(), key=lambda s: s[0])
        meters = distance(lat, lon, item['lat'], item['lon'])[0] * 1000
        wait, far, turn_wait = SMART[way]
        if None not in (course, state['course']) and _angle(course, state['course']) > TURN:
            wait, far = turn_wait, TURN_METERS
        return now - ts >= wait and meters >= far

    def _is_foreign(self, call):
        return cfg.base(call) != cfg.base(self.config['call'])

    def _beacon_ways(self, item):
        """Drogi wybrane dla beacona, z tych, które teraz działają; bez żadnego wyboru wszystkie.
        Z innym znakiem przez internet idzie tylko własnym logowaniem."""
        ways = self.ways()
        if self._is_foreign(item['call']):
            ways = [way for way in ways if way == 'radio']
            if getattr(self.beacon_links.get(cfg.base(item['call'])), 'verified', False):
                ways.append('aprsis')
        if not (item['radio'] or item['net']):
            return ways
        return [way for way in ways if item['radio' if way == 'radio' else 'net']]

    def _login_problem(self, call):
        """Czego brakuje beaconowi `call` z innym znakiem do własnego logowania w APRS-IS; None, gdy niczego."""
        if not self._is_foreign(call) or not self.config['aprsis']['enabled']:
            return None
        if not any(b['passcode'] for b in self.config['beacons'] if cfg.base(b['call']) == cfg.base(call)):
            return 'Do nadawania przez internet wpisz w ustawieniach tego beacona passcode jego znaku'
        link = self.beacon_links.get(cfg.base(call))
        return 'Serwer APRS-IS nie przyjął passcode tego beacona' if link and link.refused() else None

    def _beacon_problem(self, item):
        """Dlaczego beacon nie wyszedł."""
        login = self._login_problem(item['call']) if item['net'] or not item['radio'] else None
        if login:
            return login
        if item['radio'] and not item['net'] and self.via() != 'radio':
            return 'Radio jest wyłączone w Ustawieniach'
        if self.via() != 'radio' or item['net'] and not item['radio']:
            return 'Brak połączenia z APRS-IS'
        return 'Brak połączenia z Direwolfem'

    def send_beacon(self, call=None, ways=None):
        """Nadaje beacon o znaku `call`, a bez niego ten z górnego paska; `ways` to drogi, gdy nie wszystkie wybrane.
        Zgłasza ConfigError z powodem, gdy się nie da."""
        now = time.time()
        with self.lock:
            if call is None:
                item = self._top_beacon()
            else:
                item = next((b for b in self.config['beacons'] if b['call'] == str(call).upper()), None)
            if not item:
                raise cfg.ConfigError('Nie ma takiego beacona' if call is not None
                                      else 'Najpierw wpisz znak i wskaż pozycję stacji' if not self.config['call'] or self.config['lat'] is None
                                      else 'Nie ma żadnego beacona. Dodaj go w Ustawieniach')
            state = self._beacon_state(item['call'])
            if state['next']:
                state['next'] = max(state['next'], now + BEACON_RETRY)
            self._may_transmit(self._is_foreign(item['call']))
            wait = BEACON_GAP - (now - (state['last'] or 0))
            if wait > 0:
                raise cfg.ConfigError('Beacon można znów nadać za {} s'.format(int(wait) + 1))
            info = beacon.position(item['lat'], item['lon'], item['symbol'], self.clean(item['comment']))
            state['info'] = info.encode('utf-8')
            ways = self._beacon_ways(item) if ways is None else ways
            used = self.transmit(info, item['path'], ways=ways, src=item['call']) if ways else []
            if used:
                self.beacon_free = now + BEACON_GAP
                state['sent'].update((way, (now, item['lat'], item['lon'], state['course'])) for way in used)
                state.update(last=now, echo=[], next=now + item['minutes'] * 60 if item['enabled'] else None,
                             # z internetu nie ma potwierdzeń nadania, więc wysłane to nadane
                             state='przekazano' if 'radio' in used else 'nadano')
            else:
                state['state'] = self._beacon_problem(item)
            self._publish_beacon()
            if not used:
                raise cfg.ConfigError(state['state'])
            return self.beacon()

    def _heard_beacon(self, frame):
        """Własny beacon wrócił przez przekaźnik."""
        state = self.beacon_states.get(frame.src)
        digis = [p for p in frame.path if p.endswith('*')]
        if state and frame.info == state['info'] and digis:
            digi = digis[-1][:-1]
            before = frame.path[:frame.path.index(digis[-1])]
            if cfg.HOP.match(digi) and digi.startswith('WIDE') and before:
                digi = before[-1]
            if digi not in state['echo']:
                state['echo'] = state['echo'] + [digi]
                self._publish_beacon()

    # --- ścieżki ---

    def _learn(self, source, frame, now):
        own = None
        if frame.src == self.config['call']:
            sent, own = self.own_paths.get(frame.info, (0, None))
            if source != 'radio' or now - sent > 60:
                return
        self.digis.learn(source, frame.src, frame.info, frame.path, now, own)

    def _learn_history(self):
        """Baza sprzed wersji 0.5 ma ramki, ale nie ma przekaźników."""
        for row in self.store.frames_oldest_first(20000):
            try:
                frame = parse_tnc2(row['raw'].encode('utf-8'))
            except FrameError:
                continue
            if row['source'] == 'nadane':
                self.own_paths[frame.info] = (row['ts'], frame.path)
            else:
                self._learn(row['source'], frame, row['ts'])

    def paths(self, peer=None):
        back = None
        if peer:
            for row in self.store.frames(100, peer):
                if row['source'] == 'radio':
                    head = row['raw'].partition(':')[0].split(',')[1:]
                    back = head
                    break
        out = self.digis.suggest(time.time(), self.config['call'], peer, back)
        out['default'] = self.config['path']
        self._heard_how(out['digis'])
        with self.lock:
            for name, digi in out['digis'].items():
                station = self.stations.get(name, {})
                if 'lat' in station:
                    digi.update(lat=station['lat'], lon=station['lon'])
        return out

    def _heard_how(self, digis):
        """Dokłada każdemu digi poziom i dekodery ostatniej ramki, którą sami od niego odebraliśmy radiem."""
        missing = set(digis)
        for row in self.store.frames(2000):
            if not missing:
                return
            if row['source'] != 'radio' or 'audio' not in row:
                continue
            used = used_hops(row['raw'].partition(':')[0].split(',')[1:])[0]
            names = real(used)
            if used and not names:
                continue  # sam alias: nie wiadomo, kto to nadał
            name = names[-1] if names else row['sender']
            if name in missing:
                missing.discard(name)
                digis[name].update((k, row[k]) for k in ('audio', 'decoders') if k in row)

    # --- rozmowy ---

    def chat_messages(self, chat):
        return {'chat': self.store.chat(chat), 'messages': self.store.messages(chat)}

    def message_packets(self, message_id):
        """Ramki depeszy albo obrazka, do podglądu; kilka numerów po przecinku to długa wiadomość z osobnych depesz."""
        found = []
        for one in str(message_id).split(',')[:100]:
            found += self._packets_of(one)
        return {'packets': found}

    def _packets_of(self, message_id):
        with self.lock:
            row = self.store.message(int(message_id)) if str(message_id).isdigit() else None
            if not row:
                raise cfg.ConfigError('Nie ma takiej wiadomości')
            image = self.store.image(row['id'])
            if image:
                show = self.chat.images.packets if row['dir'] == 'out' else self.chat.images.received
                return show(row, image)
            # zwykła depesza: ramki, które naprawdę poszły albo przyszły, każda próba i droga osobno
            to = row['peer'] if row['dir'] == 'out' else row['mine'] or self.config['call']
            wanted = ':{:<9}:{}'.format(to, row['text']) + ('{' + row['number'] if row['number'] else '')
            ours = row['dir'] == 'out' or row['source'] == 'wlasne'  # na własny znak: są tylko nadane ramki
            frames = self.store.frames_between(row['ts'] - 60, row['ts'] + 3600)
            return [{'raw': f['raw'], 'sent': f['ts']} for f in frames if wanted in f['raw'] and (f['source'] == 'nadane') == ours]

    def message_size(self, text, data):
        """Ile ramek zajmie wiadomość: zwykłymi depeszami (`plain`) i po kompresji (`packed`, liczone tylko na
        życzenie z `data`); None, gdy się nie da."""
        text = str(text)
        whole = tekst.tidy(text)
        return {'plain': len(split(self.clean(' '.join(text.split())))) if len(text) <= MAX_PLAIN else None,
                'packed': text_frames(whole, self._frame_length(data)[1])
                if data.get('packed') is True and 0 < len(whole) <= tekst.MAX_CHARS else None}

    def chat_send(self, peer, text, data=None):
        """`data`: `packed`, czyli z kompresją, o ile daje mniej ramek (odczyta ją tylko Eterion), i `long`, długość jej ramek."""
        data = data or {}
        chat, peer = self._sending_chat(peer)
        text = str(text)
        size = self.message_size(text, data)
        packed = data.get('packed') is True and size['packed'] and (size['plain'] is None or size['packed'] < size['plain'])
        if not packed and size['plain'] is None:
            raise cfg.ConfigError('Depesza jest za długa: bez kompresji najwyżej {} znaków, z kompresją {}'.format(MAX_PLAIN, tekst.MAX_CHARS))
        long, size = self._frame_length(data)
        if packed:
            self._parts_open(chat, peer, long)
        else:
            self._chat_open(chat)
        with self.lock:
            rows = [self.chat.images.send_text(chat, tekst.tidy(text), long, size)] if packed else self.chat.send(chat, ' '.join(text.split()))
        if not rows:
            raise cfg.ConfigError('Wpisz treść depeszy')
        return rows

    @staticmethod
    def picture(data):
        """(szerokość, wysokość, bajty, odcienie) z tego, co przysłała strona."""
        width, height = (cfg._number(data.get(k), bitmap.MIN_SIDE, bitmap.MAX_SIDE, 'Rozmiar obrazka') for k in 'wh')
        levels = cfg._number(data.get('levels', 2), 2, bitmap.MAX_LEVELS, 'Liczba odcieni')
        try:
            bits = bytearray(base64.b64decode(str(data.get('bits')), validate=True))
        except ValueError:
            bits = b''
        if len(bits) != bitmap.size(width, height, levels) or levels > 2 and max(bits) >= levels:
            raise cfg.ConfigError('Zły obrazek')
        if levels == 2:
            bits[-1] &= 0xff << (-width * height % 8) & 0xff  # punkty za końcem obrazka nie istnieją
        return width, height, bytes(bits), levels

    def _parts_open(self, chat, peer, long):
        """Czy części mają którędy pójść; na własny znak nie idą w eter."""
        if peer in self.message_calls():
            return
        self._chat_open(chat)
        if PARTS[long] > MAX_INFO and 'radio' not in self.chat.ways(chat):
            raise cfg.ConfigError('Ramki 512 i 1024 bajty idą tylko przez radio. Wybierz krótsze.')

    def _frame_length(self, data):
        """(numer w PARTS, znaków treści w części): strona podaje bajty ramki, a próbne długości mają sam numer."""
        if 'frame' not in data:
            long = cfg._number(data.get('long', 0), 0, len(PARTS) - 1, 'Długość ramek')
            return long, PARTS[long]
        if data['frame'] not in FRAMES:
            raise cfg.ConfigError('Zła długość ramki')
        return frame_parts(data['frame'])

    @staticmethod
    def _encoded(data, width, height, bits, levels, stale=None):
        return bitmap.encode(width, height, bits, levels, data.get('strong') is True, stale)[1]

    def image_size(self, data):
        """Ile ramek zajmie obrazek i ile sekund potrwa, bez powtórek."""
        width, height, bits, levels = self.picture(data)
        long, chars = self._frame_length(data)
        self.previews += 1  # nowy podgląd przerywa liczenie poprzedniego
        mine = self.previews
        try:
            text = self._encoded(data, width, height, bits, levels, lambda: self.previews != mine)
        except bitmap.Stale:
            raise cfg.ConfigError('Przeliczanie przerwane, bo jest nowsze')
        parts = part_count(text, chars)
        chosen, to = self._chosen_way(data['ways']) if 'ways' in data else None, data.get('to')
        way = self._image_way(chosen, to)
        if PARTS[long] > MAX_INFO and way == 'aprsis':
            way = 'tylko-radio'
        size = {'parts': parts, 'seconds': parts * gap(long), 'max': MAX_PARTS, 'way': way}
        if way == 'brak':
            size['why'] = self._closed_why(self.chat.own(self._chat(to)[0]) if to else self.config['call'], chosen)
        return size

    def _image_way(self, chosen=None, to=None):
        """Którędy teraz poszedłby obrazek w rozmowie `to`: 'radio', 'aprsis', 'wlasne' (na własny znak, bez nadawania),
        'brak' połączenia albo 'wylaczone' nadawanie."""
        if not self.config['transmit']:
            return 'wylaczone'
        src = self.config['call']
        if to:
            chat, peer = self._chat(to)
            if peer in self.message_calls():
                return 'wlasne'
            src = self.chat.own(chat)
        for way in self.ways_for(src):
            if (not chosen or way == chosen) and self._way_up(way, src):
                return way
        return 'brak'

    def _closed_why(self, src, chosen):
        """Dlaczego znak `src` nie może teraz nadać drogą `chosen` ('radio', 'aprsis' albo None, czyli żadną)."""
        login = self._login_problem(src) if chosen != 'radio' else None
        if login:
            return login
        if chosen == 'aprsis':
            return 'Brak połączenia z APRS-IS'
        if chosen == 'radio':
            return 'Brak połączenia z Direwolfem' if self.via() == 'radio' else 'Radio jest wyłączone w Ustawieniach'
        return 'Brak połączenia z radiem i z APRS-IS'

    def _way_up(self, way, src):
        if way == 'aprsis' and self._is_foreign(src):
            return self.beacon_links[cfg.base(src)].ready
        return self.states.get(way, {}).get('state') == 'polaczono'

    def image_send(self, peer, data):
        chat, peer = self._sending_chat(peer)
        width, height, bits, levels = self.picture(data)
        long, chars = self._frame_length(data)
        self._parts_open(chat, peer, long)
        if part_count(self._encoded(data, width, height, bits, levels), chars) > MAX_PARTS:
            raise cfg.ConfigError('Obrazek jest za duży. Zmniejsz rozmiar albo liczbę odcieni.')
        with self.lock:
            return self.chat.images.send(chat, width, height, bits, 'd' if data.get('digi') is True else 'b', levels, long,
                                         data.get('strong') is True, chars)

    def _sending_chat(self, value):
        """Jak `_chat`, gdy zaraz coś w tej rozmowie wyślemy."""
        chat, peer = self._chat(value, sending=True)
        self._may_transmit(self._is_foreign(self.chat.own(chat)))
        self._not_blocked(peer)
        return chat, peer

    def _not_blocked(self, peer):
        if peer not in self.message_calls() and self.hidden(peer):
            raise cfg.ConfigError('{} jest na liście blokad'.format(peer))

    def chat_action(self, action, peer=None, path=None, message_id=None, ways=None):
        with self.lock:
            if action in ('retry', 'push'):
                row = self.store.message(message_id)
                if row:
                    self._not_blocked(row['peer'])
                    if in_parts(row):  # beacon mógł zostać wyłączony
                        self._chat(chat_key(row['peer'], row['mine']), sending=True)
            if action in ('cancel', 'retry', 'push'):
                getattr(self.chat, action)(message_id)
                return
            if action == 'remove':  # razem z tym, co jeszcze miało pójść
                row = self.store.message(message_id)
                if row:
                    self.store.delete_message(message_id)
                    self._publish('message-gone', message_id)
                    self._publish('chat', self.store.chat(chat_key(row['peer'], row['mine'])))
                return
            chat = self._chat(peer)[0]
            if action == 'path':
                self.store.set_chat(chat, None if path is None else cfg.valid_path(path), self._chosen_way(ways))
            elif action == 'read':
                self.store.read_chat(chat)
            elif action == 'delete':
                self.store.delete_chat(chat)
                self._publish('chat-gone', chat)
                return
            elif action == 'clear':
                self.store.clear_chat(chat)
                self._publish('chat-cleared', chat)
            self._publish('chat', self.store.chat(chat))

    def _chosen_way(self, ways):
        """Wybór „eter” / „net” rozmowy albo biuletynu: jedna droga albo None, czyli obie (także gdy nic nie podano)."""
        if ways is None:
            return None
        chosen = [way for way in ('radio', 'aprsis') if isinstance(ways, list) and way in ways]
        if not chosen:
            raise cfg.ConfigError('Zaznacz eter lub net')
        return chosen[0] if len(chosen) == 1 else None

    def _chat_open(self, peer):
        if not self.chat.ways(peer):
            raise cfg.ConfigError(self._closed_why(self.chat.own(peer), self.store.chat(peer)['ways']))

    def _chat(self, value, sending=False):
        """(klucz rozmowy, znak rozmówcy) z tego, co przysłała strona: „ROZMÓWCA” albo „ROZMÓWCA>BEACON”."""
        peer, _, mine = str(value or '').strip().upper().partition('>')
        peer = self._peer(peer)
        if mine:
            mine = self._peer(mine)
        if mine == self.config['call']:
            mine = ''
        if sending and mine and mine not in self.message_calls():
            raise cfg.ConfigError('Tym znakiem nie można pisać: zaznacz przy beaconie „Odbieraj depesze”')
        return chat_key(peer, mine), peer

    def _peer(self, peer):
        peer = str(peer or '').strip().upper()
        # adresatem bywa też usługa, np. WXBOT, więc nie wymagamy kształtu znaku
        if not cfg.HOP.match(peer.partition('-')[0]) or len(peer) > 9 or not peer.replace('-', '').isalnum():
            raise cfg.ConfigError('Adresat: wpisz znak, np. SP3ABC-7')
        return peer

    # --- odbiór ---

    def on_state(self, source, state, text):
        self.states[source] = {'state': state, 'text': text}
        self._publish('link', dict(self.states[source], source=source))

    def _on_beacon_frame(self, source, frame):
        """Z logowania dodatkowego beacona bierzemy tylko depesze na moje znaki, reszta to nie nasz odbiór."""
        report = decode(frame)
        parsed = report['kind'] == 'wiadomosc' and parse(report['body'])
        if parsed and parsed[0] != self.config['call'] and (
                parsed[0] in self.message_calls() or parsed[0] in self.answers.calls()):
            self.on_frame(source, frame)

    def _to_net(self, frame, now):
        """iGate: ramka z eteru do APRS-IS. Bez zgody na nadawanie i przyjętego passcode nic nie idzie."""
        c, link = self.config, self.links.get('aprsis')
        if c['igate'] and c['transmit'] and getattr(link, 'verified', False):
            line = self.gate.line(frame, c['call'], self._own_calls(), now)
            if line:
                link.write(line)

    def on_frame(self, source, frame):
        now = time.time()
        report = decode(frame)
        row = dict(report, ts=now, source=source, raw=frame.tnc2())
        if source == 'radio' and self.reception and self.config['direwolf']['host'] in LOCAL:
            row.update(self.reception.of(row['raw']))
        with self.lock:
            if source == 'radio':
                self._to_net(frame, now)
            key = (report['sender'], frame.info if 'gate' not in report else frame.info.partition(b':')[2])
            if now >= self._next_forget:  # nie przy każdej ramce: przy dużym ruchu to tysiące wpisów
                self._next_forget = now + DUPLICATE_SECONDS
                self.recent = dict((k, t) for k, t in self.recent.items() if now - t < DUPLICATE_SECONDS)
            repeated = now - self.recent.get(key, 0) < DUPLICATE_SECONDS
            if not repeated:
                self.recent[key] = now
            row['repeated'] = repeated
            row['id'] = self.store.add_frame(row)
            if self.journal:
                self.journal.frame(now, source, row['raw'])
            self._publish('frame', row)
            if source != 'nadane':
                self._learn(source, frame, now)
            self._heard_beacon(frame)
            mine = report['sender'] in self.message_calls()
            if mine and report['kind'] == 'wiadomosc' and (source == 'aprsis' or any(p.endswith('*') for p in frame.path)):
                self.chat.heard_own(report['sender'], report['body'])
            if report['sender'] == self.config['call']:
                return
            blocked = self.hidden(report['sender'])
            if report['kind'] == 'wiadomosc' and not blocked and not mine:
                self.chat.receive(source, report['sender'], report['body'], now, _route(source, frame, report))
                self.mail.receive(report['sender'], report['body'], row['raw'], now)
            if not blocked and not repeated:
                self.answers.receive(source, frame, report['sender'], now)
            if report['kind'] == 'biuletyn':
                self.bulletins.receive(source, report['sender'], report['body'], ','.join(frame.path), now)
            if 'tdef' in report and not blocked:
                self._define_telemetry(report['to'], report['tdef'])
            new = report['name'] not in self.stations
            station = self._update_station(source, frame, report, now, repeated)
            if station and new and self.journal:
                self.journal.station(station)
            if station:
                self.store.save_station(station)
                self._publish('station', station)

    def _define_telemetry(self, name, part):
        station = self.stations.get(name)
        if len(self.tdefs) >= 1000 and name not in self.tdefs:
            self.tdefs.clear()  # dane z eteru, więc nie mogą rosnąć bez końca
        tdef = dict(self.tdefs.get(name) or (station or {}).get('tdef') or {}, **part)
        self.tdefs[name] = tdef
        if station and station.get('tdef') != tdef:
            station = self.stations[name] = dict(station, tdef=tdef)
            self.store.save_station(station)
            self._publish('station', station)

    def _update_station(self, source, frame, report, now, repeated):
        name = report['name']
        old = self.stations.get(name)
        if report.get('alive') is False:
            if old:
                del self.stations[name]
                self._publish('gone', name)
            return None
        station = dict(old or {'name': name, 'first': now, 'count': 0, 'heard': {}})
        station['ts'] = now
        station['heard'] = dict(station['heard'], **{source: now})
        if repeated and old:
            self.stations[name] = station
            return station
        station['count'] += 1
        station['kind'] = 'obiekt' if report['kind'] == 'obiekt' else 'stacja'
        station['sender'] = report['sender']
        station['path'] = ','.join(frame.path)
        if 'app' in report:  # np. status Mic-E bez znacznika nie kasuje tego, co już wiemy
            station['app'] = report['app']
        station['gate'] = report.get('gate')
        if station['kind'] == 'stacja' and 'msg' in report:
            # kto choć raz sam napisał, ten przyjmuje wiadomości, cokolwiek mówią pozycje
            if report['kind'] == 'wiadomosc':
                station['talks'] = True
            station['msg'] = station.get('talks', False) or report['msg']
        if source == 'radio':
            station['direct'] = 'gate' not in report and not any(p.endswith('*') for p in frame.path)
        if 'lat' in report and self._position_ok(station, report, now):
            moved = not old or (old.get('lat'), old.get('lon')) != (report['lat'], report['lon'])
            for key in FIELDS:
                if key != 'weather':  # pozycja bez pogody nie kasuje ostatniego raportu
                    station.pop(key, None)
            station['pos_ts'] = now
            # ślad beacona z pozycją z przeglądarki prowadzi _place(); spóźnione echo z digi cofałoby kreskę
            if moved and not any(b['gps'] and b['call'] == name for b in self.config['beacons']):
                self.store.add_track(name, now, report['lat'], report['lon'])
            station.update((k, report[k]) for k in FIELDS if k in report)
        else:
            if report['kind'] == 'status':
                station['status'] = report['comment']
            if 'weather' in report:
                station['weather'] = report['weather']
        if 'weather' in report:
            station['weather_ts'] = now
        if 'telemetry' in report:
            station['telemetry'] = report['telemetry']
            station['telemetry_ts'] = now
        if name in self.tdefs:
            station['tdef'] = self.tdefs[name]
        self.stations[name] = station
        return station

    @staticmethod
    def _position_ok(station, report, now):
        """Odrzuca pojedynczy niemożliwy skok. Drugi raport z tego samego miejsca potwierdza zmianę."""
        if 'lat' not in station:
            return True
        here = report['lat'], report['lon']
        suspect = station.pop('suspect', None)
        if suspect and distance(suspect[0], suspect[1], *here)[0] < 50:
            return True
        km = distance(station['lat'], station['lon'], *here)[0]
        hours = max(now - station['pos_ts'], 1) / 3600
        if km < 2 or km / hours < JUMP_KMH:
            return True
        station['suspect'] = here
        return False
