import tempfile
import unittest
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from solax_historico_store_v52 import HistoryStore, DAY_MS, FIELDS, zero_unverified

class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.now=1800000000; self.end=self.now*1000
        self.store=HistoryStore(self.tmp.name,lambda:self.now)
        self.counters=dict(sin_fecha=0,fuera_intervalo=0,duplicados_conflictivos=0)
    def row(self, end=None, **changes):
        r=dict.fromkeys(FIELDS,0); r.update(equipo='INV 60 kW',ms=self.end-60000 if end is None else end-60000,local='2026-12-14 01:00:00',origen_potencia='suma_fases');r.update(changes);return r
    def save(self,days=1,rows=None,blocks=None,end=None):
        end=self.end if end is None else end
        return self.store.save_complete(days,end-days*DAY_MS,end,days*2 if blocks is None else blocks,[self.row(end)] if rows is None else rows,self.counters)
    def test_restart(self):
        self.save(); again=HistoryStore(self.tmp.name,lambda:self.now); self.assertEqual(again.load(1)['rows'][0]['ms'],self.end-60000)
    def test_periods_independent(self):
        for d in (1,7,30):self.save(d)
        self.assertEqual([self.store.load(d)['interval_min'] for d in (1,7,30)],[5,15,60])
    def test_zero_and_null_distinct(self):
        self.save(rows=[self.row(),self.row(ms=self.end-120000,inverterTemperature=None)])
        rows=self.store.load(1)['rows'];self.assertIsNone(rows[0]['inverterTemperature']);self.assertEqual(rows[1]['inverterTemperature'],0);self.assertTrue(zero_unverified(rows[1]));self.assertFalse(zero_unverified(rows[0]))
    def test_incomplete_preserves(self):
        self.save();before=self.store.load(1)
        with self.assertRaises(ValueError):self.save(blocks=1)
        self.assertEqual(self.store.load(1),before)
    def test_empty_preserves(self):
        self.save();before=self.store.load(1)
        with self.assertRaises(ValueError):self.save(rows=[])
        self.assertEqual(self.store.load(1),before)
    def test_duplicate_rejected(self):
        with self.assertRaises(ValueError):self.save(rows=[self.row(),self.row()])
        self.assertIsNone(self.store.load(1))
    def test_invalid_record(self):
        for row in (self.row(ms=self.end+1),self.row(inverterTemperature=float('nan')),self.row(equipo='otro')):
            with self.assertRaises(ValueError):self.save(rows=[row])
    def test_older_cannot_replace(self):
        self.save();before=self.store.load(1);self.assertFalse(self.save(end=self.end-1000));self.assertEqual(self.store.load(1),before)
    def test_only_allowed_fields(self):
        self.save(rows=[self.row(access_token='fake',raw={'secret':'fake'})]);r=self.store.load(1)['rows'][0];self.assertNotIn('access_token',r);self.assertNotIn('raw',r)
    def test_freshness(self):
        self.assertFalse(self.store.fresh(1));self.save();self.assertTrue(self.store.fresh(1));self.now+=900;self.assertFalse(self.store.fresh(1));self.assertIsNotNone(self.store.load(1))
    def test_private_directory(self):
        with self.assertRaises(ValueError):HistoryStore(str(Path(__file__).resolve().parent.parent/'cache'))
        with self.assertRaises(ValueError):HistoryStore('relative')
    def test_bad_period(self):
        with self.assertRaises(ValueError):self.store.load(2)
if __name__=='__main__': unittest.main(verbosity=2)
