#!/usr/bin/env bash
# Copia de seguridad diaria de todos los proyectos. Guarda 7 días en /opt/ops/backups/<proyecto>/.
# Las bases SQLite se copian con la API de respaldo en línea de SQLite (no se copia el archivo vivo).
# Los proyectos que ya tienen su propio respaldo (brindix, aula-interactiva, content-assistant) solo se
# verifican (que exista uno de las últimas 26 h) y se les aplica la misma retención de 7 días.
# Un proceso a la vez y con prioridad mínima. Si algo falla avisa al administrador.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
renice -n 19 $$ >/dev/null 2>&1; ionice -c3 -p $$ >/dev/null 2>&1
umask 077

STAMP="$(TZ=America/Bogota date +%Y%m%d-%H%M)"
FAILED=()
log backup.log INFO "inicio (carga: $(cut -d' ' -f1-3 /proc/loadavg))"

step() { # step <proyecto> <comando...>
  local name="$1"; shift
  mkdir -p "$BACKUP_ROOT/$name"
  if "$@" 2>>"$LOG_DIR/backup.log"; then
    log backup.log INFO "$name ok ($(du -sh "$BACKUP_ROOT/$name" | cut -f1) en total)"
  else
    log backup.log ERROR "$name FALLÓ"; FAILED+=("$name")
  fi
}

sqlite_copy() { # sqlite_copy <origen.db> <destino.db.gz>
  local out="$2"
  python3 - "$1" "${out%.gz}" <<'PY' && gzip -f "${out%.gz}"
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst); dst.close(); src.close()
PY
}

b_canix() {
  local d="$BACKUP_ROOT/canix"
  sqlite_copy /opt/canix/data/app.db "$d/app-$STAMP.db.gz" || return 1
  tar -czf "$d/auth_info-$STAMP.tgz" -C /opt/canix auth_info || return 1   # sesión de WhatsApp: no se muestra su contenido
  tar -czf "$d/data-extra-$STAMP.tgz" -C /opt/canix/data --exclude=app.db --exclude=app.db-shm --exclude=app.db-wal --exclude=canix.lock . || return 1
}
b_invit() { tar -czf "$BACKUP_ROOT/invit/data-$STAMP.tgz" -C /opt/invit data; }
b_maniksero() {
  local d="$BACKUP_ROOT/maniksero"
  sqlite_copy /opt/maniksero-web/prisma/dev.db "$d/dev-$STAMP.db.gz" || return 1
  [ -d /opt/maniksero-web/public/uploads ] && tar -czf "$d/uploads-$STAMP.tgz" -C /opt/maniksero-web/public uploads
  return 0
}
b_cania_web() {
  docker exec cania-web-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > "$BACKUP_ROOT/cania-web/db-$STAMP.sql.gz"
  [ "${PIPESTATUS[0]}" = 0 ]
}
b_mail() { docker exec mailserver tar -czf - /var/mail /tmp/docker-mailserver > "$BACKUP_ROOT/mail/mail-$STAMP.tgz"; }

if [ "${1:-}" != "--verify-only" ]; then
  step canix b_canix
  step invit b_invit
  step maniksero b_maniksero
  step cania-web b_cania_web
  step mail b_mail
fi

# Retención de 7 días: carpetas propias y las de los proyectos con respaldo propio.
find "$BACKUP_ROOT" -type f -mtime +$((KEEP_DAYS - 1)) -delete
find /opt/brindix/backups -name 'brindix-*.sql.gz' -mtime +$((KEEP_DAYS - 1)) -delete 2>/dev/null
find /opt/aula-interactiva/data/backups -type f -mtime +$((KEEP_DAYS - 1)) -delete 2>/dev/null
find /opt/content-assistant/data/backups -type f -mtime +$((KEEP_DAYS - 1)) -delete 2>/dev/null

# Verificación de los respaldos propios de otros proyectos (se corre después de que ellos terminen: ver crontab).
if [ "${1:-}" = "--verify-only" ]; then
  for pair in "brindix:/opt/brindix/backups" "aula-interactiva:/opt/aula-interactiva/data/backups" "content-assistant:/opt/content-assistant/data/backups"; do
    n="${pair%%:*}"; p="${pair#*:}"
    if [ -z "$(find "$p" -type f -mmin -1560 2>/dev/null | head -1)" ]; then
      log backup.log ERROR "$n sin respaldo reciente en $p"; FAILED+=("$n(sin respaldo reciente)")
    fi
  done
fi

if [ "${#FAILED[@]}" -gt 0 ]; then
  alert backup "Respaldos fallidos: ${FAILED[*]}" "Revisa /opt/ops/logs/backup.log" critical
  exit 1
fi
log backup.log INFO "fin sin errores"
