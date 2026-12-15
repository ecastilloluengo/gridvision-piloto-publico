"""Offline tests, exclusively fabricated tokens and API responses."""
import unittest
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from solax_developer_v52 import SolaxDeveloper, SolaxError, TOKEN_PATH

PATH = '/openapi/v2/device/realtime_data'
class Tests(unittest.TestCase):
    def setUp(self):
        self.t=0; self.calls=[]; self.code=10000; self.auth_code=0
        self.env={'SOLAX_DEV_ENABLED':'1','SOLAX_DEV_CLIENT_ID':'fake_id','SOLAX_DEV_CLIENT_SECRET':'fake_secret'}
        def fake(path, params, token=None):
            self.calls.append(path)
            if path == TOKEN_PATH: return {'code':self.auth_code,'result':{'access_token':'fake-token','expires_in':3600}}
            return {'code':self.code,'result':[]}
        self.client=SolaxDeveloper(self.env,fake,lambda:self.t)
    def query(self):return self.client.query(PATH,{})
    def test_disabled(self):
        self.env['SOLAX_DEV_ENABLED']='0'
        with self.assertRaises(SolaxError): self.query()
        self.assertEqual(self.calls,[])
    def test_missing_credentials(self):
        del self.env['SOLAX_DEV_CLIENT_SECRET']
        with self.assertRaises(SolaxError): self.query()
        self.assertEqual(self.calls,[])
    def test_token_reuse(self):
        self.query(); self.query(); self.assertEqual(self.calls,[TOKEN_PATH,PATH,PATH])
    def test_renew_before_expiry(self):
        self.query(); self.t=3301; self.query(); self.assertEqual(self.calls.count(TOKEN_PATH),2)
    def test_rejection_cooldown(self):
        self.auth_code=10400
        for _ in range(3):
            with self.assertRaises(SolaxError): self.query()
        self.assertEqual(self.calls,[TOKEN_PATH])
    def test_invalid_token_no_immediate_retry(self):
        self.code=10402
        with self.assertRaisesRegex(SolaxError,'10402'): self.query()
        with self.assertRaises(SolaxError): self.query()
        self.assertEqual(self.calls,[TOKEN_PATH,PATH])
        self.t=301; self.code=10000; self.query(); self.assertEqual(self.calls.count(TOKEN_PATH),2)
    def test_permission_error_no_renewal(self):
        self.code=10403
        for _ in range(2):
            with self.assertRaisesRegex(SolaxError,'10403'):self.query()
        self.assertEqual(self.calls.count(TOKEN_PATH),1)
    def test_path_restricted(self):
        with self.assertRaises(SolaxError):self.client.query('/other',{})
        self.assertEqual(self.calls,[])
if __name__=='__main__':unittest.main(verbosity=2)
