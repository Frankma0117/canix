#!/usr/bin/env bash
# Avisa al administrador. Uso: alert.sh <fuente> <título> [detalle] [warning|critical]
# 1) Canix (WhatsApp, y si no hay WhatsApp correo/llamada) por /api/alerts/external.
# 2) Si Canix no responde (justo cuando más importa): correo directo por el SMTP propio.
# 3) Si además es crítica y Twilio está configurado: llamada.
# Los secretos viven solo en /opt/ops/ops.env (600). Nada se imprime.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SOURCE="${1:-ops}"; TITLE="${2:-Aviso}"; DETAIL="${3:-}"; SEVERITY="${4:-warning}"
DETAIL="${DETAIL:0:500}"
HOST="$(hostname)"

log alerts.log "$SEVERITY" "[$SOURCE] $TITLE - $DETAIL"

delivered=0
if [ -n "${ALERT_WEBHOOK_SECRET:-}" ]; then
  payload=$(SOURCE="$SOURCE" TITLE="$TITLE" DETAIL="$DETAIL" SEVERITY="$SEVERITY" python3 -c \
    'import json,os;print(json.dumps({k.lower():os.environ[k] for k in ("SOURCE","TITLE","DETAIL","SEVERITY")}))')
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -X POST \
    -H "content-type: application/json" -H "x-alert-secret: $ALERT_WEBHOOK_SECRET" \
    --data "$payload" "${CANIX_URL:-http://127.0.0.1:3000}/api/alerts/external" || echo 000)
  [ "$code" = "200" ] || [ "$code" = "202" ] && delivered=1
fi

if [ "$delivered" = 0 ] && [ -n "${ADMIN_EMAIL:-}" ] && [ -n "${SMTP_USER:-}" ]; then
  if SOURCE="$SOURCE" TITLE="$TITLE" DETAIL="$DETAIL" SEVERITY="$SEVERITY" HOST="$HOST" python3 - <<'PY'
import os, smtplib, ssl
from email.message import EmailMessage
m = EmailMessage()
m["From"] = os.environ.get("SMTP_FROM") or os.environ["SMTP_USER"]
m["To"] = os.environ["ADMIN_EMAIL"]
m["Subject"] = f"[{os.environ['SEVERITY']}] {os.environ['TITLE']}"
m.set_content(f"{os.environ['TITLE']}\n\n{os.environ['DETAIL']}\n\nOrigen: {os.environ['SOURCE']} en {os.environ['HOST']}")
ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
with smtplib.SMTP(os.environ.get("SMTP_HOST", "127.0.0.1"), int(os.environ.get("SMTP_PORT", "587")), timeout=20) as s:
    s.starttls(context=ctx); s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASS"]); s.send_message(m)
PY
  then delivered=1; log alerts.log INFO "enviado por correo"; else log alerts.log ERROR "correo falló"; fi
fi

if [ "$delivered" = 0 ] || { [ "$SEVERITY" = critical ] && [ "${CANIX_DOWN:-0}" = 1 ]; }; then
  if [ "$SEVERITY" = critical ] && [ -n "${TWILIO_ACCOUNT_SID:-}" ] && [ -n "${ALERT_CALL_PHONE:-}" ]; then
    twiml="<Response><Say language=\"es-MX\">Alerta crítica del servidor: ${TITLE//[<>&\"]/ }</Say></Response>"
    curl -s -o /dev/null --max-time 20 -u "$TWILIO_ACCOUNT_SID:$TWILIO_AUTH_TOKEN" \
      "https://api.twilio.com/2010-04-01/Accounts/$TWILIO_ACCOUNT_SID/Calls.json" \
      --data-urlencode "To=$ALERT_CALL_PHONE" --data-urlencode "From=$TWILIO_PHONE_NUMBER" \
      --data-urlencode "Twiml=$twiml" && log alerts.log INFO "llamada solicitada"
  fi
fi
exit 0
