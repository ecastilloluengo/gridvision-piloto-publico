#!/usr/bin/env python3
"""Empaqueta un catálogo DMC validado en un único JSON coherente.
No cambia la fuente, las geometrías ni los archivos documentales existentes.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re

MAX_BYTES = 25 * 1024 * 1024
CODE = re.compile(r"^(?:A|AA)\d+(?:-\d+)?/20\d{2}$")
FIELDS = {
    "zonas": ("archivoGeojson", ".geojson"),
    "cobertura": ("archivoCobertura", "_cobertura.geojson"),
    "impactos": ("archivoImpactos", "_impactos.json"),
    "ficha": ("archivoDocumento", "_documento.json"),
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_atomic(path, raw):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_bytes(raw)
    temp.replace(path)


def generar(root):
    folder = root / "data" / "dmc"
    index_path = folder / "indice.json"
    index = read_json(index_path)
    docs = index.get("avisos")
    stamp = index.get("catalogoActualizadoEn")
    if (index.get("fuente") != "DMC" or index.get("alcanceCatalogo") != "DECLARADO_COMPLETO"
            or not isinstance(stamp, str) or not stamp or not isinstance(docs, list) or not docs):
        raise ValueError("Índice DMC incompleto")
    items = {}
    for doc in docs:
        code = doc.get("codigo", "")
        if not CODE.fullmatch(code) or code in items or doc.get("tipo") not in ("Aviso", "Alerta", "Alarma"):
            raise ValueError("Documento inválido: " + code)
        stem = code.replace("/", "_")
        item = {}
        for key, (field, suffix) in FIELDS.items():
            name = stem + suffix
            if doc.get(field) != "data/dmc/" + name:
                raise ValueError("Ruta documental no coincide: " + code)
            value = read_json(folder / name)
            if key in ("zonas", "cobertura"):
                fs = value.get("features")
                if (value.get("type") != "FeatureCollection" or not isinstance(fs, list) or not fs
                        or any(f.get("geometry", {}).get("type") not in ("Polygon", "MultiPolygon")
                               or f.get("properties", {}).get("codigoMeteo") != code for f in fs)):
                    raise ValueError("Geometría inválida: " + code)
            elif value.get("codigo") != code:
                raise ValueError("Detalle no coincide: " + code)
            item[key] = value
        items[code] = item
    snapshot = {"schema": 1, "fuente": "DMC", "catalogoActualizadoEn": stamp,
                "avisos": docs, "documentos": items}
    raw = (json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    if len(raw) > MAX_BYTES:
        raise ValueError("Snapshot excede límite")
    dig = hashlib.sha256(raw).hexdigest()
    target = folder / "snapshot_v14.json"
    if not target.is_file() or target.read_bytes() != raw:
        write_atomic(target, raw)
    index["snapshotV14"] = {"archivo": "data/dmc/snapshot_v14.json", "sha256": dig, "bytes": len(raw)}
    write_atomic(index_path, (json.dumps(index, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    print(f"DMC V14: {len(items)} documentos, {len(raw)} bytes, sha256 {dig}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--raiz", type=Path, default=Path("."))
    generar(p.parse_args().raiz.resolve())
