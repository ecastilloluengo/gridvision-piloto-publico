"""R7H: explicit public opt-in; CORS is not authentication. Local preview retained."""
import json
import os
import threading
from urllib.parse import urlsplit
from solax_service_v52 import Service, SolaxDeveloper, HistoryStore

_lock=threading.Lock()
_service=None
_developer=None
_developer_lock=threading.Lock()
PUBLIC_ORIGIN='https://ecastilloluengo.github.io'
PUBLIC_HOST='gridvision-piloto-publico.onrender.com'

def public_enabled():
    return os.environ.get('SOLAX_DEV_PUBLIC_ENABLED')=='1' and os.environ.get('SOLAX_DEV_LOCAL_PREVIEW')!='1'

def public_request(h):
    return public_enabled() and h.headers.get('Host')==PUBLIC_HOST

def cors(h):
    if public_request(h) and h.headers.get('Origin')==PUBLIC_ORIGIN:
        h.send_header('Access-Control-Allow-Origin',PUBLIC_ORIGIN)
        h.send_header('Vary','Origin')
        h.send_header('Access-Control-Expose-Headers','Content-Disposition')


def developer():
    # Autenticacion compartida, sin inicializar el almacen de historicos.
    global _developer
    with _developer_lock:
        if _developer is None: _developer=SolaxDeveloper()
        return _developer


def service():
    global _service
    with _lock:
        if _service is None:_service=Service(developer(),HistoryStore(),public=public_enabled())
        return _service

def reply(h,status,body):
    raw=json.dumps(body,ensure_ascii=False,allow_nan=False).encode('utf-8')
    h.send_response(status);cors(h);h.send_header('Content-Type','application/json; charset=utf-8');h.send_header('Cache-Control','no-store');h.send_header('Content-Length',str(len(raw)));h.end_headers();h.wfile.write(raw)

def handle(h,method):
    path=urlsplit(h.path).path
    report=path.startswith('/r7e-respaldo/')
    if not report and path!='/api/solax/lo-aguirre/temperaturas' and not path.startswith('/api/lo-aguirre/historico/'):return False
    bound=h.server.server_address
    local=(os.environ.get('SOLAX_DEV_LOCAL_PREVIEW')=='1' and bound[0]=='127.0.0.1' and h.client_address[0]=='127.0.0.1' and h.headers.get('Host')==f'127.0.0.1:{bound[1]}' and h.headers.get('Origin') in (None,f'http://127.0.0.1:{bound[1]}'))
    public=public_request(h)
    if not (local or public):
        reply(h,404,{'error':'Ruta no disponible'});return True
    if public:
        allowed_api={ '/api/solax/lo-aguirre/temperaturas':'GET', **{f'/api/lo-aguirre/historico/{d}/{a}':m for d in (1,7,30) for a,m in (('estado','GET'),('iniciar','POST'))}}
        # Reports intentionally public. No raw JSON history endpoint in production.
        if not report and path not in allowed_api:
            reply(h,404,{'error':'Ruta no disponible'});return True
        if h.headers.get('Origin') not in ((None,PUBLIC_ORIGIN) if report else (PUBLIC_ORIGIN,)):
            reply(h,403,{'error':'Origen no permitido'});return True
        if method=='OPTIONS':
            if report or h.headers.get('Access-Control-Request-Method')!=allowed_api[path] or any(x.strip().lower()!='x-gv-history' for x in h.headers.get('Access-Control-Request-Headers','').split(',') if x.strip()):
                reply(h,403,{'error':'Preflight no permitido'});return True
            h.send_response(204);cors(h);h.send_header('Access-Control-Allow-Methods',allowed_api[path]);h.send_header('Access-Control-Allow-Headers','X-GV-History');h.send_header('Access-Control-Max-Age','300');h.send_header('Content-Length','0');h.end_headers();return True
    if report:
        # Local navigation/iframe and CSV download only; never serve from a public binding.
        if local and h.headers.get('Sec-Fetch-Site') in ('cross-site','same-site'):
            reply(h,403,{'error':'Origen no permitido'});return True
        if method!='GET':reply(h,405,{'error':'Metodo no permitido'});return True
        allowed={f'/r7e-respaldo/{d}.{ext}':(d,ext) for d in (1,7,30) for ext in ('html','csv','xlsx')}
        allowed.update({f'/r7e-respaldo/{d}-dashboard.html':(d,'dashboard') for d in (1,7,30)})
        if path not in allowed:reply(h,404,{'error':'Ruta no disponible'});return True
        try:
            from solax_report_v52 import make_outputs
            days,ext=allowed[path];snap=service().store.load(days)
            if not snap:reply(h,404,{'error':'Sin respaldo'});return True
            if ext=='dashboard':
                from solax_dashboard_v2 import dashboard_html
                raw=dashboard_html(snap,days)
            elif ext=='xlsx':
                from solax_excel_v52 import make_excel, ExcelBusy
                try:raw=make_excel(snap,days)
                except ExcelBusy:
                    reply(h,503,{'error':'Exportacion en curso; reintente'});return True
            else:
                doc,csv=make_outputs(snap['rows'],snap['start_ms'],snap['end_ms'],days,'Respaldo SQLite del ultimo historico exitoso. No es telemetria en vivo.')
                raw=doc if ext=='html' else csv
            h.send_response(200);cors(h);h.send_header('Content-Type',{'dashboard':'text/html; charset=utf-8','html':'text/html; charset=utf-8','csv':'text/csv; charset=utf-8','xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}[ext]);h.send_header('Cache-Control','no-store');h.send_header('X-Content-Type-Options','nosniff')
            if ext=='dashboard':h.send_header('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            if ext in ('csv','xlsx'):h.send_header('Content-Disposition',f'attachment; filename="historico_{days}d.{ext}"')
            h.send_header('Content-Length',str(len(raw)));h.end_headers();h.wfile.write(raw)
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
