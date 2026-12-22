import {$,button,el,t} from './common.js';

export function pdfTools({total,jump,zoom,fit,mode,facing,pan,rotate,mountChoices}) {
  const tools=$('pdf-tools'), number=el('input');number.id='pdf-page-number';number.type='number';number.min=1;number.max=total;
  number.setAttribute('aria-label',t('page'));number.title=t('page');
  number.onfocus=()=>number.select();
  number.onchange=()=>{if(number.value&&number.validity.valid)jump(Number(number.value)-1);};
  number.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229)number.blur();
  };
  const control=(glyph,label,run)=>{
    const b=button(glyph,run);b.title=t(label);b.setAttribute('aria-label',b.title);return b;
  };
  const scale=el('output'), choices=el('div',null,'pdf-choices'), popup=el('div',null,'pdf-choice-overlay');
  document.body.append(popup);
  const updateChoices=mountChoices(choices,{t,fit,mode,popup});
  const spread=control(t('spread'),'spread',facing);
  const hand=control('','hand-tool',()=>{const active=hand.getAttribute('aria-pressed')!=='true';hand.setAttribute('aria-pressed',active);pan(active);});
  // Chromium can omit the native Space click when a touch just activated this button.
  let spaceHeld=false;
  hand.addEventListener('keydown',event=>{
    if(event.key!==' '||event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey)return;
    event.preventDefault();
    if(!event.repeat)spaceHeld=true;
  });
  hand.addEventListener('keyup',event=>{
    if(event.key!==' '||!spaceHeld)return;
    spaceHeld=false;
    if(event.defaultPrevented||event.isComposing)return;
    event.preventDefault();
    hand.click();
  });
  hand.addEventListener('blur',()=>{spaceHeld=false;});
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d','M7 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v8c0 4-2 6-6 6-3 0-4-1-6-4l-3-4c-1-2 1-3 2-2z');
  svg.append(path);hand.append(svg);hand.setAttribute('aria-pressed','false');
  tools.append(number,el('span','/ '+total),control('−','zoom-out',()=>zoom(1/1.2)),scale,control('+','zoom-in',()=>zoom(1.2)),choices,spread,control('↻','rotate-page',rotate),hand);
  tools.hidden=false;
  return {page(n){if(document.activeElement!==number)number.value=n+1;},scale(n){scale.value=Math.round(n*100)+'%';},options(p,dual){spread.disabled=$('viewport').clientWidth<650;spread.setAttribute('aria-pressed',String(dual));updateChoices(p.zoom===1?p.fit:'custom',p.mode);}};
}
