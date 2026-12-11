"""Segunda cuenta Northbound. No comparte token, cache ni bloqueo con la anterior."""
import json
import copy
import math
import http.cookiejar
import os
import threading
import time
import urllib.request

BASE = 'https://la5.fusionsolar.huawei.com'
CACHE_SECONDS = 315
PLANTAS = {
    'santa-leonides': ('Santa Leónides', 'NE=60164200', 'FUSIONSOLAR_NEW_SANTA_LEONIDES_DEV_IDS'),
    'santa-berta': ('Santa Berta', 'NE=60210340', 'FUSIONSOLAR_NEW_SANTA_BERTA_DEV_IDS'),
}

MEDIDORES = {
    'santa-leonides': (1000000060164242, 47),
    'santa-berta': (1000000063095136, 17),
}
MEDIDOR_INTERVALO = 900
MEDIDOR_VIGENCIA = 1200

class SantaError(RuntimeError):
    pass

class ClienteSanta:
    def __init__(self, env=None, opener=None, clock=None, alarms_enabled=False, meters_enabled=False):
        self.env = os.environ if env is None else env
        self.cookies = http.cookiejar.CookieJar()
        self.opener = opener or urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.cookies)).open
        self.clock = clock or time.time
        self.lock = threading.Lock()
        self.token = None
        self.token_expiry = 0
        self.retry_after = 0
        self.cache = {}
        self.cache_time = 0
        self.last_error = None
        self.alarms_enabled = alarms_enabled
        self.alarm_cache = {}
        self.alarm_time = None
        self.alarm_next = 0
        self.alarm_error = 'Consulta pendiente'
        self.meters_enabled = meters_enabled
        self.meter_next = dict.fromkeys(MEDIDORES, 0)
        self.meter_error = dict.fromkeys(MEDIDORES, 'Consulta pendiente')
        self.meter_cache = {}
        self.meter_gap_until = 0

    def _request(self, ruta, datos, token=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['XSRF-TOKEN'] = token
        req = urllib.request.Request(BASE + ruta, data=json.dumps(datos).encode('utf-8'),
                                     headers=headers, method='POST')
        with self.opener(req, timeout=20) as r:
            body = json.loads(r.read().decode('utf-8'))
            recibido = r.headers.get('XSRF-TOKEN') or r.headers.get('xsrf-token')
        if not isinstance(body, dict):
            raise SantaError('Formato de respuesta Santa inválido')
        if not body.get('success'):
            code = body.get('failCode')
            if code in (20003, 20400, '20003', '20400'):
                self.token = None
                self.token_expiry = 0
                self.retry_after = self.clock() + 1800
            if str(code) == '407':
                self.retry_after = self.clock() + CACHE_SECONDS
            # No imprimir el cuerpo remoto ni las credenciales.
            raise SantaError('FusionSolar Santa rechazó consulta: ' + str(code))
        return body, recibido

    def _login(self):
        ahora = self.clock()
        if self.token and self.token_expiry > ahora + 30:
            return self.token
        user = self.env.get('FUSIONSOLAR_NEW_USERNAME', '')
        password = self.env.get('FUSIONSOLAR_NEW_PASSWORD', '')
        if not user or not password:
            raise SantaError('Cuenta Northbound Santa no configurada')
        _, token = self._request('/thirdData/login', {'userName': user, 'systemCode': password})
        if not token:
            token = next((c.value for c in self.cookies if c.name == 'XSRF-TOKEN'), None)
        if not token:
            raise SantaError('FusionSolar Santa no entregó token')
        self.token, self.token_expiry = token, ahora + 1200
        return token

    def _ids(self, key):
        raw = self.env.get(key, '')
        if not raw.strip():
            return []
        parts = [part.strip() for part in raw.split(',')]
        if any(not p.isascii() or not p.isdecimal() or int(p) <= 0 for p in parts):
            raise SantaError('Inventario de inversores Santa inválido')
        return list(dict.fromkeys(int(p) for p in parts))

    def _refresh(self):
        inventario = {k: self._ids(v[2]) for k, v in PLANTAS.items()}
        ids = [i for group in inventario.values() for i in group]
        if len(ids) != len(set(ids)):
            raise SantaError('Un inversor Santa figura en más de una planta')
        token = self._login()
        body, _ = self._request('/thirdData/getStationRealKpi', {
            'stationCodes': ','.join(v[1] for v in PLANTAS.values())}, token)
        kpis = {x.get('stationCode'): x.get('dataItemMap') for x in self._rows(body)}
        devices = {}
        if ids:
            body, _ = self._request('/thirdData/getDevRealKpi', {
                'devIds': ','.join(map(str, ids)), 'devTypeId': 1}, token)
            devices = {str(x.get('devId') or x.get('id')): x for x in self._rows(body)}
        now = self.clock()
        result = {}
        for key, (name, code, _) in PLANTAS.items():
            kpi = kpis.get(code)
            if not isinstance(kpi, dict) or not kpi:
                continue  # Nunca simular datos de una planta sin respuesta.
            inv = []
            for dev in inventario[key]:
                item = devices.get(str(dev), {})
                valores = item.get('dataItemMap')
                if not isinstance(valores, dict):
                    valores = {}
                inv.append({'devId': dev, 'sn': item.get('sn') or item.get('esnCode'), 'datos': valores})
            result[key] = {'nombre': name, 'stationCode': code, 'kpi_planta': kpi,
                           'inversores': inv, '_cache_time': now,
                           '_inventario_configurado': bool(inventario[key])}
        if not result:
            raise SantaError('FusionSolar Santa no entregó KPI de ninguna planta')
        self.cache, self.cache_time = result, now
        self.last_error = None

    def _refresh_alarmas(self):
        now = self.clock()
        self.alarm_next = now + 900
        try:
            token = self._login()
            end = int(self.clock() * 1000)
            start = end - 30 * 86400 * 1000
            body, _ = self._request('/thirdData/getAlarmList', {
                'stationCodes': ','.join(v[1] for v in PLANTAS.values()),
                'beginTime': start, 'endTime': end,
                'language': 'es_ES', 'levels': '1,2,3,4'}, token)
            if body.get('success') is not True or str(body.get('failCode', 0)) != '0':
                raise SantaError('Respuesta de alarmas no confirmada')
            rows = self._rows(body)
            by_code = {v[1]: {} for v in PLANTAS.values()}
            for row in rows:
                code = row.get('stationCode')
                alarm_id = row.get('alarmId')
                raised = row.get('raiseTime')
                level = str(row.get('lev', row.get('level', '')))
                device = row.get('esnCode') or row.get('devName')
                name = row.get('alarmName')
                if (code not in by_code or alarm_id is None or not device or not name
                    or type(raised) not in (int, float) or not math.isfinite(raised)
                    or not start <= raised <= end + 120000):
                    raise SantaError('Registro de alarma fuera de alcance o incompleto')
                key = json.dumps([str(alarm_id), str(row.get('causeId','')), str(device), raised], ensure_ascii=True)
                by_code[code][key] = {'firma': key, 'alarmId': str(alarm_id),
                    'nombre': str(name)[:240], 'equipo': str(device)[:160],
                    'nivel': level if level in ('1','2','3','4') else None,
                    'inicio_ms': raised}
            self.alarm_cache = {k: list(by_code[v[1]].values()) for k, v in PLANTAS.items()}
            self.alarm_time = self.clock()
            self.alarm_error = None
        except Exception as exc:
            self.alarm_error = str(exc) if isinstance(exc, SantaError) else 'Error de comunicacion de alarmas Santa'

    def _estado_alarmas(self, clave):
        age = max(0, int(self.clock() - self.alarm_time)) if self.alarm_time is not None else None
        valid = self.alarm_error is None and age is not None and age < 1200 and clave in self.alarm_cache
        rows = copy.deepcopy(self.alarm_cache.get(clave, []))
        return {'verificadas': valid, 'consulta_ms': int(self.alarm_time * 1000) if self.alarm_time is not None else None,
                'edad_segundos': age, 'ventana_dias': 30, 'intervalo_segundos': 900,
                'cantidad': len(rows) if valid else None,
                'activas': rows if valid else [], 'ultima_cantidad_no_verificada': len(rows) if not valid and age is not None else None,
                'error': self.alarm_error}

    @staticmethod
    def _normalizar_medidor(raw):
        campos = {
            'potencia_activa_kw': ('active_power', 1000),
            'potencia_reactiva_kvar': ('reactive_power', 1000),
            'factor_potencia': ('power_factor', 1),
            'tension_a_v': ('a_u', 1), 'tension_b_v': ('b_u', 1), 'tension_c_v': ('c_u', 1),
            'tension_ab_v': ('ab_u', 1), 'tension_bc_v': ('bc_u', 1), 'tension_ca_v': ('ca_u', 1),
            'corriente_a_a': ('a_i', 1), 'corriente_b_a': ('b_i', 1), 'corriente_c_a': ('c_i', 1),
            'frecuencia_hz': ('grid_frequency', 1),
            'potencia_aparente_kva': ('total_apparent_power', 1),
            'contador_active_cap': ('active_cap', 1),
            'contador_reverse_active_cap': ('reverse_active_cap', 1),
            'tension_meter_u_v': ('meter_u', 1), 'corriente_meter_i_a': ('meter_i', 1),
        }
        def numero(v):
            if isinstance(v, bool) or v is None or not str(v).strip(): return None
            try:
                n = float(v)
                return n if math.isfinite(n) else None
            except (ValueError, TypeError, OverflowError): return None
        result = {}
        for k, (src, divisor) in campos.items():
            v = numero(raw.get(src))
            result[k] = None if v is None else v / divisor
        fp = result['factor_potencia']
        if fp is not None and abs(fp) > 1: result['factor_potencia'] = None
        for k in result:
            if k.startswith(('tension_', 'corriente_', 'contador_')) and result[k] is not None and result[k] < 0:
                result[k] = None
        return result

    def _intentar_medidor(self):
        # Un equipo por turno, separado de los KPI de inversores y alarmas.
        now = self.clock()
        if (not self.meters_enabled or self.last_error or not self.cache_time
            or now < self.retry_after or now < self.meter_gap_until
            or not 60 <= now - self.cache_time <= CACHE_SECONDS - 60
            or now - (self.alarm_next - 900) < 30):
            return
        candidatos = [k for k in MEDIDORES if now >= self.meter_next[k] and k in self.cache]
        if not candidatos: return
        clave = min(candidatos, key=lambda k: self.meter_next[k])
        dev, tipo = MEDIDORES[clave]
        self.meter_next[clave] = now + MEDIDOR_INTERVALO
        self.meter_gap_until = now + 90
        try:
            token = self._login()
            body, _ = self._request('/thirdData/getDevRealKpi',
                {'devIds': str(dev), 'devTypeId': tipo}, token)
            rows = self._rows(body)
            matches = [r for r in rows if str(r.get('devId') or r.get('id')) == str(dev)]
            if len(matches) != 1 or not isinstance(matches[0].get('dataItemMap'), dict):
                raise SantaError('Medidor no identificado en respuesta')
            valores = self._normalizar_medidor(matches[0]['dataItemMap'])
            if not any(v is not None for v in valores.values()):
                raise SantaError('Medidor sin variables validas')
            self.meter_cache[clave] = {'consulta_ms': int(self.clock()*1000), 'valores': valores}
            self.meter_error[clave] = None
        except Exception as exc:
            self.meter_error[clave] = str(exc) if isinstance(exc, SantaError) else 'Error de comunicacion del medidor'
        finally:
            self.meter_gap_until = max(self.meter_gap_until, self.clock() + 90)

    def _estado_medidor(self, clave):
        dev, tipo = MEDIDORES[clave]
        dato = self.meter_cache.get(clave)
        age = int(self.clock() - dato['consulta_ms']/1000) if dato else None
        valid = (self.meter_error[clave] is None and age is not None and 0 <= age < MEDIDOR_VIGENCIA)
        return {'devId': str(dev), 'devTypeId': tipo, 'verificado': valid,
                'consulta_ms': dato['consulta_ms'] if dato else None,
                'edad_segundos': age, 'intervalo_segundos': MEDIDOR_INTERVALO,
                'valores': copy.deepcopy(dato['valores']) if valid else {},
                'error': self.meter_error[clave], 'sentido_flujo_verificado': False}

    @staticmethod
    def _rows(body):
        rows = body.get('data')
        if not isinstance(rows, list) or any(not isinstance(x, dict) for x in rows):
            raise SantaError('Lista de datos Santa inválida')
        return rows

    def obtener(self, clave):
        if clave not in PLANTAS:
            raise ValueError('Planta Santa no encontrada')
        with self.lock:
            now = self.clock()
            if now >= self.retry_after and (not self.cache_time or now - self.cache_time >= CACHE_SECONDS):
                try:
                    self._refresh()
                except Exception as exc:
                    self.last_error = str(exc) if isinstance(exc, SantaError) else 'Error de comunicación Santa'
                    self.retry_after = max(self.retry_after, self.clock() + CACHE_SECONDS)
            if clave not in self.cache:
                raise SantaError(self.last_error or 'FusionSolar Santa no entregó datos de esta planta')
            if (self.alarms_enabled and not self.last_error and now >= self.alarm_next
                    and self.clock() >= self.retry_after):
                self._refresh_alarmas()
            self._intentar_medidor()
            result = copy.deepcopy(self.cache[clave])
            result['medidor'] = self._estado_medidor(clave)
            result['alarmas'] = self._estado_alarmas(clave)
            result['_desactualizado'] = bool(self.last_error) or self.clock() - result['_cache_time'] >= CACHE_SECONDS
            result['_reintento_segundos'] = max(0, math.ceil(self.retry_after - self.clock()))
            return result

cliente = ClienteSanta(alarms_enabled=True, meters_enabled=True)
