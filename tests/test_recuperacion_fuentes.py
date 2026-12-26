"""Pruebas de autorrecuperación con respuestas simuladas; nunca consultan servicios."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import MagicMock, Mock, patch
from urllib.error import HTTPError, URLError

import requests
from botocore.exceptions import ClientError, EndpointConnectionError
import websocket

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import recuperacion_gridvision as r
import senapred_client as sen
import exportar_alertas_senapred as exportar
import actualizar_estados_volcanicos as vul
import sitr_qlik as qlik
import sitr_monitor as sitr


class Reloj:
    def __init__(self):
        self.t = 0
        self.pausas = []

    def ahora(self):
        return self.t

    def dormir(self, segundos):
        self.pausas.append(segundos)
        self.t += segundos

    def ventana(self, segundos=300):
        return r.Ventana(segundos, reloj=self.ahora, dormir=self.dormir)


def http_requests(status):
    respuesta = requests.Response()
    respuesta.status_code = status
    respuesta.url = "https://example.invalid/?token=secreto-de-prueba"
    return requests.exceptions.HTTPError("error con token=secreto-de-prueba", response=respuesta)


def aws_error(status, code):
    return ClientError({"Error": {"Code": code, "Message": "prueba"},
                        "ResponseMetadata": {"HTTPStatusCode": status}}, "GetId")


class TestFuentes(TestCase):
    def setUp(self):
        self.reloj = Reloj()

    def test_requests_clasifica_status_y_tls(self):
        for status in (408, 429, 500, 502, 503, 504):
            self.assertTrue(r.es_transitorio_requests(http_requests(status)))
        for status in (400, 401, 403, 404):
            self.assertFalse(r.es_transitorio_requests(http_requests(status)))
        self.assertFalse(r.es_transitorio_requests(requests.exceptions.SSLError("certificado")))
        self.assertTrue(r.es_transitorio_requests(requests.exceptions.ReadTimeout("prueba")))

    def test_senapred_cognito_clasifica(self):
        self.assertTrue(r.es_transitorio_senapred(aws_error(429, "TooManyRequestsException")))
        self.assertTrue(r.es_transitorio_senapred(aws_error(503, "ServiceUnavailable")))
        self.assertTrue(r.es_transitorio_senapred(EndpointConnectionError(endpoint_url="https://example.invalid")))
        self.assertFalse(r.es_transitorio_senapred(aws_error(403, "NotAuthorizedException")))
        self.assertFalse(r.es_transitorio_senapred(RuntimeError("error GraphQL")))

    def test_senapred_repite_consulta_firmada(self):
        respuesta = {"data": {"alertasByDate": {"items": [{"id": "prueba"}]}}}
        with patch.object(sen, "_ejecutar_graphql_una_vez", side_effect=[
            aws_error(429, "TooManyRequestsException"), http_requests(503), respuesta
        ]) as consulta, patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            self.assertIs(sen.ejecutar_graphql("query", {}), respuesta)
        self.assertEqual(consulta.call_count, 3)
        self.assertEqual(self.reloj.pausas, [20, 60])

    def test_senapred_permiso_no_reintenta(self):
        with patch.object(sen, "_ejecutar_graphql_una_vez", side_effect=http_requests(403)) as consulta, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            with self.assertRaises(requests.exceptions.HTTPError):
                sen.ejecutar_graphql("query", {})
        self.assertEqual(consulta.call_count, 1)
        self.assertEqual(self.reloj.pausas, [])

    def test_senapred_falla_preserva_json(self):
        with TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "alertas.json"
            ruta.write_text('{"valido": true}', encoding="utf-8")
            with patch.object(exportar, "ARCHIVO_SALIDA", ruta), \
                 patch.object(exportar, "obtener_tipos_alerta", side_effect=http_requests(503)):
                with self.assertRaises(requests.exceptions.HTTPError):
                    exportar.generar_json()
            self.assertEqual(ruta.read_text(encoding="utf-8"), '{"valido": true}')

    def test_diagnostico_no_expone_token(self):
        self.assertEqual(r.diagnostico_red(http_requests(503)), "HTTPError HTTP 503")

    def test_vulcano_recupera_descarga_oficial(self):
        with patch.object(vul, "_download_once", side_effect=[
            HTTPError(vul.SOURCE, 503, "prueba", {}, None),
            URLError("timeout"), b"imagen oficial"
        ]) as descarga, patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            self.assertEqual(vul.download(vul.SOURCE, 30, 4000), b"imagen oficial")
        self.assertEqual(descarga.call_count, 3)

    def test_vulcano_no_relaja_url_oficial(self):
        with patch.object(vul, "urlopen") as red, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            with self.assertRaises(ValueError):
                vul.download("https://example.invalid/", 30, 100)
        red.assert_not_called()
        self.assertEqual(self.reloj.pausas, [])

    def test_vulcano_falla_no_sobrescribe_estado(self):
        with TemporaryDirectory() as tmp:
            ruta = Path(tmp) / "estado.json"
            ruta.write_text('{"eav":3}', encoding="utf-8")
            with patch.object(sys, "argv", ["vulcano", "--salida", str(ruta)]), \
                 patch.object(vul, "_download_once", side_effect=URLError("timeout")), \
                 patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana(21)):
                with self.assertRaises(URLError):
                    vul.main()
            self.assertEqual(ruta.read_text(encoding="utf-8"), '{"eav":3}')

    def test_sitr_websocket_temporal_y_permanente(self):
        self.assertTrue(r.es_transitorio_sitr(websocket.WebSocketTimeoutException("prueba")))
        self.assertTrue(r.es_transitorio_sitr(websocket.WebSocketConnectionClosedException("prueba")))
        self.assertTrue(r.es_transitorio_sitr(websocket.WebSocketBadStatusException("prueba", 503)))
        self.assertFalse(r.es_transitorio_sitr(websocket.WebSocketBadStatusException("prueba", 403)))
        self.assertFalse(r.es_transitorio_sitr(RuntimeError("esquema Qlik inválido")))

    def test_sitr_recupera_sin_repetir_procesamiento_operacional(self):
        datos = {"ok": True, "incidencias": [{"estado": "no_reporta"}]}
        with patch.object(sitr, "consultar_sitr", side_effect=[
            websocket.WebSocketTimeoutException("prueba"), http_requests(503), datos
        ]) as consulta, patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            self.assertIs(sitr.consultar_sitr_con_reintentos(), datos)
        self.assertEqual(consulta.call_count, 3)
        self.assertEqual(self.reloj.pausas, [10, 20])

    def test_sitr_incidencia_real_no_desencadena_reintentos(self):
        datos = {"ok": True, "incidencias": [{"estado": "no_reporta"}]}
        with patch.object(sitr, "consultar_sitr", return_value=datos) as consulta, \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana()):
            self.assertIs(sitr.consultar_sitr_con_reintentos(), datos)
        consulta.assert_called_once()
        self.assertEqual(self.reloj.pausas, [])

    def test_sitr_agotado_no_toca_estado_ni_envia_correo(self):
        with patch.object(sitr, "asegurar_carpetas"), \
             patch.object(sitr, "consultar_sitr", side_effect=requests.exceptions.ReadTimeout("prueba")), \
             patch.object(r.Ventana, "desde_entorno", return_value=self.reloj.ventana(11)), \
             patch.object(sitr, "cargar_estado") as estado, \
             patch.object(sitr, "guardar_json") as guardar, \
             patch.object(sitr, "procesar_cola_correo") as correo:
            with self.assertRaises(requests.exceptions.ReadTimeout):
                sitr.ejecutar()
        estado.assert_not_called()
        guardar.assert_not_called()
        correo.assert_not_called()

    def test_sitr_fecha_observacion_confirmada(self):
        inicio = datetime(2026, 12, 26, 14, tzinfo=timezone.utc)
        recuperada = inicio + timedelta(minutes=3)
        datos = {"ok": True}
        with patch.object(sitr, "asegurar_carpetas"), \
             patch.object(sitr, "ahora_chile", side_effect=[inicio, recuperada]), \
             patch.object(sitr, "consultar_sitr_con_reintentos", return_value=datos), \
             patch.object(sitr, "cargar_estado", return_value={}), \
             patch.object(sitr, "procesar_incidencias") as procesar, \
             patch.object(sitr, "construir_snapshot", side_effect=RuntimeError("fin simulado")):
            with self.assertRaisesRegex(RuntimeError, "fin simulado"):
                sitr.ejecutar()
        self.assertEqual(procesar.call_args.args[2], recuperada)

    def test_sitr_cierra_sesion_si_csrf_falla(self):
        sesion = MagicMock()
        sesion.__enter__.return_value = sesion
        primera = Mock()
        csrf = Mock()
        csrf.raise_for_status.side_effect = http_requests(503)
        sesion.get.side_effect = [primera, csrf]
        with patch.object(qlik.requests, "Session", return_value=sesion):
            with self.assertRaises(requests.exceptions.HTTPError) as fallo:
                qlik.consultar_sitr()
        self.assertTrue(r.es_transitorio_sitr(fallo.exception))
        sesion.__exit__.assert_called_once()


if __name__ == "__main__":
    main()
