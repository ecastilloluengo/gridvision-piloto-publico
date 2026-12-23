import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from generar_snapshot_dmc_v14 import generar
import dmc_snapshot_proxy_v14 as proxy
import control_publicacion_pages as publicador
import control_dmc_automatico as control

CODE = "A710/2026"
STEM = CODE.replace("/", "_")
def write(path, obj): path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
def read(path): return json.loads(path.read_text(encoding="utf-8"))
def fixture(root):
    d = root / "data/dmc"; d.mkdir(parents=True)
    avis = {"codigo":CODE, "tipo":"Aviso",
            "archivoGeojson":f"data/dmc/{STEM}.geojson",
            "archivoCobertura":f"data/dmc/{STEM}_cobertura.geojson",
            "archivoImpactos":f"data/dmc/{STEM}_impactos.json",
            "archivoDocumento":f"data/dmc/{STEM}_documento.json"}
    write(d/"indice.json", {"fuente":"DMC","alcanceCatalogo":"DECLARADO_COMPLETO",
            "catalogoActualizadoEn":"2026-12-23 09:17","ultimaConsultaExitosa":"2026-12-23T14:00:00Z","avisos":[avis]})
    geo={"type":"FeatureCollection","features":[{"type":"Feature",
         "properties":{"codigoMeteo":CODE},"geometry":{"type":"Polygon",
         "coordinates":[[[-73,-40],[-72,-40],[-72,-41],[-73,-40]]]}}]}
    write(d/f"{STEM}.geojson",geo);write(d/f"{STEM}_cobertura.geojson",geo)
    write(d/f"{STEM}_impactos.json",{"codigo":CODE,"totales":{},"elementos":{}})
    write(d/f"{STEM}_documento.json",{"codigo":CODE,"textoZonaAfecta":"Zona"})
    return d

class SnapshotTests(unittest.TestCase):
    def test_coherente_y_heartbeat_no_regenera(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);d=fixture(root);generar(root)
            raw=(d/"snapshot_v14.json").read_bytes(); idx=read(d/"indice.json")
            self.assertEqual(idx["snapshotV14"]["sha256"],hashlib.sha256(raw).hexdigest())
            self.assertEqual(idx["snapshotV14"]["bytes"],len(raw))
            self.assertEqual(json.loads(raw)["avisos"],idx["avisos"])
            idx["ultimaConsultaExitosa"]="2026-12-23T14:30:00Z";write(d/"indice.json",idx)
            generar(root);self.assertEqual(raw,(d/"snapshot_v14.json").read_bytes())
            self.assertEqual(read(d/"indice.json")["ultimaConsultaExitosa"],"2026-12-23T14:30:00Z")
    def test_incompleto_no_reemplaza_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);d=fixture(root);generar(root)
            raw=(d/"snapshot_v14.json").read_bytes(); antes=(d/"indice.json").read_bytes()
            write(d/f"{STEM}_documento.json",{"codigo":"A999/2026"})
            with self.assertRaises(ValueError): generar(root)
            self.assertEqual(raw,(d/"snapshot_v14.json").read_bytes())
            self.assertEqual(antes,(d/"indice.json").read_bytes())
    def test_cero_documentos_y_rutas_invalidas(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);d=fixture(root)
            idx=read(d/"indice.json");idx["avisos"][0]["archivoDocumento"]="../../secreto.json"
            write(d/"indice.json",idx)
            with self.assertRaises(ValueError): generar(root)
            idx["avisos"]=[];write(d/"indice.json",idx)
            with self.assertRaises(ValueError): generar(root)
    def test_proxy_sin_traversal_y_error_no_es_exito(self):
        handler=Mock()
        self.assertFalse(proxy.handle(handler,"/api/sitr"))
        self.assertTrue(proxy.handle(handler,"/api/dmc-v14/../server.py"))
        handler.send_error.assert_called_once_with(404,"Recurso DMC no disponible")
        handler.reset_mock()
        with patch.object(proxy,"obtener",side_effect=OSError("no conexión")):
            self.assertTrue(proxy.handle(handler,"/api/dmc-v14/indice.json"))
        handler.send_error.assert_called_once_with(503,"Publicacion DMC no disponible")
        handler.send_response.assert_not_called()
    def test_proxy_cache_acotada(self):
        proxy._cache.clear()
        raw=b'{"fuente":"DMC","avisos":[]}'
        with patch.object(proxy,"descargar",return_value=raw) as download:
            self.assertEqual(proxy.obtener("indice.json"),raw)
            self.assertEqual(proxy.obtener("indice.json"),raw)
            download.assert_called_once_with("indice.json")
            proxy._cache["indice.json"]=(0,raw)
            download.side_effect=OSError("error")
            with self.assertRaises(OSError): proxy.obtener("indice.json")
        proxy._cache.clear()
        with self.assertRaises(ValueError): proxy.obtener("https://otro.host")
    def test_publicador_verifica_paquete(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);d=fixture(root)
            anterior=read(d/"indice.json")
            anterior["ultimaConsultaExitosa"]="2026-12-23T13:00:00Z"
            generar(root)
            now=datetime(2026,12,23,14,35,tzinfo=timezone.utc)
            with patch.object(publicador,"SOURCES",{"DMC":("data/dmc/indice.json","ultimaConsultaExitosa",60)}):
                fuentes=publicador.scan(root,remote=lambda p:anterior,now=now)
                self.assertIn("snapshotJsonSha256",fuentes["DMC"])
                manifest={"fuentes":fuentes}
                write(root/publicador.MANIFEST,manifest)
                def remote(p): return read(root/p)
                self.assertTrue(publicador.verify_once(root,remote=remote))
                (d/"snapshot_v14.json").write_text("{}",encoding="utf-8")
                with self.assertRaises(ValueError): publicador.scan(root,remote=lambda p:anterior,now=now)
                with self.assertRaises(ValueError): publicador.verify_once(root,remote=remote)
    def test_reintenta_error_transitorio(self):
        response=Mock();response.status=200;response.headers={"Content-Type":"application/json"}
        response.read.return_value=b'{"AAA":[]}'
        cm=Mock();cm.__enter__=Mock(return_value=response);cm.__exit__=Mock(return_value=False)
        with patch.object(control,"urlopen",side_effect=[OSError("transitorio"),cm]) as url, patch.object(control.time,"sleep"):
            self.assertEqual(control.web_json(control.URL),{"AAA":[]})
            self.assertEqual(url.call_count,2)
    def test_workflow_y_ruta(self):
        root=Path(__file__).resolve().parents[1]
        workflow=(root/".github/workflows/dmc-nacional-3h.yml").read_text()
        self.assertIn("17,47 * * * *",workflow)
        self.assertLess(workflow.index("registrar-consulta"),workflow.index("generar_snapshot_dmc_v14.py"))
        self.assertLess(workflow.index("generar_snapshot_dmc_v14.py"),workflow.index("git add -- data/dmc/"))
        server=(root/"server.py").read_text()
        self.assertIn("if handle_dmc_v14(self, ruta.path):",server)

if __name__=="__main__": unittest.main()
