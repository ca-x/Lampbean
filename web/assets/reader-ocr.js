import {api,button,el,errorText,t} from './common.js';

// Both Poppler and Tesseract return individual words in reading order.
// Use vertical overlap rather than identical tops, which vary with ascenders.
function pageText(blocks){
  const parts=[];
  let previous;
  for(const block of blocks){
    if(previous){
      const [,top,,bottom]=block.rect, [,lastTop,,lastBottom]=previous.rect;
      const overlap=Math.min(lastBottom,bottom)-Math.max(lastTop,top);
      if(overlap<0.4*Math.min(bottom-top,lastBottom-lastTop))parts.push('\n');
      else if(!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？、：（「《(]$/u.test(previous.text)
        && !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？、：）」》.,;:!?)]/u.test(block.text))parts.push(' ');
    }
    parts.push(block.text);
    previous=block;
  }
  return parts.join('');
}

// One draft per open page, in memory only. No edits to the indexed OCR layer.
const drafts=new Map();
export function ocrPanel(root,{id,index,resource,label,lang,preview,text,save}) {
  const life=new AbortController(), {signal}=life;
  const source=el('div',null,'ocr-source'), form=el('div',null,'ocr-editor');
  const choices=el('div',null,'ocr-actions'), actions=el('div',null,'ocr-actions');
  const status=el('div',null,'subtle'), language=el('select'), editor=el('textarea');
  const run=button(t('ocr'),recognize), copy=button(t('copy'),copyDraft), store=button(t('ocr-note'),saveDraft,'primary');
  status.setAttribute('role','status');
  language.setAttribute('aria-label',t('ocr-language'));
  editor.setAttribute('aria-label',t('ocr-draft'));
  editor.placeholder=t('no-text');
  editor.value=drafts.get(index)??'';
  editor.oninput=()=>{drafts.set(index,editor.value);status.textContent='';sync();};
  run.disabled=language.disabled=true;
  choices.append(language,run);
  const discard=button(t('ocr-discard'),()=>{
    drafts.delete(index);editor.value=original;status.textContent='';sync();
  });
  actions.append(discard,copy,store);
  form.append(el('strong',label),choices,editor,actions,status);
  source.setAttribute('role','region');source.setAttribute('aria-label',label);source.tabIndex=0;
  root.append(source,form);
  let timer,busy=false,saving=false,original='';
  function sync(){
    discard.hidden=!drafts.has(index);discard.disabled=saving;
    store.disabled=saving||!editor.value.trim();
    copy.disabled=!editor.value;
    language.disabled=!language.options.length||busy;
    run.disabled=language.disabled||drafts.has(index);
  }
  function problem(error){if(!signal.aborted)status.textContent=errorText(error);}
  async function loadText(){
    const blocks=await text(signal);
    if(signal.aborted)return;
    original=pageText(blocks);
    if(!drafts.has(index))editor.value=original;
    sync();
  }
  async function saveDraft(){
    const note=editor.value;
    saving=true;sync();
    try{
      await save(note);
      if(drafts.get(index)===note)drafts.delete(index);
      if(editor.value===note)status.textContent=t('ocr-saved');
    }catch(error){problem(error);}finally{saving=false;sync();}
  }
  async function copyDraft(){
    try{await navigator.clipboard.writeText(editor.value);status.textContent=t('copied');}
    catch{editor.focus();editor.select();status.textContent=t('ocr-copy-manual');}
  }
  async function poll(){
    try{
      const jobs=await api('/jobs',{signal});
      const job=jobs.find(row=>row.doc_id===id && row.page===index && row.kind==='ocr');
      if(job && ['pending','running'].includes(job.state)){
        timer=setTimeout(poll,2000);return;
      }
      if(job?.state!=='done')throw Error(job?.error||t('ocr-stopped'));
      await loadText();
      status.textContent=t(editor.value?'ocr-complete':'no-text');
    }catch(error){problem(error);}
    busy=false;sync();
  }
  async function recognize(){
    busy=true;sync();
    try{
      await api(resource+'/ocr?'+new URLSearchParams({page:index,lang:language.value}),{method:'POST',signal});
      status.textContent=t('ocr-queued');
      timer=setTimeout(poll,1000);
    }catch(error){busy=false;sync();problem(error);}
  }
  async function init(){
    try{
      const languages=(await api('/ocr/languages',{signal})).filter(code=>/^[a-zA-Z0-9_]+$/.test(code)&&code!=='osd');
      if(!languages.length){status.textContent=t('ocr-missing');return;}
      const names={chi_sim:'简体中文',chi_tra:'繁體中文',eng:'English',jpn:'日本語'};
      if(languages.includes('chi_sim')&&languages.includes('eng'))languages.push('chi_sim+eng');
      for(const code of languages)language.add(new Option(code.split('+').map(item=>names[item]||item).join(' + '),code));
      const preferred=lang==='zh-CN'?['chi_sim+eng','chi_sim','chi_tra']:['eng'];
      language.value=preferred.find(code=>languages.includes(code))||languages[0];
    }catch(error){problem(error);}finally{sync();}
  }
  sync();init();loadText().catch(problem);
  if(preview)preview(signal).then(canvas=>{if(!signal.aborted)source.append(canvas);}).catch(problem);
  else {
    const image=el('img');image.alt=label;image.src='/api/v1'+resource+'/pages/'+index+'/img';source.append(image);
  }
  return ()=>{life.abort();clearTimeout(timer);};
}
