import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomInt, randomUUID, createHash, createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { recoveryMailer } from './mail.mjs';
import { renderPage } from './render.mjs';

const derive = promisify(scrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const validPassword = p => typeof p === 'string' && p.length >= 12 && p.length <= 128;
const dayOf = date => new Intl.DateTimeFormat('en-CA', { timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit' }).format(date);
async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = await derive(password, salt, 32, { N:32768, r:8, p:1, maxmem:64*1024*1024 });
  return salt + ':' + hash.toString('hex');
}
async function checkPassword(password, stored) {
  const [salt] = stored.split(':'); return equal(await hashPassword(password, salt), stored);
}
function fail(status, message) { const e = new Error(message); e.status = status; throw e; }
function json(res, status, value, extra = {}) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...extra }); res.end(JSON.stringify(value));
}
async function bytes(req, max) {
  if (Number(req.headers['content-length']) > max) fail(413, 'Arquivo ou solicitação muito grande.');
  const chunks = []; let count = 0;
  for await (const chunk of req) { count += chunk.length; if(count > max) fail(413, 'Arquivo ou solicitação muito grande.'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function body(req, limit = 150000) {
  if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, 'Envie dados JSON.');
  try { const result = JSON.parse((await bytes(req, limit)).toString()); if(!result || Array.isArray(result) || typeof result !== 'object') fail(400,'Dados inválidos.'); return result; }
  catch(e) { if(e.status) throw e; fail(400,'Dados inválidos.'); }
}
function cookies(req) { return Object.fromEntries(String(req.headers.cookie || '').split(';').map(s=>s.trim().split('=')).filter(a=>a.length===2)); }

export function createAdmin(options = {}) {
  const base = path.resolve(options.baseDir || new URL('../', import.meta.url).pathname);
  const env = options.env || process.env;
  const production = options.production ?? env.NODE_ENV === 'production';
  const publicDir = path.join(base, 'public');
  const dataDir = path.resolve(options.dataDir || env.DATA_DIR || path.join(base, '.data'));
  mkdirSync(path.join(dataDir, 'uploads'), { recursive:true, mode:0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'site.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS site (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS admin (id INTEGER PRIMARY KEY CHECK(id=1), password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS recovery (id INTEGER PRIMARY KEY CHECK(id=1), hash TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, time INTEGER NOT NULL, day TEXT NOT NULL, visitor TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, page TEXT NOT NULL, car TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_time ON events(time);`);
  const seed = JSON.parse(readFileSync(path.join(base,'seed.json'),'utf8'));
  db.prepare('INSERT OR IGNORE INTO site(id,json) VALUES(1,?)').run(JSON.stringify(seed));
  db.prepare('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)').run('pepper', token());
  db.prepare('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)').run('bootstrap_expires', String(Date.now()+24*60*60*1000));
  if(env.ADMIN_SETUP_TOKEN && !db.prepare('SELECT id FROM admin WHERE id=1').get()) {
    const signature=digest(env.ADMIN_SETUP_TOKEN);
    const previous=db.prepare('SELECT value FROM meta WHERE key=?').get('bootstrap_signature');
    if(previous?.value!==signature) {
      db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('bootstrap_signature',signature);
      db.prepare('UPDATE meta SET value=? WHERE key=?').run(String(Date.now()+24*3600000),'bootstrap_expires');
    }
  }
  const pepper = db.prepare('SELECT value FROM meta WHERE key=?').get('pepper').value;
  const hmac = value => createHmac('sha256',pepper).update(value).digest('hex');
  const mail = options.mail || recoveryMailer(env);
  const name = production ? '__Host-icom_admin' : 'icom_admin';
  const visitorName = production ? '__Host-icom_visitor' : 'icom_visitor';
  const cookie = (key, value, age) => `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${production?'; Secure':''}`;
  const initialized = () => Boolean(db.prepare('SELECT id FROM admin WHERE id=1').get());
  const config = () => { const row=db.prepare('SELECT * FROM site WHERE id=1').get(); return {...JSON.parse(row.json),version:row.version}; };
  const origin = req => {
    const allowed = new Set([env.APP_ORIGIN || 'https://icomorlando.com']);
    const siteOrigin=new URL(env.APP_ORIGIN || 'https://icomorlando.com');
    if(siteOrigin.hostname.startsWith('www.')) siteOrigin.hostname=siteOrigin.hostname.slice(4); else siteOrigin.hostname='www.'+siteOrigin.hostname;
    allowed.add(siteOrigin.origin);
    if (!production) { allowed.add('http://'+req.headers.host); }
    if (!allowed.has(req.headers.origin)) fail(403,'Origem da solicitação inválida.');
  };
  const clientKey = req => hmac(String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim());
  const limit = (key, max, seconds) => {
    const now=Date.now(); const row=db.prepare('SELECT * FROM limits WHERE key=?').get(key);
    if(row && row.expires>now && row.count>=max) fail(429,'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
    db.prepare('INSERT INTO limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires>? THEN count+1 ELSE 1 END, expires=CASE WHEN expires>? THEN expires ELSE excluded.expires END').run(key,now+seconds*1000,now,now);
  };
  const session = (req, mutate=false) => {
    const value=cookies(req)[name];
    const row=value && /^[A-Za-z0-9_-]{43}$/.test(value) ? db.prepare('SELECT * FROM sessions WHERE hash=? AND expires>?').get(digest(value),Date.now()) : null;
    if (!row) fail(401,'Entre novamente para continuar.');
    if (mutate) { origin(req); if(!equal(req.headers['x-csrf-token'],row.csrf)) fail(403,'Sessão inválida. Atualize a página.'); }
    return row;
  };
  const login = res => {
    const value=token(), csrf=token();
    db.prepare('INSERT INTO sessions(hash,csrf,expires) VALUES(?,?,?)').run(digest(value),csrf,Date.now()+8*3600000);
    json(res,200,{authenticated:true,csrf},{'Set-Cookie':cookie(name,value,8*3600)});
  };
  const validateSettings = incoming => {
    const whatsapp=String(incoming.whatsapp || '').replace(/\D/g,'');
    if(!/^[1-9]\d{9,14}$/.test(whatsapp)) fail(400,'Informe o WhatsApp com código do país e DDD.');
    if(!Array.isArray(incoming.cars)||incoming.cars.length>50) fail(400,'Informe no máximo 50 carros.');
    const ids=new Set();
    const cars=incoming.cars.map(c=>{
      if(!c || typeof c!=='object') fail(400,'Carro inválido.');
      const field=(key,max,required=false)=>{ if(typeof c[key]!=='string'||c[key].length>max||(required&&!c[key].trim())) fail(400,'Preencha os campos do carro corretamente.'); return c[key].trim(); };
      const id=field('id',60,true);
      if(!/^[a-zA-Z0-9_-]+$/.test(id)||ids.has(id)) fail(400,'Identificador de carro inválido.'); ids.add(id);
      const photo=field('photo',150,true);
      if(!/^\/(?:assets\/frota\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)|uploads\/[a-f0-9-]{36}\.(?:jpg|png|webp))$/.test(photo)) fail(400,'Use uma foto enviada pelo painel.');
      const filename=photo.startsWith('/uploads/')?path.join(dataDir,photo.slice(1)):path.join(publicDir,photo.slice(1));
      if(!existsSync(filename)) fail(400,'A foto do carro não foi encontrada.');
      if(!Array.isArray(c.specs)||c.specs.length>6||c.specs.some(s=>typeof s!=='string'||s.length>70)) fail(400,'Informe até 6 características por carro.');
      return {id,name:field('name',100,true),category:field('category',70),badge:field('badge',35),description:field('description',1500,true),photo,specs:c.specs.map(s=>s.trim()).filter(Boolean),enabled:c.enabled===true};
    });
    return {whatsapp,cars};
  };
  let lastCleanup=0;
  async function api(req,res,pathname,url) {
    if(!pathname.startsWith('/api/')) return false;
    try {
      const now=Date.now();
      if(now-lastCleanup>3600000) { db.prepare('DELETE FROM sessions WHERE expires<?').run(now); db.prepare('DELETE FROM limits WHERE expires<?').run(now); db.prepare('DELETE FROM events WHERE time<?').run(now-90*86400000); lastCleanup=now; }
      if(pathname==='/api/site' && req.method==='GET') { const c=config(); json(res,200,{...c,cars:c.cars.filter(x=>x.enabled)}); return true; }
      if(pathname==='/api/admin/status' && req.method==='GET') { json(res,200,{initialized:initialized(),recoveryReady:mail.ready}); return true; }
      if(pathname==='/api/admin/session' && req.method==='GET') { const s=session(req); json(res,200,{authenticated:true,csrf:s.csrf,recoveryReady:mail.ready}); return true; }
      if(pathname==='/api/admin/setup' && req.method==='POST') {
        origin(req); limit('setup:'+clientKey(req),6,900);
        const input=await body(req,2000);
        const expires=Number(db.prepare('SELECT value FROM meta WHERE key=?').get('bootstrap_expires').value);
        const recovery=db.prepare('SELECT * FROM recovery WHERE id=1').get();
        if(input.code&&recovery) db.prepare('UPDATE recovery SET attempts=attempts+1 WHERE id=1').run();
        const validBootstrap=env.ADMIN_SETUP_TOKEN&&env.ADMIN_SETUP_TOKEN.length>=32&&Date.now()<=expires&&equal(input.token,env.ADMIN_SETUP_TOKEN);
        const validCode=recovery&&recovery.expires>Date.now()&&recovery.attempts<5&&equal(hmac(String(input.code||'')),recovery.hash);
        if(initialized()||(!validBootstrap&&!validCode)) fail(403,'Código de ativação inválido ou expirado.');
        if(!validPassword(input.password)) fail(400,'Use uma senha com 12 a 128 caracteres.');
        const password=await hashPassword(input.password);
        const result=db.prepare('INSERT OR IGNORE INTO admin(id,password) VALUES(1,?)').run(password);
        if(!result.changes) fail(409,'A área administrativa já foi ativada.');
        db.exec('DELETE FROM recovery');
        login(res); return true;
      }
      if(pathname==='/api/admin/login' && req.method==='POST') {
        origin(req); limit('login:'+clientKey(req),10,900); limit('login-global',80,900);
        const input=await body(req,2000); const row=db.prepare('SELECT password FROM admin WHERE id=1').get();
        if(!validPassword(input.password)||!row||!await checkPassword(input.password,row.password)) fail(401,'Senha incorreta.');
        login(res); return true;
      }
      if(pathname==='/api/admin/logout' && req.method==='POST') {
        const s=session(req,true); db.prepare('DELETE FROM sessions WHERE hash=?').run(s.hash);
        json(res,200,{ok:true},{'Set-Cookie':cookie(name,'',0)}); return true;
      }
      if(pathname==='/api/admin/recovery' && req.method==='POST') {
        origin(req);
        if(!mail.ready) fail(503,'O envio de e-mail ainda precisa ser configurado.');
        limit('recovery-cooldown',1,60); limit('recovery-hour',4,3600); limit('recovery-ip:'+clientKey(req),6,3600);
        const code=String(randomInt(100000,1000000));
        try { await mail.send(code); } catch { fail(502,'Não foi possível enviar o código. Tente novamente em um minuto.'); }
        db.prepare('INSERT INTO recovery(id,hash,expires,attempts) VALUES(1,?,?,0) ON CONFLICT(id) DO UPDATE SET hash=excluded.hash,expires=excluded.expires,attempts=0').run(hmac(code),Date.now()+600000);
        json(res,200,{ok:true,message:'Código enviado para o e-mail de recuperação cadastrado.'}); return true;
      }
      if(pathname==='/api/admin/reset' && req.method==='POST') {
        origin(req); limit('reset:'+clientKey(req),10,900);
        const input=await body(req,2000); const row=db.prepare('SELECT * FROM recovery WHERE id=1').get();
        if(row) db.prepare('UPDATE recovery SET attempts=attempts+1 WHERE id=1').run();
        if(!row||row.expires<Date.now()||row.attempts>=5||!equal(hmac(String(input.code||'')),row.hash)) fail(400,'Código inválido ou expirado.');
        if(!validPassword(input.password)) fail(400,'Use uma senha com 12 a 128 caracteres.');
        const password=await hashPassword(input.password);
        db.exec('BEGIN IMMEDIATE');
        try { const current=db.prepare('SELECT * FROM recovery WHERE id=1').get(); if(!current||current.hash!==row.hash||current.expires<Date.now()) fail(400,'Código inválido ou expirado.'); db.prepare('UPDATE admin SET password=? WHERE id=1').run(password); db.exec('DELETE FROM recovery; DELETE FROM sessions; COMMIT'); } catch(e) { db.exec('ROLLBACK'); throw e; }
        json(res,200,{ok:true},{'Set-Cookie':cookie(name,'',0)}); return true;
      }
      if(pathname==='/api/admin/settings' && req.method==='GET') { session(req); json(res,200,config()); return true; }
      if(pathname==='/api/admin/settings' && req.method==='PUT') {
        session(req,true); const input=await body(req); const current=config();
        if(input.version!==current.version) fail(409,'A configuração mudou em outra janela. Recarregue antes de salvar.');
        const next=validateSettings(input);
        const result=db.prepare('UPDATE site SET json=?,version=version+1 WHERE id=1 AND version=?').run(JSON.stringify(next),input.version);
        if(!result.changes) fail(409,'Recarregue a configuração antes de salvar.');
        json(res,200,config()); return true;
      }
      if(pathname==='/api/admin/upload' && req.method==='POST') {
        session(req,true); limit('upload',30,60);
        const image=await bytes(req,5*1024*1024);
        let ext;
        if(image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ext='png';
        else if(image[0]===255&&image[1]===216&&image[2]===255) ext='jpg';
        else if(image.toString('ascii',0,4)==='RIFF'&&image.toString('ascii',8,12)==='WEBP') ext='webp';
        else fail(415,'Envie uma imagem JPG, PNG ou WebP.');
        const usage=db.prepare('SELECT value FROM meta WHERE key=?').get('upload_bytes');
        if(Number(usage?.value||0)+image.length>500*1024*1024) fail(413,'O espaço reservado para fotos está cheio.');
        const filename=randomUUID()+'.'+ext;
        await writeFile(path.join(dataDir,'uploads',filename),image,{flag:'wx',mode:0o600});
        db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+?').run('upload_bytes',String(image.length),image.length);
        json(res,201,{url:'/uploads/'+filename}); return true;
      }
      if(pathname==='/api/track' && req.method==='POST') {
        origin(req); limit('track:'+clientKey(req),180,60); const input=await body(req,2000);
        if(!['/','/avaliacoes/'].includes(input.page)||!['page_view','click'].includes(input.kind)||!['page','whatsapp','instagram','navigation','faq','carousel','other'].includes(input.target)||!/^[-a-zA-Z0-9]{16,60}$/.test(input.id)) fail(400,'Evento inválido.');
        if(/bot|crawler|spider/i.test(req.headers['user-agent']||'')) { json(res,200,{ok:true}); return true; }
        let visitor=cookies(req)[visitorName]; let signed=false;
        if(visitor) { const [value,sig]=visitor.split('.'); signed=/^[A-Za-z0-9_-]{22}$/.test(value||'') && equal(sig,hmac(value)); }
        if(!signed) { const value=randomBytes(16).toString('base64url'); visitor=value+'.'+hmac(value); res.setHeader('Set-Cookie',cookie(visitorName,visitor,180*86400)); }
        const car=typeof input.car==='string'&&/^[a-zA-Z0-9_-]{1,60}$/.test(input.car)?input.car:'';
        db.prepare('INSERT OR IGNORE INTO events(id,time,day,visitor,kind,target,page,car) VALUES(?,?,?,?,?,?,?,?)').run(input.id,now,dayOf(new Date(now)),digest(visitor),input.kind,input.target,input.page,car);
        json(res,200,{ok:true}); return true;
      }
      if(pathname==='/api/admin/metrics' && req.method==='GET') {
        session(req); const days=[7,30,90].includes(Number(url.searchParams.get('days')))?Number(url.searchParams.get('days')):30;
        const since=Date.now()-days*86400000;
        const totals=db.prepare("SELECT COALESCE(SUM(kind='page_view'),0) views,COUNT(DISTINCT CASE WHEN kind='page_view' THEN visitor END) visitors,COALESCE(SUM(kind='click'),0) clicks,COALESCE(SUM(kind='click' AND target='whatsapp'),0) whatsapp FROM events WHERE time>=?").get(since);
        const daily=db.prepare("SELECT day,COALESCE(SUM(kind='page_view'),0) views,COUNT(DISTINCT CASE WHEN kind='page_view' THEN visitor END) visitors,COALESCE(SUM(kind='click'),0) clicks FROM events WHERE time>=? GROUP BY day ORDER BY day").all(since);
        const targets=db.prepare("SELECT target,COUNT(*) clicks FROM events WHERE kind='click' AND time>=? GROUP BY target ORDER BY clicks DESC").all(since);
        const carClicks=db.prepare("SELECT car,COUNT(*) clicks FROM events WHERE kind='click' AND car!='' AND time>=? GROUP BY car ORDER BY clicks DESC LIMIT 10").all(since);
        json(res,200,{days,totals,daily,targets,carClicks}); return true;
      }
      json(res,404,{error:'Não encontrado.'});
    } catch(e) { json(res,e.status||500,{error:e.status?e.message:'Não foi possível concluir. Tente novamente.'}); }
    return true;
  }
  return {
    api,
    render: html => renderPage(html,config()),
    async upload(pathname) {
      if(!/^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(pathname)) return null;
      try { const file=path.join(dataDir,pathname.slice(1)); const info=await stat(file); return info.isFile()?await readFile(file):null; } catch { return null; }
    },
    close: () => db.close(),
  };
}
