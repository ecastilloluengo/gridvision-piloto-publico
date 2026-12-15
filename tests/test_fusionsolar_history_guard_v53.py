import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from fusionsolar_history_guard_v53 import config, attempt
from fusionsolar_history_probe_v53 import TARGETS

class GuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.marker = Path(self.tmp.name)/'once'
        self.now = 1000
        self.calls = []
        self.ns = dict(fusionsolar_cache_lock=threading.Lock(), fusionsolar_cache_time=880,
                       fusionsolar_northbound_blocked_until=0, fusionsolar_token='test', fusionsolar_token_expiry=2000,
                       fusionsolar_cache={'techo': {'inversores':[{'devId': TARGETS['techo'], 'datos':{'temperature':1}}]}})
        self.santa = SimpleNamespace(lock=threading.Lock(), cache_time=880, last_error=None, retry_after=0,
                                     meter_gap_until=0, alarm_next=1500, alarms_enabled=True, meters_enabled=True,
                                     meter_next={'a':1500,'b':1500}, token='test2',token_expiry=2000,opener=None,
                                     cache={'santa-berta': {'inversores':[{'devId':TARGETS['santa-berta'],'datos':{'temperature':2}}]}})
        self.ns['cliente_santa']=self.santa
    def fake(self, plant, token, opener, now):
        self.calls.append((plant,token))
        return {'estado':'DATOS_RECIBIDOS'}
    def run_attempt(self,target='techo',until=1200):
        return attempt(self.ns,target,until,self.marker,clock=lambda:self.now,call=self.fake)
    def test_config_disabled(self):
        self.assertIsNone(config({},1000))
        self.assertIsNone(config({'FUSIONSOLAR_HISTORY_PILOT_TARGET':'x','FUSIONSOLAR_HISTORY_PILOT_UNTIL':'1200'},1000))
    def test_config_window(self):
        for value in ('bad','999','2801'):
            self.assertIsNone(config({'FUSIONSOLAR_HISTORY_PILOT_TARGET':'techo','FUSIONSOLAR_HISTORY_PILOT_UNTIL':value},1000))
        self.assertEqual(config({'FUSIONSOLAR_HISTORY_PILOT_TARGET':'techo','FUSIONSOLAR_HISTORY_PILOT_UNTIL':'1200'},1000),('techo',1200))
    def test_old_once(self):
        self.assertEqual(self.run_attempt()['estado'],'DATOS_RECIBIDOS')
        self.assertEqual(self.run_attempt()['estado'],'PILOTO_YA_INTENTADO')
        self.assertEqual(self.calls,[('techo','test')])
    def test_no_token(self):
        self.ns['fusionsolar_token']=''
        self.assertIsNone(self.run_attempt())
        self.assertFalse(self.marker.exists())
    def test_stale_or_blocked(self):
        self.ns['fusionsolar_cache_time']=600
        self.assertIsNone(self.run_attempt())
        self.ns['fusionsolar_cache_time']=880
        self.ns['fusionsolar_northbound_blocked_until']=1100
        self.assertIsNone(self.run_attempt())
    def test_busy(self):
        with self.ns['fusionsolar_cache_lock']:
            self.assertIsNone(self.run_attempt())
        self.assertEqual(self.calls,[])
    def test_santa_existing_session(self):
        self.assertEqual(self.run_attempt('santa-berta')['estado'],'DATOS_RECIBIDOS')
        self.assertEqual(self.calls,[('santa-berta','test2')])
    def test_santa_wait_for_meter(self):
        self.santa.meter_next['a']=1010
        self.assertIsNone(self.run_attempt('santa-berta'))
        self.assertFalse(self.marker.exists())
    def test_expired(self):
        self.assertEqual(self.run_attempt(until=999)['estado'],'VENTANA_EXPIRADA')
        self.assertEqual(self.calls,[])
    def test_inventory(self):
        self.ns['fusionsolar_cache']={}
        self.assertIsNone(self.run_attempt())
    def test_token_expiry(self):
        self.ns['fusionsolar_token_expiry']=1059
        self.assertIsNone(self.run_attempt())

if __name__=='__main__': unittest.main()
