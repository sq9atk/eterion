"""Zrzuty ekranu do instrukcji: python3 zrzuty.py KATALOG_ZE_ŹRÓDŁAMI KATALOG_WYNIKU [krok…]

Kroki: glowne okienka rozmowy zdalnie motywy telefon kreator (bez podania wszystkie). Każdy działa sam, więc można je puścić równolegle.
Osobne kroki: github, obrazki na stronę projektu (wynik zmniejsza się i trafia do docs/zrzuty), i artykul.

Uruchamia osobną kopię programu z własnym HOME. „Radio” (KISS), „APRS-IS” i „ssh” to atrapy na 127.0.0.1,
więc nic nie idzie w eter ani do sieci, a działającego Eteriona to nie rusza. Znaki i treści są zmyślone.
Z internetu przeglądarka pobiera tylko kafelki OpenStreetMap: zrzuty są w motywie jasnym z tą mapą,
a inny motyw albo rodzaj mapy ma tylko to, co go pokazuje.
"""
import base64, json, os, re, shutil, socket, struct, subprocess, sys, tempfile, threading, time, urllib.request

SRC, OUT = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
TU = os.path.dirname(os.path.abspath(__file__))
TMP = tempfile.mkdtemp(prefix='eterion-zrzuty-')
EN = os.environ.get('JEZYK') == 'en'  # JEZYK=en: zrzuty do angielskiej instrukcji
KROKI = sys.argv[3:] or ['glowne', 'okienka', 'rozmowy', 'zdalnie', 'motywy', 'telefon', 'kreator']


def wolny_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


PORT, PORT2, CDP = wolny_port(), wolny_port(), wolny_port()
os.makedirs(OUT, exist_ok=True)
procesy = []


# --- atrapy radia i APRS-IS ---

def adres(c, last, h=False):
    n, _, s = c.rstrip('*').partition('-')
    return bytes(ord(x) << 1 for x in n.ljust(6)) + bytes([0x60 | (0x80 if h else 0) | (int(s or 0) << 1) | last])


def ax25(src, info, path=()):
    d = adres('APRS', 0) + adres(src, 0 if path else 1)
    for i, p in enumerate(path):
        d += adres(p, 1 if i == len(path) - 1 else 0, p.endswith('*'))
    return d + b'\x03\xf0' + info.encode()


def kiss(f):
    return b'\xc0\x00' + f.replace(b'\xdb', b'\xdb\xdd').replace(b'\xc0', b'\xdb\xdc') + b'\xc0'


def poz(lat, lon, tab, sym, opis):
    return '!%02d%05.2fN%s%03d%05.2fE%s%s' % (int(lat), (lat % 1) * 60, tab, int(lon), (lon % 1) * 60, sym, opis)


DEM = ('SR9DEM*',)
RADIO = [
    ('SR9DEM', poz(50.300, 18.950, '/', '#', 'PHG5360 Digi przykladowe'), ()),
    ('SP9UAZ-9', poz(50.282, 19.085, '/', 'j', '045/037 UAZ w terenie'), DEM),
    ('SP9MAZ-9', poz(50.215, 18.930, '/', 'k', '090/052 MAZ w trasie'), DEM),
    ('SP9GAD-9', poz(50.272, 19.045, '/', '>', '060/037'), ()),
    ('SP9QTH', poz(50.290, 19.120, '/', '-', 'QTH przykladowe 438.800 MHz'), ()),
    ('SP9XYZ-7', '=' + poz(50.235, 19.050, '/', '[', 'Spacer z APRSdroid')[1:], DEM),
    ('SP9ROW-5', poz(50.200, 19.080, '/', 'b', '045/018 Rowerem'), DEM),
    ('SP9CAR-9', poz(50.320, 18.880, '/', 'v', '180/071'), ()),
    ('SP9WX-13', poz(50.205, 18.940, '/', '_', '225/004g009t036r001p003P002h81b10174 WX'), ()),
    ('SP9MTO', poz(50.335, 19.090, '/', '_', '270/007g013t034r000p000P000h88b10162 WX'), ()),
    ('SP9BAZA', poz(50.248, 18.900, '/', ';', 'Baza terenowa 145.500'), ()),
    ('SR9DEM', ';REPEATER *261200z' + poz(50.238, 19.095, '/', 'r', '439.200MHz T127 -760')[1:], ()),
    ('SR9DEM', ':SR9DEM   :PARM.Napiecie,Temperatura,Prad', ()),
    ('SR9DEM', ':SR9DEM   :UNIT.V,st.C,A', ()),
    ('SR9DEM', ':SR9DEM   :EQNS.0,0.1,0,0,1,-40,0,0.01,0', ()),
    ('SR9DEM', 'T#001,134,046,042,000,000,00000000', ()),
    ('SP9QTH', ':BLN2     :Gielda krotkofalarska w sobote od 9:00', ()),
    ('SP9XYZ-7', ':BLN1     :Spotkanie klubowe w srode o 18:00, zapraszamy!', DEM),
    ('SR9DEM', ':BLN1WX   :Uwaga: wieczorem silny wiatr, sprawdz anteny', ()),
    ('SQ9TST-9', '=' + poz(50.262, 18.975, '/', 'j', '090/048 w drodze')[1:], DEM),
]
NET = [
    'SR9IGA>APRS,TCPIP*:' + poz(50.345, 19.000, 'I', '&', 'iGate RX'),
    'SP9NET-1>APRS,TCPIP*:' + poz(50.180, 19.000, '/', '-', 'Stacja z internetu'),
    'SP9BOAT>APRS,TCPIP*:' + poz(50.245, 19.150, '/', 's', 'Zalew, kurs na przystan'),
    'SP9HEL>APRS,TCPIP*:' + poz(50.310, 19.040, '/', 'X', '120/090/A=001200'),
]
if EN:
    PO_ANGIELSKU = (
        ('PHG5360 Digi przykladowe', 'PHG5360 Example digi'), ('UAZ w terenie', 'UAZ off-road'), ('MAZ w trasie', 'Truck on the road'),
        ('QTH przykladowe', 'Example QTH'), ('Spacer z APRSdroid', 'Walking with APRSdroid'), ('Rowerem', 'Cycling'),
        ('Baza terenowa', 'Field base'), ('Napiecie,Temperatura,Prad', 'Voltage,Temperature,Current'), ('V,st.C,A', 'V,deg.C,A'),
        ('Gielda krotkofalarska w sobote od 9:00', 'Ham radio flea market, Saturday from 9:00'),
        ('Spotkanie klubowe w srode o 18:00, zapraszamy!', 'Club meeting on Wednesday at 18:00, welcome!'),
        ('Uwaga: wieczorem silny wiatr, sprawdz anteny', 'Strong wind this evening, check your antennas'), ('w drodze', 'on the road'),
        ('Stacja z internetu', 'Station from the internet'), ('Zalew, kurs na przystan', 'Lake, heading for the marina'))

    def po_angielsku(tekst):
        for pl, en in PO_ANGIELSKU:
            tekst = tekst.replace(pl, en)
        return tekst
    RADIO = [(a, po_angielsku(b), c) for a, b, c in RADIO]
    NET = [po_angielsku(x) for x in NET]
klienci = {'kiss': [], 'is': []}


def nadaj(nazwa, dane):
    for c in klienci[nazwa]:
        try:
            c.sendall(dane)
        except OSError:
            pass


DEKODERY = ('__|||||__', '_|||||||_', '___||:___', '_||||____', '______|__')
logi = []  # direwolf.log każdej kopii programu


def radio(src, info, path=()):
    # przed ramką jej wpis w logu, jak w Direwolfie: stąd klocki dekoderów w zakładce Ramki
    n = sum(info.encode())
    wpis = '\x1b[0;32m%s audio level = %d(%d/%d)   [NONE]   %s\x1b[0m\n\x1b[0;34m[0.3] %s>%s:%s\x1b[0m\n\n' % (
        path[-1].rstrip('*') if path else src, 40 + n % 25, 20 + n % 9, 12 + n % 7, DEKODERY[n % 5], src, ','.join(('APRS',) + tuple(path)), info)
    for plik in logi:
        with open(plik, 'a') as f:
            f.write(wpis)
    nadaj('kiss', kiss(ax25(src, info, path)))


def odpowiedz(ramka):
    """Digi powtarza ramkę programu (stąd podpowiedzi ścieżek), a SQ9TST-9 potwierdza depesze."""
    info = ramka.split(b'\x03\xf0', 1)[1].decode('latin-1')
    time.sleep(.6)
    if '#%' not in info:
        radio('SP9ABC', info, ('SR9DEM*',))
    m = re.match(r':SQ9TST-9 :.*\{(\w+)', info)
    if m:
        radio('SQ9TST-9', ':SP9ABC   :ack' + m.group(1), DEM)


def serwer(nazwa):
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    s.listen(4)

    def czytaj(c):
        buf = b''
        try:
            while True:
                d = c.recv(4096)
                if not d:
                    return
                if nazwa == 'kiss':
                    buf += d
                    while buf.count(b'\xc0') >= 2:
                        _, f, buf = buf.split(b'\xc0', 2)
                        if len(f) > 16 and b'\x03\xf0' in f:
                            threading.Thread(target=odpowiedz, args=(f[1:],), daemon=True).start()
        except OSError:
            pass

    def przyjmuj():
        while True:
            c, _ = s.accept()
            klienci[nazwa].append(c)
            threading.Thread(target=czytaj, args=(c,), daemon=True).start()

    threading.Thread(target=przyjmuj, daemon=True).start()
    return s.getsockname()[1]


# atrapa ssh: pierwsze połączenie zna tylko klucz „nieznany”, potem przekazuje port -L do kopii programu
SSH = '''#!/usr/bin/env python3
import os, socket, sys, threading
a = sys.argv
if not os.path.exists(os.path.expanduser('~/.eterion/known_hosts')):
    sys.exit('Host key verification failed.')
if '-L' not in a:
    sys.exit(0)
s = socket.socket()
s.bind(('127.0.0.1', int(a[a.index('-L') + 1].split(':')[1])))
s.listen(20)
def rura(x, y):
    try:
        while True:
            d = x.recv(65536)
            if not d:
                break
            y.sendall(d)
    except OSError:
        pass
    for z in (x, y):
        try:
            z.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
while True:
    c, _ = s.accept()
    d = socket.create_connection(('127.0.0.1', %d))
    for p in ((c, d), (d, c)):
        threading.Thread(target=rura, args=p, daemon=True).start()
''' % PORT
KEYSCAN = '''#!/bin/sh
echo "$7 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEV0ZXJpb24gQVBSUzogcHJ6eWtsYWQsIGluc3RydWtj"
'''
DZIENNIK = '''Dire Wolf version 1.6
Audio device for both receive and transmit: default  (channel 0)
Channel 0: 1200 baud, AFSK 1200 & 2200 Hz, E+, 44100 sample rate.
Ready to accept AGW client application 0 on port 8000 ...

^32mSR9DEM audio level = 47(12/9)   [NONE]   __|||||__^0m
^34m[0.3] SR9DEM>APRS:!5018.00N/01857.00E#PHG5360 Digi przykladowe^0m
^36mPosition, DIGI (white center)^0m

^32mDigipeater SR9DEM audio level = 52(14/11)   [NONE]   __|||||__^0m
^34m[0.3] SP9UAZ-9>APRS,SR9DEM*:!5016.92N/01905.10Ej045/037 UAZ w terenie^0m
^36mPosition, Jeep^0m

^35m[0L] SP9ABC>APZETR,WIDE1-1:!5015.54N/01901.32E-Eterion APRS^0m
'''.replace('^0m', '\x1b[0m')
DZIENNIK = re.sub(r'\^(3\d)m', '\x1b[0;\\1m', DZIENNIK)


def kopia(nazwa, port, ustawienia, bin_=None):
    dom = os.path.join(TMP, nazwa)
    os.makedirs(os.path.join(dom, '.eterion'))
    with open(os.path.join(dom, '.eterion', 'ustawienia.json'), 'w') as f:
        json.dump(dict(ustawienia, lang='en' if EN else 'pl'), f)
    with open(os.path.join(dom, '.eterion', 'direwolf.log'), 'w') as f:
        f.write(DZIENNIK)
        logi.append(f.name)
    env = dict(os.environ, HOME=dom, PYTHONPATH=SRC, PULSE_SERVER='127.0.0.1:1', PYTHONDONTWRITEBYTECODE='1')
    for k in ('XDG_CONFIG_HOME', 'XDG_DATA_HOME'):
        env.pop(k, None)
    if bin_:
        env['PATH'] = bin_ + ':' + env['PATH']
    procesy.append(subprocess.Popen([sys.executable, '-m', 'eterion', '--port', str(port), '--bez-przegladarki', '--bez-ikony'],
                                    env=env, cwd=dom, stdout=open(os.path.join(dom, 'program.log'), 'w'), stderr=subprocess.STDOUT))


# --- Chrome przez DevTools ---

class Strona:
    def __init__(self, port, w=1200, h=750):
        r = urllib.request.Request('http://127.0.0.1:%d/json/new?about:blank' % CDP, method='PUT')
        url = json.load(urllib.request.urlopen(r, timeout=5))['webSocketDebuggerUrl']
        host, path = url[5:].split('/', 1)
        self.s = socket.create_connection(host.split(':'), 20)
        self.s.sendall(('GET /%s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\n'
                        'Sec-WebSocket-Version: 13\r\n\r\n' % (path, host, base64.b64encode(os.urandom(16)).decode())).encode())
        self.f, self.n = self.s.makefile('rb'), 0
        while self.f.readline() not in (b'\r\n', b''):
            pass
        self.okno(w, h)
        self.idz(port)

    def cdp(self, method, **params):
        self.n += 1
        d = json.dumps({'id': self.n, 'method': method, 'params': params}).encode()
        n = len(d)
        dl = bytes([0x80 | n]) if n < 126 else b'\xfe' + struct.pack('>H', n) if n < 65536 else b'\xff' + struct.pack('>Q', n)
        self.s.sendall(b'\x81' + dl + b'\0\0\0\0' + d)
        buf = b''
        while True:
            a, b = self.f.read(2)
            n = b & 127
            n = struct.unpack('>H', self.f.read(2))[0] if n == 126 else struct.unpack('>Q', self.f.read(8))[0] if n == 127 else n
            buf += self.f.read(n)
            if a & 0x80:
                m, buf = json.loads(buf.decode()), b''
                if m.get('id') == self.n:
                    return m.get('result', m)

    def js(self, kod):
        r = self.cdp('Runtime.evaluate', expression=kod, returnByValue=True, awaitPromise=True)
        if 'exceptionDetails' in r:
            print('BŁĄD JS', kod[:90], r['exceptionDetails'].get('exception', {}).get('description', '')[:200])
        return r.get('result', {}).get('value')

    def okno(self, w, h):
        self.cdp('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=2, mobile=False)
        time.sleep(.4)

    def idz(self, port, sciezka='/', czekaj=3):
        self.cdp('Page.navigate', url='http://127.0.0.1:%d%s' % (port, sciezka))
        time.sleep(czekaj)

    def klik(self, sel, czekaj=.7):
        if not self.js('(()=>{const e=document.querySelector(%s);if(!e)return false;e.click();return true})()' % json.dumps(sel)):
            print('BRAK', sel)
        time.sleep(czekaj)

    def wybierz(self, sel, wartosc, czekaj=.3):
        self.js('(()=>{const e=document.querySelector(%s);e.value=%s;e.dispatchEvent(new Event("change",{bubbles:true}))})()'
                % (json.dumps(sel), json.dumps(str(wartosc))))
        time.sleep(czekaj)

    def napis(self, gdzie, tekst, czekaj=1.2):
        """Klika najmniejszy element z tym napisem."""
        if not self.js('(()=>{const e=[...document.querySelectorAll(%s+" *")].reverse().find(e=>e.textContent.trim().startsWith(%s)&&e.getClientRects().length);'
                       'if(!e)return false;(e.closest("button")||e).click();return true})()' % (json.dumps(gdzie), json.dumps(tekst))):
            print('BRAK napisu', tekst)
        time.sleep(czekaj)

    def wpisz(self, sel, tekst):
        self.js('(()=>{const e=document.querySelector(%s);e.value=%s;["input","change"].forEach(t=>e.dispatchEvent(new Event(t,{bubbles:true})))})()'
                % (json.dumps(sel), json.dumps(tekst)))

    def kafle(self):
        """Czeka, aż mapa z internetu dorysuje wszystkie kafelki."""
        if not self.js('new Promise(ok=>{let n=0,dobre=0;(function czy(){dobre=document.querySelector("img.leaflet-tile:not(.leaflet-tile-loaded),canvas.leaflet-tile:not(.leaflet-tile-loaded)")?0:dobre+1;'
                       'if(dobre>3)ok(true);else if(++n>100)ok(false);else setTimeout(czy,200)})()})'):
            print('BRAK kafelków mapy', flush=True)

    def zrzut(self, nazwa, sel=None, wys=None, margines=0, do=None, szer=None):
        """`do`: dół zrzutu to koniec tego elementu, bez pustego miejsca pod spodem."""
        self.cdp('Page.bringToFront')
        self.js('document.activeElement&&document.activeElement.blur()')
        self.kafle()
        time.sleep(.15)
        # porty tej kopii są przypadkowe, a na zrzucie ma być zwykły; tak samo nazwa użytkownika i komputera w pasku
        self.js('(()=>{const e=document.querySelector("#remote-who");if(e&&e.textContent&&e.textContent!=="ala@laptop")e.textContent="ala@laptop"})()')
        self.js('document.querySelectorAll("#p-mode small,#about-address").forEach(e=>{const t=e.textContent.replace(/\\b%d\\b/,"8073");if(t!==e.textContent)e.textContent=t})' % PORT)
        p = {'format': 'jpeg', 'quality': 80}
        if sel:
            b = self.js('(()=>{const b=document.querySelector(%s).getBoundingClientRect();return [b.x,b.y,b.width,b.height]})()' % json.dumps(sel))
            if do:
                b[3] = min(b[3], self.js('(()=>{const e=[...document.querySelectorAll(%s)].pop();return e.getBoundingClientRect().bottom})()' % json.dumps(do)) - b[1] + 8)
            if szer:
                b[2] = szer
            if wys:
                b[3] = min(b[3], wys)
            m = margines
            p['clip'] = {'x': b[0] - m, 'y': b[1] - m, 'width': b[2] + 2 * m, 'height': b[3] + 2 * m, 'scale': 1}
        d = self.cdp('Page.captureScreenshot', **p)
        if 'data' not in d:
            return print('BRAK ZRZUTU', nazwa, d)
        with open(os.path.join(OUT, nazwa + '.jpg'), 'wb') as f:
            f.write(base64.b64decode(d['data']))


def zakladka(st, nazwa):
    st.klik('[data-tab=%s]' % nazwa, .8)


def ustawienia(st, sekcja, nazwa, wys=None, do=None):
    st.js('document.querySelectorAll("#tab-settings details.section").forEach(d=>d.open=d.id===%s)' % json.dumps('set-' + sekcja))
    time.sleep(.7)
    st.js('document.querySelector("#set-%s").scrollIntoView()' % sekcja)
    if sekcja == 'serwer':  # przyciski tej kopii są zablokowane, a opis podaje katalog tymczasowy
        st.js('document.querySelectorAll("#set-serwer button").forEach(b=>b.disabled=false);document.querySelectorAll("#set-serwer [id$=-info]").forEach(e=>e.textContent="")')
    st.zrzut(nazwa, '#set-' + sekcja, wys, margines=8, do=do)


def wyglad(st, motyw='jasny', mapa='online', ton='jasna', cien='0', temp=False):
    """Motyw i mapa z Ustawień; działają od razu, bez zapisywania."""
    zakladka(st, 'settings')
    st.wpisz('#tab-settings [name=theme]', motyw)
    time.sleep(1)
    st.wpisz('#tab-settings [name=map]', mapa)
    time.sleep(1)
    st.wpisz('#tab-settings [name=map_tone]', ton)
    time.sleep(.5)
    st.wpisz('#cieniowanie', cien)
    st.js('(()=>{const e=document.querySelector("#temperatury");if(e.checked!==%s)e.click()})()' % ('true' if temp else 'false'))
    time.sleep(1)


def ruch():
    for obieg in range(3):
        for src, info, path in RADIO:
            if obieg and info[0] in ':T':
                continue
            if src in ('SP9UAZ-9', 'SP9MAZ-9', 'SP9GAD-9'):  # ruch: ślad na mapie
                lat = int(info[1:3]) + float(info[3:8]) / 60 + obieg * .006
                lon = int(info[10:13]) + float(info[13:18]) / 60 + obieg * .012
                info = poz(lat, lon, info[9], info[19], info[20:])
            radio(src, info, path)
            time.sleep(.05)
        for linia in NET:
            nadaj('is', (linia + '\r\n').encode())
            time.sleep(.05)


def glowne(st):
    MAPA = 'document.querySelector("[title=%s]").click()'
    widok = lambda z: st.js('localStorage.setItem("widok",JSON.stringify({lat:50.262,lon:19.01,zoom:%s}))' % z)
    widok(11)
    st.idz(PORT)
    st.zrzut('okno')
    st.zrzut('belka', 'header')
    st.zrzut('pasek', '#pasek')
    for nazwa, r, n in (('oba', 'ok', 'ok'), ('radio', 'ok', ''), ('net', '', 'ok')):
        klasa = st.js('document.querySelector("#link-radio").className')
        st.js('["radio","aprsis"].forEach((k,i)=>document.querySelector("#link-"+k).className=[%s,%s][i]?%s:"link wylaczone")' % (json.dumps(r), json.dumps(n), json.dumps(klasa)))
        st.js('document.querySelector("#beacon-state").style.visibility="hidden"')
        st.zrzut('lampki-' + nazwa, 'header', szer=282)
    st.idz(PORT)
    # mapa
    siatka(st, 3)
    time.sleep(1)
    st.zrzut('siatka', '#map')
    siatka(st, 0)
    st.js('localStorage.setItem("zakladki",JSON.stringify(["Dom","Śląsk","Beskidy","Cała Polska"].map((n,i)=>({id:"z"+i,n:n,lat:50,lon:19,z:9,c:9-i,t:1}))))')
    st.klik('[title="%s"]' % ('Map bookmarks' if EN else 'Zakładki mapy'))
    st.zrzut('zakladki', '#map')
    st.klik('[title="%s"]' % ('Map bookmarks' if EN else 'Zakładki mapy'))
    # stacje
    zakladka(st, 'stations')
    st.wpisz('#search', 'SP9M*')
    time.sleep(1.5)
    st.zrzut('szukanie', 'aside', do='#stations li')
    st.wpisz('#search', '')
    time.sleep(1)
    st.klik('#ask-air')
    st.zrzut('zapytaj-eter', '#query-dialog .dialog')
    st.klik('#query-close')
    st.klik('#stations button[data-name="SP9UAZ-9"]', 1.5)
    st.zrzut('stacja', 'aside', do='#tab-station dl')
    st.napis('#tab-station', 'Query' if EN else 'Odpytaj')
    st.zrzut('zapytaj-stacje', '#query-dialog .dialog')
    st.klik('#query-close')
    for tab, nazwa, do in (('bulletins', 'biuletyn', '#bulletins li'), ('weather', 'meteo', '#weather li'), ('telemetry', 'telemetria', '#telemetry li'),
                           ('console', 'monitor', '#console > *')):
        zakladka(st, tab)
        time.sleep(.8)
        st.zrzut(nazwa, 'aside', do=do)
    zakladka(st, 'frames')
    st.zrzut('ramki', 'aside', 560)
    zakladka(st, 'settings')
    st.klik('#set-zamulacze > summary', .8)
    st.wpisz('#block-call', 'SP9GAD')
    st.klik('#block-add')
    time.sleep(1)
    st.js('document.querySelector("#block-head").scrollIntoView()')
    st.zrzut('blokady', 'aside', do='#blocked li')
    st.napis('#blocked', 'Unblock' if EN else 'Odblokuj')
    for i in range(16):  # za częste nadawanie
        radio('SP9GAD-9', poz(50.285 + i / 5000, 19.07 + i / 4000, '/', '>', '060/037'))
        time.sleep(1)
    zakladka(st, 'stations')  # lista liczy się przy wejściu na zakładkę
    zakladka(st, 'settings')
    st.js('document.querySelector("#set-zamulacze").scrollIntoView()')
    time.sleep(1.5)
    st.zrzut('obciazenie', 'aside', do='#spammers li')


def okienka(st):
    st.okno(1200, 950)
    zakladka(st, 'settings')
    st.klik('#mode-open')
    st.zrzut('tryb', '#mode-dialog .dialog')
    st.klik('#mode-close')
    st.zrzut('ustawienia', 'aside', 420)
    st.okno(1700, 1500)
    for pole, w in (('aprsis.host', 'euro.aprs2.net'), ('aprsis.port', '14580'), ('direwolf.port', '8000')):  # adresy atrap
        st.wpisz('#tab-settings [name="%s"]' % pole, w)
    st.klik('#tab-settings [value=agwpe]')
    # wpisane przez skrypt adresy atrap to nie „Niezapisane zmiany”
    st.js('document.querySelectorAll("#tab-settings .zmienione").forEach(e=>{e.classList.remove("zmienione");e.querySelector(".zapis").textContent=""})')
    for s in ('stacja', 'direwolf', 'aprsis', 'maile', 'mapa-wyglad', 'mapa-opcje', 'wyglad', 'dzwieki', 'zamulacze', 'tryb', 'serwer', 'about'):
        ustawienia(st, s, 'u-' + s, do='.tryb-teraz' if s == 'tryb' else None)  # dostęp zdalny ma osobny zrzut
    zakladka(st, 'beacons')
    st.js('document.querySelector("#beacons li button").click()')
    st.klik('#beacon-dialog button.paths', 1.5)
    st.zrzut('podpowiedzi', '#paths-dialog .dialog', margines=8)
    st.klik('#paths-close')
    st.klik('#beacon-close')
    zakladka(st, 'settings')
    ustawienia(st, 'o-aprs', 'u-o-aprs', 900)  # długa: tylko początek
    zakladka(st, 'beacons')
    st.klik('#beacon-add', 2.5)
    st.wpisz('#beacon-dialog [name=ssid]', '13')
    st.wpisz('#beacon-dialog [name=comment]', 'Weather station on the roof' if EN else 'Stacja pogodowa na dachu')
    st.zrzut('beacon-okno', '#beacon-dialog .dialog')
    st.klik('#beacon-dialog .row button.main', 1.5)
    st.zrzut('u-beacony', '#tab-beacons', margines=8, do='#beacon-add')
    zakladka(st, 'settings')
    st.klik('#map-open')
    st.zrzut('wielkosci', '#map-window .dialog')
    st.klik('#map-close')


def obrazek(st, plik, napis, rozmiar, wyslij):
    with open(os.path.join(TU, 'przyklady', plik), 'rb') as f:
        dane = base64.b64encode(f.read()).decode()
    st.klik('#chat-image', 1)
    st.js('''(()=>{const b=Uint8Array.from(atob(%s),c=>c.charCodeAt(0)),t=new DataTransfer();t.items.add(new File([b],%s,{type:"image/jpeg"}));
      const f=document.querySelector("#image-dialog [name=file]");f.files=t.files;f.dispatchEvent(new Event("change",{bubbles:true}))})()''' % (json.dumps(dane), json.dumps(plik)))
    time.sleep(1.5)
    for nazwa, ile in (('look', 'zdjecie'), ('side', rozmiar), ('levels', 4)):
        st.wybierz('#image-dialog [name=%s]' % nazwa, ile)
    st.wpisz('#image-dialog [name=caption]', napis)
    time.sleep(1.2)
    if wyslij:
        st.klik('#image-ok', 2)


DLUGA = ('Cześć! W sobotę spotykamy się o 10 na parkingu pod wieżą. Zabierzcie radia ręczne, zapasowe akumulatory i coś ciepłego do picia, '
         'bo na górze zwykle wieje. Najpierw ustawimy antenę i sprawdzimy zasięg na 144.800, potem każdy nada beacon i porównamy, przez które digi '
         'przeszedł. Jeśli pogoda się popsuje, dam znać tutaj w piątek wieczorem. Pozdrawiam serdecznie i do usłyszenia, 73!')


if EN:
    DLUGA = ('Hello! We meet on Saturday at 10 in the car park below the tower. Please bring handheld radios, spare batteries and something warm '
             'to drink, because it is usually windy up there. First we will put up the antenna and check the range on 144.800, then everyone sends '
             'a beacon and we compare which digi it went through. If the weather turns bad, I will write here on Friday evening. Best regards, 73!')


def rozmowy(st):
    st.okno(1200, 750)
    zakladka(st, 'chats')
    st.zrzut('rozmowy', 'aside', do='#chats li')
    st.klik('#chats button[data-name$="SQ9TST-9"]', 1.2)
    for moje, jego in (('Copy you very well. Where are you going?', 'To the club meeting. Great, 73!') if EN else
                       ('Slysze Cie bardzo dobrze. Gdzie jedziesz?', 'Na spotkanie klubu. Super, 73!'),):
        st.wpisz('#chat-send textarea', moje)
        st.js('document.querySelector("#chat-send").requestSubmit()')
        time.sleep(3)
        radio('SQ9TST-9', ':SP9ABC   :' + jego + '{8', DEM)
        time.sleep(1.5)
    st.okno(1200, 620)
    st.js('document.querySelector("#messages").scrollTop=1e6')
    st.zrzut('rozmowa', 'aside')
    st.okno(1200, 1150)
    obrazek(st, 'kot.jpg', 'Greetings!' if EN else 'Pozdrawiam!', 128, False)
    st.zrzut('obrazek', '#image-dialog .dialog')
    st.wpisz('#image-dialog [name=caption]', 'Cat' if EN else 'Kot')
    st.wybierz('#image-dialog [name=side]', 64, 1)
    st.klik('#image-ok', 2)
    st.okno(1200, 620)
    st.js('document.querySelector("#messages").scrollTop=1e6')
    st.zrzut('obrazek-czeka', 'aside')
    st.js('[...document.querySelectorAll("#messages li.out .pakiety")].pop().click()')
    time.sleep(1.5)
    st.zrzut('pakiety', '#packets-dialog .dialog')
    st.klik('#packets-close')
    zakladka(st, 'chats')
    st.klik('#chat-new button', 1)
    st.wpisz('#chat-dialog [name=to]', 'SP9ABC')
    st.zrzut('nowa-rozmowa', '#chat-dialog .dialog')
    st.klik('#chat-dialog .row button.main', 1.5)
    st.klik('#chat-more', .5)
    st.wpisz('#chat-send textarea', DLUGA)
    st.klik('#chat-pack', .5)
    st.zrzut('pisanie', 'aside')
    st.wpisz('#chat-send textarea', '')
    st.klik('#chat-more', .5)
    st.okno(1200, 1150)
    obrazek(st, 'filizanka.jpg', 'Coffee?' if EN else 'Kawa?', 128, True)
    st.okno(1200, 620)
    st.js('document.querySelector("#messages").scrollTop=1e6')
    st.zrzut('obrazek-u-odbiorcy', 'aside')
    st.wpisz('#chat-send textarea', DLUGA)
    st.js('document.querySelector("#chat-send").requestSubmit()')
    time.sleep(2)
    st.okno(1200, 800)
    st.js('document.querySelector("#messages").scrollTop=1e6')
    st.zrzut('dluga', 'aside')


def tryb(tryb):
    urllib.request.urlopen(urllib.request.Request(
        'http://127.0.0.1:%d/tryb/ustaw' % PORT, json.dumps({'mode': tryb}).encode(), {'Content-Type': 'application/json'}), timeout=10).read()
    time.sleep(2)


def zdalnie(st):
    """Interfejs łączy się przez atrapę ssh z tą samą kopią programu, która udaje serwer."""
    tryb('serwer')  # tylko on przyjmuje interfejsy
    ui = Strona(PORT2, 620, 1150)
    ui.idz(PORT2, '/tryb/')
    ui.js('''(()=>{const f=fetch;window.fetch=(u,o)=>u==="/tryb/szukaj"?Promise.resolve(new Response(JSON.stringify({servers:[{name:"eter-pc",host:"192.168.1.10",port:22,panel_port:8073}]}))):f(u,o)})()''')
    ui.klik('[data-mode=interfejs]')
    ui.klik('.szukaj', 1)
    ui.zrzut('ssh-szukaj', 'main', do='.dane .pair')
    ui.klik('.znalezione button')
    ui.wpisz('[name=user]', 'radio')
    ui.wpisz('[name=password]', 'przyklad')
    ui.zrzut('ssh-dane', 'main')
    ui.klik('.dane button.main', 3)
    ui.zrzut('ssh-klucz', 'main', do='.zaufaj')
    ui.js('sessionStorage.clear()')
    ui.klik('.zaufaj button', 5)
    ui.okno(1200, 750)
    ui.js('localStorage.setItem("widok",JSON.stringify({lat:50.262,lon:19.01,zoom:11}))')
    ui.idz(PORT2, '/', 4)
    ui.zrzut('interfejs')
    ui.zrzut('interfejs-belka', 'header')
    ui.zrzut('interfejs-pasek', '#pasek')
    ui.okno(1700, 1500)
    zakladka(ui, 'settings')
    ustawienia(ui, 'serwer', 'u-serwer-zdalny')
    ui.okno(1200, 750)
    zakladka(ui, 'weather')
    st.cdp('Page.bringToFront')
    st.okno(1200, 750)
    time.sleep(1)
    st.klik('#remote-follow', 1.5)
    st.zrzut('serwer')
    st.zrzut('serwer-pasek', '#remote')
    st.klik('#remote-follow')
    ui.cdp('Page.navigate', url='about:blank')  # inaczej na dalszych zrzutach byłby pasek z nazwą tego komputera
    tryb('normalny')
    for _ in range(90):  # pasek znika dopiero po chwili
        if st.js('document.querySelector("#remote").hidden'):
            break
        time.sleep(1)
    else:
        print('BRAK: pasek zdalnego sterowania nie zniknął')


def motywy(st):
    zakladka(st, 'stations')
    st.okno(1200, 750)
    for m in ('ciemny', 'aprsdroid', 'aprsdroid-jasny', 'wojskowy', 'morski', 'stalowy', 'jasny'):
        zakladka(st, 'settings')
        st.js('document.querySelector("#set-wyglad").open=true')
        st.wpisz('#tab-settings [name=theme]', m)
        time.sleep(1.5)
        zakladka(st, 'stations')
        time.sleep(1)
        st.zrzut('motyw-' + m)
    # mapy: rodzaj, kolory, cieniowanie
    def mapa(rodzaj, ton, cien, temp, nazwa):
        wyglad(st, 'jasny', rodzaj, ton, cien, temp)
        time.sleep(3)
        st.zrzut(nazwa, '#map')
    mapa('prosta', 'jasna', '0', False, 'mapa-prosta')
    mapa('wektor', 'ciemna', '0', False, 'mapa-ciemna')
    mapa('wektor', 'wojskowa', '0', False, 'mapa-wojskowa')
    mapa('wektor', 'jasna', '2', True, 'mapa-teren')
    mapa('wektor', 'jasna', '0', False, 'mapa-wektor')
    detale(st, 3)
    st.zrzut('mapa-tereny', '#map')
    st.klik('#scale-d')  # wraca do zwykłych
    wyglad(st)
    zakladka(st, 'stations')
    st.okno(820, 540)
    time.sleep(1)
    st.zrzut('maly')
    st.okno(520, 460)
    time.sleep(1)
    st.zrzut('najmniejszy')


def siatka(st, poziom):
    """0 chowa siatkę, 1-5 pokazuje ją z tyloma poziomami."""
    if poziom:
        st.wpisz('#siatka', str(poziom))
    st.js('(()=>{const b=document.querySelector(\'[title^="%s"]\');if((b.getAttribute("aria-pressed")==="true")!==%s)b.click()})()'
          % ('Locator grid' if EN else 'Siatka lokatorów', 'true' if poziom else 'false'))


def detale(st, ile):
    for _ in range(ile):
        st.klik('#scale-d-more', .3)
    time.sleep(2)


def dostep(st):
    """Przykładowe dane w „Dostępie zdalnym”: niczego nie włącza i nie pokazuje adresów tego komputera."""
    lan, swiat = 'http://192.168.1.20:8076/', 'http://203.0.113.7:8074/'
    porty = [('program page, on this computer only', 'strona programu, tylko na tym komputerze', ['http://127.0.0.1:8073/']),
             ('remote access from the local network and the internet', 'dostęp zdalny z sieci lokalnej i ze świata', [lan.replace('8076', '8074'), swiat]),
             ('remote access from the local network only', 'dostęp zdalny tylko z sieci lokalnej', [lan])]
    st.js('(()=>{const q=s=>document.querySelector(s),dane=%s;'
          '["#telefon-wlacz","#telefon-internet"].forEach(s=>q(s).checked=true);'
          'document.querySelectorAll(".wejscie :disabled").forEach(e=>e.disabled=false);'
          'q("#telefon-haslo").value="przyklad-73";q("#telefon-port-lan").value=8076;q("#telefon-port").value=8074;'
          'q("#telefon-stan").innerHTML=dane.stan;q("#porty-ile").textContent=dane.ile;q("#porty").innerHTML=dane.porty;'
          'q("#set-tryb").scrollIntoView()})()' % json.dumps({
              'stan': ('At home, open: ' if EN else 'W domu otwórz: ') + '<a href="#">%s</a> ' % lan +
                      ('From the internet: forward this port on your router to this computer: 8074' if EN
                       else 'Z internetu: przekieruj na routerze port na ten komputer: 8074'),
              'ile': ('Ports in use: %d' if EN else 'Używane porty: %d') % len(porty),
              'porty': ''.join('<dt>%s</dt><dd>%s</dd>' % (en if EN else pl, ', '.join('<a href="#">%s</a>' % a for a in adresy))
                               for en, pl, adresy in porty)}))


def telefon(st):
    st.okno(1700, 1500)
    zakladka(st, 'settings')
    st.js('document.querySelector("#set-tryb").open=true;document.querySelector("#telefon-wlacz").click();'
          'document.querySelector("#telefon-haslo").value="przyklad-73";document.querySelector("#telefon-haslo").dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("#telefon-zapisz").click()')
    time.sleep(2)
    dostep(st)
    time.sleep(.4)
    st.zrzut('u-telefon', '#set-tryb')
    st.okno(375, 760)
    st.cdp('Page.navigate', url='http://127.0.0.1:%d/' % (PORT + 1))
    time.sleep(2)
    st.js('document.querySelector("#h").value="przyklad-73";document.forms[0].submit()')
    time.sleep(5)
    st.zrzut('telefon')
    st.idz(PORT)  # dalsze kroki znów na zwykłej stronie, nie na tej z dostępu zdalnego


def kreator(st):
    st.okno(1200, 1130)
    zakladka(st, 'compose')
    st.wybierz('#compose-form [name=kind]', 'object')
    st.klik('#compose-example', 1)
    if EN:
        st.wpisz('#compose-form [name=name]', 'MEETING')
        st.wpisz('#compose-form [name=comment]', 'Meeting 145.500')
        time.sleep(1)
    st.zrzut('kreator', 'aside', do='#compose-example')


def github(st):
    """Obrazki do README: główny w motywie jasnym z OpenStreetMap, reszta z różnymi motywami, mapami i zakładkami."""
    st.okno(1280, 760)
    zakladka(st, 'chats')
    st.klik('#chats button[data-name$="SQ9TST-9"]', 1.2)
    st.wpisz('#chat-send textarea', 'Copy you very well. Where are you going?' if EN else 'Slysze Cie bardzo dobrze. Gdzie jedziesz?')
    st.js('document.querySelector("#chat-send").requestSubmit()')
    time.sleep(3)
    radio('SQ9TST-9', ':SP9ABC   :' + ('To the club meeting. Great, 73!' if EN else 'Na spotkanie klubu. Super, 73!') + '{8', DEM)
    time.sleep(1)
    st.okno(1280, 1150)
    obrazek(st, 'kot.jpg', 'Greetings!' if EN else 'Pozdrawiam!', 128, True)
    st.okno(1280, 760)
    for nazwa, motyw, mapa, ton, cien, temp, poziom, tab in (
            ('glowny', 'jasny', 'online', 'jasna', '0', False, 0, 'stations'),
            ('morski', 'morski', 'wektor', 'morska', '0', False, 0, 'station'),
            ('wojskowy', 'wojskowy', 'wektor', 'wojskowa', '0', False, 3, 'frames'),
            ('depesze', 'stalowy', 'wektor', 'stalowa', '0', False, 0, 'chats'),
            ('pogoda', 'ciemny', 'wektor', 'ciemna', '0', True, 0, 'weather'),
            ('teren', 'jasny', 'wektor', 'jasna', '2', False, 0, 'telemetry'),
            ('dostep', 'jasny', 'online', 'jasna', '0', False, 0, 'settings')):
        wyglad(st, motyw, mapa, ton, cien, temp)
        siatka(st, poziom)
        if nazwa == 'teren':
            detale(st, 3)
        zakladka(st, 'stations' if tab == 'station' else tab)
        if tab == 'chats':
            st.klik('#chats button[data-name$="SQ9TST-9"]', 1.2)
            st.js('(()=>{const m=document.querySelector("#messages");if(m)m.scrollTop=1e6})()')
        ruch()
        time.sleep(3)
        if tab == 'station':
            st.klik('#stations button[data-name="SP9UAZ-9"]', 2.5)
        if tab == 'frames':  # na górze są ramki z internetu, a klocki dekoderów mają te z radia
            st.js('(()=>{const e=document.querySelector("#frames li.radio");e.parentNode.parentNode.scrollTop+=e.getBoundingClientRect().top-e.parentNode.parentNode.getBoundingClientRect().top})()')
            time.sleep(1)
        if tab == 'settings':  # tylko wypełnione pola: nic nie jest włączane
            st.js('document.querySelectorAll("#tab-settings details.section").forEach(d=>d.open=d.id==="set-tryb")')
            time.sleep(1.5)
            dostep(st)
        st.zrzut('github-' + nazwa)
        if nazwa == 'teren':
            st.klik('#scale-d')
        if tab == 'station':
            st.js('document.querySelector("#tab-station button").click()')


def artykul(st):
    """Wąskie okno do artykułu na vhf.com.pl (tam 358 px szerokości)."""
    zakladka(st, 'stations')
    st.okno(400, 650)
    ruch()
    time.sleep(3)
    st.zrzut('waskie')


try:
    kp, ip = serwer('kiss'), serwer('is')
    kopia('radio', PORT, {
        'call': 'SP9ABC', 'lat': 50.259, 'lon': 19.022, 'transmit': True, 'map': 'online', 'theme': 'jasny', 'map_tone': 'jasna',
        'direwolf': {'enabled': True, 'type': 'kiss', 'host': '127.0.0.1', 'port': kp},
        'aprsis': {'enabled': True, 'host': '127.0.0.1', 'port': ip, 'radius': 100, 'passcode': ''},
        'beacons': [{'call': 'SP9ABC', 'lat': 50.259, 'lon': 19.022, 'enabled': True, 'radio': True, 'net': True, 'minutes': 30, 'symbol': '/-', 'comment': 'Eterion APRS - home station' if EN else 'Eterion APRS - stacja domowa', 'path': 'WIDE1-1', 'default': True}]})
    atrapy = os.path.join(TMP, 'bin')
    os.makedirs(atrapy)
    for n, t in (('ssh', SSH), ('ssh-keyscan', KEYSCAN)):
        with open(os.path.join(atrapy, n), 'w') as f:
            f.write(t)
        os.chmod(f.name, 0o755)
    kopia('laptop', PORT2, {'call': '', 'direwolf': {'enabled': True, 'type': 'kiss', 'host': '127.0.0.1', 'port': 9},
                            'map': 'online', 'theme': 'jasny', 'map_tone': 'jasna'}, atrapy)
    procesy.append(subprocess.Popen(['google-chrome', '--headless=new', '--no-first-run', '--disable-extensions', '--lang=' + ('en' if EN else 'pl'), '--mute-audio',
                                     '--remote-debugging-port=%d' % CDP, '--user-data-dir=' + os.path.join(TMP, 'chrome'), 'about:blank'],
                                    env=dict(os.environ, LANGUAGE='en' if EN else 'pl'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    for _ in range(100):
        time.sleep(.3)
        try:
            urllib.request.urlopen('http://127.0.0.1:%d/json' % CDP, timeout=3)
            if klienci['kiss'] and klienci['is']:
                break
        except OSError:
            pass
    if not (klienci['kiss'] and klienci['is']):
        sys.exit('Program nie połączył się z atrapami')
    print('atrapy podłączone:', len(klienci['kiss']), len(klienci['is']))
    st = Strona(PORT)
    ruch()
    radio('SP9XYZ-7', ':SP9ABC   :' + ('Hi! Will you be at the club on Wednesday?' if EN else 'Witam! Bedziesz w srode w klubie?') + '{11', DEM)
    radio('SQ9TST-9', ':SP9ABC   :' + ('Hello! Do you copy me from the road?' if EN else 'Czesc! Slyszysz mnie z drogi?') + '{3', DEM)
    st.klik('#beacon', 2)
    st.js('localStorage.setItem("widok",JSON.stringify({lat:50.262,lon:19.01,zoom:11}))')
    st.idz(PORT)
    for krok in [globals()[k] for k in KROKI]:
        t = time.time()
        krok(st)
        print(krok.__name__, round(time.time() - t), 's', flush=True)
finally:
    for p in reversed(procesy):
        p.terminate()
    for p in procesy:
        try:
            p.wait(10)
        except subprocess.TimeoutExpired:
            p.kill()
    shutil.rmtree(TMP, ignore_errors=True)
