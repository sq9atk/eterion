# Eterion APRS: pełny opis

Skrót i zrzuty ekranu: [README](../README.md). Z obrazkami: [instrukcja PDF](instrukcja.pdf), [po angielsku](manual.pdf).

## Pierwsze uruchomienie

1. Uruchom Direwolfa. Program łączy się z portem 8000 (AGWPE).
2. W Ustawieniach wpisz znak i wskaż swoją stację na mapie.
3. Mapa jest od razu: wektorowa, wbudowana w program. Na słabym komputerze płynniej przesuwa się prosta. Dokładniejszą z ulicami (około 1,5 GB, wymaga internetu, raz) można pobrać w Ustawieniach, w sekcji „Mapa - opcje”.

## Bez internetu

Po instalacji program działa bez sieci: mapy prosta i wektorowa, ikony, obrazki, spis urządzeń, własne okno i ikona przy zegarze są w paczce albo w standardowym pulpicie Ubuntu. Internetu wymagają tylko: APRS-IS, mapa „OpenStreetMap z internetu”, pobranie mapy dokładnej i maile (serwer SMTP może być w sieci lokalnej). Radio wymaga zainstalowanego Direwolfa, którego w paczce nie ma.

## Radio i internet jednocześnie

Gdy radio jest włączone, a w sekcji „APRS-IS” jest passcode, własne ramki (beacon, depesze, potwierdzenia, biuletyny i obrazki) idą jednocześnie w eter i prosto do APRS-IS. W zakładce „Ramki” widać obie. Tymi samymi drogami idą zapytania. Cudzych ramek program sam z siebie nie przekazuje; z eteru do internetu przekazuje je dopiero włączony iGate (Ustawienia → iGate). Gdy Direwolf nie odpowiada, ramki idą samym internetem.

## Praca bez radia, przez internet

Program może działać sam przez APRS-IS, jak APRSdroid na telefonie:

1. W Ustawieniach wpisz znak (z innym numerem po kresce niż na telefonie i pozostałych komputerach) i wskaż stację na mapie.
2. W sekcji „APRS-IS” zaznacz „Włącz” i wpisz passcode swojego znaku.
3. W sekcji „Radio (Direwolf)” odznacz „Używaj radia”.
4. W sekcji „Moja stacja” zaznacz „Pozwól nadawać”.

Przy pracy przez sam APRS-IS program zatrzymuje Direwolfa na tym komputerze (także uruchomionego przez `aprs-start`), a po ponownym włączeniu radia uruchamia go z `~/direwolf.conf` (tak samo przy starcie programu z włączonym radiem). Gdy port Direwolfa w Ustawieniach wskazuje inny komputer, nic nie uruchamia. Po awarii Direwolfa sam go nie wznawia.

Beacon, depesze, potwierdzenia, biuletyny i obrazki idą wtedy przez internet (ze ścieżką `TCPIP*`; ustawiona ścieżka radiowa nie jest używana). Odbierane są stacje z podanego promienia i depesze do Twojego znaku. Stan „nadano” znaczy tu tylko, że ramka poszła do serwera. Obrazek to wiele ramek; gdy odbiorca słucha radiem, bramki mogą je nadawać w eter.

Przy włączonym radiu i przyjętym passcode własne ramki idą i w eter, i do APRS-IS (patrz „Radio i internet jednocześnie”). iGate (Ustawienia → iGate, od 1.7.0, domyślnie wyłączony) przekazuje do internetu ramki usłyszane przez radio. Działa przy włączonym radiu i APRS-IS z passcode oraz zgodzie na nadawanie, a razem z nim włącza się jego własny beacon. Z internetu w eter nic nie idzie. Bez passcode z internetu tylko odbiera.

## Przyciski na mapie

Przycisk pełnego ekranu jest na końcu górnej belki. Przyciski mapy stoją w słupku w prawym dolnym rogu: przybliżanie i oddalanie, „Moja lokalizacja”, która pokazuje Twoją stację, „Zakładki mapy”, rzeźba terenu i siatka lokatorów. Przycisk siatki ją włącza i wyłącza. Siatka ma do pięciu poziomów, od JO do JO90mg55ab; ich liczbę i napisy (lokatory, współrzędne dziesiętne albo stopnie i minuty) wybiera się w Ustawieniach → Mapa.

Zakładka zapamiętuje miejsce i przybliżenie mapy. Można ją nazwać (bez nazwy dostaje lokator środka mapy), przemianować i usunąć. Na górze są najczęściej używane. Jest ich najwyżej 10: przy jedenastej znika ta najdłużej nieużywana. Zakładki zapisują się na komputerze, na którym otwarte jest okno.

Mapę przesuwa się lewym albo środkowym przyciskiem albo strzałkami. Przeciągnij po niej prawym przyciskiem, żeby powiększyć zaznaczony obszar. Dwa kliknięcia lewym przybliżają, a prawym oddalają.

Na górze mapy widać lokator i współrzędne miejsca pod myszką: dziesiętne oraz stopnie i minuty. Klik w mapę zatrzymuje odczyt, następny klik albo Esc puszcza. Kliknięcie pary znaków kopiuje lokator od początku do tej pary, a kliknięcie współrzędnych kopiuje je w całości. Co ma być na pasku, wybierasz w Ustawienia → Mapa - opcje → „Współrzędne na górze mapy”; bez żadnego zaznaczenia paska nie ma.

Podziałka na dole mapy jest w kilometrach albo w milach: Ustawienia → Mapa - opcje → „Skala mapy” („bez skali” ją wyłącza). „Podziałka pionowa” stawia ją pionowo.

„stacje” (nad listą stacji) i „z ostatnich” (w zakładce „Ramki”) to jeden wspólny wybór: stacje na mapie i liście oraz ramki z ostatnich 10, 30, 60 albo 120 minut lub 24 godzin. „ślady” osobno ograniczają kreski na mapie (od 10 minut do 1 dnia); kreska zaczyna się od ostatniego punktu sprzed wybranego okresu. „Przypnij filtry na listach” (Ustawienia → Wygląd i język) zostawia filtry na górze przy przewijaniu.

Po najechaniu na stację pokazuje się jeden dymek: chmurka z danymi, sam znak albo nic (Ustawienia → Mapa - opcje → „Po najechaniu myszką na stację pokaż”).

Czerwona chorągiewka przy wierszu listy (Stacje, Meteo, Telemetria, Ramki, Ustawienia → Flood) przenosi mapę na tę stację.

Pole „Szukaj” nad listą stacji zostawia na niej tylko pasujące znaki; mapy nie zmienia. Szuka całych słów: `SR9WX` znajduje SR9WX i SR9WX-5, a SR9WXY dopiero `SR9WX*`. Tak samo szukają „Meteo”, „Telemetria” i „Ramki”.

W „Meteo” pod każdą stacją rozwija się „Historia pogody”: raporty z ostatniej doby, najwyżej jeden na 5 minut (od 1.9.1).

Okienka programu („Wyślij obrazek”, zapytania, „Interfejs” i „Mapa”) można przesuwać za nagłówek albo za czterostrzałkę w rogu, a zamyka je przycisk „Zamknij” na dole.

## Wygląd i okno

Jest siedem motywów (Jasny, Stalowy, Ciemny, Morski, Wojskowy, APRSdroid, APRSdroid jasny) i pięć motywów mapy (jasna, stalowa, ciemna, morska, wojskowa), wybieranych osobno. Zmiana motywu nie zmienia mapy ani jej ustawień.

Okno programu nie ma ramki systemu: przesuwanie, minimalizacja, powiększenie i zamknięcie są na końcu górnej belki, a rozmiar zmienia się za brzeg okna. Program pamięta rozmiar i miejsce okna z ostatniego zamknięcia (w Waylandzie sam rozmiar). Ramkę przywraca odznaczenie „Ukryj ramkę okna” w Ustawieniach → Wygląd i język.

## Powiększanie

Wielkości zmienia się w Ustawieniach i widać je od razu. Przycisk „Ustawienia dodatkowe” w sekcji „Wygląd i język” otwiera okienko „Interfejs”, a w sekcji „Mapa - wygląd” okienko „Mapa”. „Interfejs”: rozmiar tekstu, odstępy i elementy. „Mapa”: ikony stacji, lokatory (napisy na siatce) i „Detale” (więcej albo mniej dróg i nazw; na mapie wektorowej ostatni stopień, +3, dodaje lasy, łąki, zabudowę, rzeki i jeziora). Wielkości zapisuje dopiero „Zapisz” w okienku, każde swoje; bez tego po ponownym włączeniu wracają poprzednie. „Detale” działają na mapie prostej i wektorowej.

„100%” w każdej pozycji to domyślna wielkość (od 0.62.1 taka, jaką dobrano na komputerze 26.12.2026); ustawienia wielkości zapisane w starszej wersji nie są przenoszone. Stan kontrolek, filtrów i sortowania program zapisuje w `~/.eterion/widok.json`, więc po ponownym włączeniu jest taki sam.

W mniejszym oknie układ zwęża się stopniowo. Do 1100 × 650 px lista stacji chowa ścieżki i przycisk depeszy (są w widoku stacji). Do 820 × 540 px zamiast nazw zakładek są ikony, odstępy są o połowę mniejsze, pasek statusu jest niższy. Do 520 × 420 px na listach zostają tylko najważniejsze dane.

## Nadawanie

- Na początku program tylko odbiera. Nadawanie włącza się w Ustawieniach polem „Pozwól nadawać” w sekcji „Moja stacja”; dotyczy eteru i netu.
- Beacon co ustalony czas jest na początku wyłączony. Beacon ze znakiem stacji pojawia się w zakładce „Beacony” po pierwszym zapisaniu znaku i pozycji; można go włączyć, zmienić albo usunąć jak każdy inny, a drogi „eter” i „net” (APRS-IS, z passcode) wybiera się osobno. Jeden beacon można oznaczyć jako „Domyślny”: nadaje go piorun na górze. Bez niego piorun otwiera zakładkę „Beacony” i prosi o zaznaczenie. Piorun nadaje drogami zaznaczonymi w beaconie, a gdy żadna nie jest zaznaczona, wszystkimi. Beacon nadany w eter mogą i tak przenieść do internetu cudze bramki.
- Przy każdym beaconie „Odbieraj depesze” (domyślnie włączone) sprawia, że wiadomości na jego znak trafiają do rozmów, a potwierdzenie i odpowiedź wychodzą z tego znaku, także przy wyłączonym beaconie (od 1.9.1). Znak nadawcy („Pisz jako”) wybiera się w okienku „Nowa depesza”. Obrazki i kompresja tekstu działają też na znakach beaconów (od 1.7.0).
- Na cudze zapytania APRS program odpowiada sam, tą drogą, którą przyszło pytanie, gdy nadawanie jest włączone. Znak stacji ma pole „Odpowiadaj na zapytania innych stacji” (Ustawienia → Moja stacja, domyślnie włączone), a każdy pozostały beacon własne „Odpowiadaj na zapytania” (domyślnie wyłączone). Na pytanie do wszystkich odpowiada najwyżej raz na 5 minut, na to samo pytanie tej samej stacji raz na 30 sekund, łącznie najwyżej 10 razy na minutę. Zapytań o bramki i pogodę nie obsługuje.
- W depeszach bez kompresji, biuletynach i opisie beacona polskie litery są zawsze zamieniane (ż na z).
- Program sam odsyła potwierdzenie, gdy ktoś napisze do Ciebie przez radio.
- „Nadano” wymaga Direwolfa 1.6 lub nowszego i połączenia AGWPE. W innych przypadkach zobaczysz „w Direwolfie”.

## Ikona stacji

Ikonę swojej stacji na mapach wybiera się z listy wszystkich symboli APRS z polskimi nazwami. Na ikonach z tablicy dodatkowej można umieścić nakładkę: cyfrę 0–9 albo literę A–Z.

## Ścieżki i biuletyny

Beacon i depesze mają osobne ścieżki. Ścieżkę beacona ustawia się w zakładce „Beacony”, w oknie beacona (zakładkę otwiera też przycisk „Beacon” na górze), a ścieżkę depesz w Ustawieniach → Radio (Direwolf); tędy idą też biuletyny i zapytania, a rozmowa może mieć własną. Po aktualizacji z 0.68 obie mają dotychczasową wartość.

Przy każdej ścieżce (beacon, rozmowa, biuletyn) jest ikonka „Dostępne ścieżki”. Lista zawiera ścieżki podstawowe i tylko te digi, które potwierdziły bezpośredni odbiór Twoich ramek, czyli powtórzyły je jako pierwsze w ciągu ostatnich 7 dni. To, czy digi obsługuje WIDE1-1 lub WIDE2, program wnioskuje z odebranych ścieżek. Najechanie na ścieżkę rysuje ją na mapie, a przycisk z mapką zostawia ją tam. Przy włączonym radiu „Odpytaj” nadaje po potwierdzeniu zapytanie ?APRS? przez digi i przez 2 minuty odświeża listę.

Sekcja Ustawienia → O APRS opisuje APRS w praktyce i ścieżki WIDE oraz mówi, przez które digi (lokalne czy regionalne) przejdzie ramka z każdą z nich.

W polu „Znak” i w polu nad listą w zakładce „Ramki” (szuka w treści ramki) gwiazdka zastępuje dowolne znaki, np. `SP3*-7` albo `WIDE2*:!`.

Biuletyny są w zakładce „Biuletyn”. Można je nadać raz albo z powtórkami, które da się przerwać.

W zakładce „Telemetria” są stacje, które nadały telemetrię (ramki `T#` albo dane w komentarzu pozycji), z ostatnim odczytem każdej. Nazwy kanałów, jednostki i przeliczniki pokazują się po odebraniu od stacji ramek `PARM`, `UNIT`, `EQNS` i `BITS`; do tego czasu widać surowe liczby.

Długą wiadomość program dzieli na depesze po 67 znaków (najwyżej 500 znaków), a Eterion u odbiorcy skleja je w jedną chmurkę; inny program pokaże je osobno. Pod polem widać, ile ramek pójdzie, bez potwierdzeń rozmówcy, i ile znaków zostało do limitu. Kreska nad polem zmienia jego wysokość, od 2 wierszy do 70% wysokości okna (dwa kliknięcia przywracają 2).

„Wyślij kartę depeszą” na karcie stacji pyta, do kogo, i wpisuje do depeszy znak stacji, pozycję i początek opisu, w jednej ramce. U odbiorcy w Eterionie znak jest linkiem do karty tej stacji; gdy nie ma jej na liście, mapa pokazuje miejsce z depeszy. Inne programy pokażą zwykły tekst.

„Kompresja” pod polem (osobno dla każdej rozmowy) wysyła do 5000 znaków w dużo mniejszej liczbie ramek, np. 500 znaków w 3 zamiast 8. Odczyta to tylko Eterion APRS od wersji 1.5.0. Długość ramki wybiera się jak przy obrazkach. Gdy kompresja nic by nie dała, wiadomość idzie zwyczajnie.

Sposób zapisu jest jawny, każdy może go odczytać: zapowiedź `Tekst 812++ z Eterion #%k7=05Zd1a2b3c4d` podaje liczbę znaków, długość ramek (plusy jak przy obrazkach), numer, liczbę części, zapis (`Z` UTF-8, `W` cp1250), drogę i sumę CRC-32. Części idą jak przy obrazkach. Złożona treść to liczba zapisana 89 znakami (`bitmap.ALPHABET`), w niej strumień deflate ze słownikiem startowym `WORDS` z `eterion/tekst.py`.

Depeszę można wysłać także na własny znak. Idzie w eter raz, bez ponawiania i potwierdzeń, i od razu pokazuje się jako odebrana; gdy powtórzy ją digi, stan zmienia się na „wróciła z eteru”. Obrazek do siebie tylko pojawia się w rozmowie, bez nadawania.

Depesza, która przez ponad godzinę nie mogła wyjść (wyłączony komputer, nadawanie albo Direwolf), nie idzie już w eter sama. Czeka przy niej przycisk „Wyślij ponownie”.

## Obrazki

W rozmowie przycisk z ikonką zdjęcia (góry i słońce) wysyła mały obrazek (32–256 punktów z boku, 2–6 odcieni szarości) do innego użytkownika Eteriona APRS (dawniej aprs-panel) 0.9.0 lub nowszego. Obrazek wysłany z wersji 0.37.2 lub nowszej odbierze tylko wersja 0.37.2 lub nowsza, a większy niż 128 punktów tylko wersja nowsza niż 1.0.12. Program pokazuje przed wysłaniem, ile to ramek. Najpierw idzie sama zapowiedź; reszta dopiero, gdy program rozmówcy odpowie. Zgubione części odbiorca zamawia sam, bez powtarzania całości. Obrazek idzie wprost, bez digi, chyba że zaznaczysz inaczej. Oba programy muszą mieć włączone nadawanie.

Ikonka ze strzałką w rogu obrazka, wysłanego i odebranego, pobiera go jako plik PNG, punkt w punkt; program pyta, gdzie zapisać. Kliknięcie w obrazek otwiera powiększenie z przyciskami „PNG” i „ZIP”. Nad rozmową i przy każdej wypowiedzi są ikonki kopiowania do schowka i pobrania ZIP-a z zapisem rozmowy i obrazkami.

Każdy odebrany obrazek program zapisuje też jako plik PNG w `~/.eterion/obrazki`, z datą, godziną i znakiem nadawcy w nazwie, np. `2026-12-26_09-38-02_SQ9ABC-7.png`. W trybie interfejsu pliki powstają na serwerze, bo to on odbiera. Usunięcie rozmowy nie kasuje plików.

Gdy rozmówca tylko odbiera, nie poprosi o części. Przy wysłanym obrazku kliknij wtedy „⏩ Nie czekaj”: pójdzie zapowiedź i od razu wszystkie części. Zgubionych nikt nie zamówi, ale „⏩ Nadaj jeszcze raz” uzupełni u odbiorcy to, czego brakuje. Przycisk jest w programie nadawcy od wersji 0.19.0, odbiorcy wystarczy 0.9.0.

Na pulpicie MATE obrazek można też kliknąć prawym w menedżerze plików i wybrać „Wyślij Eterionem”; program zapyta, do kogo. Potrzebny jest pakiet `python3-caja` (na starszych Ubuntu `python-caja`), a po instalacji Eteriona ponowne zalogowanie. To samo robi `eterion --wyslij PLIK`.

Do wyboru jest własny plik, obrazek wysłany wcześniej albo sam tekst. Na obrazku średnim (64 punkty) mieści się w wierszu 16 małych, 12 zwykłych albo 6 dużych liter, także polskich; na małym (32) 8, 6 albo 3, na dużym (96) 24, 19 albo 9. Domyślnie tekst jest pod obrazkiem i zajmuje najwyżej połowę wysokości.

Do własnych zdjęć są trzy rodzaje. „Bayer” oddaje szarości regularną kratką. „Floyd-Steinberg” oddaje odcienie szarości rozsianymi punktami. „Plamy” dzieli obraz na czerń i biel progiem liczonym osobno dla każdej okolicy: jest wyraźniejsze i ma zwykle mniej ramek. W obu program sam rozciąga kontrast i wyostrza, a suwak „Szczegóły zdjęcia (HDR)” wyrównuje cienie i światła. „Jasność” działa we wszystkich rodzajach.

Oryginał każdego wysłanego własnego pliku trafia do biblioteki w `~/.eterion/biblioteka` (ten sam plik tylko raz, najwyżej 25 MB). Widać go w okienku „Wybierz obrazek”, od ostatnio dodanego; można go wysłać ponownie z innym kadrem i napisem, a krzyżyk (dwa kliknięcia) usuwa go z biblioteki. W trybie interfejsu biblioteka leży na serwerze.

## Klocki przy ramkach z radia
Dziewięć klocków przy ramce to dekodery Direwolfa: zielony odebrał ją bez błędu, żółty po drobnej naprawie, pomarańczowy po większej, szary nic. Dużo zielonych to odbiór z zapasem, jeden to odbiór na styk. W dymku jest też poziom audio. Dane są w logu `~/.eterion/direwolf.log`, więc Direwolf musi działać na tym samym komputerze co program.

## Monitor
Zakładka „Monitor” pokazuje na żywo dziennik Direwolfa z tego komputera (w trybie interfejsu z serwera).

## Flood
W Ustawieniach → Flood są stacje, które same nadały przez radio za dużo ramek: domyślnie od 15 w 30 minut (próg w tym samym miejscu). Powtórzenia przez digi i ramki z internetu się nie liczą. Przy stacji widać liczbę ramek, średni odstęp i przycisk „Zablokuj”. Liczone jest z bieżącej listy ramek, więc po starcie programu i po „Wyczyść” od zera.

## Blokady
W Ustawieniach → Flood → Blokady (albo przyciskiem „Zablokuj” w szczegółach stacji) wpisujesz znak: `SP3ABC` obejmuje wszystkie końcówki, `SP3ABC-7` tylko tę, a `SP3*` wszystkie znaki zaczynające się od SP3 (Twojego własnego gwiazdka nie obejmuje). Panel nie pika i nie pokazuje wtedy stacji, obiektów, ramek i biuletynów tego znaku, nie przyjmuje od niego depesz i mu nie odpowiada. Ramki trafiają nadal do dziennika i bazy, więc po odblokowaniu wracają. Blokada nie wpływa na Direwolfa ani na to, co słychać w eterze.

## Tryby pracy

Tryb wybiera się w Ustawieniach → „Tryb pracy i dostęp zdalny” (otwiera je też pole „Tryb pracy” na dolnym pasku) albo prawym przyciskiem na ikonie „Eterion APRS” i „Tryb pracy”. Wybór jest w jednym okienku i działa od razu po kliknięciu, bez ponownego uruchamiania programu. „Jako interfejs” pyta o dane serwera tylko za pierwszym razem albo gdy nie może się połączyć; żeby zmienić serwer, rozwiń je strzałką na belce tego trybu. Między „Lokalnie” i „Jako serwer” odbiór się nie przerywa, a po powrocie z interfejsu listy stacji i ramek zaczynają się puste i włączony beacon idzie po chwili.

Na pasku statusu na dole widać bieżący tryb, a pod nim: w trybie lokalnym i serwer port panelu i liczbę zdalnych okien (otwartych interfejsów z innych komputerów), w trybie interfejs serwer i stan połączenia. Kliknięcie otwiera wybór trybu.

- **Lokalnie**: program z radiem i strona na tym samym komputerze.
- **Jako serwer**: odbiera i nadaje w tle, nie otwiera strony. Strona jest nadal pod adresem http://127.0.0.1:8073/ na tym komputerze i tylko na nim; ponowne kliknięcie ikony „Eterion APRS” ją otworzy. Po przełączeniu okno zostaje otwarte; po starcie komputera się nie otwiera. Program wyłącza „Zamknij” z ikony przy zegarze.
- **Jako interfejs**: pokazuje panel z innego komputera przez SSH. Podaje się adres, port SSH, użytkownika i port panelu na serwerze (zwykle 8073); „Szukaj w sieci” pokazuje serwery z sieci lokalnej i po kliknięciu wpisuje wszystko poza użytkownikiem. Ten komputer nie używa wtedy swojego radia: beacon, depesze i ustawienia dotyczą serwera. Na górze strony widać, z którym komputerem jest połączenie. Krzyżyk okna zamyka samo okno, a „Zamknij” z ikony przy zegarze sam interfejs.

Na serwerze musi działać Eterion APRS (tryb lokalny lub serwer) i SSH. Logowanie jest kluczem albo hasłem. Hasła program nie zapisuje, więc po ponownym uruchomieniu zapyta o nie znowu, chyba że zaznaczysz „Załóż klucz”. Taki klucz jest w `~/.eterion/klucze/`, a na serwerze w `~/.ssh/authorized_keys` jako wiersz z dopiskiem `eterion` (klucze założone przed 0.29: `aprs-panel`); pozwala tylko połączyć się z portem panelu. Żeby go odwołać, usuń ten wiersz.

### Szukanie serwerów w sieci

Program w trybie „Jako serwer” (od wersji 0.56.0) odpowiada na pytanie wysłane przez „Szukaj w sieci” na port UDP 8073. Podaje tylko nazwę komputera, port SSH (z ustawień `sshd`) i port panelu, i tylko adresom z sieci prywatnych. Sam się nie ogłasza, a panel nadal jest dostępny wyłącznie przez SSH. Zapora na serwerze musi przepuszczać ten port, np. `sudo ufw allow 8073/udp`; zapora na komputerze szukającym może zatrzymać odpowiedzi. Innych podsieci i internetu szukanie nie obejmuje.

### Podgląd zdalnego sterowania

Gdy ktoś jest podłączony w trybie „Jako interfejs”, okno na serwerze (w trybie lokalnym i serwer) pokazuje pod górną belką pasek: kto, co ma otwarte i co ostatnio zrobił. „Historia” to 50 ostatnich czynności od uruchomienia programu. „Podążaj” sprawia, że okno na serwerze samo otwiera tę samą zakładkę, stację lub rozmowę i to samo miejsce na mapie. Podgląd wymaga wersji 0.27.0 na serwerze; nazwę komputera przysyła interfejs od tej samej wersji.

### Dostęp zdalny

Ustawienia → „Tryb pracy i dostęp zdalny”, część „Dostęp zdalny”, włącza stronę programu dla sieci lokalnej, po haśle, na osobnym porcie (domyślnie o jeden wyższym, zwykle 8074; „Przywróć domyślny” do niego wraca). Sieć lokalna i świat mają osobne pola „Port”: gdy router psuje w domu połączenia z przekierowanym portem, wpisz przy sieci lokalnej inny, np. 8076, i go nie przekierowuj; każdy port wpuszcza wtedy tylko ze swojej strony. Ten sam adres działa po http i https (własny certyfikat); bez https telefon nie poda stronie swojej pozycji. Program pokazuje adres do wpisania w telefonie. Domyślnie jest to wyłączone. „Włącz dostęp ze świata” wpuszcza także adresy z internetu (port trzeba przekierować na routerze); bez tego wchodzą tylko adresy z sieci prywatnych. Po pięciu błędnych hasłach trzeba odczekać minutę, a zmiana hasła wylogowuje wszystkie urządzenia. Zapisane hasło widać jako kropki, oczko je pokazuje (plik `dostep.json` trzyma je jawnie). „Używane porty” to spis portów z adresami; publiczny podaje serwis ipify.org. Ten sam adres otwarty na komputerze z programem przenosi na zwykłą stronę lokalną. Dźwięki gra sam telefon, według własnego wyboru w Ustawienia → Dźwięki (na początku depesze i biuletyny), dopóki strona jest na ekranie; po jej otwarciu trzeba raz dotknąć strony. Z telefonu nie da się zmienić trybu pracy, zaktualizować programu ani uruchomić komputera ponownie. Połączenie nie jest szyfrowane, więc z internetu używaj długiego, nigdzie indziej nieużywanego hasła; bezpieczniej jest przez VPN albo SSH.

### Podsłuch radia i ponowne uruchamianie

W trybie „Jako interfejs” na pasku statusu jest przycisk „Podsłuch”: to, co radio na serwerze odbiera, słychać na komputerze, przy którym siedzisz. Dźwięk idzie tym samym tunelem SSH (ok. 16 KB/s), a serwer nagrywa tylko wtedy, gdy ktoś słucha (najwyżej 3 osoby). Na serwerze nic nie jest odtwarzane ani nadawane. Potrzebne są `parec` na serwerze i `pacat` przy interfejsie (pakiet `pulseaudio-utils`), a bez PulseAudio `arecord` i `aplay` (`alsa-utils`). Serwer nagrywa domyślne wejście dźwięku.

Ustawienia → „Komputer z radiem” ma przyciski ponownego uruchomienia Direwolfa, programu i komputera, na którym działa program; w trybie „Jako interfejs” dotyczą serwera. Restart komputera działa, gdy Eterion APRS został uruchomiony z pulpitu zalogowanego użytkownika, bo wtedy system nie pyta o hasło. Wyłączania nie ma, bo zdalnie nie dałoby się go już włączyć. Obie rzeczy wymagają wersji 0.48.0 na serwerze, a podsłuch także przy interfejsie.

## Maile z depesz

W Ustawieniach można włączyć przekazywanie depesz do Ciebie na maila przez serwer SMTP: serwer, port, szyfrowanie (STARTTLS, SSL/TLS albo brak), login, hasło, adres nadawcy i odbiorcy. Odebrany obrazek przychodzi osobnym mailem „APRS: obrazek od …” z plikiem PNG w załączniku. Potwierdzeń program nie przekazuje, powtórki pomija, po błędzie nie ponawia (opis błędu widać pod przyciskiem „Wyślij próbną”). Hasło jest zapisane w pliku ustawień czytelnym tylko dla właściciela i nie jest odsyłane do przeglądarki.

## Dużo stacji na dużym obszarze

Przy dużym oddaleniu, gdy widać ponad 100 stacji, zamiast ikon i śladów mapa pokazuje kolorowe pola. Kolor mówi, ile stacji jest w polu, a opis kolorów stoi nad podziałką. Barwy są dobrane do kolorów mapy. Własna i wybrana stacja zostają widoczne, a po przybliżeniu wracają zwykłe ikony. Wyłącznik: Ustawienia → Mapa - opcje → „Agregacja punktów”.

## Mapa wektorowa

Ustawienia → Mapa - wygląd → „Wektorowa”: rysowana wprost na canvasie, bez Leafleta. Pokazuje miejscowości, drogi (z bliska też powiatowe) z numerami i nazwami ulic oraz granicę kraju (Polska z okolicami), z danych z paczki (napisy buduje `tools/mapa_napisy.py`), więc działa bez internetu. Mysz działa tak samo jak na pozostałych mapach. Zmiana z mapy wektorowej lub na nią nie wczytuje strony od nowa.

## Prosta mapa

W Ustawieniach „Mapa: Prosta, wbudowana”. Drogi do powiatowych, rzeki, jeziora, granice i miejscowości Polski i pogranicza. Jest w programie, nic nie trzeba pobierać.

## Aktualizacja

Ustawienia → O programie pokazuje, czy na GitHubie jest nowsza wersja. „Aktualizuj” pobiera paczkę, sprawdza jej sumę kontrolną, instaluje ją (system pyta o hasło) i uruchamia program ponownie; ustawienia i rozmowy zostają. Nic nie instaluje się samo, a sprawdzanie można wyłączyć. W trybie „Jako interfejs” aktualizuje się tylko ten komputer, nie serwer.

## Zamykanie i dziennik

Przyciski „Wyczyść” (nad listą ramek, w szczegółach stacji, nad listą rozmów i w rozmowie) kasują po drugim kliknięciu to, co pokazuje program. Dziennik na dysku zostaje. „Usuń z dysku” nad listą ramek usuwa wszystkie zapisane ramki z bazy i z dziennika i zmniejsza te pliki; ustawienia, rozmowy, stacje i ślady zostają.

Krzyżyk okna zamyka samo okno, a program działa dalej, w każdym trybie, i przypomina o tym powiadomieniem. Kończy go „Zamknij” pod prawym przyciskiem na ikonie przy zegarze, a w przeglądarce ✕ na górnej belce (dwa kliknięcia). Direwolf działa dalej. Po ponownym otwarciu listy ramek i stacji są puste; rozmowy zostają. Wszystko, co odebrano i nadano, jest w plikach `~/.eterion/dziennik/ramki-DATA.log`, a pojawienie się stacji w `stacje-DATA.log`. Program ich nie usuwa.

## Mapa z innego komputera

Mapę można też skopiować z innego komputera do `~/.eterion/mapa.pmtiles`.

## Polecenia

- `eterion` otwiera program we własnym oknie (F11 pełny ekran, F5 odśwież, Ctrl+Q zamknij). Bez bibliotek `python3-gi`, `gir1.2-gtk-3.0` i `gir1.2-webkit2-4.0` otwiera przeglądarkę. Działa jedna kopia: drugie uruchomienie pokazuje to samo okno.
- Dopóki program działa, przy zegarze jest jego ikona (z kopertą, gdy coś czeka na przeczytanie: czerwoną przy wiadomości, pomarańczową przy biuletynie): kliknięcie otwiera okno, prawy przycisk ma też „Otwórz w przeglądarce”, „Instrukcja PDF” (także po angielsku), „Zminimalizuj” (okno), „Zrestartuj” (program na tym komputerze) i „Zamknij”. Na pulpicie GNOME (Ubuntu) kliknięcie pokazuje to menu. `--bez-ikony` ją wyłącza.
- „Uruchamiaj Eteriona przy starcie systemu” jest w Ustawieniach, w sekcji „Tryb pracy i dostęp zdalny”.
- `eterion --bez-przegladarki` nie otwiera okna ani przeglądarki
- `eterion --samo-okno` otwiera tylko okno do działającego programu, `--pelny-ekran` od razu na cały ekran
- `eterion --tryb serwer` (albo `normalny` dla lokalnego, `interfejs`) uruchamia w tym trybie, bez zapamiętywania
- `eterion --wybierz-tryb` otwiera wybór trybu, zanim program połączy się z radiem
- `eterion --port 8074` zmienia port strony
- `eterion --pobierz-mape` pobiera mapę w terminalu

Ustawienia (także poczty), historia, mapa i dziennik są w katalogu `~/.eterion`. Przy pierwszym uruchomieniu program przenosi tam dane z `~/.config/aprs-panel`, `~/.local/share/aprs-panel` i dziennik z `~/aprs-panel`. W miejscu dwóch pierwszych katalogów zostają dowiązania do `~/.eterion`. Usunięcie programu: `sudo apt remove eterion`.

## Dawna nazwa

Do wersji 0.28 pakiet i polecenie nazywały się `aprs-panel`. Instalacja pakietu `eterion` usuwa stary pakiet, a dane w `~/.eterion` zostają. Stare polecenie `aprs-panel` nadal działa jako dowiązanie do `eterion`.
