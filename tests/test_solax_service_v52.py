import os,sys,tempfile,time,unittest,json,threading
from pathlib import Path
from datetime import datetime,timezone
from unittest.mock import patch
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.request import Request,urlopen
from urllib.error import HTTPError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from solax_service_v52 import *
import solax_routes_v52 as routes

class Fake:
    enabled=True
    def __init__(self,now):self.now=now;self.calls=[];self.fail=None;self.zero=False;self.only_one=False
    def query(self,path,p):
        self.calls.append((path,p))
        if self.fail:raise SolaxError(self.fail)
        stamp=p.get('startTime',self.now*1000-60000)+1000
        ids=list(DEVICES)[:1] if self.only_one else list(DEVICES)
        return {'code':10000,'result':[dict(deviceSn=sn,dataTime=datetime.fromtimestamp(stamp/1000,timezone.utc).isoformat(),inverterTemperature=0 if self.zero else 55,acPower1=0 if self.zero else 10000,acPower2=0 if self.zero else 10000,acPower3=0 if self.zero else 10000,acVoltage1=0 if self.zero else 230,acVoltage2=0 if self.zero else 230,acVoltage3=0 if self.zero else 230,acCurrent1=0,acCurrent2=0,acCurrent3=0,acFrequency1=0,totalPowerFactor=0,access_token='DO_NOT_EXPOSE') for sn in ids]}
class Tests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.now=1800000000;self.mt=0
        self.store=HistoryStore(t.name,lambda:self.now);self.fake=Fake(self.now)
        self.s=Service(self.fake,self.store,lambda:self.now,lambda:self.mt,lambda _:None)
    def wait(self):
        for i in range(300):
            with self.s.lock:
                if self.s.active is None:return
            time.sleep(.01)
        self.fail('worker timeout')
    def test_realtime_cache(self):
        self.assertEqual(self.s.temperatures()['vigentes'],3);self.s.temperatures();self.assertEqual(len(self.fake.calls),1)
    def test_zero_not_valid_realtime(self):
        self.fake.zero=True;self.assertEqual(self.s.temperatures()['vigentes'],0)
    def test_missing_after_refresh(self):
        self.s.temperatures();self.mt=301;self.fake.only_one=True
        self.assertEqual(self.s.temperatures()['vigentes'],1)
    def test_error_historical(self):
        self.s.temperatures();self.mt=301;self.fake.fail=10402
        a=self.s.temperatures();self.assertEqual(a['vigentes'],0);self.assertIn('10402',a['error']);self.assertEqual(a['equipos'][0]['temperatura_c'],55)
    def test_periods_and_cache(self):
        for days in (1,7,30):
            self.fake.calls.clear();self.assertEqual(self.s.start(days)['state'],'running');self.wait()
            a=self.s.status(days);self.assertEqual(a['state'],'ready');self.assertEqual(len(self.fake.calls),days*2)
            self.assertTrue(all(p['endTime']-p['startTime']==HALF_DAY and p['timeInterval']==RANGES[days] for _,p in self.fake.calls))
            self.assertEqual(self.s.start(days)['state'],'cached');self.assertNotIn('DO_NOT_EXPOSE',json.dumps(self.store.load(days)))
    def test_error_preserves_previous(self):
        self.s.start(1);self.wait();before=self.store.load(1);self.now+=901;self.mt+=901;self.fake.fail=10402
        self.s.start(1);self.wait();self.assertEqual(self.s.status(1)['state'],'error');self.assertEqual(self.store.load(1),before);self.assertEqual(self.s.start(1)['state'],'error')
    def test_zeros_and_phase_power(self):
        self.fake.zero=True;self.s.start(1);self.wait();rows=self.store.load(1)['rows'];self.assertEqual(rows[0]['inverterTemperature'],0);self.assertEqual(rows[0]['potencia_kw'],0);self.assertTrue(zero_unverified(rows[0]))
    def test_disabled(self):
        self.fake.enabled=False;self.assertEqual(self.s.start(1)['state'],'disabled');self.s.temperatures();self.assertEqual(self.fake.calls,[])
    def test_backup_temperature_never_current(self):
        self.s.start(1);self.wait();self.fake.enabled=False;self.fake.calls.clear()
        a=self.s.temperatures();self.assertEqual(a['vigentes'],0)
        self.assertTrue(all(r['temperatura_c']==55 and not r['vigente'] for r in a['equipos']))
        self.assertEqual(self.fake.calls,[])
    def test_backup_zero_not_displayed(self):
        self.fake.zero=True;self.s.start(1);self.wait();self.fake.enabled=False
        self.assertTrue(all(r['temperatura_c'] is None for r in self.s.temperatures()['equipos']))
    def test_query_mode(self):
        self.assertIs(self.s.status(1)['query_enabled'],True)
        self.fake.enabled=False
        self.assertIs(self.s.status(1)['query_enabled'],False)
        self.assertEqual(self.s.start(1)['state'],'disabled');self.assertEqual(self.fake.calls,[])
    def test_route_guard_and_status(self):
        class H(BaseHTTPRequestHandler):
            def do_GET(self):
                if not routes.handle(self,'GET'):self.send_error(404)
            def do_POST(self):
                if not routes.handle(self,'POST'):self.send_error(404)
            def log_message(self,*args):pass
        with ThreadingHTTPServer(('127.0.0.1',0),H) as server:
            t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
            try:
                url=f'http://127.0.0.1:{server.server_port}/api/lo-aguirre/historico/1/'
                def call(path,headers=None,method='GET'):
                    try:
                        with urlopen(Request(url+path,headers=headers or {},method=method),timeout=2) as r:return r.status,json.load(r)
                    except HTTPError as e:
                        with e:return e.code,json.load(e)
                with patch.dict(os.environ,{'SOLAX_DEV_LOCAL_PREVIEW':'0'}),patch.object(routes,'service',lambda:self.s):
                    self.assertEqual(call('estado',{'X-GV-History':'R7C'})[0],404)
                with patch.dict(os.environ,{'SOLAX_DEV_LOCAL_PREVIEW':'1'}),patch.object(routes,'service',lambda:self.s):
                    self.assertEqual(call('estado')[0],403);self.assertEqual(call('estado',{'X-GV-History':'R7C','Origin':'https://example.com'})[0],404)
                    self.assertEqual(call('iniciar',{'X-GV-History':'R7C'})[0],405)
                    self.assertEqual(call('estado',{'X-GV-History':'R7C'})[1]['state'],'idle');self.assertEqual(self.fake.calls,[])
                    self.assertEqual(call('iniciar',{'X-GV-History':'R7C'},'POST')[0],202);self.wait();self.assertEqual(call('datos',{'X-GV-History':'R7C'})[1]['blocks'],2)
            finally:server.shutdown();t.join()
class HistoryTimingTests(unittest.TestCase):
    def ms(self,iso):return timestamp(iso,True)
    def sample(self,raw='2026-12-28T17:48:20Z',local='2026-12-28 13:48:20',power=0):
        return dict(deviceSn=list(DEVICES)[-1],dataTime=raw,plantLocalTime=local,
                    inverterTemperature=66,totalActivePower=power,acVoltage1=0,
                    acCurrent1=0,secret='not exported')
    def normal(self,*samples,block=None,window=None):
        window=window or (self.ms('2026-12-28T15:00:00Z'),self.ms('2026-12-28T20:00:00Z'))
        return normalize_history(dict(code=10000,result=list(samples)),*(block or window),window)
    def test_observed_shift_and_zero_preserved(self):
        rows,bad,out,u=self.normal(self.sample())
        self.assertEqual((bad,out,u),(0,0,0))
        self.assertEqual(rows[0]['ms'],self.ms('2026-12-28T16:48:20Z'))
        self.assertEqual(rows[0]['origen_hora'],'local_corregida')
        self.assertEqual(rows[0]['data_time_original'],'2026-12-28T17:48:20Z')
        self.assertEqual(rows[0]['potencia_kw'],0)
        self.assertEqual(rows[0]['inverterTemperature'],66)
        self.assertNotIn('secret',rows[0])
    def test_recovery_same_hour_and_missing_local(self):
        sample=self.sample('2026-12-28T18:13:22Z','2026-12-28 15:13:22',49720)
        rows,*_=self.normal(sample,self.sample('2026-12-28T18:18:22Z',None,53760))
        self.assertEqual([r['origen_hora'] for r in rows],['local_coincidente','utc_sin_local'])
        self.assertEqual([r['potencia_kw'] for r in rows],[49.72,53.76])
    def test_other_discrepancies_rejected(self):
        for local in ('2026-12-28 12:48:20','2026-12-28 15:48:20','bad','2026-12-28'):
            with self.subTest(local=local):
                rows,bad,out,u=self.normal(self.sample(local=local))
                self.assertEqual((rows,bad,out,u),([],0,0,1))
    def test_missing_utc_not_guessed(self):
        rows,bad,out,u=self.normal(self.sample(raw='bad'))
        self.assertEqual((rows,bad,out,u),([],1,0,0))
    def test_cross_internal_block_accepted_but_outer_boundary_rejected(self):
        block=(self.ms('2026-12-28T17:00:00Z'),self.ms('2026-12-28T20:00:00Z'))
        rows,bad,out,u=self.normal(self.sample(),block=block)
        self.assertEqual(len(rows),1);self.assertLess(rows[0]['ms'],block[0])
        rows,bad,out,u=self.normal(self.sample(),block=block,window=block)
        self.assertEqual((rows,bad,out,u),([],0,1,0))
    def test_realtime_timestamp_unmodified(self):
        rows,bad,out=normalize({'code':10000,'result':[self.sample()]},self.ms('2026-12-28T17:00:00Z'),self.ms('2026-12-28T18:00:00Z'))
        self.assertEqual(rows[0]['ms'],self.ms('2026-12-28T17:48:20Z'))
        self.assertNotIn('origen_hora',rows[0])
    def test_dst_ambiguous_and_nonexistent_not_guessed(self):
        # Chile folds 23:00 at autumn transition; only exact UTC match is safe.
        self.assertEqual(history_time({'plantLocalTime':'2026-04-04 23:30:00'},self.ms('2026-04-05T02:30:00Z'))[1],'local_coincidente')
        self.assertEqual(history_time({'plantLocalTime':'2026-04-04 23:30:00'},self.ms('2026-04-05T04:30:00Z')),(None,None))
        self.assertEqual(history_time({'plantLocalTime':'2026-09-06 00:30:00'},self.ms('2026-09-06T04:30:00Z')),(None,None))
    def test_conflicting_corrected_collision_removed(self):
        rows,*_=self.normal(self.sample(),self.sample('2026-12-28T16:48:20Z','2026-12-28 13:48:20',1000))
        clean,conflicts=dedup(rows)
        self.assertEqual((clean,conflicts),([],1))
    def test_original_and_counters_survive_store_and_csv(self):
        import csv,io
        from solax_report_v52 import make_outputs
        from solax_dashboard_v2 import dashboard_html
        rows,*_=self.normal(self.sample())
        end=self.ms('2026-12-28T20:00:00Z')
        with tempfile.TemporaryDirectory() as tmp:
            store=HistoryStore(tmp,lambda:end/1000)
            counters=dict(sin_fecha=0,fuera_intervalo=0,duplicados_conflictivos=0,horas_corregidas=1,horas_sin_local=0,horas_no_verificables=0)
            store.save_complete(1,end-DAY_MS,end,2,rows,counters)
            snap=store.load(1)
            self.assertEqual(snap['rows'][0]['data_time_original'],self.sample()['dataTime'])
            _,data=make_outputs(snap['rows'],end-DAY_MS,end,1,'Prueba')
            r=next(csv.DictReader(io.StringIO(data.decode('utf-8-sig')),delimiter=';'))
            self.assertEqual(r['fecha_utc'],'2026-12-28T16:48:20+00:00')
            self.assertEqual(r['data_time_original'],self.sample()['dataTime'])
            self.assertEqual(r['origen_hora'],'local_corregida')
            self.assertIn('Validación horaria: fecha local contrastada con UTC.',dashboard_html(snap,1).decode())
            with self.assertRaises(ValueError):
                store.save_complete(1,end-DAY_MS,end,2,rows,dict(counters,horas_corregidas=0))

if __name__=='__main__':unittest.main(verbosity=2)
