import unittest
import csv, io
from solax_report_v52 import make_outputs, rounded_bounds
from solax_historico_store_v52 import FIELDS

class Tests(unittest.TestCase):
    def test_bounds(self):
        self.assertEqual(rounded_bounds([0,85],'temperature'),(0,100,20))
        self.assertEqual(rounded_bounds([0,56],'power'),(0,60,10))
        self.assertEqual(rounded_bounds([-5,15],'power'),(-10,20,10))
    def test_report(self):
        start=1797200000000; end=start+86400000
        base=dict.fromkeys(FIELDS,0);base.update(equipo='INV 60 kW',ms=start,local=None,origen_potencia='suma_fases')
        second=dict(base,ms=start+300000,inverterTemperature=85,potencia_kw=50)
        doc,data=make_outputs([base,second],start,end,1,'Prueba sintetica')
        html=doc.decode();self.assertIn('85,0',html);self.assertIn('1 ceros térmicos',html);self.assertIn('>0</text>',html);self.assertIn('R7F.1',html)
        rows=list(csv.DictReader(io.StringIO(data.decode('utf-8-sig')),delimiter=';'))
        self.assertEqual(rows[0]['temperatura_c'],'0');self.assertEqual(rows[0]['temperatura_para_analisis_c'],'');self.assertEqual(rows[1]['temperatura_para_analisis_c'],'85')
    def test_no_data(self):
        start=1797200000000;doc,_=make_outputs([],start,start+86400000,1,'Prueba')
        self.assertIn('Sin datos para este gráfico',doc.decode())

    def test_report_routes(self):
        import os, json
        from types import SimpleNamespace
        from unittest.mock import patch
        import solax_routes_v52 as routes
        def call(path, enabled='1', bind='127.0.0.1', origin=None, site=None, method='GET'):
            h=SimpleNamespace(path=path,server=SimpleNamespace(server_address=(bind,8798)),client_address=('127.0.0.1',1),headers={'Host':'127.0.0.1:8798','Origin':origin,'Sec-Fetch-Site':site},wfile=io.BytesIO(),status=None)
            h.send_response=lambda code:setattr(h,'status',code);h.send_header=lambda *a:None;h.end_headers=lambda:None
            start=1797200000000;row=dict.fromkeys(FIELDS,0);row.update(equipo='INV 60 kW',ms=start,local=None,origen_potencia='suma_fases')
            snap=dict(rows=[row],start_ms=start,end_ms=start+86400000)
            fake=SimpleNamespace(store=SimpleNamespace(load=lambda d:snap if d==1 else None))
            with patch.dict(os.environ,{'SOLAX_DEV_LOCAL_PREVIEW':enabled}),patch.object(routes,'service',lambda:fake):
                self.assertTrue(routes.handle(h,method))
            return h.status,h.wfile.getvalue()
        self.assertEqual(call('/r7e-respaldo/1.html',enabled='0')[0],404)
        self.assertEqual(call('/r7e-respaldo/1.html',bind='0.0.0.0')[0],404)
        self.assertEqual(call('/r7e-respaldo/1.html',origin='https://example.com')[0],404)
        self.assertEqual(call('/r7e-respaldo/1.html',site='cross-site')[0],403)
        self.assertEqual(call('/r7e-respaldo/1.html',method='POST')[0],405)
        self.assertEqual(call('/r7e-respaldo/7.html')[0],404)
        code,body=call('/r7e-respaldo/1.html');self.assertEqual(code,200);self.assertIn(b'R7F.1',body)
        code,body=call('/r7e-respaldo/1.csv');self.assertEqual(code,200);self.assertIn(b'temperatura_c',body)
