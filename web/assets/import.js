import './register-offline.js';
import {$,api,button,el,lang,showError,t} from './common.js';

function openLink(doc) {
  const link=el('a',t('read'),'action');
  link.href='/reader?id='+encodeURIComponent(doc.id)+'&lang='+lang;
  return link;
}
async function upload(files){
  for(const file of files){
    const row=el('li'),label=el('span',file.name),progress=el('span',t('importing'),'subtle');row.append(label,progress);$('list').append(row);
    try{
      const doc=await api('/docs?name='+encodeURIComponent(file.name),{method:'POST',body:file});
      progress.replaceWith(openLink(doc));
    }catch(e){showError(e,progress);row.append(button(t('retry'),()=>{row.remove();upload([file]);}));}
  }
}
async function samples() {
  try {
    const docs=await api('/samples',{method:'POST'});
    for(const doc of docs){const row=el('li');row.append(el('span',doc.title),openLink(doc));$('list').append(row);}
  }catch(e){showError(e);}
}
export async function startUtility(ui) {
  try{await api('/me');}catch(error){if(error.status===401)return;showError(error);}
  ui.dropArea($('intake'),{t,title:'drop',upload,samples});
}
