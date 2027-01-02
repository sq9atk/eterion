# Eterion APRS

Program APRS: Python + interfejs w przeglądarce. Ładny wygląd i płynna mapa są wymaganiem, nie dodatkiem.
Użytkownik: Paweł, SQ9ATK (polecenia wydaje też Izera). Odpowiadaj i pisz teksty w programie po polsku.

## Twarde zasady
- Python 3.4 (Ubuntu 14.04; komputer z radiem to 16.04, także 32-bit), tylko biblioteka standardowa. Bez `%` na `bytes`, `*a, *b` w wywołaniach i `subprocess.run`. Bez f-stringów, adnotacji zmiennych, `dataclasses`, `asyncio.run`, `ThreadingHTTPServer`. Nie dodawaj zależności z pip.
- Szybkość ma zawsze pierwszeństwo (stare komputerki i terminale o małej mocy); ozdoby, które spowalniają, odpadają. Interfejs działa na słabym komputerze: zmieniaj tylko to, co się zmieniło, bez wymuszania przeliczeń strony w pętli. Przy każdym wczytywaniu kręciołek (`api()` robi to samo z siebie, w listach `spin()`).
- JS bez budowania i bez WebGL, działa w Firefoksie 60+ i w WebKitGTK 2.20 z Ubuntu 16.04 (okno na komputerze z radiem, odpowiednik Safari 11): bez zdarzeń pointer, bez `gap` we flex (użyj marginesów), bez siatki na `button`. Bez `?.` i `??`.
- Bez internetu wszystko ma działać: żadnych CDN.
- W tekstach programu „digi”, nie „przekaźnik”. Czcionki: Barlow, a znaki stacji i ramki IBM Plex Mono (pliki w `static/vendor/fonts/`).
- Radio kluczuje Direwolf, nigdy ten program.
- Dane z eteru są niezaufane: w JS tylko `textContent`, nigdy `innerHTML`.
- Serwer słucha na 127.0.0.1; z zewnątrz wpuszcza tylko `dostep.py`, po haśle (z internetu dopiero po włączeniu w ustawieniach). Nowy adres, który zmienia coś w komputerze, musi być w `POST_HERE`, bo te są z telefonu zablokowane.
- Po każdej zmianie mała refaktoryzacja: poprawki wracają do swoich reguł i funkcji, bez dopisywania nadpisań na końcu plików i bez martwego kodu.

## Gdzie co jest
- `eterion/ax25.py` ramki AX.25 · `links.py` AGWPE, KISS, APRS-IS (`BeaconLink`: osobne logowanie dodatkowych beaconów z innym znakiem) · `decode.py` treść APRS
- `eterion/core.py` logika, stacje, zdarzenia. Nie zna przeglądarki; konsola ma użyć tej samej klasy `Engine`
- `eterion/chat.py` rozmowy, potwierdzenia, ponawianie · `beacon.py` ramka z pozycją. Nadawanie idzie tylko przez `Engine.transmit`
- Beacon w ruchu: `static/lokalizacja.js` co 5 s wysyła pozycję z przeglądarki na `/api/place`, `Engine.locate` ją przyjmuje, a `_due_beacon` nadaje według progów `SMART` w `core.py` (radio rzadziej niż net). Https na porcie dostępu zdalnego: `dostep.py` (certyfikat własny, `~/.eterion/dostep.pem`)
- `eterion/digis.py` digi i podpowiedzi ścieżek z odebranych ramek · `bulletin.py` biuletyny
- `eterion/images.py` przesyłanie obrazków (opis ramek na początku pliku) · `bitmap.py` ich kompresja · `png.py` zapis odebranych do `~/.eterion/obrazki` · `static/czcionka.js` litery na obrazkach
- `eterion/tekst.py` kompresja długich wiadomości (słownik jest częścią protokołu, nie zmieniać); przesyła je `images.py`, a wiadomości bez kompresji skleja w jedną chmurkę `bubbles` w `static/depesze.js`
- `eterion/query.py` zapytania APRS (?APRS?, ?APRSP…) i odstępy między nimi · `static/zapytania.js` ich okienko. Na zapytania od innych program sam nie odpowiada
- `static/wykresy.js` okienko z wykresami ostatniej doby (pogoda, telemetria) z chmurki i karty stacji
- `eterion/composer.py` zakładka „Kreator” (`static/kreator.js`): treść ramek APRS z pól, podgląd i zapisane ramki; tylko typy ze specyfikacji, bez depesz i biuletynów
- `eterion/mail.py` wiadomości mailem przez SMTP. W testach tylko fałszywy serwer, nigdy prawdziwy
- `static/wyglad.js` (motyw, dopisany przez `web.py`) i `static/wymiary.js` (wielkości, zwężenie, podział okna) działają w `<head>`, przed treścią: cokolwiek decyduje o pierwszym wyglądzie strony, ma być tam, nie w `app.js`
- Podpowiedzi po najechaniu to zwykłe dymki systemu z atrybutu `title`; bez jQuery
- `eterion/direwolf.py` uruchamia i zatrzymuje Direwolfa razem z radiem; silnik dostaje go tylko w `__main__.py`
- `eterion/store.py` SQLite · `config.py` ustawienia · `web.py` HTTP i SSE · `static/` interfejs
- `eterion/okno.py` własne okno (GTK, WebKit; bez własnej obsługi sygnałów: SIGUSR1 należy do WebKita); bez bibliotek zostaje przeglądarka · `static/okno.js` przyciski okna bez ramki i opcja „Ukryj ramkę okna”; ramkę zdejmuje dopiero strona, która ma te przyciski
- `~/.eterion/okno.json` rozmiar i miejsce okna z ostatniego zamknięcia (`okno.py`: `restore`, `remember`)
- `eterion/tray.py` ikona przy zegarze (osobny proces; koperta przy nieprzeczytanych, pyta `/api/nieprzeczytane`); jej miejsce w `~/.eterion/ikona.json`, zmienia je od razu `static/tryb/ikona.js`, zawsze na tym komputerze · `autostart.py` „Uruchamiaj Eteriona przy starcie systemu”
- `eterion/dzwiek.py` dźwięki (paplay/aplay, PC speaker) · `static/dzwieki.js` kiedy grać przy otwartej stronie, `eterion/tlo.py` w tle · `eterion/wav/` liczy je `tools/dzwieki.py`
- `eterion/modes.py` tryby pracy (`normalny`, w programie „Lokalnie”, serwer, interfejs) · `tunnel.py` tunel SSH i przekazywanie strony z serwera · `static/tryb/` zawsze z tego komputera: `wybor.js` okienko wyboru, wspólne dla panelu i strony `/tryb/`
- `eterion/aktualizacja.py` nowa wersja z wydań na GitHubie, instalowana po kliknięciu „Aktualizuj” · `static/tryb/aktualizacja.js` jej pole w „O programie”
- `tools/caja-eterion.py` „Wyślij Eterionem” pod prawym klawiszem na obrazku w Caja (Python 2 i 3): woła `eterion --wyslij PLIK`, a plik odbiera strona (`/tryb/do-wyslania`, `takeFile` w `depesze.js`)
- `eterion/po_instalacji.py` restart działającego programu po instalacji paczki (woła go postinst)
- `eterion/dostep.py` „Dostęp zdalny”: ta sama strona po haśle na osobnym porcie (domyślnie o jeden wyższym), z sieci lokalnej (z internetu po włączeniu), przy osobnym porcie lokalnym (`lan_port`) główny jest tylko dla świata; bez tego, co dotyczy samego komputera · `static/tryb/dostep.js` ustawienia
- `eterion/szukaj.py` szukanie serwerów w sieci lokalnej (UDP 8073): pytanie interfejsu i odpowiedź serwera; poza 127.0.0.1 słucha tylko ono i włączony `dostep.py`
- `eterion/remote.py` podgląd zdalnego sterowania na serwerze (kto podłączony, co otwiera i robi)
- `eterion/podsluch.py` podsłuch radia: serwer nagrywa (parec), program przy interfejsie gra (pacat) · `komputer.py` restart komputera przez logind · `static/serwer.js` ich przyciski
- `eterion/console.py` zakładka „Monitor”: czyta `direwolf.log` zapisywany przez skrypt `aprs-start`
- `eterion/odbior.py` klocki dekoderów i poziom audio przy ramce z radia: dopasowuje linie z `direwolf.log` do ramki, a bez pewności nie pokazuje nic
- `eterion/journal.py` dziennik w `~/.eterion/dziennik` · `migrate.py` przenosiny ze starych katalogów · `static/plik.js` drogi i napisy mapy „Dokładna, z pliku” · `static/prosta.js` i `static/mapa-prosta/` prosta mapa · `static/tereny.js` i `static/mapa-tereny/` lasy, łąki i zabudowa pod mapą wektorową („Detale” +3; robi je `tools/mapa_tereny.py`) · `static/wektor.js` mapa wektorowa bez Leafleta (te same dane; udaje użyty w app.js kawałek API Leafleta) (danych nie czytaj; robi je `tools/mapa_prosta.py`)
- `static/app.js` łączy całość: listy, ramki, ustawienia, zdarzenia z programu. Działy mają własne pliki i dostają od niego funkcje: `mapa.js` mapa, stacje i ślady (`skala.js` podziałka km/mile, `gestosc.js` kolorowe pola z liczbą stacji przy dużym oddaleniu) · `depesze.js` rozmowy · `wysylka.js` okienko obrazka (`foto.js` przygotowuje zdjęcie: HDR, jasność, kropki albo próg) · `sciezki.js` podpowiedzi ścieżek · `ikony.js` wybór ikony APRS z nakładką i polskie nazwy symboli · `pomoc.js` wspólne drobiazgi (`$`, `el`, `api`, ikony)
- `static/wyglad.js` klasy motywu na `<html>`, w `<head>`, żeby strona od razu miała ostatni wygląd. Motyw nie wpływa na mapę: mapa ma własne kolory (`map_tone`: palety w `prosta.js`, `wektor.js`, `tereny.js` i `gestosc.js`, kroki w `kolory.js`: kafelki z internetu i z pliku przelicza raz, przy narysowaniu, bo filtr CSS na mapie zajmuje bez akceleracji pół sekundy przy każdym odświeżeniu). Nowy motyw: wpis tam i w `THEMES` w `config.py`; nowe kolory mapy: `TONES` w `config.py`, `ALL` w `wyglad.js` i palety. Zmiana motywu albo mapy nie może przeładowywać strony: `mapa.js` podmienia sam silnik (`useEngine`), a reszta programu używa mapy tylko przez `front`
- Nowy adres HTTP: wpis w tabeli na początku `web.py` i metoda `_get_…` albo `_post_…`
- `eterion/vendor/`, `static/vendor/` cudzy kod: nie czytaj i nie zmieniaj
- `tests/` testy · `tools/deb.sh` buduje paczkę i zwiększa numer kompilacji w `eterion/kompilacja.txt` (`BUILD`); po budowie trzeba go zacommitować. Gotową paczkę kopiuje też na pulpit. Nazwa: `eterion_WERSJA-KOMPILACJA_all.deb`. Na GitHub wysyłaj ją jako `eterion_WERSJA_all.deb`: program do 1.4.1 włącznie szuka aktualizacji tylko pod taką nazwą

## Porządek w kodzie
- Do każdej zmiany mała refaktoryzacja: usuń to, co przez nią stało się zbędne (stare klasy, reguły CSS, warunki, pliki, komentarze), i nie zostawiaj dwóch miejsc robiących to samo.

## Sprawdzanie
- Paczki (`tools/deb.sh`) nie buduj bez wyraźnego polecenia; podgląd i testy uruchamiaj ze źródeł.
- Testy: `python3 -m unittest discover -s tests -q` (ok. 2,5 min). Po poprawce puszczaj tylko test, który padł.
- Po zmianie w Pythonie uruchom testy także na 3.5, jeśli masz takie środowisko.

## Oszczędzanie tokenów
- Czytaj tylko potrzebny plik, a z dużego tylko fragment (`grep -n`, potem zakres linii).
- Nie czytaj plików z `vendor/`, `*.min.js`, baz `.db`, map `.pmtiles` ani całych logów (użyj `tail`).
- Zmieniaj fragmenty, nie przepisuj całych plików. Nie wklejaj kodu do odpowiedzi.
- Nie sprawdzaj drugi raz tego, co już wiadomo. Jedno zadanie na sesję, po zmianie tematu `/clear`.
- Odpowiedź: wynik i co z niego wynika, bez opisu przebiegu pracy.

## Dobór modelu
| Zadanie | Model |
| --- | --- |
| Literówki, teksty, CSS, zmiana nazw, wyszukiwanie, uruchomienie testów | najtańszy (Haiku) |
| Zwykła funkcja, poprawka z jasną przyczyną, testy | średni (Sonnet) |
| Protokoły AX.25/APRS, nadawanie i PTT, współbieżność, architektura, błąd bez znanej przyczyny | najmocniejszy (Opus) |

Zaczynaj od tańszego. Przejdź na mocniejszy po dwóch nieudanych próbach. Podagenta uruchamiaj tylko do dużej, osobnej pracy, bo sam start kosztuje.
- `eterion/powitanie.txt` grafika ASCII wyświetlana przy instalacji (postinst w `tools/deb.sh`); kolory ANSI 256 i znaki brajla (UTF-8), do 80 kolumn
- `tools/eterion.metainfo.xml` strona programu w centrum oprogramowania; zrzuty w `eterion/zrzuty/` (dane przykładowe, adresy `file://`, więc nic nie trzeba publikować)
- `docs/instrukcja.pdf` instrukcja, składana z `docs/zrodla/`: najpierw `zrzuty.py` (kopia programu z atrapą radia, nic nie nadaje), potem `zrob.py`; `tools/deb.sh` dokłada ją do paczki z wpisem w menu „Instrukcja PL” i ikoną `docs/instrukcja.svg` (glob z `icon.svg` i kartka PDF). Angielska to `docs/manual.pdf` z `docs/zrodla/manual.html`: te same skrypty z `JEZYK=en`. Zmiany wpisuj do obu. Otwiera je `eterion/pomoc.py`
