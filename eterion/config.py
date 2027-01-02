"""Ustawienia w pliku JSON."""
import filecmp
import json
import os
import re
import shutil

HOME = os.path.expanduser('~')
# ustawienia, historia, mapa, klucze i dziennik w jednym katalogu
DIR = os.path.join(HOME, '.eterion')
CONFIG_DIR = DATA_DIR = DIR
LOG_DIR = os.path.join(DIR, 'dziennik')

# miejsca używane do wersji 0.22, stąd migrate.py przenosi dane
OLD_CONFIG_DIR = os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.join(HOME, '.config'), 'aprs-panel')
OLD_DATA_DIR = os.path.join(os.environ.get('XDG_DATA_HOME') or os.path.join(HOME, '.local', 'share'), 'aprs-panel')
OLD_LOG_DIR = os.path.join(HOME, 'aprs-panel')

DEFAULTS = {
    'call': '',
    'lat': None,
    'lon': None,
    'direwolf': {'enabled': True, 'type': 'agwpe', 'host': '127.0.0.1', 'port': 8000},
    'aprsis': {'enabled': False, 'host': 'euro.aprs2.net', 'port': 14580, 'radius': 100, 'passcode': ''},
    'path': 'WIDE2-1',  # depesze, biuletyny, zapytania; każdy beacon ma własną
    'transmit': False,
    'igate': False,  # ramki usłyszane przez radio idą do APRS-IS
    'answer': True,  # znak stacji odpowiada na cudze zapytania; beacony mają własne zaznaczenie
    'remember': True,  # stacje i ramki zostają na listach po zamknięciu programu
    'show_saved': False,  # po uruchomieniu lista ramek pokazuje też te sprzed zamknięcia
    'beacons': [],  # każdy z własnym znakiem i pozycją; pierwszy dodaje Engine przy pierwszym zapisie stacji
    'smtp': {'enabled': False, 'host': '', 'port': 587, 'user': '', 'password': '', 'encryption': 'starttls',
             'from': '', 'to': '', 'subject': ''},
    'map': 'wektor',  # wbudowana: świeża instalacja ma mapę bez internetu
    'theme': 'morski',
    'lang': 'en',  # język interfejsu strony, dopóki użytkownik nie wybierze swojego
    'map_tone': 'ciemna',  # kolory mapy, niezależne od motywu
    'spam_count': 15,  # od tylu ramek w spam_minutes minut stacja trafia do zakładki Flood
    'spam_minutes': 30,
    'blocked': [],  # znaki, których program nie pokazuje; zmienia je tylko zakładka Blokady
}
# wyglądy usunięte w wersji 0.57 i to, co dostaje w zamian ten, kto ich używał
# („Eterion” usunięty po 1.9.1)
# (tak samo „Pustynna burza” i „Moro” z 0.81-0.84 oraz „LCD” do 0.99.3, „Instytut 1975” i zielony oscyloskop do 0.99.5, „Karyna” z próbnej 0.99.9)
REPLACED = {'theme': {'sredni': 'ciemny', 'gg': 'jasny', 'moro': 'wojskowy', 'las': 'wojskowy', 'lcd': 'jasny', 'lab': 'ciemny', 'karyna': 'stalowy', 'kremowy': 'stalowy', 'eterion': 'jasny', 'eterion-ciemny': 'jasny', 'eterion-jasny': 'jasny', 'posredni': 'ciemny'}, 'map_tone': {'srednia': 'ciemna', 'gg': 'jasna', 'lcd': 'jasna', 'abc': 'jasna', 'oscyloskop': 'ciemna', 'karyna': 'stalowa', 'kremowa': 'stalowa', 'eterion': 'jasna', 'eterion-ciemna': 'jasna', 'eterion-jasna': 'jasna', 'posrednia': 'ciemna'}}
MAPS = ('offline', 'online', 'prosta', 'wektor')
TONES = ('jasna', 'stalowa', 'ciemna', 'morska', 'wojskowa')
THEMES = ('jasny', 'stalowy', 'ciemny', 'morski', 'wojskowy', 'aprsdroid', 'aprsdroid-jasny')
LANGS = ('pl', 'en')
# do 0.88 puste „Kolory mapy” (dziś „Kolorystyka”) znaczyły „jak wygląd”: tak wyglądała wtedy mapa przy każdym motywie
OLD_TONES = {'ciemny': 'ciemna', 'wojskowy': 'wojskowa'}
CALL = re.compile(r'^[A-Z0-9]{3,6}(-([1-9]|1[0-5]))?$')
HOP = re.compile(r'^[A-Z0-9]{1,6}(-([0-9]|1[0-5]))?$')
ADDRESS = re.compile(r'^[!#-+\--9=?A-~.]+@[A-Za-z0-9.-]+$')
HOST = re.compile(r'^[A-Za-z0-9.:_-]{1,253}$')
# nazwy obiektów i znaki z APRS-IS mają różne kształty, więc wystarczy 1-9 drukowalnych znaków
BLOCKED = re.compile(r'^[!-~]([ -~]{0,7}[!-~])?$')
MAX_BLOCKED = 200
MAX_BEACONS = 11  # dawny główny i 10 dodatkowych


class ConfigError(ValueError):
    pass


def _number(value, low, high, name, kind=int):
    try:
        if isinstance(value, bool):
            raise ValueError
        number = kind(value)
    except (TypeError, ValueError, OverflowError):
        raise ConfigError(name + ': wpisz liczbę')
    if not low <= number <= high:
        raise ConfigError('{}: dozwolone od {} do {}'.format(name, low, high))
    return number


def _choice(value, allowed, name):
    if value not in allowed:
        raise ConfigError(name + ': nieznana wartość')
    return value


def _host(value, name):
    value = str(value).strip()
    if not HOST.match(value):
        raise ConfigError(name + ': zły adres')
    return value


def valid_path(value, name='Ścieżka'):
    hops = [h.strip() for h in str(value or '').upper().split(',') if h.strip()]
    if len(hops) > 8 or not all(HOP.match(h) for h in hops):
        raise ConfigError(name + ': wpisz np. WIDE1-1,WIDE2-1')
    total = sum(int(h[-1]) for h in hops if re.match(r'^[A-Z]+[1-7]-[1-7]$', h))
    if total > 3:
        raise ConfigError(name + ': najwyżej 3 powtórzenia, dłuższa ścieżka zapycha kanał')
    return ','.join(hops)


def valid_call(value, name='Znak'):
    call = str(value or '').strip().upper()
    if not CALL.match(call):
        raise ConfigError(name + ': wpisz np. SP3ABC albo SP3ABC-7')
    return call


def base(call):
    """Znak bez SSID; passcode APRS-IS obejmuje go z każdym SSID."""
    return call.split('-')[0]


def _passcode(value):
    """Pusty (albo -1) znaczy tylko odbiór. Programu do liczenia kodu celowo tu nie ma."""
    text = str('' if value is None else value).strip()
    if text in ('', '-1'):
        return ''
    if not re.match(r'^[0-9]{1,5}$', text) or int(text) > 32767:
        raise ConfigError('Passcode APRS-IS: wpisz liczbę przydzieloną do tego znaku albo zostaw puste')
    return str(int(text))


def _smtp(part, call, old):
    s = {'enabled': bool(part['enabled']), 'host': str(part['host'] or '').strip(),
         'port': _number(part['port'], 1, 65535, 'Port serwera poczty'),
         'user': str(part['user'] or '').strip(), 'password': str(part['password'] or ''),
         'encryption': _choice(part['encryption'], ('starttls', 'ssl', 'none'), 'Szyfrowanie'),
         'from': str(part['from'] or '').strip(), 'to': str(part['to'] or '').strip(),
         # trafia do nagłówka maila, więc bez znaków sterujących; puste: tytuł ze znakiem nadawcy
         'subject': ''.join(ch for ch in str(part.get('subject') or '') if ch.isprintable()).strip()[:200]}
    if s['host'] and not HOST.match(s['host']):
        raise ConfigError('Serwer poczty: zły adres')
    # strona nie dostaje hasła, więc puste pole znaczy „bez zmian”, ale tylko dla tego samego konta
    if not s['password'] and old and (old['host'], old['user']) == (s['host'], s['user']):
        if old['password'] and (old['port'], old['encryption']) != (s['port'], s['encryption']):
            # inaczej ktoś mógłby wyłączyć szyfrowanie i wysłać zapamiętane hasło otwartym tekstem
            raise ConfigError('Po zmianie portu lub szyfrowania wpisz hasło poczty jeszcze raz')
        s['password'] = old['password']
    if not s['user']:
        s['password'] = ''
    try:
        (s['user'] + s['password']).encode('ascii')
    except UnicodeEncodeError:
        raise ConfigError('Login i hasło poczty: bez polskich liter i innych znaków spoza ASCII')
    if not s['from'] and ADDRESS.match(s['user']):
        s['from'] = s['user']
    for key, name in (('from', 'Adres nadawcy'), ('to', 'Adres docelowy')):
        if s[key] and not ADDRESS.match(s[key]):
            raise ConfigError(name + ': wpisz adres e-mail')
    if s['enabled']:
        if not (call and s['host'] and s['from'] and s['to']):
            raise ConfigError('Maile wymagają znaku, serwera, adresu nadawcy i odbiorcy')
        if s['user'] and not s['password']:
            raise ConfigError('Wpisz hasło poczty')
    return s


def public(config):
    """Ustawienia dla strony: bez hasła."""
    smtp = dict(config['smtp'], password='', password_set=bool(config['smtp']['password']))
    return dict(config, smtp=smtp)


def valid_blocked(value):
    name = str(value or '').strip().upper()
    if not BLOCKED.match(name) or not re.search('[0-9A-Z]', name):  # same gwiazdki blokowałyby wszystkich
        raise ConfigError('Blokada: wpisz znak, np. SP3ABC, SP3ABC-7 albo SP3*')
    return name


def is_blocked(blocked, name):
    """Wpis bez końcówki (SP3ABC) obejmuje wszystkie SSID, z końcówką tylko tę jedną.
    Gwiazdka zastępuje dowolny ciąg, także pusty (SP3*)."""
    name = str(name or '').upper()
    if not name:
        return False
    forms = (name, name.partition('-')[0])
    return any(f in blocked for f in forms) or any(
        re.match(re.escape(entry).replace('\\*', '.*') + r'\Z', f) for entry in blocked if '*' in entry for f in forms)


def _source(value):
    if value and not (isinstance(value, str) and re.match(r'^[0-9a-f]{16}\Z', value)):
        raise ConfigError('Złe ustawienia')
    return value or ''


def _beacons(items, main):
    """Lista beaconów; `main` to znak stacji, którego passcode jest w „APRS-IS”."""
    if not isinstance(items, list) or len(items) > MAX_BEACONS:
        raise ConfigError('Beacony: najwyżej {}'.format(MAX_BEACONS))
    out, calls = [], set()
    for item in items:
        if not isinstance(item, dict):
            raise ConfigError('Złe ustawienia')
        call = valid_call(item.get('call'))
        if call in calls:
            raise ConfigError('Beacon {}: ten znak jest już na liście, wybierz inny SSID'.format(call))
        calls.add(call)
        symbol, comment = str(item.get('symbol') or '/-'), str(item.get('comment') or '').strip()
        if not re.match(r'^[/\\0-9A-Z][!-}]$', symbol):
            raise ConfigError('Ikona: nieznany symbol')
        if len(comment) > 43:
            raise ConfigError('Opis beacona: najwyżej 43 znaki')
        if item.get('lat') is None or item.get('lon') is None:
            raise ConfigError('Beacon {}: wskaż pozycję na mapce'.format(call))
        entry = {
            'call': call, 'symbol': symbol, 'comment': comment,
            'path': valid_path(item.get('path', ''), 'Ścieżka beacona'),
            'passcode': '' if base(call) == base(main) else _passcode(item.get('passcode')),  # swój znak ma go w „APRS-IS”
            'lat': round(_number(item['lat'], -90, 90, 'Szerokość', float), 6),
            'lon': round(_number(item['lon'], -180, 180, 'Długość', float), 6),
            'minutes': _number(item.get('minutes', 30), 10, 1440, 'Odstęp beacona'),
            'radio': bool(item.get('radio')), 'net': bool(item.get('net')), 'enabled': bool(item.get('enabled')),
            'messages': bool(item.get('messages', True)),  # odbieraj depesze na ten znak
            'answer': bool(item.get('answer')),  # odpowiadaj na zapytania z tego znaku
            'default': bool(item.get('default')) and not any(e['default'] for e in out),  # jego nadaje przycisk na górnej belce
            'gps': _source(item.get('gps')),  # numer przeglądarki, która podaje pozycję (Engine.locate), '' gdy stoi w miejscu
            'igate': bool(item.get('igate')) and not any(e['igate'] for e in out)}  # włącza się i wyłącza razem z iGate
        if entry['enabled'] and not (entry['radio'] or entry['net']):
            raise ConfigError('Beacon {}: zaznacz eter lub net'.format(call))
        out.append(entry)
    return out


def validate(raw, old=None):
    """Zwraca pełne, sprawdzone ustawienia. Brakujące pola dostają wartości domyślne."""
    if not isinstance(raw, dict):
        raise ConfigError('Złe ustawienia')
    parts = {}
    for key in ('direwolf', 'aprsis', 'smtp'):
        part = raw.get(key, {})
        if not isinstance(part, dict):
            raise ConfigError('Złe ustawienia')
        parts[key] = dict(DEFAULTS[key], **part)
    c = dict(DEFAULTS, **raw)
    for key, names in REPLACED.items():
        if isinstance(c[key], str):
            c[key] = names.get(c[key], c[key])
    if raw.get('theme') and not raw.get('map_tone'):  # bez motywu to świeża instalacja: zostają domyślne
        c['map_tone'] = OLD_TONES.get(str(c['theme']), 'jasna')
    d, i = parts['direwolf'], parts['aprsis']
    call = valid_call(c['call']) if str(c['call'] or '').strip() else ''
    if not isinstance(c['blocked'], list) or len(c['blocked']) > MAX_BLOCKED:
        raise ConfigError('Blokady: najwyżej {} znaków'.format(MAX_BLOCKED))
    lat = lon = None
    if c['lat'] is not None and c['lon'] is not None:
        lat = round(_number(c['lat'], -90, 90, 'Szerokość', float), 6)
        lon = round(_number(c['lon'], -180, 180, 'Długość', float), 6)
    out = {
        'call': call, 'lat': lat, 'lon': lon,
        'direwolf': {
            'enabled': bool(d['enabled']),
            'type': _choice(d['type'], ('agwpe', 'kiss'), 'Rodzaj połączenia'),
            'host': _host(d['host'], 'Adres Direwolfa'),
            'port': _number(d['port'], 1, 65535, 'Port Direwolfa'),
        },
        'aprsis': {
            'enabled': bool(i['enabled']),
            'host': _host(i['host'], 'Serwer APRS-IS'),
            'port': _number(i['port'], 1, 65535, 'Port APRS-IS'),
            'radius': _number(i['radius'], 1, 20000, 'Promień'),
            'passcode': _passcode(i['passcode']),
        },
        'path': valid_path(c['path']),
        'transmit': bool(c['transmit']),
        'igate': bool(c['igate']),
        'answer': bool(c['answer']),
        'remember': bool(c['remember']),
        'show_saved': bool(c['show_saved']),
        'beacons': _beacons(c['beacons'], call),
        'smtp': _smtp(parts['smtp'], call, old and old['smtp']),
        'blocked': sorted(set(valid_blocked(n) for n in c['blocked'])),
        'map': _choice(c['map'], MAPS, 'Mapa'),
        'map_tone': _choice(c['map_tone'], TONES, 'Kolorystyka mapy'),
        'theme': _choice(c['theme'], THEMES, 'Wygląd'),
        'lang': _choice(c['lang'], LANGS, 'Język'),
        'spam_count': _number(c['spam_count'], 3, 1000, 'Flood: liczba ramek'),
        'spam_minutes': _number(c['spam_minutes'], 5, 1440, 'Flood: czas w minutach'),
    }
    if out['aprsis']['enabled'] and (not call or lat is None):
        raise ConfigError('APRS-IS wymaga znaku i pozycji stacji')
    if out['transmit'] and not call:
        raise ConfigError('Nadawanie wymaga znaku')
    return out


def lang():
    """Język wybrany na tym komputerze, dla ikony przy zegarze i powiadomień (stronę tłumaczy static/jezyk.js)."""
    try:
        with open(os.path.join(CONFIG_DIR, 'ustawienia.json'), encoding='utf-8') as f:
            found = json.load(f)['lang']
    except (OSError, ValueError, KeyError, TypeError):
        found = None
    return found if found in LANGS else DEFAULTS['lang']


def load(path):
    try:
        with open(path, encoding='utf-8') as f:
            raw = json.load(f)
        return validate(raw)
    except FileNotFoundError:
        return validate({})
    except OSError as e:
        print('Nie mogę przeczytać ustawień {}: {}'.format(path, e))
        return validate({})
    except ConfigError as e:
        print('Pomijam złe wartości w ustawieniach {}: {}'.format(path, e))
        _keep(path)
        return _salvage(raw)
    except ValueError as e:
        print('Pomijam uszkodzone ustawienia {}: {}'.format(path, e))
        _keep(path)
        return validate({})


def _keep(path):
    """Odkłada kopię złego pliku, zanim następny zapis go zastąpi."""
    copy = path + '.zle'
    try:
        if not os.path.exists(copy) or not filecmp.cmp(path, copy, shallow=False):
            shutil.copy2(path, copy)  # z prawami pliku: jest w nim hasło poczty
    except OSError as e:
        print('Bez kopii ustawień: {}'.format(e))


def _salvage(raw):
    """Zostawia wszystko, co jest dobre; domyślne wartości dostają tylko złe pola."""
    good = {}
    if not isinstance(raw, dict):
        return validate(good)

    def fits(trial):
        try:
            validate(trial)
            return True
        except (ValueError, TypeError):
            return False

    def fields(values, start, wrap):
        # włączniki na końcu, bo wymagają innych pól
        part = dict(start)
        for name in sorted(values, key=lambda n: (n == 'enabled', n)):
            trial = dict(part, **{name: values[name]})
            if fits(wrap(trial)):
                part = trial
        return part
    first = ('call', 'lat', 'lon')
    for key in first + tuple(sorted(k for k in DEFAULTS if k not in first)):
        if key not in raw:
            continue
        if key == 'beacons' and isinstance(raw[key], list):
            good[key] = []
            for item in raw[key]:
                start = dict((k, item[k]) for k in first if k in item) if isinstance(item, dict) else {}
                if fits(dict(good, beacons=good[key] + [start])):
                    good[key] = good[key] + [fields(item, start, lambda t: dict(good, beacons=good['beacons'] + [t]))]
        elif isinstance(DEFAULTS.get(key, {}), dict):
            if isinstance(raw[key], dict):
                good[key] = fields(raw[key], {}, lambda t: dict(good, **{key: t}))
        elif fits(dict(good, **{key: raw[key]})):
            good[key] = raw[key]
    return validate(good)


def save(path, config):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)  # w pliku jest hasło poczty
    os.chmod(tmp, 0o600)
    with open(fd, 'w', encoding='utf-8') as f:
        json.dump(config, f, indent=2, ensure_ascii=False)
    os.replace(tmp, path)
