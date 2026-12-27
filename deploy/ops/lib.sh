#!/usr/bin/env bash
# Funciones comunes del kit de operación (/opt/ops). Se carga con: source "$(dirname "$0")/lib.sh"
OPS_DIR="${OPS_DIR:-/opt/ops}"
LOG_DIR="$OPS_DIR/logs"
STATE_DIR="$OPS_DIR/state"
BACKUP_ROOT="$OPS_DIR/backups"
KEEP_DAYS="${KEEP_DAYS:-7}"
mkdir -p "$LOG_DIR" "$STATE_DIR" "$BACKUP_ROOT"

# shellcheck disable=SC1091
[ -f "$OPS_DIR/ops.env" ] && set -a && . "$OPS_DIR/ops.env" && set +a

# log <archivo> <nivel> <mensaje>  ->  "2026-12-27T03:10:00-05:00 INFO mensaje"
log() {
  local file="$1" level="$2"; shift 2
  printf '%s %s %s\n' "$(TZ=America/Bogota date +%Y-%m-%dT%H:%M:%S%z)" "$level" "$*" >> "$LOG_DIR/$file"
}

# Avisa al administrador (ver alert.sh). Nunca falla el script que lo llama.
alert() { bash "$OPS_DIR/alert.sh" "$@" >/dev/null 2>&1 || true; }
