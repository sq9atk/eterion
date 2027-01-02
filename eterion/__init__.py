import os

VERSION = '1.9.2'


def _kompilacja():
    """Numer ostatniej budowy paczki; zwiększa go tools/deb.sh. Nieznany: 0."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'kompilacja.txt')) as f:
            return int(f.read())
    except (OSError, ValueError):
        return 0


BUILD = _kompilacja()
# Nagłówek Server panelu. Serwer przedstawia się nadal starą nazwą, bo interfejs sprzed 0.29 innej nie przyjmie.
SERVER_NAMES = ('aprs-panel/', 'eterion/')
