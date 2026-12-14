(function () {
  var dataNode = document.getElementById('icom-site-data');
  var siteData = dataNode && dataNode.textContent ? JSON.parse(dataNode.textContent) : {};
  var WA = siteData.whatsapp || '17543493532';

  function waUrl(text) {
    return 'https://wa.me/' + WA + '?text=' + encodeURIComponent(text);
  }
  function track(src, extra) {
    window.dataLayer = window.dataLayer || [];
    var ev = { event: 'whatsapp_click', wa_source: src };
    for (var k in extra) ev[k] = extra[k];
    window.dataLayer.push(ev);
    if (src === 'formulario' && window.IcomAnalytics) {
      var selected = document.getElementById('f-carro').selectedOptions;
      window.IcomAnalytics.click('whatsapp', selected && selected[0] ? selected[0].getAttribute('data-car-id') || '' : '');
    }
  }
  function fmt(iso) {
    if (!iso) return '';
    var p = iso.split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }

  // Plain WhatsApp links: prefill a message (car-specific when set).
  document.querySelectorAll('.js-wa').forEach(function (a) {
    var carro = a.getAttribute('data-carro');
    var msg = carro
      ? 'Olá! Vi o ' + carro + ' no site e quero saber a disponibilidade.'
      : 'Olá, Icom Orlando! Vim pelo site e quero alugar um carro.';
    a.href = waUrl(msg);
    a.addEventListener('click', function () {
      track(a.getAttribute('data-wa-src') || 'link', carro ? { carro: carro } : {});
    });
  });

  // Dates: no past dates; return >= arrival.
  var today = new Date();
  today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  var todayIso = today.toISOString().slice(0, 10);
  var ch = document.getElementById('f-chegada');
  var rt = document.getElementById('f-retorno');
  ch.min = todayIso; rt.min = todayIso;
  ch.addEventListener('change', function () {
    rt.min = ch.value || todayIso;
    if (rt.value && rt.value < ch.value) rt.value = '';
  });

  // Horários de 30 em 30 minutos.
  document.querySelectorAll('.js-hours').forEach(function (sel) {
    for (var m = 0; m < 24 * 60; m += 30) {
      var hh = ('0' + Math.floor(m / 60)).slice(-2), mm = ('0' + (m % 60)).slice(-2);
      var o = document.createElement('option');
      o.value = o.textContent = hh + ':' + mm;
      sel.appendChild(o);
    }
  });
  var hch = document.getElementById('f-hchegada');
  var hrt = document.getElementById('f-hretorno');

  var form = document.getElementById('reservar');
  var err = document.getElementById('form-err');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var fields = ['f-chegada', 'f-hchegada', 'f-retorno', 'f-hretorno', 'f-local', 'f-carro'];
    var bad = false;
    fields.forEach(function (id) {
      var el = document.getElementById(id);
      var ok = !!el.value;
      el.parentNode.classList.toggle('invalid', !ok);
      if (!ok) bad = true;
    });
    if (bad) {
      err.textContent = 'Preencha os dias, os horários, o local e o carro.';
      err.classList.add('show');
      return;
    }
    if (ch.value < todayIso || rt.value < todayIso) {
      err.textContent = 'Escolha uma data de chegada a partir de hoje.';
      err.classList.add('show');
      ch.parentNode.classList.add('invalid');
      return;
    }
    if (rt.value + ' ' + hrt.value <= ch.value + ' ' + hch.value) {
      rt.parentNode.classList.add('invalid');
      err.textContent = 'O retorno precisa ser depois da chegada.';
      err.classList.add('show');
      return;
    }
    err.classList.remove('show');

    var local = document.getElementById('f-local').value;
    var carro = document.getElementById('f-carro').value;
    var msg =
      'Olá, Icom Orlando! Quero alugar um carro.\n\n' +
      '📅 Chegada: ' + fmt(ch.value) + ' às ' + hch.value + '\n' +
      '📅 Retorno: ' + fmt(rt.value) + ' às ' + hrt.value + '\n' +
      '📍 Retirada: ' + local + '\n' +
      '🚗 Carro: ' + carro;

    track('formulario', { carro: carro, local: local });
    window.open(waUrl(msg), '_blank', 'noopener');
  });

  // Carousels (frota e avaliações): setas + autoplay; pausa no hover/toque/foco; desligado com reduced motion.
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('.carousel').forEach(function (box) {
    var rail = box.querySelector('.track');
    if (!rail) return;
    var step = function () {
      var item = rail.firstElementChild;
      var gap = parseFloat(getComputedStyle(rail).columnGap) || 22;
      return item ? item.getBoundingClientRect().width + gap : rail.clientWidth;
    };
    var atEnd = function () { return rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 8; };
    var go = function (dir) {
      if (dir > 0 && atEnd()) rail.scrollTo({ left: 0 });
      else if (dir < 0 && rail.scrollLeft <= 8) rail.scrollTo({ left: rail.scrollWidth });
      else rail.scrollBy({ left: dir * step() });
    };
    var timer = null, resume = null;
    var start = function () { if (!reduceMotion && !timer && rail.scrollWidth > rail.clientWidth + 8) timer = setInterval(function () { go(1); }, 4000); };
    var stop = function () { clearInterval(timer); timer = null; };
    var pause = function () { stop(); clearTimeout(resume); resume = setTimeout(start, 6000); };

    var prev = box.querySelector('.car-nav.prev'), next = box.querySelector('.car-nav.next');
    if (prev) prev.addEventListener('click', function () { go(-1); pause(); });
    if (next) next.addEventListener('click', function () { go(1); pause(); });
    rail.addEventListener('mouseenter', stop);
    rail.addEventListener('mouseleave', start);
    rail.addEventListener('touchstart', pause, { passive: true });
    rail.addEventListener('focusin', stop);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { es[0].isIntersecting ? start() : stop(); }).observe(rail);
    } else { start(); }
  });
  form.querySelectorAll('input, select').forEach(function (el) {
    el.addEventListener('change', function () { el.parentNode.classList.remove('invalid'); });
  });
})();
