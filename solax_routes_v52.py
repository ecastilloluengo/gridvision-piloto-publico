"""R7C adapter for GridVisionHandler. Only explicitly enabled loopback preview.
No public endpoints until authentication/access architecture is approved.
"""
import json
import os
import threading
from urllib.parse import urlsplit
from solax_service_v52 import Service, SolaxDeveloper, HistoryStore

_lock=threading.Lock()
_service=None

def service():
    global _service
    with _lock:
        if _service is None:_service=Service(SolaxDeveloper(),HistoryStore())
        return _service

def reply(h,status,body):
    raw=json.dumps(body,ensure_ascii=False,allow_nan=False).encode('utf-8')
    h.send_response(status);h.send_header('Content-Type','application/json; charset=utf-8');h.send_header('Cache-Control','no-store');h.send_header('Content-Length',str(len(raw)));h.end_headers();h.wfile.write(raw)

def handle(h,method):
    path=urlsplit(h.path).path
    report=path.startswith('/r7e-respaldo/')
    if not report and path!='/api/solax/lo-aguirre/temperaturas' and not path.startswith('/api/lo-aguirre/historico/'):return False
    # Fail closed, even if a reverse proxy connects from localhost.
    bound=h.server.server_address
    if os.environ.get('SOLAX_DEV_LOCAL_PREVIEW')!='1' or bound[0]!='127.0.0.1' or h.client_address[0]!='127.0.0.1' or h.headers.get('Host')!=f'127.0.0.1:{bound[1]}' or h.headers.get('Origin') not in (None,f'http://127.0.0.1:{bound[1]}'):
        reply(h,404,{'error':'Ruta no disponible'});return True
    if report:
        # Local navigation/iframe and CSV download only; never serve from a public binding.
        if h.headers.get('Sec-Fetch-Site') in ('cross-site','same-site'):
            reply(h,403,{'error':'Origen no permitido'});return True
        if method!='GET':reply(h,405,{'error':'Metodo no permitido'});return True
        allowed={f'/r7e-respaldo/{d}.{ext}':(d,ext) for d in (1,7,30) for ext in ('html','csv')}
        if path not in allowed:reply(h,404,{'error':'Ruta no disponible'});return True
        try:
            from solax_report_v52 import make_outputs
            days,ext=allowed[path];snap=service().store.load(days)
            if not snap:reply(h,404,{'error':'Sin respaldo'});return True
            doc,csv=make_outputs(snap['rows'],snap['start_ms'],snap['end_ms'],days,'Respaldo SQLite del ultimo historico exitoso. No es telemetria en vivo.')
            raw=doc if ext=='html' else csv
            h.send_response(200);h.send_header('Content-Type','text/html; charset=utf-8' if ext=='html' else 'text/csv; charset=utf-8');h.send_header('Cache-Control','no-store');h.send_header('X-Content-Type-Options','nosniff');h.send_header('Content-Length',str(len(raw)));h.end_headers();h.wfile.write(raw)
        except (BrokenPipeError,ConnectionResetError):pass
        except Exception:reply(h,503,{'error':'Informe no disponible'})
        return True
    if h.headers.get('X-GV-History')!='R7C':reply(h,403,{'error':'Cabecera de prueba requerida'});return True
    try:
        if path=='/api/solax/lo-aguirre/temperaturas':
            if method!='GET':reply(h,405,{'error':'Metodo no permitido'})
            else:reply(h,200,service().temperatures())
        else:
            parts=path.split('/')
            if len(parts)!=6 or parts[4] not in ('1','7','30') or parts[5] not in ('estado','iniciar','datos'):reply(h,404,{'error':'Ruta no disponible'});return True
            days=int(parts[4]);action=parts[5]
            if method!=('POST' if action=='iniciar' else 'GET'):reply(h,405,{'error':'Metodo no permitido'});return True
            s=service()
            if action=='estado':reply(h,200,s.status(days))
            elif action=='iniciar':reply(h,202,s.start(days))
            else:
                data=s.store.load(days);reply(h,200 if data else 404,data or {'error':'Sin respaldo'})
    except (BrokenPipeError,ConnectionResetError):pass
    except Exception:reply(h,503,{'error':'Servicio termico no disponible'})
    return True
