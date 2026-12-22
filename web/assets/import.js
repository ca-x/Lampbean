import './register-offline.js';
import {$,api,button,el,lang,showError,t} from './common.js';

function openLink(doc) {
  const link=el('a',t('read'),'action');
  link.href='/reader?id='+encodeURIComponent(doc.id)+'&lang='+lang;
  return link;
}
async function upload(files, ui, owner){
  for(const file of files){
    const row=el('li'),label=el('span',file.name),progress=el('span','','subtle');
    const controller=new AbortController();
    const cancel=button(t('cancel'),()=>controller.abort());
    row.append(label,progress,cancel);$('list').append(row);
    try{
      const id=await ui.uploadBook(api,file,{owner,signal:controller.signal,
        progress(stage,done,total){progress.textContent=t(stage)+' '+Math.floor(100*done/total)+'%';},
        finishing(){cancel.disabled=true;progress.textContent=t('importing');}});
      progress.replaceWith(openLink({id}));cancel.remove();
    }catch(e){
      cancel.remove();
      if(controller.signal.aborted)progress.textContent=t('upload-cancelled');else showError(e,progress);
      row.append(button(t('retry'),()=>{row.remove();upload([file],ui,owner);}));
    }
  }
}
export async function startUtility(ui) {
  let me;
  try{me=await api('/me');}catch(error){if(error.status!==401)showError(error);return;}
  const capabilities=await api('/uploads/limits').catch(()=>null);
  ui.dropArea($('intake'),{t,title:'drop',capabilities,upload:files=>upload(files,ui,me.id)});
}
