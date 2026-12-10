# QeelApp 1.2

## كود التحقق بالبريد (مجاني)
- الكود يُرسل لبريد مربوط بالرقم. أول تسجيل يطلب البريد ويربطه بالرقم، وبعدها يذهب الكود لنفس البريد.
- رقم المالك يذهب كوده دائماً لبريد المالك (OWNER_EMAIL) ولا يمكن تغييره.
- الإرسال عبر Gmail: فعّل التحقق بخطوتين ثم أنشئ "كلمة مرور تطبيقات" (16 حرفاً) واحفظها في ملف `.mail`:
```
printf 'GMAIL_USER=ahmedbaraka1111111111@gmail.com\nGMAIL_APP_PASSWORD=xxxxxxxxxxxxxxxx\n' > .mail
```
- بدون `.mail` يعمل وضع التجربة (الكود في server.log).

## Termux
```
pkg install -y git
git clone https://github.com/LeviAckerman391/qeelapp
cd qeelapp
bash termux-setup.sh
bash start.sh
```
بعد أي تحديث للكود: `cd qeelapp && git pull && bash start.sh`

## المتغيرات
JWT_SECRET، OWNER_PHONE، OWNER_EMAIL، GMAIL_USER، GMAIL_APP_PASSWORD، (اختياري) TWILIO_*، DB_PATH.
