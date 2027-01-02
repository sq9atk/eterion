"""Własne okno programu (GTK i WebKit). F11: pełny ekran, Esc: wyjście z niego, F5: odśwież, Ctrl+Q: zamknij.

Zamknięcie okna nie kończy programu: działa dalej, a kończy go „Zamknij” z ikony przy zegarze.

Biblioteki GTK są z systemu i mogą ich nie być: wtedy run() zgłasza NoWindow i zostaje przeglądarka.
"""
import fcntl
import json
import os
import re

from . import VERSION, config, png

# Starsze WebKity znają tylko nazwę z przedrostkiem; bez tego przeciąganie mapy zaznacza napisy
CSS = '.leaflet-container, header, [role=separator] { -webkit-user-select: none !important; }'
# Bez ramki systemu wokół strony zostaje wąski brzeg, za który zmienia się rozmiar okna. Kolor ma z motywu:
# podaje go strona (static/okno.js), a do tego czasu jest to kolor domyślnego motywu
EDGE_CSS = '.bez-ramki { background-color: %s; background-image: none; }'
EDGE_COLOR = 'rgb(47, 88, 114)'
EDGE_COLOR_RE = re.compile(r'^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$')
EDGE_MESSAGE = re.compile(r'^APRS-BRZEG (rgb\(\d{1,3}, \d{1,3}, \d{1,3}\))$')
EDGE = 6     # szerokość tego brzegu w punktach; węższy trudno złapać myszą
CORNER = 24  # tyle od rogu brzeg ciągnie okno na ukos
FIELD = 80   # najwyższe pole wyboru: mysz dalej nad listą znaczy, że otwarto ją z klawiatury
ICON = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static', 'icon.svg')


# tytuł i treść powiadomienia po zamknięciu okna
RUNNING = {
    'pl': ('Eterion APRS nadal działa w tle',
           'Okno otworzysz ikoną przy zegarze albo z menu programów. Program kończy „Zamknij” w menu tej ikony.'),
    'en': ('Eterion APRS is still running in the background',
           'Open the window with the icon near the clock or from the applications menu. “Quit” in the menu of that icon ends the program.')}
GRIP = 100    # tyle okna musi być widać w poziomie, żeby dało się je chwycić; w pionie połowa
SETTLE = 400  # tyle milisekund spokoju po zmianie rozmiaru albo miejsca, zanim je zapiszemy
CLOSE, MINIMIZE = 'zamknij', 'zminimalizuj'  # zamiast adresu: polecenie dla otwartego okna; nowego nie tworzy
PICTURE = '#wyslij'  # na końcu adresu: strona ma odebrać obrazek z menedżera plików


class NoWindow(Exception):
    """Nie da się otworzyć okna: brak bibliotek albo pulpitu."""


def _libraries():
    try:
        import gi
        gi.require_version('Gdk', '3.0')
        gi.require_version('Gtk', '3.0')
        try:
            gi.require_version('WebKit2', '4.0')
        except ValueError:
            gi.require_version('WebKit2', '4.1')
        from gi.repository import Gdk, Gio, GLib, GObject, Gtk, WebKit2
    except (ImportError, ValueError) as e:
        raise NoWindow('brak bibliotek okna ({})'.format(e))
    if Gdk.Display.get_default() is None:
        raise NoWindow('brak pulpitu graficznego')
    return Gdk, Gio, GLib, GObject, Gtk, WebKit2


def _data_dir():
    # okno aprs-okno sprzed 0.30 trzymało tu rozmiary i ustawienia widoku: nie gubimy ich
    old = os.path.expanduser('~/.cache/aprs-okno')
    return old if os.path.isdir(old) else os.path.join(config.DIR, 'okno')


def _lock_path(port, display):
    return os.path.join(config.DIR, 'okno-{}-{}.lock'.format(port, display.replace('/', '_')))


def _claim(path):
    """Plik z blokadą jedynego okna na tym ekranie albo None, gdy okno już jest: wtedy wychodzi na wierzch.

    Zwykle drugie uruchomienie łączy z pierwszym D-Bus. To działa także bez wspólnej szyny (np. start przez SSH):
    zmienia czas pliku, a otwarte okno to zauważa. Nie sygnałem: SIGUSR1 (w starszych SIGUSR2) WebKit wstrzymuje
    wątki przy sprzątaniu pamięci i okno z własną obsługą tego sygnału po chwili staje na zawsze.
    """
    f = open(path, 'a')
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        os.utime(path)
        return None
    return f


def _place_path():
    return os.path.join(config.DIR, 'okno.json')


def load_place():
    """Okno z ostatniego zamknięcia: rozmiar, miejsce i stany. None, gdy nic nie zapisano."""
    try:
        with open(_place_path(), encoding='utf-8') as f:
            data = json.load(f)
        place = dict((k, int(data[k])) for k in ('x', 'y', 'width', 'height'))
        place.update((k, data.get(k) is True) for k in ('maximized', 'full', 'frameless'))
        if EDGE_COLOR_RE.match(str(data.get('edge', ''))):
            place['edge'] = data['edge']  # kolor brzegu z ostatniego razu; bez niego domyślny
    except (OSError, ValueError, TypeError, KeyError):
        return None
    return place if place['width'] > 0 and place['height'] > 0 else None


def save_place(place):
    temporary = _place_path() + '.tmp'
    try:
        with open(temporary, 'w', encoding='utf-8') as f:
            json.dump(place, f)
        os.replace(temporary, _place_path())
    except OSError as e:  # pełny dysk nie może zatrzymać okna
        print('Bez zapisu miejsca okna: {}'.format(e), flush=True)


ZOOM_KEYS = {'plus': 1, 'equal': 1, 'KP_Add': 1, 'minus': -1, 'KP_Subtract': -1, '0': 0, 'KP_0': 0}


def next_zoom(zoom, step):
    """Powiększenie całej strony po Ctrl+plus (1), Ctrl+minus (-1) albo Ctrl+0 (0: zwykłe)."""
    return min(2.0, max(0.5, round(zoom + step * 0.1, 1))) if step else 1.0


def _zoom_path():  # osobno od miejsca okna, które nie powstaje, gdy okno jest zawsze na pełnym ekranie
    return os.path.join(config.DIR, 'okno-zoom')


def load_zoom():
    try:
        with open(_zoom_path(), encoding='ascii') as f:
            zoom = float(f.read())
    except (OSError, ValueError):
        return 1.0
    return zoom if 0.5 <= zoom <= 2.0 else 1.0


def save_zoom(zoom):
    try:
        with open(_zoom_path(), 'w', encoding='ascii') as f:
            f.write(str(zoom))
    except OSError as e:
        print('Bez zapisu powiększenia: {}'.format(e), flush=True)


def fit_place(x, y, width, height, areas):
    """Miejsce i rozmiar okna na dzisiejszych ekranach; `areas` to ich (x, y, szerokość, wysokość), główny pierwszy.

    Okno, które da się chwycić za górę, zostaje tam, gdzie było, nawet gdy trochę wystaje.
    """
    def seen(area):
        return min(x + width, area[0] + area[2]) - max(x, area[0])
    held = [a for a in areas if seen(a) >= min(GRIP, width) and a[1] <= y <= a[1] + a[3] - GRIP // 2]
    left, top, wide, high = max(held, key=seen) if held else areas[0]
    width, height = min(width, wide), min(height, high)
    if held:
        return x, y, width, height
    return left + (wide - width) // 2, top + (high - height) // 2, width, height


def list_place(y, height, wanted, pointer, top, bottom):
    """Góra i wysokość rozwiniętej listy, która chce mieć `wanted` punktów, a WebKit dał jej `y` i `height`.

    Zostaje po swojej stronie pola wyboru. Gdy na dole jest za mało miejsca, przechodzi nad mysz: nie pod nią,
    bo puszczenie przycisku wybrałoby przypadkową pozycję.
    """
    end = y + height
    if end > pointer:
        if wanted <= bottom - y:
            return y, wanted
        end = pointer - 8 if y - FIELD < pointer else y
        if end - top <= bottom - y:
            return y, bottom - y
    size = min(wanted, end - top)
    return end - size, size


def _whole_list(popup, Gdk, Gtk):
    """Daje liście pola wyboru wysokość jej pozycji, jeśli tyle mieści się na ekranie.

    WebKit daje jej najwyżej 1/3 ekranu i liczy wiersz za nisko, więc pasek przewijania wyskakuje już przy kilku
    pozycjach, a przy dwóch zostaje pusty wiersz (najmniejsza wysokość paska). Przy dole ekranu potrafi też
    wypuścić listę poza ekran.
    """
    if not isinstance(popup, Gtk.Window) or popup.get_window_type() != Gtk.WindowType.POPUP:
        return
    if 'X11' not in type(popup.get_display()).__name__:
        return  # w Waylandzie program nie zna miejsca okna na ekranie
    scrolled = popup.get_child()
    if not isinstance(scrolled, Gtk.ScrolledWindow) or not isinstance(scrolled.get_child(), Gtk.TreeView):
        return
    x, y = popup.get_position()
    width, height = popup.get_size()
    frame = height - int(scrolled.get_vadjustment().get_page_size())
    wanted = scrolled.get_child().get_preferred_height()[1] + frame
    screen = popup.get_screen()
    pointer = screen.get_root_window().get_pointer()[2]
    area = screen.get_monitor_workarea(screen.get_monitor_at_point(x, y))
    y, size = list_place(y, height, wanted, pointer, area.y, area.y + area.height)
    if size >= wanted:  # bez paska nie obowiązuje jego najmniejsza wysokość
        scrolled.set_policy(scrolled.get_policy()[0], Gtk.PolicyType.NEVER)
    scrolled.set_min_content_height(max(1, size - frame))
    popup.set_size_request(width, size)
    popup.resize(width, size)
    popup.move(x, y)


def run(url, port, fullscreen=False):
    """Pokazuje okno ze stroną url i wraca po jego zamknięciu.

    Drugie uruchomienie nie tworzy nowego okna, tylko wyciąga na wierzch to, które już jest.
    """
    Gdk, Gio, GLib, GObject, Gtk, WebKit2 = _libraries()
    base = 'http://127.0.0.1:{}/'.format(port)

    class Window(Gtk.ApplicationWindow):
        def __init__(self, app, url):
            Gtk.ApplicationWindow.__init__(self, application=app, title='Eterion APRS ' + VERSION)
            self.url = url
            self.full = False
            self.maximized = False
            self.frameless = False
            self.asked = False  # czy wczytywana strona poprosiła o okno bez ramki
            self.press = None  # ostatnie naciśnięcie myszy na stronie: od niego zaczyna się przesuwanie okna
            self.settling = 0  # odliczanie do zapisu miejsca okna
            self.place = load_place() or {'x': None, 'y': None, 'width': 1000, 'height': 700, 'maximized': True,
                                          'full': False, 'frameless': False}
            self.restore()
            try:
                self.set_icon_from_file(ICON)
            except GLib.Error:
                pass  # bez obsługi SVG zostaje ikona domyślna
            directory = _data_dir()
            data = WebKit2.WebsiteDataManager(base_cache_directory=directory,
                                              base_data_directory=os.path.join(directory, 'dane'))
            context = WebKit2.WebContext.new_with_website_data_manager(data)
            context.connect('download-started', lambda _, download: download.connect('decide-destination', self.save_as))
            self.view = WebKit2.WebView.new_with_context(context)
            content = self.view.get_user_content_manager()
            content.add_style_sheet(WebKit2.UserStyleSheet(
                CSS, WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserStyleLevel.USER, None, None))
            # po tym strona poznaje, że przycisk pełnego ekranu ma przełączyć okno
            content.add_script(WebKit2.UserScript(
                'window.aprsOkno = window.aprsBrzeg = true;', WebKit2.UserContentInjectedFrames.TOP_FRAME,
                WebKit2.UserScriptInjectionTime.START, None, None))
            # Polecenia strony (static/okno.js). Osobna nazwa na każde, bo treści wiadomości nie da się
            # odczytać w Pythonie na WebKicie 2.20
            for name, action in (('oknoBezRamki', self.hide_frame), ('oknoZRamka', self.show_frame),
                                 ('oknoPrzesun', self.move_by_mouse), ('oknoZmniejsz', self.iconify),
                                 ('oknoPowieksz', self.toggle_maximized), ('oknoZamknij', self.close)):
                content.connect('script-message-received::' + name, lambda _, message, run: run(), action)
                content.register_script_message_handler(name)
            s = self.view.get_settings()
            s.set_enable_webgl(False)
            s.set_enable_plugins(False)
            s.set_enable_java(False)
            s.set_enable_webaudio(False)
            s.set_enable_page_cache(False)
            s.set_enable_write_console_messages_to_stdout(False)
            # Bez podłączonego monitora (praca przez TeamViewer) akceleracja daje jedną klatkę na sekundę
            s.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.NEVER)
            self.view.set_size_request(320, 240)
            self.view.connect('button-press-event', self.pressed)
            self.view.connect('load-changed', self.loading)
            self.view.connect('decide-policy', self.policy)
            self.view.connect('permission-request', self.permission)
            self.view.connect('notify::title', self.titled)
            self.view.connect('load-failed', self.failed)
            self.view.connect('web-process-crashed', self.crashed)
            self.connect('key-press-event', self.key)
            self.connect('window-state-event', self.state)
            self.connect('configure-event', self.changed)
            self.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.POINTER_MOTION_MASK |
                            Gdk.EventMask.LEAVE_NOTIFY_MASK)
            self.connect('button-press-event', self.edge_pressed)
            self.connect('motion-notify-event', self.edge_cursor)
            self.connect('leave-notify-event', self.edge_cursor)
            self.view.connect('script-dialog', self.dialog)
            self.edge_style = Gtk.CssProvider()
            self.paint_edge(self.place.get('edge', EDGE_COLOR))  # z ostatniego razu, zanim strona go poda
            self.get_style_context().add_provider(self.edge_style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
            self.view.set_zoom_level(load_zoom())
            self.add(self.view)
            self.view.load_uri(url)
            if self.place['frameless']:
                self.set_frame(False)  # od razu, bo zdjęcie ramki dopiero przez stronę przesuwałoby okno
            self.show_all()
            if self.place['maximized']:
                self.maximize()
            if fullscreen or self.place['full']:
                self.fullscreen()

        # --- rozmiar i miejsce z ostatniego zamknięcia ---

        def restore(self):
            place = self.place
            if place['x'] is None:
                self.set_default_size(place['width'], place['height'])
                return
            screen = self.get_screen()
            first = max(0, screen.get_primary_monitor())
            areas = [screen.get_monitor_workarea(n) for n in
                     sorted(range(screen.get_n_monitors()), key=lambda n: n != first)]
            x, y, width, height = fit_place(place['x'], place['y'], place['width'], place['height'],
                                            [(a.x, a.y, a.width, a.height) for a in areas])
            self.set_default_size(width, height)
            self.move(x, y)  # w Waylandzie bez skutku: tam miejsce wybiera system

        def changed(self, *args):
            if self.settling:
                GLib.source_remove(self.settling)
            self.settling = GLib.timeout_add(SETTLE, self.settled)
            return False

        def settled(self):
            self.settling = 0
            self.remember()
            return False

        def remember(self):
            """Zapisuje okno od razu po zmianie, więc wylogowanie albo awaria też nic nie gubi."""
            place = dict(self.place, maximized=self.maximized, full=self.full, frameless=self.frameless)
            if not self.maximized and not self.full:
                # bez ramki get_position odejmuje na starszym GTK jej dawną grubość i okno wędrowałoby w górę
                place['x'], place['y'] = self.get_window().get_origin()[-2:] if self.frameless else self.get_position()
                place['width'], place['height'] = self.get_size()
            if place != self.place and place['x'] is not None:  # nic, dopóki okno było tylko na cały ekran
                self.place = place
                save_place(place)

        def finish(self):
            """Ostatni zapis przed zamknięciem, także gdy odliczanie jeszcze trwa."""
            if self.settling:
                GLib.source_remove(self.settling)
                self.settling = 0
                self.remember()

        def save_as(self, download, name):
            """Strona coś pobiera: pyta, gdzie to zapisać, zaczynając od „Pobranych”."""
            box = Gtk.FileChooserDialog(title='Zapisz jako' if config.lang() == 'pl' else 'Save as',
                                        transient_for=self, action=Gtk.FileChooserAction.SAVE)
            box.add_buttons(Gtk.STOCK_CANCEL, Gtk.ResponseType.CANCEL, Gtk.STOCK_SAVE, Gtk.ResponseType.ACCEPT)
            box.set_do_overwrite_confirmation(True)
            box.set_current_folder(png.downloads())
            box.set_current_name(name)
            if box.run() == Gtk.ResponseType.ACCEPT:
                download.set_allow_overwrite(True)  # o nadpisanie zapytało już okienko
                download.set_destination(box.get_uri())
            else:
                download.cancel()
            box.destroy()
            return True

        def titled(self, *args):
            """Strona przez tytuł prosi o zamknięcie okna albo o przełączenie pełnego ekranu."""
            title = self.view.get_title()
            if title == 'APRS-ZAMKNIJ':
                self.finish()
                self.destroy()  # program właśnie się skończył, więc bez „działa dalej”
            elif title == 'APRS-EKRAN':
                self.toggle()
            elif title and 'Eterion APRS' in title:
                self.set_title(title)  # wersja strony, także zdalnej w trybie „interfejs”

        def toggle(self):
            if self.full:
                self.unfullscreen()
            else:
                self.fullscreen()

        def state(self, _, event):
            self.full = bool(event.new_window_state & Gdk.WindowState.FULLSCREEN)
            self.maximized = bool(event.new_window_state & Gdk.WindowState.MAXIMIZED)
            self.fit_edge()
            self.keep_frameless()
            GLib.timeout_add(100, self.keep_frameless)  # GTK 3.22 dokłada ramkę także chwilę po przywróceniu okna
            self.changed()

        # --- okno bez ramki systemu ---

        def hide_frame(self):
            self.asked = True
            self.set_frame(False)

        def show_frame(self):
            self.set_frame(True)

        def set_frame(self, frame):
            self.frameless = not frame
            self.set_decorated(frame)
            style = self.get_style_context()
            (style.remove_class if frame else style.add_class)('bez-ramki')
            self.fit_edge()

        def keep_frameless(self):
            """GTK 3.22 (Ubuntu 18.04) po maksymalizacji i przywróceniu samo prosi system o ramkę, choć set_decorated
            nadal mówi „bez”, więc drugie set_decorated nic by nie dało."""
            window = self.get_window()
            if self.frameless and window:
                window.set_decorations(Gdk.WMDecoration(0))
            return False

        def fit_edge(self):
            """Brzeg do zmiany rozmiaru jest tylko tam, gdzie działa: nie w oknie na cały ekran."""
            self.set_border_width(EDGE if self.frameless and not self.full and not self.maximized else 0)

        def paint_edge(self, color):
            self.edge_style.load_from_data((EDGE_CSS % color).encode())

        def dialog(self, _, dialog):
            """Kolor brzegu przychodzi jako alert(), bo jego treść da się odczytać w każdym WebKicie."""
            message = EDGE_MESSAGE.match(dialog.get_message() or '')
            if message:
                self.paint_edge(message.group(1))
                self.place['edge'] = message.group(1)
                save_place(self.place)
            return bool(message)  # inne okienka strony pokazuje WebKit

        def loading(self, _, event):
            """Ramkę zdejmuje strona, która ma własne przyciski okna. Każda inna dostaje ją z powrotem."""
            if event == WebKit2.LoadEvent.STARTED:
                self.asked = False
            elif event == WebKit2.LoadEvent.FINISHED and not self.asked:
                self.show_frame()

        def pressed(self, _, event):
            self.press = (event.button, int(event.x_root), int(event.y_root), event.time)
            return False

        def move_by_mouse(self):
            if self.press and not self.full:
                self.begin_move_drag(*self.press)

        def toggle_maximized(self):
            if self.full:
                self.unfullscreen()
            elif self.maximized:
                self.unmaximize()
            else:
                self.maximize()

        def edge(self, event):
            """Kawałek brzegu pod myszą albo None. Zdarzenia ze strony też tu dochodzą, więc sprawdza okno."""
            if not self.get_border_width() or event.window != self.get_window():
                return None
            width, height = self.get_size()
            near = min(event.x, event.y, width - event.x, height - event.y)
            if near > EDGE:
                return None
            row = 'NORTH' if event.y < CORNER else 'SOUTH' if event.y > height - CORNER else ''
            column = 'WEST' if event.x < CORNER else 'EAST' if event.x > width - CORNER else ''
            return getattr(Gdk.WindowEdge, '_'.join(filter(None, (row, column))))

        def edge_cursor(self, _, event):
            edge = None if event.type == Gdk.EventType.LEAVE_NOTIFY else self.edge(event)
            # lewy górny róg ma w GTK numer 0, więc pytamy o None, nie o prawdziwość
            name = None if edge is None else edge.value_nick.replace('north', 'n').replace('south', 's').replace(
                'west', 'w').replace('east', 'e').replace('-', '') + '-resize'
            self.get_window().set_cursor(Gdk.Cursor.new_from_name(self.get_display(), name) if name else None)
            return False

        def edge_pressed(self, _, event):
            edge = self.edge(event) if event.button == 1 else None
            if edge is None:
                return False
            self.begin_resize_drag(edge, event.button, int(event.x_root), int(event.y_root), event.time)
            return True

        def key(self, _, event):
            name = Gdk.keyval_name(event.keyval)
            if name == 'F11' or (name == 'Escape' and self.full):
                self.toggle()
            elif name == 'F5':
                self.view.reload()
            elif name in ('q', 'Q') and event.state & Gdk.ModifierType.CONTROL_MASK:
                self.close()
            elif name in ZOOM_KEYS and event.state & Gdk.ModifierType.CONTROL_MASK:
                zoom = next_zoom(self.view.get_zoom_level(), ZOOM_KEYS[name])
                self.view.set_zoom_level(zoom)
                save_zoom(zoom)
            else:
                return False
            return name != 'Escape'

        def policy(self, _, decision, kind):
            """W oknie zostaje tylko panel, inne adresy idą do zwykłej przeglądarki."""
            if kind == WebKit2.PolicyDecisionType.RESPONSE:
                return False
            uri = decision.get_navigation_action().get_request().get_uri()
            if uri.startswith('blob:'):  # plik złożony przez stronę: obrazek, ZIP, rozmowa
                decision.download()
                return True
            # link otwierający nową kartę idzie do przeglądarki, także gdy prowadzi do tego panelu
            if uri == 'about:blank' or uri.startswith(base) and kind != WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION:
                return False
            decision.ignore()
            if uri.startswith(('http://', 'https://', 'mailto:')):
                Gio.AppInfo.launch_default_for_uri(uri, None)
            return True

        def permission(self, _, request):
            """Lokalizacja dla beacona; w oknie jest tylko panel, a zgodą jest zaznaczenie pola przy beaconie."""
            if not isinstance(request, WebKit2.GeolocationPermissionRequest):
                return False
            request.allow()
            return True

        def again(self):
            self.view.load_uri(self.url)
            return False

        def failed(self, *args):
            GLib.timeout_add_seconds(3, self.again)
            return True

        def crashed(self, *args):
            print('Proces strony padł, ładuję ponownie', flush=True)
            self.show_frame()
            GLib.timeout_add_seconds(2, self.again)
            return True

    class App(Gtk.Application):
        def __init__(self):
            Gtk.Application.__init__(self, application_id='pl.sq9atk.eterion.p{}'.format(port),
                                     flags=Gio.ApplicationFlags.HANDLES_COMMAND_LINE)
            self.window = None
            self.lock = None
            self.calls = None  # czuwa nad plikiem blokady

        def create(self, url):
            """Tworzy okno, chyba że ma je już proces, którego nie widać przez D-Bus."""
            path = _lock_path(port, Gdk.Display.get_default().get_name().split('.')[0])
            self.lock = _claim(path)
            if self.lock is None:
                return False
            self.window = Window(self, url)
            self.window.connect('delete-event', self.closed)
            self.window.connect('destroy', self.gone)
            self.calls = Gio.File.new_for_path(path).monitor_file(Gio.FileMonitorFlags.NONE, None)
            self.calls.connect('changed', self.called)
            return True

        def called(self, monitor, file, other, event):
            if event == Gio.FileMonitorEvent.ATTRIBUTE_CHANGED:
                self.to_front()

        def to_front(self):
            self.window.present()

        def closed(self, *args):
            """Okno zamknął użytkownik (nie „Zamknij”): przypomina, że program nadal działa."""
            self.window.finish()
            try:
                Gio.bus_get_sync(Gio.BusType.SESSION, None).call_sync(
                    'org.freedesktop.Notifications', '/org/freedesktop/Notifications', 'org.freedesktop.Notifications',
                    'Notify', GLib.Variant('(susssasa{sv}i)', ('Eterion APRS', 0, ICON) + RUNNING[config.lang()] + ([], {}, 8000)),
                    None, Gio.DBusCallFlags.NONE, 2000, None)
            except GLib.Error as e:  # pulpit bez powiadomień: zwykłe okienko
                print('Bez powiadomienia: {}'.format(e), flush=True)
                box = Gtk.MessageDialog(message_type=Gtk.MessageType.INFO, buttons=Gtk.ButtonsType.OK, text=RUNNING[config.lang()][0])
                box.format_secondary_text(RUNNING[config.lang()][1])
                box.run()
                box.destroy()
            return False

        def gone(self, *args):
            self.lock.close()  # od razu, żeby następne uruchomienie mogło otworzyć nowe okno
            self.quit()

        def do_command_line(self, command_line):
            wanted = command_line.get_arguments()[1]
            if wanted == CLOSE:
                if self.window is not None:
                    self.window.finish()
                    self.window.destroy()
                return 0
            if wanted == MINIMIZE:
                if self.window is not None:
                    self.window.iconify()
                return 0
            if self.window is None:
                if not self.create(wanted):
                    return 0
            elif wanted.endswith(PICTURE):
                self.window.view.run_javascript("window.dispatchEvent(new Event('wyslij-plik'))", None, None, None)
            elif wanted.endswith('/tryb/'):  # „Eterion APRS: tryb pracy” przy otwartym oknie
                self.window.view.load_uri(wanted)
            self.to_front()
            return 0

    def mapped(widget, *args):
        _whole_list(widget, Gdk, Gtk)
        return True  # bez tego GTK odłącza funkcję po pierwszym razie

    # Listę tworzy sam WebKit, więc da się ją złapać tylko przy pokazywaniu
    GObject.add_emission_hook(Gtk.Window, 'map', mapped)
    GLib.set_prgname('eterion')  # po tej nazwie pasek zadań łączy okno z ikoną programu
    GLib.set_application_name('Eterion APRS')
    Gdk.set_program_class('Eterion')  # podpis w przełączniku Alt-Tab; bez tego „__main__.py”
    App().run(['eterion', url])
