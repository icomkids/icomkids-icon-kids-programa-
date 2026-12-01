import {randomUUID} from 'node:crypto';
import {AppError,date,today} from './domain.mjs';
import {paymentState} from './admin-domain.mjs';

const roundRatio=(amount,numerator,denominator)=>Number((BigInt(amount)*BigInt(numerator)+BigInt(denominator)/2n)/BigInt(denominator));
export function commissionAmounts(base,platformRate,influencerRate){
  if(![base,platformRate,influencerRate].every(Number.isSafeInteger)||base<0||platformRate<0||influencerRate<0||platformRate+influencerRate>10000)throw new AppError('Configuração de comissão inválida.');
  const platform=roundRatio(base,platformRate,10000),influencer=Math.min(base-platform,roundRatio(base,influencerRate,10000));
  return {platform,influencer,owner:base-platform-influencer};
}
function rate(value){if(!Number.isSafeInteger(value)||value<0||value>10000)throw new AppError('Informe uma comissão entre 0% e 100%, com até duas casas decimais.');return value;}
export const normalizeReferral=value=>String(value||'').trim().toLowerCase();
const validCode=value=>/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(value);

export function createPartnerships({db,transaction,audit}){
  db.exec(`CREATE TABLE IF NOT EXISTS commission_settings(id INTEGER PRIMARY KEY CHECK(id=1),platform_rate INTEGER NOT NULL,influencer_rate INTEGER NOT NULL,base TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS influencers(id TEXT PRIMARY KEY,name TEXT NOT NULL,code TEXT UNIQUE NOT NULL,instagram TEXT NOT NULL,email TEXT NOT NULL,phone TEXT NOT NULL,notes TEXT NOT NULL,active INTEGER NOT NULL,rate_override INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reservation_commissions(reservation_id TEXT PRIMARY KEY REFERENCES reservations(id),influencer_id TEXT REFERENCES influencers(id),influencer_name TEXT,referral_code TEXT,platform_rate INTEGER NOT NULL,influencer_rate INTEGER NOT NULL,base TEXT NOT NULL,base_amount INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS commission_payouts(id TEXT PRIMARY KEY,reservation_id TEXT NOT NULL REFERENCES reservation_commissions(reservation_id),beneficiary TEXT NOT NULL CHECK(beneficiary IN ('platform','influencer')),amount INTEGER NOT NULL CHECK(amount>0),paid_on TEXT NOT NULL,reference TEXT NOT NULL,note TEXT NOT NULL,request_key TEXT UNIQUE NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS commission_partner ON reservation_commissions(influencer_id);
    CREATE INDEX IF NOT EXISTS commission_payout_reservation ON commission_payouts(reservation_id);`);
  db.prepare("INSERT OR IGNORE INTO commission_settings VALUES(1,600,1000,'lodging',?)").run(new Date().toISOString());
  const settings=()=>db.prepare('SELECT platform_rate,influencer_rate,base,updated_at FROM commission_settings WHERE id=1').get();
  const partners=()=>db.prepare('SELECT * FROM influencers ORDER BY active DESC,name COLLATE NOCASE').all();
  const payouts=()=>db.prepare('SELECT * FROM commission_payouts ORDER BY paid_on DESC,created_at DESC').all();
  function referral(code){code=normalizeReferral(code);if(!code)return null;if(!validCode(code))throw new AppError('Código de indicação inválido.');const partner=db.prepare('SELECT * FROM influencers WHERE code=? AND active=1').get(code);if(!partner)throw new AppError('Este código de indicação não está disponível. Confira o código ou retire a indicação para continuar.',400);return partner;}
  function saveSettings(input){return transaction(()=>{
    const platform=rate(input.platform_rate),influencer=rate(input.influencer_rate);
    if(platform+influencer>10000||partners().some(p=>p.rate_override!==null&&platform+p.rate_override>10000))throw new AppError('A soma das comissões do sistema e da influenciadora não pode superar 100%. Confira também as taxas individuais.');
    if(!['lodging','total'].includes(input.base))throw new AppError('Escolha a base de cálculo das comissões.');
    db.prepare('UPDATE commission_settings SET platform_rate=?,influencer_rate=?,base=?,updated_at=? WHERE id=1').run(platform,influencer,input.base,new Date().toISOString());audit('commission.settings_updated');return settings();
  });}
  function savePartner(input,id){return transaction(()=>{
    const previous=id?db.prepare('SELECT * FROM influencers WHERE id=?').get(id):null;if(id&&!previous)throw new AppError('Parceria não encontrada.',404);
    const name=String(input.name||'').trim(),code=previous?.code||normalizeReferral(input.code),instagram=String(input.instagram||'').trim(),email=String(input.email||'').trim(),phone=String(input.phone||'').trim(),notes=String(input.notes||'').trim();
    if(name.length<2||name.length>120)throw new AppError('Informe o nome de divulgação (2 a 120 caracteres).');
    if(!validCode(code))throw new AppError('Use um código com 3 a 40 letras sem acento, números ou hífen.');
    if(previous&&input.code&&normalizeReferral(input.code)!==previous.code)throw new AppError('O código de uma parceria não pode ser alterado.');
    if(instagram&&!/^@?[A-Za-z0-9._]{1,30}$/.test(instagram))throw new AppError('Informe o @ do Instagram, sem o endereço do site.');
    if(email&&(email.length>200||!/^\S+@\S+\.\S+$/.test(email)))throw new AppError('Informe um e-mail válido.');
    if(phone&&(phone.length>30||phone.replace(/\D/g,'').length<10))throw new AppError('Informe um telefone com DDD.');
    if(notes.length>1000)throw new AppError('As observações devem ter até 1.000 caracteres.');
    if(typeof input.active!=='boolean')throw new AppError('Informe se a parceria está ativa.');
    const override=input.rate_override===null||input.rate_override===undefined?null:rate(input.rate_override);
    if(settings().platform_rate+(override??settings().influencer_rate)>10000)throw new AppError('A soma das comissões não pode superar 100%.');
    if(db.prepare('SELECT id FROM influencers WHERE code=? AND id<>?').get(code,id||''))throw new AppError('Esse código já pertence a outra parceria.',409);
    if(!id&&partners().length>=500)throw new AppError('O limite de 500 parcerias foi atingido.');
    const key=id||randomUUID(),now=new Date().toISOString();
    if(id)db.prepare('UPDATE influencers SET name=?,instagram=?,email=?,phone=?,notes=?,active=?,rate_override=?,updated_at=? WHERE id=?').run(name,instagram,email,phone,notes,input.active?1:0,override,now,id);
    else db.prepare('INSERT INTO influencers VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(key,name,code,instagram,email,phone,notes,input.active?1:0,override,now,now);
    audit(id?'influencer.updated':'influencer.created',key);return db.prepare('SELECT * FROM influencers WHERE id=?').get(key);
  });}
  // Called inside the reservation transaction; attribution and rates are immutable afterwards.
  function capture(reservation,code){const config=settings(),partner=referral(code);db.prepare('INSERT INTO reservation_commissions VALUES(?,?,?,?,?,?,?,?,?)').run(reservation.id,partner?.id||null,partner?.name||null,partner?.code||null,config.platform_rate,partner?(partner.rate_override??config.influencer_rate):0,config.base,config.base==='lodging'?reservation.subtotal:reservation.total,new Date().toISOString());}
  function allocation(r,snapshot,entries,paidRows,reviews){
    const p=paymentState(r,entries),expected=commissionAmounts(snapshot.base_amount,snapshot.platform_rate,snapshot.influencer_rate);
    const active=['pending','confirmed'].includes(r.status),review=reviews.has(r.id);
    const receivedBase=r.status==='confirmed'&&!review?roundRatio(snapshot.base_amount,Math.min(Math.max(p.net,0),r.total),r.total):0;
    const earned=commissionAmounts(receivedBase,snapshot.platform_rate,snapshot.influencer_rate);
    const platformPaid=paidRows.filter(e=>e.reservation_id===r.id&&e.beneficiary==='platform').reduce((s,e)=>s+e.amount,0),influencerPaid=paidRows.filter(e=>e.reservation_id===r.id&&e.beneficiary==='influencer').reduce((s,e)=>s+e.amount,0);
    return {reservation_id:r.id,code:r.code,checkin:r.checkin,checkout:r.checkout,status:r.status,total:r.total,subtotal:r.subtotal,cleaning:r.cleaning,...snapshot,expected:active?expected:{platform:0,influencer:0,owner:0},earned,received_base:receivedBase,payment_net:p.net,platform_paid:platformPaid,influencer_paid:influencerPaid,platform_due:Math.max(0,earned.platform-platformPaid),influencer_due:Math.max(0,earned.influencer-influencerPaid),platform_adjustment:Math.max(0,platformPaid-earned.platform),influencer_adjustment:Math.max(0,influencerPaid-earned.influencer),owner_expected:active?r.total-expected.platform-expected.influencer:0,owner_received:r.status==='confirmed'&&!review?Math.min(Math.max(p.net,0),r.total)-earned.platform-earned.influencer:0,review};
  }
  function view(reservations,entries,reviewRows=[]){
    const snapshots=db.prepare('SELECT * FROM reservation_commissions').all(),paidRows=payouts(),reviews=new Set(reviewRows.map(r=>r.reservation_id)),byId=new Map(reservations.map(r=>[r.id,r]));
    const allocations=snapshots.filter(s=>byId.has(s.reservation_id)).map(s=>allocation(byId.get(s.reservation_id),s,entries,paidRows,reviews)).sort((a,b)=>b.checkin.localeCompare(a.checkin));
    const sum=(rows,key)=>rows.reduce((s,r)=>s+(r[key]||0),0);
    const partnerRows=partners().map(p=>{const rows=allocations.filter(r=>r.influencer_id===p.id);return {...p,active:Boolean(p.active),effective_rate:p.rate_override??settings().influencer_rate,reservations:rows.length,confirmed:rows.filter(r=>r.status==='confirmed').length,expected:rows.reduce((s,r)=>s+r.expected.influencer,0),earned:rows.reduce((s,r)=>s+r.earned.influencer,0),paid:sum(rows,'influencer_paid'),due:sum(rows,'influencer_due'),adjustment:sum(rows,'influencer_adjustment')};});
    return {settings:settings(),influencers:partnerRows,allocations,payouts:paidRows,legacyReservations:reservations.filter(r=>!snapshots.some(s=>s.reservation_id===r.id)).length,summary:{partners:partnerRows.length,activePartners:partnerRows.filter(p=>p.active).length,indicated:allocations.filter(r=>r.influencer_id&&['pending','confirmed'].includes(r.status)).length,platformExpected:allocations.reduce((s,r)=>s+r.expected.platform,0),influencerExpected:allocations.reduce((s,r)=>s+r.expected.influencer,0),platformEarned:allocations.reduce((s,r)=>s+r.earned.platform,0),influencerEarned:allocations.reduce((s,r)=>s+r.earned.influencer,0),platformPaid:sum(allocations,'platform_paid'),influencerPaid:sum(allocations,'influencer_paid'),platformDue:sum(allocations,'platform_due'),influencerDue:sum(allocations,'influencer_due'),adjustment:sum(allocations,'platform_adjustment')+sum(allocations,'influencer_adjustment'),ownerExpected:sum(allocations,'owner_expected'),ownerReceived:sum(allocations,'owner_received')}};
  }
  function payout(input){return transaction(()=>{
    if(!['platform','influencer'].includes(input.beneficiary))throw new AppError('Escolha o destinatário do repasse.');
    if(!Number.isSafeInteger(input.amount)||input.amount<1)throw new AppError('Informe um valor de repasse válido em centavos.');
    date(input.paid_on);if(input.paid_on>today())throw new AppError('Registre somente repasses já realizados.');
    const reference=String(input.reference||'').trim(),note=String(input.note||'').trim();if(reference.length>150||note.length>500)throw new AppError('A referência ou observação está muito longa.');
    if(typeof input.requestKey!=='string'||!/^[a-zA-Z0-9-]{16,100}$/.test(input.requestKey))throw new AppError('Atualize o formulário e tente novamente.');
    const prior=db.prepare('SELECT * FROM commission_payouts WHERE request_key=?').get(input.requestKey);
    if(prior){if(prior.reservation_id!==input.reservation_id||prior.beneficiary!==input.beneficiary||prior.amount!==input.amount||prior.paid_on!==input.paid_on||prior.reference!==reference||prior.note!==note)throw new AppError('Este registro já foi utilizado em outro repasse.',409);return {id:prior.id};}
    const r=db.prepare('SELECT * FROM reservations WHERE id=?').get(input.reservation_id),snapshot=db.prepare('SELECT * FROM reservation_commissions WHERE reservation_id=?').get(input.reservation_id);
    if(!r||!snapshot)throw new AppError('Reserva com comissão não encontrada.',404);
    const review=new Set(db.prepare("SELECT reservation_id FROM checkout_orders WHERE status='review'").all().map(x=>x.reservation_id));
    const entries=db.prepare('SELECT * FROM payment_entries WHERE reservation_id=?').all(r.id),paidRows=payouts();
    const a=allocation(r,snapshot,entries,paidRows,review),historical=allocation(r,snapshot,entries.filter(e=>e.occurred_on<=input.paid_on),paidRows.filter(e=>e.paid_on<=input.paid_on),review);
    const due=input.beneficiary==='platform'?Math.min(a.platform_due,historical.platform_due):Math.min(a.influencer_due,historical.influencer_due);
    if(input.amount>due)throw new AppError('O repasse supera a comissão confirmada disponível na data informada.',409);
    const id=randomUUID();db.prepare('INSERT INTO commission_payouts VALUES(?,?,?,?,?,?,?,?,?)').run(id,r.id,input.beneficiary,input.amount,input.paid_on,reference,note,input.requestKey,new Date().toISOString());audit('commission.payout_recorded',r.id);return {id};
  });}
  const capturedCode=id=>db.prepare('SELECT referral_code FROM reservation_commissions WHERE reservation_id=?').get(id)?.referral_code||'';
  return {settings,saveSettings,savePartner,referral,capture,capturedCode,view,payout};
}
