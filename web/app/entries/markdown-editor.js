import MarkdownIt from 'markdown-it';
import {api,button,el,errorText,t,lang} from '/assets/common.js';

// Preview stays on this device. A document cannot initiate network requests or navigate the reader.
const md=new MarkdownIt({html:false,linkify:false});
md.renderer.rules.link_open=()=>'<span>';
md.renderer.rules.link_close=()=>'</span>';
md.renderer.rules.image=(tokens,i)=>md.utils.escapeHtml(tokens[i].content);
md.renderer.rules.text=(tokens,i)=>md.utils.escapeHtml(tokens[i].content.replace(/^\[([ xX])\] /,(_,mark)=>mark===' '?'☐ ':'☑ '));
const limit=1024*1024;
let draft, saved;
function warn(event){if(draft!==saved){event.preventDefault();event.returnValue='';}}

export function markdownEditor(root,doc,resource){
  const source=el('textarea'),view=el('div',null,'md-preview'),actions=el('div',null,'ocr-actions');
  const status=el('span',t('md-hint'),'subtle'), save=button(t('md-save'),saveCopy,'primary');
  const life=new AbortController(),{signal}=life;
  source.setAttribute('aria-label',t('md-source'));source.spellcheck=false;
  view.setAttribute('role','region');view.setAttribute('aria-label',t('md-preview'));view.tabIndex=0;
  status.setAttribute('role','status');
  actions.append(save,status);root.append(source,view,actions);
  source.disabled=save.disabled=true;
  let timer,writing=false,tooLarge=false;
  function sync(){save.disabled=writing||!draft?.trim()||draft===saved||tooLarge;}
  function align(){
    const max=source.scrollHeight-source.clientHeight;
    view.scrollTop=max>0?source.scrollTop/max*(view.scrollHeight-view.clientHeight):0;
  }
  function render(){
    if(tooLarge){view.textContent=t('md-limit');return;}
    view.innerHTML=md.render(draft);align();
  }
  source.onscroll=align;
  function update(){
    tooLarge=draft.length>limit||(draft.length>limit/3&&new Blob([draft]).size>limit);
    sync();status.textContent=t(tooLarge?'md-limit':'md-hint');
  }
  source.oninput=()=>{
    draft=source.value;update();
    clearTimeout(timer);timer=setTimeout(render,140);
    window.addEventListener('beforeunload',warn);
  };
  root.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&!event.isComposing){
      event.preventDefault();if(!save.disabled)saveCopy();
    }
  },{signal});
  async function saveCopy(){
    const body=draft;
    const name=doc.title.slice(0,90).replace(/[\\/]/g,'-')+'.md';
    writing=true;sync();
    try{
      const book=await api('/docs?'+new URLSearchParams({name}),{method:'POST',body,headers:{'Content-Type':'text/markdown; charset=utf-8'}});
      saved=body;
      if(saved===draft){
        window.removeEventListener('beforeunload',warn);
        const link=el('a',t('md-open'));
        link.href='/reader?'+new URLSearchParams({id:book.id,lang});status.replaceChildren(link);
      }
    }catch(error){status.textContent=errorText(error);}finally{writing=false;sync();}
  }
  async function init(){
    if(draft===undefined){
      if(doc.size>limit)throw Error(t('md-limit'));
      const data=await (await api(resource+'/file',{signal})).arrayBuffer();
      if(signal.aborted)return;
      if(data.byteLength>limit)throw Error(t('md-limit'));
      try{saved=draft=new TextDecoder('utf-8',{fatal:true}).decode(data);}
      catch{throw Error(t('md-limit'));}
    }
    source.value=draft;source.disabled=false;update();render();source.focus();
  }
  init().catch(e=>{if(!signal.aborted)status.textContent=errorText(e);});
  return ()=>{clearTimeout(timer);life.abort();};
}
