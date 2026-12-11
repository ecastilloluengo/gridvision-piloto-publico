import json
import unittest
from fusionsolar_santa import ClienteSanta, SantaError, PLANTAS

class Reply:
    def __init__(self, data, token=None):
        self.data = data
        self.headers = {'XSRF-TOKEN': token} if token else {}
    def __enter__(self): return self
    def __exit__(self, *args): return False
    def read(self): return json.dumps(self.data).encode()

class Tests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.now = 10000
        self.env = {'FUSIONSOLAR_NEW_USERNAME': 'TEST', 'FUSIONSOLAR_NEW_PASSWORD': 'fake'}
        self.fail = False
        self.only_one = False
        self.client = ClienteSanta(self.env, self.open, lambda: self.now)
    def open(self, req, timeout):
        route = req.full_url.split('/thirdData/')[-1]
        self.calls.append(route)
        if route == 'login':
            return Reply({'success': not self.fail, 'failCode': 20400 if self.fail else 0}, 'test-token')
        if route == 'getStationRealKpi':
            codes = list(PLANTAS.values())[:1] if self.only_one else list(PLANTAS.values())
            return Reply({'success': True, 'data': [{'stationCode': x[1], 'dataItemMap': {'day_power': 1, 'real_health_state': 3}} for x in codes]})
        if route == 'getDevRealKpi':
            return Reply({'success': True, 'data': [{'devId': 123, 'dataItemMap': {'active_power': 10}}]})
        raise AssertionError(route)
    def test_batch_and_cache(self):
        a = self.client.obtener('santa-leonides')
        b = self.client.obtener('santa-berta')
        self.assertEqual(self.calls, ['login', 'getStationRealKpi'])
        self.assertEqual(a['_cache_time'], b['_cache_time'])
        self.assertEqual(a['inversores'], [])
        self.assertFalse(a['_inventario_configurado'])
        self.now += 315
        self.client.obtener('santa-berta')
        self.assertEqual(self.calls, ['login', 'getStationRealKpi', 'getStationRealKpi'])
    def test_rejected_login_backoff(self):
        self.fail = True
        for k in PLANTAS:
            with self.assertRaises(SantaError): self.client.obtener(k)
        self.assertEqual(self.calls, ['login'])
        self.assertEqual(self.client.retry_after, self.now + 1800)
    def test_missing_credentials_no_network(self):
        self.env.clear()
        with self.assertRaises(SantaError): self.client.obtener('santa-berta')
        self.assertEqual(self.calls, [])
    def test_missing_station(self):
        self.only_one = True
        self.client.obtener('santa-leonides')
        with self.assertRaises(SantaError): self.client.obtener('santa-berta')
    def test_device_ids(self):
        self.env['FUSIONSOLAR_NEW_SANTA_LEONIDES_DEV_IDS'] = '123'
        a = self.client.obtener('santa-leonides')
        self.assertEqual(a['inversores'][0]['datos']['active_power'], 10)
        self.assertTrue(a['_inventario_configurado'])
        self.assertEqual(self.calls, ['login', 'getStationRealKpi', 'getDevRealKpi'])
    def test_clients_independent(self):
        other = ClienteSanta(self.env, self.open, lambda: self.now)
        self.fail = True
        with self.assertRaises(SantaError): self.client.obtener('santa-berta')
        self.fail = False
        other.obtener('santa-berta')
        self.assertIsNone(self.client.token)
        self.assertEqual(other.token, 'test-token')
    def test_refresh_failure_no_stale(self):
        self.client.obtener('santa-berta')
        self.now += 1300
        self.fail = True
        stale = self.client.obtener('santa-berta')
        self.assertTrue(stale['_desactualizado'])
        self.assertEqual(stale['_cache_time'], 10000)
    def test_rate_limit_preserves_snapshot(self):
        self.client.obtener('santa-berta')
        self.now += 315
        old = self.client.opener
        def limited(req, timeout):
            self.calls.append('limited')
            return Reply({'success': False, 'failCode': 407, 'data': 'ACCESS_FREQUENCY_IS_TOO_HIGH'})
        self.client.opener = limited
        a = self.client.obtener('santa-berta')
        self.assertTrue(a['_desactualizado'])
        self.assertEqual(a['_reintento_segundos'], 315)
        self.client.obtener('santa-leonides')
        self.assertEqual(self.calls.count('limited'), 1)
        self.now += 315
        self.client.opener = old
        self.assertFalse(self.client.obtener('santa-berta')['_desactualizado'])
    def test_bad_data_does_not_crash(self):
        def invalid(req, timeout):
            if req.full_url.endswith('/login'):
                return Reply({'success': True}, 'token')
            return Reply({'success': True, 'data': 'unexpected'})
        self.client.opener = invalid
        with self.assertRaises(SantaError): self.client.obtener('santa-berta')
    def test_snapshot_not_mutable(self):
        a = self.client.obtener('santa-berta')
        a['kpi_planta']['day_power'] = 999
        self.assertEqual(self.client.obtener('santa-berta')['kpi_planta']['day_power'], 1)
if __name__ == '__main__': unittest.main(verbosity=2)
