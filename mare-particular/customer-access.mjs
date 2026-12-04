import {randomBytes,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {AppError} from './domain.mjs';
const digest=v=>createHash('sha256').update(v).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
const hash=(password,salt)=>scryptSync(password,salt,64).toString('hex');
export function createCustomerAccess({db,guestAccess,transaction}){
  db.exec(`CREATE TABLE IF NOT EXISTS customer_access(reservation_id TEXT PRIMARY KEY REFERENCES reservations(id),salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS customer_sessions(token_hash TEXT PRIMARY KEY,reservation_id TEXT NOT NULL REFERENCES customer_access(reservation_id),expires_at INTEGER NOT NULL);`);
  const dummySalt=token(),dummyHash=hash(token(),dummySalt);
  const configured=id=>Boolean(db.prepare('SELECT reservation_id FROM customer_access WHERE reservation_id=?').get(id));
  function issue(id){const value=token();db.prepare('DELETE FROM customer_sessions WHERE expires_at<?').run(Date.now());db.prepare('INSERT INTO customer_sessions VALUES(?,?,?)').run(digest(value),id,Date.now()+28800000);return value;}
  function register(input){
    const r=guestAccess.read(input.token);
    if(typeof input.password!=='string'||input.password.length<12||input.password.length>128)throw new AppError('Crie uma senha de 12 a 128 caracteres.');
    return transaction(()=>{
      if(configured(r.id))throw new AppError('Esta reserva já possui senha. Entre com o código da reserva e a senha criada.',409);
      const salt=token();db.prepare('INSERT INTO customer_access VALUES(?,?,?,?)').run(r.id,salt,hash(input.password,salt),new Date().toISOString());
      return {token:issue(r.id),code:r.code};
    });
  }
  function login(input){
    const code=String(input.code||'').trim().toUpperCase().slice(0,40);
    const r=db.prepare('SELECT r.id,r.code,c.salt,c.password_hash FROM reservations r JOIN customer_access c ON c.reservation_id=r.id WHERE r.code=?').get(code);
    const supplied=hash(String(input.password||'').slice(0,128),r?.salt||dummySalt);
    if(!r||typeof input.password!=='string'||input.password.length>128||!timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(r?.password_hash||dummyHash,'hex')))throw new AppError('Código da reserva ou senha incorretos.',401);
    return {token:issue(r.id),code:r.code};
  }
  const readToken=req=>(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('ap_guest='))?.slice(9)||'';
  function session(req){const value=readToken(req);if(!/^[A-Za-z0-9_-]{43}$/.test(value))return null;return db.prepare('SELECT r.* FROM customer_sessions s JOIN reservations r ON r.id=s.reservation_id WHERE s.token_hash=? AND s.expires_at>?').get(digest(value),Date.now())||null;}
  function logout(req){const value=readToken(req);if(value)db.prepare('DELETE FROM customer_sessions WHERE token_hash=?').run(digest(value));}
  return {configured,register,login,session,logout};
}
