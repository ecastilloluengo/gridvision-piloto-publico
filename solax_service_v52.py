"""R7C: servicio de datos Lo Aguirre. Sin consultas en importacion."""
import math
import threading
import time
from datetime import datetime
from solax_developer_v52 import SolaxDeveloper, SolaxError
from solax_historico_store_v52 import HistoryStore, RANGES, DAY_MS, FIELDS, zero_unverified

DEVICES = {'X3G060L3S08001':'INV 60 kW','X3G040L2489001':'INV 40 kW','X3G050L2487001':'INV 50 kW'}
BASE_PARAMS = {'snList':','.join(DEVICES),'deviceType':1,'businessType':1}
REALTIME = '/openapi/v2/device/realtime_data'
HISTORY = '/openapi/v2/device/history_data'
HALF_DAY = DAY_MS//2

def number(v):
    if type(v) not in (int,float,str): return None
    try:
        x=float(v)
        return x if math.isfinite(x) else None
    except (ValueError,OverflowError): return None

def timestamp(v, utc=False):
    if not isinstance(v,str) or len(v)>40: return None
    try:
        dt=datetime.fromisoformat(v.replace('Z','+00:00'))
        if utc: return int(dt.timestamp()*1000) if dt.tzinfo is not None else None
        return v
    except (ValueError,OverflowError,OSError): return None

def normalize(doc, start, end):
    if doc.get('code')!=10000 or not isinstance(doc.get('result'),list): raise ValueError('Respuesta no valida')
    rows=[]; bad=outside=0
    for r in doc['result']:
        if not isinstance(r,dict) or r.get('deviceSn') not in DEVICES: continue
        stamp=timestamp(r.get('dataTime'),True)
        if stamp is None: bad+=1; continue
        if not start<=stamp<=end: outside+=1; continue
        v={k:number(r.get(k)) for k in FIELDS if k!='potencia_kw'}
        p=v['totalActivePower']; phases=[v['acPower'+str(i)] for i in (1,2,3)]
        if p is not None: p,source=p/1000,'totalActivePower'
        elif all(x is not None for x in phases): p,source=sum(phases)/1000,'suma_fases'
        else: p,source=None,''
        rows.append(dict(v,equipo=DEVICES[r['deviceSn']],ms=stamp,local=timestamp(r.get('plantLocalTime')),potencia_kw=p,origen_potencia=source))
    return rows,bad,outside

def dedup(rows):
    by={}; conflicts=set()
    for r in rows:
        k=(r['equipo'],r['ms'])
        if k in by and r!=by[k]: conflicts.add(k)
        else: by[k]=r
    return sorted((r for k,r in by.items() if k not in conflicts),key=lambda r:(r['ms'],r['equipo'])),len(conflicts)

def safe_error(e):
    if isinstance(e,SolaxError) and type(e.code) is int: return 'SolaX codigo '+str(e.code)
    return 'Consulta no disponible o datos no validos'

class Service:
    def __init__(self,client,store,clock=time.time,monotonic=time.monotonic,sleep=time.sleep,public=False):
        self.client=client;self.store=store;self.clock=clock;self.mono=monotonic;self.sleep=sleep
        self.lock=threading.Lock();self.thermal_lock=threading.Lock()
        self.public=public;self.attempted={};self.active=None;self.states={};self.failed={};self.thermal=[];self.latest_labels=set();self.thermal_attempt=-float('inf');self.thermal_error=None
    def temperatures(self):
        with self.thermal_lock:
            now=int(self.clock()*1000)
            if self.client.enabled and self.mono()-self.thermal_attempt>=300:
                self.thermal_attempt=self.mono()
                try:
                    rows,_,_=normalize(self.client.query(REALTIME,dict(BASE_PARAMS)),now-600000,now+120000)
                    rows,_=dedup(rows);latest={}
                    for r in rows: latest[r['equipo']]=r
                    if not latest: raise ValueError('Sin datos vigentes')
                    # Preserve old values only when explicitly marked historical.
                    merged={r['equipo']:r for r in self.thermal};merged.update(latest)
                    self.thermal=list(merged.values());self.latest_labels=set(latest);self.thermal_error=None
                except Exception as e:self.thermal_error=safe_error(e)
            now=int(self.clock()*1000); result=[]
            # Recuperar solo el ultimo valor termico no ambiguo del respaldo de 24 h.
            # Nunca atribuirle vigencia: no forma parte de la respuesta realtime.
            backup={}
            try:
                snap=self.store.load(1)
                for item in (snap['rows'] if snap else []):
                    t=item.get('inverterTemperature'); label=item.get('equipo'); stamp=item.get('ms')
                    if type(t) not in (int,float) or not math.isfinite(t) or t==0 or type(stamp) is not int or stamp>now+120000:continue
                    if label not in backup or stamp>backup[label]['ms']:backup[label]=item
            except Exception:pass
            for label in DEVICES.values():
                r=next((r for r in self.thermal if r['equipo']==label),None)
                t=r['inverterTemperature'] if r else None
                valid=bool(r and t is not None and not (t==0 and all(r.get('acVoltage'+str(i))==0 for i in (1,2,3))) and label in self.latest_labels and -120000<=now-r['ms']<=600000 and not self.thermal_error and self.client.enabled)
                if not valid and label in backup and (not r or t is None or t==0 or backup[label]['ms']>r['ms']):
                    r=backup[label];t=r['inverterTemperature']
                result.append({'equipo':label,'temperatura_c':t,'fecha_ms':r['ms'] if r else None,'vigente':valid,'estado':'vigente' if valid else 'historico/no verificable' if r else 'sin datos'})
            return {'equipos':result,'vigentes':sum(r['vigente'] for r in result),'error':self.thermal_error if self.client.enabled else 'Integracion deshabilitada'}
    def status(self,days):
        if days not in RANGES: raise ValueError('Periodo invalido')
        snap=self.store.load(days)
        with self.lock: state=dict(self.states.get(days,{'state':'ready' if snap else 'idle'}))
        state.update(query_enabled=bool(self.client.enabled),available=snap is not None,rows=len(snap['rows']) if snap else 0,completed_ms=snap['completed_ms'] if snap else None,end_ms=snap['end_ms'] if snap else None,interval_min=RANGES[days],fresh=self.store.fresh(days,{1:3600,7:21600,30:86400}[days] if self.public else 900) if snap else False)
        return state
    def start(self,days):
        if days not in RANGES: raise ValueError('Periodo invalido')
        with self.lock:
            if not self.client.enabled:return {'state':'disabled','message':'Integracion deshabilitada'}
            if self.active is not None:return {'state':'busy','days':self.active}
            ttl={1:3600,7:21600,30:86400}[days] if self.public else 900
            if self.store.fresh(days,ttl):return {'state':'cached','message':'Ultima consulta exitosa vigente'}
            if self.public and self.mono()-self.attempted.get(days,-float('inf'))<ttl:
                return {'state':'error','message':'Consulta reciente; limite temporal de actualizacion'}
            if self.mono()-self.failed.get(days,-float('inf'))<60:return {'state':'error','message':'Consulta fallida; pausa de 60 segundos'}
            self.attempted[days]=self.mono();self.active=days;self.states[days]={'state':'running','blocks':0,'total_blocks':days*2}
        try: threading.Thread(target=self._run,args=(days,),daemon=True).start()
        except Exception:
            with self.lock:self.active=None;self.states[days]={'state':'error','message':'No se pudo iniciar'}
            raise
        return {'state':'running','days':days}
    def _run(self,days):
        end=int(self.clock()*1000);start=end-days*DAY_MS;rows=[];bad=outside=done=0
        try:
            for i in range(days*2):
                a=start+i*HALF_DAY;b=a+HALF_DAY
                doc=self.client.query(HISTORY,dict(BASE_PARAMS,startTime=a,endTime=b,timeInterval=RANGES[days]))
                r,n,o=normalize(doc,a,b);rows.extend(r);bad+=n;outside+=o;done+=1
                with self.lock:self.states[days]={'state':'running','blocks':done,'total_blocks':days*2}
                if done<days*2:self.sleep(1)
            rows,conflicts=dedup(rows)
            if not rows:raise ValueError('Sin registros')
            if not self.store.save_complete(days,start,end,done,rows,dict(sin_fecha=bad,fuera_intervalo=outside,duplicados_conflictivos=conflicts)):
                raise ValueError('Respaldo mas reciente existente')
            with self.lock:self.states[days]={'state':'ready','blocks':done,'total_blocks':days*2}
        except Exception as e:
            with self.lock:
                self.failed[days]=self.mono();self.states[days]={'state':'error','blocks':done,'total_blocks':days*2,'message':safe_error(e)}
        finally:
            with self.lock:self.active=None
