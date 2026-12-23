"""Proxy de solo lectura para el catálogo DMC público de GitHub Pages.
Solo admite dos nombres fijos. No reutiliza datos vencidos ante un fallo.
"""
import json
import threading
import time
from urllib.request import Request, urlopen

BASE = "https://ecastilloluengo.github.io/gridvision-piloto-publico/data/dmc/"
PREFIX = "/api/dmc-v14/"
FILES = {"indice.json": 12, "snapshot_v14.json": 25}
MAX_BYTES = 25 * 1024 * 1024
_cache = {}
_locks = {name: threading.Lock() for name in FILES}


def descargar(nombre):
    # Evitar una respuesta CDN antigua; la caché local acota la frecuencia.
    req = Request(BASE + nombre + "?gv=" + str(time.time_ns()), headers={
        "User-Agent": "GridVision-DMC-V14/1.0", "Cache-Control": "no-cache"
    })
    with urlopen(req, timeout=20) as r:
        if r.status != 200 or "html" in r.headers.get("Content-Type", "").lower():
            raise ValueError("Respuesta DMC no válida")
        raw = r.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Respuesta DMC demasiado grande")
    value = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(value, dict) or value.get("fuente") != "DMC":
        raise ValueError("Fuente DMC no válida")
    if nombre == "indice.json" and not isinstance(value.get("avisos"), list):
        raise ValueError("Índice DMC inválido")
    if nombre == "snapshot_v14.json" and (value.get("schema") != 1 or not isinstance(value.get("documentos"), dict)):
        raise ValueError("Snapshot DMC inválido")
    return raw


def obtener(nombre):
    if nombre not in FILES:
        raise ValueError("Recurso DMC no permitido")
    with _locks[nombre]:
        old = _cache.get(nombre)
        if old and time.monotonic() - old[0] < FILES[nombre]:
            return old[1]
        raw = descargar(nombre)
        _cache[nombre] = (time.monotonic(), raw)
        return raw


def handle(handler, path):
    if not path.startswith(PREFIX):
        return False
    name = path[len(PREFIX):]
    if name not in FILES:
        handler.send_error(404, "Recurso DMC no disponible")
        return True
    try:
        raw = obtener(name)
    except Exception:
        handler.send_error(503, "Publicacion DMC no disponible")
        return True
    handler.send_response(200)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(raw)))
    handler.end_headers()
    handler.wfile.write(raw)
    return True
