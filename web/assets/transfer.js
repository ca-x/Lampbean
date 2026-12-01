import './register-offline.js';
import {$,api,button,dateTime,el,json,lang,setLoginReturn,showError,t} from './common.js';
const root=$('contents'), area=$('status');
let proof=new URLSearchParams(location.hash.slice(1));
if(proof.has('id')){setLoginReturn(location.pathname+location.search+location.hash);history.replaceState(null,'',location.pathname+location.search);}
let pending, timer, qrUrl, ui, unmountForm, uploadController;
let uploadQueue=Promise.resolve(), sessionKey='lampbean.transfer';
const senderHeaders=()=>({'x-transfer-key':pending.sender_key});
function change(...nodes){unmountForm?.();unmountForm=null;root.replaceChildren(...nodes);area.textContent='';}
function stopPolling(){clearTimeout(timer);if(qrUrl){URL.revokeObjectURL(qrUrl);qrUrl=null;}}
function forgetSession(session){
  if(session){
    for(const key of Object.keys(sessionStorage)){
      if(key.startsWith('lampbean.upload.v2/'+session.id+'/') || key.startsWith('lampbean.upload/'+session.id+'/'))sessionStorage.removeItem(key);
    }
  }
  sessionStorage.removeItem(sessionKey);
}
function endScreen(message){stopPolling();uploadController?.abort();forgetSession(pending);pending=null;change(el('h2',t(message)),button(t('new-transfer'),create,'primary'));}
async function create(){
  try{
    const device=navigator.userAgentData?.platform||navigator.platform||t('device');
    pending=await api('/transfer/sessions',json('POST',{device}));
    sessionStorage.setItem(sessionKey,JSON.stringify(pending));await waiting();
  }catch(e){showError(e);}
}
async function waiting(){
  stopPolling();
  const url=new URL('/transfer',location.origin);url.searchParams.set('lang',lang);url.hash=new URLSearchParams({id:pending.id,code:pending.code});
  const qr=await api('/transfer/qr',json('POST',{url:url.href}));
  const img=el('img',null,'qr');qrUrl=URL.createObjectURL(await qr.blob());img.src=qrUrl;img.alt=t('scan');
  const detail=el('div',null,'form');detail.append(el('h2',t('scan')),el('p',t('expires',{time:dateTime(pending.expires)}),'subtle'),el('span',pending.code,'code'));
  const copy=button(t('copy-link'),async()=>{
    try{await navigator.clipboard.writeText(url.href);area.textContent=t('copied');}
    catch{const input=el('input');input.readOnly=true;input.value=url.href;input.setAttribute('aria-label',t('transfer-link'));copy.replaceWith(input);input.focus();input.select();}
  });
  detail.append(copy);
  if(navigator.share)detail.append(button(t('share-transfer-link'),async()=>{
    try{await navigator.share({title:t('transfer'),url:url.href});}
    catch(error){if(error.name!=='AbortError')showError(error);}
  }));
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
  uploadController?.abort();uploadController=new AbortController();
  const signal=uploadController.signal, session=pending;
  const queue=files=>{
    uploadQueue=uploadQueue.catch(()=>{}).then(()=>sendFiles(files,session,signal,queue));
  };
  unmountForm=ui.dropArea(host,{t,title:'approved',upload:queue,directories:'webkitdirectory' in document.createElement('input')});
}
async function sendFiles(files,session,signal,queue){
  const headers={'x-transfer-key':session.sender_key};
  for(const file of files){
    if(signal.aborted)return;
    const row=el('li'),status=el('span');
    row.append(el('span',file.webkitRelativePath||file.name),status);$('list').append(row);
    const progress=(phase,offset,total)=>{status.textContent=t(phase)+' · '+Math.round(offset/total*100)+'%';};
    try{
      if(!file.size)throw Error(t('empty-transfer-file'));
      const digest=await ui.fileDigest(file,session.chunk_bytes,signal,progress);
      // Equal filenames, sizes and modification dates can identify different books in a folder selection.
      const key=['lampbean.upload.v2',session.id,digest,file.name].join('/');
      let id=sessionStorage.getItem(key);
      if(!id){
        const opts=json('POST',{name:file.name,size:file.size});
        Object.assign(opts.headers,headers);
        id=(await api('/transfer/sessions/'+session.id+'/uploads',{...opts,signal})).id;
        sessionStorage.setItem(key,id);
      }
      const path='/transfer/uploads/'+encodeURIComponent(id);
      const state=await api(path,{headers,signal});
      if(!state.doc_id){
        const finished=await ui.sendChunks(api,path,file,{offset:state.received,chunkBytes:session.chunk_bytes,signal,headers,progress});
        if(!finished)await api(path+'/finish',{method:'POST',headers,signal});
      }
      status.textContent=t('uploaded');sessionStorage.removeItem(key);
    }catch(error){
      if(signal.aborted)return;
      showError(error,status);
      const retry=button(t('retry'),()=>{row.remove();queue([file]);});row.append(retry);
      signal.addEventListener('abort',()=>{retry.disabled=true;},{once:true});
    }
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
  if(document.documentElement.dataset.transferView) sessionKey+='.'+(await api('/me')).id;
  pending=JSON.parse(sessionStorage.getItem(sessionKey)||'null');
  if(pending&&pending.expires>Date.now()/1000)await waiting();else{forgetSession(pending);await create();}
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
