import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function acceptTestContract(base,result){
  const call=async(path,body)=>{const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:result.guestToken,...body})});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;};
  let d=await call('/api/booking/contract',{});if(d.acceptance)return d;
  d=await call('/api/booking/contract/prepare',{cpf:'52998224725',rg:'RG-TESTE-123',address:'Rua Fictícia, 123, Centro, Cidade Teste - SP, 00000-000'});
  return call('/api/booking/contract/accept',{accepted:true,documentId:d.document.id,hash:d.document.hash,signerName:d.guestName,requestKey:randomUUID()});
}
