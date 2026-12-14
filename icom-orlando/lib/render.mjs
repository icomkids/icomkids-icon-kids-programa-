export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function renderPage(html, settings) {
  const cars = settings.cars.filter(c => c.enabled);
  const cards = cars.map(c => `<article class="car"><div class="car-media"><span class="badge">${escapeHtml(c.badge)}</span><img src="${escapeHtml(c.photo)}" alt="${escapeHtml(c.name)}" loading="lazy"><div class="ph"><svg><use href="#i-car"/></svg><span>Foto em breve</span></div></div><div class="car-body"><span class="type">${escapeHtml(c.category)}</span><h3>${escapeHtml(c.name)}</h3><p>${escapeHtml(c.description)}</p><ul class="specs">${c.specs.map(s=>`<li>${escapeHtml(s)}</li>`).join('')}</ul><a class="btn btn-blue js-wa" data-wa-src="frota" data-car-id="${escapeHtml(c.id)}" data-carro="${escapeHtml(c.name)}" href="https://wa.me/${settings.whatsapp}" target="_blank" rel="noopener">Quero este</a></div></article>`).join('\n');
  html = html.replace(/<!-- FLEET:START -->[\s\S]*?<!-- FLEET:END -->/, `<!-- FLEET:START -->${cards || '<p>Consulte nossa equipe para conhecer os carros disponíveis.</p>'}<!-- FLEET:END -->`);
  html = html.replace(/(<select[^>]*id="f-carro"[^>]*>)[\s\S]*?(<\/select>)/, (_, start, end) => start + '<option value="" selected disabled>Selecione</option>' + cars.map(c=>`<option data-car-id="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('') + '<option>Ainda não sei, quero ajuda pra escolher</option>' + end);
  html = html.replaceAll('17543493532', settings.whatsapp);
  const phone = settings.whatsapp.startsWith('1') && settings.whatsapp.length === 11 ? `+1 (${settings.whatsapp.slice(1,4)}) ${settings.whatsapp.slice(4,7)}-${settings.whatsapp.slice(7)}` : '+' + settings.whatsapp;
  html = html.replaceAll('+1 (754) 349-3532', phone);
  const data = JSON.stringify({whatsapp: settings.whatsapp}).replaceAll('<', '\\u003c');
  return html.replace('</body>', `<script id="icom-site-data" type="application/json">${data}</script><script src="/analytics.js" defer></script></body>`);
}
