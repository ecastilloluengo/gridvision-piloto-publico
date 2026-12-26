import io
import os
import unittest
from unittest.mock import patch
from urllib.parse import urlencode
import estado_portal_privado as p

class Handler:
    def __init__(self, method, clave=None, origin=p.BACKEND, path=p.ROUTE):
        self.path=path
        body=urlencode({"clave":clave}).encode() if clave is not None else b""
        self.headers={"Host":"gridvision-piloto-publico.onrender.com","Origin":origin,"Content-Length":str(len(body)),
                      "Content-Type":"application/x-www-form-urlencoded"}
        self.rfile=io.BytesIO(body); self.wfile=io.BytesIO()
        self.response_headers={}
        self.code=None
    def send_response(self,status): self.code=status
    def send_header(self,k,v): self.response_headers[k]=v
    def end_headers(self): pass
    def body(self): return self.wfile.getvalue().decode()

class TestEstadoPrivado(unittest.TestCase):
    def setUp(self): p._failure_times.clear()
    def test_sin_clave_cerrado(self):
        with patch.dict(os.environ,{p.ENV_KEY:""},clear=False):
            for method in ("GET","POST"):
                h=Handler(method,"cualquier-cosa")
                self.assertTrue(p.handle(h,method)); self.assertEqual(h.code,503)
                self.assertNotIn('gv-estado-autorizado-v1',h.body())
    def test_get_solo_formulario(self):
        with patch.dict(os.environ,{p.ENV_KEY:"una-clave-larga-simulada"},clear=False):
            h=Handler("GET"); p.handle(h,"GET")
            self.assertEqual(h.code,200);self.assertIn('type="password"',h.body())
            self.assertNotIn('gv-estado-autorizado-v1',h.body())
            self.assertIn("no-store",h.response_headers["Cache-Control"])
            self.assertEqual(h.response_headers["Referrer-Policy"], "same-origin")
            self.assertIn(p.PARENT,h.response_headers["Content-Security-Policy"])
    def test_post_correcto_y_no_persistencia(self):
        clave="una-clave-larga-simulada"
        with patch.dict(os.environ,{p.ENV_KEY:clave},clear=False):
            h=Handler("POST",clave);p.handle(h,"POST")
            self.assertEqual(h.code,200)
            self.assertIn("gv-estado-autorizado-v1",h.body())
            self.assertNotIn(clave,h.body()); self.assertNotIn("Set-Cookie",h.response_headers)
            self.assertIn("no-store",h.response_headers["Cache-Control"])
            siguiente=Handler("GET");p.handle(siguiente,"GET")
            self.assertIn('type="password"',siguiente.body())
            self.assertNotIn("gv-estado-autorizado-v1",siguiente.body())
    def test_rechazo_clave_origen_y_limite(self):
        with patch.dict(os.environ,{p.ENV_KEY:"una-clave-larga-simulada"},clear=False):
            otro=Handler("POST","una-clave-larga-simulada",origin="https://otro.example")
            p.handle(otro,"POST");self.assertEqual(otro.code,403)
            nulo=Handler("POST","una-clave-larga-simulada",origin="null")
            p.handle(nulo,"POST");self.assertEqual(nulo.code,403)
            for _ in range(p.MAX_FAILURES):
                h=Handler("POST","incorrecta");p.handle(h,"POST")
                self.assertEqual(h.code,401);self.assertNotIn("gv-estado-autorizado-v1",h.body())
            h=Handler("POST","una-clave-larga-simulada");p.handle(h,"POST")
            self.assertEqual(h.code,429);self.assertNotIn("gv-estado-autorizado-v1",h.body())
    def test_no_intercepta_otras_rutas(self):
        h=Handler("GET",path="/api/sitr");self.assertFalse(p.handle(h,"GET"))
if __name__=="__main__": unittest.main()
