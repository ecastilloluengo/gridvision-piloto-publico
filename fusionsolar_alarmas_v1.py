"""Consulta agrupada de alarmas activas de Techo/Paidahuen.
No cambia equipos ni estados de alarma. Reutiliza la sesión Northbound.
"""
import copy
import json
import math
import threading
import time

INTERVALO = 1810  # Una consulta conjunta por más de 30 minutos.
VIGENCIA = 2100
VENTANA = 30
NIVELES = {"1": "Crítica", "2": "Mayor", "3": "Menor", "4": "Advertencia"}


def normalizar(body, codigos, inicio, fin):
    if (not isinstance(body, dict) or body.get("success") is not True
            or str(body.get("failCode")) != "0" or not isinstance(body.get("data"), list)):
        raise ValueError("Respuesta de alarmas no confirmada")
    por_planta = {code: {} for code in codigos}
    for row in body["data"]:
        if not isinstance(row, dict):
            raise ValueError("Registro de alarma inválido")
        code = row.get("stationCode")
        alarm_id = row.get("alarmId")
        raised = row.get("raiseTime")
        name = row.get("alarmName")
        device = row.get("devName") or row.get("esnCode")
        if (code not in por_planta or alarm_id is None or not isinstance(name, str)
                or not name.strip() or not isinstance(device, str) or not device.strip()
                or type(raised) not in (int, float) or not math.isfinite(raised)
                or not inicio <= raised <= fin + 120000
                or ("status" in row and str(row["status"]) != "1")):
            raise ValueError("Registro de alarma incompleto o fuera de alcance")
        firma = json.dumps([str(alarm_id), str(row.get("causeId", "")),
                            str(row.get("esnCode") or device), raised], ensure_ascii=True)
        nivel = str(row.get("lev", row.get("level", "")))
        tipo = str(row.get("devTypeId", ""))
        causa = row.get("alarmCause")
        por_planta[code][firma] = {
            "firma": firma, "alarmId": str(alarm_id), "nombre": name[:240],
            "equipo": device[:160], "tipo_equipo": "Dongle" if tipo == "62" else None,
            "nivel": nivel if nivel in NIVELES else None,
            "severidad": NIVELES.get(nivel), "inicio_ms": raised,
            "causa": causa[:700] if isinstance(causa, str) else None,
        }
    return {k: list(v.values()) for k, v in por_planta.items()}


class AlarmasFusion:
    def __init__(self, plantas, consulta, lock_api, clock=time.time):
        self.codigos = {k: v["stationCode"] for k, v in plantas.items()}
        self.consulta = consulta
        self.lock_api = lock_api
        self.clock = clock
        self.lock = threading.Lock()
        self.cache = {}
        self.hora = None
        self.proxima = 0
        self.en_curso = False
        self.error = "Consulta pendiente"

    def _renovar(self):
        # No esperar ni competir con la consulta de KPI que ya está en curso.
        obtenido = self.lock_api.acquire(blocking=False)
        try:
            if not obtenido:
                with self.lock:
                    self.proxima = self.clock() + 30
                return
            fin = int(self.clock() * 1000)
            inicio = fin - VENTANA * 86400000
            resultado = self.consulta("/thirdData/getAlarmList", {
                "stationCodes": ",".join(self.codigos.values()),
                "beginTime": inicio, "endTime": fin,
                "language": "es_ES", "levels": "1,2,3,4",
                # Deliberadamente sin filtro de inversor: incluye Dongle y logger.
            })
            cache = normalizar(resultado, self.codigos.values(), inicio, fin)
            with self.lock:
                self.cache = cache
                self.hora = self.clock()
                self.error = None
        except Exception:
            with self.lock:
                self.error = "Detalle de alarmas no verificable"
        finally:
            if obtenido:
                self.lock_api.release()
            with self.lock:
                self.en_curso = False

    def obtener(self, clave):
        with self.lock:
            ahora = self.clock()
            if not self.en_curso and ahora >= self.proxima:
                self.en_curso = True
                self.proxima = ahora + INTERVALO
                hilo = threading.Thread(target=self._renovar, daemon=True)
                try:
                    hilo.start()
                except RuntimeError:
                    self.en_curso = False
                    self.error = "Consulta no disponible"
            edad = int(ahora - self.hora) if self.hora is not None else None
            code = self.codigos[clave]
            valido = self.error is None and edad is not None and 0 <= edad < VIGENCIA and code in self.cache
            filas = copy.deepcopy(self.cache[code]) if valido else []
            return {"verificadas": valido, "cantidad": len(filas) if valido else None,
                    "activas": filas, "consulta_ms": int(self.hora * 1000) if self.hora is not None else None,
                    "edad_segundos": edad, "ventana_dias": VENTANA,
                    "intervalo_segundos": INTERVALO, "vigencia_segundos": VIGENCIA,
                    "error": self.error if not valido else None}


def proteger_telemetria(respuesta, cantidad):
    """Las cifras de una instalación desconectada nunca son lecturas actuales."""
    estado = respuesta.get("estado")
    edad = respuesta.get("edad_dato_segundos")
    vigente = type(edad) in (int, float) and 0 <= edad < 720
    desconectada = estado == "SIN COMUNICACION"
    desconocida = estado not in ("OK", "FALLA", "SIN COMUNICACION")
    if not vigente or desconectada or desconocida:
        for campo in ("potencia_instantanea_kw", "energia_hoy_kwh", "energia_mes_kwh",
                      "energia_total_kwh", "energia_red_hoy_kwh", "consumo_hoy_kwh"):
            respuesta[campo] = None
        for equipo in respuesta.get("inversores", []):
            equipo.update(telemetria=False, potencia_kw=None, energia_hoy_kwh=None,
                          energia_total_kwh=None, temperatura_c=None, estado_operacion=None)
    equipos = respuesta.get("inversores", [])
    completa = (vigente and not desconectada and not desconocida
                and len(equipos) == cantidad and all(e.get("telemetria") is True
                and type(e.get("potencia_kw")) in (int, float)
                and math.isfinite(e["potencia_kw"]) for e in equipos))
    if not completa:
        respuesta["potencia_instantanea_kw"] = None
        respuesta["energia_hoy_kwh"] = None
    respuesta["potencia_completa"] = completa
    respuesta["datos_desactualizados"] = not vigente
    return respuesta
