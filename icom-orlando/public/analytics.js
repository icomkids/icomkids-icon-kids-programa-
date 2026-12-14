(function(){
  if(!['/','/index.html','/avaliacoes/','/avaliacoes/index.html'].includes(location.pathname)) return;
  var page=location.pathname.includes('avaliacoes')?'/avaliacoes/':'/';
  function send(kind,target,car){
    var id=crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    fetch('/api/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:id,kind:kind,target:target,page:page,car:car||''}),credentials:'same-origin',keepalive:true}).catch(function(){});
  }
  window.IcomAnalytics={click:function(target,car){send('click',target,car);}};
  send('page_view','page');
  document.addEventListener('click',function(event){
    var el=event.target.closest('a,button,summary'); if(!el)return;
    if(el.tagName==='BUTTON'&&el.type==='submit')return;
    var href=el.getAttribute('href')||'', target='other';
    if(href.includes('wa.me/')||href.includes('api.whatsapp.com/'))target='whatsapp';
    else if(href.includes('instagram.com/'))target='instagram';
    else if(el.tagName==='SUMMARY')target='faq';
    else if(el.classList.contains('car-nav'))target='carousel';
    else if(href)target='navigation';
    send('click',target,el.getAttribute('data-car-id')||'');
  });
})();
