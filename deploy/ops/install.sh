#!/usr/bin/env bash
# Instala el kit de operación en /opt/ops (respaldos diarios, vigilante, resumen de logs y alertas).
# Ejecutar UNA vez en el servidor, como administrador:  sudo bash /opt/canix/deploy/ops/install.sh
# Después se actualiza solo con deploy.sh de Canix (copia los scripts) o repitiendo este comando.
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OWNER="${SUDO_USER:-manuel}"
OPS=/opt/ops

install -d -m 755 -o "$OWNER" -g "$OWNER" "$OPS" "$OPS/logs" "$OPS/state"
install -d -m 700 -o "$OWNER" -g "$OWNER" "$OPS/backups"
for f in lib.sh alert.sh backup-all.sh watchdog.sh digest.sh; do
  install -m 755 -o "$OWNER" -g "$OWNER" "$SRC/$f" "$OPS/$f"
done
if [ ! -f "$OPS/ops.env" ]; then
  install -m 600 -o "$OWNER" -g "$OWNER" "$SRC/ops.env.example" "$OPS/ops.env"
  echo ">> Rellena $OPS/ops.env (ALERT_WEBHOOK_SECRET, ADMIN_EMAIL, SMTP_PASS) antes de depender de los avisos."
fi

# Retención de 7 días en el journal (logs de canix y del sistema).
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nMaxRetentionSec=7day\nSystemMaxUse=500M\n' > /etc/systemd/journald.conf.d/ops.conf
systemctl restart systemd-journald

# Cron del usuario (hora Colombia mediante el truco de comprobar la hora local; el servidor está en Europa).
TMP="$(mktemp)"; sudo -u "$OWNER" crontab -l 2>/dev/null | grep -v '/opt/ops/' > "$TMP" || true
cat >> "$TMP" <<'CRON'
# ops: vigilante cada minuto, respaldos 3:10 a. m. (Colombia), verificación 5:30 a. m., resumen 5:45 a. m.
* * * * * /opt/ops/watchdog.sh
10 * * * * [ "$(TZ=America/Bogota date +\%H)" = 03 ] && nice -n 19 ionice -c3 /opt/ops/backup-all.sh
30 * * * * [ "$(TZ=America/Bogota date +\%H)" = 05 ] && /opt/ops/backup-all.sh --verify-only
45 * * * * [ "$(TZ=America/Bogota date +\%H)" = 05 ] && nice -n 19 /opt/ops/digest.sh
CRON
sudo -u "$OWNER" crontab "$TMP"; rm -f "$TMP"
echo "Listo. Prueba: sudo -u $OWNER /opt/ops/alert.sh prueba 'Alerta de prueba' 'Si lees esto, funciona' warning"
