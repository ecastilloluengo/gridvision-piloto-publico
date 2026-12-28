import sys
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import historial_senapred_gridvision as h

def alert(title="Se declara Alerta Temprana Preventiva para la Región de Magallanes por evento meteorológico",slug="episodio-uno",fecha="2026-12-23T12:00:00-03:00",region="Región de Magallanes",level="ATP",state="VIGENTE",body="",**kwargs):
    return {"titulo":title,"urlAccess":slug,"regiones":region,"fechaHora":fecha,"codigoVisual":level,
            "estadoVigencia":state,"riesgo":"Evento meteorológico","contenido":body,**kwargs}
def snap(day,*a,hour=20):
    return {"fuente":"SENAPRED","generadoEn":f"2026-12-{day:02}T{hour:02}:00:00-03:00",
            "totalAlertasSenapred":max(1,len(a)),"totalAlertasRelevantes":len(a),"alertas":list(a)}
class TestHistory(unittest.TestCase):
    def test_continuidad_enlace_nuevo(self):
        arc=h.new_archive()
        h.apply_snapshot(arc,snap(23,alert()))
        m=alert("Monitoreo Alerta Temprana Preventiva para la Región de Magallanes por evento meteorológico",
                slug="episodio-dos",fecha="2026-12-26T12:00:00-03:00",body="vigente desde el 23 de diciembre de 2026")
        h.apply_snapshot(arc,snap(26,alert(),m))
        self.assertEqual(len(arc["eventos"]),1)
        e=next(iter(arc["eventos"].values()))
        self.assertEqual(len(e["enlaces"]),2)
        self.assertEqual(e["dias"]["2026-12-26"],{"PECN":"ATP","PEVP":"ATP"})
    def test_dos_declaraciones_no_fusionar(self):
        arc=h.new_archive()
        h.apply_snapshot(arc,snap(23,alert(),alert(slug="otro-episodio")))
        self.assertEqual(len(arc["eventos"]),2)
    def test_territorio(self):
        self.assertEqual(h.territory(alert("Alerta Amarilla para la comuna de Puerto Montt por corte de agua",region="Los Lagos")),[])
        self.assertEqual(h.territory(alert("Monitoreo Alerta Amarilla para la comuna de Puyehue por incendio",region="Los Lagos")),["Capullo","Pulelfu"])
        self.assertEqual(h.territory(alert("Se modifica Alerta Temprana Preventiva para la provincia de Última Esperanza y comunas de Punta Arenas y Río Verde por evento meteorológico")),["PECN","PEVP"])
        self.assertEqual(h.territory(alert("Alerta Roja para la provincia de Última Esperanza por incendio")),[])
        self.assertEqual(h.territory(alert("Alerta Roja para la Región de Los Lagos por incendio",region="Los Lagos",comunas="Puerto Montt")),[])
        self.assertEqual(h.territory(alert("Alerta Roja para la provincia de Osorno por incendio",region="Los Lagos")),["Capullo","Pulelfu"])
    def test_repeticion_y_cambio_nivel(self):
        arc=h.new_archive(); s=snap(23,alert()); h.apply_snapshot(arc,s); h.apply_snapshot(arc,s)
        self.assertEqual(arc["cobertura"]["2026-12-23"]["consultas"],1)
        a=alert("Se cancela ATP y declara Alerta Amarilla para la Región de Magallanes por evento meteorológico",
                level="AMARILLA",state="VIGENTE_ACTUALIZADA")
        h.apply_snapshot(arc,snap(24,a,hour=10))
        h.apply_snapshot(arc,snap(24,alert(),hour=20))
        e=next(iter(arc["eventos"].values()))
        self.assertEqual(e["dias"]["2026-12-24"]["PECN"],"AMARILLA")
        self.assertEqual(len(e["publicaciones"]),2)
    def test_cancelacion_sin_dia_activo(self):
        arc=h.new_archive(); h.apply_snapshot(arc,snap(23,alert()))
        h.apply_snapshot(arc,snap(24,alert("Se cancela Alerta Temprana Preventiva para la Región de Magallanes por evento meteorológico",state="CANCELADA")))
        e=next(iter(arc["eventos"].values()))
        self.assertNotIn("2026-12-24",e["dias"])
        self.assertIn("CANCELADA",[p["estado"] for p in e["publicaciones"].values()])
    def test_invalida_no_equivale_a_cero(self):
        arc=h.new_archive(); x=snap(23); x["totalAlertasSenapred"]=0
        self.assertFalse(h.apply_snapshot(arc,x)); self.assertFalse(arc["cobertura"])
    def test_carryover(self):
        a=alert("Monitoreo Alerta Temprana Preventiva para la Región de Magallanes por evento meteorológico",body="vigente desde el 16 de diciembre de 2026")
        arc=h.new_archive(); h.apply_snapshot(arc,snap(23,a))
        self.assertEqual(next(iter(arc["eventos"].values()))["inicio"],"2026-12-16")
    def test_git_seed_rebuild_incremental(self):
        old_root=h.ROOT
        try:
            with tempfile.TemporaryDirectory() as d:
                root=Path(d); h.ROOT=root
                def git(*args): return subprocess.check_output(["git",*args],cwd=root,stderr=subprocess.STDOUT,text=True)
                git("init"); git("config","user.name","Test"); git("config","user.email","test@example.invalid")
                p=root/h.INPUT; p.parent.mkdir()
                def commit(s):
                    p.write_text(json.dumps(s))
                    git("add",h.INPUT);git("commit","-m","fixture")
                commit(snap(21,alert()))
                commit(snap(22,alert()))
                path=root/"history.json"
                h.save(h.new_archive(),path)
                a=h.from_git(path)
                self.assertEqual(len(a["cobertura"]),2)
                self.assertTrue(a["ultimoCommit"])
                h.save(a,path)
                commit(snap(23,alert()))
                b=h.from_git(path)
                self.assertEqual(len(b["cobertura"]),3)
                self.assertEqual(len(b["eventos"]),1)
                h.save(b,path)
                self.assertEqual(h.from_git(path),b)
        finally:
            h.ROOT=old_root
if __name__=="__main__": unittest.main()
