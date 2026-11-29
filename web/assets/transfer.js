import './register-offline.js';
import {$,api,button,dateTime,el,json,lang,setLoginReturn,showError,t} from './common.js';
const root=$('contents'), area=$('status');
let proof=new URLSearchParams(location.hash.slice(1));
if(proof.has('id')){setLoginReturn(location.pathname+location.search+location.hash);history.replaceState(null,'',location.pathname+location.search);}
let pending, timer, qrUrl, ui, unmountForm;
const senderHeaders=()=>({'x-transfer-key':pending.sender_key});
function change(...nodes){unmountForm?.();unmountForm=null;root.replaceChildren(...nodes);area.textContent='';}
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
  const manual=el('details'),form=el('div');
  manual.append(el('summary',t('enter-code')),form);
  change(row,el('p',t('scan-hint')),manual,button(t('end-transfer'),close));
  unmountForm=ui.form(form,{fields:[{name:'code',label:t('short-code'),attrs:{inputMode:'numeric',maxLength:8,pattern:'[0-9]{8}',autoComplete:'one-time-code'}}],
    label:t('review-transfer'),onError:showError,async submit({code}){
      const info=await api('/transfer/code',json('POST',{code}));
      stopPolling();proof.set('id',info.id);proof.set('code',code);await approveScreen();
    }});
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
  stopPolling();const host=el('div');
  change(host,button(t('end-transfer'),close));
  unmountForm=ui.dropArea(host,{t,title:'approved',upload:sendFiles,directories:'webkitdirectory' in document.createElement('input')});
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
    try{await send();}catch(e){showError(e,number);row.append(button(t('retry'),()=>{row.remove();sendFiles([f]);}));}
  }
}
async function approveScreen(){
  setLoginReturn(location.pathname+location.search+'#'+proof);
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
  await api('/me');
  change(dl,el('p',t('expires',{time:dateTime(info.expires)}),'subtle'),act);
}
async function init(){
  if(proof.has('id'))return approveScreen();
  const config=await api('/status');
  if(config.mode==='local'){
    await (await import('./lan.js')).initLan(ui);return;
  }
  pending=JSON.parse(sessionStorage.getItem('lampbean.transfer')||'null');
  if(pending&&pending.expires>Date.now()/1000)await waiting();else await create();
}
export function startUtility(controls){
  ui=controls;
  window.addEventListener('hashchange',()=>{
    const incoming=new URLSearchParams(location.hash.slice(1));
    if(!incoming.has('id'))return;
    proof=incoming;setLoginReturn(location.pathname+location.search+location.hash);history.replaceState(null,'',location.pathname+location.search);
    stopPolling();approveScreen().catch(e=>showError(e));
  });
  init().catch(e=>{showError(e);root.append(button(t('retry'),()=>location.reload()));});}
