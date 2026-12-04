import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server.mjs';

async function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'ap-customer-'));let app=createApp({dataDir:dir,demo:true,password:'test-owner-password'}),base;
  const listen=async()=>{await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${app.server.address().port}`;};await listen();
  async function call(path,method='GET',data,cookie,extra={}){const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...extra},...(data?{body:JSON.stringify(data)}:{})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],setCookie:r.headers.get('set-cookie')};}
  const reserve=async(checkin='2030-06-07',checkout='2030-06-09')=>{const r=await call('/api/reservations','POST',{name:'Cliente Teste',email:'same@example.test',phone:'11900000000',checkin,checkout,guests:2,accepted:true,requestKey:randomUUID()});assert.equal(r.status,201);return r.data;};
  return {call,reserve,get app(){return app;},get base(){return base;},restart:async()=>{await app.close();app=createApp({dataDir:dir,demo:true});await listen();},close:async()=>{await app.close();rmSync(dir,{recursive:true,force:true});}};
}
test('customer registration needs private booking capability, persists a hash and session, and cannot overwrite an existing password',async()=>{
  const f=await fixture();try{
    const booking=await f.reserve(),password='customer-test-password';
    assert.deepEqual((await f.call('/api/customer/session')).data,{authenticated:false});
    assert.equal((await f.call('/api/customer/register','POST',{code:booking.code,password})).status,401);
    assert.equal((await f.call('/api/customer/access','POST',{token:'invalid'})).status,401);
    assert.equal((await f.call('/api/customer/register','POST',{token:booking.guestToken,password:'short'})).status,400);
    assert.equal((await f.call('/api/customer/access','POST',{token:booking.guestToken})).data.configured,false);
    const [a,b]=await Promise.all([1,2].map(()=>f.call('/api/customer/register','POST',{token:booking.guestToken,password})));
    assert.deepEqual([a.status,b.status].sort(),[201,409]);const registered=a.status===201?a:b;
    assert.match(registered.setCookie,/HttpOnly/);assert.match(registered.setCookie,/SameSite=Strict/);
    const session=await f.call('/api/customer/session','GET',null,registered.cookie);assert.equal(session.data.code,booking.code);assert.equal(session.data.guestToken,booking.guestToken);
    assert.equal((await f.call('/api/owner','GET',null,registered.cookie)).status,401);
    assert.equal(JSON.stringify(f.app.db.prepare('SELECT * FROM customer_access').all()).includes(password),false);
    assert.equal(JSON.stringify(f.app.db.prepare('SELECT * FROM customer_sessions').all()).includes(registered.cookie.slice(9)),false);
    await f.restart();assert.equal((await f.call('/api/customer/session','GET',null,registered.cookie)).data.code,booking.code);
    await f.call('/api/customer/logout','POST',{},registered.cookie);assert.equal((await f.call('/api/customer/session','GET',null,registered.cookie)).data.authenticated,false);
    assert.equal((await f.call('/api/customer/login','POST',{code:booking.code,password:'wrong-password'})).status,401);
    const login=await f.call('/api/customer/login','POST',{code:' '+booking.code.toLowerCase()+' ',password});assert.equal(login.status,200);
    f.app.db.prepare('UPDATE customer_sessions SET expires_at=0').run();assert.equal((await f.call('/api/customer/session','GET',null,login.cookie)).data.authenticated,false);
  }finally{await f.close();}
});
test('each client sees only its booking, cannot discover access by email/code, and owner/client sessions stay separate',async()=>{
  const f=await fixture();try{
    const a=await f.reserve(),b=await f.reserve('2030-07-05','2030-07-07');
    const ca=await f.call('/api/customer/register','POST',{token:a.guestToken,password:'first-customer-password'});
    const cb=await f.call('/api/customer/register','POST',{token:b.guestToken,password:'second-customer-password'});
    assert.equal((await f.call('/api/customer/login','POST',{code:b.code,password:'first-customer-password'})).status,401);
    assert.equal((await f.call('/api/customer/session','GET',null,ca.cookie)).data.guestToken,a.guestToken);
    assert.equal((await f.call('/api/customer/session','GET',null,cb.cookie)).data.guestToken,b.guestToken);
    const owner=await f.call('/api/login','POST',{username:'proprietaria',password:'test-owner-password'});
    assert.equal((await f.call('/api/customer/session','GET',null,owner.cookie)).data.authenticated,false);
    assert.equal((await f.call('/api/owner','GET',null,ca.cookie)).status,401);
    const pub=JSON.stringify((await f.call('/api/public')).data);assert.equal(pub.includes(a.code),false);assert.equal(pub.includes(a.guestToken),false);
    assert.equal((await f.call('/api/customer/login','POST',{code:a.code,password:'first-customer-password'},null,{Origin:'https://other.example'})).status,403);
    assert.equal((await f.call('/api/customer/register','POST',{token:a.guestToken,password:'replacement-password'})).status,409);
    for(let i=0;i<11;i++)await f.call('/api/customer/login','POST',{code:'MP-UNKNOWN',password:'wrong-password'});
    assert.equal((await f.call('/api/customer/login','POST',{code:'MP-UNKNOWN',password:'wrong-password'})).status,429);
    const page=await fetch(f.base+'/minha-reserva');assert.equal(page.status,200);
  }finally{await f.close();}
});
