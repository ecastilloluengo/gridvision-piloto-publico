import json, unittest
from fusionsolar_santa import ClienteSanta, MEDIDORES, PLANTAS
from test_fusionsolar_santa import Reply

class MeterTests(unittest.TestCase):
    def setUp(self):
        self.now=10000; self.calls=[]; self.fail=False; self.missing=False
        self.c=ClienteSanta({'FUSIONSOLAR_NEW_USERNAME':'test','FUSIONSOLAR_NEW_PASSWORD':'test'}, self.open, lambda:self.now, meters_enabled=True)
    def open(self,req,timeout):
        route=req.full_url.rsplit('/',1)[-1]; d=json.loads(req.data); self.calls.append((route,d))
        if route=='login': return Reply({'success':True},'token')
        if route=='getStationRealKpi': return Reply({'success':True,'data':[{'stationCode':p[1],'dataItemMap':{'day_power':1}} for p in PLANTAS.values()]})
        if route=='getDevRealKpi':
            if self.fail: return Reply({'success':False,'failCode':407})
            return Reply({'success':True,'data':[] if self.missing else [{'devId':d['devIds'],'dataItemMap':{'active_power':68966 if d['devTypeId']==47 else 102460,'reactive_power':32348 if d['devTypeId']==47 else -550,'power_factor':-0.902,'a_u':None,'b_u':238.1,'b_i':107.97,'grid_frequency':49.83,'active_cap':19163.53}}]})
        raise AssertionError(route)
    def test_types_spacing_and_cache(self):
        a=self.c.obtener('santa-leonides'); self.assertFalse(a['medidor']['verificado'])
        self.now+=75; a=self.c.obtener('santa-leonides')['medidor']; self.assertTrue(a['verificado']); self.assertEqual(a['valores']['potencia_activa_kw'],68.966); self.assertIsNone(a['valores']['tension_a_v'])
        self.assertEqual(a['valores']['factor_potencia'],-0.902)
        self.assertFalse(self.c.obtener('santa-berta')['medidor']['verificado'])
        self.now+=95; b=self.c.obtener('santa-berta')['medidor']; self.assertTrue(b['verificado']); self.assertEqual(b['valores']['potencia_reactiva_kvar'],-0.55)
        self.assertEqual([(d['devIds'],d['devTypeId']) for r,d in self.calls if r=='getDevRealKpi'],[(str(MEDIDORES['santa-leonides'][0]),47),(str(MEDIDORES['santa-berta'][0]),17)])
        b['valores']['potencia_activa_kw']=0; self.assertEqual(self.c.obtener('santa-berta')['medidor']['valores']['potencia_activa_kw'],102.46)
    def test_rate_limit_does_not_erase_generation(self):
        self.c.obtener('santa-leonides'); self.fail=True; self.now+=75
        a=self.c.obtener('santa-leonides'); self.assertFalse(a['medidor']['verificado']); self.assertFalse(a['_desactualizado']); self.assertEqual(a['kpi_planta']['day_power'],1)
        self.assertFalse(self.c.obtener('santa-berta')['medidor']['verificado']); self.assertEqual(sum(r=='getDevRealKpi' for r,d in self.calls),1)
    def test_missing_device(self):
        self.c.obtener('santa-leonides'); self.missing=True; self.now+=75
        self.assertFalse(self.c.obtener('santa-leonides')['medidor']['verificado'])
    def test_expired_and_invalid(self):
        self.c.obtener('santa-leonides'); self.now+=75; self.c.obtener('santa-leonides')
        self.now+=1200; m=self.c._estado_medidor('santa-leonides'); self.assertFalse(m['verificado']); self.assertEqual(m['valores'],{})
        n=self.c._normalizar_medidor({'active_power':float('nan'),'power_factor':2,'a_i':False,'b_u':-3,'reactive_power':0})
        self.assertIsNone(n['potencia_activa_kw']); self.assertIsNone(n['factor_potencia']); self.assertIsNone(n['corriente_a_a']); self.assertIsNone(n['tension_b_v']); self.assertEqual(n['potencia_reactiva_kvar'],0)
if __name__=='__main__': unittest.main()
