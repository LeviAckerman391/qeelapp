#!/data/data/com.termux/files/usr/bin/bash
# تشغيل QeelApp على Termux (مرة واحدة للتثبيت، وبعدها: bash start.sh)
set -e
pkg update -y && pkg install -y nodejs cloudflared termux-api git
cd "$(dirname "$0")"
npm install --omit=optional
[ -f .secret ] || head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > .secret
cat > start.sh <<'S'
#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")"
termux-wake-lock
export JWT_SECRET=$(cat .secret) TERMUX_SMS=1 OWNER_PHONE=201208345235 PORT=3000
pkill -f "node server.js" 2>/dev/null; pkill cloudflared 2>/dev/null
nohup node server.js > server.log 2>&1 &
echo "السيرفر شغال. استنى الرابط:"
cloudflared tunnel --url http://localhost:3000 2>&1 | grep --line-buffered -o 'https://[a-z0-9-]*\.trycloudflare\.com'
S
chmod +x start.sh
echo "تم. شغّل التطبيق بالأمر: bash start.sh"
