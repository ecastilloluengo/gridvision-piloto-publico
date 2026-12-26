import os
from pathlib import Path
import ssl
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import recuperacion_gridvision as r
import control_dmc_automatico as dmc
import control_publicacion_pages as pages
import sincronizar_dmc_nacional as sinc


class Reloj:
    def __init__(self):
        self.t = 0
        self.pausas = []

    def ahora(self):
        return self.t

    def dormir(self, seconds):
        self.pausas.append(seconds)
        self.t += seconds

    def ventana(self, seconds=3600, estado=None):
        return r.Ventana(seconds, reloj=self.ahora, dormir=self.dormir, estado=estado)


def http(code):
    return HTTPError("https://example.invalid/", code, "prueba", {}, None)


class TestRecuperacion(TestCase):
    def setUp(self):
        self.reloj = Reloj()

    def test_timeout_y_503_recuperan(self):
        operacion = Mock(side_effect=[TimeoutError("timeout"), http(503), {"ok": True}])
        with patch.object(r, "_resumen") as resumen:
            resultado = r.reintentar(operacion, "consulta", ventana=self.reloj.ventana())
        self.assertEqual(resultado, {"ok": True})
        self.assertEqual(operacion.call_count, 3)
        self.assertEqual(self.reloj.pausas, [20, 60])
        self.assertIn("RECUPERADO tras 3", resumen.call_args.args[0])

    def test_persistente_no_se_disfraza_de_exito(self):
        operacion = Mock(side_effect=http(503))
        with patch.object(r, "_resumen") as resumen:
            with self.assertRaises(HTTPError):
                r.reintentar(operacion, "Pages", ventana=self.reloj.ventana(81))
        self.assertEqual(operacion.call_count, 3)
        self.assertLessEqual(self.reloj.t, 81)
        self.assertIn("SIN RECUPERAR", resumen.call_args.args[0])
        self.assertIn("503", resumen.call_args.args[0])

    def test_permisos_y_validacion_no_se_omiten(self):
        for exc in (http(401), http(403), http(404), ValueError("catálogo vacío"),
                    URLError(ssl.SSLCertVerificationError("certificado"))):
            with self.subTest(exc=exc):
                op = Mock(side_effect=exc)
                with self.assertRaises(type(exc)):
                    r.reintentar(op, "consulta", ventana=self.reloj.ventana())
                self.assertEqual(op.call_count, 1)
        self.assertEqual(self.reloj.pausas, [])

    def test_ventana_compartida_entre_fases(self):
        with TemporaryDirectory() as tmp:
            estado = Path(tmp) / "limite"
            v1 = self.reloj.ventana(60, estado)
            self.assertEqual(v1.restante(), 60)
            self.reloj.dormir(45)
            v2 = self.reloj.ventana(60, estado)
            self.assertEqual(v2.restante(), 15)
            self.reloj.dormir(15)
            self.assertEqual(v2.restante(), 0)

    def test_exito_directo_no_consume_ventana(self):
        with TemporaryDirectory() as tmp:
            estado = Path(tmp) / "limite"
            self.assertEqual(r.reintentar(lambda: "ok", "consulta",
                                         ventana=self.reloj.ventana(60, estado)), "ok")
            self.assertFalse(estado.exists())
            self.assertEqual(self.reloj.pausas, [])

    def test_resumen_real(self):
        with TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "resumen.md"
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(ruta)}):
                r.reintentar(Mock(side_effect=[TimeoutError("prueba"), True]),
                             "consulta", ventana=self.reloj.ventana())
            self.assertIn("RECUPERADO", ruta.read_text())

    def test_dmc_web_json_recupera_sin_inventar_datos(self):
        resp = Mock()
        resp.status = 200
        resp.headers = {"Content-Type": "application/json"}
        resp.read.return_value = b'{"AAA": [{"codigoMeteo":"A1/2026"}]}'
        resp.__enter__ = Mock(return_value=resp)
        resp.__exit__ = Mock(return_value=False)
        with patch.object(dmc, "urlopen", side_effect=[URLError("timed out"), resp]) as abrir, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            dato = dmc.web_json(dmc.URL)
        self.assertEqual(abrir.call_count, 2)
        self.assertEqual(dato["AAA"][0]["codigoMeteo"], "A1/2026")

    def test_dmc_falla_no_cambia_indice(self):
        with TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            archivo = raiz / "data/dmc/indice.json"
            archivo.parent.mkdir(parents=True)
            anterior = '{"catalogoActualizadoEn":"2026-12-26 10:00"}'
            archivo.write_text(anterior)
            with patch.object(dmc, "urlopen", side_effect=TimeoutError("sin respuesta")), \
                 patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana(21)):
                with self.assertRaises(TimeoutError):
                    dmc.comprobar(raiz)
            self.assertEqual(archivo.read_text(), anterior)

    def test_dmc_descarga_cartografia_reintenta(self):
        with patch.object(sinc, "leer_remoto", side_effect=[http(503), {}, {}, {}]) as abrir, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            datos = sinc.leer_fuentes(None)
        self.assertEqual(set(datos), set(sinc.FUENTES))
        self.assertEqual(abrir.call_count, 4)

    def test_pages_validacion_previa_recupera_503(self):
        with patch.object(sys, "argv", ["control_publicacion_pages.py", "preparar"]), \
             patch.object(pages, "prepare", side_effect=[http(503), None]) as preparar, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            pages.main()
        self.assertEqual(preparar.call_count, 2)

    def test_pages_verificacion_espera_revision_correcta(self):
        with patch.object(pages, "verify_once", side_effect=[
            http(503), ValueError("Pages: manifiesto de otra revision"), True]) as verificar, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            pages.verify(Path("."))
        self.assertEqual(verificar.call_count, 3)

    def test_pages_verificacion_no_confirma_revision_incorrecta(self):
        with patch.object(pages, "verify_once", side_effect=ValueError("otra revisión")), \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana(21)):
            with self.assertRaises(ValueError):
                pages.verify(Path("."))


if __name__ == "__main__":
    main()
