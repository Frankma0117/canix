#!/usr/bin/env bash
# Resumen diario de eventos clave de todos los proyectos + rotación de logs a 7 días.
# Guarda /opt/ops/logs/digest-AAAAMMDD.log con: reinicios, errores por servicio/contenedor, tamaño de
# los logs de Docker y el estado de los respaldos. Avisa si un servicio acumula muchos errores.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
renice -n 19 $$ >/dev/null 2>&1
OUT="$LOG_DIR/digest-$(TZ=America/Bogota date +%Y%m%d).log"
THRESHOLD="${ERROR_THRESHOLD:-50}"
{
  echo "== Resumen $(TZ=America/Bogota date '+%F %T') (últimas 24 h) =="
  echo "-- canix (journald): reinicios=$(journalctl -u canix --since '24 hours ago' --no-pager 2>/dev/null | grep -c 'Started ')  errores=$(journalctl -u canix --since '24 hours ago' --no-pager 2>/dev/null | grep -ciE '\[PROCESS\]|error|exception')"
  journalctl -u canix --since '24 hours ago' --no-pager 2>/dev/null | grep -iE '\[PROCESS\]|Uncaught|Unhandled|giving up|403' | tail -n 15
  for c in $(docker ps --format '{{.Names}}'); do
    n=$(docker logs --since 24h "$c" 2>&1 | grep -ciE 'error|exception|fatal|panic')
    echo "-- $c: errores=$n  reinicios=$(docker inspect -f '{{.RestartCount}}' "$c" 2>/dev/null)"
    [ "$n" -ge "$THRESHOLD" ] && echo "$c:$n" >> "$STATE_DIR/digest-noisy.$$"
  done
  echo "-- tamaño de logs de Docker (>50 MB):"
  for c in $(docker ps --format '{{.Names}}'); do
    f=$(docker inspect -f '{{.LogPath}}' "$c" 2>/dev/null); s=$(stat -c %s "$f" 2>/dev/null || echo 0)
    [ "$s" -gt 52428800 ] && echo "   $c $((s / 1048576)) MB"
  done
  echo "-- respaldos:"; du -sh "$BACKUP_ROOT"/* 2>/dev/null
  echo "-- disco: $(df -h / | tail -1 | awk '{print $5" usado, "$4" libre"}')"
} > "$OUT" 2>&1

if [ -f "$STATE_DIR/digest-noisy.$$" ]; then
  alert digest "Muchos errores en 24 h" "$(tr '\n' ' ' < "$STATE_DIR/digest-noisy.$$") Ver $OUT" warning
  rm -f "$STATE_DIR/digest-noisy.$$"
fi

# Rotación: logs de ops a 7 días (los .log activos se recortan si pasan de 5 MB).
find "$LOG_DIR" -name 'digest-*.log' -mtime +$((KEEP_DAYS - 1)) -delete
for f in "$LOG_DIR"/backup.log "$LOG_DIR"/watchdog.log "$LOG_DIR"/alerts.log; do
  [ -f "$f" ] && [ "$(stat -c %s "$f")" -gt 5242880 ] && tail -n 2000 "$f" > "$f.tmp" && mv "$f.tmp" "$f"
done
