#!/usr/bin/env bash
# Ubuntu 24.04 serverga o'rnatish. Ishga tushirish (root sifatida):
#   bash deploy/install.sh
set -euo pipefail

APP_DIR=/opt/bizdaish
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Kerakli paketlar o'rnatilmoqda"
apt-get update -y
apt-get install -y python3 python3-venv python3-pip sqlite3 git

# 1 GB RAM li serverlar (Oracle E2.1.Micro) uchun 2 GB swap
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 2000 ]; then
  echo "==> 2 GB swap yaratilmoqda"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Foydalanuvchi va papka"
id -u bizdaish >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin bizdaish
mkdir -p "$APP_DIR"
if [ "$SRC_DIR" != "$APP_DIR" ]; then
  cp -r "$SRC_DIR"/. "$APP_DIR"/
fi
mkdir -p "$APP_DIR/data"

echo "==> Python muhiti"
python3 -m venv "$APP_DIR/venv"
"$APP_DIR/venv/bin/pip" install --upgrade pip setuptools wheel
"$APP_DIR/venv/bin/pip" install -r "$APP_DIR/requirements.txt"

if [ ! -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
fi
chown -R bizdaish:bizdaish "$APP_DIR"
chmod 600 "$APP_DIR/.env"
chmod 700 "$APP_DIR/data"

echo "==> Avtomatik ishga tushish (systemd)"
cp "$APP_DIR/deploy/bizdaish.service" /etc/systemd/system/bizdaish.service
systemctl daemon-reload
systemctl enable bizdaish

cat <<'TXT'

✅ O'rnatildi. Keyingi qadamlar:
  1) Sozlamalar:   nano /opt/bizdaish/.env   (faqat BOT_TOKEN va ADMIN_ID)
  2) Ishga tushirish: systemctl restart bizdaish
  3) Qolgan hammasi botda: /start → 🧭 Sozlash ro'yxati (userbot /ulash, AI, kanallar)
  Jurnal (loglar): journalctl -u bizdaish -f
TXT
