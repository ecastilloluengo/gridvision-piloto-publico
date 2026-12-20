import io
import json
import os
import re
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import solax_routes_v52 as routes
from solax_dashboard_v2 import dashboard_html, CHART_FIELDS
from solax_historico_store_v52 import FIELDS, RANGES, DAY_MS
from solax_report_v52 import make_outputs, TZ


def example(days=1):
    start=1797450000000
    rows=[]
    for i, label in enumerate(('INV 60 kW','INV 40 kW','INV 50 kW')):
        for j in range(8):
            row=dict.fromkeys(FIELDS, 0)
            row.update(equipo=label, ms=start+j*RANGES[days]*60000, local=None,
                       origen_potencia='totalActivePower', deviceSn='NO_EXPORTAR_SN', token='NO_EXPORTAR_TOKEN')
            if j:
                row.update(inverterTemperature=32+j+i, potencia_kw=j*2.5, acVoltage1=231+i,
                           acVoltage2=232,acVoltage3=233,acCurrent1=12+j,acCurrent2=12,acCurrent3=13,
                           gridFrequency=50,acFrequency1=50,acFrequency2=50,acFrequency3=50,totalPowerFactor=.99)
            if j==1:row['inverterTemperature']=None
            rows.append(row)
    return {'rows':rows,'start_ms':start,'end_ms':start+days*DAY_MS,'completed_ms':start+days*DAY_MS+60000,
            'counters':{'sin_fecha':1,'fuera_intervalo':2,'duplicados_conflictivos':0}}


class DashboardTests(unittest.TestCase):
    def call(self,path='/r7e-respaldo/1-dashboard.html', method='GET', snapshot=None, enabled='1', origin=None, host=routes.PUBLIC_HOST, preview='0'):
        h=SimpleNamespace(path=path,server=SimpleNamespace(server_address=('0.0.0.0',10000)),client_address=('127.0.0.1',2),headers={'Host':host,**({'Origin':origin} if origin else {})},wfile=io.BytesIO(),status=None,response_headers={})
        h.send_response=lambda code:setattr(h,'status',code);h.send_header=lambda k,v:h.response_headers.update({k:v});h.end_headers=lambda:None
        # Expose only load(): a network query or start() would fail the test.
        s=SimpleNamespace(store=SimpleNamespace(load=lambda d:snapshot))
        with patch.dict(os.environ,{'SOLAX_DEV_PUBLIC_ENABLED':enabled,'SOLAX_DEV_LOCAL_PREVIEW':preview}),patch.object(routes,'service',lambda:s):
            self.assertTrue(routes.handle(h,method))
        return h

    def test_dashboard_safe_snapshot(self):
        snap=example();data=dashboard_html(snap,1).decode()
        payload=json.loads(re.search(r'<script id="gv-dashboard-data" type="application/json">(.*?)</script>',data,re.S).group(1))
        self.assertEqual(len(payload['rows']),24)
        self.assertEqual(payload['rows'][0]['zero'],True)
        self.assertEqual(payload['rows'][1]['inverterTemperature'],None)
        self.assertEqual(set(payload['rows'][0]),set(CHART_FIELDS)|{'eq','ms','zero'})
        self.assertEqual(payload['zone'],getattr(TZ,'key','UTC'))
        self.assertNotIn('NO_EXPORTAR_SN',data);self.assertNotIn('NO_EXPORTAR_TOKEN',data)
        self.assertIn('1.html',data);self.assertIn('1.csv',data);self.assertIn('1.xlsx',data)
        for name in ('temp','power','metric','scatter'):
            self.assertIn(f'id="{name}-tools"',data)
            self.assertIn(f'id="{name}-scope"',data)
            self.assertIn(f'id="{name}-article"',data)
            self.assertIn(f'id="{name}-home"',data)
        self.assertIn('id="print-pdf"',data);self.assertIn('@media print',data)
        self.assertIn('beforeprint',data)
        for name in ('visual-scale','chart-layout','compare-open','compare-dialog','compare-first','compare-second','compare-grid','compare-fullscreen'):
            self.assertEqual(data.count(f'id="{name}"'),1)
        self.assertIn('Dashboard histórico PFV V2.3',data)
        for name in ('mobile-filters-toggle','global-filter-grid','mobile-selection','compare-details'):
            self.assertEqual(data.count(f'id="{name}"'),1)
        self.assertIn('orientation:landscape',data)
        self.assertIn('touch-action:pan-y pinch-zoom',data)
        self.assertNotIn('@@',data)

    def test_routing_read_only_and_security(self):
        for days in (1,7,30):
            h=self.call(f'/r7e-respaldo/{days}-dashboard.html',snapshot=example(days))
            self.assertEqual(h.status,200)
            self.assertIn('text/html',h.response_headers['Content-Type'])
            self.assertIn("connect-src 'none'",h.response_headers['Content-Security-Policy'])
            self.assertIn('no-store',h.response_headers['Cache-Control'])
        for kwargs,expected in [({'enabled':'0'},404),({'host':'other.example'},404),({'preview':'1'},404),({'origin':'https://other.example'},403),({'method':'POST'},405)]:
            self.assertEqual(self.call(snapshot=example(),**kwargs).status,expected)
        self.assertEqual(self.call('/r7e-respaldo/2-dashboard.html',snapshot=example()).status,404)
        self.assertEqual(self.call().status,404)
        self.assertEqual(self.call('/api/lo-aguirre/historico/1/datos',snapshot=example(),origin=routes.PUBLIC_ORIGIN).status,404)

    def test_classic_and_csv_unchanged(self):
        snap=example()
        old_html,old_csv=make_outputs(snap['rows'],snap['start_ms'],snap['end_ms'],1,'Respaldo SQLite del ultimo historico exitoso. No es telemetria en vivo.')
        self.assertEqual(self.call('/r7e-respaldo/1.html',snapshot=snap).wfile.getvalue(),old_html)
        self.assertEqual(self.call('/r7e-respaldo/1.csv',snapshot=snap).wfile.getvalue(),old_csv)
        self.assertIn(b'temperatura_para_analisis_c',old_csv)
        xlsx=self.call('/r7e-respaldo/1.xlsx',snapshot=snap)
        self.assertEqual(xlsx.status,200)
        self.assertTrue(xlsx.wfile.getvalue().startswith(b'PK'))

if __name__=='__main__':unittest.main()
