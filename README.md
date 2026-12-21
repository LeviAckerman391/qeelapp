# Sovanto 1.3.0

## التشغيل (VPS أو استضافة Node مدفوعة)
1. ارفع الملفات: server.js index.html package.json manifest.json sw.js logo.png icon-192.png icon-512.png
2. `npm install` ثم `node server.js` (Node 22+). لازم HTTPS ودعم WebSocket.
3. أنشئ ملف `.env` بجانب server.js:
```
JWT_SECRET=نص-عشوائي-طويل-40-حرف
OWNER_PHONE=201208345235
OWNER_EMAIL=ahmedbaraka1111111111@gmail.com
# كود التحقق عبر SMS (الأفضل للإنتاج): Twilio Verify
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_VERIFY_SID=...
# أو عبر الإيميل (بدون Twilio)
GMAIL_USER=...
GMAIL_APP_PASSWORD=...
# الذكاء الاصطناعي لمركز الدعم
ANTHROPIC_API_KEY=...
AI_MODEL=claude-haiku-5-5
DB_PATH=/data/sovanto.db
```
4. ضع مجلد الاستضافة الدائم (Persistent Disk) على مسار قاعدة البيانات ومجلد uploads.
5. روابط متجر Google Play: https://دومينك/privacy و https://دومينك/terms
