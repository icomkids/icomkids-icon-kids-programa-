(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  let csrf='', settings=null, draft=[], dirty=false, photo='', uploading=false;
  const activation=new URLSearchParams(location.hash.slice(1)).get('activate');
  if(location.hash)history.replaceState(null,'',location.pathname);
  const status=(message,type='success',id='save-status')=>{const n=$(id);n.textContent=message;n.className=type;};
  async function api(route,options={}) {
    const headers={...options.headers};
    if(options.body&&typeof options.body==='string')headers['Content-Type']='application/json';
    if(csrf)headers['X-CSRF-Token']=csrf;
    const response=await fetch('/api/admin/'+route,{...options,headers,credentials:'same-origin'});
    const result=await response.json();
    if(!response.ok){if(response.status===401&&route!=='login')showLogin();throw new Error(result.error||'Não foi possível concluir.');}
    return result;
  }
  async function busy(button,action,messageId='access-message') {
    button.disabled=true;
    try{await action();}catch(e){status(e.message,'error',messageId);}finally{button.disabled=false;}
  }
  function showLogin(){csrf='';$('dashboard').hidden=true;$('access').hidden=false;$('login-form').hidden=false;$('setup-form').hidden=true;$('recovery-panel').hidden=true;$('access-title').textContent='Bem-vindo de volta';$('access-subtitle').textContent='Digite sua senha para gerenciar o site.';}
  async function enter(result){csrf=result.csrf;$('login-form').reset();$('setup-form').reset();settings=await api('settings');draft=structuredClone(settings.cars);dirty=false;renderCars();$('whatsapp').value='+'+settings.whatsapp;$('access').hidden=true;$('dashboard').hidden=false;status('');}
  document.querySelectorAll('[data-reveal]').forEach(button=>button.addEventListener('click',()=>{const input=$(button.dataset.reveal),show=input.type==='password';input.type=show?'text':'password';button.setAttribute('aria-label',show?'Ocultar senha':'Mostrar senha');button.setAttribute('aria-pressed',String(show));}));
  $('login-form').addEventListener('submit',event=>{event.preventDefault();busy(event.submitter,async()=>enter(await api('login',{method:'POST',body:JSON.stringify({password:$('login-password').value})})));});
  $('setup-form').addEventListener('submit',event=>{event.preventDefault();busy(event.submitter,async()=>{if($('setup-password').value!==$('setup-confirm').value)throw new Error('As senhas precisam ser iguais.');await enter(await api('setup',{method:'POST',body:JSON.stringify({token:activation,code:$('setup-code').value,password:$('setup-password').value})}));});});
  $('setup-send-code').addEventListener('click',event=>busy(event.currentTarget,async()=>{await api('recovery',{method:'POST',body:'{}'});status('Código de ativação enviado. Confira o e-mail cadastrado.','success','access-message');}));
  $('forgot').addEventListener('click',()=>{$('login-form').hidden=true;$('recovery-panel').hidden=false;$('access-title').textContent='Recuperar senha';$('access-subtitle').textContent='Vamos ajudar você a voltar ao painel.';status('','success','access-message');});
  $('back-login').addEventListener('click',()=>{showLogin();status('','success','access-message');});
  $('send-code').addEventListener('click',event=>busy(event.currentTarget,async()=>{await api('recovery',{method:'POST',body:'{}'});$('reset-form').hidden=false;status('Código enviado. Confira seu e-mail. Ele expira em 10 minutos.','success','access-message');}));
  $('reset-form').addEventListener('submit',event=>{event.preventDefault();busy(event.submitter,async()=>{if($('reset-password').value!==$('reset-confirm').value)throw new Error('As senhas precisam ser iguais.');await api('reset',{method:'POST',body:JSON.stringify({code:$('recovery-code').value,password:$('reset-password').value})});$('reset-form').reset();showLogin();status('Senha atualizada. Entre com sua nova senha.','success','access-message');});});
  $('logout').addEventListener('click',event=>busy(event.currentTarget,async()=>{if(dirty&&!confirm('Sair sem salvar as alterações da frota?'))return;await api('logout',{method:'POST',body:'{}'});dirty=false;showLogin();},'save-status'));
  document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('selected',b===button));document.querySelectorAll('.tab-panel').forEach(p=>p.hidden=p.id!=='tab-'+button.dataset.tab);$('section-title').textContent=button.textContent;status('');window.scrollTo({top:0,behavior:'instant'});if(button.dataset.tab==='metrics')loadMetrics().catch(e=>status(e.message,'error'));}));
  function markDirty(){dirty=true;status('Alterações ainda não salvas.');}
  function renderCars(){
    const list=$('cars-list');list.replaceChildren();
    if(!draft.length){list.append(el('p','empty','Nenhum carro cadastrado. Adicione o primeiro carro.'));return;}
    draft.forEach((car,index)=>{
      const card=el('article','car-card'),img=el('img');img.src=car.photo;img.alt=car.name;img.loading='lazy';card.append(img);
      const b=el('div','car-card-body');b.append(el('span','badge'+(car.enabled?'':' off'),car.enabled?'Publicado':'Oculto'),el('h3','',car.name),el('p','',car.category));
      const actions=el('div','card-actions');
      const action=(label,fn,cls='')=>{const btn=el('button',cls,label);btn.type='button';btn.addEventListener('click',fn);actions.append(btn);return btn;};
      action('Editar',()=>editCar(car));
      const up=action('↑',()=>{[draft[index-1],draft[index]]=[draft[index],draft[index-1]];markDirty();renderCars();});up.disabled=index===0;up.setAttribute('aria-label','Mover '+car.name+' para cima');
      const down=action('↓',()=>{[draft[index+1],draft[index]]=[draft[index],draft[index+1]];markDirty();renderCars();});down.disabled=index===draft.length-1;down.setAttribute('aria-label','Mover '+car.name+' para baixo');
      action('Remover',()=>{if(confirm('Remover '+car.name+' da frota? A alteração só será publicada quando salvar.')){draft=draft.filter(c=>c.id!==car.id);markDirty();renderCars();}},'danger');
      b.append(actions);card.append(b);list.append(card);
    });
  }
  function editCar(car){
    $('car-form').reset();photo=car?.photo||'';$('car-id').value=car?.id||crypto.randomUUID();$('car-dialog-title').textContent=car?'Editar carro':'Adicionar carro';
    for(const field of ['name','category','badge','description'])$('car-'+field).value=car?.[field]||'';
    $('car-enabled').value=String(car?.enabled??true);$('car-specs').value=car?.specs.join('\n')||'';$('car-preview').hidden=!photo;if(photo)$('car-preview').src=photo;$('upload-status').textContent='JPG, PNG ou WebP. Até 5 MB.';status('','','car-message');$('car-dialog').showModal();
  }
  $('add-car').addEventListener('click',()=>{if(draft.length>=50){status('O limite é de 50 carros.','error');return;}editCar(null);});
  for(const id of ['close-car','cancel-car'])$(id).addEventListener('click',()=>{if(!uploading)$('car-dialog').close();});
  $('car-photo').addEventListener('change',async()=>{
    const file=$('car-photo').files[0];if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){status('Envie JPG, PNG ou WebP de até 5 MB.','error','car-message');return;}
    uploading=true;$('upload-status').textContent='Enviando foto…';
    try{const result=await api('upload',{method:'POST',body:file,headers:{'Content-Type':file.type}});photo=result.url;$('car-preview').src=photo;$('car-preview').hidden=false;$('upload-status').textContent='Foto enviada. Aplique ao carro e salve a frota.';status('','','car-message');}
    catch(e){status(e.message,'error','car-message');$('upload-status').textContent='Não foi possível enviar a foto.';}finally{uploading=false;}
  });
  $('car-form').addEventListener('submit',event=>{
    event.preventDefault();if(uploading){status('Aguarde o envio da foto.','error','car-message');return;}
    if(!photo){status('Escolha uma foto para o carro.','error','car-message');return;}
    const specs=$('car-specs').value.split('\n').map(s=>s.trim()).filter(Boolean);
    if(specs.length>6||specs.some(s=>s.length>70)){status('Use até 6 características, com no máximo 70 caracteres cada.','error','car-message');return;}
    const car={id:$('car-id').value,photo,specs,enabled:$('car-enabled').value==='true'};
    for(const field of ['name','category','badge','description'])car[field]=$('car-'+field).value.trim();
    const i=draft.findIndex(c=>c.id===car.id);if(i<0)draft.push(car);else draft[i]=car;markDirty();renderCars();$('car-dialog').close();
  });
  $('save-cars').addEventListener('click',event=>busy(event.currentTarget,async()=>{const result=await api('settings',{method:'PUT',body:JSON.stringify({...settings,cars:draft})});settings=result;draft=structuredClone(result.cars);dirty=false;status('Frota salva e publicada no site.');},'save-status'));
  $('whatsapp-form').addEventListener('submit',event=>{event.preventDefault();busy(event.submitter,async()=>{settings=await api('settings',{method:'PUT',body:JSON.stringify({...settings,whatsapp:$('whatsapp').value})});$('whatsapp').value='+'+settings.whatsapp;status('WhatsApp atualizado em toda a página.');},'save-status');});
  $('metrics-days').addEventListener('change',()=>loadMetrics().catch(e=>status(e.message,'error')));
  const number=new Intl.NumberFormat('pt-BR');
  async function loadMetrics(){
    const result=await api('metrics?days='+$('metrics-days').value);
    for(const key of ['views','visitors','clicks','whatsapp'])$('metric-'+key).textContent=number.format(result.totals[key]);
    const tbody=$('daily-table'),chart=$('daily-chart');tbody.replaceChildren();chart.replaceChildren();
    const max=Math.max(1,...result.daily.map(d=>d.views));
    for(const day of result.daily){const row=el('tr');for(const value of [day.day.split('-').reverse().join('/'),day.views,day.visitors,day.clicks])row.append(el('td','',typeof value==='number'?number.format(value):value));tbody.append(row);const bar=el('div','chart-column');bar.style.height=Math.max(3,day.views/max*100)+'%';bar.title=day.day+': '+day.views+' visualizações';bar.setAttribute('aria-label',bar.title);chart.append(bar);}
    if(!result.daily.length){chart.append(el('p','chart-empty','Os primeiros acessos aparecerão aqui.'));const row=el('tr'),cell=el('td','','Nenhum acesso neste período.');cell.colSpan=4;row.append(cell);tbody.append(row);}
    const names={whatsapp:'WhatsApp',instagram:'Instagram',navigation:'Navegação',faq:'Dúvidas frequentes',carousel:'Carrosséis',other:'Outros botões'};
    const targets=$('click-targets');targets.replaceChildren();for(const target of result.targets){const row=el('div','target-row');row.append(el('span','',names[target.target]||'Outros'),el('strong','',number.format(target.clicks)));targets.append(row);}if(!result.targets.length)targets.append(el('p','muted','Nenhum clique neste período.'));
  }
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
  (async()=>{try{await enter(await api('session'));}catch{const state=await api('status');if(!state.initialized){$('login-form').hidden=true;$('setup-form').hidden=false;$('access-title').textContent='Defina seu acesso';$('access-subtitle').textContent='Receba um código no e-mail cadastrado e defina sua senha.';$('setup-code-panel').hidden=Boolean(activation);$('setup-code').required=!activation;}}})().catch(e=>status(e.message,'error','access-message'));
})();
