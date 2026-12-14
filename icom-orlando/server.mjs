import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat, readFile } from 'node:fs/promises';
import { createAdmin } from './lib/admin.mjs';

const publicDir = path.resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };
export function createServer(options={}) {
const admin=createAdmin({...options,baseDir:fileURLToPath(new URL('./',import.meta.url))});
const server = http.createServer(async (req, res) => {
  let url, pathname;
  try { url=new URL(req.url,'http://localhost'); pathname=decodeURIComponent(url.pathname); }
  catch { res.writeHead(400); res.end('Bad request'); return; }
  if(await admin.api(req,res,pathname,url)) return;
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return;
  }
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(req.method === 'HEAD' ? '' : '{"status":"ok"}'); return;
  }
  const segments = pathname.split(/[\\/]/);
  if (segments.some(s => s.startsWith('.')) || pathname.includes('\0')) { res.writeHead(404); res.end('Not found'); return; }
  let target = path.resolve(publicDir, '.' + pathname);
  if (target !== publicDir && !target.startsWith(publicDir + path.sep)) { res.writeHead(404); res.end('Not found'); return; }
  try {
    if(pathname.startsWith('/uploads/')) {
      const photo=await admin.upload(pathname);
      if(!photo) { res.writeHead(404); res.end('Não encontrado.'); return; }
      res.writeHead(200,{'Content-Type':mime[path.extname(pathname)],'Content-Length':photo.length,'X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=86400'});
      res.end(req.method==='HEAD'?undefined:photo); return;
    }
    if(pathname==='/admin'||pathname==='/admin/') target=path.join(publicDir,'admin/index.html');
    const info = await stat(target);
    if (info.isDirectory()) {
      if (!pathname.endsWith('/')) { res.writeHead(308, { Location: pathname + '/' }); res.end(); return; }
      target = path.join(target, 'index.html');
    }
    let body = await readFile(target);
    if(['/', '/index.html', '/avaliacoes/', '/avaliacoes/index.html'].includes(pathname)) body=Buffer.from(admin.render(body.toString('utf8')));
    const type = mime[path.extname(target).toLowerCase()] || 'application/octet-stream';
    if(pathname==='/admin'||pathname.startsWith('/admin/')) {
      res.setHeader('X-Robots-Tag','noindex, nofollow');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': body.length,
      'Cache-Control': /\.(html|js|css|json)$/.test(target) ? 'no-store' : 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Página não encontrada.'); }
});
server.on('close',()=>admin.close());
return server;
}
export const server=createServer();
export function start() {
  const port = Number(process.env.PORT || 4173);
  server.listen(port, '0.0.0.0', () => console.log(`Icom Orlando: http://localhost:${port}`));
  process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start();
