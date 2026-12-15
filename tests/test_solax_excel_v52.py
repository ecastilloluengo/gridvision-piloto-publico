import csv, io, os, unittest, zipfile
from types import SimpleNamespace
from unittest.mock import patch
from xml.etree import ElementTree as ET
import solax_routes_v52 as routes
from solax_historico_store_v52 import FIELDS, DAY_MS
from solax_report_v52 import make_outputs
from solax_excel_v52 import make_excel, HEADERS

NS={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main','c':'http://schemas.openxmlformats.org/drawingml/2006/chart'}

def snapshot(days):
    start=1796000000000
    rows=[]
    for label in ('INV 60 kW','INV 40 kW','INV 50 kW'):
        for i,(t,p) in enumerate([(0,0),(44.5,12.25),(None,18),(61,20)]):
            r=dict.fromkeys(FIELDS,0);r.update(equipo=label,ms=start+i*3600000,local=None,origen_potencia='suma_fases',inverterTemperature=t,potencia_kw=p)
            rows.append(r)
    return dict(rows=rows,start_ms=start,end_ms=start+DAY_MS*days,counters={})

class ExcelTests(unittest.TestCase):
    def test_workbook_sheets_and_charts(self):
        for days in (1,7,30):
            with zipfile.ZipFile(io.BytesIO(make_excel(snapshot(days),days))) as z:
                self.assertIsNone(z.testzip())
                wb=ET.fromstring(z.read('xl/workbook.xml'))
                self.assertEqual([e.get('name') for e in wb.findall('m:sheets/m:sheet',NS)],['RESUMEN','DATA','INV 60 kW','INV 40 kW','INV 50 kW','GRÁFICOS','CALIDAD DE DATOS'])
                self.assertEqual(len([n for n in z.namelist() if n.startswith('xl/charts/chart') and n.endswith('.xml')]),3)
                for n in z.namelist():
                    if n.endswith('.xml'):ET.fromstring(z.read(n))
    def test_numeric_data_zero_and_missing(self):
        with zipfile.ZipFile(io.BytesIO(make_excel(snapshot(1),1))) as z:
            sheet=ET.fromstring(z.read('xl/worksheets/sheet3.xml'))
            cells={e.get('r'):e for e in sheet.findall('.//m:c',NS)}
            def value(key):return cells[key].findtext('m:v',namespaces=NS) if key in cells else None
            self.assertEqual(value('E5'),'0');self.assertIsNone(value('F5'))
            self.assertEqual(value('F6'),'44.5');self.assertEqual(value('H6'),'12.25')
            self.assertIsNone(value('E7'));self.assertEqual(value('H7'),'18')
            self.assertEqual(cells['B5'].get('t'),None)
            self.assertEqual(len(HEADERS),len(set(HEADERS)))
    def test_csv_unique_headers(self):
        s=snapshot(1);_,raw=make_outputs(s['rows'],s['start_ms'],s['end_ms'],1,'test')
        cols=next(csv.reader(io.StringIO(raw.decode('utf-8-sig')),delimiter=';'))
        self.assertEqual(cols.count('potencia_kw'),1)
    def test_public_excel_download(self):
        for days in (1,7,30):
            h=SimpleNamespace(path=f'/r7e-respaldo/{days}.xlsx',server=SimpleNamespace(server_address=('0.0.0.0',10000)),client_address=('127.0.0.1',2),headers={'Host':routes.PUBLIC_HOST},wfile=io.BytesIO(),status=None,response_headers={})
            h.send_response=lambda code:setattr(h,'status',code);h.send_header=lambda k,v:h.response_headers.update({k:v});h.end_headers=lambda:None
            s=SimpleNamespace(store=SimpleNamespace(load=lambda d:snapshot(d)))
            with patch.dict(os.environ,{'SOLAX_DEV_PUBLIC_ENABLED':'1','SOLAX_DEV_LOCAL_PREVIEW':'0'}),patch.object(routes,'service',lambda:s):
                self.assertTrue(routes.handle(h,'GET'))
            self.assertEqual(h.status,200);self.assertEqual(h.response_headers['Content-Disposition'],f'attachment; filename="historico_{days}d.xlsx"')
            self.assertEqual(h.response_headers['Content-Type'],'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            self.assertTrue(zipfile.is_zipfile(io.BytesIO(h.wfile.getvalue())))
    def test_public_guard(self):
        h=SimpleNamespace(path='/r7e-respaldo/1.xlsx',server=SimpleNamespace(server_address=('0.0.0.0',10000)),client_address=('127.0.0.1',2),headers={'Host':routes.PUBLIC_HOST},wfile=io.BytesIO(),status=None,response_headers={})
        h.send_response=lambda code:setattr(h,'status',code);h.send_header=lambda k,v:h.response_headers.update({k:v});h.end_headers=lambda:None
        with patch.dict(os.environ,{'SOLAX_DEV_PUBLIC_ENABLED':'0','SOLAX_DEV_LOCAL_PREVIEW':'0'}),patch.object(routes,'service',side_effect=AssertionError('no service')):
            self.assertTrue(routes.handle(h,'GET'))
        self.assertEqual(h.status,404)
