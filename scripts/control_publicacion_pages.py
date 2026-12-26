#!/usr/bin/env python3
"""Control de publicación consolidada. No escribe datos de ninguna fuente."""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo
from recuperacion_gridvision import es_transitorio, reintentar

BASE = "https://ecastilloluengo.github.io/gridvision-piloto-publico/"
MANIFEST = "data/estado_publicacion_pages.json"
SOURCES = {
    "DMC": ("data/dmc/indice.json", "ultimaConsultaExitosa", 60),
    "SENAPRED": ("data/alertas_senapred.json", "generadoEn", 45),
    "VULCANO": ("data/vulcano/estados_oficiales.json", "consultadoEn", 270),
}
MAX_BYTES = 25 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def utc_timestamp(value, *, catalog=False):
    require(isinstance(value, str), "Fecha ausente o invalida")
    if catalog:
        dt = datetime.strptime(value, "%Y-%m-%d %H:%M")
        dt = dt.replace(tzinfo=ZoneInfo("America/Santiago"))
    else:
        dt = datetime.fromisoformat(value)
        require(dt.tzinfo is not None, "Fecha sin zona horaria")
    return dt.astimezone(timezone.utc)


def digest(data):
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def validate_source(name, data, *, now=None):
    require(isinstance(data, dict), f"{name}: JSON no es un objeto")
    path, field, limite = SOURCES[name]
    now = now or datetime.now(timezone.utc)
    expected = {"DMC": "DMC", "SENAPRED": "SENAPRED", "VULCANO": "SERNAGEOMIN"}[name]
    require(data.get("fuente") == expected, f"{name}: fuente incorrecta")
    dt = utc_timestamp(data.get(field))
    require(dt <= now + timedelta(minutes=2), f"{name}: fecha futura")
    if name == "DMC":
        require(isinstance(data.get("avisos"), list) and bool(data["avisos"]), "DMC: catalogo ausente/vacio")
        catalog = utc_timestamp(data.get("catalogoActualizadoEn"), catalog=True)
        require(catalog <= now + timedelta(minutes=2), "DMC: catalogo futuro")
    elif name == "SENAPRED":
        alerts = data.get("alertas")
        total = data.get("totalAlertasSenapred")
        relevant = data.get("totalAlertasRelevantes")
        # Mantiene el criterio conservador de producción: una respuesta global de 0
        # no confirma por sí sola que no existan alertas; no sustituir datos válidos.
        require(isinstance(alerts, list), "SENAPRED: alertas invalidas")
        require(type(total) is int and total > 0, "SENAPRED: cero registros o contador invalido")
        require(type(relevant) is int and relevant == len(alerts) and relevant <= total,
                "SENAPRED: contador de alertas relevantes inconsistente")
    elif name == "VULCANO":
        records = data.get("volcanes")
        require(data.get("schema") == 1 and data.get("esquema") in ("EAV_0_5", "EAV_PENDIENTE"),
                "VULCANO: esquema incorrecto")
        require(isinstance(records, list) and len(records) == 2 and
                all(isinstance(r, dict) for r in records) and
                {r.get("clave") for r in records} == {"villarrica", "nevados_chillan"},
                "VULCANO: registros incompletos")
        for record in records:
            level = record.get("eav")
            require(type(level) is int and 0 <= level <= 5, "VULCANO: EAV no confirmado")
    age = max(0, int((now - dt).total_seconds() / 60))
    return {"archivo": path, "consultaExitosa": dt.isoformat(), "edadMinutosAlPublicar": age,
            "umbralMinutos": limite, "estadoAlPublicar": "ACTUALIZADO" if age <= limite else "DESACTUALIZADO",
            "sha256": digest(data)}


def compare_source(name, current, previous, *, now=None):
    a = validate_source(name, current, now=now)
    b = validate_source(name, previous, now=now)
    new_date = utc_timestamp(a["consultaExitosa"])
    old_date = utc_timestamp(b["consultaExitosa"])
    require(new_date >= old_date, f"{name}: retroceso en fecha de consulta")
    if name == "DMC":
        cat_new = utc_timestamp(current["catalogoActualizadoEn"], catalog=True)
        cat_old = utc_timestamp(previous["catalogoActualizadoEn"], catalog=True)
        require(cat_new >= cat_old, "DMC: retroceso en fecha de catalogo")
    require(new_date > old_date or a["sha256"] == b["sha256"],
            f"{name}: contenido diferente con la misma fecha; revisar antes de publicar")
    return a


def fetch(path, *, missing_ok=False):
    request = Request(BASE + path + "?gv=" + str(time.time_ns()), headers={
        "User-Agent": "GridVision-Publicador-Pages/1.0", "Cache-Control": "no-cache"
    })
    try:
        with urlopen(request, timeout=15) as response:
            require(response.status == 200, f"Pages: HTTP {response.status}")
            raw = response.read(MAX_BYTES + 1)
            require(len(raw) <= MAX_BYTES, f"Pages: archivo demasiado grande: {path}")
            return json.loads(raw.decode("utf-8-sig"))
    except HTTPError as exc:
        if missing_ok and exc.code == 404:
            return None
        raise


def scan(root, *, remote=fetch, now=None, remote_hashes=None):
    result = {}
    for name, (path, _, _) in SOURCES.items():
        current = read_json(root / path)
        previous = remote(path)
        result[name] = compare_source(name, current, previous, now=now)
        # V14: si el índice anuncia un paquete, validar sus bytes antes de publicar.
        if name == "DMC" and current.get("snapshotV14") is not None:
            meta = current["snapshotV14"]
            require(isinstance(meta, dict) and meta.get("archivo") == "data/dmc/snapshot_v14.json",
                    "DMC: ruta del paquete V14 inválida")
            raw = (root / meta["archivo"]).read_bytes()
            require(len(raw) <= MAX_BYTES and len(raw) == meta.get("bytes") and
                    hashlib.sha256(raw).hexdigest() == meta.get("sha256"),
                    "DMC: integridad de paquete V14 no confirmada")
            bundle = json.loads(raw.decode("utf-8"))
            require(bundle.get("schema") == 1 and bundle.get("fuente") == "DMC" and
                    bundle.get("catalogoActualizadoEn") == current["catalogoActualizadoEn"] and
                    bundle.get("avisos") == current["avisos"],
                    "DMC: paquete V14 pertenece a otro catálogo")
            result[name]["snapshotJsonSha256"] = digest(bundle)
        if remote_hashes is not None:
            remote_hashes[name] = digest(previous)
    return result


def revision(root):
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()


def set_output(key, value):
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as stream:
            stream.write(f"{key}={value}\n")


def prepare(root, *, remote=fetch, now=None, revision_fn=revision):
    now = now or datetime.now(timezone.utc)
    current_rev = revision_fn(root)
    remote_hashes = {}
    sources = scan(root, remote=remote, now=now, remote_hashes=remote_hashes)
    old = remote(MANIFEST, missing_ok=True)
    # Arranque: no consolidar por primera vez la copia August de SENAPRED.
    if old is None:
        require(sources["SENAPRED"]["estadoAlPublicar"] == "ACTUALIZADO",
                "Primer despliegue: primero ejecutar Actualizar SENAPRED y confirmar datos recientes")
    if isinstance(old, dict) and old.get("revision") == current_rev:
        old_sources = old.get("fuentes", {})
        if isinstance(old_sources, dict) and all(isinstance(old_sources.get(n), dict) and
               old_sources[n].get("sha256") == d["sha256"] == remote_hashes[n] for n, d in sources.items()):
            print("La revision y los tres archivos ya estan publicados; no repetir despliegue.")
            set_output("publicar", "false")
            return
    manifest = {"schema": 1, "revision": current_rev, "preparadoEn": now.isoformat(), "fuentes": sources}
    path = root / MANIFEST
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for name, info in sources.items():
        print(f"{name}: {info['consultaExitosa']} — {info['estadoAlPublicar']}")
    set_output("publicar", "true")


def verify_once(root, *, remote=fetch):
    expected = read_json(root / MANIFEST)
    actual = remote(MANIFEST)
    require(actual == expected, "Pages: manifiesto de otra revision")
    for name, (path, _, _) in SOURCES.items():
        expected_hash = expected["fuentes"][name]["sha256"]
        require(digest(remote(path)) == expected_hash, f"Pages: {name} no coincide con la version publicada")
    snapshot_hash = expected["fuentes"]["DMC"].get("snapshotJsonSha256")
    if snapshot_hash:
        require(digest(remote("data/dmc/snapshot_v14.json")) == snapshot_hash,
                "Pages: paquete DMC V14 no coincide con la versión publicada")
    return True


def verify(root):
    # Tras el despliegue, Pages puede tardar en servir la misma revisión en
    # todos los archivos. Sólo la comparación completa confirma la recuperación.
    def verificar():
        verify_once(root)
        print("OK: revision y DMC/SENAPRED/VULCANO coinciden con Pages")

    def recuperable(exc):
        if isinstance(exc, HTTPError):
            return exc.code == 404 or es_transitorio(exc)
        return es_transitorio(exc) or isinstance(exc, (ValueError, KeyError, TypeError))

    reintentar(verificar, "Pages: verificación del despliegue",
               recuperable=recuperable, segundos_defecto=360)


def validate_senapred(root, before):
    now = datetime.now(timezone.utc)
    path = root / SOURCES["SENAPRED"][0]
    current = read_json(path)
    previous = read_json(before)
    info = compare_source("SENAPRED", current, previous, now=now)
    require(utc_timestamp(info["consultaExitosa"]) >= now - timedelta(minutes=10),
            "SENAPRED: nueva consulta no es reciente")
    print("SENAPRED validado:", info["consultaExitosa"], "registros:", current["totalAlertasSenapred"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("accion", choices=["preparar", "verificar", "validar-senapred"])
    ap.add_argument("--raiz", type=Path, default=Path("."))
    ap.add_argument("--antes", type=Path)
    args = ap.parse_args()
    if args.accion == "validar-senapred":
        if args.antes is None:
            ap.error("Falta --antes")
        validate_senapred(args.raiz, args.antes)
    elif args.accion == "preparar":
        reintentar(lambda: prepare(args.raiz), "Pages: validación previa")
    else:
        verify(args.raiz)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        print(f"SIN CONFIRMAR: {exc}", file=sys.stderr)
        sys.exit(1)
