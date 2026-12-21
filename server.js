// Sovanto server: Express + Socket.IO + SQLite
try{require('fs').readFileSync(require('path').join(__dirname,'.env'),'utf8').split(/\r?\n/).forEach(l=>{const m=l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);if(m&&!(m[1] in process.env))process.env[m[1]]=m[2].replace(/^["']|["']$/g,'')})}catch(e){}
const express=require('express'),http=require('http'),path=require('path'),fs=require('fs'),crypto=require('crypto');
const jwt=require('jsonwebtoken'),multer=require('multer');
const OWNER=process.env.OWNER_PHONE||'201208345235',OWNER_EMAIL=process.env.OWNER_EMAIL||'ahmedbaraka1111111111@gmail.com',SUPPORT='0000000001';
const SECRET=process.env.JWT_SECRET||(console.warn('!! ضع JWT_SECRET'),'dev-secret-change-me');
const {TWILIO_ACCOUNT_SID:SID,TWILIO_AUTH_TOKEN:TOK,TWILIO_VERIFY_SID:VER}=process.env;
let db;const DBF=process.env.DB_PATH||'sovanto.db';
try{const{DatabaseSync}=require('node:sqlite');db=new DatabaseSync(DBF)}catch(e){db=new(require('better-sqlite3'))(DBF)}
try{db.exec('PRAGMA journal_mode=WAL')}catch(e){}
db.exec(`CREATE TABLE IF NOT EXISTS users(phone TEXT PRIMARY KEY,name TEXT,about TEXT DEFAULT '',created INT,username TEXT,avatar TEXT,last INT,email TEXT,mood TEXT,hide_last INT DEFAULT 0,verified INT DEFAULT 0,role TEXT);
CREATE TABLE IF NOT EXISTS msgs(id TEXT PRIMARY KEY,chat TEXT,frm TEXT,tto TEXT,gid INT,type TEXT,body TEXT,url TEXT,ts INT,seen INT DEFAULT 0,del INT DEFAULT 0,rep TEXT,thread INT DEFAULT 0,ai INT DEFAULT 0);
CREATE INDEX IF NOT EXISTS mchat ON msgs(chat,ts);
CREATE TABLE IF NOT EXISTS groups(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,owner TEXT,kind TEXT DEFAULT 'group',pub INT DEFAULT 0,code TEXT,descr TEXT,emoji TEXT,cat TEXT);
CREATE TABLE IF NOT EXISTS gm(gid INT,phone TEXT,PRIMARY KEY(gid,phone));
CREATE TABLE IF NOT EXISTS status(id INTEGER PRIMARY KEY AUTOINCREMENT,phone TEXT,type TEXT,body TEXT,url TEXT,ts INT);
CREATE TABLE IF NOT EXISTS blocks(frm TEXT,tto TEXT,PRIMARY KEY(frm,tto));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,frm TEXT,target TEXT,reason TEXT,ts INT);
CREATE TABLE IF NOT EXISTS bans(phone TEXT PRIMARY KEY,until INT,perm INT,ts INT,reason TEXT,actor TEXT);
CREATE TABLE IF NOT EXISTS calls(id INTEGER PRIMARY KEY AUTOINCREMENT,frm TEXT,tto TEXT,video INT,ts INT,ans INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS circle(me TEXT,p TEXT,PRIMARY KEY(me,p));
CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY AUTOINCREMENT,phone TEXT,kind TEXT,msg TEXT,ts INT);
CREATE TABLE IF NOT EXISTS threads(id INTEGER PRIMARY KEY AUTOINCREMENT,chat TEXT,name TEXT,actor TEXT);
CREATE TABLE IF NOT EXISTS votes(mid TEXT,phone TEXT,v INT,PRIMARY KEY(mid,phone));
CREATE TABLE IF NOT EXISTS stickers(id INTEGER PRIMARY KEY AUTOINCREMENT,phone TEXT,url TEXT,ts INT);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY AUTOINCREMENT,phone TEXT,body TEXT,url TEXT,ts INT);
CREATE TABLE IF NOT EXISTS plikes(pid INT,phone TEXT,ts INT,PRIMARY KEY(pid,phone));
CREATE TABLE IF NOT EXISTS pcomments(id INTEGER PRIMARY KEY AUTOINCREMENT,pid INT,phone TEXT,body TEXT,ts INT);
CREATE TABLE IF NOT EXISTS psaves(pid INT,phone TEXT,PRIMARY KEY(pid,phone));
CREATE TABLE IF NOT EXISTS support(phone TEXT PRIMARY KEY,ai_off INT DEFAULT 0,fb INT DEFAULT 0,esc INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,ts INT,actor TEXT,action TEXT,target TEXT,detail TEXT);`);
for(const q of ['ALTER TABLE users ADD COLUMN username TEXT','ALTER TABLE users ADD COLUMN avatar TEXT','ALTER TABLE users ADD COLUMN last INT','ALTER TABLE users ADD COLUMN email TEXT','ALTER TABLE users ADD COLUMN mood TEXT','ALTER TABLE users ADD COLUMN hide_last INT DEFAULT 0','ALTER TABLE users ADD COLUMN verified INT DEFAULT 0','ALTER TABLE users ADD COLUMN role TEXT','ALTER TABLE msgs ADD COLUMN rep TEXT','ALTER TABLE msgs ADD COLUMN thread INT DEFAULT 0','ALTER TABLE msgs ADD COLUMN ai INT DEFAULT 0','ALTER TABLE groups ADD COLUMN kind TEXT','ALTER TABLE groups ADD COLUMN pub INT DEFAULT 0','ALTER TABLE groups ADD COLUMN code TEXT','ALTER TABLE groups ADD COLUMN descr TEXT','ALTER TABLE groups ADD COLUMN emoji TEXT','ALTER TABLE groups ADD COLUMN cat TEXT'])try{db.exec(q)}catch(e){}
try{db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uname ON users(username)')}catch(e){}
const kvg=(k,d)=>{const r=db.prepare('SELECT v FROM kv WHERE k=?').get(k);return r?r.v:d},kvs=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(k,String(v));
const aud=(a,ac,t,d)=>db.prepare('INSERT INTO audit(ts,actor,action,target,detail) VALUES(?,?,?,?,?)').run(Date.now(),a,ac,t||'',String(d||'').slice(0,300));
const norm=p=>String(p||'').replace(/\D/g,'').replace(/^00/,''),okPhone=p=>/^\d{8,15}$/.test(p),ck=(a,b)=>[a,b].sort().join('_');
// كيانات النظام: مركز الدعم + القناة الرسمية
db.prepare('INSERT OR IGNORE INTO users(phone,name,about,created,username,verified) VALUES(?,?,?,?,?,1)').run(SUPPORT,'مركز دعم Sovanto','Sovanto Support',Date.now(),'sovanto_support');
db.prepare('UPDATE users SET verified=1 WHERE phone IN (?,?)').run(SUPPORT,OWNER);
if(!db.prepare("SELECT 1 FROM groups WHERE code='OFFICIAL'").get())db.prepare("INSERT INTO groups(name,owner,kind,pub,code,descr,emoji,cat) VALUES('Sovanto Official',?,'channel',1,'OFFICIAL','القناة الرسمية','☀️','channel')").run(OWNER);
const OFFICIAL=()=>db.prepare("SELECT id FROM groups WHERE code='OFFICIAL'").get().id;
const roleOf=p=>p===OWNER?'owner':((db.prepare('SELECT role FROM users WHERE phone=?').get(p)||{}).role==='admin'?'admin':''),isStaff=p=>!!roleOf(p);
const banOf=p=>{if(p===OWNER)return null;const b=db.prepare('SELECT * FROM bans WHERE phone=?').get(p);if(!b)return null;if(b.perm)return{perm:true,reason:b.reason||''};if(b.until>Date.now())return{until:b.until,reason:b.reason||''};db.prepare('DELETE FROM bans WHERE phone=?').run(p);return null};
const pubUsers=()=>db.prepare('SELECT phone,name,about,username,avatar,mood,hide_last,verified,CASE WHEN hide_last=1 THEN NULL ELSE last END AS last FROM users').all();
const hid=p=>{const r=db.prepare('SELECT hide_last FROM users WHERE phone=?').get(p);return !!(r&&r.hide_last)};
const online=new Map(),lastCall={},vr=new Map(),hits=new Map();
const limit=(k,max,ms)=>{const n=Date.now(),a=(hits.get(k)||[]).filter(t=>n-t<ms);a.push(n);hits.set(k,a);return a.length>max};
const app=express(),srv=http.createServer(app),io=require('socket.io')(srv,{maxHttpBufferSize:1e6});
app.use(express.json({limit:'200kb'}));app.set('trust proxy',1);
const MEDIA=/\.(jpe?g|png|webp|webm|ogg|m4a|mp4|mp3|wav|aac)$/i;
app.use('/uploads',express.static(path.join(__dirname,'uploads'),{index:false,setHeaders:(r,f)=>{r.setHeader('X-Content-Type-Options','nosniff');if(!MEDIA.test(f))r.setHeader('Content-Disposition','attachment')}}));
fs.mkdirSync(path.join(__dirname,'uploads'),{recursive:true});
const PUB=['index.html','logo.png','icon-192.png','icon-512.png','manifest.json','sw.js'],pubDir=fs.existsSync(path.join(__dirname,'public'))?path.join(__dirname,'public'):__dirname;
app.get(['/','/privacy','/terms'],(q,s)=>s.sendFile(path.join(pubDir,'index.html')));PUB.forEach(f=>app.get('/'+f,(q,s)=>s.sendFile(path.join(pubDir,f))));
app.get('/health',(q,s)=>s.json({ok:1}));
// ===== OTP =====
const dev=new Map(),OWNER_EMAILS=OWNER_EMAIL;
async function tw(ep,form){const r=await fetch(`https://verify.twilio.com/v2/Services/${VER}/${ep}`,{method:'POST',headers:{Authorization:'Basic '+Buffer.from(SID+':'+TOK).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(form)});return r.json()}
const GU=process.env.GMAIL_USER,GP=process.env.GMAIL_APP_PASSWORD;let mailer=null;
if(GU&&GP)try{mailer=require('nodemailer').createTransport({service:'gmail',auth:{user:GU,pass:GP}})}catch(e){console.log('npm install nodemailer')}
const mask=e=>e.replace(/^(.).*(@.*)$/,'$1***$2'),okMail=e=>e.length<=100&&/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e);
app.post('/api/otp/send',async(q,s)=>{const p=norm(q.body.phone);if(!okPhone(p)||p===SUPPORT)return s.status(400).json({e:'رقم غير صحيح'});
 if(limit('o'+p,5,600000)||limit('i'+q.ip,20,600000))return s.status(429).json({e:'محاولات كثيرة، جرّب بعد قليل'});
 const b=banOf(p);if(b)return s.status(403).json({e:'هذا الرقم محظور',ban:b});
 try{if(SID){const r=await tw('Verifications',{To:'+'+p,Channel:'sms'});if(r.status!=='pending')return s.status(400).json({e:'تعذر إرسال الرسالة'});return s.json({ok:1,to:'+'+p})}
  let em=p===OWNER?OWNER_EMAILS:(db.prepare('SELECT email FROM users WHERE phone=?').get(p)||{}).email;const given=String(q.body.email||'').trim().toLowerCase();
  if(!em){if(!given)return s.json({need:'email'});if(!okMail(given))return s.status(400).json({e:'بريد غير صحيح'});em=given}
  const c=String(crypto.randomInt(100000,999999));dev.set(p,{c,t:Date.now(),email:em});console.log('[code]',p,c);
  if(mailer)await mailer.sendMail({from:'Sovanto <'+GU+'>',to:em,subject:'Sovanto: '+c,text:'رمز التحقق / Verification code: '+c+'\n5 min.'});
  s.json({ok:1,to:mask(em),dev:!mailer})}catch(e){console.log('mail error',e.message);s.status(500).json({e:'تعذر إرسال الرمز'})}});
app.post('/api/otp/verify',async(q,s)=>{const p=norm(q.body.phone),code=String(q.body.code||'');if(!okPhone(p)||limit('v'+p,6,600000))return s.status(429).json({e:'محاولات كثيرة'});
 const pe=(dev.get(p)||{}).email;let ok=false;try{if(SID)ok=(await tw('VerificationCheck',{To:'+'+p,Code:code})).status==='approved';else{const d=dev.get(p);ok=d&&d.c===code&&Date.now()-d.t<300000;if(ok)dev.delete(p)}}catch(e){}
 if(!ok)return s.status(401).json({e:'الكود غير صحيح'});
 const b=banOf(p);if(b)return s.status(403).json({e:'محظور',ban:b});
 db.prepare('INSERT INTO users(phone,name,created) VALUES(?,?,?) ON CONFLICT(phone) DO NOTHING').run(p,'مستخدم',Date.now());
 if(pe)db.prepare('UPDATE users SET email=? WHERE phone=? AND email IS NULL').run(pe,p);
 if(p===OWNER)db.prepare('UPDATE users SET verified=1 WHERE phone=?').run(p);
 db.prepare('INSERT OR IGNORE INTO gm VALUES(?,?)').run(OFFICIAL(),p);
 s.json({token:jwt.sign({p},SECRET,{expiresIn:'90d'}),me:p})});
// ===== auth =====
function auth(q,s,n){try{const p=jwt.verify((q.headers.authorization||'').slice(7),SECRET).p;const b=banOf(p);if(b)return s.status(403).json({ban:b});if(kvg('maint','0')==='1'&&!isStaff(p))return s.status(503).json({maint:kvg('maintmsg','') || 'under maintenance'});q.me=p;n()}catch(e){s.status(401).json({e:'auth'})}}
const staff=(q,s,n)=>isStaff(q.me)?n():s.status(403).json({e:'staff only'}),owner=(q,s,n)=>q.me===OWNER?n():s.status(403).json({e:'owner only'});
const EXT={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','audio/webm':'.webm','audio/ogg':'.ogg','audio/mp4':'.m4a','audio/mpeg':'.mp3','audio/wav':'.wav','audio/aac':'.aac','video/mp4':'.mp4','application/pdf':'.pdf','text/plain':'.txt','text/csv':'.csv','application/zip':'.zip','application/msword':'.doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'.docx','application/vnd.ms-excel':'.xls','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'.xlsx','application/vnd.openxmlformats-officedocument.presentationml.presentation':'.pptx'};
const up=multer({storage:multer.diskStorage({destination:path.join(__dirname,'uploads'),filename:(q,f,c)=>c(null,crypto.randomBytes(16).toString('hex')+(EXT[f.mimetype]||'.bin'))}),limits:{fileSize:25e6},fileFilter:(q,f,c)=>c(null,!!EXT[f.mimetype])});
app.post('/api/upload',auth,(q,s)=>{if(limit('u'+q.me,400,600000))return s.status(429).json({e:'كثير'});up.single('f')(q,s,e=>{if(e||!q.file)return s.status(400).json({e:'ملف غير مدعوم'});s.json({url:'/uploads/'+q.file.filename,name:Buffer.from(q.file.originalname,'latin1').toString('utf8').slice(0,80),size:q.file.size})})});
const gview=g=>({...g,members:db.prepare('SELECT phone FROM gm WHERE gid=?').all(g.id).map(x=>x.phone)}),mems=g=>db.prepare('SELECT phone FROM gm WHERE gid=?').all(g).map(x=>x.phone);
const parts=c=>c[0]==='g'?mems(+c.slice(1)):c.split('_');
const MC='id,chat,frm,tto,gid,type,body,url,ts,seen,del,rep,thread,ai';
const insMsg=m=>db.prepare(`INSERT INTO msgs(${MC}) VALUES(${MC.split(',').map(x=>'@'+x)})`).run(m);
const mkMsg=o=>Object.assign({id:crypto.randomUUID(),gid:null,type:'text',url:null,ts:Date.now(),seen:0,del:0,rep:null,thread:0,ai:0,body:''},o);
app.get('/api/boot',auth,(q,s)=>{const m=q.me,gs=db.prepare('SELECT g.* FROM groups g JOIN gm ON gm.gid=g.id WHERE gm.phone=?').all(m);
 const msgs=db.prepare('SELECT * FROM msgs WHERE frm=@m OR tto=@m OR gid IN (SELECT gid FROM gm WHERE phone=@m) ORDER BY ts DESC LIMIT 1200').all({m}).reverse(),votes={};
 msgs.filter(x=>x.type==='decision').forEach(x=>{const v=db.prepare('SELECT SUM(v=1) y,SUM(v=0) n FROM votes WHERE mid=?').get(x.id),mine=db.prepare('SELECT v FROM votes WHERE mid=? AND phone=?').get(x.id,m);votes[x.id]={y:v.y||0,n:v.n||0,mine:mine?mine.v:-1}});
 const notices=db.prepare('SELECT * FROM notices WHERE phone=?').all(m);db.prepare('DELETE FROM notices WHERE phone=?').run(m);
 s.json({me:m,role:roleOf(m),support:SUPPORT,official:OFFICIAL(),users:pubUsers(),groups:gs.map(gview),msgs,votes,notices,
  threads:db.prepare("SELECT * FROM threads WHERE chat LIKE '%'||?||'%' OR chat IN (SELECT 'g'||gid FROM gm WHERE phone=?)").all(m,m),
  stickers:db.prepare('SELECT * FROM stickers WHERE phone=? ORDER BY id DESC').all(m),status:db.prepare('SELECT * FROM status WHERE ts>?').all(Date.now()-864e5),
  blocks:db.prepare('SELECT tto FROM blocks WHERE frm=?').all(m).map(x=>x.tto),circle:db.prepare('SELECT p FROM circle WHERE me=?').all(m).map(x=>x.p),
  online:[...online.keys()].filter(p=>!hid(p)),vr:[...vr].map(([g,x])=>({gid:g,n:x.size}))})});
app.get('/api/users',auth,(q,s)=>s.json(pubUsers()));
app.get('/api/calls',auth,(q,s)=>s.json(db.prepare('SELECT * FROM calls WHERE frm=@m OR tto=@m ORDER BY ts DESC LIMIT 100').all({m:q.me})));
const UN=/^[a-z][a-z0-9_.]{2,24}$/;
app.get('/api/username',auth,(q,s)=>{const u=String(q.query.u||'').toLowerCase();if(!UN.test(u))return s.json({ok:false,bad:true});const r=db.prepare('SELECT phone FROM users WHERE username=?').get(u);s.json({ok:!r||r.phone===q.me})});
app.post('/api/profile',auth,(q,s)=>{const b=q.body,u=String(b.username||'').toLowerCase()||null;if(u&&!UN.test(u))return s.status(400).json({e:'bad'});
 const r=u&&db.prepare('SELECT phone FROM users WHERE username=?').get(u);if(r&&r.phone!==q.me)return s.status(409).json({e:'taken'});
 const av=String(b.avatar||'').startsWith('/uploads/')?b.avatar:null;
 try{db.prepare('UPDATE users SET name=?,about=?,username=?,avatar=COALESCE(?,avatar) WHERE phone=?').run(String(b.name||'').trim().slice(0,30)||'مستخدم',String(b.about||'').slice(0,80),u,av,q.me)}catch(e){return s.status(409).json({e:'taken'})}
 io.emit('profile',{phone:q.me});s.json({ok:1})});
app.post('/api/prefs',auth,(q,s)=>{const b=q.body;if(b.mood!==undefined)db.prepare('UPDATE users SET mood=? WHERE phone=?').run(String(b.mood).slice(0,20),q.me);if(b.hide!==undefined)db.prepare('UPDATE users SET hide_last=? WHERE phone=?').run(b.hide?1:0,q.me);io.emit('profile',{phone:q.me});s.json({ok:1})});
app.post('/api/block',auth,(q,s)=>{const t=norm(q.body.phone);if(t===SUPPORT||t===OWNER&&false)return s.json({ok:1});q.body.on?db.prepare('INSERT OR IGNORE INTO blocks VALUES(?,?)').run(q.me,t):db.prepare('DELETE FROM blocks WHERE frm=? AND tto=?').run(q.me,t);s.json({ok:1})});
app.post('/api/report',auth,(q,s)=>{if(limit('r'+q.me,15,3600000))return s.status(429).json({});db.prepare('INSERT INTO reports(frm,target,reason,ts) VALUES(?,?,?,?)').run(q.me,norm(q.body.target),String(q.body.reason||'').slice(0,400),Date.now());s.json({ok:1})});
app.post('/api/circle',auth,(q,s)=>{const p=norm(q.body.phone);q.body.on?db.prepare('INSERT OR IGNORE INTO circle VALUES(?,?)').run(q.me,p):db.prepare('DELETE FROM circle WHERE me=? AND p=?').run(q.me,p);s.json({ok:1})});
// ===== مجموعات / مساحات / قنوات =====
app.post('/api/group',auth,(q,s)=>{const b=q.body,ch=b.channel?1:0,sp=b.space||ch?1:0,ms=[...new Set([q.me,...(b.members||[]).map(norm)])].filter(okPhone).slice(0,500);
 const code=sp?crypto.randomBytes(3).toString('hex').toUpperCase():null,cat=['friends','work','group'].includes(b.cat)?b.cat:'group';
 const id=Number(db.prepare('INSERT INTO groups(name,owner,kind,pub,code,descr,emoji,cat) VALUES(?,?,?,?,?,?,?,?)').run(String(b.name||'مجموعة').slice(0,40),q.me,ch?'channel':sp?'space':'group',b.pub?1:0,code,String(b.descr||'').slice(0,120),String(b.emoji||'').slice(0,4),ch?'channel':cat).lastInsertRowid);
 ms.forEach(p=>db.prepare('INSERT OR IGNORE INTO gm VALUES(?,?)').run(id,p));const o=gview(db.prepare('SELECT * FROM groups WHERE id=?').get(id));ms.forEach(p=>io.to(p).emit('group',o));s.json(o)});
app.get('/api/spaces',auth,(q,s)=>s.json(db.prepare("SELECT g.id,g.name,g.emoji,g.descr,g.kind,g.cat,(SELECT COUNT(*) FROM gm WHERE gid=g.id) AS n FROM groups g WHERE g.kind IN ('space','channel') AND g.pub=1 AND g.id NOT IN (SELECT gid FROM gm WHERE phone=?) ORDER BY n DESC LIMIT 60").all(q.me)));
app.get('/api/allgroups',auth,staff,(q,s)=>s.json(db.prepare("SELECT g.*,(SELECT COUNT(*) FROM gm WHERE gid=g.id) n FROM groups g ORDER BY id DESC LIMIT 200").all()));
app.post('/api/space/join',auth,(q,s)=>{const b=q.body,g=b.code?db.prepare("SELECT * FROM groups WHERE code=? AND kind IN ('space','channel')").get(String(b.code).trim().toUpperCase()):db.prepare("SELECT * FROM groups WHERE id=? AND kind IN ('space','channel') AND pub=1").get(b.id);
 if(!g)return s.status(404).json({e:'غير موجود'});db.prepare('INSERT OR IGNORE INTO gm VALUES(?,?)').run(g.id,q.me);const o=gview(g);o.members.forEach(p=>io.to(p).emit('group',o));s.json(o)});
const gdel=g=>{const o=mems(g.id);db.prepare('DELETE FROM groups WHERE id=?').run(g.id);db.prepare('DELETE FROM gm WHERE gid=?').run(g.id);db.prepare('DELETE FROM msgs WHERE chat=?').run('g'+g.id);db.prepare('DELETE FROM threads WHERE chat=?').run('g'+g.id);o.forEach(p=>io.to(p).emit('groupdel',g.id))};
app.post('/api/group/leave',auth,(q,s)=>{const g=db.prepare('SELECT * FROM groups WHERE id=?').get(q.body.id);if(!g||g.code==='OFFICIAL'&&false)return s.json({ok:1});db.prepare('DELETE FROM gm WHERE gid=? AND phone=?').run(g.id,q.me);io.to(q.me).emit('groupdel',g.id);const o=gview(g);o.members.forEach(p=>io.to(p).emit('group',o));s.json({ok:1})});
app.post('/api/group/delete',auth,(q,s)=>{const g=db.prepare('SELECT * FROM groups WHERE id=?').get(q.body.id);if(!g||g.code==='OFFICIAL')return s.status(400).json({e:'no'});if(g.owner!==q.me&&!isStaff(q.me))return s.status(403).json({e:'no'});if(isStaff(q.me)&&g.owner!==q.me)aud(q.me,'group_delete',g.id,g.name);gdel(g);s.json({ok:1})});
app.post('/api/group/rename',auth,(q,s)=>{const g=db.prepare('SELECT * FROM groups WHERE id=?').get(q.body.id);if(!g||(g.owner!==q.me&&!isStaff(q.me)))return s.status(403).json({e:'no'});db.prepare('UPDATE groups SET name=? WHERE id=?').run(String(q.body.name||'').slice(0,40)||g.name,g.id);const o=gview(db.prepare('SELECT * FROM groups WHERE id=?').get(g.id));o.members.forEach(p=>io.to(p).emit('group',o));s.json({ok:1})});
app.post('/api/thread',auth,(q,s)=>{const c=String(q.body.chat||''),n=String(q.body.name||'').trim().slice(0,24);if(!n||!parts(c).includes(q.me))return s.status(400).json({e:'no'});
 const id=Number(db.prepare('INSERT INTO threads(chat,name,actor) VALUES(?,?,?)').run(c,n,q.me).lastInsertRowid),o={id,chat:c,name:n,actor:q.me};parts(c).forEach(p=>io.to(p).emit('thread',o));s.json(o)});
// ===== ستيكرز / حالات / لحظات =====
app.post('/api/sticker',auth,(q,s)=>{const u=String(q.body.url||'');if(!u.startsWith('/uploads/'))return s.status(400).json({});const id=Number(db.prepare('INSERT INTO stickers(phone,url,ts) VALUES(?,?,?)').run(q.me,u,Date.now()).lastInsertRowid);s.json({id,phone:q.me,url:u})});
app.post('/api/sticker/del',auth,(q,s)=>{db.prepare('DELETE FROM stickers WHERE id=? AND phone=?').run(q.body.id,q.me);s.json({ok:1})});
app.post('/api/status',auth,(q,s)=>{const r={phone:q.me,type:['image','audio'].includes(q.body.type)?q.body.type:'text',body:String(q.body.body||'').slice(0,500),url:String(q.body.url||'').startsWith('/uploads/')?q.body.url:null,ts:Date.now()};
 r.id=Number(db.prepare('INSERT INTO status(phone,type,body,url,ts) VALUES(@phone,@type,@body,@url,@ts)').run(r).lastInsertRowid);io.emit('status',r);s.json(r)});
const postSel=`SELECT p.*,(SELECT COUNT(*) FROM plikes WHERE pid=p.id) likes,(SELECT COUNT(*) FROM pcomments WHERE pid=p.id) comments,EXISTS(SELECT 1 FROM plikes WHERE pid=p.id AND phone=@m) liked,EXISTS(SELECT 1 FROM psaves WHERE pid=p.id AND phone=@m) saved FROM posts p WHERE p.phone NOT IN (SELECT tto FROM blocks WHERE frm=@m) AND p.phone NOT IN (SELECT frm FROM blocks WHERE tto=@m)`;
app.get('/api/feed',auth,(q,s)=>s.json(db.prepare(postSel+' ORDER BY p.id DESC LIMIT 80').all({m:q.me}).map(p=>({...p,likers:db.prepare('SELECT phone FROM plikes WHERE pid=? ORDER BY ts DESC LIMIT 3').all(p.id).map(x=>x.phone)}))));
app.post('/api/post',auth,(q,s)=>{const b=String(q.body.body||'').trim().slice(0,1000),u=String(q.body.url||'').startsWith('/uploads/')?q.body.url:null;if(!b&&!u)return s.status(400).json({});s.json({id:Number(db.prepare('INSERT INTO posts(phone,body,url,ts) VALUES(?,?,?,?)').run(q.me,b,u,Date.now()).lastInsertRowid)})});
app.post('/api/post/like',auth,(q,s)=>{const id=+q.body.id,h=db.prepare('SELECT 1 FROM plikes WHERE pid=? AND phone=?').get(id,q.me);h?db.prepare('DELETE FROM plikes WHERE pid=? AND phone=?').run(id,q.me):db.prepare('INSERT INTO plikes VALUES(?,?,?)').run(id,q.me,Date.now());s.json({ok:1})});
app.post('/api/post/save',auth,(q,s)=>{const id=+q.body.id;q.body.on?db.prepare('INSERT OR IGNORE INTO psaves VALUES(?,?)').run(id,q.me):db.prepare('DELETE FROM psaves WHERE pid=? AND phone=?').run(id,q.me);s.json({ok:1})});
app.get('/api/post/comments',auth,(q,s)=>s.json(db.prepare('SELECT * FROM pcomments WHERE pid=? ORDER BY id LIMIT 200').all(+q.query.id)));
app.post('/api/post/comment',auth,(q,s)=>{const b=String(q.body.body||'').trim().slice(0,400);if(!b)return s.status(400).json({});db.prepare('INSERT INTO pcomments(pid,phone,body,ts) VALUES(?,?,?,?)').run(+q.body.id,q.me,b,Date.now());s.json({ok:1})});
app.post('/api/post/delete',auth,(q,s)=>{const p=db.prepare('SELECT * FROM posts WHERE id=?').get(+q.body.id);if(!p||(p.phone!==q.me&&!isStaff(q.me)))return s.status(403).json({});db.prepare('DELETE FROM posts WHERE id=?').run(p.id);if(p.phone!==q.me)aud(q.me,'post_delete',p.phone,p.id);s.json({ok:1})});
app.get('/api/notifs',auth,(q,s)=>s.json(db.prepare(`SELECT * FROM (SELECT 'like' AS k,l.phone AS phone,l.pid AS pid,l.ts AS ts,'' AS body FROM plikes l JOIN posts p ON p.id=l.pid WHERE p.phone=@m AND l.phone!=@m UNION ALL SELECT 'comment',c.phone,c.pid,c.ts,c.body FROM pcomments c JOIN posts p ON p.id=c.pid WHERE p.phone=@m AND c.phone!=@m) ORDER BY ts DESC LIMIT 40`).all({m:q.me})));
// ===== بيانات / تخزين / حذف حساب =====
const fsz=u=>{try{return fs.statSync(path.join(__dirname,u)).size}catch(e){return 0}};
app.get('/api/usage',auth,(q,s)=>{const r={sent:{n:0,b:0},recv:{n:0,b:0},types:{}};db.prepare("SELECT frm,type,url FROM msgs WHERE (frm=@m OR tto=@m) AND url IS NOT NULL AND del=0").all({m:q.me}).forEach(x=>{const b=fsz(x.url),k=x.frm===q.me?'sent':'recv';r[k].n++;r[k].b+=b;const t=r.types[x.type]=r.types[x.type]||{n:0,b:0};t.n++;t.b+=b});s.json(r)});
app.post('/api/storage/clear',auth,(q,s)=>{const cut=Date.now()-Math.max(0,+q.body.days||0)*864e5;let freed=0;db.prepare("SELECT * FROM msgs WHERE frm=? AND url IS NOT NULL AND del=0 AND ts<?").all(q.me,cut).forEach(m=>{freed+=fsz(m.url);try{fs.unlinkSync(path.join(__dirname,m.url))}catch(e){}db.prepare("UPDATE msgs SET del=1,body='',url=NULL WHERE id=?").run(m.id);parts(m.chat).forEach(p=>io.to(p).emit('del',m.id))});s.json({freed})});
app.post('/api/account/delete',auth,(q,s)=>{const m=q.me;if(m===OWNER)return s.status(403).json({e:'owner'});
 ['DELETE FROM msgs WHERE frm=@m OR tto=@m','DELETE FROM gm WHERE phone=@m','DELETE FROM circle WHERE me=@m OR p=@m','DELETE FROM blocks WHERE frm=@m OR tto=@m','DELETE FROM notices WHERE phone=@m','DELETE FROM stickers WHERE phone=@m','DELETE FROM status WHERE phone=@m','DELETE FROM posts WHERE phone=@m','DELETE FROM plikes WHERE phone=@m','DELETE FROM pcomments WHERE phone=@m','DELETE FROM psaves WHERE phone=@m','DELETE FROM support WHERE phone=@m','DELETE FROM users WHERE phone=@m'].forEach(x=>db.prepare(x).run({m}));
 io.in(m).disconnectSockets(true);s.json({ok:1})});
// ===== الإشراف (المالك + الأدمن) =====
const protect=(q,p)=>{if(p===OWNER||p===SUPPORT)return 'protected';if(q.me!==OWNER&&roleOf(p))return 'admin';return ''};
const notice=(p,kind,msg)=>{db.prepare('INSERT INTO notices(phone,kind,msg,ts) VALUES(?,?,?,?)').run(p,kind,msg,Date.now());io.to(p).emit('notice',{kind,msg,ts:Date.now()})};
app.post('/api/mod/warn',auth,staff,(q,s)=>{const p=norm(q.body.phone),t=String(q.body.text||'').trim().slice(0,400);if(!okPhone(p)||!t)return s.status(400).json({e:'اكتب الرقم والتحذير'});const x=protect(q,p);if(x)return s.status(400).json({e:'لا يمكن'});notice(p,'warn',t);aud(q.me,'warn',p,t);s.json({ok:1})});
app.post('/api/mod/ban',auth,staff,(q,s)=>{const p=norm(q.body.phone),h=+q.body.hours||0,r=String(q.body.reason||'').trim().slice(0,300);if(!okPhone(p))return s.status(400).json({e:'رقم غير صحيح'});const x=protect(q,p);if(x)return s.status(400).json({e:x==='protected'?'هذا الرقم محمي':'لا يمكنك حظر أدمن'});
 const perm=h?0:1,until=perm?0:Date.now()+h*36e5;db.prepare('INSERT OR REPLACE INTO bans(phone,until,perm,ts,reason,actor) VALUES(?,?,?,?,?,?)').run(p,until,perm,Date.now(),r,q.me);aud(q.me,perm?'ban_perm':'ban_'+h+'h',p,r);
 io.to(p).emit('banned',{perm:!!perm,until,reason:r});io.in(p).disconnectSockets(true);s.json({ok:1})});
app.post('/api/mod/unban',auth,staff,(q,s)=>{const p=norm(q.body.phone);db.prepare('DELETE FROM bans WHERE phone=?').run(p);notice(p,'unban',String(q.body.message||'').trim().slice(0,300)||'تم فتح رقمك ويمكنك استخدام التطبيق الآن.');aud(q.me,'unban',p,q.body.message);s.json({ok:1})});
app.post('/api/mod/inspect',auth,staff,(q,s)=>{const a=norm(q.body.a),b=norm(q.body.b);if(!okPhone(a)||!okPhone(b))return s.status(400).json({e:'اكتب الرقمين'});
 if(q.me!==OWNER&&!(a===OWNER||b===OWNER||roleOf(a)||roleOf(b)))return s.status(403).json({e:'الأدمن يعرض فقط المحادثات التي فيها المالك أو أدمن'});
 aud(q.me,'inspect',a+' ↔ '+b,'');s.json({msgs:db.prepare('SELECT * FROM msgs WHERE chat=? ORDER BY ts DESC LIMIT 400').all(ck(a,b)).reverse(),names:{[a]:(db.prepare('SELECT name FROM users WHERE phone=?').get(a)||{}).name,[b]:(db.prepare('SELECT name FROM users WHERE phone=?').get(b)||{}).name}})});
app.get('/api/mod/data',auth,staff,(q,s)=>s.json({bans:db.prepare('SELECT * FROM bans ORDER BY ts DESC LIMIT 200').all(),reports:db.prepare('SELECT * FROM reports ORDER BY ts DESC LIMIT 200').all(),admins:q.me===OWNER?db.prepare("SELECT phone,name FROM users WHERE role='admin'").all():[],verified:q.me===OWNER?db.prepare('SELECT phone,name FROM users WHERE verified=1 AND phone NOT IN (?,?)').all(OWNER,SUPPORT):[],audit:q.me===OWNER?db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 60').all():[]}));
app.post('/api/mod/dismiss',auth,staff,(q,s)=>{db.prepare('DELETE FROM reports WHERE id=?').run(q.body.id);s.json({ok:1})});
app.post('/api/owner/role',auth,owner,(q,s)=>{const p=norm(q.body.phone);if(!okPhone(p)||p===OWNER||p===SUPPORT)return s.status(400).json({e:'رقم غير صالح'});if(!db.prepare('SELECT 1 FROM users WHERE phone=?').get(p))db.prepare('INSERT INTO users(phone,name,created) VALUES(?,?,?)').run(p,'مستخدم',Date.now());
 db.prepare('UPDATE users SET role=? WHERE phone=?').run(q.body.on?'admin':null,p);aud(q.me,q.body.on?'grant_admin':'revoke_admin',p);io.to(p).emit('role',{role:q.body.on?'admin':''});s.json({ok:1})});
app.post('/api/owner/verify',auth,owner,(q,s)=>{const p=norm(q.body.phone);if(!okPhone(p))return s.status(400).json({e:'رقم غير صالح'});if(!db.prepare('SELECT 1 FROM users WHERE phone=?').get(p))db.prepare('INSERT INTO users(phone,name,created) VALUES(?,?,?)').run(p,'مستخدم',Date.now());
 db.prepare('UPDATE users SET verified=? WHERE phone=?').run(q.body.on?1:0,p);aud(q.me,q.body.on?'verify':'unverify',p);io.emit('profile',{phone:p});s.json({ok:1})});
app.get('/api/owner/server',auth,owner,(q,s)=>{let up=0;try{fs.readdirSync(path.join(__dirname,'uploads')).forEach(f=>up+=fsz('/uploads/'+f))}catch(e){}
 const c=t=>db.prepare('SELECT COUNT(*) n FROM '+t).get().n;s.json({users:c('users'),msgs:c('msgs'),groups:c('groups'),posts:c('posts'),uploads:up,db:fsz('/'+path.basename(DBF)),uptime:Math.floor(process.uptime()),rss:process.memoryUsage().rss,online:online.size,node:process.version,ai:kvg('ai','1')==='1',aiKey:!!process.env.ANTHROPIC_API_KEY,model:process.env.AI_MODEL||'claude-haiku-5-5',mail:!!mailer,sms:!!SID,maint:kvg('maint','0')==='1',maintmsg:kvg('maintmsg','')})});
app.post('/api/owner/settings',auth,owner,(q,s)=>{const b=q.body;if(b.ai!==undefined)kvs('ai',b.ai?'1':'0');if(b.maint!==undefined)kvs('maint',b.maint?'1':'0');if(b.maintmsg!==undefined)kvs('maintmsg',String(b.maintmsg).slice(0,200));aud(q.me,'settings',JSON.stringify(b));s.json({ok:1})});
app.post('/api/owner/announce',auth,owner,(q,s)=>{const t=String(q.body.text||'').trim().slice(0,1000);if(!t)return s.status(400).json({});const g=OFFICIAL(),m=mkMsg({chat:'g'+g,frm:OWNER,tto:null,gid:g,body:t});insMsg(m);mems(g).forEach(p=>io.to(p).emit('msg',m));aud(q.me,'announce','',t);s.json({ok:1})});
// ===== مركز الدعم + الذكاء الاصطناعي =====
const SYS=`أنت "مساعد مركز دعم Sovanto" داخل تطبيق مراسلة اسمه Sovanto. أنت ذكاء اصطناعي ولست إنساناً، وبلّغ المستخدم بذلك لو سأل. رُدّ بنفس لغة المستخدم (لو كتب بالعربية رُدّ بلهجة مصرية مهذبة وواضحة). اجعل الرد قصيراً ومفيداً.
مميزات التطبيق: تسجيل الدخول برقم الهاتف وكود تحقق، دردشات ومجموعات ومساحات (أصدقاء/عمل/مجموعات) وقنوات بث، غرف صوتية، لحظات (ستوري ومنشورات)، الدائرة المقربة، النكز السريع (Sovanto Hub)، مكالمات صوت وفيديو، ملصقات، قرارات داخل الدردشة، حظر وإبلاغ، وضع هادئ وحالة مخفية، وحذف الحساب من الإعدادات > الخصوصية.
قواعد: لا تطلب كلمات مرور أو أكواد تحقق أبداً. لا تَعِد بفك حظر أو إلغاء عقوبة، وإنما قل إن الفريق سيراجع الحالة. لو المشكلة تحتاج بشراً (حظر، شكوى، خطأ غير واضح، دفع، تهديد، محتوى مسيء) أو لم تعرف الإجابة: اشرح بإيجاز أن فريق الدعم سيتواصل قريباً، واكتب في آخر ردك الرمز [[ESCALATE]]. لا تخترع ميزات غير مذكورة.`;
async function supportAI(user){db.prepare('INSERT OR IGNORE INTO support(phone) VALUES(?)').run(user);const st=db.prepare('SELECT * FROM support WHERE phone=?').get(user);if(st.ai_off)return;
 const reply=(t,esc)=>{const m=mkMsg({chat:ck(SUPPORT,user),frm:SUPPORT,tto:user,body:t,ai:1});insMsg(m);io.to(user).emit('msg',m);if(esc)db.prepare('UPDATE support SET esc=1 WHERE phone=?').run(user)};
 const key=process.env.ANTHROPIC_API_KEY;if(!key||kvg('ai','1')!=='1'){if(!st.fb){db.prepare('UPDATE support SET fb=1,esc=1 WHERE phone=?').run(user);reply('تم استلام رسالتك ✅ سيرد عليك فريق الدعم في أقرب وقت.')}return}
 if(limit('ai'+user,30,3600000))return;io.to(user).emit('typing',{from:SUPPORT});
 const hist=db.prepare("SELECT frm,body FROM msgs WHERE chat=? AND type='text' AND del=0 ORDER BY ts DESC LIMIT 12").all(ck(SUPPORT,user)).reverse(),msgs=[];
 hist.forEach(h=>{const r=h.frm===SUPPORT?'assistant':'user',l=msgs[msgs.length-1];l&&l.role===r?l.content+='\n'+h.body:msgs.push({role:r,content:h.body})});while(msgs.length&&msgs[0].role!=='user')msgs.shift();
 try{const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':key,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model:process.env.AI_MODEL||'claude-haiku-5-5',max_tokens:500,system:SYS,messages:msgs})}),j=await r.json();
  let t=(j.content&&j.content[0]&&j.content[0].text)||'';if(!t)throw new Error(JSON.stringify(j).slice(0,200));const esc=t.includes('[[ESCALATE]]');reply(t.replace('[[ESCALATE]]','').trim(),esc)}
 catch(e){console.log('AI error',e.message);reply('حصلت مشكلة مؤقتة عندنا. تم تحويل رسالتك لفريق الدعم وسيرد عليك قريباً.',1)}}
app.get('/api/support/inbox',auth,staff,(q,s)=>{const ps=db.prepare('SELECT DISTINCT CASE WHEN frm=? THEN tto ELSE frm END p FROM msgs WHERE chat LIKE ?').all(SUPPORT,'%'+SUPPORT+'%').map(x=>x.p).filter(p=>p!==SUPPORT);
 s.json(ps.map(p=>{const l=db.prepare('SELECT * FROM msgs WHERE chat=? ORDER BY ts DESC LIMIT 1').get(ck(SUPPORT,p)),st=db.prepare('SELECT * FROM support WHERE phone=?').get(p)||{},u=db.prepare('SELECT name FROM users WHERE phone=?').get(p)||{};return{phone:p,name:u.name,last:l,ai_off:st.ai_off||0,esc:st.esc||0}}).sort((a,b)=>b.last.ts-a.last.ts))});
app.get('/api/support/thread',auth,staff,(q,s)=>s.json(db.prepare('SELECT * FROM msgs WHERE chat=? ORDER BY ts DESC LIMIT 200').all(ck(SUPPORT,norm(q.query.phone))).reverse()));
app.post('/api/support/reply',auth,staff,(q,s)=>{const p=norm(q.body.phone),t=String(q.body.text||'').trim().slice(0,2000);if(!t||!okPhone(p))return s.status(400).json({});db.prepare('INSERT OR IGNORE INTO support(phone) VALUES(?)').run(p);db.prepare('UPDATE support SET ai_off=1,esc=0 WHERE phone=?').run(p);
 const m=mkMsg({chat:ck(SUPPORT,p),frm:SUPPORT,tto:p,body:t});insMsg(m);io.to(p).emit('msg',m);aud(q.me,'support_reply',p,'');s.json({ok:1,msg:m})});
app.post('/api/support/ai',auth,staff,(q,s)=>{const p=norm(q.body.phone);db.prepare('INSERT OR IGNORE INTO support(phone) VALUES(?)').run(p);db.prepare('UPDATE support SET ai_off=? WHERE phone=?').run(q.body.off?1:0,p);s.json({ok:1})});
// ===== الوقت الحقيقي =====
io.use((so,n)=>{try{const p=jwt.verify(so.handshake.auth.token,SECRET).p;if(banOf(p))return n(new Error('banned'));so.me=p;n()}catch(e){n(new Error('auth'))}});
const logCall=(ev,d,me)=>{const to=norm(d.to);if(ev==='offer')lastCall[me+'>'+to]=Number(db.prepare('INSERT INTO calls(frm,tto,video,ts) VALUES(?,?,?,?)').run(me,to,d.video?1:0,Date.now()).lastInsertRowid);if(ev==='answer'){const id=lastCall[to+'>'+me];id&&db.prepare('UPDATE calls SET ans=1 WHERE id=?').run(id)}};
const vrCount=g=>mems(g).forEach(p=>io.to(p).emit('vr:count',{gid:g,n:(vr.get(g)||new Set()).size}));
function vrLeave(so){const g=so.vrg;if(!g)return;const r=vr.get(g);if(r){r.delete(so.me);if(!r.size)vr.delete(g)}so.vrg=0;mems(g).forEach(p=>io.to(p).emit('vr:left',{gid:g,from:so.me}));vrCount(g)}
const TYPES=['text','image','audio','video','ping','file','contact','location','sticker','decision'];
io.on('connection',so=>{const me=so.me;so.join(me);online.set(me,(online.get(me)||0)+1);if(!hid(me))io.emit('presence',{p:me,on:1});
 so.on('disconnect',()=>{vrLeave(so);const n=(online.get(me)||1)-1;if(n>0)return online.set(me,n);online.delete(me);const t=Date.now();db.prepare('UPDATE users SET last=? WHERE phone=?').run(t,me);if(!hid(me))io.emit('presence',{p:me,on:0,last:t})});
 so.on('send',(d,ack)=>{try{if(banOf(me))return;const type=TYPES.includes(d.type)?d.type:'text';
  const m=mkMsg({frm:me,tto:d.to?norm(d.to):null,gid:+d.gid||null,type,body:String(d.body||'').slice(0,4000),url:String(d.url||'').startsWith('/uploads/')?d.url:null,rep:d.rep?String(d.rep).slice(0,60):null,thread:+d.thread||0});let rc;
  if(m.gid){const g=db.prepare('SELECT * FROM groups WHERE id=?').get(m.gid);if(!g||!mems(m.gid).includes(me))return;if(g.kind==='channel'&&me!==g.owner&&!isStaff(me))return ack&&ack({e:'readonly'});m.chat='g'+m.gid;rc=mems(m.gid)}
  else{if(!okPhone(m.tto)||(m.tto!==SUPPORT&&db.prepare('SELECT 1 FROM blocks WHERE frm=? AND tto=?').get(m.tto,me)))return ack&&ack({e:'blocked'});m.chat=ck(me,m.tto);rc=[m.tto,me]}
  insMsg(m);new Set([...rc,me]).forEach(p=>io.to(p).emit('msg',m));ack&&ack({ok:1});
  if(m.tto===SUPPORT&&type==='text'&&!isStaff(me))supportAI(me).catch(e=>console.log(e.message))}catch(e){console.log('send',e.message)}});
 so.on('seen',c=>{c=String(c);const r=db.prepare('SELECT id,frm FROM msgs WHERE chat=? AND frm!=? AND seen=0').all(c,me);db.prepare('UPDATE msgs SET seen=1 WHERE chat=? AND frm!=?').run(c,me);r.forEach(x=>io.to(x.frm).emit('seen',x.id))});
 so.on('del',id=>{const m=db.prepare('SELECT * FROM msgs WHERE id=? AND frm=?').get(id,me);if(!m)return;db.prepare("UPDATE msgs SET del=1,body='',url=NULL WHERE id=?").run(id);new Set([...parts(m.chat),me]).forEach(p=>io.to(p).emit('del',id))});
 so.on('typing',d=>d&&d.to&&io.to(norm(d.to)).emit('typing',{from:me}));
 so.on('vote',d=>{const m=d&&db.prepare("SELECT * FROM msgs WHERE id=? AND type='decision'").get(d.id);if(!m||!parts(m.chat).includes(me))return;db.prepare('INSERT OR REPLACE INTO votes VALUES(?,?,?)').run(m.id,me,d.v?1:0);const v=db.prepare('SELECT SUM(v=1) y,SUM(v=0) n FROM votes WHERE mid=?').get(m.id);parts(m.chat).forEach(p=>io.to(p).emit('votes',{id:m.id,y:v.y||0,n:v.n||0,by:me,v:d.v?1:0}))});
 ['offer','answer','ice','end'].forEach(ev=>so.on('call:'+ev,d=>{if(d&&d.to)logCall(ev,d,me);if(d&&d.to&&!db.prepare('SELECT 1 FROM blocks WHERE frm=? AND tto=?').get(norm(d.to),me))io.to(norm(d.to)).emit('call:'+ev,{...d,from:me})}));
 so.on('vr:join',gid=>{gid=+gid;if(!mems(gid).includes(me))return;vrLeave(so);const r=vr.get(gid)||new Set(),others=[...r];r.add(me);vr.set(gid,r);so.vrg=gid;so.emit('vr:peers',{gid,peers:others});vrCount(gid)});
 so.on('vr:signal',d=>{d&&d.to&&so.vrg&&io.to(norm(d.to)).emit('vr:signal',{from:me,data:d.data,gid:so.vrg})});so.on('vr:leave',()=>vrLeave(so))});
const PORT=process.env.PORT||process.env.SERVER_PORT||3000;srv.listen(PORT,'0.0.0.0',()=>console.log('Sovanto on',PORT));
