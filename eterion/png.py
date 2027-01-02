"""Obrazki z rozmów jako pliki PNG, bez bibliotek spoza Pythona."""
import base64
import os
import re
import struct
import subprocess
import time
import zlib

def _chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)


def encode(image):
    """PNG w szarościach, punkt obrazka to jeden punkt pliku. Przy 2 stopniach (brak `levels`) bit na punkt, 1 = czarny; inaczej bajt, 0 = biały."""
    width, height, levels = image['w'], image['h'], image.get('levels', 2)
    data = bytearray(base64.b64decode(image['bits']))
    if levels == 2:
        data = [data[i >> 3] >> (7 - (i & 7)) & 1 for i in range(width * height)]
    rows = bytearray()
    for y in range(height):
        row = bytearray([0])  # bez filtra
        for value in data[y * width:(y + 1) * width]:
            row += bytearray([255 - value * 255 // (levels - 1)])
        rows += row
    header = struct.pack('>IIBBBBB', width, height, 8, 0, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + _chunk(b'IHDR', header) + _chunk(b'IDAT', zlib.compress(bytes(rows))) +
            _chunk(b'IEND', b''))


def downloads():
    """Katalog „Pobrane” tego użytkownika, a gdy go nie ma, katalog domowy."""
    try:
        path = subprocess.check_output(['xdg-user-dir', 'DOWNLOAD']).decode('utf-8', 'replace').strip()
    except (OSError, subprocess.CalledProcessError):
        path = ''
    return path if os.path.isdir(path) else os.path.expanduser('~')


def save(folder, peer, when, image):
    """Zapisuje pod nazwą z czasem i znakiem, nie nadpisując. Zwraca nazwę pliku."""
    os.makedirs(folder, exist_ok=True)
    # znak przyszedł z eteru, więc do nazwy idą tylko litery, cyfry i łącznik
    stem = '{}_{}'.format(time.strftime('%Y-%m-%d_%H-%M-%S', time.localtime(when)),
                          re.sub(r'[^A-Za-z0-9-]', '_', peer))
    data, number = encode(image), 1
    while True:
        name = stem + ('' if number == 1 else '-{}'.format(number)) + '.png'
        try:
            with open(os.path.join(folder, name), 'xb') as file:
                file.write(data)
            return name
        except FileExistsError:
            number += 1
