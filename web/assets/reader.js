import { $, api, button, el, errorText, exitPage, json, lang, showError, t, uid, windowTitle } from './common.js';
import { decorateIcons } from './icons.js';
import { applyReadingType } from './reader-type.js';
import { activeOwner, setOwner, signOut, cached, remember, changes, enqueue, acknowledge } from './offline.js';
import { drawPdf, openPdf, overlay, preview, frame } from './pdf-page.js';

const params=new URLSearchParams(location.search), id=params.get('id');
const resource='/docs/'+encodeURIComponent(id), origin='/api/v1'+resource;
const article=$('article'), viewport=$('viewport'), panel=$('panel'), dialog=$('dialog');
const narrow=matchMedia('(max-width: 649px)');
const colors={yellow:'#eed58c',green:'#b4d5b2',blue:'#b1cee2',rose:'#e6bbc2'};
let owner,doc,toc=[],annotations=[],fonts=[],pdf,position=0,paragraph=0,savedRange,noticeTimer,renderVersion=0,progressTimer,activity=Date.now(),scrollTimer,lastTouch;
let prefs,device,flushing,offlineFile,loadController,serviceMode;
let column=0,columns=[],searchTerm='',requestedPosition=0,ready=false;
let controls, navigation, unmountPanel, sheetOpener, sheetMotion, turnMotion, lastTurn=-Infinity;
let noteCards;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const typePresets={
  compact:{size:18,leading:1.5,gap:.65},
  standard:{size:21,leading:1.55,gap:.85},
  large:{size:26,leading:1.65,gap:.9}
};
const linkedBlobs=new Map(), loadedFonts=new Map();
const key=field=>[owner,id,field].join('/');
const defaults={theme:'system',font:'serif',...typePresets.standard,mode:'scroll',direction:'auto',zoom:1,view:'whole',fit:'width',contrast:1,align:'start',indent:0,margin:0,bookFonts:'off',immersive:true,highContrast:false,guide:false,weight:400,tracking:0};
function notice(text,action,fn) {
  const box=$('notice');clearTimeout(noticeTimer);box.hidden=false;box.replaceChildren(document.createTextNode(text));
  if(action)box.append(button(action,fn));
  noticeTimer=setTimeout(()=>box.hidden=true,action?7000:3500);
}
async function readData(name,fetchValue) {
  try {const value=await fetchValue();await remember(key(name),value);return value;}
  catch(e){if(e.status)throw e;const saved=await cached(key(name));if(saved===undefined)throw e;return saved;}
}
function canAnimate() {
  return !reducedMotion.matches && document.documentElement.dataset.input==='pointer';
}
function setImmersive(on,persist=false) {
  document.body.classList.toggle('immersive',on);
  for(const bar of document.querySelectorAll('.bar'))bar.inert=on;
  $('reveal').hidden=!on;
  if(on && document.activeElement?.closest('.bar'))viewport.focus({preventScroll:true});
  if(persist){prefs.immersive=on;storePrefs();}
}
function animateSheet(closing) {
  sheetMotion?.cancel();
  if(!canAnimate()||!dialog.animate)return;
  const raised={opacity:1,transform:'translateY(0)'};
  const shift=dialog.dataset.panel==='contents'&&!narrow.matches?'translateX(-18px)':'translateY('+(narrow.matches?'14px':'5px')+')';
  const resting={opacity:0,transform:shift};
  sheetMotion=dialog.animate(closing?[raised,resting]:[resting,raised],{duration:closing?100:150,easing:'cubic-bezier(.23,1,.32,1)'});
  return sheetMotion;
}
function closePanel() {
  if(!dialog.open)return;
  const motion=animateSheet(true);
  if(motion)motion.onfinish=()=>dialog.close();else dialog.close();
}
function modal(label,opener=document.activeElement) {
  noteCards?.close();
  $('selection').hidden=true;
  $('panel-title').textContent=t(label);
  $('panel-context').hidden=true;
  unmountPanel?.();unmountPanel=null;panel.replaceChildren();
  dialog.dataset.panel=label;
  sheetMotion?.cancel();
  if(!dialog.open){
    sheetOpener=opener && opener!==document.body && !opener.closest('#selection') ? opener : viewport;
    dialog.showModal();animateSheet(false);
  }
  panel.scrollTop=0;
  $('dismiss').focus({preventScroll:true});
  return panel;
}
function listItem(parent,text,fn){
  const b=button(text,fn);parent.append(b);return b;
}
function openPosition(loc,rememberOrigin=true){
  const back=locator();
  closePanel();
  showPage(loc.page??loc.section??0,loc.para??0,{anchor:loc.anchor}).catch(failed);
  if(rememberOrigin)notice(t('return-position'),t('jump'),()=>{openPosition(back,false);$('notice').hidden=true;});
}
function chapterAt(index) {
  let best;
  for(const entry of toc)if(entry.index<=index && (!best||entry.index>best.index))best=entry;
  return best;
}
function locationText(index) {
  return t('location-in-book',{kind:t(doc.kind==='fixed'?'page-unit':'section-unit'),current:index+1,total:doc.pages});
}
function openContents() {
  const root=modal('contents',$('toc'));
  const entries=toc.length?toc:Array.from({length:doc.pages},(_,index)=>({index,title:t(doc.kind==='fixed'?'page':'section')+' '+(index+1),level:1}));
  unmountPanel=controls.contents(root,{book:doc,entries,locationLabel:locationText(position),current:toc.length?chapterAt(position):entries[position],t,
    choose:entry=>openPosition(doc.kind==='fixed'?{page:entry.index}:{section:entry.index})});
}
function locator(index=position,para=paragraph) {
  const loc={v:1,kind:doc.kind,doc_hash:doc.hash};
  return doc.kind==='fixed'?{...loc,page:index}:{...loc,section:index,para,offset:0};
}
function storePrefs(){localStorage.setItem(key('settings'),JSON.stringify(prefs));}
function applyPrefs() {
  document.documentElement.dataset.contrast=prefs.highContrast?'more':'normal';
  document.documentElement.dataset.theme=prefs.theme;
  document.body.style.setProperty('--size',prefs.size+'px');document.body.style.setProperty('--leading',prefs.leading);
  document.body.style.setProperty('--paragraph-gap',prefs.gap+'em');
  article.style.setProperty('--indent',prefs.indent+'em');article.style.setProperty('--margin-extra',prefs.margin+'px');
  article.style.setProperty('--text-align',prefs.align);article.style.setProperty('--scan-contrast',String(prefs.contrast));
  article.dataset.bookFonts=prefs.bookFonts;
  const custom=fonts.find(f=>f.id===prefs.font);
  if(custom)installFont(custom).catch(e=>notice(errorText(e)));
  document.body.style.setProperty('--font',custom?'"lb-'+custom.id+'",serif':prefs.font==='sans'?'system-ui,sans-serif':'var(--serif)');
  article.dir=prefs.direction==='rtl'?'rtl':prefs.direction==='auto'&&/^(ar|he|fa|ur)/i.test(doc.lang)?'rtl':'ltr';
  viewport.dir=doc.kind==='reflow'&&prefs.direction==='vertical'?'rtl':article.dir;
  article.lang=doc.lang||lang;applyReadingType(article,prefs,doc,custom);storePrefs();
}
async function installFont(font) {
  if(!/^[a-z0-9-]+$/i.test(font.id))return;
  if(!loadedFonts.has(font.id)){
    const load=async()=>{
      const data=await readData('font/'+font.id,async()=>(await api('/fonts/'+font.id+'/file')).arrayBuffer());
      const face=await new FontFace('lb-'+font.id,data).load();
      document.fonts.add(face);
    };
    loadedFonts.set(font.id,load().catch(e=>{loadedFonts.delete(font.id);throw e;}));
  }
  await loadedFonts.get(font.id);
}
function prefsPanel() {
  const root=modal('appearance',$('settings'));
  const fontSettingsURL='/settings?'+new URLSearchParams({book:id,lang})+'#fonts';
  unmountPanel=controls.appearance(root,{t,prefs,presets:typePresets,reflow:doc.kind==='reflow',fonts,narrow:narrow.matches,fontSettingsURL,
    change(values,commit){
      Object.assign(prefs,values);applyPrefs();updateGuide();
      if(values.theme && article.classList.contains('fixed'))article.className='fixed '+prefs.theme;
      if(!commit || Object.keys(values).every(key=>['theme','guide','highContrast','contrast'].includes(key)))return;
      if(doc.kind==='fixed'){showPage(position,paragraph).catch(failed);return;}
      layoutSection();
      if('mode' in values||'direction' in values)viewport.scrollTo(0,0);
      if(paragraph>0)paragraphs()[paragraph]?.scrollIntoView({block:'nearest',inline:'nearest'});
      informPosition();
    }});
}
function paragraphs(){return [...article.querySelectorAll('p,li,h1,h2,h3,h4,blockquote,pre,figcaption')];}
function rangeIn(root,quote,anchor) {
  if(!quote)return null;
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];let full='',n;
  while((n=walker.nextNode())){nodes.push([n,full.length]);full+=n.textContent;}
  let start=full.indexOf(quote);
  if(start<0)return null;
  if(anchor?.prefix || anchor?.suffix){
    for(let i=start;i!==-1;i=full.indexOf(quote,i+1)){
      if((!anchor.prefix||full.slice(0,i).endsWith(anchor.prefix))&&(!anchor.suffix||full.slice(i+quote.length).startsWith(anchor.suffix))){start=i;break;}
    }
  }
  const end=start+quote.length,first=nodes.find(([n,at])=>at+n.length>start),last=nodes.find(([n,at])=>at+n.length>=end);
  if(!first||!last)return null;
  const r=new Range();r.setStart(first[0],start-first[1]);r.setEnd(last[0],end-last[1]);return r;
}
function currentBookmark() {
  return annotations.find(a=>owns(a) && a.type==='bookmark' && indexOf(a)===position && (doc.kind==='fixed'||(a.locator_start.para||0)===paragraph));
}
function updateBookmark() {
  const saved=Boolean(currentBookmark()),b=$('bookmark');
  b.setAttribute('aria-pressed',String(saved));b.title=t(saved?'remove-bookmark':'bookmark');b.setAttribute('aria-label',b.title);
}
function updateGuide() {
  const old=article.querySelector('[data-guided]');
  const next=prefs.guide&&doc.kind==='reflow'?paragraphs().slice(paragraph).find(p=>p.matches('p,li,blockquote,pre,figcaption')):null;
  if(old===next)return;
  old?.removeAttribute('data-guided');next?.setAttribute('data-guided','');
}
function wrapMark(range,annotation) {
  const start=range.startContainer,end=range.endContainer,from=range.startOffset,to=range.endOffset;
  let nodes=[start], first=true;
  if(start!==end){
    const walker=document.createTreeWalker(range.commonAncestorContainer,NodeFilter.SHOW_TEXT);
    walker.currentNode=start;let node;
    while((node=walker.nextNode())){nodes.push(node);if(node===end)break;}
  }
  for(const node of nodes){
    const left=node===start?from:0,right=node===end?to:node.length;
    if(right<=left||node.parentElement.closest('style'))continue;
    if(right<node.length)node.splitText(right);
    const part=left?node.splitText(left):node;
    const mark=el('mark',null,'book-mark'+(annotation.note?' has-note':''));
    mark.dataset.markId=annotation.id;
    mark.dataset.authorId=annotation.author_id||'';
    if(annotation.note){
      if(first){
        mark.tabIndex=0;mark.setAttribute('role','button');
        mark.setAttribute('aria-description',t('note-preview-action'));
        mark.setAttribute('aria-haspopup','dialog');mark.setAttribute('aria-expanded','false');
      }
      first=false;
    }
    mark.style.setProperty('--mark',colors[annotation.color]||colors.yellow);
    part.replaceWith(mark);mark.append(part);
  }
}
function paintAnnotations() {
  updateBookmark();
  for(const m of article.querySelectorAll('mark[data-mark-id]')){const parent=m.parentNode;m.replaceWith(...m.childNodes);parent.normalize();}
  for(const a of annotations){
    if(a.type==='bookmark')continue;
    const scope=article.classList.contains('fixed')?article.querySelector('[data-page="'+indexOf(a)+'"]'):indexOf(a)===position?article:null;
    if(!scope)continue;
    const range=rangeIn(scope,a.quote,a.locator_start?.anchor);if(range)wrapMark(range,a);
  }
  noteCards?.refresh();
  if(!globalThis.CSS?.highlights||!globalThis.Highlight)return;
  const hits=new Highlight();
  if(searchTerm){
    const walker=document.createTreeWalker(article,NodeFilter.SHOW_TEXT);let node;
    while((node=walker.nextNode())){
      const value=node.textContent.toLocaleLowerCase(),term=searchTerm.toLocaleLowerCase();
      for(let i=value.indexOf(term);i>=0;i=value.indexOf(term,i+term.length)){
        const range=new Range();range.setStart(node,i);range.setEnd(node,Math.min(node.length,i+term.length));hits.add(range);
      }
    }
  }
  CSS.highlights.set('lb-search',hits);
}
function indexOf(a){return a.locator_start?.page??a.locator_start?.section??0;}
function horizontalFlow(){return doc.kind==='reflow'&&(prefs.mode==='paged'||prefs.direction==='vertical');}
function flowOffset(){return horizontalFlow()?Math.abs(viewport.scrollLeft):viewport.scrollTop;}
function flowLimit(){return horizontalFlow()?viewport.scrollWidth-viewport.clientWidth:viewport.scrollHeight-viewport.clientHeight;}
function informPosition() {
  const canScroll=doc.kind==='reflow', offset=flowOffset();
  navigation({page:position,total:doc.pages,label:locationText(position),rtl:viewport.dir==='rtl',
    previous:position>0 || canScroll&&offset>2 || prefs.view==='columns'&&column>0,
    next:position<doc.pages-1 || canScroll&&offset<flowLimit()-2 || prefs.view==='columns'&&column<columns.length-1});
  updateBookmark();updateGuide();
}
async function createSheet(n,w) {
  if(doc.format==='pdf') {
    if(!pdf)pdf=openPdf(origin+'/file',offlineFile).catch(error=>{pdf=null;throw error;});
    const sheet=await drawPdf(await pdf,n,w,prefs.zoom);
    if(!sheet.querySelector('.textLayer span')) {
      const blocks=await readData('boxes/'+n,()=>api(resource+'/pages/'+n+'/text')).catch(()=>[]);
      if(blocks.length)overlay(sheet,blocks);
    }
    return sheet;
  }
  const sheet=el('div',null,'sheet'),img=el('img');sheet.dataset.page=n;
  const path=resource+'/pages/'+n+'/img';
  const response=await readData('image/'+n,async()=>(await api(path)).blob());
  img.src=URL.createObjectURL(response);img.dataset.temporaryUrl=img.src;img.alt=t('page')+' '+(n+1);await img.decode();
  const width=w*prefs.zoom;sheet.style.width=width+'px';sheet.style.height=width*img.naturalHeight/img.naturalWidth+'px';sheet.append(img);
  const blocks=await readData('boxes/'+n,()=>api(resource+'/pages/'+n+'/text')).catch(()=>[]);overlay(sheet,blocks);return sheet;
}
function cleanSection(html,n) {
  const body=new DOMParser().parseFromString(html,'text/html').body;
  for(const element of body.querySelectorAll('[src],[href]')) {
    for(const attr of ['src','href']){
      const val=element.getAttribute(attr);if(!val || val.startsWith('#'))continue;
      const resolved=new URL(val,location.origin+origin+'/sections/'+n);
      if(attr==='href' && element.tagName==='A' && /^[0-9]+(#rd-[^ ]+)?$/.test(val)){
        element.dataset.section=String(parseInt(val,10));element.setAttribute(attr,resolved.hash||'#');continue;
      }
      if(resolved.origin===location.origin && resolved.pathname.startsWith(origin+'/resources/'))element.setAttribute(attr,resolved.pathname+resolved.hash);
      else element.removeAttribute(attr);
    }
  }
  return body;
}
const readAsset=path=>readData('asset/'+path,async()=>(await api(path.slice('/api/v1'.length))).blob());

// rd-format's CSS parser has already resolved every font source to a flat,
// content-addressed resource. Only those generated references need rebasing
// when the saved stylesheet is opened from a Blob on this device.
const publicationFont=/url\("([0-9a-f]{64}\.(?:woff2?|ttf|otf))"\)/g;
function publicationFonts(css) {
  return new Set(Array.from(css.matchAll(publicationFont),([,name])=>origin+'/resources/'+name));
}
async function savePublicationStyle(path) {
  const entry=key('publication-style/'+path);
  if(await cached(entry)!==undefined)return;
  const css=await (await api(path.slice('/api/v1'.length))).text();
  for(const fontPath of publicationFonts(css)){
    if(!await cached(key('asset/'+fontPath)))await readAsset(fontPath);
  }
  // Publish the offline copy only after all of its font files are on this device.
  await remember(entry,css);
}
async function savedStyleURL(path) {
  if(linkedBlobs.has(path))return linkedBlobs.get(path);
  const css=await cached(key('publication-style/'+path));
  if(css===undefined)return path;
  for(const fontPath of publicationFonts(css)){
    if(linkedBlobs.has(fontPath))continue;
    const data=await cached(key('asset/'+fontPath));
    if(data)linkedBlobs.set(fontPath,URL.createObjectURL(data));
  }
  const local=css.replace(publicationFont,(_,name)=>{
    const fontPath=origin+'/resources/'+name;
    return 'url("'+(linkedBlobs.get(fontPath)||fontPath)+'")';
  });
  const url=URL.createObjectURL(new Blob([local],{type:'text/css'}));
  linkedBlobs.set(path,url);
  return url;
}
async function publicationStyles(body,download=false) {
  for(const link of body.querySelectorAll('link[rel~="stylesheet"][href]')){
    const path=link.getAttribute('href');
    if(!path.startsWith(origin+'/resources/'))continue;
    if(download)await savePublicationStyle(path);
    else link.href=await savedStyleURL(path);
  }
}
async function sectionAssets(body,attach) {
  const paths=new Set([...body.querySelectorAll('img[src]')].map(img=>img.getAttribute('src')));
  for(const path of paths){
    if(!path.startsWith(origin+'/resources/'))continue;
    const data=await readAsset(path);
    if(!attach)continue;
    if(!linkedBlobs.has(path))linkedBlobs.set(path,URL.createObjectURL(data));
    for(const img of body.querySelectorAll('img[src]'))if(img.getAttribute('src')===path)img.src=linkedBlobs.get(path);
  }
  await publicationStyles(body,!attach);
}
async function showPage(target,para=0,{end=false,anchor,animate=false}={}) {
  if(!doc)return;
  const n=Math.max(0,Math.min(doc.pages-1,Number(target)||0)),version=++renderVersion;
  requestedPosition=n;
  loadController?.abort();loadController=new AbortController();
  const body=document.createDocumentFragment();
  if(n!==position)column=0;
  const reflow=doc.kind==='fixed'&&prefs.view==='reflow';
  if(reflow){
    const sheet=await createSheet(n,Math.max(320,viewport.clientWidth));
    const lines=[...sheet.querySelectorAll('.textLayer span,.boxes span')].map(span=>span.textContent.trim()).filter(Boolean);
    body.append(el('h2',t('page')+' '+(n+1)),el('p',lines.join(' ')||t('no-text')));
  }else if(doc.kind==='fixed'){
    const spread=prefs.mode==='spread'&&prefs.view!=='columns'&&!narrow.matches&&n+1<doc.pages;
    const width=Math.max(200,(viewport.clientWidth-(spread?36:24))/(spread?2:1));
    for(const index of (spread?[n,n+1]:[n])){
      const sheet=await createSheet(index,width);
      let rect=[0,0,1,1];
      if(prefs.view==='trim'||prefs.view==='columns'){
        const layoutKey='layout/'+index;
        const bounds=await cached(key(layoutKey))||await readData(layoutKey,async()=>api(resource+'/pages/'+index+'/layout',{method:'POST',body:await preview(sheet)}));
        columns=bounds.columns||[];
        if(article.dir==='rtl')columns=[...columns].reverse();
        rect=(prefs.view==='columns'&&columns[column])||bounds.crop;
      }
      body.append(frame(sheet,rect,width*prefs.zoom,prefs.fit==='height'?(viewport.clientHeight-24)*prefs.zoom:Infinity));
    }
  }else{
    const html=await readData('section/'+n,async()=>(await api(resource+'/sections/'+n,{signal:loadController.signal})).text());
    const section=cleanSection(html,n);
    await sectionAssets(section,true);
    body.append(...section.childNodes);
  }
  if(version!==renderVersion)return;
  position=n;paragraph=para;article.className=doc.kind==='fixed'&&!reflow?'fixed '+prefs.theme:'';
  if(doc.kind==='reflow')layoutSection();
  for(const img of article.querySelectorAll('[data-temporary-url]'))URL.revokeObjectURL(img.dataset.temporaryUrl);
  article.replaceChildren(body);viewport.scrollTo(0,0);
  savedRange=null;$('selection').hidden=true;
  if(end){
    if(horizontalFlow())viewport.scrollLeft=(viewport.dir==='rtl'?-1:1)*flowLimit();else viewport.scrollTop=flowLimit();
    paragraph=visibleParagraph();
  }else if(para>0)paragraphs()[para]?.scrollIntoView({block:'start',inline:'nearest'});
  if(doc.kind==='fixed')viewport.classList.toggle('swipe-pages',viewport.scrollWidth<=viewport.clientWidth+2);
  paintAnnotations();
  if(anchor?.quote){
    const range=rangeIn(article,anchor.quote,anchor);
    range?.startContainer.parentElement.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  informPosition();queuePosition();
  if(animate && canAnimate() && article.animate)turnMotion=article.animate([{opacity:.88},{opacity:1}],{duration:95,easing:'ease-out'});
}
function layoutSection() {
  article.classList.toggle('paged',prefs.mode==='paged');
  article.classList.toggle('vertical',prefs.direction==='vertical');
  viewport.classList.toggle('swipe-pages',prefs.mode==='paged'&&prefs.direction!=='vertical');

  if(!article.classList.contains('paged'))return;
  const style=getComputedStyle(article);
  article.style.setProperty('--column-gap',parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+'px');
}
function visibleParagraph() {
  if(doc.kind!=='reflow')return 0;
  const box=viewport.getBoundingClientRect(),top=box.top+(document.body.classList.contains('immersive')?8:document.querySelector('.top').offsetHeight+4);
  const ps=paragraphs(),i=ps.findIndex(p=>Array.from(p.getClientRects()).some(r=>r.bottom>top&&r.top<box.bottom&&r.right>box.left+3&&r.left<box.right-3));
  return i<0?Math.min(paragraph,Math.max(0,ps.length-1)):i;
}
function failed(err){
  if(err.name==='AbortError')return;
  const box=el('div',null,'form');
  const message=err.status===404?t('missing-book'):errorText(err);
  box.append(el('p',message));
  if(id)box.append(button(t('retry'),()=>ready?showPage(requestedPosition).catch(failed):location.reload()));
  if(doc){const link=el('a',t('original'));link.href=origin+'/file';link.download=doc.title+'.'+doc.format;box.append(link);}
  article.replaceChildren(box);
  setImmersive(false);
}
function go(step) {
  if(!doc||dialog.open||!ready)return;
  const now=performance.now(), animate=now-lastTurn>=200 && canAnimate();lastTurn=now;turnMotion?.cancel();
  if(requestedPosition===position){
    if(doc.kind==='fixed'&&prefs.view==='columns'&&column+step>=0&&column+step<columns.length){
      column+=step;showPage(position,0,{animate}).catch(failed);return;
    }
    const offset=flowOffset();
    if(doc.kind==='reflow'&&(step>0?offset<flowLimit()-2:offset>2)){
      if(horizontalFlow())viewport.scrollBy((viewport.dir==='rtl'?-1:1)*step*viewport.clientWidth,0);
      else viewport.scrollBy(0,step*(viewport.clientHeight-64));
      return;
    }
  }
  const stride=doc.kind==='fixed'&&prefs.mode==='spread'&&prefs.view!=='columns'&&!narrow.matches?2:1;
  const target=Math.max(0,Math.min(doc.pages-1,requestedPosition+step*stride));
  if(target!==requestedPosition)showPage(target,0,{end:step<0&&doc.kind==='reflow',animate}).catch(failed);
}
function selection() {
  const s=getSelection();
  if(!s?.rangeCount||s.isCollapsed||!article.contains(s.anchorNode)||!article.contains(s.focusNode))return null;
  return s.getRangeAt(0).cloneRange();
}
function capture(r) {
  const quote=r.toString().slice(0,12000);
  const node=r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement;
  const scope=node.closest('.sheet')||article,pre=r.cloneRange();pre.selectNodeContents(scope);pre.setEnd(r.startContainer,r.startOffset);
  const post=r.cloneRange();post.selectNodeContents(scope);post.setStart(r.endContainer,r.endOffset);
  const loc=locator(Number(scope.dataset.page??position),Math.max(0,paragraphs().indexOf(node.closest('p,li,h1,h2,h3,blockquote'))));
  loc.anchor={quote,prefix:pre.toString().slice(-24),suffix:post.toString().slice(0,24)};
  if(doc.kind==='fixed'){const box=scope.getBoundingClientRect(),rect=r.getBoundingClientRect();loc.rect=[(rect.left-box.left)/box.width,(rect.top-box.top)/box.height,(rect.right-box.left)/box.width,(rect.bottom-box.top)/box.height].map(v=>Math.min(1,Math.max(0,v)));}
  return {quote,locator_start:loc,locator_end:loc};
}
async function saveAnnotation(a,remove=false) {
  if(!owns(a)||await activeOwner()!==owner)throw Error(t('note-read-only'));
  const data={...a,device_id:device};delete data.seq;delete data.author_id;
  const time=Date.now();
  await enqueue({op_id:uid(),owner,created:time,hlc:{millis:time,counter:0},entity:'annotation',id:a.id,doc_id:id,op:remove?'delete':'upsert',base_seq:a.seq||0,data});
  annotations=annotations.filter(x=>x.id!==a.id||!owns(x));if(!remove)annotations.push(a);
  await remember(key('annotations'),annotations);getSelection()?.removeAllRanges();savedRange=null;$('selection').hidden=true;paintAnnotations();
  try{await flush();}catch(error){if(error.status)throw error;notice(t('offline-changes'));}
}
async function flush() {
  if(flushing)return flushing;
  const send=async()=>{
    let touched=false;
    while(await activeOwner()===owner){
      const [op]=await changes(owner);if(!op)break;
      const {owner:_,created:__,after:___,...change}=op;
      const reply=await api('/sync/push',json('POST',{device_id:device,changes:[change]}));
      await acknowledge(op,reply.results[0]);
      if(op.doc_id===id&&op.entity==='annotation')touched=true;
    }
    if(touched && await activeOwner()===owner){
      annotations=await readAnnotations();paintAnnotations();
    }
  };
  flushing=(navigator.locks?navigator.locks.request('lampbean-sync/'+owner,send):send()).finally(()=>flushing=null);
  return flushing;
}
function owns(a){return !!owner && a.author_id===owner;}
function markedAnnotation(mark){return annotations.find(a=>a.id===mark.dataset.markId && (a.author_id||'')===mark.dataset.authorId);}
async function readAnnotations(){
  // Older servers and cached lists contain only this account's private notes.
  const rows=await readData('annotations',()=>api(resource+'/annotations'));
  const legacyPrivate=rows.every(a=>!Object.hasOwn(a,'author_id'));
  return legacyPrivate?rows.map(a=>({...a,author_id:owner})):rows;
}
function edit(a,fromReview=false,opener=document.activeElement) {
  if(!owns(a))return;
  const root=modal(a.type==='bookmark'?'bookmark-item':'note',opener),quote=el('blockquote',a.quote),form=el('form',null,'form'),label=el('label',t('note')),area=el('textarea');
  area.rows=4;area.maxLength=16000;area.value=a.note||'';label.append(area);let color=a.color||'yellow';
  const swatches=el('div',null,'colors actions');swatches.setAttribute('role','group');swatches.setAttribute('aria-label',t('selection-color'));
  for(const [name,hex] of Object.entries(colors)){
    const b=button('',()=>{color=name;for(const node of swatches.children)node.setAttribute('aria-pressed',String(node===b));});
    b.style.setProperty('--swatch',hex);b.setAttribute('aria-label',t(name));b.setAttribute('aria-pressed',String(name===color));swatches.append(b);
  }
  const finish=()=>fromReview?notesPanel():closePanel();
  const actions=el('div',null,'actions'),save=el('button',t('save'),'primary');save.type='submit';actions.append(save);
  if(annotations.some(existing=>existing.id===a.id&&owns(existing)))actions.append(button(t('delete'),async()=>{
    try{await saveAnnotation(a,true);finish();notice(t('deleted'),t('undo'),()=>saveAnnotation(a).then(()=>{if(dialog.open)notesPanel();}).catch(e=>notice(errorText(e))));}catch(e){notice(errorText(e));}
  }));
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await saveAnnotation({...a,color,note:area.value,type:a.type==='bookmark'?'bookmark':area.value.trim()?'note':'highlight'});finish();}catch(e){notice(errorText(e));}finally{save.disabled=false;}};
  form.append(label);if(a.type!=='bookmark')form.append(swatches);form.append(actions);if(a.quote)root.append(quote);root.append(form);area.focus();
}
function notesPanel() {
  const root=modal('notebook');
  const ordered=[...annotations].sort((a,b)=>indexOf(a)-indexOf(b)||(a.locator_start.para||0)-(b.locator_start.para||0));
  const rows=ordered.map(note=>{
    const page=indexOf(note);
    const label=t(note.type==='bookmark'?'bookmark-item':note.note?'note-item':'highlight-item');
    return {note,location:label+' · '+locationText(page),excerpt:note.note||note.quote||chapterAt(page)?.title||t('bookmark-item')};
  });
  unmountPanel=controls.noteList(root,{rows,t,open:openPosition,owns,edit:note=>edit(note,true)});
}
function queuePosition(){
  clearTimeout(progressTimer);
  progressTimer=setTimeout(()=>writePosition().catch(e=>notice(errorText(e))),250);
}
async function writePosition() {
  if(!doc||!owner)return;
  const local={device_id:device,locator:locator(),percent:Math.min(100,Math.round((position+(doc.pages===1?1:0))/Math.max(doc.pages-1,1)*100))};
  await remember(key('position'),local);
  const time=Date.now();
  await enqueue({op_id:uid(),owner,created:time,hlc:{millis:time,counter:0},entity:'progress',id:device,doc_id:id,op:'upsert',base_seq:0,data:local});
  try{await flush();}catch(e){if(e.status)throw e;}
}
function findPanel() {
  const root=modal('find'),l=el('label',t('search-query')),input=el('input'),rows=el('div',null,'list');
  input.type='search';l.append(input);root.append(l,rows);input.focus();let timer;
  input.oninput=()=>{clearTimeout(timer);const query=input.value.trim();if(!query){rows.replaceChildren();return}
    timer=setTimeout(async()=>{
      try{
        const hits=await api('/search?doc='+encodeURIComponent(id)+'&q='+encodeURIComponent(query));if(input.value.trim()!==query)return;
        rows.replaceChildren();if(!hits.length)rows.append(el('p',t('no-results'),'subtle'));
        for(const hit of hits)listItem(rows,hit.quote,()=>{searchTerm=query;openPosition(hit.locator);});
      }catch(e){rows.textContent=errorText(e);}
    },180);
  };
}
async function downloadOffline() {
  if(doc.format==='pdf'){
    const data=await (await api(resource+'/file')).arrayBuffer();await remember(key('file'),data);offlineFile=data;
  }else for(let n=0;n<doc.pages;n++){
    if(doc.kind==='reflow'){
      const html=await readData('section/'+n,async()=>(await api(resource+'/sections/'+n)).text());
      await sectionAssets(cleanSection(html,n),false);
    }
    else{await readData('image/'+n,async()=>(await api(resource+'/pages/'+n+'/img')).blob());await readData('boxes/'+n,()=>api(resource+'/pages/'+n+'/text')).catch(()=>[]);}
  }
  if(doc.kind==='reflow')await publicationStyles(article);
  notice(t('saved-offline'));
}
function toolsPanel() {
  const root=modal('layout-tools'),items=el('div',null,'list');root.append(items);
  items.append(button(t('notes'),notesPanel),button(t('save-offline'),async e=>{e.currentTarget.disabled=true;try{await downloadOffline();closePanel()}catch(error){notice(errorText(error));toolsPanel();}}));
  const link=(label,href,filename)=>{const a=el('a',t(label),'action');a.href=href;a.download=filename;items.append(a);};
  link('open-file',origin+'/file',doc.title+'.'+doc.format);link('export',origin+'/notes.md',doc.title+'.md');
  if(doc.format==='pdf')link('annotated-pdf',origin+'/annotated.pdf',doc.title+'.annotated.pdf');
  if(serviceMode==='server')items.append(button(t('open-device'),async()=>{
    try{
      const url=new URL('/reader',location.origin);url.search=new URLSearchParams({id,page:String(position),lang});
      const res=await api('/transfer/qr',json('POST',{url:url.href})),img=el('img',null,'qr'),src=URL.createObjectURL(await res.blob());
      img.src=src;img.alt=t('open-device');const dest=modal('open-device');dest.append(img,el('p',t('same-account'),'subtle'));
      if(navigator.clipboard)dest.append(button(t('copy-link'),()=>navigator.clipboard.writeText(url.href).catch(e=>notice(errorText(e)))));
      dialog.addEventListener('close',()=>URL.revokeObjectURL(src),{once:true});
    }catch(e){notice(errorText(e));}
  }));
  if(doc.kind==='fixed'){items.append(button(t('ocr'),()=>api(resource+'/ocr?page='+position,{method:'POST'}).then(()=>{closePanel();notice(t('ocr-queued'))}).catch(e=>notice(errorText(e)))));link('searchable-pdf',origin+'/searchable.pdf',doc.title+'.pdf');}
}
function placeSelection() {
  const toolbar=$('selection'),r=selection();
  if(r)noteCards?.close();
  if(!r||dialog.open){
    if(!toolbar.contains(document.activeElement))toolbar.hidden=true;
    return;
  }
  savedRange=r;
  if(lastTouch)lastTouch.selected=true;
  const view=window.visualViewport,left=view?.offsetLeft||0,top=view?.offsetTop||0;
  const right=left+(view?.width||innerWidth),bottom=top+(view?.height||innerHeight);
  const rects=Array.from(r.getClientRects()).filter(b=>b.width&&b.height&&b.right>left&&b.left<right&&b.top<bottom&&b.bottom>top);
  if(!rects.length){toolbar.hidden=true;return;}
  toolbar.hidden=false;
  const first=rects[0],last=rects.at(-1),h=toolbar.offsetHeight,w=toolbar.offsetWidth;
  const chrome=!document.body.classList.contains('immersive');
  const ceiling=Math.max(top+6,chrome?document.querySelector('.top').getBoundingClientRect().bottom+4:0);
  const floor=Math.min(bottom-6,chrome?document.querySelector('.bottom').getBoundingClientRect().top-4:bottom);
  const above=first.top-9-h;
  const y=above>=ceiling?above:Math.min(last.bottom+9,floor-h);
  toolbar.style.top=Math.max(top+5,y)+'px';
  toolbar.style.left=Math.max(left+5,Math.min(right-w-5,(first.left+first.right-w)/2))+'px';
}
function wire(){
  let clickGesture, textClick;
  const interactive='a,button,input,select,textarea,summary,[contenteditable=true]';
  viewport.addEventListener('pointerdown',e=>{
    activity=Date.now();clickGesture=null;
    if(!e.isPrimary||e.button!==0){lastTouch=null;return;}
    lastTouch={id:e.pointerId,x:e.clientX,y:e.clientY,at:performance.now(),top:viewport.scrollTop,left:viewport.scrollLeft,selected:!!selection()};
  });
  viewport.addEventListener('pointercancel',()=>{lastTouch=null;clickGesture=null;});
  viewport.addEventListener('contextmenu',()=>{if(lastTouch)lastTouch.selected=true;clearTimeout(textClick);});
  viewport.addEventListener('pointerup',e=>{
    const g=lastTouch;lastTouch=null;
    if(!g||g.id!==e.pointerId||g.selected||selection()||performance.now()-g.at>420||dialog.open)return;
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(Math.abs(viewport.scrollTop-g.top)>4||Math.abs(viewport.scrollLeft-g.left)>4)return;
    if(Math.abs(dx)>60&&Math.abs(dy)<32 && viewport.classList.contains('swipe-pages') && !e.target.closest(interactive+',img,mark')){
      go((dx<0?1:-1)*(viewport.dir==='rtl'?-1:1));return;
    }
    if(Math.abs(dx)<=8&&Math.abs(dy)<=8)clickGesture={type:e.pointerType,at:performance.now()};
  });
  viewport.addEventListener('click',async e=>{
    const link=e.target.closest('a[href]'),img=e.target.closest('img'),marked=e.target.closest('mark[data-mark-id]');
    if(link && article.contains(link)&&doc.kind==='reflow'&&link.closest('.rd-book'))e.preventDefault();
    if(!ready||dialog.open||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    const gesture=clickGesture;clickGesture=null;
    const keyboard=e.detail===0;
    if(!keyboard&&(!gesture||performance.now()-gesture.at>650||selection()))return;
    if(keyboard && marked && markedAnnotation(marked)?.note){noteCards.show(marked,'focus');return;}
    if(link&&link.closest('.rd-book')&&doc.kind==='reflow'){
      const target=link.dataset.section?Number(link.dataset.section):position;
      const fragment=link.getAttribute('href').replace(/^#/,'');
      if(target<0||target>=doc.pages)return;
      try{
        if(fragment && (link.closest('sup')||link.getAttribute('role')==='doc-noteref')){
          let node=article;
          if(target!==position){const html=await readData('section/'+target,async()=>(await api(resource+'/sections/'+target)).text());node=cleanSection(html,target);}
          const note=node.querySelector('#'+CSS.escape(fragment));
          if(note){modal('footnote',link).append(el('p',note.textContent));return;}
        }
        const back=locator();await showPage(target);
        if(fragment)article.querySelector('#'+CSS.escape(fragment))?.scrollIntoView({block:'start'});
        notice(t('return-position'),t('jump'),()=>openPosition(back,false));
      }catch(error){notice(errorText(error));}
      return;
    }
    if(img&&doc.kind==='reflow'){
      const big=el('img');big.src=img.src;big.alt=img.alt;modal('illustration',viewport).append(big);return;
    }
    if(keyboard||e.target.closest(interactive))return;
    clearTimeout(textClick);
    const box=viewport.getBoundingClientRect(),x=(e.clientX-box.left)/box.width;
    const inText=e.target.closest('p,li,h1,h2,h3,h4,blockquote,pre,figcaption,mark,.textLayer span,.boxes span');
    const waitForDoubleClick=gesture.type==='mouse'&&(inText||doc.kind==='fixed'&&x>=1/3&&x<=2/3);
    if(waitForDoubleClick&&e.detail>1)return;
    function tap(){
      if(selection()||dialog.open)return;
      const annotation=marked&&markedAnnotation(marked);
      if(annotation){
        if(annotation.note)noteCards.show(marked,'press',{x:e.clientX,y:e.clientY});
        else if(owns(annotation))edit(annotation,false,marked);
        return;
      }
      if(x<1/3||x>2/3)go((x<1/3?-1:1)*(viewport.dir==='rtl'?-1:1));
      else setImmersive(!document.body.classList.contains('immersive'),true);
    }
    // A mouse double-click selects a word (or changes the PDF fit on blank paper).
    if(waitForDoubleClick)textClick=setTimeout(tap,235);
    else tap();
  });
  viewport.addEventListener('wheel',e=>{
    if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();
    const delta=Math.sign(-e.deltaY);
    if(doc.kind==='fixed')prefs.zoom=Math.max(.6,Math.min(2.5,prefs.zoom+delta*.1));
    else prefs.size=Math.max(14,Math.min(40,prefs.size+delta));
    applyPrefs();showPage(position,paragraph).catch(failed);
  },{passive:false});
  viewport.addEventListener('dblclick',e=>{
    const rect=viewport.getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width;
    if(doc.kind!=='fixed'||x<1/3||x>2/3||selection()||e.target.closest('.textLayer span,.boxes span'))return;
    prefs.fit=prefs.fit==='width'?'height':'width';applyPrefs();showPage(position).catch(failed);
  });
  $('reveal').onclick=()=>{setImmersive(false);$('toc').focus({preventScroll:true});};
  $('dismiss').onclick=closePanel;
  dialog.addEventListener('cancel',e=>{e.preventDefault();closePanel();});
  dialog.addEventListener('click',e=>{
    const b=dialog.getBoundingClientRect();
    if(e.target===dialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))closePanel();
  });
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    unmountPanel?.();unmountPanel=null;
    const target=sheetOpener?.isConnected&&!sheetOpener.closest('[inert],[hidden]')?sheetOpener:viewport;
    if(!noteCards.restoreFocus(sheetOpener))target.focus({preventScroll:true});
    placeSelection();
  });
  $('find').onclick=findPanel;$('tools').onclick=toolsPanel;$('review').onclick=notesPanel;
  $('bookmark').onclick=async()=>{
    paragraph=visibleParagraph();const b=$('bookmark'),found=currentBookmark();b.disabled=true;
    try{await saveAnnotation(found||{id:uid(),author_id:owner,type:'bookmark',quote:'',note:'',color:'yellow',tags:[],locator_start:locator()},!!found);}
    catch(e){notice(errorText(e));}finally{b.disabled=false;}
  };
  document.addEventListener('selectionchange',placeSelection);
  window.visualViewport?.addEventListener('resize',placeSelection);
  $('selection').addEventListener('mousedown',e=>e.preventDefault());
  $('highlight').onclick=async()=>{
    if(!savedRange)return;
    const a={id:uid(),author_id:owner,type:'highlight',color:'yellow',note:'',tags:[],...capture(savedRange)};
    try{await saveAnnotation(a);notice(t('highlighted'),t('add-note'),()=>edit(annotations.find(x=>x.id===a.id&&owns(x))||a));}
    catch(e){notice(errorText(e));}
  };
  $('note').onclick=()=>{if(savedRange)edit({id:uid(),author_id:owner,type:'note',note:'',color:'yellow',tags:[],...capture(savedRange)});};
  $('copy').onclick=async()=>{
    if(!savedRange)return;
    if(navigator.clipboard)try{await navigator.clipboard.writeText(savedRange.toString());notice(t('copied'));return;}catch{}
    const text=getSelection();text.removeAllRanges();text.addRange(savedRange);
    notice(t(document.execCommand('copy')?'copied':'copy-selection-manual'));
  };
  viewport.addEventListener('scroll',()=>{
    activity=Date.now();clearTimeout(textClick);clearTimeout(scrollTimer);
    if(!$('selection').hidden)placeSelection();
    scrollTimer=setTimeout(()=>{paragraph=visibleParagraph();informPosition();queuePosition();},110);
  });
  document.addEventListener('keydown',e=>{
    activity=Date.now();
    if(dialog.open||e.defaultPrevented||e.target.closest('#note-preview,input,textarea,select,[contenteditable=true]'))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();findPanel();return;}
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.key==='F10'&&e.shiftKey&&selection()){e.preventDefault();$('highlight').focus({preventScroll:true});return;}
    if(e.key==='Escape'){
      e.preventDefault();
      if(selection()){getSelection().removeAllRanges();viewport.focus({preventScroll:true});}
      else if(document.body.classList.contains('immersive'))$('reveal').click();
      else exitPage();
      return;
    }
    if(e.key.toLowerCase()==='c'&&!e.shiftKey){e.preventDefault();setImmersive(!document.body.classList.contains('immersive'),true);return;}
    if(selection()||e.key===' '&&e.target.closest(interactive))return;
    if(e.key==='Enter'&&e.target===viewport){e.preventDefault();setImmersive(!document.body.classList.contains('immersive'),true);return;}
    let step={ArrowRight:1,ArrowLeft:-1,PageDown:1,PageUp:-1,' ':e.shiftKey?-1:1}[e.key];
    if(step===undefined)return;
    if(e.key.startsWith('Arrow')&&viewport.dir==='rtl')step*=-1;
    e.preventDefault();go(step);
  });
  window.addEventListener('online',()=>flush().catch(e=>notice(errorText(e))));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)writePosition().catch(()=>{});else activity=Date.now();});
  setInterval(()=>{if(!document.hidden&&Date.now()-activity<30000)api('/sessions/heartbeat',json('POST',{doc_id:id,device_id:device,page:position,active:true})).catch(()=>{});},20000);
  let resize,lastWidth=viewport.clientWidth;window.addEventListener('resize',()=>{if(dialog.open&&lastWidth===viewport.clientWidth)return;lastWidth=viewport.clientWidth;clearTimeout(resize);resize=setTimeout(()=>{if(doc.kind==='fixed'||prefs.mode==='paged')showPage(position,paragraph).catch(failed);},160);});
}
async function init() {
  if(!id)throw Error(t('no-doc'));
  try {const me=await api('/me');owner=me.id;await setOwner(owner);}
  catch(e){if(e.status){if(e.status===401)await signOut();throw e;}owner=await activeOwner();if(!owner)throw e;}
  device=localStorage.getItem('lampbean.device')||uid();localStorage.setItem('lampbean.device',device);
  try{prefs={...defaults,...JSON.parse(localStorage.getItem(key('settings'))||'{}')};}catch{prefs={...defaults};}
  let status;
  [doc,toc,annotations,fonts,status]=await Promise.all([
    readData('meta',()=>api(resource)),readData('toc',()=>api(resource+'/toc')),
    readAnnotations(),readData('fonts',()=>api('/fonts')).catch(()=>[]),
    readData('service-mode',()=>api('/status')).catch(()=>null)
  ]);
  serviceMode=status?.mode;
  for(const op of await changes(owner))if(op.entity==='annotation'&&op.doc_id===id){
    annotations=annotations.filter(a=>a.id!==op.id||!owns(a));
    if(op.op!=='delete')annotations.push({...op.data,author_id:op.owner,seq:op.base_seq});
  }
  const remote=await readData('remote-progress',()=>api(resource+'/progress')).catch(()=>null);
  const local=await cached(key('position'));
  const saved=local||(remote?.device_id===device?remote:null);
  offlineFile=await cached(key('file'));$('title').textContent=doc.title;$('author').textContent=doc.authors||doc.format.toUpperCase();document.title=windowTitle(doc.title);
  if(doc.kind==='fixed' && prefs.mode==='scroll')prefs.mode='paged';applyPrefs();setImmersive(prefs.immersive);wire();
  await showPage(params.has('page')?Number(params.get('page')):saved?.locator?.page??saved?.locator?.section??0,params.has('page')?0:saved?.locator?.para??0);
  ready=true;document.body.classList.add('ready');
  if(params.get('panel')==='appearance' && doc.kind==='reflow'){
    setImmersive(false);
    prefsPanel();
    panel.querySelector('.reader-type-picker select')?.focus({preventScroll:true});
    const address=new URL(location.href);address.searchParams.delete('panel');history.replaceState(history.state,'',address);
  }
  if(remote&&remote.device_id!==device&&remote.percent>(local?.percent||0)+3)notice(t('other-device'),t('jump'),()=>openPosition(remote.locator,false));
  await flush().catch(()=>{});
}
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('/sw.js',{type:'module'}).catch(()=>{});
  navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='signed-out'){ready=false;clearTimeout(progressTimer);article.replaceChildren();if(dialog.open)dialog.close();localStorage.removeItem('lampbean.last-owner');location.replace('/');}});
}
function entryError(error){
  document.body.classList.add('entry-error');setImmersive(false);
  for(const node of document.querySelectorAll('.bar button:not([data-back]),.bar input'))node.disabled=true;
  if(error.status!==401)failed(error);
}
export function startReader(ui){
  controls=ui;decorateIcons();
  noteCards=ui.notePreview({article,t,lookup:markedAnnotation,owns,edit:(note,mark)=>edit(note,false,mark),
    canOpen:()=>ready&&!dialog.open&&!selection()});
  navigation=ui.navigation(document.querySelector('.bottom'),{t,turn:go,jump:page=>showPage(page).catch(failed),contents:openContents,settings:prefsPanel});
  init().catch(entryError);
}
