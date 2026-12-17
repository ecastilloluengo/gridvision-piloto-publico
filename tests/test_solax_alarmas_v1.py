import unittest
from unittest.mock import patch
from solax_alarmas_v1 import AlarmMonitor, normalize, PLANT, PATH
from solax_developer_v52 import SolaxDeveloper, SolaxError

NOW = 1797524800000

def response(records, total=None, **more):
    return {'code':10000,'result':{'total':len(records) if total is None else total,
             'current':1,'plantId':PLANT,'records':records,**more}}

def alarm(**overrides):
    return {'alarmState':1,'alarmName':'PBUS_FSW_OVP','errorCode':'112',
            'alarmStartTime':'2026-12-17 12:51:30','deviceSn':'X3G060L3S08001',**overrides}


class AlarmsTest(unittest.TestCase):
    def test_normal_no_alarms(self):
        s=normalize(response([]),NOW)
        self.assertTrue(s['verificadas'])
        self.assertEqual(s['cantidad'],0)
        self.assertTrue(s['muestra_completa'])

    def test_warning_sample_normalmode_independent(self):
        s=normalize(response([alarm()]),NOW)
        self.assertEqual(s['cantidad'],1)
        self.assertEqual(s['muestra'][0]['codigo'],'112')
        self.assertEqual(s['muestra'][0]['equipo'],'INV 60 kW')
        self.assertNotIn('deviceSn',s['muestra'][0])

    def test_total_can_exceed_first_page(self):
        s=normalize(response([alarm()], total=12),NOW)
        self.assertEqual(s['cantidad'],12)
        self.assertFalse(s['muestra_completa'])

    def test_invalid_is_never_clear(self):
        for d in [response([],total=2), response([alarm(alarmState=0)]),
                  response([alarm()],plantId='wrong'),{'code':10000,'result':{}},
                  {'code':10402,'result':{}}]:
            with self.subTest(d=d),self.assertRaises(ValueError):
                normalize(d,NOW)

    def test_cache_and_failure(self):
        class C:
            def query(self,path,params):
                self.args=(path,params)
                return response([alarm()])
        c=C()
        clock=[NOW/1000]
        m=AlarmMonitor(lambda:clock[0],lambda:clock[0])
        # Refresh runs independently of API request. Check worker and no refetch on cache hit.
        m._refresh(lambda:c)
        m.last_attempt=clock[0]
        self.assertEqual(c.args,(PATH,{'plantId':PLANT,'businessType':1,'alarmState':1,'pageNo':1}))
        self.assertEqual(m.snapshot(lambda:self.fail('new call'),True)['cantidad'],1)
        self.assertFalse(m.snapshot(lambda:self.fail('disabled call'),False)['verificadas'])
        clock[0]+=181
        m.running=True
        self.assertFalse(m.snapshot(lambda:self.fail('overlapping call'),True)['verificadas'])
        def fail(): raise RuntimeError('offline')
        m._refresh(fail)
        self.assertFalse(m.last['verificadas'])
        self.assertIsNone(m.last['cantidad'])

    def test_async_cache_only_one_worker(self):
        starts=[]
        m=AlarmMonitor(lambda:NOW/1000,lambda:42)
        class Thread:
            def __init__(self,**kwargs): starts.append(kwargs)
            def start(self): pass
        with patch('solax_alarmas_v1.threading.Thread',Thread):
            self.assertFalse(m.snapshot(lambda:None,True)['verificadas'])
            self.assertFalse(m.snapshot(lambda:None,True)['verificadas'])
            self.assertEqual(len(starts),1)

    def test_developer_uses_same_token_and_preserves_existing_shapes(self):
        paths=[]
        def request(path,params,token=None):
            paths.append(path)
            if path.endswith('/oauth/token'):
                return {'code':0,'result':{'access_token':'test','expires_in':10000}}
            if path==PATH:return response([])
            return {'code':10000,'result':[]}
        c=SolaxDeveloper(env={'SOLAX_DEV_ENABLED':'1','SOLAX_DEV_CLIENT_ID':'test','SOLAX_DEV_CLIENT_SECRET':'test'},request=request,clock=lambda:1)
        self.assertIsInstance(c.query(PATH,{})['result'],dict)
        self.assertIsInstance(c.query('/openapi/v2/device/realtime_data',{})['result'],list)
        self.assertEqual(sum(p.endswith('/oauth/token') for p in paths),1)
        with self.assertRaises(SolaxError):c.query('/openapi/unknown',{})


if __name__=='__main__':unittest.main()
