#!/usr/bin/env bash
# Configura el correo (SMTP) y ADMIN_EMAIL en /opt/canix/.env sin imprimir secretos.
# Uso (en el servidor):  sudo bash /opt/canix/deploy/set-smtp.sh
# Pensado para Brevo (smtp-relay.brevo.com:587), sirve para cualquier SMTP.
set -euo pipefail

ENV_FILE="/opt/canix/.env"
[ "$(id -u)" -eq 0 ] || { echo "Ejecuta con sudo."; exit 1; }
[ -f "$ENV_FILE" ] || { echo "No existe $ENV_FILE"; exit 1; }

ask() { # ask VAR "pregunta" "defecto" [secreto]
  local var="$1" q="$2" def="${3:-}" secret="${4:-}" val
  if [ -n "$secret" ]; then read -rsp "$q: " val; echo; else read -rp "$q [${def}]: " val; fi
  printf -v "$var" '%s' "${val:-$def}"
}

ask ADMIN_EMAIL "Correo del administrador (recibe el código)" "franmacagu@gmail.com"
ask SMTP_HOST   "Servidor SMTP" "smtp-relay.brevo.com"
ask SMTP_PORT   "Puerto" "587"
ask SMTP_SECURE "SSL directo (true solo para el puerto 465)" "false"
ask SMTP_USER   "Usuario SMTP (Brevo: el 'Login' de SMTP, termina en @smtp-brevo.com)" ""
ask SMTP_PASS   "Clave SMTP (Brevo: la 'SMTP key'; no se muestra)" "" secret
ask SMTP_FROM   "Remitente (debe estar verificado en Brevo)" "Canix <franmacagu@gmail.com>"

[ -n "$SMTP_USER" ] && [ -n "$SMTP_PASS" ] || { echo "Usuario y clave son obligatorios."; exit 1; }

cp -p "$ENV_FILE" "$ENV_FILE.bak.$(date +%Y%m%d%H%M%S)"
for k in ADMIN_EMAIL SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASS SMTP_FROM; do
  sed -i "/^${k}=/d" "$ENV_FILE"
done
{
  echo "ADMIN_EMAIL=${ADMIN_EMAIL}"
  echo "SMTP_HOST=${SMTP_HOST}"
  echo "SMTP_PORT=${SMTP_PORT}"
  echo "SMTP_SECURE=${SMTP_SECURE}"
  echo "SMTP_USER=${SMTP_USER}"
  echo "SMTP_PASS=${SMTP_PASS}"
  echo "SMTP_FROM=${SMTP_FROM}"
} >> "$ENV_FILE"

systemctl restart canix
sleep 4
echo "canix: $(systemctl is-active canix)"
echo "Listo. Prueba: en https://canix.cania.app/manager pulsa «Recupérala por correo»."
echo "(copia de seguridad del .env: $ENV_FILE.bak.*; bórrala cuando confirmes que funciona)"
