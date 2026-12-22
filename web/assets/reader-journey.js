// The preview only reads metadata or a thumbnail. It never moves the reader.
import {button, el} from './common.js';

export function skimPanel(root, {t, doc, current, chapter, describe, commit, thumbnail, trail}) {
  const form=el('form',null,'skim-form'), number=el('input'), caption=el('p'), preview=el('div',null,'skim-preview');
  const unit=t(doc.kind==='fixed'?'page-unit':'section-unit'), label=el('label',unit);
  number.type='number';number.min='1';number.max=String(doc.pages);number.required=true;number.value=String(current+1);
  label.append(number);
  const range=el('input');range.type='range';range.min='1';range.max=number.max;range.value=number.value;
  range.disabled=doc.pages<2;range.setAttribute('aria-label',t('skim'));
  const action=el('button',t('jump'),'primary');action.type='submit';
  form.append(label,range,caption,preview,action);root.append(form);
  let timer, controller;
  function update() {
    clearTimeout(timer);controller?.abort();preview.replaceChildren();
    action.disabled=!number.validity.valid;
    if(action.disabled){caption.textContent='';return;}
    const page=Number(number.value)-1;
    range.value=number.value;range.setAttribute('aria-valuetext',describe(page));
    caption.textContent=[chapter(page)?.title,describe(page)].filter(Boolean).join(' · ');
    if(thumbnail){
      controller=new AbortController();
      const {signal}=controller;
      timer=setTimeout(async()=>{
        try {
          const canvas=await thumbnail(page,signal);
          if(!signal.aborted)preview.replaceChildren(canvas);
        }catch{ /* Page navigation remains available if the preview cannot render. */ }
      },120);
    }
  }
  range.oninput=()=>{number.value=range.value;update();};number.oninput=update;
  form.onsubmit=event=>{event.preventDefault();if(number.validity.valid)commit(Number(number.value)-1);};
  update();
  for(const {label,location,activate} of trail){
    root.append(button(t(label)+' · '+describe(location.page??location.section),activate,'journey-link'));
  }
  return ()=>{clearTimeout(timer);controller?.abort();};
}

export async function pageThumbnail(pdf,index,signal,scale=1){
  const page=await pdf.getPage(index+1);signal.throwIfAborted();
  const box=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:scale*Math.min(320/box.width,220/box.height)});
  const canvas=el('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
  canvas.setAttribute('aria-hidden','true');
  const task=page.render({canvasContext:canvas.getContext('2d'),viewport});
  const stop=()=>task.cancel();signal.addEventListener('abort',stop,{once:true});
  try{await task.promise;return canvas;}finally{signal.removeEventListener('abort',stop);}
}
