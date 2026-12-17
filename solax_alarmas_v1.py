"""Alarmas activas de Lo Aguirre. Solo lectura; cache RAM, sin historicos."""
import os
import threading
import time
from datetime import datetime

PATH = '/openapi/v2/alarm/page_alarm_info'
PLANT = '1961131554990223361'
DEVICES = {'X3G060L3S08001': 'INV 60 kW', 'X3G040L2489001': 'INV 40 kW',
           'X3G050L2487001': 'INV 50 kW'}
POLL_SECONDS = 60
MAX_AGE_SECONDS = 180


def normalize(doc, now_ms):
    """El total es de toda la planta; mostramos solamente la primera pagina."""
    if doc.get('code') != 10000 or not isinstance(doc.get('result'), dict):
        raise ValueError('Respuesta de alarmas no valida')
    result = doc['result']
    total, records = result.get('total'), result.get('records')
    if type(total) is not int or total < 0 or not isinstance(records, list):
        raise ValueError('Conteo de alarmas no valido')
    if result.get('plantId') is not None and str(result['plantId']) != PLANT:
        raise ValueError('Planta inesperada')
    if result.get('current') is not None and result['current'] != 1:
        raise ValueError('Pagina inesperada')
    if (total == 0 and records) or (total > 0 and not records) or len(records) > total:
        raise ValueError('Contenido de alarmas inconsistente')
    sample = []
    for item in records:
        if not isinstance(item, dict) or str(item.get('alarmState')) != '1':
            raise ValueError('Estado de alarma no valido')
        name, code, start = item.get('alarmName'), item.get('errorCode'), item.get('alarmStartTime')
        if not isinstance(name, str) or not name.strip() or not isinstance(code, (str, int)) or not str(code).strip():
            raise ValueError('Identificacion de alarma no valida')
        if not isinstance(start, str):
            raise ValueError('Inicio de alarma no valido')
        datetime.fromisoformat(start.replace('Z', '+00:00'))
        sample.append({'nombre': name.strip()[:160], 'codigo': str(code)[:40],
                       'equipo': DEVICES.get(item.get('deviceSn'), 'Equipo de planta'),
                       'inicio': start[:40]})
    sample.sort(key=lambda x: (x['equipo'], x['codigo'], x['inicio'], x['nombre']))
    return {'verificadas': True, 'cantidad': total, 'muestra': sample,
            'consulta_ms': now_ms, 'muestra_completa': len(sample) == total}


def unavailable():
    return {'verificadas': False, 'cantidad': None, 'muestra': [], 'consulta_ms': None,
            'muestra_completa': False}


class AlarmMonitor:
    def __init__(self, clock=time.time, monotonic=time.monotonic):
        self.clock, self.monotonic = clock, monotonic
        self.lock = threading.Lock()
        self.last_attempt = -float('inf')
        self.running = False
        self.last = unavailable()

    def _refresh(self, client_factory):
        try:
            client = client_factory()
            doc = client.query(PATH, {'plantId': PLANT, 'businessType': 1,
                                      'alarmState': 1, 'pageNo': 1})
            data = normalize(doc, int(self.clock() * 1000))
        except Exception:
            data = unavailable()
        with self.lock:
            self.last = data
            self.running = False

    def snapshot(self, client_factory, enabled):
        if not enabled:
            return unavailable()
        with self.lock:
            now = self.monotonic()
            launch = not self.running and now - self.last_attempt >= POLL_SECONDS
            if launch:
                self.running = True
                self.last_attempt = now
            data = self.last
            stamp = data['consulta_ms']
            if stamp is None or not 0 <= self.clock()*1000 - stamp < MAX_AGE_SECONDS*1000:
                data = unavailable()
        if launch:
            try:
                threading.Thread(target=self._refresh, args=(client_factory,), daemon=True).start()
            except Exception:
                with self.lock:
                    self.running = False
                    self.last = unavailable()
                return unavailable()
        return data


monitor = AlarmMonitor()


def alarmas_activas():
    # No iniciar consultas ni crear archivos en importacion.
    enabled = (os.environ.get('SOLAX_ALARMAS_ENABLED') == '1'
               and os.environ.get('SOLAX_DEV_ENABLED') == '1')
    from solax_routes_v52 import developer
    return monitor.snapshot(developer, enabled)
