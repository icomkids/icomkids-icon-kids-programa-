import {mkdirSync,chownSync} from 'node:fs';
import path from 'node:path';
// A newly attached Docker volume may be owned by root. Prepare only this app's
// data directories, then run the web process as the unprivileged Node user.
if(process.getuid?.()===0) {
  const dataDir=path.resolve(process.env.DATA_DIR||'/app/data');
  mkdirSync(path.join(dataDir,'uploads'),{recursive:true,mode:0o700});
  chownSync(dataDir,1000,1000);chownSync(path.join(dataDir,'uploads'),1000,1000);
  process.setgroups([]);process.setgid(1000);process.setuid(1000);
}
const {start}=await import('./server.mjs');
start();
