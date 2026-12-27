#!/usr/bin/env bash
# Instala ffmpeg/ffprobe (build estático) en /opt/canix/tools para analizar reels.
# Ejecutar con: sudo bash /opt/canix/deploy/install-ffmpeg.sh
set -euo pipefail

DIR=/opt/canix/tools
WORK=/opt/canix/tmp/ffmpeg-install
mkdir -p "$DIR" "$WORK"

nice -n 19 ionice -c3 curl -fsSL --max-time 300 \
  -o "$WORK/ffmpeg.tar.xz" https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz
nice -n 19 ionice -c3 tar -xJf "$WORK/ffmpeg.tar.xz" -C "$WORK" --strip-components=1
install -m 755 "$WORK/ffmpeg" "$DIR/ffmpeg"
install -m 755 "$WORK/ffprobe" "$DIR/ffprobe"
rm -rf "$WORK"
chown -R canix:canix "$DIR" /opt/canix/tmp

sudo -u canix "$DIR/ffmpeg" -version | head -1
echo "ffmpeg instalado en $DIR"
