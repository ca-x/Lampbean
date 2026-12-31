import './register-offline.js';
import {$,api,button,el,json,lang,showError,t} from './common.js';

function openLink(doc) {
  const link=el('a',t('read'),'action');
  link.href='/reader?id='+encodeURIComponent(doc.id)+'&lang='+lang;
  return link;
}
async function moveBook(id, target, owner, row){
  const options=json('PUT',{doc_ids:[id],folder_id:target==='root'?null:target});
  options.headers["x-lampbean-owner"]=owner;
  try{await api('/folders/books',options);}
  catch{
    const message=el('span',t('folder-move-failed'),'subtle');
    const retry=button(t('retry'),()=>{message.remove();retry.remove();moveBook(id,target,owner,row);});
    row.append(message,retry);
  }
}
async function upload(files, ui, owner, target, limit){
  for(const file of files){
    const row=el('li'),label=el('span',file.name),progress=el('span','','subtle');
    const controller=new AbortController();
    const cancel=button(t('cancel'),()=>controller.abort());
    row.append(label,progress,cancel);$('list').append(row);
    try{
      const book=file.entries ? await ui.packEpub(file,limit,controller.signal) : file;
      const id=await ui.uploadBook(api,book,{owner,signal:controller.signal,
        progress(stage,done,total){progress.textContent=t(stage)+' '+Math.floor(100*done/total)+'%';},
        finishing(){cancel.disabled=true;progress.textContent=t('importing');}});
      progress.replaceWith(openLink({id}));cancel.remove();
      if(target)await moveBook(id,target,owner,row);
    }catch(e){
      cancel.remove();
      if(controller.signal.aborted)progress.textContent=t('upload-cancelled');else showError(e,progress);
      row.append(button(t('retry'),()=>{row.remove();upload([file],ui,owner,target,limit);}));
    }
  }
}
export async function startUtility(ui) {
  let me;
  try{me=await api('/me');}catch(error){if(error.status!==401)showError(error);return;}
  const capabilities=await api('/uploads/limits').catch(()=>null);
  const directories=Boolean(capabilities?.extensions && 'webkitdirectory' in document.createElement('input'));
  const folders=directories?await api('/folders').catch(()=>[]):[];
  ui.dropArea($('intake'),{t,title:'drop',capabilities,directories,folders,
    upload:(files,target)=>upload(files,ui,me.id,target,capabilities?.max_book_bytes)});
}
