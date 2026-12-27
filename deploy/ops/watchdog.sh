#!/usr/bin/env bash
# Vigilante externo (cada minuto desde cron). Avisa cuando algo lleva 3 comprobaciones seguidas caído,
# recuerda cada 6 h si sigue caído y avisa al recuperarse. Un proceso muerto no puede avisar por sí
# mismo: por eso este vigilante vive fuera de las aplicaciones.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
exec 9>"$STATE_DIR/watchdog.lock"; flock -n 9 || exit 0

NEED=3; REMIND=$((6 * 3600))

# check <nombre> <severidad> <ok:0|1> <detalle>
check() {
  local name="$1" sev="$2" ok="$3" detail="$4" f="$STATE_DIR/wd-$1"
  local fails=0 alerted=0
  [ -f "$f" ] && read -r fails alerted < "$f"
  if [ "$ok" = 1 ]; then
    [ "$alerted" != 0 ] && { log watchdog.log INFO "$name recuperado"; alert watchdog "Recuperado: $name" "Vuelve a responder." warning; }
    rm -f "$f"; return
  fi
  fails=$((fails + 1))
  local now; now=$(date +%s)
  if [ "$fails" -ge "$NEED" ] && { [ "$alerted" = 0 ] || [ $((now - alerted)) -ge "$REMIND" ]; }; then
    log watchdog.log ERROR "$name caído: $detail"
    CANIX_DOWN=$([ "$name" = canix ] && echo 1 || echo 0) alert watchdog "Caído: $name" "$detail" "$sev"
    alerted=$now
  fi
  echo "$fails $alerted" > "$f"
}

# Canix: proceso y /health (incluye base de datos).
if systemctl is-active --quiet canix && curl -sf --max-time 8 http://127.0.0.1:3000/health >/dev/null; then
  check canix critical 1 ""
else
  check canix critical 0 "El servicio canix no responde en /health o systemd lo reporta detenido."
fi

# Sitios públicos: cualquier respuesta menor a 500 cuenta como viva.
for site in canix brindix cania-web aula-interactiva invit maniksero panel; do
  host="$site.cania.app"; [ "$site" = cania-web ] && host="cania.app"
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 12 "https://$host/" || echo 000)
  [ "$code" -ge 100 ] && [ "$code" -lt 500 ] && ok=1 || ok=0
  check "site-$site" warning "$ok" "https://$host respondió $code."
done

# Contenedores esperados.
running=$(docker ps --format '{{.Names}}' 2>/dev/null)
for c in brindix-backend-1 brindix-db-1 brindix-frontend-1 cania-web-app-1 cania-web-db-1 aula-interactiva-web-1 invit-web-1 mailserver maniksero-web; do
  echo "$running" | grep -qx "$c" && ok=1 || ok=0
  check "container-$c" warning "$ok" "El contenedor $c no está en ejecución."
done

# Disco y memoria.
use=$(df --output=pcent / | tail -1 | tr -dc 0-9)
[ "$use" -lt 85 ] && ok=1 || ok=0
check disk warning "$ok" "Disco al ${use}% (umbral 85%)."
avail=$(free -m | awk '/^Mem:/{print $7}')
[ "${avail:-1000}" -gt 200 ] && ok=1 || ok=0
check memory warning "$ok" "Memoria disponible baja: ${avail} MB."
