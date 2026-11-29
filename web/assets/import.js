import {$,api,button,el,lang,showError,t} from './common.js';
document.title=t('import')+' · Lampbean';
$('choose').onclick=()=>$('files').click();
async function upload(files){
  for(const file of files){
    const row=el('li'),label=el('span',file.name),progress=el('span',t('importing'),'subtle');row.append(label,progress);$('list').append(row);
    try{
      const doc=await api('/docs?name='+encodeURIComponent(file.name),{method:'POST',body:file});
      const link=el('a',t('read'),'action');link.href='/reader?id='+encodeURIComponent(doc.id)+'&lang='+lang;progress.replaceWith(link);
    }catch(e){progress.textContent=e.message;row.append(button(t('retry'),()=>{row.remove();upload([file]);}));}
  }
}
$('files').onchange=()=>{upload([...$('files').files]);$('files').value='';};
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('drag');};
$('drop').ondragleave=()=>$('drop').classList.remove('drag');
$('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('drag');upload([...e.dataTransfer.files]);};
$('samples').onclick=async()=>{
  $('samples').disabled=true;
  try{const docs=await api('/samples',{method:'POST'});for(const doc of docs){const row=el('li');const link=el('a',t('read'),'action');link.href='/reader?id='+encodeURIComponent(doc.id)+'&lang='+lang;row.append(el('span',doc.title),link);$('list').append(row);}}
  catch(e){showError(e);}finally{$('samples').disabled=false;}
};
