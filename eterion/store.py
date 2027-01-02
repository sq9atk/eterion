"""Historia ramek, stacji i śladów w SQLite."""
import json
import os
import sqlite3
import threading

FRAME_DAYS = 7


def group(frame):
    """Rodzaj ramki do filtrowania. Pozycja z pogodą to dla czytającego pogoda."""
    return 'pogoda' if 'weather' in frame else frame.get('kind', 'inne')


def _inside_word(text, at):
    """Czy miejsce `at` dzieli słowo, czyli po obu jego stronach stoi litera albo cyfra."""
    return 0 < at < len(text) and text[at - 1].isalnum() and text[at].isalnum()


def matches(text, pattern):
    """Czy w tekście jest wzorzec jako całe słowa: SR9WX pasuje do SR9WX-5, ale do SR9WXY dopiero SR9WX*.
    Gwiazdka to dowolny ciąg znaków, wielkość liter bez znaczenia."""
    text, at = text.lower(), 0
    parts = pattern.lower().split('*')
    for i, part in enumerate(parts):
        at = text.find(part, at)
        while part and at >= 0 and (i == 0 and _inside_word(text, at)
                                    or i == len(parts) - 1 and _inside_word(text, at + len(part))):
            at = text.find(part, at + 1)
        if at < 0:
            return False
        at += len(part)
    return True


def chat_key(peer, mine=None):
    """Klucz rozmowy (w bazie kolumna chats.peer): sam znak rozmówcy, a w rozmowie ze znaku beacona „ROZMÓWCA>BEACON”."""
    return peer + '>' + mine if mine else peer


def split_chat(chat):
    """(znak rozmówcy, mój znak beacona albo None dla znaku stacji)."""
    peer, _, mine = chat.partition('>')
    return peer, mine or None


class Store(object):
    def __init__(self, path):
        self.path = path
        if path != ':memory:':
            os.makedirs(os.path.dirname(path), exist_ok=True)
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript('''
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS frames(
                id INTEGER PRIMARY KEY, ts REAL, name TEXT, sender TEXT, data TEXT);
            CREATE INDEX IF NOT EXISTS frames_name ON frames(name, id);
            CREATE INDEX IF NOT EXISTS frames_ts ON frames(ts);
            CREATE TABLE IF NOT EXISTS stations(name TEXT PRIMARY KEY, ts REAL, data TEXT);
            CREATE TABLE IF NOT EXISTS track(name TEXT, ts REAL, lat REAL, lon REAL);
            CREATE INDEX IF NOT EXISTS track_name ON track(name, ts);
            CREATE TABLE IF NOT EXISTS messages(
                id INTEGER PRIMARY KEY AUTOINCREMENT, peer TEXT, dir TEXT, ts REAL, text TEXT, number TEXT,
                state TEXT, source TEXT, tries INTEGER DEFAULT 0, due REAL DEFAULT 0);
            CREATE INDEX IF NOT EXISTS messages_peer ON messages(peer, id);
            CREATE TABLE IF NOT EXISTS images(message_id INTEGER PRIMARY KEY, ref TEXT, data TEXT);
            CREATE TABLE IF NOT EXISTS mail(
                id INTEGER PRIMARY KEY, ts REAL, sender TEXT, addressee TEXT, text TEXT, number TEXT,
                line1 TEXT, line2 TEXT, state TEXT DEFAULT 'czeka', tries INTEGER DEFAULT 0, due REAL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS digis(name TEXT PRIMARY KEY, data TEXT);
            CREATE TABLE IF NOT EXISTS links(a TEXT, b TEXT, count INTEGER, ts REAL, PRIMARY KEY(a, b));
            CREATE TABLE IF NOT EXISTS bulletins(
                id INTEGER PRIMARY KEY, dir TEXT, sender TEXT, slot TEXT, text TEXT, path TEXT, source TEXT,
                ts REAL, every INTEGER, "left" INTEGER, due REAL, unread INTEGER DEFAULT 0, UNIQUE(dir, sender, slot));
            CREATE TABLE IF NOT EXISTS chats(peer TEXT PRIMARY KEY, path TEXT, seen INTEGER DEFAULT 0);
            CREATE TABLE IF NOT EXISTS composed(id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, sent REAL, data TEXT);
        ''')
        try:  # bazy sprzed 0.60 nie mają drogi depeszy
            self.db.execute('ALTER TABLE messages ADD COLUMN route TEXT')
        except sqlite3.OperationalError:
            pass
        try:  # bazy sprzed depesz na znaki beaconów; NULL to znak stacji
            self.db.execute('ALTER TABLE messages ADD COLUMN mine TEXT')
        except sqlite3.OperationalError:
            pass
        try:  # bazy sprzed wyboru „eter” / „net” dla rozmowy
            self.db.execute('ALTER TABLE chats ADD COLUMN ways TEXT')
        except sqlite3.OperationalError:
            pass
        self._split_chats()
        try:  # bazy sprzed 0.76 nie mają załącznika maila
            self.db.execute('ALTER TABLE mail ADD COLUMN file TEXT')
        except sqlite3.OperationalError:
            pass
        try:  # bazy sprzed 1.0.3 nie pamiętają nieprzeczytanych biuletynów
            self.db.execute('ALTER TABLE bulletins ADD COLUMN unread INTEGER DEFAULT 0')
        except sqlite3.OperationalError:
            pass
        try:  # bazy sprzed wyboru „eter” / „net” dla biuletynu; NULL to obie drogi
            self.db.execute('ALTER TABLE bulletins ADD COLUMN ways TEXT')
        except sqlite3.OperationalError:
            pass

    def _split_chats(self):
        """Rozmowy sprzed podziału na moje znaki: depesze na beacony dostają własne rozmowy."""
        added = self.db.execute(
            "INSERT OR IGNORE INTO chats(peer, path, ways, seen) SELECT DISTINCT m.peer || '>' || m.mine, c.path, c.ways, "
            'c.seen FROM messages m JOIN chats c ON c.peer=m.peer WHERE m.mine IS NOT NULL').rowcount
        if added > 0:  # rozmowa ze znakiem stacji, w której były tylko te depesze, zostałaby pusta
            self.db.execute('DELETE FROM chats WHERE peer IN (SELECT peer FROM messages WHERE mine IS NOT NULL) '
                            'AND peer NOT IN (SELECT peer FROM messages WHERE mine IS NULL)')
        self.db.commit()

    def clear_heard(self):
        """Czyści listy ramek i stacji. Rozmowy, biuletyny i przekaźniki zostają."""
        with self.lock:
            for table in ('frames', 'stations', 'track'):
                self.db.execute('DELETE FROM ' + table)
            self.db.commit()

    def clear_frames_before(self, before):
        with self.lock:
            self.db.execute('DELETE FROM frames WHERE ts<?', (before,))
            self.db.commit()

    def _size(self):
        return sum(os.path.getsize(p) for p in (self.path, self.path + '-wal') if os.path.exists(p))

    def wipe_frames(self):
        """Usuwa wszystkie ramki i zmniejsza plik bazy. Zwraca, ile bajtów ubyło.

        VACUUM przepisuje bazę na nowo, więc potrzebuje tyle wolnego miejsca, ile zajmuje cała reszta (bez ramek)."""
        with self.lock:
            self.db.commit()
            before = self._size()
            self.db.execute('DELETE FROM frames')
            self.db.commit()
            self.db.execute('VACUUM')
            self.db.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchall()
            return max(0, before - self._size())

    def clear_stations(self):
        with self.lock:
            for table in ('stations', 'track'):
                self.db.execute('DELETE FROM ' + table)
            self.db.commit()

    def clear_frames(self, name=None):
        with self.lock:
            if name is None:
                self.db.execute('DELETE FROM frames')
            else:
                self.db.execute('DELETE FROM frames WHERE name=?', (name,))
            self.db.commit()

    def composed(self):
        """Zapisane ramki kreatora, ostatnio ruszane na górze."""
        with self.lock:
            rows = self.db.execute('SELECT id, sent, data FROM composed ORDER BY ts DESC, id DESC LIMIT 200').fetchall()
        return [{'id': r[0], 'sent': r[1], 'fields': json.loads(r[2])} for r in rows]

    def save_composed(self, row_id, fields, ts, sent=None):
        """Nowy wiersz albo nadpisanie `row_id`. Sam zapis nie kasuje czasu ostatniego nadania."""
        data = json.dumps(fields, ensure_ascii=False)
        with self.lock:
            done = row_id is not None and self.db.execute(
                'UPDATE composed SET ts=?, sent=coalesce(?, sent), data=? WHERE id=?', (ts, sent, data, row_id)).rowcount
            if not done:
                row_id = self.db.execute('INSERT INTO composed(ts, sent, data) VALUES(?,?,?)', (ts, sent, data)).lastrowid
            self.db.commit()
        return row_id

    def drop_composed(self, row_id):
        with self.lock:
            self.db.execute('DELETE FROM composed WHERE id=?', (row_id,))
            self.db.commit()

    def add_frame(self, row):
        with self.lock:
            cur = self.db.execute('INSERT INTO frames(ts, name, sender, data) VALUES(?,?,?,?)', (
                row['ts'], row['name'], row['sender'], json.dumps(row)))
            return cur.lastrowid

    def drop_frame(self, frame_id):
        with self.lock:
            self.db.execute('DELETE FROM frames WHERE id=?', (frame_id,))

    def save_station(self, station):
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO stations VALUES(?,?,?)', (
                station['name'], station['ts'], json.dumps(station)))

    def add_track(self, name, ts, lat, lon):
        with self.lock:
            self.db.execute('INSERT INTO track VALUES(?,?,?,?)', (name, ts, lat, lon))

    def _rows(self, sql, args):
        with self.lock:
            return self.db.execute(sql, args).fetchall()

    def stations(self, since):
        return [json.loads(r[0]) for r in self._rows('SELECT data FROM stations WHERE ts>=?', (since,))]

    def frames(self, limit, name=None):
        """Od najnowszych."""
        sql, args = 'SELECT id, data FROM frames', ()
        if name is not None:
            sql, args = sql + ' WHERE name=?', (name,)
        rows = self._rows(sql + ' ORDER BY id DESC LIMIT ?', args + (limit,))
        return [dict(json.loads(data), id=i) for i, data in rows]

    def frame_at(self, name, ts):
        """Ramka stacji najbliższa chwili `ts` (punkt śladu), o ile jeszcze jest."""
        rows = self._rows('SELECT id, data FROM frames WHERE name=? AND ts BETWEEN ? AND ? ORDER BY ABS(ts-?) LIMIT 1',
                          (name, ts - 2, ts + 2, ts))
        return [dict(json.loads(data), id=i) for i, data in rows]

    def reports(self, name, key, since, gap=300):
        """Raporty stacji („weather” albo „telemetry”) od najnowszych, co najmniej `gap` sekund od siebie: ta sama ramka wraca z radia i z sieci."""
        out = []
        for ts, data in self._rows("""SELECT ts, data FROM frames WHERE name=? AND ts>=? AND data LIKE ?
                                      ORDER BY id DESC""", (name, since, '%"{}":%'.format(key))):
            if not out or out[-1][0] - ts >= gap:
                out.append([ts, json.loads(data)[key]])
        return out

    def frames_between(self, since, until):
        """Od najstarszych."""
        return [json.loads(r[0]) for r in self._rows(
            'SELECT data FROM frames WHERE ts>=? AND ts<=? ORDER BY id', (since, until))]

    def frames_since(self, since):
        """Od najstarszych."""
        return [json.loads(r[0]) for r in self._rows('SELECT data FROM frames WHERE ts>=? ORDER BY id', (since,))]

    def older_frames(self, before, hidden=(), limit=200, scan=3000, skip=None, text='', since=0):
        """Ramki starsze niż `before`, nie sprzed chwili `since`, z tekstem `text`, bez ukrytych źródeł i rodzajów. Drugi wynik: skąd czytać dalej, None na końcu.

        Jedno wywołanie przegląda najwyżej `scan` ramek, żeby rzadki rodzaj nie zatrzymał programu na długo.
        """
        out = []
        while scan > 0:
            rows = self._rows('SELECT id, data FROM frames WHERE id<? AND ts>=? ORDER BY id DESC LIMIT ?',
                              (before, since, limit))
            for i, data in rows:
                before = i
                frame = json.loads(data)
                if frame.get('source') in hidden or group(frame) in hidden or skip and skip(frame):
                    continue
                if text and not matches(frame.get('raw', ''), text):
                    continue
                out.append(dict(frame, id=i))
                if len(out) == limit:
                    return out, before
            if len(rows) < limit:
                return out, None
            scan -= limit
        return out, before

    def tracks_since(self, since):
        return self._rows('SELECT name, ts, lat, lon FROM track WHERE ts>=? ORDER BY name, ts', (since,))

    def track(self, name, since):
        return self._rows('SELECT ts, lat, lon FROM track WHERE name=? AND ts>=? ORDER BY ts', (name, since))

    # --- rozmowy ---

    COLUMNS = ('id', 'peer', 'dir', 'ts', 'text', 'number', 'state', 'source', 'tries', 'due', 'route', 'mine')

    def _messages(self, where, args):
        rows = self._rows('SELECT {}, (SELECT data FROM images WHERE message_id=messages.id) FROM messages {}'.format(
            ', '.join(self.COLUMNS), where), args)
        out = [dict(zip(self.COLUMNS, r)) for r in rows]
        for row, r in zip(out, rows):
            if r[-1]:  # interfejsowi wystarczy wygląd i postęp
                image = json.loads(r[-1])
                if 'kind' in image:  # skompresowana długa wiadomość
                    row['packed'] = {'left': image['left'], 'count': len(image['parts']), 'long': image['long'], 'rounds': image.get('rounds', 0)}
                    continue
                row['image'] = {'w': image['w'], 'h': image['h'], 'bits': image['bits'], 'levels': image.get('levels', 2),
                                'left': image['left'], 'count': len(image['parts']), 'long': image.get('long', 0), 'rounds': image.get('rounds', 0),
                                'codec': image['codec'], 'part': max(len(p or '') for p in image['parts'])}
        return out

    def message(self, message_id):
        rows = self._messages('WHERE id=?', (message_id,))
        return rows[0] if rows else None

    def messages(self, chat, limit=200):
        return self._messages('WHERE peer=? AND mine IS ? ORDER BY id DESC LIMIT ?', split_chat(chat) + (limit,))[::-1]

    def pending(self, states):
        return self._messages('WHERE dir=\'out\' AND state IN ({}) ORDER BY id'.format(
            ','.join('?' * len(states))), tuple(states))

    def add_message(self, peer, direction, ts, text, number, state, source, route=None, mine=None):
        with self.lock:
            self.db.execute('INSERT OR IGNORE INTO chats(peer) VALUES(?)', (chat_key(peer, mine),))
            cur = self.db.execute(
                'INSERT INTO messages(peer, dir, ts, text, number, state, source, route, mine) VALUES(?,?,?,?,?,?,?,?,?)',
                (peer, direction, ts, text, number, state, source, route, mine))
            self.db.commit()
        return self.message(cur.lastrowid)

    def update_message(self, message_id, **values):
        keys = sorted(values)
        with self.lock:
            self.db.execute('UPDATE messages SET {} WHERE id=?'.format(', '.join(k + '=?' for k in keys)),
                            [values[k] for k in keys] + [message_id])
            self.db.commit()
        return self.message(message_id)

    def image(self, message_id):
        rows = self._rows('SELECT data FROM images WHERE message_id=?', (message_id,))
        return json.loads(rows[0][0]) if rows else None

    def save_image(self, message_id, image):
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO images VALUES(?,?,?)', (message_id, image['ref'], json.dumps(image)))
            self.db.commit()

    def find_image(self, peer, direction, ref, mine=None):
        """Najnowszy obrazek o tym numerze w rozmowie z `peer` (`mine`: ze znaku beacona): (wiadomość, obrazek) albo (None, None)."""
        rows = self._messages('WHERE peer=? AND mine IS ? AND dir=? AND id IN (SELECT message_id FROM images WHERE ref=?) '
                              'ORDER BY id DESC LIMIT 1', (peer, mine, direction, ref))
        return (rows[0], self.image(rows[0]['id'])) if rows else (None, None)

    def active_images(self, states):
        rows = self._messages('WHERE state IN ({}) AND id IN (SELECT message_id FROM images) ORDER BY id'.format(
            ','.join('?' * len(states))), tuple(states))
        return [(row, self.image(row['id'])) for row in rows]

    def seen_message(self, chat, text, number, since):
        """Id ostatniej takiej samej odebranej depeszy tej rozmowy albo None."""
        rows = self._rows("SELECT MAX(id) FROM messages WHERE peer=? AND mine IS ? AND dir='in' AND text=? AND number IS ? "
                          'AND ts>=?', split_chat(chat) + (text, number, since))
        return rows[0][0]

    def next_number(self):
        """Kolejny numer 1-99999, ciągły także po ponownym uruchomieniu."""
        last = self._rows("SELECT seq FROM sqlite_sequence WHERE name='messages'", ())
        return last[0][0] % 99999 + 1 if last else 1

    def chat(self, chat):
        peer, mine = split_chat(chat)
        return (self.chats(chat) or [{'id': chat, 'peer': peer, 'mine': mine, 'path': None, 'ways': None,
                                      'unread': 0, 'last': None}])[0]

    def chats(self, chat=None):
        out = []
        for key, path, ways, seen in self._rows(
                'SELECT peer, path, ways, seen FROM chats' + (' WHERE peer=?' if chat else ''), (chat,) if chat else ()):
            peer, mine = split_chat(key)
            last = self._messages('WHERE peer=? AND mine IS ? ORDER BY id DESC LIMIT 1', (peer, mine))
            unread = self._rows("SELECT COUNT(*) FROM messages WHERE peer=? AND mine IS ? AND dir='in' AND id>?", (peer, mine, seen))
            out.append({'id': key, 'peer': peer, 'mine': mine, 'path': path, 'ways': ways, 'unread': unread[0][0],
                        'last': last[0] if last else None, 'sending': self._sending(key)})
        return out

    def _sending(self, chat):
        """Nasze depesze i obrazki, które jeszcze idą: do pioruna na zakładce."""
        out = []
        for row in self._messages("WHERE peer=? AND mine IS ? AND dir='out' AND state IN ('czeka', 'przekazano', 'nadano', "
                                  "'zapowiedz', 'wysylanie') ORDER BY id", split_chat(chat)):
            image = row.get('image') or row.get('packed')
            out.append({'state': row['state'], 'tries': row['tries'], 'packed': 'packed' in row,
                        'left': image and image['left'], 'count': image and image['count']})
        return out

    def drop_empty_images(self):
        """Depesze obrazka bez obrazka (program padł w trakcie wysyłania): wisiałyby jako „wysyłane” bez końca."""
        with self.lock:
            self.db.execute("DELETE FROM messages WHERE dir='out' AND state IN ('zapowiedz', 'wysylanie') "
                            "AND id NOT IN (SELECT message_id FROM images)")
            self.db.commit()

    def set_chat(self, peer, path, ways=None):
        with self.lock:
            self.db.execute('INSERT OR IGNORE INTO chats(peer) VALUES(?)', (peer,))
            self.db.execute('UPDATE chats SET path=?, ways=? WHERE peer=?', (path, ways, peer))
            self.db.commit()

    def read_chat(self, chat):
        with self.lock:
            self.db.execute('UPDATE chats SET seen=(SELECT COALESCE(MAX(id), 0) FROM messages WHERE peer=? AND mine IS ?) '
                            'WHERE peer=?', split_chat(chat) + (chat,))
            self.db.commit()

    def delete_message(self, message_id):
        with self.lock:
            self.db.execute('DELETE FROM images WHERE message_id=?', (message_id,))
            self.db.execute('DELETE FROM messages WHERE id=?', (message_id,))
            self.db.commit()

    def _wipe(self, chat):
        where = split_chat(chat)
        self.db.execute('DELETE FROM images WHERE message_id IN (SELECT id FROM messages WHERE peer=? AND mine IS ?)', where)
        self.db.execute('DELETE FROM messages WHERE peer=? AND mine IS ?', where)

    def clear_chat(self, chat):
        """Kasuje wiadomości, a rozmowa i jej ścieżka zostają."""
        with self.lock:
            self._wipe(chat)
            self.db.execute('UPDATE chats SET seen=0 WHERE peer=?', (chat,))
            self.db.commit()

    def delete_chat(self, chat):
        with self.lock:
            self._wipe(chat)
            self.db.execute('DELETE FROM chats WHERE peer=?', (chat,))
            self.db.commit()

    # --- przekaźniki ---

    def load_digis(self):
        known = dict((n, json.loads(d)) for n, d in self._rows('SELECT name, data FROM digis', ()))
        return known, dict(((a, b), (n, ts)) for a, b, n, ts in self._rows('SELECT a, b, count, ts FROM links', ()))

    def save_digi(self, digi):
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO digis VALUES(?,?)', (digi['name'], json.dumps(digi)))

    def save_link(self, a, b, count, ts):
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO links VALUES(?,?,?,?)', (a, b, count, ts))

    def frames_oldest_first(self, limit):
        rows = self._rows('SELECT data FROM frames ORDER BY id DESC LIMIT ?', (limit,))
        return [json.loads(r[0]) for r in reversed(rows)]

    # --- biuletyny ---

    BULLETIN = ('id', 'dir', 'sender', 'slot', 'text', 'path', 'source', 'ts', 'every', 'left', 'due', 'unread', 'ways')

    def _bulletins(self, where, args):
        columns = ', '.join('"{}"'.format(c) for c in self.BULLETIN)
        return [dict(zip(self.BULLETIN, r))
                for r in self._rows('SELECT {} FROM bulletins {}'.format(columns, where), args)]

    def bulletins(self):
        return self._bulletins('ORDER BY ts DESC LIMIT 100', ())

    def bulletin(self, bulletin_id):
        rows = self._bulletins('WHERE id=?', (bulletin_id,))
        return rows[0] if rows else None

    def received_bulletin(self, sender, slot):
        rows = self._bulletins("WHERE dir='in' AND sender=? AND slot=?", (sender, slot))
        return rows[0] if rows else None

    def delete_bulletin(self, bulletin_id):
        with self.lock:
            self.db.execute('DELETE FROM bulletins WHERE id=?', (bulletin_id,))
            self.db.commit()

    def bulletins_due(self, now):
        return self._bulletins('WHERE "left">0 AND due<=? ORDER BY due', (now,))

    def add_bulletin(self, direction, sender, slot, text, path, source, ts, every=0, left=0, due=0, unread=0, ways=None):
        """Nowa treść z tym samym numerem zastępuje poprzednią."""
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO bulletins(dir, sender, slot, text, path, source, ts, every, "left", '
                            'due, unread, ways) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                            (direction, sender, slot, text, path, source, ts, every, left, due, unread, ways))
            self.db.commit()

    def read_bulletins(self):
        with self.lock:
            self.db.execute('UPDATE bulletins SET unread=0 WHERE unread')
            self.db.commit()

    def unread(self):
        """Ile nieprzeczytanych wiadomości i biuletynów (sygnał na ikonie przy zegarze)."""
        messages = self._rows("SELECT COUNT(*) FROM chats JOIN messages ON chats.peer=messages.peer || "
                              "COALESCE('>' || messages.mine, '') AND messages.id>chats.seen WHERE messages.dir='in'", ())
        bulletins = self._rows('SELECT COUNT(*) FROM bulletins WHERE unread', ())
        return {'wiadomosci': messages[0][0], 'biuletyny': bulletins[0][0]}

    def update_bulletin(self, bulletin_id, left, due, ts=None):
        with self.lock:
            self.db.execute('UPDATE bulletins SET "left"=?, due=?, ts=COALESCE(?, ts) WHERE id=? AND dir=\'out\'',
                            (left, due, ts, bulletin_id))
            self.db.commit()

    # --- maile ---

    def add_mail(self, ts, sender, addressee, text, number, line1, line2, since, file=None):
        """Zwraca False, gdy ta sama wiadomość przyszła już po `since`."""
        with self.lock:
            if self.db.execute('SELECT 1 FROM mail WHERE sender=? AND addressee=? AND text=? AND number IS ? AND ts>=?',
                               (sender, addressee, text, number, since)).fetchone():
                return False
            self.db.execute('INSERT INTO mail(ts, sender, addressee, text, number, line1, line2, file) '
                            'VALUES(?,?,?,?,?,?,?,?)', (ts, sender, addressee, text, number, line1, line2, file))
            self.db.commit()
        return True

    def mail_next(self):
        rows = self._rows("SELECT id, ts, sender, text, line1, line2, file FROM mail WHERE state='czeka' "
                          "ORDER BY id LIMIT 1", ())
        return dict(zip(('id', 'ts', 'sender', 'text', 'line1', 'line2', 'file'), rows[0])) if rows else None

    def mail_waiting(self):
        return self._rows("SELECT COUNT(*) FROM mail WHERE state='czeka'", ())[0][0]

    def mail_last(self):
        return self._rows("SELECT MAX(due) FROM mail WHERE state='wyslano'", ())[0][0]

    def update_mail(self, mail_id, state, due):
        with self.lock:
            self.db.execute('UPDATE mail SET state=?, due=? WHERE id=?', (state, due, mail_id))
            self.db.commit()

    def commit(self):
        with self.lock:
            try:
                self.db.commit()
            except sqlite3.Error:
                self.db.rollback()  # niezapisane i tak przepadło, a otwarta transakcja blokowałaby następne
                raise

    def purge(self, now, station_since):
        with self.lock:
            self.db.execute('DELETE FROM frames WHERE ts<?', (now - FRAME_DAYS * 86400,))
            self.db.execute("DELETE FROM mail WHERE ts<? AND state!='czeka'", (now - FRAME_DAYS * 86400,))
            self.db.execute('DELETE FROM bulletins WHERE ts<? AND "left"=0', (now - FRAME_DAYS * 86400,))
            self.db.execute('DELETE FROM stations WHERE ts<?', (station_since,))
            self.db.execute('DELETE FROM track WHERE ts<?', (station_since,))
            self.db.commit()

    def close(self):
        with self.lock:
            self.db.commit()
            self.db.close()
