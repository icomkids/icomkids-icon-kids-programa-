import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { server } from '../server.mjs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const app = await readFile(path.join(root, 'app.js'), 'utf8');
function setupForm() {
  const fields = {};
  const opened = [];
  const make = () => ({
    value: '', textContent: '', min: '', handlers: {},
    classList: { add() {}, remove() {}, toggle() {} },
    parentNode: { classList: { add() {}, remove() {}, toggle() {} } },
    addEventListener(event, callback) { this.handlers[event] = callback; },
    querySelectorAll() { return []; },
  });
  ['f-chegada', 'f-hchegada', 'f-retorno', 'f-hretorno', 'f-local', 'f-carro', 'form-err', 'reservar'].forEach(id => fields[id] = make());
  const document = { getElementById: id => fields[id], querySelectorAll: () => [] };
  const window = { matchMedia: () => ({ matches: true }), open: (...args) => opened.push(args) };
  vm.runInNewContext(app, { document, window, Date, encodeURIComponent });
  const future = new Date(); future.setDate(future.getDate() + 10);
  const later = new Date(future); later.setDate(later.getDate() + 3);
  const localIso = date => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  fields['f-chegada'].value = localIso(future);
  fields['f-retorno'].value = localIso(later);
  fields['f-hchegada'].value = '10:30';
  fields['f-hretorno'].value = '14:00';
  fields['f-local'].value = 'Aeroporto de Orlando (MCO)';
  fields['f-carro'].value = 'Kia Sorento';
  const submit = () => fields.reservar.handlers.submit({ preventDefault() {} });
  return { fields, opened, submit };
}

test('reservation opens the supplied WhatsApp number with the selected dates, car and airport', () => {
  const { fields, opened, submit } = setupForm(); submit();
  assert.equal(opened.length, 1);
  const url = new URL(opened[0][0]);
  assert.equal(url.origin, 'https://wa.me');
  assert.equal(url.pathname, '/17543493532');
  const message = url.searchParams.get('text');
  assert.match(message, /Olá, Icom Orlando!/);
  assert.match(message, /Kia Sorento/);
  assert.match(message, /Aeroporto de Orlando \(MCO\)/);
  assert.match(message, /10:30/);
  assert.equal(opened[0][2], 'noopener');
  assert.ok(message.includes(fields['f-retorno'].value.split('-').reverse().join('/')));
});
test('incomplete form does not open WhatsApp', () => {
  const { fields, opened, submit } = setupForm(); fields['f-carro'].value = ''; submit();
  assert.equal(opened.length, 0); assert.match(fields['form-err'].textContent, /Preencha/);
});
test('return before arrival, including an earlier time on the same day, is rejected', () => {
  const { fields, opened, submit } = setupForm();
  fields['f-retorno'].value = fields['f-chegada'].value;
  fields['f-hretorno'].value = '09:00'; submit();
  assert.equal(opened.length, 0); assert.match(fields['form-err'].textContent, /retorno precisa ser depois/);
});
test('past arrival dates are rejected on submission', () => {
  const { fields, opened, submit } = setupForm(); fields['f-chegada'].value = '2020-01-01'; submit();
  assert.equal(opened.length, 0); assert.match(fields['form-err'].textContent, /a partir de hoje/);
});
test('both pages reference local assets and the Icom brand without the old contacts or trackers', async () => {
  for (const route of ['index.html', 'avaliacoes/index.html']) {
    const html = await readFile(path.join(root, route), 'utf8');
    assert.match(html, /Icom Orlando/);
    assert.doesNotMatch(html, /rent\s*car\s*orlando|17868121244|786\) 812|cloudflareinsights|load\.stape|GTM-/i);
    assert.match(html, /17543493532/);
    for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']|url\(["']?([^\s)"']+)/g)) {
      const resource = match[1] || match[2];
      if (/^(https?:|data:|#)/.test(resource) || !/\.[a-z0-9]+(?:\?|$)/i.test(resource)) continue;
      const dest = path.resolve(path.dirname(path.join(root, route)), resource.split('?')[0]);
      assert.ok((await stat(dest)).isFile(), `Missing: ${resource}`);
    }
  }
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /instagram\.com\/icomorlando\//);
  assert.match(html, /\+1 \(754\) 349-3532/);
  assert.match(html, /operação parceira/);
  assert.doesNotMatch(app, /17868121244/);
  const reviews = JSON.parse(await readFile(path.join(root, 'avaliacoes/reviews.json'), 'utf8'));
  assert.ok(reviews.reviews.length > 30);
  for (const review of reviews.reviews) {
    if (review.thumb) assert.ok((await stat(path.join(root, 'avaliacoes', review.thumb))).isFile());
  }
});
test('HTTP serves both pages, JSON and images, rejects writes and private paths', async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const route of ['/', '/avaliacoes/', '/avaliacoes/reviews.json', '/assets/logo-icom-orlando.png', '/assets/frota/escalade.jpg', '/healthz']) {
      const r = await fetch(base + route); assert.equal(r.status, 200, route); await r.arrayBuffer();
    }
    assert.equal((await fetch(base + '/.env')).status, 404);
    assert.equal((await fetch(base + '/missing')).status, 404);
    assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405);
    const head = await fetch(base + '/', { method: 'HEAD' });
    assert.equal(head.status, 200); assert.equal(await head.text(), '');
    const redirect = await fetch(base + '/avaliacoes', { redirect: 'manual' });
    assert.equal(redirect.status, 308); assert.equal(redirect.headers.get('location'), '/avaliacoes/');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
