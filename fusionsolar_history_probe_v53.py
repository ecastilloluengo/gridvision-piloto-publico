"""Read-only historical pilot. Requires the caller's existing session and lock.
No login, automatic scheduler, HTTP route or retries are defined here.
"""
import json
import math
import time
import urllib.error
import urllib.request

URL = 'https://la5.fusionsolar.huawei.com/thirdData/getDevHistoryKpi'
TARGETS = {'techo': '1000000036085062', 'santa-berta': '1000000060210344'}


def summarize(body, device, start, end):
    if not isinstance(body, dict):
        return {'estado': 'RESPUESTA_INVALIDA'}
    if body.get('success') is not True:
        code = str(body.get('failCode', ''))
        return {'estado': 'RECHAZADO', 'codigo': code if code.isascii() and code.isdecimal() and len(code) <= 8 else 'NO_INFORMADO'}
    rows = body.get('data')
    if not isinstance(rows, list):
        return {'estado': 'FORMATO_NO_RECONOCIDO'}
    valid, rejected, duplicates = {}, 0, 0
    for row in rows:
        if not isinstance(row, dict) or str(row.get('devId')) != device:
            rejected += 1
            continue
        t, values = row.get('collectTime'), row.get('dataItemMap')
        if type(t) is not int or not start <= t <= end or not isinstance(values, dict):
            rejected += 1
            continue
        if t in valid:
            duplicates += 1
            continue
        valid[t] = values
    fields = {}
    for values in valid.values():
        for key, value in values.items():
            if isinstance(key, str) and key.isascii() and key.replace('_', '').isalnum() and len(key) <= 64:
                c = fields.setdefault(key, {'presentes': 0, 'numericos': 0})
                c['presentes'] += 1
                if type(value) in (int, float) and math.isfinite(value):
                    c['numericos'] += 1
    times = sorted(valid)
    return {'estado': 'DATOS_RECIBIDOS' if valid else 'SIN_DATOS_VALIDOS',
            'registros': len(valid), 'rechazados': rejected, 'duplicados': duplicates,
            'primer_ms': times[0] if times else None, 'ultimo_ms': times[-1] if times else None,
            'intervalos_segundos': sorted(set((b-a)/1000 for a,b in zip(times,times[1:]))),
            'variables': dict(sorted(fields.items()))}


def probe(plant, token, opener, now=None):
    """Explicit single read; caller must check token expiry, quota and acquire the shared lock."""
    if plant not in TARGETS:
        raise ValueError('Central no autorizada para piloto')
    if not isinstance(token, str) or not token.strip():
        return {'estado': 'SIN_SESION_VIGENTE'}
    now = time.time() if now is None else now
    # One completed hour, with 10 minutes of lag to avoid incomplete recent samples.
    end = (int(now)//300*300 - 600)*1000
    start = end - 3600000
    device = TARGETS[plant]
    payload = {'devIds': device, 'devTypeId': 1, 'startTime': start, 'endTime': end}
    req = urllib.request.Request(URL, data=json.dumps(payload).encode('utf-8'), method='POST',
                                 headers={'Content-Type': 'application/json', 'XSRF-TOKEN': token})
    try:
        with opener(req, timeout=12) as response:
            raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            result = {'estado': 'RESPUESTA_EXCESIVA'}
        else:
            result = summarize(json.loads(raw), device, start, end)
    except urllib.error.HTTPError as exc:
        result = {'estado': 'ERROR_HTTP', 'codigo': exc.code}
    except Exception as exc:
        # Never emit raw exception, token, credentials or response body.
        result = {'estado': 'ERROR_CONSULTA', 'tipo': type(exc).__name__}
    return {'central': plant, 'inicio_ms': start, 'fin_ms': end, **result}
