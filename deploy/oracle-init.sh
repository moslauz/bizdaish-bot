#!/bin/bash
# Oracle Cloud serverini avtomatik sozlash (cloud-init).
# Server yaratishda: Show advanced options → Management → Initialization script → "Paste cloud-init script"
# maydoniga shu faylning hammasini qo'ying. Faqat pastdagi 2 qatorni to'ldiring.
# Server yoqilgach ~5–10 daqiqada bot sizga «✅ Tizim ishga tushdi» deb yozadi.

BOT_TOKEN="BU_YERGA_BOT_TOKENI"      # @BotFather bergan token
ADMIN_ID="BU_YERGA_TELEGRAM_ID"      # @userinfobot ko'rsatgan raqam

# ------------------------------------------------------------------ quyidagini o'zgartirmang
REPO_URL="https://github.com/moslauz/bizdaish-bot.git"
set -euxo pipefail
exec > >(tee -a /var/log/bizdaish-init.log) 2>&1

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y git
if [ ! -d /opt/bizdaish/.git ]; then
  git clone --depth 50 "$REPO_URL" /opt/bizdaish
fi
bash /opt/bizdaish/deploy/install.sh

ENV=/opt/bizdaish/.env
sed -i "s|^BOT_TOKEN=.*|BOT_TOKEN=${BOT_TOKEN}|" "$ENV"
sed -i "s|^ADMIN_ID=.*|ADMIN_ID=${ADMIN_ID}|" "$ENV"
chown bizdaish:bizdaish "$ENV"
chmod 600 "$ENV"
git config --system --add safe.directory /opt/bizdaish
systemctl restart bizdaish
echo "BIZDAISH O'RNATILDI"
