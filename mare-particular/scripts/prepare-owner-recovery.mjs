// Authorized operator only: run in the app console with a locally generated token hash.
// Never accepts, generates or prints an administrator password.
import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {prepareOwnerRecovery} from '../auth.mjs';
const [flag,tokenHash]=process.argv.slice(2);
if(flag!=='--token-hash'||!tokenHash)throw new Error('Uso: node scripts/prepare-owner-recovery.mjs --token-hash SHA256');
const db=new DatabaseSync(resolve(process.env.DATA_DIR||'./data','mare.sqlite'));
try{db.exec('PRAGMA busy_timeout=5000');console.log(JSON.stringify({prepared:true,...prepareOwnerRecovery(db,tokenHash)}));}finally{db.close();}
