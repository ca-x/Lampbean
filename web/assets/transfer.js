import {$,api,button,dateTime,el,json,lang,showError,t} from './common.js';
const root=$('contents'), area=$('status');
const proof=new URLSearchParams(location.hash.slice(1));
if(proof.has('id'))history.replaceState(null,'',location.pathname+location.search);
let pending, timer, qrUrl;
const senderHeaders=()=>({'x-transfer-key':pending.sender_key});
const make=(field,type)=>{const l=el('label',t(field)),input=el('input');input.type=type;input.name=field;input.required=true;l.append(input);return [l,input];};
function change(...nodes){root.replaceChildren(...nodes);area.textContent='';}
function stopPolling(){clearTimeout(timer);if(qrUrl){URL.revokeObjectURL(qrUrl);qrUrl=null;}}
function endScreen(message){stopPolling();sessionStorage.removeItem('lampbean.transfer');pending=null;change(el('h2',t(message)),button(t('new-transfer'),create,'primary'));}
async function create(){
  try{
    const device=navigator.userAgentData?.platform||navigator.platform||t('device');
    pending=await api('/transfer/sessions',json('POST',{device}));
    sessionStorage.setItem('lampbean.transfer',JSON.stringify(pending));await waiting();
  }catch(e){showError(e);}
}
async function waiting(){
  stopPolling();
  const url=new URL('/transfer',location.origin);url.searchParams.set('lang',lang);url.hash=new URLSearchParams({id:pending.id,code:pending.code});
  const qr=await api('/transfer/qr',json('POST',{url:url.href}));
  const img=el('img',null,'qr');qrUrl=URL.createObjectURL(await qr.blob());img.src=qrUrl;img.alt=t('scan');
  const detail=el('div',null,'form');detail.append(el('h2',t('scan')),el('p',t('expires',{time:dateTime(pending.expires)}),'subtle'),el('span',pending.code,'code'));
  const row=el('div',null,'two-col');row.append(img,detail);
  const manual=el('details'),summary=el('summary',t('enter-code')),form=el('form',null,'form'),label=el('label',t('short-code')),input=el('input'),submit=el('button',t('review-transfer'),'primary');
  Object.assign(input,{inputMode:'numeric',required:true,maxLength:8,pattern:'[0-9]{8}',autocomplete:'one-time-code'});label.append(input);form.append(label,submit);manual.append(summary,form);
  form.onsubmit=async e=>{
    e.preventDefault();try{
      const code=input.value,info=await api('/transfer/code',json('POST',{code}));
      stopPolling();proof.set('id',info.id);proof.set('code',code);await approveScreen();
    }catch(error){showError(error);}
  };
  change(row,el('p',t('scan-hint')),manual,button(t('end-transfer'),close));
  poll();
}
async function poll(){
  if(!pending)return;
  try{
    const info=await api('/transfer/sessions/'+pending.id,{headers:senderHeaders()});
    if(info.state==='approved'){uploadScreen();return;}
    if(Date.now()/1000>=info.expires){endScreen('expired');return;}
    area.textContent='';
  }catch(e){if(e.status===404){endScreen('expired');return;}showError(e);}
  timer=setTimeout(poll,1800);
}
async function close(){try{await api('/transfer/sessions/'+pending.id,{method:'DELETE',headers:senderHeaders()});endScreen('ended');}catch(e){showError(e);}}
function uploadScreen(){
  stopPolling();const input=el('input');input.type='file';input.multiple=true;input.hidden=true;
  const dir=input.cloneNode();dir.setAttribute('webkitdirectory','');
  const drop=el('div',null,'drop');drop.append(el('h2',t('approved')),el('p',t('formats'),'subtle'),button(t('upload'),()=>input.click(),'primary'),input);
  if('webkitdirectory' in dir){drop.append(button(t('choose-folder'),()=>dir.click()),dir);dir.onchange=()=>{sendFiles([...dir.files]);dir.value='';};}
  change(drop,button(t('end-transfer'),close));
  input.onchange=()=>{sendFiles([...input.files]);input.value='';};
  drop.ondragover=e=>e.preventDefault();drop.ondrop=e=>{e.preventDefault();sendFiles([...e.dataTransfer.files]);};
}
async function sendFiles(files){
  for(const f of files){
    const row=el('li'),number=el('span','0%');row.append(el('span',f.name),number);$('list').append(row);
    const key='lampbean.upload/'+pending.id+'/'+f.name+'/'+f.size+'/'+f.lastModified;
    const send=async()=>{
      let id=sessionStorage.getItem(key);
      if(!id){
        const opts=json('POST',{name:f.name,size:f.size});Object.assign(opts.headers,senderHeaders());
        id=(await api('/transfer/sessions/'+pending.id+'/uploads',opts)).id;sessionStorage.setItem(key,id);
      }
      let offset=(await api('/transfer/uploads/'+id,{headers:senderHeaders()})).received;
      const size=pending.chunk_bytes;
      while(offset<f.size){
        const r=await api('/transfer/uploads/'+id+'/chunks/'+Math.floor(offset/size),{method:'PUT',headers:senderHeaders(),body:f.slice(offset,offset+size)});
        offset=r.received;number.textContent=Math.round(offset/f.size*100)+'%';
      }
      await api('/transfer/uploads/'+id+'/finish',{method:'POST',headers:senderHeaders()});
      number.textContent=t('uploaded');sessionStorage.removeItem(key);
    };
    try{await send();}catch(e){number.textContent=e.message;row.append(button(t('retry'),()=>{row.remove();sendFiles([f]);}));}
  }
}
async function approveScreen(){
  $('heading').textContent=t('authorize');
  const id=proof.get('id'),code=proof.get('code');
  const info=await api('/transfer/sessions/'+encodeURIComponent(id),{headers:{'x-transfer-code':code}});
  const dl=el('dl',null,'perm');
  for(const [label,v] of [['device',info.device],['address',info.peer],['scope',t('upload-only')]])dl.append(el('dt',t(label)),el('dd',v));
  const act=button(t('approve'),async()=>{
    act.disabled=true;
    try{await api('/transfer/sessions/'+encodeURIComponent(id)+'/approve',json('POST',{code}));change(el('p',t('approval-done')));}
    catch(e){showError(e);act.disabled=false;}
  },'primary');
  try{await api('/me');change(dl,el('p',t('expires',{time:dateTime(info.expires)}),'subtle'),act);}
  catch(e){
    if(e.status!==401)throw e;
    const form=el('form',null,'form'),[ln,name]=make('name','text'),[lp,pw]=make('password','password'),submit=el('button',t('signin'),'primary');
    name.autocomplete='username';pw.autocomplete='current-password';form.append(ln,lp,submit);
    form.onsubmit=async ev=>{ev.preventDefault();try{await api('/auth/login',json('POST',{name:name.value,password:pw.value}));await approveScreen();}catch(error){showError(error);}};
    change(dl,form);
  }
}
async function init(){
  document.title=t('transfer')+' · Lampbean';
  if(proof.has('id'))return approveScreen();
  const config=await api('/status');
  if(config.mode==='local'){
    await (await import('./lan.js')).initLan();return;
  }
  pending=JSON.parse(sessionStorage.getItem('lampbean.transfer')||'null');
  if(pending&&pending.expires>Date.now()/1000)await waiting();else await create();
}
init().catch(e=>{showError(e);root.append(button(t('retry'),()=>location.reload()));});
