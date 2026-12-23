import copy
import threading
import time
import unittest
from fusionsolar_alarmas_v1 import AlarmasFusion, normalizar, proteger_telemetria, INTERVALO, VIGENCIA

PLANTAS = {"techo": {"stationCode": "T"}, "paidahuen": {"stationCode": "P"}}
NOW = 1798033200
END = NOW * 1000
START = END - 30 * 86400000
ALARMA = {"stationCode": "P", "alarmName": "Network Connection Error", "alarmId": 999999999,
          "devName": "Dongle-prueba", "devTypeId": 62, "lev": 2, "raiseTime": END-5000,
          "status": 1, "alarmCause": "Sin comunicación con el servidor"}
def ok(rows):
    return {"success": True, "failCode": 0, "data": rows}
def lectura(estado="OK", edad=15):
    return dict(estado=estado, edad_dato_segundos=edad, potencia_instantanea_kw=139.14,
                energia_hoy_kwh=370.8, inversores=[dict(telemetria=True, potencia_kw=34.785,
                energia_hoy_kwh=92.7, temperatura_c=45, estado_operacion=1) for _ in range(4)])

class FusionAlarmas(unittest.TestCase):
    def test_dongle_agrupado_y_deduplicado(self):
        result = normalizar(ok([ALARMA, ALARMA]), ["T", "P"], START, END)
        self.assertEqual(result["T"], [])
        row, = result["P"]
        self.assertEqual(row["severidad"], "Mayor")
        self.assertEqual(row["tipo_equipo"], "Dongle")
        self.assertEqual(row["inicio_ms"], END-5000)
        self.assertEqual(row["equipo"], "Dongle-prueba")

    def test_no_confundir_error_con_cero_alarmas(self):
        for payload in [None, {"success":False,"failCode":407,"data":[]},
                        {"success":True,"failCode":0,"data":None},
                        ok([dict(ALARMA, stationCode="otra")]), ok([dict(ALARMA,status=2)])]:
            with self.assertRaises(ValueError):
                normalizar(payload, ["T","P"], START, END)

    def test_lectura_desconectada_no_muestra_numeros(self):
        result = proteger_telemetria(lectura("SIN COMUNICACION"), 4)
        self.assertEqual(result["estado"], "SIN COMUNICACION")
        self.assertIsNone(result["potencia_instantanea_kw"])
        self.assertIsNone(result["energia_hoy_kwh"])
        self.assertFalse(result["potencia_completa"])
        self.assertEqual(sum(e["telemetria"] for e in result["inversores"]),0)
        self.assertTrue(all(e["temperatura_c"] is None for e in result["inversores"]))

    def test_lectura_vigente_y_parcial(self):
        datos = lectura()
        self.assertEqual(proteger_telemetria(datos,4)["potencia_instantanea_kw"],139.14)
        datos["inversores"][0]["telemetria"] = False
        self.assertIsNone(proteger_telemetria(datos,4)["potencia_instantanea_kw"])
        self.assertIsNone(proteger_telemetria(lectura(edad=720),4)["energia_hoy_kwh"])
        self.assertIsNone(proteger_telemetria(lectura("DESCONOCIDO"),4)["potencia_instantanea_kw"])
        noche = lectura()
        noche["potencia_instantanea_kw"] = 0
        for e in noche["inversores"]: e["potencia_kw"] = 0
        self.assertEqual(proteger_telemetria(noche,4)["potencia_instantanea_kw"],0)

    def test_cache_unica_y_error(self):
        reloj = [NOW]
        llamadas = []
        bloqueo = threading.Event()
        empezar = threading.Event()
        def consultar(ruta, params):
            llamadas.append((ruta, params))
            empezar.set()
            bloqueo.wait(2)
            if len(llamadas) == 1: return ok([ALARMA])
            raise RuntimeError("407")
        cliente = AlarmasFusion(PLANTAS, consultar, threading.Lock(), clock=lambda: reloj[0])
        self.assertFalse(cliente.obtener("paidahuen")["verificadas"])
        self.assertTrue(empezar.wait(1))
        for _ in range(5):
            self.assertFalse(cliente.obtener("techo")["verificadas"])
        bloqueo.set()
        def esperar():
            for _ in range(200):
                if not cliente.en_curso: return
                time.sleep(.005)
            self.fail("hilo no terminó")
        esperar()
        self.assertEqual(cliente.obtener("paidahuen")["cantidad"], 1)
        self.assertEqual(cliente.obtener("techo")["cantidad"], 0)
        self.assertEqual(len(llamadas), 1)
        self.assertEqual(llamadas[0][1]["stationCodes"],"T,P")
        self.assertNotIn("devTypes",llamadas[0][1])
        reloj[0] += INTERVALO
        cliente.obtener("techo")
        esperar()
        a = cliente.obtener("paidahuen")
        self.assertFalse(a["verificadas"])
        self.assertIsNone(a["cantidad"])
        self.assertEqual(a["activas"],[])
        self.assertEqual(len(llamadas), 2)

if __name__ == "__main__": unittest.main()
