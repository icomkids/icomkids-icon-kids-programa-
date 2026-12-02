import {acceptTestContract} from './contract-fixture.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server.mjs';
import {defaults,today} from '../domain.mjs';
import {commissionAmounts} from '../partnerships.mjs';

test('commission cents conserve the base, defaults are 6% / 10%, and impossible rates fail',()=>{
  assert.deepEqual(commissionAmounts(100000,600,1000),{platform:6000,influencer:10000,owner:84000});
  assert.deepEqual(commissionAmounts(100000,600,0),{platform:6000,influencer:0,owner:94000});
  for(const base of [1,2,3,99,100001,36500000000])for(const [p,i] of [[600,1000],[5000,5000],[1,9999],[10000,0]]){const r=commissionAmounts(base,p,i);assert.equal(r.platform+r.influencer+r.owner,base);assert.ok(Object.values(r).every(n=>Number.isSafeInteger(n)&&n>=0));}
  assert.throws(()=>commissionAmounts(100000,9500,1000));assert.throws(()=>commissionAmounts(100000,6.2,1000));assert.throws(()=>commissionAmounts(-1,600,1000));
});

async function fixture(){const dir=mkdtempSync(join(tmpdir(),'ap-partners-'));let app=createApp({dataDir:dir,demo:true,password:'test-owner-password'}),base,cookie;
  const call=async(path,method='GET',data,auth=true)=>{const res=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(auth&&cookie?{Cookie:cookie}:{})},...(data?{body:JSON.stringify(data)}:{})});return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};};
  async function listen(){await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${app.server.address().port}`;cookie=(await call('/api/login','POST',{username:'proprietaria',password:'test-owner-password'},false)).cookie;}
  await listen();await call('/api/owner/settings','PATCH',{...defaults,weekday:50000,weekend:50000});
  const payload=(code='',start='2030-06-07',end='2030-06-09')=>({name:'Hospede Parceira',email:'guest@example.test',phone:'11900000000',note:'Teste ficticio',accepted:true,checkin:start,checkout:end,guests:2,requestKey:randomUUID(),referralCode:code});
  return {call,payload,get base(){return base;},get app(){return app;},restart:async()=>{await app.close();app=createApp({dataDir:dir,demo:true});await listen();},close:async()=>{await app.close();rmSync(dir,{recursive:true,force:true});}};
}
const partner={name:'Ana Praia',code:'ana-praia',instagram:'@ana.praia',email:'ana@example.test',phone:'11900000000',notes:'Contato privado',active:true,rate_override:null};

test('private partner management, public referral safety, immutable snapshots and independent system commission',async()=>{
  const f=await fixture();try{
    assert.equal((await f.call('/api/owner/influencers','POST',partner,false)).status,401);
    assert.equal((await f.call('/api/owner/commission-settings','PATCH',{platform_rate:600,influencer_rate:1000,base:'lodging'},false)).status,401);
    const saved=await f.call('/api/owner/influencers','POST',partner);assert.equal(saved.status,201);const p=saved.data.influencer;
    assert.equal((await f.call('/api/owner/influencers','POST',partner)).status,409);
    const publicReferral=await f.call('/api/referrals/ana-praia','GET',null,false);assert.deepEqual(publicReferral.data,{name:'Ana Praia',code:'ana-praia'});
    assert.equal(JSON.stringify(publicReferral.data).includes('ana@example.test'),false);assert.equal(JSON.stringify(publicReferral.data).includes('Contato privado'),false);
    const body=f.payload('ANA-PRAIA'),r=await f.call('/api/reservations','POST',{...body,influencer_rate:9999,platform_rate:0},false);assert.equal(r.status,201);assert.equal(r.data.total,115000);
    const repeated=await f.call('/api/reservations','POST',body,false);assert.equal(repeated.data.code,r.data.code);
    assert.equal((await f.call('/api/reservations','POST',{...body,referralCode:''},false)).status,409,'idempotent request cannot change attribution');
    let d=(await f.call('/api/owner')).data.partnerships;const a=d.allocations[0];assert.equal(a.base_amount,100000);assert.equal(a.base,'lodging');assert.equal(a.influencer_rate,1000);assert.equal(a.platform_rate,600);assert.equal(a.expected.platform,6000);assert.equal(a.expected.influencer,10000);assert.equal(a.owner_expected,99000);assert.equal(a.earned.influencer,0);
    assert.equal((await f.call('/api/owner/commission-settings','PATCH',{platform_rate:800,influencer_rate:1200,base:'total'})).status,200);
    assert.equal((await f.call(`/api/owner/influencers/${p.id}`,'PATCH',{...partner,name:'Ana Atualizada',rate_override:1500})).status,200);
    d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.allocations[0].influencer_rate,1000);assert.equal(d.allocations[0].influencer_name,'Ana Praia');assert.equal(d.allocations[0].base,'lodging');
    const later=await f.call('/api/reservations','POST',f.payload('ana-praia','2030-07-05','2030-07-07'),false);assert.equal(later.status,201);
    const direct=await f.call('/api/reservations','POST',f.payload('','2030-08-02','2030-08-04'),false);assert.equal(direct.status,201);
    d=(await f.call('/api/owner')).data.partnerships;const next=d.allocations.find(x=>x.code===later.data.code),without=d.allocations.find(x=>x.code===direct.data.code);assert.equal(next.base_amount,115000);assert.equal(next.influencer_rate,1500);assert.equal(next.platform_rate,800);assert.equal(without.influencer_rate,0);assert.equal(without.expected.platform,9200);assert.equal(without.expected.influencer,0);
    assert.equal((await f.call('/api/owner/commission-settings','PATCH',{platform_rate:9000,influencer_rate:500,base:'lodging'})).status,400,'individual overrides cannot exceed total 100%');
    assert.equal((await f.call(`/api/owner/influencers/${p.id}`,'PATCH',{...partner,code:'other-code'})).status,400);
    assert.equal((await f.call(`/api/owner/influencers/${p.id}`,'PATCH',{...partner,active:false,rate_override:1500})).status,200);
    assert.equal((await f.call('/api/referrals/ana-praia','GET',null,false)).status,400);
    assert.equal((await f.call('/api/reservations','POST',f.payload('ana-praia','2030-09-06','2030-09-08'),false)).status,400);
    assert.ok(!(await f.call('/api/public','GET',null,false)).data.busy.includes('2030-09-06'));
    d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.influencers[0].active,false);assert.equal(d.allocations.find(x=>x.code===r.data.code).expected.influencer,10000);
    await f.restart();d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.influencers[0].rate_override,1500);assert.equal(d.allocations.length,3);
  }finally{await f.close();}
});

test('commission follows partial receipts, rejects unpaid and duplicate payouts, and retains adjustments after cancellation/refund',async()=>{
  const f=await fixture();try{
    await f.call('/api/owner/influencers','POST',partner);const reservation=await f.call('/api/reservations','POST',f.payload('ana-praia'),false);const id=reservation.data.guestToken.split('.')[0];await acceptTestContract(f.base,reservation.data);
    const payout={reservation_id:id,beneficiary:'influencer',amount:2000,paid_on:today(),reference:'Transferencia de teste',note:'Registro ficticio',requestKey:randomUUID()};
    assert.equal((await f.call('/api/owner/commission-payouts','POST',payout)).status,409);
    await f.call(`/api/owner/reservations/${id}`,'PATCH',{status:'confirmed'});
    const receive={type:'payment',amount:57500,method:'pix',occurred_on:today(),requestKey:randomUUID()};assert.equal((await f.call(`/api/owner/reservations/${id}/payments`,'POST',receive)).status,201);
    let d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.summary.influencerEarned,5000);assert.equal(d.summary.platformEarned,3000);assert.equal(d.summary.ownerReceived,49500);
    assert.equal((await f.call('/api/owner/commission-payouts','POST',{...payout,paid_on:'2000-01-01'})).status,409);
    const results=await Promise.all([f.call('/api/owner/commission-payouts','POST',payout),f.call('/api/owner/commission-payouts','POST',payout)]);assert.deepEqual(results.map(x=>x.status),[201,201]);
    d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.payouts.length,1);assert.equal(d.summary.influencerDue,3000);
    const final=await Promise.all([f.call('/api/owner/commission-payouts','POST',{...payout,amount:3000,requestKey:randomUUID()}),f.call('/api/owner/commission-payouts','POST',{...payout,amount:3000,requestKey:randomUUID()})]);assert.deepEqual(final.map(x=>x.status).sort(),[201,409]);
    assert.equal((await f.call('/api/owner/commission-payouts','POST',{...payout,amount:1})).status,409,'reusing a key with different amount fails');
    await f.call('/api/owner/commission-payouts','POST',{...payout,beneficiary:'platform',amount:3000,requestKey:randomUUID()});
    await f.call(`/api/owner/reservations/${id}/payments`,'POST',{...receive,type:'refund',requestKey:randomUUID()});await f.call(`/api/owner/reservations/${id}`,'PATCH',{status:'cancelled'});
    d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.summary.influencerEarned,0);assert.equal(d.summary.platformEarned,0);assert.equal(d.summary.influencerExpected,0);assert.equal(d.summary.platformExpected,0);assert.equal(d.summary.influencerPaid,5000);assert.equal(d.summary.platformPaid,3000);assert.equal(d.summary.adjustment,8000);assert.equal(d.payouts.length,3);
    assert.equal((await f.call('/api/owner/commission-payouts','POST',{...payout,amount:1,requestKey:randomUUID()})).status,409);
  }finally{await f.close();}
});

test('legacy reservations are not retroactively assigned commissions; review prevents commission release',async()=>{
  const f=await fixture();try{
    const r=await f.call('/api/reservations','POST',f.payload(),false),id=r.data.guestToken.split('.')[0];
    f.app.db.prepare('DELETE FROM reservation_commissions WHERE reservation_id=?').run(id);
    let d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.legacyReservations,1);assert.equal(d.allocations.length,0);
    const next=await f.call('/api/reservations','POST',f.payload('','2030-07-05','2030-07-07'),false),nextId=next.data.guestToken.split('.')[0];await acceptTestContract(f.base,next.data);
    await f.call(`/api/owner/reservations/${nextId}`,'PATCH',{status:'confirmed'});
    await f.call(`/api/owner/reservations/${nextId}/payments`,'POST',{type:'payment',amount:115000,method:'pix',occurred_on:today(),requestKey:randomUUID()});
    f.app.db.prepare("INSERT INTO checkout_orders(id,reservation_id,amount,status,mode,expires_at,created_at,review) VALUES(?,?,?,'review','sandbox',?,?,?)").run(randomUUID(),nextId,115000,new Date().toISOString(),new Date().toISOString(),'Conferencia de teste');
    d=(await f.call('/api/owner')).data.partnerships;assert.equal(d.summary.platformEarned,0);assert.equal(d.allocations[0].review,true);
  }finally{await f.close();}
});
