// QeelApp server: Express + Socket.IO + SQLite
const express=require('express'),http=require('http'),path=require('path'),crypto=require('crypto');
const jwt=require('jsonwebtoken'),multer=require('multer');
const OWNER=process.env.OWNER_PHONE||'201208345235';
const SECRET=process.env.JWT_SECRET||(console.warn('!! ضع JWT_SECRET في المتغيرات'),'dev-secret-change-me');
const {TWILIO_ACCOUNT_SID:SID,TWILIO_AUTH_TOKEN:TOK,TWILIO_VERIFY_SID:VER}=process.env;
let db;const DBF=process.env.DB_PATH||'qeel.db';
try{const{DatabaseSync}=require('node:sqlite');db=new DatabaseSync(DBF)}catch(e){db=new(require('better-sqlite3'))(DBF)}
try{db.exec('PRAGMA journal_mode=WAL')}catch(e){}
db.exec(`CREATE TABLE IF NOT EXISTS users(phone TEXT PRIMARY KEY,name TEXT,about TEXT DEFAULT 'متاح على QeelApp',created INT);
CREATE TABLE IF NOT EXISTS msgs(id TEXT PRIMARY KEY,chat TEXT,frm TEXT,tto TEXT,gid INT,type TEXT,body TEXT,url TEXT,ts INT,seen INT DEFAULT 0,del INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS groups(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,owner TEXT);
CREATE TABLE IF NOT EXISTS gm(gid INT,phone TEXT,PRIMARY KEY(gid,phone));
CREATE TABLE IF NOT EXISTS status(id INTEGER PRIMARY KEY AUTOINCREMENT,phone TEXT,type TEXT,body TEXT,url TEXT,ts INT);
CREATE TABLE IF NOT EXISTS blocks(frm TEXT,tto TEXT,PRIMARY KEY(frm,tto));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,frm TEXT,target TEXT,reason TEXT,ts INT);
CREATE TABLE IF NOT EXISTS bans(phone TEXT PRIMARY KEY,until INT,perm INT,ts INT);`);
db.exec('CREATE TABLE IF NOT EXISTS calls(id INTEGER PRIMARY KEY AUTOINCREMENT,frm TEXT,tto TEXT,video INT,ts INT,ans INT DEFAULT 0)');
for(const q of ['ALTER TABLE users ADD COLUMN username TEXT','ALTER TABLE users ADD COLUMN avatar TEXT','ALTER TABLE users ADD COLUMN last INT','ALTER TABLE users ADD COLUMN email TEXT','ALTER TABLE msgs ADD COLUMN rep TEXT'])try{db.exec(q)}catch(e){}
try{db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uname ON users(username)')}catch(e){}
const online=new Map(),lastCall={};
function logCall(ev,d,me){const to=norm(d.to);if(ev==='offer')lastCall[me+'>'+to]=Number(db.prepare('INSERT INTO calls(frm,tto,video,ts) VALUES(?,?,?,?)').run(me,to,d.video?1:0,Date.now()).lastInsertRowid);
 if(ev==='answer'){const id=lastCall[to+'>'+me];id&&db.prepare('UPDATE calls SET ans=1 WHERE id=?').run(id)}}
const app=express(),srv=http.createServer(app),io=require('socket.io')(srv,{maxHttpBufferSize:1e6});
app.use(express.json({limit:'100kb'}));app.set('trust proxy',1);
app.use('/uploads',express.static(path.join(__dirname,'uploads'),{index:false,setHeaders:r=>r.setHeader('X-Content-Type-Options','nosniff')}));
require('fs').mkdirSync(path.join(__dirname,'uploads'),{recursive:true});
// الملفات في الجذر (رفع مسطّح على جيتهاب): نخدم فقط القائمة المسموحة
const PUB=['index.html','logo.png','icon-192.png','manifest.json','sw.js'];
const pubDir=require('fs').existsSync(path.join(__dirname,'public'))?path.join(__dirname,'public'):__dirname;
app.get('/',(q,s)=>s.sendFile(path.join(pubDir,'index.html')));
PUB.forEach(f=>app.get('/'+f,(q,s)=>s.sendFile(path.join(pubDir,f))));
const norm=p=>String(p||'').replace(/\D/g,'').replace(/^00/,'');
const okPhone=p=>/^\d{8,15}$/.test(p);
function banOf(p){if(p===OWNER)return null;const b=db.prepare('SELECT * FROM bans WHERE phone=?').get(p);if(!b)return null;if(b.perm)return{perm:true};if(b.until>Date.now())return{until:b.until};db.prepare('DELETE FROM bans WHERE phone=?').run(p);return null}
// ---- rate limit
const hits=new Map();function limit(key,max,ms){const n=Date.now(),a=(hits.get(key)||[]).filter(t=>n-t<ms);a.push(n);hits.set(key,a);return a.length>max}
// ---- OTP (Twilio Verify, أو وضع التطوير: الكود يظهر في الـconsole)
const dev=new Map();
async function tw(ep,form){const r=await fetch(`https://verify.twilio.com/v2/Services/${VER}/${ep}`,{method:'POST',headers:{Authorization:'Basic '+Buffer.from(SID+':'+TOK).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(form)});return r.json()}
const OWNER_EMAIL=process.env.OWNER_EMAIL||'ahmedbaraka1111111111@gmail.com';
const GU=process.env.GMAIL_USER,GP=process.env.GMAIL_APP_PASSWORD;let mailer=null;
if(GU&&GP)try{mailer=require('nodemailer').createTransport({service:'gmail',auth:{user:GU,pass:GP}})}catch(e){console.log('نقص nodemailer: npm install')}
const mask=e=>e.replace(/^(.).*(@.*)$/,'$1***$2'),okMail=e=>e.length<=100&&/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e);
app.post('/api/otp/send',async(q,s)=>{const p=norm(q.body.phone);if(!okPhone(p))return s.status(400).json({e:'رقم غير صحيح'});
 if(limit('o'+p,5,600000)||limit('i'+q.ip,20,600000))return s.status(429).json({e:'محاولات كثيرة، جرّب بعد قليل'});
 if(banOf(p))return s.status(403).json({e:'هذا الرقم محظور'});
 try{if(SID){const r=await tw('Verifications',{To:'+'+p,Channel:'sms'});if(r.status!=='pending')return s.status(400).json({e:'تعذر إرسال الرسالة'});return s.json({ok:1,to:'+'+p})}
  // الكود يذهب للبريد المربوط بالرقم؛ رقم المالك دائماً لبريد المالك فقط
  let em=p===OWNER?OWNER_EMAIL:(db.prepare('SELECT email FROM users WHERE phone=?').get(p)||{}).email;
  const given=String(q.body.email||'').trim().toLowerCase();
  if(!em){if(!given)return s.json({need:'email'});if(!okMail(given))return s.status(400).json({e:'بريد غير صحيح'});em=given}
  const c=String(crypto.randomInt(100000,999999));dev.set(p,{c,t:Date.now(),email:em});console.log('[كود]',p,c);
  if(mailer)await mailer.sendMail({from:'QeelApp <'+GU+'>',to:em,subject:'رمز QeelApp: '+c,text:'رمز التحقق: '+c+'\nصالح 5 دقائق. لا تشاركه مع أحد.'});
  s.json({ok:1,to:mask(em),dev:!mailer})}catch(e){console.log('mail error',e.message);s.status(500).json({e:'تعذر إرسال البريد'})}});
app.post('/api/otp/verify',async(q,s)=>{const p=norm(q.body.phone),code=String(q.body.code||'');if(!okPhone(p)||limit('v'+p,6,600000))return s.status(429).json({e:'محاولات كثيرة'});
 const pe=(dev.get(p)||{}).email;let ok=false;try{if(SID){ok=(await tw('VerificationCheck',{To:'+'+p,Code:code})).status==='approved'}else{const d=dev.get(p);ok=d&&d.c===code&&Date.now()-d.t<300000;if(ok)dev.delete(p)}}catch(e){}
 if(!ok)return s.status(401).json({e:'الكود غير صحيح'});
 const b=banOf(p);if(b)return s.status(403).json({e:'محظور',ban:b});
 const name=String(q.body.name||'').trim().slice(0,30)||'مستخدم';
 db.prepare('INSERT INTO users(phone,name,created) VALUES(?,?,?) ON CONFLICT(phone) DO NOTHING').run(p,name,Date.now());
 if(pe)db.prepare('UPDATE users SET email=? WHERE phone=? AND email IS NULL').run(pe,p);
 s.json({token:jwt.sign({p},SECRET,{expiresIn:'60d'}),me:p})});
// ---- auth
function auth(q,s,n){try{const p=jwt.verify((q.headers.authorization||'').slice(7),SECRET).p;const b=banOf(p);if(b)return s.status(403).json({ban:b});q.me=p;n()}catch(e){s.status(401).json({e:'auth'})}}
const adm=(q,s,n)=>q.me===OWNER?n():s.status(403).json({e:'owner only'});
const up=multer({storage:multer.diskStorage({destination:path.join(__dirname,'uploads'),filename:(q,f,c)=>c(null,crypto.randomBytes(16).toString('hex')+({'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','audio/webm':'.webm','audio/ogg':'.ogg','audio/mp4':'.m4a','video/mp4':'.mp4'}[f.mimetype]||'.bin'))}),
 limits:{fileSize:15e6},fileFilter:(q,f,c)=>c(null,/^(image\/(jpeg|png|webp)|audio\/(webm|ogg|mp4)|video\/mp4)$/.test(f.mimetype))});
app.post('/api/upload',auth,(q,s)=>{if(limit('u'+q.me,400,600000))return s.status(429).json({e:'كثير'});up.single('f')(q,s,e=>{if(e||!q.file)return s.status(400).json({e:'ملف غير مدعوم'});s.json({url:'/uploads/'+q.file.filename})})});
app.get('/api/boot',auth,(q,s)=>{const m=q.me,gs=db.prepare('SELECT g.* FROM groups g JOIN gm ON gm.gid=g.id WHERE gm.phone=?').all(m);
 s.json({me:m,owner:m===OWNER,users:db.prepare('SELECT phone,name,about,username,avatar,last FROM users').all(),calls:db.prepare('SELECT * FROM calls WHERE frm=@m OR tto=@m ORDER BY ts DESC LIMIT 100').all({m}),online:[...online.keys()],groups:gs.map(g=>({...g,members:db.prepare('SELECT phone FROM gm WHERE gid=?').all(g.id).map(x=>x.phone)})),
 msgs:db.prepare('SELECT * FROM msgs WHERE frm=@m OR tto=@m OR gid IN (SELECT gid FROM gm WHERE phone=@m) ORDER BY ts DESC LIMIT 800').all({m}).reverse(),
 status:db.prepare('SELECT * FROM status WHERE ts>?').all(Date.now()-864e5),blocks:db.prepare('SELECT tto FROM blocks WHERE frm=?').all(m).map(x=>x.tto)})});
const UN=/^[a-z][a-z0-9_.]{2,24}$/;
app.get('/api/users',auth,(q,s)=>s.json(db.prepare('SELECT phone,name,about,username,avatar,last FROM users').all()));
app.get('/api/calls',auth,(q,s)=>s.json(db.prepare('SELECT * FROM calls WHERE frm=@m OR tto=@m ORDER BY ts DESC LIMIT 100').all({m:q.me})));
app.get('/api/username',auth,(q,s)=>{const u=String(q.query.u||'').toLowerCase();if(!UN.test(u))return s.json({ok:false,bad:true});const r=db.prepare('SELECT phone FROM users WHERE username=?').get(u);s.json({ok:!r||r.phone===q.me})});
app.post('/api/profile',auth,(q,s)=>{const b=q.body,u=String(b.username||'').toLowerCase()||null;if(u&&!UN.test(u))return s.status(400).json({e:'bad'});
 const r=u&&db.prepare('SELECT phone FROM users WHERE username=?').get(u);if(r&&r.phone!==q.me)return s.status(409).json({e:'taken'});
 const av=String(b.avatar||'').startsWith('/uploads/')?b.avatar:null;
 try{db.prepare('UPDATE users SET name=?,about=?,username=?,avatar=COALESCE(?,avatar) WHERE phone=?').run(String(b.name||'').trim().slice(0,30)||'مستخدم',String(b.about||'').slice(0,80),u,av,q.me)}catch(e){return s.status(409).json({e:'taken'})}
 io.emit('profile',{phone:q.me});s.json({ok:1})});
app.post('/api/block',auth,(q,s)=>{const t=norm(q.body.phone);q.body.on?db.prepare('INSERT OR IGNORE INTO blocks VALUES(?,?)').run(q.me,t):db.prepare('DELETE FROM blocks WHERE frm=? AND tto=?').run(q.me,t);s.json({ok:1})});
// البلاغات تُسجَّل فقط ولا تؤدي لحظر تلقائي أبداً؛ القرار للمالك وحده
app.post('/api/report',auth,(q,s)=>{if(limit('r'+q.me,10,3600000))return s.status(429).json({});db.prepare('INSERT INTO reports(frm,target,reason,ts) VALUES(?,?,?,?)').run(q.me,norm(q.body.target),String(q.body.reason||'').slice(0,300),Date.now());s.json({ok:1})});
app.post('/api/group',auth,(q,s)=>{const ms=[...new Set([q.me,...(q.body.members||[]).map(norm)])].filter(okPhone).slice(0,256);const g=db.prepare('INSERT INTO groups(name,owner) VALUES(?,?)').run(String(q.body.name||'مجموعة').slice(0,40),q.me).lastInsertRowid;
 ms.forEach(p=>db.prepare('INSERT OR IGNORE INTO gm VALUES(?,?)').run(g,p));const o={id:g,name:q.body.name,owner:q.me,members:ms};ms.forEach(p=>io.to(p).emit('group',o));s.json(o)});
app.post('/api/status',auth,(q,s)=>{const r={phone:q.me,type:q.body.type==='image'?'image':'text',body:String(q.body.body||'').slice(0,500),url:String(q.body.url||'').startsWith('/uploads/')?q.body.url:null,ts:Date.now()};
 r.id=db.prepare('INSERT INTO status(phone,type,body,url,ts) VALUES(@phone,@type,@body,@url,@ts)').run(r).lastInsertRowid;io.emit('status',r);s.json(r)});
// ---- لوحة المالك (محمية في السيرفر)
app.get('/api/admin/data',auth,adm,(q,s)=>s.json({bans:db.prepare('SELECT * FROM bans').all(),reports:db.prepare('SELECT * FROM reports ORDER BY ts DESC LIMIT 200').all()}));
app.post('/api/admin/ban',auth,adm,(q,s)=>{const p=norm(q.body.phone);if(p===OWNER)return s.status(400).json({e:'رقم المالك محمي'});if(!okPhone(p))return s.status(400).json({e:'رقم غير صحيح'});
 const perm=q.body.hours?0:1,until=perm?0:Date.now()+Number(q.body.hours)*36e5;db.prepare('INSERT OR REPLACE INTO bans VALUES(?,?,?,?)').run(p,until,perm,Date.now());
 io.to(p).emit('banned',{perm:!!perm,until});io.in(p).disconnectSockets(true);s.json({ok:1})});
app.post('/api/admin/unban',auth,adm,(q,s)=>{db.prepare('DELETE FROM bans WHERE phone=?').run(norm(q.body.phone));s.json({ok:1})});
app.post('/api/admin/dismiss',auth,adm,(q,s)=>{db.prepare('DELETE FROM reports WHERE id=?').run(q.body.id);s.json({ok:1})});
// ---- الوقت الحقيقي
io.use((so,n)=>{try{const p=jwt.verify(so.handshake.auth.token,SECRET).p;if(banOf(p))return n(new Error('banned'));so.me=p;n()}catch(e){n(new Error('auth'))}});
io.on('connection',so=>{const me=so.me;so.join(me);online.set(me,(online.get(me)||0)+1);io.emit('presence',{p:me,on:1});
 so.on('disconnect',()=>{const n=(online.get(me)||1)-1;if(n>0)return online.set(me,n);online.delete(me);const t=Date.now();db.prepare('UPDATE users SET last=? WHERE phone=?').run(t,me);io.emit('presence',{p:me,on:0,last:t})});
 const mems=g=>db.prepare('SELECT phone FROM gm WHERE gid=?').all(g).map(x=>x.phone);
 so.on('send',(d,ack)=>{try{if(banOf(me))return;const type=['text','image','audio','video'].includes(d.type)?d.type:'text';
  const m={id:crypto.randomUUID(),frm:me,tto:d.to?norm(d.to):null,gid:d.gid||null,type,body:String(d.body||'').slice(0,4000),url:String(d.url||'').startsWith('/uploads/')?d.url:null,ts:Date.now(),seen:0,del:0,rep:d.rep?String(d.rep).slice(0,60):null};
  let rc;if(m.gid){if(!mems(m.gid).includes(me))return;m.chat='g'+m.gid;rc=mems(m.gid)}else{if(!okPhone(m.tto)||db.prepare('SELECT 1 FROM blocks WHERE frm=? AND tto=?').get(m.tto,me))return ack&&ack({e:'blocked'});m.chat=[me,m.tto].sort().join('_');rc=[m.tto,me]}
  db.prepare('INSERT INTO msgs(id,chat,frm,tto,gid,type,body,url,ts,seen,del,rep) VALUES(@id,@chat,@frm,@tto,@gid,@type,@body,@url,@ts,@seen,@del,@rep)').run(m);new Set([...rc,me]).forEach(p=>io.to(p).emit('msg',m));ack&&ack({ok:1})}catch(e){}});
 so.on('seen',c=>{const r=db.prepare('SELECT id,frm FROM msgs WHERE chat=? AND frm!=? AND seen=0').all(String(c),me);db.prepare('UPDATE msgs SET seen=1 WHERE chat=? AND frm!=?').run(String(c),me);r.forEach(x=>io.to(x.frm).emit('seen',x.id))});
 so.on('del',id=>{const m=db.prepare('SELECT * FROM msgs WHERE id=? AND frm=?').get(id,me);if(!m)return;db.prepare("UPDATE msgs SET del=1,body='',url=NULL WHERE id=?").run(id);(m.gid?mems(m.gid):[m.tto]).concat(me).forEach(p=>io.to(p).emit('del',id))});
 so.on('typing',d=>d&&d.to&&io.to(norm(d.to)).emit('typing',{from:me}));
 // مكالمات صوت/فيديو WebRTC: السيرفر وسيط إشارات فقط
 ['offer','answer','ice','end'].forEach(ev=>so.on('call:'+ev,d=>{if(d&&d.to)logCall(ev,d,me);if(d&&d.to&&!db.prepare('SELECT 1 FROM blocks WHERE frm=? AND tto=?').get(norm(d.to),me))io.to(norm(d.to)).emit('call:'+ev,{...d,from:me})}));
});
srv.listen(process.env.PORT||3000,()=>console.log('QeelApp on',process.env.PORT||3000));
