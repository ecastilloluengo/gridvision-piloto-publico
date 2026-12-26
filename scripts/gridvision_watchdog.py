#!/usr/bin/env python3
"""Supervisor de ejecuciones, no de señales ni de alarmas operacionales.

No cancela jobs, no modifica fuentes ni credenciales y nunca simula éxito.
La recuperación interna de cada workflow sigue siendo responsable de validar datos.
"""
import json
import os
import subprocess
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

from recuperacion_gridvision import Ventana, reintentar

ARTIFACT = "gridvision-watchdog-state"
WORKFLOW = "gridvision-watchdog.yml"
MAX_ATTEMPTS = 2
BOT = "github-actions[bot]"


@dataclass(frozen=True)
class Module:
    name: str
    workflow: str
    stale_min: int
    cooldown_min: int
    stuck_min: int


MODULES = (
    Module("DMC", "dmc-nacional-3h.yml", 45, 15, 100),
    Module("SENAPRED", "senapred.yml", 35, 10, 65),
    Module("VULCANO", "vulcano-estados-oficiales.yml", 240, 20, 110),
    Module("SITR", "sitr-monitor.yml", 30, 10, 45),
    Module("Pages", "gridvision-publicador-pages.yml", 45, 15, 105),
)


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def minutes(now, value):
    return max(0, (now - stamp(value)) / 60)


def success_key(run):
    return f"{run['id']}:{run.get('run_attempt', 1)}" if run else ""


def latest_success(runs):
    good = [r for r in runs if r["status"] == "completed" and r.get("conclusion") == "success"]
    return max(good, key=lambda r: stamp(r["updated_at"]), default=None)


def decision(module, runs, record, now):
    """Pure decision; preserves requests even when the API never starts a run."""
    good = latest_success(runs)
    baseline = success_key(good)
    if record.get("baseline") != baseline:
        record.clear()
        record["baseline"] = baseline
    requests = record.setdefault("requests", [])
    # A successful completion refreshes the monitor, even if no upstream changes existed.
    if good and minutes(now, good["updated_at"]) < module.stale_min:
        requests.clear()
        return "healthy", f"Última ejecución exitosa hace {minutes(now, good['updated_at']):.0f} min."

    active = [r for r in runs if r["status"] != "completed"]
    if active:
        older = max(minutes(now, r["created_at"]) for r in active)
        if older > module.stuck_min:
            return "blocked", f"Ejecución activa/encolada desde hace {older:.0f} min; no se cancela ni duplica."
        return "wait", "Ya existe una ejecución activa o en cola."

    # Backup if an artifact was not saved after a dispatch. The scheduled runs
    # and independent dispatches already perform internal recovery and are valid
    # attempts too; otherwise frequent failures could mask a persistent incident.
    after = stamp(good["updated_at"]) if good else 0
    failed_runs = [
        r for r in runs
        if r["status"] == "completed" and r.get("conclusion") != "success"
        and r.get("event") in ("schedule", "workflow_dispatch", "push")
        and stamp(r["created_at"]) >= after
    ]
    # The same dispatch can be represented both in the state and in runs.
    # max (not sum) prevents double-counting confirmed dispatches.
    attempts = max(len(requests), len(failed_runs))

    # Let the latest dispatch become visible before declaring exhausted.
    if requests and now - max(requests) < module.cooldown_min * 60:
        return "wait", "En pausa entre intentos; se comprobará en el siguiente ciclo."
    if attempts >= MAX_ATTEMPTS:
        return "exhausted", f"Sin éxito tras {attempts} solicitudes/ejecuciones automáticas de recuperación."
    recent = []
    recent.extend(stamp(r["updated_at"]) for r in runs if r["status"] == "completed"
                  and stamp(r["updated_at"]) >= after and r.get("conclusion") != "success")
    if recent and now - max(recent) < module.cooldown_min * 60:
        return "wait", "En pausa entre intentos; se comprobará en el siguiente ciclo."
    return "dispatch", f"Actualización atrasada; solicitud de recuperación {attempts + 1}/{MAX_ATTEMPTS}."


class API:
    def __init__(self, repo, token):
        self.repo = repo
        self.token = token

    def request(self, path, method="GET", data=None):
        req = Request(
            f"https://api.github.com/repos/{self.repo}/{path}",
            data=json.dumps(data).encode() if data is not None else None,
            method=method,
            headers={"Authorization": f"Bearer {self.token}",
                     "Accept": "application/vnd.github+json",
                     "X-GitHub-Api-Version": "2022-11-28",
                     "Content-Type": "application/json",
                     "User-Agent": "GridVision-Watchdog"},
        )
        def call():
            with urlopen(req, timeout=20) as response:
                raw = response.read()
                return json.loads(raw) if raw else {}
        # Only safe GETs can be automatically retried: a POST might have succeeded
        # even if its response was lost. The next cycle reconciles observed runs.
        if method == "GET":
            return reintentar(call, "Watchdog: consulta GitHub", ventana=Ventana(35),
                              pausas=(3, 6, 10), describir=lambda e: type(e).__name__)
        return call()

    def runs(self, workflow, per_page=30):
        query = urlencode({"branch": "main", "per_page": per_page})
        return self.request(f"actions/workflows/{workflow}/runs?{query}")["workflow_runs"]

    def issues(self):
        page = 1
        while True:
            result = self.request(f"issues?state=open&per_page=100&page={page}")
            yield from result
            if len(result) < 100:
                break
            page += 1


def load_state(api, target, current_id):
    # Only use artifacts from previous runs of this exact main-branch workflow.
    for run in api.runs(WORKFLOW, per_page=10):
        if str(run["id"]) == current_id or run["status"] != "completed":
            continue
        found = api.request(f"actions/runs/{run['id']}/artifacts?per_page=100")["artifacts"]
        if not any(a["name"] == ARTIFACT and not a["expired"] for a in found):
            continue
        with tempfile.TemporaryDirectory() as folder:
            subprocess.run(["gh", "run", "download", str(run["id"]), "--repo", api.repo,
                            "--name", ARTIFACT, "--dir", folder],
                           check=True, timeout=60)
            state = json.loads((Path(folder) / target.name).read_text(encoding="utf-8"))
        if (not isinstance(state, dict) or state.get("version") != 1
                or not isinstance(state.get("modules"), dict)):
            raise ValueError("Registro Watchdog incompatible; no se iniciarán recuperaciones a ciegas.")
        return state
    return {"version": 1, "modules": {}}


def save_state(target, state):
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(state, indent=2), encoding="utf-8")
    temp.replace(target)


def issue_title(module):
    return f"GridVision Watchdog: recuperación pendiente de {module.name}"


def find_issue(issues, module):
    return next((i for i in issues if i.get("title") == issue_title(module)
                 and i.get("user", {}).get("login") == BOT and "pull_request" not in i), None)


def notify(api, module, existing, note):
    if existing:
        return f"Incidencia ya registrada: #{existing['number']}."
    # This public issue contains only workflow status, not SITR signals or secrets.
    issue = api.request("issues", "POST", {
        "title": issue_title(module),
        "body": (
            "El supervisor detectó que el módulo no ha completado su actualización.\n\n"
            f"**Diagnóstico:** {note}\n\n"
            "No se han omitido validaciones ni alterado alarmas o credenciales. "
            "Revisar las ejecuciones; los ciclos normales siguen habilitados. "
            "El supervisor cerrará esta incidencia tras una ejecución reciente exitosa.\n\n"
            f"[Historial del módulo](https://github.com/{api.repo}/actions/workflows/{module.workflow})"
        ),
        "assignees": [api.repo.split("/")[0]],
    })
    return f"Incidencia registrada: #{issue['number']}."


def summary(message):
    print(message, flush=True)
    filename = os.environ.get("GITHUB_STEP_SUMMARY")
    if filename:
        with open(filename, "a", encoding="utf-8") as output:
            output.write(f"- {message}\n")


def supervise(api, state, target, now):
    issues = list(api.issues())
    errors = []
    for module in MODULES:
        record = state["modules"].setdefault(module.name, {})
        existing = find_issue(issues, module)
        try:
            runs = api.runs(module.workflow)
            action, note = decision(module, runs, record, now)
            if action == "healthy":
                if existing:
                    api.request(f"issues/{existing['number']}", "PATCH",
                                {"state": "closed", "state_reason": "completed"})
                    note += f" Incidencia #{existing['number']} cerrada por recuperación."
            elif action == "dispatch":
                # Disabled workflows may have been stopped deliberately; never enable them.
                config = api.request(f"actions/workflows/{module.workflow}")
                if config.get("state") != "active":
                    note += " Workflow deshabilitado; no se reactiva sin autorización."
                    note += " " + notify(api, module, existing, note)
                else:
                    # Record before asking GitHub; a failed response is not proof of a failed dispatch.
                    record["requests"].append(now)
                    save_state(target, state)
                    try:
                        api.request(f"actions/workflows/{module.workflow}/dispatches", "POST",
                                    {"ref": "main"})
                        note += " Solicitud aceptada; se verificará la ejecución en el siguiente ciclo."
                    except (HTTPError, URLError, TimeoutError) as exc:
                        note += f" Solicitud no confirmada ({type(exc).__name__}); se reconciliará en el siguiente ciclo."
            elif action in ("exhausted", "blocked"):
                note += " " + notify(api, module, existing, note)
            summary(f"{module.name}: {note}")
        except Exception as exc:
            # Other modules can still be inspected; distinguish supervisor failure
            # from a module's failed update. Never print request headers or secrets.
            summary(f"{module.name}: no se pudo completar la supervisión ({type(exc).__name__}).")
            errors.append(module.name)
        finally:
            save_state(target, state)
    if errors:
        raise RuntimeError("Supervisión incompleta: " + ", ".join(errors))


def main():
    api = API(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"])
    target = Path(os.environ["GRIDVISION_WATCHDOG_STATE"])
    state = load_state(api, target, os.environ["GITHUB_RUN_ID"])
    save_state(target, state)
    summary("Supervisión de ejecuciones GridVision (no modifica las alarmas operacionales).")
    supervise(api, state, target, datetime.now(timezone.utc).timestamp())


if __name__ == "__main__":
    main()
