"""SolaX Developer V5.2 R7A: private server-side client; no requests on import.
Enable only with a renewed secret and an application dedicated to this service.
"""
import json
import os
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler

BASE = 'https://openapi-eu.solaxcloud.com'
TOKEN_PATH = '/openapi/auth/oauth/token'
ALARM_PATH = '/openapi/v2/alarm/page_alarm_info'
DATA_PATHS = frozenset(('/openapi/v2/device/realtime_data', '/openapi/v2/device/history_data', ALARM_PATH))

class SolaxError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__('SolaX Developer: ' + str(code))

class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def transport(path, params, token=None):
    if path != TOKEN_PATH and path not in DATA_PATHS:
        raise SolaxError('ruta no permitida')
    headers = {'Accept': 'application/json'}
    url = BASE + path
    body = None
    if path == TOKEN_PATH:
        body = urlencode(params).encode('ascii')
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    else:
        if not token: raise SolaxError('sin token')
        headers['Authorization'] = 'bearer ' + token
        url += '?' + urlencode(params)
    try:
        with build_opener(_NoRedirect()).open(Request(url, data=body, headers=headers), timeout=25) as res:
            raw = res.read(8 * 1024 * 1024 + 1)
        if len(raw) > 8 * 1024 * 1024: raise ValueError()
        doc = json.loads(raw.decode('utf-8-sig'))
    except HTTPError as exc:
        raise SolaxError('HTTP ' + str(exc.code)) from None
    except (URLError, TimeoutError, ValueError, OSError):
        raise SolaxError('respuesta no disponible o no valida') from None
    if not isinstance(doc, dict): raise SolaxError('formato inesperado')
    return doc

class SolaxDeveloper:
    """One token per process; serialized calls, bounded authentication attempts.
    No token or secret is written to disk or returned through a public endpoint.
    """
    def __init__(self, env=None, request=transport, clock=time.monotonic):
        self._env = os.environ if env is None else env
        self._request = request
        self._clock = clock
        self._lock = threading.Lock()
        self._token = None
        self._expires = 0
        self._renew_at = 0
        self._next_auth = -float('inf')

    @property
    def enabled(self):
        return self._env.get('SOLAX_DEV_ENABLED', '').strip() == '1'

    def _get_token(self):
        now = self._clock()
        if not self.enabled: raise SolaxError('integracion deshabilitada')
        if self._token and now < self._renew_at: return self._token
        if now < self._next_auth:
            if self._token and now < self._expires: return self._token
            raise SolaxError('autenticacion en pausa de seguridad')
        cid = self._env.get('SOLAX_DEV_CLIENT_ID', '').strip()
        secret = self._env.get('SOLAX_DEV_CLIENT_SECRET', '').strip()
        if not cid or not secret: raise SolaxError('credenciales no configuradas')
        self._next_auth = now + 300
        doc = self._request(TOKEN_PATH, {'client_id':cid,'client_secret':secret,'grant_type':'client_credentials'})
        if doc.get('code') != 0:
            raise SolaxError(doc['code'] if type(doc.get('code')) is int else 'autenticacion rechazada')
        result = doc.get('result')
        if not isinstance(result, dict): raise SolaxError('respuesta de autenticacion inesperada')
        token = result.get('access_token')
        expires = result.get('expires_in')
        if not isinstance(token, str) or not token or any(c.isspace() for c in token):
            raise SolaxError('token no valido')
        if type(expires) is not int or expires <= 0: raise SolaxError('vigencia de token no valida')
        self._token = token
        self._expires = now + expires
        self._renew_at = self._expires - min(300, expires / 10)
        return token

    def query(self, path, params):
        if path not in DATA_PATHS: raise SolaxError('ruta no permitida')
        with self._lock:
            token = self._get_token()
            doc = self._request(path, params, token)
            code = doc.get('code')
            if code == 10402:
                self._token = None
                self._expires = self._renew_at = 0
                self._next_auth = max(self._next_auth, self._clock() + 300)
                raise SolaxError(10402)  # no automatic retry of this call
            if code != 10000:
                raise SolaxError(code if type(code) is int else 'respuesta rechazada')
            expected = dict if path == ALARM_PATH else list
            if not isinstance(doc.get('result'), expected): raise SolaxError('formato de datos inesperado')
            return doc
