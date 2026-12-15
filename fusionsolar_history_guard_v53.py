"""Opt-in single historical diagnostic, using existing production session only."""
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import urllib.request

from fusionsolar_history_probe_v53 import TARGETS, probe

PREFIX = 'FUSION_HISTORY_PILOT_V53 '


def emit(result):
    print(PREFIX + json.dumps(result, ensure_ascii=True, sort_keys=True), flush=True)


def config(env, now):
    target = env.get('FUSIONSOLAR_HISTORY_PILOT_TARGET', '')
    if target not in TARGETS:
        return None
    try:
        until = int(env.get('FUSIONSOLAR_HISTORY_PILOT_UNTIL', '0'))
    except (ValueError, TypeError):
        return None
    if not now < until <= now + 1800:
        return None
    return target, until


def has_device(cache, target):
    plant = cache.get(target, {})
    return any(str(i.get('devId')) == TARGETS[target] and bool(i.get('datos'))
               for i in plant.get('inversores', []) if isinstance(i, dict))


def attempt(ns, target, until, marker, clock=time.time, call=probe):
    """Return None when prerequisites are not met; no login, no wait for locks."""
    now = clock()
    if now >= until:
        return {'central': target, 'estado': 'VENTANA_EXPIRADA'}
    santa = target == 'santa-berta'
    client = ns['cliente_santa'] if santa else None
    lock = client.lock if santa else ns['fusionsolar_cache_lock']
    if not lock.acquire(blocking=False):
        return None
    try:
        now = clock()
        if now >= until:
            return {'central': target, 'estado': 'VENTANA_EXPIRADA'}
        if santa:
            age = now - client.cache_time
            if (client.last_error or now < client.retry_after or
                    now < client.meter_gap_until or now - (client.alarm_next - 900) < 90 or
                    (client.alarms_enabled and client.alarm_next <= now + 60) or
                    (client.meters_enabled and any(x <= now + 60 for x in client.meter_next.values()))):
                return None
            cache, token, expiry, opener = client.cache, client.token, client.token_expiry, client.opener
        else:
            age = now - ns['fusionsolar_cache_time']
            if now < ns['fusionsolar_northbound_blocked_until']:
                return None
            cache, token, expiry = ns['fusionsolar_cache'], ns['fusionsolar_token'], ns['fusionsolar_token_expiry']
            opener = urllib.request.urlopen
        if not 100 <= age <= 170 or not token or expiry <= now + 60 or not has_device(cache, target):
            return None
        # Claim before sending; no retry even on timeout. Marker survives process restart
        # only if the same temporary filesystem survives.
        try:
            fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            os.close(fd)
        except FileExistsError:
            return {'central': target, 'estado': 'PILOTO_YA_INTENTADO'}
        except OSError:
            return {'central': target, 'estado': 'SIN_MARCADOR_SEGURO'}
        return call(target, token, opener, now=now)
    finally:
        lock.release()


def start_pilot(ns):
    setting = config(os.environ, time.time())
    if setting is None:
        return
    target, until = setting
    marker = Path(tempfile.gettempdir()) / ('gv-fusion-history-v53-' + target + '-' + str(until) + '.once')
    def worker():
        emit({'central': target, 'estado': 'ESPERANDO_SESION_Y_CACHE_VIGENTES'})
        while time.time() < until:
            try:
                result = attempt(ns, target, until, marker)
            except Exception as exc:
                emit({'central': target, 'estado': 'ERROR_GUARDIA', 'tipo': type(exc).__name__})
                return
            if result is not None:
                emit(result)
                return
            time.sleep(5)
        emit({'central': target, 'estado': 'SIN_VENTANA_SEGURA'})
    threading.Thread(target=worker, name='fusion-history-pilot-v53', daemon=True).start()
