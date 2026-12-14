import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes,randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../server.mjs';
import { recoveryMailer } from '../lib/mail.mjs';

async function fixture(dataDir) {
  dataDir ||= await mkdtemp(path.join(tmpdir(),'icom-admin-'));
  const messages=[];const setup=randomBytes(32).toString('hex');
  const server=createServer({dataDir,env:{ADMIN_SETUP_TOKEN:setup},production:false,mail:{ready:true,async send(code){messages.push(code);}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  let cookie='',csrf='';
  async function request(route,{method='GET',data,raw,headers={},auth=true,origin=base}={}) {
    const result=await fetch(base+route,{method,headers:{...(origin?{Origin:origin}:{}),...(data?{'Content-Type':'application/json'}:{}),...(auth&&cookie?{Cookie:cookie}:{}),...(auth&&csrf?{'X-CSRF-Token':csrf}:{}),...headers},body:raw|| (data?JSON.stringify(data):undefined)});
    const set=result.headers.get('set-cookie');if(auth&&set)cookie=set.split(';')[0];
    const value=String(result.headers.get('content-type')).includes('application/json')?await result.json():await result.text();
    if(auth&&value?.csrf)csrf=value.csrf;
    return {result,value};
  }
  const activate=()=>request('/api/admin/setup',{method:'POST',data:{token:setup,password:'Uma frase longa e segura 123!'}});
  const close=()=>new Promise(resolve=>server.close(resolve));
  return {server,base,dataDir,request,activate,close,messages,get cookie(){return cookie;},get csrf(){return csrf;}};
}

test('admin is private, requires valid setup and password, and enforces origin and CSRF',async()=>{
  const f=await fixture();try {
    assert.equal((await f.request('/api/admin/settings')).result.status,401);
    assert.equal((await f.request('/api/admin/setup',{method:'POST',data:{token:'wrong',password:'Uma frase longa 123'}})).result.status,403);
    assert.equal((await f.activate()).result.status,200);
    assert.equal((await f.activate()).result.status,403);
    const {value:config}=await f.request('/api/admin/settings');
    assert.equal(config.cars.length,7);
    assert.equal((await f.request('/api/admin/settings',{method:'PUT',data:config,origin:'https://evil.example'})).result.status,403);
    assert.equal((await f.request('/api/admin/settings',{method:'PUT',data:config,headers:{'X-CSRF-Token':'wrong'}})).result.status,403);
    assert.equal((await f.request('/api/admin/metrics',{auth:false})).result.status,401);
    assert.equal((await f.request('/api/admin/upload',{method:'POST',raw:Buffer.from('bad'),auth:false})).result.status,401);
    await f.request('/api/admin/logout',{method:'POST',data:{}});
    assert.equal((await f.request('/api/admin/settings')).result.status,401);
    assert.equal((await f.request('/api/admin/login',{method:'POST',data:{password:'invalid password 123'}})).result.status,401);
    assert.equal((await f.request('/api/admin/login',{method:'POST',data:{password:'Uma frase longa e segura 123!'}})).result.status,200);
    const page=await f.request('/admin');assert.equal(page.result.status,200);assert.equal(page.result.headers.get('x-robots-tag'),'noindex, nofollow');
    const db=new DatabaseSync(path.join(f.dataDir,'site.sqlite'));assert.ok(!db.prepare('SELECT password FROM admin').get().password.includes('Uma frase'));db.close();
  } finally {await f.close();}
});

test('photo uploads, fleet edits and WhatsApp render on the public site and survive restart',async()=>{
  const f=await fixture();try {
    await f.activate();const {value:initial}=await f.request('/api/admin/settings');
    assert.equal((await f.request('/api/admin/upload',{method:'POST',raw:Buffer.from('<svg onload=alert(1)>'),headers:{'Content-Type':'image/svg+xml'}})).result.status,415);
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUioAAAAASUVORK5CYII=','base64');
    const {result:uploaded,value:photo}=await f.request('/api/admin/upload',{method:'POST',raw:png,headers:{'Content-Type':'image/png'}});assert.equal(uploaded.status,201);
    assert.equal((await fetch(f.base+photo.url)).status,200);
    const next={...initial,whatsapp:'+55 (11) 99999-9999',cars:[{...initial.cars[0],name:'Novo SUV <teste>',photo:photo.url,description:'Descrição <script>alert(1)</script>'}, {...initial.cars[1],enabled:false}]};
    const saved=await f.request('/api/admin/settings',{method:'PUT',data:next});assert.equal(saved.result.status,200);
    assert.equal((await f.request('/api/admin/settings',{method:'PUT',data:next})).result.status,409);
    const publicConfig=(await f.request('/api/site',{auth:false})).value;assert.equal(publicConfig.cars.length,1);
    const html=(await f.request('/')).value;assert.ok(html.includes('Novo SUV &lt;teste&gt;'));assert.ok(!html.includes('<script>alert(1)</script>'));assert.ok(!html.includes('<h3>Kia Sorento</h3>'));assert.ok(html.includes('5511999999999'));assert.ok(!html.includes('17543493532'));assert.ok(html.includes(photo.url));
    const bad={...saved.value,cars:[{...saved.value.cars[0],photo:'/uploads/../../.env'}]};assert.equal((await f.request('/api/admin/settings',{method:'PUT',data:bad})).result.status,400);
  } finally {await f.close();}
  const again=await fixture(f.dataDir);try{assert.equal((await again.request('/api/site')).value.whatsapp,'5511999999999');assert.equal((await again.request('/api/admin/login',{method:'POST',data:{password:'Uma frase longa e segura 123!'}})).result.status,200);}finally{await again.close();}
});

test('recovery code is private, single use, expires, and revokes old sessions',async()=>{
  const f=await fixture();try {
    await f.activate();const oldCookie=f.cookie,oldCsrf=f.csrf;
    const sent=await f.request('/api/admin/recovery',{method:'POST',data:{email:'attacker@example.test'}});assert.equal(sent.result.status,200);assert.equal(f.messages.length,1);assert.match(f.messages[0],/^\d{6}$/);assert.ok(!JSON.stringify(sent.value).includes(f.messages[0]));
    assert.equal((await f.request('/api/admin/recovery',{method:'POST',data:{}})).result.status,429);
    assert.equal((await f.request('/api/admin/reset',{method:'POST',data:{code:'000000',password:'Nova senha longa e segura'}})).result.status,400);
    const reset=await f.request('/api/admin/reset',{method:'POST',data:{code:f.messages[0],password:'Nova senha longa e segura'}});assert.equal(reset.result.status,200);
    const oldSession=await fetch(f.base+'/api/admin/session',{headers:{Cookie:oldCookie,'X-CSRF-Token':oldCsrf}});assert.equal(oldSession.status,401);
    assert.equal((await f.request('/api/admin/reset',{method:'POST',data:{code:f.messages[0],password:'Outra senha longa segura'}})).result.status,400);
    assert.equal((await f.request('/api/admin/login',{method:'POST',data:{password:'Uma frase longa e segura 123!'}})).result.status,401);
    assert.equal((await f.request('/api/admin/login',{method:'POST',data:{password:'Nova senha longa e segura'}})).result.status,200);
  } finally {await f.close();}
});

test('recovery rejects expired codes and locks after five failures',async()=>{
  const f=await fixture();try {
    await f.activate();await f.request('/api/admin/recovery',{method:'POST',data:{}});
    const db=new DatabaseSync(path.join(f.dataDir,'site.sqlite'));
    db.prepare('UPDATE recovery SET expires=?').run(Date.now()-1);
    assert.equal((await f.request('/api/admin/reset',{method:'POST',data:{code:f.messages[0],password:'Outra senha longa segura'}})).result.status,400);
    db.prepare('UPDATE recovery SET expires=?,attempts=5').run(Date.now()+600000);db.close();
    assert.equal((await f.request('/api/admin/reset',{method:'POST',data:{code:f.messages[0],password:'Outra senha longa segura'}})).result.status,400);
  } finally {await f.close();}
});

test('analytics deduplicates events, counts returning visitors and restricts private metrics',async()=>{
  const f=await fixture();try {
    await f.activate();const id=randomUUID();const event={id,kind:'page_view',target:'page',page:'/'};
    const first=await f.request('/api/track',{method:'POST',data:event,auth:false});assert.equal(first.result.status,200);
    const visitor=first.result.headers.get('set-cookie').split(';')[0];
    await f.request('/api/track',{method:'POST',data:event,auth:false,headers:{Cookie:visitor}});
    await f.request('/api/track',{method:'POST',data:{...event,id:randomUUID(),page:'/avaliacoes/'},auth:false,headers:{Cookie:visitor}});
    await f.request('/api/track',{method:'POST',data:{...event,id:randomUUID(),kind:'click',target:'whatsapp',car:'escalade'},auth:false,headers:{Cookie:visitor}});
    assert.equal((await f.request('/api/track',{method:'POST',data:{...event,id:randomUUID(),page:'/admin'},auth:false})).result.status,400);
    const stats=(await f.request('/api/admin/metrics?days=7')).value;assert.deepEqual(stats.totals,{views:2,visitors:1,clicks:1,whatsapp:1});assert.equal(stats.carClicks[0].car,'escalade');
    assert.equal((await f.request('/api/admin/metrics',{auth:false})).result.status,401);
  } finally {await f.close();}
});

test('mail transport uses only the configured recipient and reports delivery failures',async()=>{
  const real=globalThis.fetch;const captured=[];
  try {
    globalThis.fetch=async(url,options)=>{captured.push({url,...JSON.parse(options.body)});return {ok:true,async json(){return {id:'test-email'};}};};
    const mail=recoveryMailer({RESEND_API_KEY:'test-only',MAIL_FROM:'Icom <test@example.test>',RECOVERY_EMAIL:'owner@example.test'});await mail.send('123456');assert.deepEqual(captured[0].to,['owner@example.test']);assert.equal(captured[0].url,'https://api.resend.com/emails');assert.ok(captured[0].text.includes('123456'));
    globalThis.fetch=async()=>({ok:false});await assert.rejects(()=>mail.send('123456'),/MAIL_DELIVERY_FAILED/);
    assert.equal(recoveryMailer({}).ready,false);
  } finally {globalThis.fetch=real;}
});

test('first activation can only be completed with the code sent to the owner',async()=>{
  const f=await fixture();try {
    await f.request('/api/admin/recovery',{method:'POST',data:{}});
    const noCode=await f.request('/api/admin/setup',{method:'POST',data:{password:'Senha inicial longa e segura'}});assert.equal(noCode.result.status,403);
    const first=await f.request('/api/admin/setup',{method:'POST',data:{code:f.messages[0],password:'Senha inicial longa e segura'}});assert.equal(first.result.status,200);
    assert.equal((await f.request('/api/admin/settings')).result.status,200);
    assert.equal((await f.request('/api/admin/setup',{method:'POST',data:{code:f.messages[0],password:'Outra senha longa e segura'}})).result.status,403);
  } finally {await f.close();}
});
