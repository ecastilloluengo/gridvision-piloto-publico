#!/usr/bin/env bash
# Reintento acotado sin force: no fusionar actualizaciones concurrentes de la misma fuente.
set -euo pipefail
[[ $# -eq 1 ]] || { echo 'Indicar ruta de datos autorizada' >&2; exit 2; }
ruta="$1"
case "$ruta" in
  data/dmc/|data/alertas_senapred.json|data/historial_senapred.json|data/vulcano/estados_oficiales.json|data/offline/osm-zonas-v1/) ;;
  *) echo "Ruta no autorizada: $ruta" >&2; exit 2;;
esac
for intento in 1 2 3; do
  git fetch origin refs/heads/main:refs/remotes/origin/main
  padre="$(git rev-parse HEAD^)"
  remoto="$(git rev-parse origin/main)"
  if [[ "$padre" != "$remoto" ]]; then
    git merge-base --is-ancestor "$padre" "$remoto" || {
      echo 'Historia remota cambio, cancelar sin forzar' >&2; exit 1;
    }
    if ! git diff --quiet "$padre" "$remoto" -- "$ruta"; then
      echo 'La misma fuente cambio en paralelo; conservar version remota y reintentar en otro ciclo' >&2
      exit 1
    fi
    git rebase origin/main || { git rebase --abort; exit 1; }
  fi
  if git push origin HEAD:main; then
    exit 0
  fi
  sleep "$((intento * 2))"
done
echo 'Push no confirmado tras tres intentos; no publicar.' >&2
exit 1
