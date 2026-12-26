#!/usr/bin/env python3
"""Recuperación acotada de consultas remotas; no modifica ni publica datos."""
import http.client
import json
import os
from pathlib import Path
import socket
import ssl
import sys
import time
from urllib.error import HTTPError, URLError

HTTP_TRANSITORIOS = {408, 425, 429, 500, 502, 503, 504}
PAUSAS = (20, 60, 120, 240, 300)


def es_transitorio(exc):
    """Sólo red/servicio temporal; no oculta permisos, certificados ni validaciones."""
    if isinstance(exc, HTTPError):
        return exc.code in HTTP_TRANSITORIOS
    if isinstance(exc, URLError):
        if isinstance(exc.reason, ssl.SSLCertVerificationError):
            return False
        # URLError también puede envolver errores de red no tipados.
        return True
    return isinstance(exc, (TimeoutError, ConnectionError, socket.gaierror,
                            http.client.IncompleteRead, json.JSONDecodeError))


def _texto(exc):
    return f"{type(exc).__name__}: {exc}".replace("\r", " ").replace("\n", " ")[:300]


def _resumen(mensaje):
    print(mensaje, file=sys.stderr, flush=True)
    ruta = os.environ.get("GITHUB_STEP_SUMMARY")
    if ruta:
        try:
            # Evitar que un mensaje remoto se interprete como HTML/Markdown.
            seguro = mensaje.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            with open(ruta, "a", encoding="utf-8") as f:
                f.write("\n- " + seguro + "\n")
        except OSError:
            pass  # Un fallo al escribir el resumen no altera el resultado.


class Ventana:
    """Un presupuesto común para todo el job; comienza con el primer fallo."""
    def __init__(self, segundos, *, reloj=None, dormir=None, estado=None):
        self.segundos = max(0.0, float(segundos))
        self.reloj = reloj if reloj is not None else time.monotonic
        self.dormir = dormir if dormir is not None else time.sleep
        self.estado = Path(estado) if estado else None
        self.limite = None

    @classmethod
    def desde_entorno(cls, defecto):
        valor = os.environ.get("GRIDVISION_RECOVERY_SECONDS")
        segundos = float(valor) if valor is not None else defecto
        # RUNNER_TEMP es exclusivo del job. No se comparte estado entre jobs.
        temporal = os.environ.get("RUNNER_TEMP")
        estado = (Path(temporal) / "gridvision-recovery-deadline") if valor is not None and temporal else None
        return cls(segundos, estado=estado)

    def restante(self):
        ahora = self.reloj()
        if self.limite is None:
            if self.estado and self.estado.is_file():
                self.limite = float(self.estado.read_text(encoding="utf-8"))
            else:
                self.limite = ahora + self.segundos
                if self.estado:
                    self.estado.write_text(str(self.limite), encoding="utf-8")
        return max(0.0, self.limite - ahora)


def reintentar(operacion, etiqueta, *, ventana=None, recuperable=es_transitorio,
              pausas=PAUSAS, segundos_defecto=120):
    """Devuelve sólo un resultado real; agota la ventana o propaga fallos no recuperables."""
    ventana = ventana if ventana is not None else Ventana.desde_entorno(segundos_defecto)
    intentos = 0
    inicio = ventana.reloj()
    causa_inicial = None
    while True:
        intentos += 1
        try:
            resultado = operacion()
        except Exception as exc:
            causa = _texto(exc)
            causa_inicial = causa_inicial or causa
            if not recuperable(exc):
                _resumen(f"{etiqueta}: DETENIDO tras {intentos} intento(s). "
                         f"Fallo no transitorio; no se omiten las validaciones. {causa}")
                raise
            restante = ventana.restante()
            if restante <= 1:
                _resumen(f"{etiqueta}: SIN RECUPERAR tras {intentos} intento(s), "
                         f"{int(ventana.reloj() - inicio)} s desde el inicio de esta operación. "
                         f"Primera causa: {causa_inicial}. Última: {causa}. "
                         "No se declara recuperacion; revisar fuente y registro antes de intervenir.")
                raise
            espera = min(pausas[min(intentos - 1, len(pausas) - 1)], restante - 1)
            print(f"{etiqueta}: intento {intentos} fallido ({causa}); "
                  f"reintento en {espera:.0f} s, ventana restante {restante:.0f} s.",
                  file=sys.stderr, flush=True)
            ventana.dormir(espera)
        else:
            if intentos > 1:
                _resumen(f"{etiqueta}: RECUPERADO tras {intentos} intento(s), "
                         f"{int(ventana.reloj() - inicio)} s. Primera causa: {causa_inicial}.")
            return resultado
