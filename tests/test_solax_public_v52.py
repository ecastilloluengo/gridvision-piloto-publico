import io, os, json, unittest
from types import SimpleNamespace
from unittest.mock import patch
import solax_routes_v52 as routes
from solax_service_v52 import Service

class PublicTests(unittest.TestCase):
    def call(self,path='/api/lo-aguirre/historico/1/estado',method='GET',enabled='1',origin=routes.PUBLIC_ORIGIN,host=routes.PUBLIC_HOST,headers=None,preview='0'):
        h=SimpleNamespace(path=path,server=SimpleNamespace(server_address=('0.0.0.0',10000)),client_address=('127.0.0.1',2),headers={'Host':host,'Origin':origin,'X-GV-History':'R7C',**(headers or {})},wfile=io.BytesIO(),status=None,response_headers={})
        h.send_response=lambda code:setattr(h,'status',code);h.send_header=lambda k,v:h.response_headers.update({k:v});h.end_headers=lambda:None
        s=SimpleNamespace(status=lambda d:{'state':'ready'},start=lambda d:{'state':'cached'},store=SimpleNamespace(load=lambda d:None))
        with patch.dict(os.environ,{'SOLAX_DEV_PUBLIC_ENABLED':enabled,'SOLAX_DEV_LOCAL_PREVIEW':preview}),patch.object(routes,'service',lambda:s):
            self.assertTrue(routes.handle(h,method))
        return h
    def test_off_by_default_and_wrong_host(self):
        self.assertEqual(self.call(enabled='0').status,404)
        self.assertEqual(self.call(host='example.com').status,404)
        self.assertEqual(self.call(preview='1').status,404)
    def test_origin_and_cors(self):
        h=self.call();self.assertEqual(h.status,200);self.assertEqual(h.response_headers['Access-Control-Allow-Origin'],routes.PUBLIC_ORIGIN)
        self.assertEqual(self.call(origin='https://example.com').status,403)
        self.assertEqual(self.call(origin=None).status,403)
        self.assertEqual(self.call(headers={'X-GV-History':''}).status,403)
    def test_preflight(self):
        h=self.call(method='OPTIONS',headers={'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'x-gv-history'})
        self.assertEqual(h.status,204);self.assertEqual(h.response_headers['Access-Control-Allow-Headers'],'X-GV-History')
        self.assertEqual(self.call(method='OPTIONS',headers={'Access-Control-Request-Method':'POST'}).status,403)
        self.assertEqual(self.call(method='OPTIONS',headers={'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'}).status,403)
    def test_public_scope(self):
        self.assertEqual(self.call('/api/lo-aguirre/historico/1/datos').status,404)
        self.assertEqual(self.call('/api/lo-aguirre/historico/2/estado').status,404)
        self.assertEqual(self.call('/api/lo-aguirre/historico/1/iniciar','POST').status,202)
        self.assertEqual(self.call('/api/lo-aguirre/historico/1/iniciar').status,405)
        self.assertEqual(self.call('/r7e-respaldo/1.csv',origin=None).status,404) # no stored snapshot
    def test_report_public_download(self):
        from solax_historico_store_v52 import FIELDS
        start=1800000000000;row=dict.fromkeys(FIELDS,0);row.update(equipo='INV 60 kW',ms=start,local=None,origen_potencia='suma_fases')
        h=SimpleNamespace(path='/r7e-respaldo/1.csv',server=SimpleNamespace(server_address=('0.0.0.0',10000)),client_address=('127.0.0.1',2),headers={'Host':routes.PUBLIC_HOST,'Sec-Fetch-Site':'cross-site'},wfile=io.BytesIO(),status=None,response_headers={})
        h.send_response=lambda code:setattr(h,'status',code);h.send_header=lambda k,v:h.response_headers.update({k:v});h.end_headers=lambda:None
        s=SimpleNamespace(store=SimpleNamespace(load=lambda d:dict(rows=[row],start_ms=start,end_ms=start+86400000)))
        with patch.dict(os.environ,{'SOLAX_DEV_PUBLIC_ENABLED':'1','SOLAX_DEV_LOCAL_PREVIEW':'0'}),patch.object(routes,'service',lambda:s):
            self.assertTrue(routes.handle(h,'GET'))
        self.assertEqual(h.status,200);self.assertEqual(h.response_headers['Content-Disposition'],'attachment; filename="historico_1d.csv"');self.assertIn(b'temperatura_c',h.wfile.getvalue())
    def test_global_refresh_limits(self):
        store=SimpleNamespace(fresh=lambda d,ttl:False);client=SimpleNamespace(enabled=True);clock=[0]
        s=Service(client,store,monotonic=lambda:clock[0],public=True)
        with patch('solax_service_v52.threading.Thread') as thread:
            for days,ttl in ((1,3600),(7,21600),(30,86400)):
                self.assertEqual(s.start(days)['state'],'running');s.active=None
                clock[0]+=ttl-1;self.assertEqual(s.start(days)['state'],'error');clock[0]+=1
                self.assertEqual(s.start(days)['state'],'running');s.active=None
            self.assertEqual(thread.call_count,6)
