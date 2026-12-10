# QeelApp 1.1

## تشغيل على Termux (مجاني)
1. نزّل **Termux** و **Termux:API** من F-Droid (مش من Google Play). وفي إعدادات أندرويد اسمح لـ Termux:API بصلاحية **الرسائل SMS**.
2. في Termux:
```
pkg install -y git
git clone https://github.com/LeviAckerman391/qeelapp
cd qeelapp
bash termux-setup.sh
bash start.sh
```
3. هيطلع رابط `https://xxxx.trycloudflare.com`، افتحه وثبّته "إضافة للشاشة الرئيسية". الرابط بيتغير كل مرة تعيد التشغيل.
4. كود التحقق: بيتبعت SMS من شريحتك للرقم، وبيظهر كمان في `server.log`.

## المتغيرات
JWT_SECRET (إجباري)، OWNER_PHONE، TERMUX_SMS=1 (SMS من شريحتك)، أو TWILIO_* لـ Twilio، DB_PATH.
