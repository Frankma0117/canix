#!/usr/bin/env bash
# Instala yt-dlp (binario autónomo) en /opt/canix/tools para leer subtítulos de reels/videos.
# Ejecutar con: sudo bash /opt/canix/deploy/install-ytdlp.sh
set -euo pipefail

DIR=/opt/canix/tools
BIN="$DIR/yt-dlp"

mkdir -p "$DIR"
nice -n 19 ionice -c3 curl -fsSL --max-time 120 \
  -o "$BIN.new" https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux
chmod 755 "$BIN.new"
mv "$BIN.new" "$BIN"
chown -R canix:canix "$DIR"

# Caché y temporales dentro de /opt/canix
mkdir -p /opt/canix/tmp/ytdlp-cache
chown -R canix:canix /opt/canix/tmp

sudo -u canix env XDG_CACHE_HOME=/opt/canix/tmp/ytdlp-cache "$BIN" --version
echo "yt-dlp instalado en $BIN"
