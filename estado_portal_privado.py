"""Vista privada del Estado Portal. Autenticación por solicitud, sin cookies ni sesión.
La clave se configura únicamente en la variable de entorno GV_ESTADO_PORTAL_CLAVE.
La vista autenticada recibe el snapshot técnico del portal padre; no consulta fabricantes.
"""
import html
import os
import re
import secrets
import threading
import time
from collections import deque
from urllib.parse import parse_qs, urlparse

ROUTE = "/estado-portal"
PARENT = "https://ecastilloluengo.github.io"
BACKEND = "https://gridvision-piloto-publico.onrender.com"
ENV_KEY = "GV_ESTADO_PORTAL_CLAVE"
MAX_BODY = 4096
WINDOW = 300
MAX_FAILURES = 6
_failure_times = deque()
_lock = threading.Lock()


def clave_configurada():
    clave = os.environ.get(ENV_KEY, "")
    return clave if len(clave) >= 16 and clave.strip() == clave else ""


def _prune(now):
    while _failure_times and now - _failure_times[0] >= WINDOW:
        _failure_times.popleft()


def comprobar_clave(entrada, clave, now=None):
    """Límite global conservador para una vista de uso exclusivo del administrador."""
    now = time.monotonic() if now is None else now
    with _lock:
        _prune(now)
        if len(_failure_times) >= MAX_FAILURES:
            return 429
        if secrets.compare_digest(entrada.encode("utf-8"), clave.encode("utf-8")):
            _failure_times.clear()
            return 200
        _failure_times.append(now)
        return 401


def origen_local(handler):
    host = handler.headers.get("Host", "")
    if re.fullmatch(r"(localhost|127\.0\.0\.1)(:[0-9]{1,5})?", host):
        return "http://" + host
    return None


def origen_post_valido(handler):
    origin = handler.headers.get("Origin", "")
    return origin == BACKEND or (origen_local(handler) is not None and origin == origen_local(handler))


CSS = """
*{box-sizing:border-box}body{margin:0;color:#e6f3fc;background:#091d2d;font:13px/1.45 system-ui,Segoe UI,sans-serif}
main{padding:18px;max-width:1120px;margin:auto}
h1{font-size:19px;margin:0 0 13px}p,small{color:#b4c8d6}
.login{max-width:430px;margin:32px auto;border:1px solid #426477;border-radius:12px;background:#102b3d;padding:22px}
label{display:block;font-weight:600;margin:16px 0 6px}
input,button,a.btn{font:inherit;border-radius:6px;padding:10px;border:1px solid #41687b}
input{display:block;width:100%;background:#0b1f2f;color:#fff}
button,a.btn{cursor:pointer;color:#d9f6ff;background:#15394b;font-weight:700;text-decoration:none}
.login button{margin-top:12px;width:100%;background:#9be000;color:#14210e;border-color:#9be000}
.aviso{color:#ffce73}
.bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.bar>div{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#resumen{font-weight:700;color:#d4e7f2}
table{border-collapse:collapse;width:100%;font-size:12px;table-layout:fixed}
th,td{padding:9px 7px;text-align:left;overflow-wrap:anywhere;border-bottom:1px solid #2a4352;vertical-align:middle}
th{background:#173747;color:#a9c3d2;font-weight:700}th:nth-child(1){width:23%}th:nth-child(2){width:16%}th:nth-child(3){width:20%}
.estado{display:inline-block;border:1px solid currentColor;border-radius:6px;padding:3px 6px;font-weight:700;font-size:11px}
.ok{color:#b5eb68}.partial,.stale,.unknown{color:#f5bf57}.offline{color:#ff8888}.waiting{color:#a4b5c2}
:focus-visible{outline:2px solid #75d8ff;outline-offset:3px}
@media(max-width:640px){main{padding:13px}.bar{align-items:flex-start}table,tbody,tr,td{display:block;width:100%}thead{display:none}tr{padding:9px 0;border-bottom:1px solid #294453}td{padding:3px 0;border:0}td:first-child{font-weight:700}td:nth-child(3){font-size:11px;color:#b4c8d6}}
"""

LOGIN_HTML = """
<main><section class="login"><h1>Estado Portal · acceso privado</h1>
<p>Introduce tu clave de administrador para visualizar el diagnóstico técnico.</p>
{mensaje}
<form method="post" action="/estado-portal" autocomplete="off">
<label for="clave">Clave de acceso</label>
<input type="password" id="clave" name="clave" required maxlength="512" autocomplete="off">
<button type="submit">Ingresar</button>
</form><small>La clave se valida en Render. Al cerrar la vista deberás acreditarte de nuevo.</small>
</section></main>
"""

DASHBOARD_HTML = """
<main><h1>Detalle técnico del Estado Portal</h1>
<div class="bar"><div><span id="resumen">Esperando datos del Portal…</span><small id="fecha"></small></div>
<div><button id="comprobar" type="button">Comprobar publicación</button><a class="btn" href="https://github.com/ecastilloluengo/gridvision-piloto-publico/actions/workflows/gridvision-watchdog.yml" target="_blank" rel="noopener noreferrer">Supervisor GitHub ↗</a></div></div>
<table><thead><tr><th>Servicio</th><th>Estado</th><th>Fecha de referencia</th><th>Diagnóstico</th></tr></thead><tbody id="filas"></tbody></table>
<p><small>Salud de datos y comunicaciones, no condición física de equipos. La vista recibe las consultas existentes del Portal; no consulta fabricantes adicionalmente. Cierra el detalle para terminar este acceso.</small></p></main>
"""

DASHBOARD_JS = """
(() => {
  'use strict';
  const permitidos = [__PARENT__];
  const etiquetas = {ok:'Verificado',partial:'Parcial',stale:'Desactualizado',unknown:'No verificable',waiting:'Pendiente',offline:'Sin conexión'};
  const $ = id => document.getElementById(id);
  const fmt = new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'medium'});
  let recibido=false, origen=null;
  const pedir = tipo => { for (const o of permitidos) if(o) window.parent.postMessage({tipo},o); };
  function render(data) {
    if (!Array.isArray(data.filas) || data.filas.length!==12 || !Number.isFinite(data.evaluado)) return;
    const rows=data.filas;
    if (!rows.every(x=>typeof x.nombre==='string' && Object.hasOwn(etiquetas,x.state) &&
       typeof x.detail==='string' && Number.isFinite(x.last)))return;
    recibido=true;
    const body=$('filas'); body.replaceChildren();
    for (const x of rows) {
      const tr=document.createElement('tr'), campos=[x.nombre,etiquetas[x.state],x.last?fmt.format(new Date(x.last)):'—',x.detail];
      campos.forEach((c,i)=>{
        const td=document.createElement('td');
        if(i===1){const span=document.createElement('span');span.className='estado '+x.state;span.textContent=c;td.append(span);}
        else td.textContent=c;
        tr.append(td);
      });
      body.append(tr);
    }
    $('resumen').textContent=rows.filter(x=>x.state==='ok').length+' / 12 verificaciones correctas';
    $('fecha').textContent='Evaluado '+fmt.format(new Date(data.evaluado))+' · hora de Chile';
  }
  if (window.parent===window) {
    $('resumen').textContent='Abre Estado Portal desde el menú del Portal Pecket Energy.';
    $('comprobar').disabled=true;return;
  }
  window.addEventListener('message',event=>{
    if (event.source!==window.parent || !permitidos.includes(event.origin) || event.data?.tipo!=='gv-estado-datos-v1')return;
    origen=event.origin;render(event.data);
  });
  window.addEventListener('load',()=>setTimeout(()=>pedir('gv-estado-autorizado-v1'),0));
  // Repetir el handshake si el evento de carga llegó antes de que el padre estuviera listo.
  setInterval(()=>{if(!recibido)pedir('gv-estado-autorizado-v1');},2500);
  $('comprobar').addEventListener('click',()=>{if(origen)window.parent.postMessage({tipo:'gv-estado-comprobar-v1'},origen);});
})();
"""


def responder(handler, status, body, script="", extra=None):
    nonce = secrets.token_urlsafe(24)
    parent = origen_local(handler) or PARENT
    # El origen local se valida estrictamente antes de utilizarlo en CSP.
    markup = (
        '<!doctype html><html lang="es"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<title>Estado Portal · acceso privado</title>'
        f'<style nonce="{nonce}">{CSS}</style></head><body>{body}'
        + (f'<script nonce="{nonce}">{script}</script>' if script else '') + '</body></html>'
    ).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "text/html; charset=utf-8")
    handler.send_header("Content-Length", str(len(markup)))
    handler.send_header("Cache-Control", "no-store, private, max-age=0")
    handler.send_header("Pragma", "no-cache")
    # Las solicitudes POST del formulario deben conservar su Origin local.
    # No se comparte Referer a otros orígenes.
    handler.send_header("Referrer-Policy", "same-origin")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.send_header("Content-Security-Policy", f"default-src 'none'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}'; form-action 'self'; frame-ancestors {parent}; base-uri 'none'; object-src 'none'")
    if extra:
        for k,v in extra.items():
            handler.send_header(k,v)
    handler.end_headers()
    handler.wfile.write(markup)


def login(handler, status=200, mensaje=""):
    label = f'<p class="aviso" role="alert">{html.escape(mensaje)}</p>' if mensaje else ''
    responder(handler,status,LOGIN_HTML.format(mensaje=label),extra={"Retry-After":str(WINDOW)} if status==429 else None)


def handle(handler, method):
    if urlparse(handler.path).path != ROUTE:
        return False
    clave = clave_configurada()
    if not clave:
        responder(handler,503,'<main><section class="login"><h1>Acceso privado</h1><p class="aviso">Acceso aún no configurado. Solicita al propietario configurar la clave en Render.</p></section></main>')
        return True
    if method == "GET":
        login(handler)
        return True
    if method != "POST" or not origen_post_valido(handler):
        responder(handler,403,'<main class="login"><h1>Acceso no autorizado</h1><p>Abre el detalle desde el Portal.</p></main>')
        return True
    try:
        if handler.headers.get("Content-Type","").split(";")[0] != "application/x-www-form-urlencoded":
            raise ValueError("formato")
        n = int(handler.headers.get("Content-Length","0"))
        if not 0 < n <= MAX_BODY:
            raise ValueError("longitud")
        datos = parse_qs(handler.rfile.read(n).decode("utf-8"),max_num_fields=2,keep_blank_values=True)
        entrada = datos.get("clave", [])
        if len(entrada)!=1 or not 0 < len(entrada[0])<=512:
            raise ValueError("clave")
    except (ValueError, UnicodeError):
        login(handler,400,"Solicitud inválida.")
        return True
    estado = comprobar_clave(entrada[0],clave)
    if estado==429:
        login(handler,429,"Demasiados intentos. Espera cinco minutos antes de continuar.")
    elif estado!=200:
        login(handler,401,"Clave incorrecta.")
    else:
        # Solo la respuesta POST autenticada contiene la vista del diagnóstico.
        # No se emite token, cookie, contraseña ni persistencia de sesión.
        import json
        parent=origen_local(handler) or PARENT
        script=DASHBOARD_JS.replace("__PARENT__",json.dumps(parent))
        responder(handler,200,DASHBOARD_HTML,script)
    return True
