import {$,button,el,t} from './common.js';

export function pdfTools({total,jump,zoom,fit,mode,pan,rotate}) {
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
  const scale=el('output'), select=el('select');select.title=t('fit-page');select.setAttribute('aria-label',select.title);
  for(const [value,label] of [['custom','zoom'],['width','width'],['height','height'],['actual','actual-size']]){
    const option=el('option',t(label));option.value=value;option.disabled=value==='custom';select.append(option);
  }
  select.onchange=()=>fit(select.value);
  const hand=control('','hand-tool',()=>{const active=hand.getAttribute('aria-pressed')!=='true';hand.setAttribute('aria-pressed',active);pan(active);});
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d','M7 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v8c0 4-2 6-6 6-3 0-4-1-6-4l-3-4c-1-2 1-3 2-2z');
  svg.append(path);hand.append(svg);hand.setAttribute('aria-pressed','false');
  const layout=el('select');layout.title=t('mode');layout.setAttribute('aria-label',t('mode'));
  for(const value of ['scroll','paged','spread']){const opt=el('option',t(value));opt.value=value;layout.append(opt);}
  layout.onchange=()=>mode(layout.value);
  tools.append(number,el('span','/ '+total),control('−','zoom-out',()=>zoom(1/1.2)),scale,control('+','zoom-in',()=>zoom(1.2)),select,layout,control('↻','rotate-page',rotate),hand);
  tools.hidden=false;
  return {page(n){if(document.activeElement!==number)number.value=n+1;},scale(n){scale.value=Math.round(n*100)+'%';},options(p){select.value=p.zoom===1?p.fit:'custom';layout.value=p.mode;}};
}
