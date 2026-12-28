"""Archivo de alertas públicas observadas por GridVision, independiente del feed vigente."""
import argparse
import hashlib
import html
import json
import re
import subprocess
import unicodedata
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/Santiago")
ROOT = Path(__file__).resolve().parents[1]
INPUT = "data/alertas_senapred.json"
OUTPUT = ROOT / "data/historial_senapred.json"
ASSETS = {
    "PECN": ("magallanes", "magallanes", "punta arenas"),
    "PEVP": ("magallanes", "magallanes", "punta arenas"),
    "Capullo": ("los lagos", "osorno", "puyehue"),
    "Pulelfu": ("los lagos", "osorno", "puyehue"),
}
LEVEL = {"ATP": 1, "VERDE": 1, "AMARILLA": 2, "ROJA": 3}
ACTIVE = {"VIGENTE", "VIGENTE_ACTUALIZADA"}
MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]


def plain(s):
    s = html.unescape(re.sub(r"<[^>]*>", " ", str(s or "")))
    s = "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))
    return " ".join(s.split())


def dt(s):
    try:
        val = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return val.astimezone(TZ) if val.tzinfo else val.replace(tzinfo=TZ)
    except (ValueError, TypeError):
        return None


def whole(s, phrase):
    return bool(re.search(r"(?<!\w)" + re.escape(phrase) + r"(?!\w)", s))


def territory(a):
    """Conservative scope: structured fields first, headline for missing lower-level fields.
    Returns geographical coverage, NOT real operational impact.
    """
    region = plain(a.get("regiones"))
    title = plain(a.get("titulo"))
    province = plain(a.get("provincias"))
    commune = plain(a.get("comunas"))
    # The headline often specifies a municipality even when metaData is blank.
    match = re.search(r"\b(?:para|en)\s+(.+?)(?:\s+por\b|$)", title)
    scope = match.group(1) if match else ""
    lower = bool(re.search(r"\b(comunas?|provincias?|sectores?|localidades?)\b", scope))
    regional = bool(re.search(r"\bregion(?:es)?\b", scope))
    out = []
    for asset, (reg, prov, com) in ASSETS.items():
        if not whole(region, reg) and not (not region and whole(scope, reg)):
            continue
        # Prefer explicitly delimited place names. If wording explicitly narrows
        # the scope to a different commune, regional metadata must not broaden it.
        if lower:
            if whole(scope, com):
                out.append(asset)
            elif any(whole(part, prov) for part in re.findall(r"\bprovincias?\s+(.+?)(?=\bcomunas?\b|$)", scope)):
                out.append(asset)
            elif not re.search(r"\b(?:comunas?|provincia[s]?)\b", scope) and whole(commune, com):
                out.append(asset)
        elif commune or province:
            if (commune and whole(commune, com)) or (not commune and whole(province, prov)):
                out.append(asset)
        elif regional:
            out.append(asset)
    return out


def start_date(a):
    """Only explicit declared start or an original declaration, not monitor date."""
    published = dt(a.get("fechaHora"))
    title = plain(a.get("titulo"))
    body = plain(a.get("contenido"))
    # e.g. "vigente desde el 23 de diciembre de 2026"
    m = re.search(r"(?:vigente[s]?|mantuv[oa] vigente)\s+desde\s+(?:el\s+)?(\d{1,2})\s+de\s+(" + "|".join(MONTHS) + r")(?:\s+de[l]?\s+(\d{4}))?", body)
    if m and (m.group(3) or published):
        try:
            year = int(m.group(3)) if m.group(3) else published.year
            v = date(year, MONTHS.index(m.group(2)) + 1, int(m.group(1)))
            if not m.group(3) and v > published.date():
                v = date(year - 1, v.month, v.day)
            return v.isoformat()
        except ValueError:
            pass
    if published and re.match(r"(?:se\s+)?declara\s+alerta", title):
        return published.date().isoformat()
    return None


def new_archive():
    return {"schema": 1, "fuente": "SENAPRED", "zona": "America/Santiago",
            "metodo": "Observaciones de copias GridVision; no es inventario oficial exhaustivo",
            "activos": list(ASSETS), "cobertura": {}, "eventos": {}, "ultimoCommit": None,
            "ultimaConsulta": None, "omitidas": 0}


def valid_snapshot(s):
    return (isinstance(s, dict) and s.get("fuente") == "SENAPRED"
            and dt(s.get("generadoEn")) is not None and isinstance(s.get("alertas"), list)
            and type(s.get("totalAlertasSenapred")) is int and s["totalAlertasSenapred"] > 0
            and type(s.get("totalAlertasRelevantes")) is int
            and s["totalAlertasRelevantes"] == len(s["alertas"]) <= s["totalAlertasSenapred"]
            and all(isinstance(a, dict) and a.get("estadoVigencia") in {"VIGENTE","VIGENTE_ACTUALIZADA","CANCELADA","HISTORICA","POR_VERIFICAR"} and a.get("codigoVisual") for a in s["alertas"]))


def key_hash(s):
    return hashlib.sha256(s.encode()).hexdigest()[:24]


def apply_snapshot(arc, snap):
    if not valid_snapshot(snap):
        return False
    moment = dt(snap["generadoEn"])
    current = dt(arc.get("ultimaConsulta"))
    if current and moment <= current:
        return False
    day = moment.date().isoformat()
    timestamp = moment.isoformat()
    c = arc["cobertura"].setdefault(day, {"consultas": 0, "primera": timestamp, "ultima": timestamp, "maxBrechaMin": 0})
    if current and current.date() == moment.date():
        c["maxBrechaMin"] = max(c["maxBrechaMin"], int((moment - current).total_seconds() / 60))
    c["consultas"] += 1
    c["ultima"] = timestamp
    arc["ultimaConsulta"] = timestamp
    events = arc["eventos"]
    # Process declarations first so a redundant monitoring publication in the
    # same snapshot can be linked to its original episode.
    for a in sorted(snap["alertas"], key=lambda a: (dt(a.get("fechaHora")) or moment, str(a.get("id")))):
        title = str(a.get("titulo") or "").strip()
        lvl = a.get("codigoVisual")
        lvl = "ATP" if lvl == "VERDE" else lvl
        state = a.get("estadoVigencia")
        assets = territory(a)
        slug = str(a.get("urlAccess") or "")
        if not title or not slug or not re.fullmatch(r"[a-zA-Z0-9-]+", slug) or lvl not in LEVEL:
            continue
        # Only additionally ingest termination/changes for known episodes.
        id_ = next((k for k, e in events.items() if slug in e["enlaces"]), None)
        start = start_date(a)
        region = plain(a.get("regiones"))
        risk = plain(a.get("riesgo"))
        # A monitor with a different slug can be the same official alert. Require
        # explicit common start, region, risk and same geographical coverage.
        continuing = bool(re.match(r"(?:monitoreo|(?:se\s+)?modifica)", plain(title)))
        if not id_ and start and assets and continuing:
            matches = [k for k, e in events.items()
                       if e["inicio"] == start and e["regionClave"] == region
                       and any(p["riesgoClave"] == risk and p["activos"] == assets for p in e["publicaciones"].values())
                       and not any(p["estado"] == "CANCELADA" for p in e["publicaciones"].values())]
            if len(matches) == 1:
                id_ = matches[0]
        if not id_:
            if not assets or state not in ACTIVE:
                continue
            id_ = key_hash(slug)
            events[id_] = {"inicio": start, "region": str(a.get("regiones") or ""),
                           "regionClave": region, "enlaces": [], "publicaciones": {}, "dias": {}}
        event = events[id_]
        if start and not event["inicio"]:
            event["inicio"] = start
        if slug not in event["enlaces"]:
            event["enlaces"].append(slug)
        # ID may be reused by the upstream system; include meaningful revisions.
        # No HTML body retained; only necessary public metadata.
        published = dt(a.get("fechaHora"))
        pub = {"titulo": title, "fecha": published.isoformat() if published else None,
               "nivel": lvl, "estado": state, "riesgo": str(a.get("riesgo") or ""),
               "riesgoClave": risk, "activos": assets, "url": slug}
        pkey = key_hash(json.dumps(pub, sort_keys=True, ensure_ascii=False))
        p = event["publicaciones"].setdefault(pkey, {**pub, "primeraObservacion": timestamp, "ultimaObservacion": timestamp})
        p["ultimaObservacion"] = timestamp
        if state in ACTIVE and assets:
            entry = event["dias"].setdefault(day, {})
            for asset in assets:
                if LEVEL[lvl] > LEVEL.get(entry.get(asset), 0):
                    entry[asset] = lvl
    return True


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, stderr=subprocess.PIPE, text=True)


def from_git(path, rebuild=False):
    arc = new_archive()
    if path.exists() and not rebuild:
        previous = json.loads(path.read_text())
        if previous.get("schema") != 1:
            raise ValueError("Formato de historial no reconocido")
        if previous.get("ultimoCommit"):
            arc = previous
    cursor = arc.get("ultimoCommit")
    if cursor:
        try:
            git("merge-base", "--is-ancestor", cursor, "HEAD")
        except subprocess.CalledProcessError:
            raise RuntimeError("Discontinuidad de historia Git; revisar antes de reconstruir.")
        commits = git("log", "--reverse", "--format=%H", cursor + "..HEAD", "--", INPUT).splitlines()
    else:
        # Initial rebuild from actual version history. Seed provided at deployment
        # is visibly partial; it is replaced, not added, by this reconstruction.
        commits = git("log", "--reverse", "--format=%H", "HEAD", "--", INPUT).splitlines()
    for sha in commits:
        try:
            snap = json.loads(git("show", f"{sha}:{INPUT}"))
        except (subprocess.CalledProcessError, json.JSONDecodeError):
            arc["omitidas"] += 1
        else:
            if not valid_snapshot(snap):
                arc["omitidas"] += 1
            else:
                apply_snapshot(arc, snap)
        arc["ultimoCommit"] = sha
    if not arc["ultimaConsulta"]:
        raise RuntimeError("No se encontraron copias válidas; preservar el archivo anterior.")
    return arc


def save(arc, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(arc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--output", type=Path, default=OUTPUT)
    ap.add_argument("--copias", type=Path, nargs="+", help="Semilla verificable de copias recuperadas (sin cursor)")
    ap.add_argument("--reconstruir", action="store_true")
    args = ap.parse_args()
    if args.copias:
        arc = new_archive()
        copies = [json.loads(p.read_text()) for p in args.copias]
        for s in sorted(copies, key=lambda s: s.get("generadoEn", "")):
            apply_snapshot(arc, s)
        if not arc["ultimaConsulta"]:
            raise RuntimeError("Sin copias válidas")
    else:
        arc = from_git(args.output, args.reconstruir)
    save(arc, args.output)
    print(f"Historial: {len(arc['eventos'])} eventos, {len(arc['cobertura'])} días observados; última consulta {arc['ultimaConsulta']}")


if __name__ == "__main__":
    main()
