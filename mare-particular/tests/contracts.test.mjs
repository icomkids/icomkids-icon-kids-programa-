import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createApp} from '../server.mjs';
import {defaults} from '../domain.mjs';
import {validCpf} from '../contracts.mjs';
const identity={cpf:'52998224725',rg:'DOCUMENTO-TESTE',address:'Rua de Demonstração, 123, Centro, Cidade Fictícia - SP, 00000-000'};
async function fixture(demo=true){const dir=mkdtempSync(join(tmpdir(),'ap-contract-'));let app=createApp({dataDir:dir,demo,password:'test-owner-password'}),base,cookie;
  async function call(path,method='GET',data,auth=false){const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(auth?{Cookie:cookie}:{}),'X-Forwarded-For':'198.51.100.10','User-Agent':'ContractIntegrationTest'},...(data?{body:JSON.stringify(data)}:{})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
  async function listen(){await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${app.server.address().port}`;cookie=(await call('/api/login','POST',{username:'proprietaria',password:'test-owner-password'})).cookie;}
  await listen();const reserve=async(start='2030-06-07',end='2030-06-10')=>(await call('/api/reservations','POST',{name:'Hóspede Contrato Teste',email:'contrato@example.test',phone:'11900000000',accepted:true,checkin:start,checkout:end,guests:2,requestKey:randomUUID()})).data;
  return {call,reserve,get app(){return app;},restart:async(nextDemo=demo)=>{await app.close();app=createApp({dataDir:dir,demo:nextDemo});await listen();},close:async()=>{await app.close();rmSync(dir,{recursive:true,force:true});}};
}
const acceptInput=d=>({accepted:true,documentId:d.document.id,hash:d.document.hash,signerName:d.guestName,requestKey:randomUUID()});
test('contract is private, checkout and owner confirmation require explicit consent to the exact document, evidence is immutable and persists',async()=>{
  const f=await fixture();try{const r=await f.reserve(),token=r.guestToken,id=token.split('.')[0];
    assert.equal((await f.call('/api/booking/contract','POST',{token:'invalid'})).status,401);
    assert.equal((await f.call('/api/owner/contract-model','PATCH',{})).status,401);
    assert.equal((await f.call('/api/checkout','POST',{token})).status,409);
    assert.equal((await f.call(`/api/owner/reservations/${id}`,'PATCH',{status:'confirmed'},true)).status,409);
    assert.equal((await f.call('/api/booking/contract/prepare','POST',{token,...identity,cpf:'11111111111'})).status,400);
    let prepared=(await f.call('/api/booking/contract/prepare','POST',{token,...identity})).data;
    const hash=prepared.document.hash,{hash:ignored,...content}=prepared.document;assert.equal(hash,createHash('sha256').update(JSON.stringify(content)).digest('hex'));
    assert.equal(prepared.document.booking.total,r.total);assert.equal(prepared.document.booking.checkinTime,defaults.checkinTime);assert.equal(prepared.document.sections.length,18);assert.equal(prepared.document.demo,true);
    assert.equal((await f.call('/api/booking/contract/accept','POST',{token,...acceptInput(prepared),accepted:false})).status,400);
    assert.equal((await f.call('/api/booking/contract/accept','POST',{token,...acceptInput(prepared),signerName:'Outro Responsável'})).status,400);
    assert.equal((await f.call('/api/booking/contract/accept','POST',{token,...acceptInput(prepared),hash:'0'.repeat(64)})).status,409);
    const input={token,...acceptInput(prepared)};const accepted=await f.call('/api/booking/contract/accept','POST',input);assert.equal(accepted.status,200);assert.ok(accepted.data.acceptance.accepted_at);
    assert.equal((await f.call('/api/booking/contract/accept','POST',input)).status,200);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM contract_acceptances').get().n,1);
    assert.equal((await f.call('/api/booking/contract/prepare','POST',{token,...identity,address:'Outro endereço de teste'})).status,409);
    assert.equal((await f.call(`/api/owner/reservations/${id}`,'PATCH',{status:'confirmed'},true)).status,200);
    assert.equal((await f.call('/api/checkout','POST',{token})).status,503,'contract passed but gateway remains disabled');
    let owner=(await f.call('/api/owner','GET',null,true)).data;assert.equal(owner.contracts.rows[0].forwarded_for_unverified,'198.51.100.10');assert.equal(owner.contracts.rows[0].connection_ip,'127.0.0.1');assert.equal(owner.contracts.rows[0].user_agent,'ContractIntegrationTest');
    const model=owner.contracts.model;assert.equal((await f.call('/api/owner/contract-model','PATCH',{...model,clauses:model.clauses.map(([title,text],i)=>[title,i===0?text+' Texto revisado.':text])},true)).status,200);
    assert.equal((await f.call('/api/booking/contract','POST',{token})).data.document.hash,hash);
    assert.throws(()=>f.app.db.prepare("UPDATE contract_acceptances SET signer_name='alterado' WHERE reservation_id=?").run(id),/immutable/);
    const pdf=(await f.call('/api/booking/contract/download','POST',{token})).data;const bytes=Buffer.from(pdf.base64,'base64');assert.equal(bytes.subarray(0,8).toString(),'%PDF-1.4');assert.match(bytes.toString('latin1'),/Aceite eletr/);mkdirSync('output/pdf',{recursive:true});writeFileSync('output/pdf/contrato-demonstracao.pdf',bytes);
    const pub=JSON.stringify((await f.call('/api/public')).data);assert.equal(pub.includes(identity.cpf),false);assert.equal(pub.includes(r.guestToken),false);assert.equal(pub.includes('contrato@example.test'),false);
    await f.restart();assert.equal((await f.call('/api/booking/contract','POST',{token})).data.document.hash,hash);
    await f.restart(false);assert.equal((await f.call('/api/checkout','POST',{token})).status,409,'demo consent cannot authorize real charging');
  }finally{await f.close();}
});
test('stale documents, replaced identity, expired/cancelled bookings and production drafts cannot be accepted',async()=>{
  const f=await fixture();try{const r=await f.reserve(),token=r.guestToken,id=token.split('.')[0];let d=(await f.call('/api/booking/contract/prepare','POST',{token,...identity})).data;
    const first=acceptInput(d);d=(await f.call('/api/booking/contract/prepare','POST',{token,...identity,rg:'OUTRO-DOC-TESTE'})).data;assert.equal((await f.call('/api/booking/contract/accept','POST',{token,...first})).status,409);
    const owner=(await f.call('/api/owner','GET',null,true)).data;await f.call('/api/owner/contract-model','PATCH',{...owner.contracts.model,agent:'Outra responsável de teste'},true);
    assert.equal((await f.call('/api/booking/contract/accept','POST',{token,...acceptInput(d)})).status,409);
    assert.equal((await f.call('/api/owner/contract-model','PATCH',{...owner.contracts.model,approved:true},true)).status,400,'missing landlord identity cannot be approved');
    await f.call(`/api/owner/reservations/${id}`,'PATCH',{status:'cancelled'},true);assert.equal((await f.call('/api/booking/contract/prepare','POST',{token,...identity})).status,409);assert.equal((await f.call('/api/booking/contract/accept','POST',{token,...acceptInput(d)})).status,409);
    const next=await f.reserve('2030-07-05','2030-07-08');f.app.db.prepare("UPDATE reservations SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(next.guestToken.split('.')[0]);assert.equal((await f.call('/api/booking/contract/prepare','POST',{token:next.guestToken,...identity})).status,409);
  }finally{await f.close();}
  const live=await fixture(false);try{const r=await live.reserve();assert.equal((await live.call('/api/booking/contract/prepare','POST',{token:r.guestToken,...identity})).status,409);}finally{await live.close();}
  assert.equal(validCpf(identity.cpf),true);assert.equal(validCpf('123'),false);
});
