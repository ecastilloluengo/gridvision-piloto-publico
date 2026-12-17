import json
from datetime import datetime, timezone
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import control_publicacion_pages as c

NOW = datetime(2026, 12, 17, 13, 0, tzinfo=timezone.utc)


def sen(ts="2026-12-17T12:55:00+00:00", total=2, alerts=None):
    alerts = [] if alerts is None else alerts
    return {"fuente": "SENAPRED", "generadoEn": ts, "totalAlertasSenapred": total,
            "totalAlertasRelevantes": len(alerts), "alertas": alerts}


def dmc(ts="2026-12-17T12:00:00+00:00", cat="2026-12-17 08:00"):
    return {"fuente": "DMC", "ultimaConsultaExitosa": ts,
            "catalogoActualizadoEn": cat, "avisos": [{"codigo": "A1/2026"}]}


def vul(ts="2026-12-17T12:00:00+00:00"):
    return {"fuente": "SERNAGEOMIN", "consultadoEn": ts, "schema": 1, "esquema": "EAV_0_5",
            "volcanes": [{"clave": "villarrica", "eav": 1}, {"clave": "nevados_chillan", "eav": 3}]}


class TestPublicacion(TestCase):
    def test_senapred_nuevo(self):
        old = sen("2026-08-10T12:12:55-04:00")
        self.assertEqual(c.compare_source("SENAPRED", sen(), old, now=NOW)["estadoAlPublicar"], "ACTUALIZADO")

    def test_senapred_retroceso(self):
        with self.assertRaisesRegex(ValueError, "retroceso"):
            c.compare_source("SENAPRED", sen("2026-08-10T12:12:55-04:00"), sen(), now=NOW)

    def test_senapred_cero_global_rechazado(self):
        with self.assertRaisesRegex(ValueError, "cero"):
            c.validate_source("SENAPRED", sen(total=0), now=NOW)

    def test_cero_relevante_valido(self):
        self.assertEqual(c.validate_source("SENAPRED", sen(total=2, alerts=[]), now=NOW)["estadoAlPublicar"], "ACTUALIZADO")

    def test_fuente_antigua_no_invalida_otras(self):
        old = sen("2026-12-17T10:00:00+00:00")
        self.assertEqual(c.compare_source("SENAPRED", old, old, now=NOW)["estadoAlPublicar"], "DESACTUALIZADO")

    def test_dmc_catalogo_retroceso(self):
        with self.assertRaisesRegex(ValueError, "catalogo"):
            c.compare_source("DMC", dmc(cat="2026-12-16 08:00"), dmc(), now=NOW)

    def test_dmc_fecha_retroceso(self):
        with self.assertRaisesRegex(ValueError, "retroceso"):
            c.compare_source("DMC", dmc(ts="2026-12-17T11:00:00+00:00"), dmc(), now=NOW)

    def test_vulcano_no_confirmado(self):
        doc = vul()
        doc["volcanes"][0]["eav"] = None
        with self.assertRaisesRegex(ValueError, "no confirmado"):
            c.validate_source("VULCANO", doc, now=NOW)

    def test_misma_fecha_con_datos_diferentes(self):
        with self.assertRaisesRegex(ValueError, "misma fecha"):
            c.compare_source("SENAPRED", sen(total=3), sen(), now=NOW)

    def test_zona_horaria_obligatoria(self):
        with self.assertRaisesRegex(ValueError, "zona horaria"):
            c.validate_source("SENAPRED", sen("2026-12-17T12:55:00"), now=NOW)

    def test_futuro_no_valido(self):
        with self.assertRaisesRegex(ValueError, "futura"):
            c.validate_source("SENAPRED", sen("2026-12-17T14:00:00+00:00"), now=NOW)

    def make_fixture(self, root):
        data = {"DMC": dmc(), "SENAPRED": sen(), "VULCANO": vul()}
        remote = {}
        for name, doc in data.items():
            path = c.SOURCES[name][0]
            p = root / path
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(doc), encoding="utf-8")
            remote[path] = doc
        return remote

    def test_tres_fuentes_validas(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            remote = self.make_fixture(root)
            self.assertEqual(set(c.scan(root, remote=remote.__getitem__, now=NOW)), set(c.SOURCES))

    def test_red_falla_no_publicar(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.make_fixture(root)
            def offline(path):
                raise OSError("sin conexion")
            with self.assertRaises(OSError):
                c.scan(root, remote=offline, now=NOW)

    def test_verificacion_de_archivos_y_revision(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            remote = self.make_fixture(root)
            manifest = {"revision": "abc123", "fuentes": c.scan(root, remote=remote.__getitem__, now=NOW)}
            (root / c.MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
            remote[c.MANIFEST] = manifest
            self.assertTrue(c.verify_once(root, remote=remote.__getitem__))
            remote[c.SOURCES["SENAPRED"][0]] = sen(total=9)
            with self.assertRaisesRegex(ValueError, "SENAPRED"):
                c.verify_once(root, remote=remote.__getitem__)


    def test_arranque_impide_senapred_antiguo(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            remote = self.make_fixture(root)
            path = c.SOURCES["SENAPRED"][0]
            old = sen("2026-08-10T12:12:55-04:00")
            (root / path).write_text(json.dumps(old), encoding="utf-8")
            remote[path] = old
            def live(path, missing_ok=False):
                return remote.get(path) if missing_ok else remote[path]
            with self.assertRaisesRegex(ValueError, "Primer despliegue"):
                c.prepare(root, remote=live, now=NOW, revision_fn=lambda _: "revision")
            self.assertFalse((root / c.MANIFEST).exists())

    def test_no_republica_revision_identica(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            remote = self.make_fixture(root)
            remote[c.MANIFEST] = {"revision": "revision", "fuentes": c.scan(root, remote=remote.__getitem__, now=NOW)}
            def live(path, missing_ok=False):
                return remote.get(path) if missing_ok else remote[path]
            with patch.object(c, "set_output") as output:
                c.prepare(root, remote=live, now=NOW, revision_fn=lambda _: "revision")
                output.assert_called_once_with("publicar", "false")

    def test_republica_si_archivo_visible_difiere_del_manifiesto(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            remote = self.make_fixture(root)
            remote[c.MANIFEST] = {"revision": "revision", "fuentes": c.scan(root, remote=remote.__getitem__, now=NOW)}
            remote[c.SOURCES["SENAPRED"][0]] = sen("2026-12-17T12:40:00+00:00")
            def live(path, missing_ok=False):
                return remote.get(path) if missing_ok else remote[path]
            with patch.object(c, "set_output") as output:
                c.prepare(root, remote=live, now=NOW, revision_fn=lambda _: "revision")
                output.assert_called_once_with("publicar", "true")
            self.assertTrue((root / c.MANIFEST).exists())


if __name__ == "__main__":
    main()
