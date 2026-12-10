#!/data/data/com.termux/files/usr/bin/bash
# تثبيت QeelApp على Termux (مرة واحدة). بعدها: bash start.sh
set -e
pkg update -y && pkg install -y nodejs cloudflared git
cd "$(dirname "$0")"
npm install --omit=optional
[ -f .secret ] || head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > .secret
cat > start.sh <<'S'
#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")"
termux-wake-lock 2>/dev/null
export JWT_SECRET=$(cat .secret) OWNER_PHONE=201208345235 OWNER_EMAIL=ahmedbaraka1111111111@gmail.com PORT=3000
[ -f .mail ] && { set -a; . ./.mail; set +a; }   # GMAIL_USER و GMAIL_APP_PASSWORD
[ -z "$GMAIL_APP_PASSWORD" ] && echo "تنبيه: ملف .mail غير موجود، الكود سيظهر في server.log فقط"
pkill -f "node server.js" 2>/dev/null; pkill cloudflared 2>/dev/null
nohup node server.js > server.log 2>&1 &
echo "السيرفر شغال. استنى الرابط:"
cloudflared tunnel --url http://localhost:3000 2>&1 | grep --line-buffered -o 'https://[a-z0-9-]*\.trycloudflare\.com'
S
chmod +x start.sh
echo "تم. شغّل التطبيق بالأمر: bash start.sh"
