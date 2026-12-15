import io
import json
import unittest
from fusionsolar_history_probe_v53 import probe, summarize, TARGETS

class ProbeTests(unittest.TestCase):
    def test_single_request_and_fields(self):
        calls = []
        def fake(req, timeout):
            p = json.loads(req.data)
            calls.append(p)
            self.assertEqual(req.get_method(), 'POST')
            self.assertEqual(p['devIds'], TARGETS['techo'])
            self.assertEqual(p['endTime'] - p['startTime'], 3600000)
            return io.BytesIO(json.dumps({'success': True, 'data': [
                {'devId': p['devIds'], 'collectTime': p['startTime'], 'dataItemMap': {'temperature': 0, 'active_power': None}},
                {'devId': p['devIds'], 'collectTime': p['startTime']+300000, 'dataItemMap': {'temperature': 55, 'active_power': 12}}
            ]}).encode())
        result = probe('techo', 'mock-token', fake, now=1800000000)
        self.assertEqual(len(calls), 1)
        self.assertEqual(result['registros'], 2)
        self.assertEqual(result['variables']['temperature']['numericos'], 2)
        self.assertEqual(result['variables']['active_power']['numericos'], 1)
        self.assertEqual(result['intervalos_segundos'], [300])
    def test_no_token(self):
        self.assertEqual(probe('techo', '', None)['estado'], 'SIN_SESION_VIGENTE')
    def test_wrong_plant(self):
        with self.assertRaises(ValueError): probe('paidahuen', 'mock', None)
    def test_rejection(self):
        self.assertEqual(summarize({'success':False,'failCode':407},'1',0,100)['codigo'],'407')
    def test_bad_format(self):
        self.assertEqual(summarize({'success':True,'data':{}},'1',0,100)['estado'],'FORMATO_NO_RECONOCIDO')
    def test_duplicates_wrong_id(self):
        row={'devId':'1','collectTime':50,'dataItemMap':{'temperature':1}}
        r=summarize({'success':True,'data':[row,row,dict(row,devId='2'),dict(row,collectTime=200)]},'1',0,100)
        self.assertEqual((r['registros'],r['duplicados'],r['rechazados']),(1,1,2))
    def test_empty(self):
        self.assertEqual(summarize({'success':True,'data':[]},'1',0,100)['estado'],'SIN_DATOS_VALIDOS')
    def test_no_retry_no_secret(self):
        calls=[]
        def bad(*a,**k):
            calls.append(1)
            raise OSError('secret-data')
        r=probe('santa-berta','secret-token',bad,now=1800000000)
        self.assertEqual(len(calls),1)
        self.assertNotIn('secret',json.dumps(r))

if __name__ == '__main__': unittest.main()
