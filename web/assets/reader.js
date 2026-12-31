import {firstVisibleBlock,paragraphSelector,replaceSection,sectionBlocks} from './reader-paragraphs.js';
import {focusReader} from './reader-focus.js';
import {observeImages} from './reader-images.js';
import {ocrPanel} from './reader-ocr.js';
import {otherDevicePlace, samePlace} from './reader-handoff.js';
import { $, api, button, el, errorText, exitPage, json, lang, showError, t, uid, windowTitle } from './common.js';
import { applyReadingType } from './reader-type.js';
import { readTapZones, tapZone } from './reader-taps.js';
import { readingClock } from './reader-clock.js';
import { skimPanel, pageThumbnail } from './reader-journey.js';
import { readerOutline } from './reader-outline.js';
import {readingAssistant} from './reader-assistant.js';
import {dictionaryState, lookupDictionary, watchDictionary} from './reader-dictionary.js';
import {passageHit, searchSavedBook} from './reader-find.js';
import {drawingBounds, drawingTools, graphical} from './reader-drawing.js';
import {reflowSurface,currentReflowSurface,reflowShapeLocator,resolveReflowShape} from './reflow-drawing.js';
import { markPins } from './reader-mark-pins.js';
import { activeOwner, shelfSession, readerSession, readerEntry, signOut, changes, enqueue, acknowledge } from './offline.js';
import { drawPdf, openPdf, overlay, preview, frame } from './pdf-page.js';

const params=new URLSearchParams(location.search), id=params.get('id');
const resource='/docs/'+encodeURIComponent(id), origin='/api/v1'+resource;
const article=$('article'), viewport=$('viewport'), panel=$('panel'), dialog=$('dialog');
const focus=focusReader(article,viewport);
const wideReader=matchMedia('(min-width: 1120px)');
const systemDark=matchMedia('(prefers-color-scheme: dark)');
const narrow=matchMedia('(max-width: 649px)');
const touchPhone=matchMedia('(pointer: coarse) and (max-width: 649px), (pointer: coarse) and (orientation: landscape) and (max-height: 519px)');
let owner,doc,toc=[],annotations=[],fonts=[],pdf,position=0,paragraph=0,savedRange,noticeTimer,renderVersion=0,progressTimer,activity=Date.now(),scrollTimer,lastTouch;
let prefs,tapZones,device,flushing,offlineFile,loadController,serviceMode;
let column=0,columns=[],searchTerm='',requestedPosition=0,ready=false;
let controls, navigation, unmountPanel, sheetOpener, sheetMotion, turnMotion, lastTurn=-Infinity;
let offlineDownload, offlinePercent, clock;
let offlineSaved=false, hasSavedSections=false;
let noteCards, refreshPins, pdfView, pdfToolbar, outline, panning=false;
const wholePdf=()=>doc?.format==='pdf' && prefs.view==='whole';
function facingFixed(){
  const enabled=doc.format==='pdf'?prefs.pdfFacing:prefs.mode==='spread';
  return enabled && !narrow.matches && viewport.clientWidth>=650 && ['whole','trim'].includes(prefs.view);
}
async function documentPdf(){
  if(!pdf)pdf=openPdf(origin+'/file',offlineFile,doc.size,error=>{pdf=null;failed(error);}).catch(error=>{pdf=null;throw error;});
  return pdf;
}
async function showPdf(n,anchor,version){
  article.className='fixed '+prefs.theme;
  document.body.classList.add('pdf-workspace');
  viewport.classList.toggle('swipe-pages',prefs.mode!=='scroll');
  if(!pdfView){
    pdfView=(async()=>{
      const [{workspace},document]=await Promise.all([import('./pdf-workspace.js'),documentPdf()]);
      return workspace({pdf:document,article,viewport,t,onError:failed,onPaint:paintDrawings,
        beforeDestination:()=>{const origin=snapshot();return ()=>recordJump(origin);},
        onPage(index){position=requestedPosition=index;paragraph=0;informPosition();queuePosition();},
        onZoom(scale){pdfToolbar?.scale(scale);},
        async onText(page,index){
          if(!page.querySelector('.textLayer span')&&!page.querySelector('.boxes')){
            const blocks=await readData('boxes/'+index,()=>api(resource+'/pages/'+index+'/text')).catch(()=>[]);
            if(blocks.length&&page.querySelector('canvas')){
              const rotate=rect=>{
                let [x,y,xx,yy]=rect;
                for(let i=0;i<(prefs.rotation||0);i+=90)[x,y,xx,yy]=[1-yy,x,1-y,xx];
                return [x,y,xx,yy];
              };
              overlay(page,blocks.map(block=>({...block,rect:rotate(block.rect)})));
            }
          }
          if(annotations.length||searchTerm)paintAnnotations(page);
        }});
    })().catch(e=>{pdfView=null;throw e;});
  }
  const view=await pdfView;
  if(version!==renderVersion)return;
  view.display(n,prefs,facingFixed());position=requestedPosition=n;paragraph=0;
  pdfToolbar?.options(prefs,facingFixed());informPosition();queuePosition();
  await view.painted;
  if(anchor?.quote){
    const scope=article.querySelector('[data-page="'+n+'"]');
    if(scope)rangeIn(scope,anchor.quote,anchor)?.startContainer.parentElement.scrollIntoView({block:'nearest'});
  }
}
async function zoomPdf(factor,origin){
  const view=await pdfView;
  if(!view)return;
  const scale=view.zoom(factor,origin);
  prefs.fit='actual';prefs.zoom=scale;storePrefs();pdfToolbar.options(prefs,facingFixed());
}
function pdfOption(name,value){
  prefs[name]=value;if(name==='fit')prefs.zoom=1;applyPrefs();showPage(position).catch(failed);
}
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const typePresets={
  compact:{size:18,leading:1.5,gap:.65},
  standard:{size:21,leading:1.55,gap:.85},
  large:{size:26,leading:1.65,gap:.9}
};
const linkedBlobs=new Map(), loadedFonts=new Map();
const key=field=>[owner,id,field].join('/');
let session;
const cached=entry=>readerEntry(session,'readonly',store=>store.get(entry),id);
const remember=(entry,value)=>readerEntry(session,'readwrite',store=>store.put(value,entry),id);
const defaults={theme:'system',font:'serif',...typePresets.standard,mode:'scroll',focusStyle:'dim',direction:'auto',zoom:1,view:'whole',fit:'width',contrast:1,align:'start',indent:0,margin:0,bookFonts:'off',immersive:true,highContrast:false,guide:false,facingPages:false,threeColumns:false,pdfFacing:false,originalPaper:false,weight:400,tracking:0,overlap:'1'};
function notice(text,action,fn,duration=action?7000:3500) {
  const box=$('notice');clearTimeout(noticeTimer);delete box.dataset.tapHint;delete box.dataset.newMark;box.hidden=false;box.replaceChildren(document.createTextNode(text));
  if(action)box.append(button(action,fn));
  noticeTimer=setTimeout(()=>box.hidden=true,duration);
}
function showTapHint() {
  const seenKey=owner+'/tap-hint-seen';
  if(!touchPhone.matches||!document.body.classList.contains('immersive')||localStorage.getItem(seenKey))return;
  notice(t(tapZones.action==='disabled'?'center-tap-hint':'tap-hint'),null,null,6500);
  $('notice').dataset.tapHint='';
  localStorage.setItem(seenKey,'1');
}
function dismissTapHint() {
  if($('notice').hasAttribute('data-tap-hint'))$('notice').hidden=true;
}
async function readData(name,fetchValue,preferSaved=false) {
  if(preferSaved){
    const saved=await cached(key(name));
    if(saved!==undefined)return saved;
  }
  try {const value=await fetchValue();await remember(key(name),value);return value;}
  catch(e){if(e.status||e.name==='AbortError')throw e;const saved=await cached(key(name));if(saved===undefined)throw e;return saved;}
}
function canAnimate() {
  return !window.lampbeanDisplay.enabled && !reducedMotion.matches && document.documentElement.dataset.input==='pointer';
}
function setImmersive(on,persist=false) {
  if(!on)dismissTapHint();
  document.body.classList.toggle('immersive',on);
  outline?.sync();
  for(const bar of document.querySelectorAll('.bar'))bar.inert=on;
  $('reveal').hidden=!on;
  if(on && document.activeElement?.closest('.bar,#reader-rail'))viewport.focus({preventScroll:true});
  if(persist){prefs.immersive=on;storePrefs();}
}
function animateSheet(closing) {
  sheetMotion?.cancel();
  if(!canAnimate()||!dialog.animate)return;
  const raised={opacity:1,transform:'translateY(0)'};
  const shift=narrow.matches?'translateY(14px)':'translateY(5px)';
  const resting={opacity:0,transform:shift};
  sheetMotion=dialog.animate(closing?[raised,resting]:[resting,raised],{duration:closing?100:150,easing:'cubic-bezier(.23,1,.32,1)'});
  return sheetMotion;
}
function closePanel() {
  if(!dialog.open)return;
  if(dialog.dataset.returnToNotebook){notesPanel(true);return;}
  const motion=animateSheet(true);
  if(motion)motion.onfinish=()=>dialog.close();else dialog.close();
}
function modal(label,opener=document.activeElement) {
  if(drawings?.active)drawings.clear();
  clock?.pause();
  noteCards?.close();
  $('selection').hidden=true;
  $('panel-title').textContent=t(label);
  $('panel-context').hidden=true;
  unmountPanel?.();unmountPanel=null;panel.replaceChildren();
  delete dialog.dataset.returnToNotebook;
  dialog.dataset.panel=label;
  if(label!=='appearance')dialog.classList.remove('rail-settings');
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
const backward=[], forward=[];
function snapshot(){return locator(position,visibleParagraph());}
function appendPlace(stack,loc){
  const previous=stack.at(-1);
  if(previous && previous.page===loc.page && previous.section===loc.section && previous.para===loc.para)return;
  stack.push(loc);if(stack.length>32)stack.shift();
}
function recordJump(loc){
  appendPlace(backward,loc);forward.length=0;
  notice(t('return-position'),t('jump'),()=>travel(backward,forward));
}
async function moveTo(loc){
  const page=loc.page??loc.section??0;
  const expected=renderVersion+1;
  await showPage(page,loc.para??0,{anchor:loc.anchor});
  return renderVersion===expected;
}
async function travel(from,to){
  if(!from.length)return;
  const dest=from.at(-1),here=snapshot();
  closePanel();
  try{
    if(await moveTo(dest)){
      from.pop();appendPlace(to,here);$('notice').hidden=true;
    }
  }catch(error){failed(error);}
}
async function openPosition(loc,rememberOrigin=true){
  const here=snapshot();
  closePanel();
  try{
    if(await moveTo(loc) && rememberOrigin && ((loc.section??loc.page)!==positionOf(here) || (loc.para??0)!==(here.para??0) || loc.anchor))recordJump(here);
  }catch(error){failed(error);}
}
function positionOf(loc){return loc.page??loc.section??0;}
function jumpIndex(index){return openPosition(doc.kind==='fixed'?{page:index}:{section:index});}
function openSkim(){
  if(!ready)return;
  const root=modal('skim',document.body.classList.contains('immersive')?document.activeElement:$('position'));
  const trail=[];
  if(backward.length)trail.push({label:'return-position',location:backward.at(-1),activate:()=>travel(backward,forward)});
  if(forward.length)trail.push({label:'forward-position',location:forward.at(-1),activate:()=>travel(forward,backward)});
  unmountPanel=skimPanel(root,{t,doc,current:position,chapter:chapterAt,describe:locationText,commit:jumpIndex,trail,
    thumbnail:doc.format==='pdf'?async(index,signal)=>pageThumbnail(await documentPdf(),index,signal):null});
}
function chapterAt(index) {
  let best;
  for(const entry of toc)if(entry.index<=index && (!best||entry.index>best.index))best=entry;
  return best;
}
function locationText(index) {
  return t('location-in-book',{kind:t(doc.kind==='fixed'?'page-unit':'section-unit'),current:index+1,total:doc.pages});
}
function contentsEntries() {
  const unit=t(doc.kind==='fixed'?'page':'section');
  return toc.length?toc:Array.from({length:doc.pages},(_,index)=>({index,title:unit+' '+(index+1),level:1}));
}
function openContents() {
  outline?.open();
}
function locator(index=position,para=paragraph) {
  const loc={v:1,kind:doc.kind,doc_hash:doc.hash};
  return doc.kind==='fixed'?{...loc,page:index}:{...loc,section:index,para,offset:0};
}
// Only transferable layout choices become new-book defaults. Outline state, pen and
// reading position continue to belong to the current book.
function profileValues(values) {
  const fields=doc.kind==='reflow'
    ? ['font','size','leading','gap','weight','tracking','align','indent','margin','bookFonts','guide','focusStyle','overlap','facingPages','threeColumns']
    : ['zoom','view','fit','rotation','contrast','pdfFacing','originalPaper'];
  return Object.fromEntries(['theme','highContrast','mode','direction',...fields]
    .filter(field=>Object.hasOwn(values,field)).map(field=>[field,values[field]]));
}
function profileKey(){return owner+'/layout-defaults/'+(doc.format==='pdf'?'pdf':doc.kind);}
function storedSettings(storageKey){
  try{return JSON.parse(localStorage.getItem(storageKey))||{};}catch{return {};}
}
function namedLayouts(){
  // PDF-specific zoom and layout modes do not carry over to comics or scans.
  const family=doc.format==='pdf'?'pdf':doc.kind;
  const storageKey=owner+'/named-layouts/'+family,limit=12;
  function read(){
    const stored=storedSettings(storageKey);
    return Array.isArray(stored)?stored.filter(row=>
      typeof row?.name==='string' && row.name.length && row.name.length<=40 &&
      row.values && typeof row.values==='object').slice(0,limit):[];
  }
  function write(next){
    localStorage.setItem(storageKey,JSON.stringify(next));return next;
  }
  return {
    saved:read(),limit,
    get:name=>{const row=read().find(item=>item.name===name);return row&&profileValues(row.values);},
    save(name){
      const saved=read();
      if(saved.length>=limit||saved.some(item=>item.name===name))throw Error('Layout already exists or storage limit reached');
      return write([...saved,{name,values:profileValues(prefs)}]);
    },
    remove:name=>write(read().filter(row=>row.name!==name)),
  };
}
function layoutDefaults(){
  const builtIn={...defaults,rotation:0};
  if(doc.kind==='fixed' && doc.format!=='pdf')builtIn.mode='paged';
  if(doc.format==='pdf' && !narrow.matches)builtIn.fit='height';
  if(doc.kind==='fixed' && !['pdf','djvu'].includes(doc.format))builtIn.originalPaper=true;
  const legacy=doc.format==='pdf' && !localStorage.getItem(profileKey()) ? owner+'/layout-defaults/fixed' : profileKey();
  const layout={...profileValues(builtIn),...profileValues(storedSettings(legacy))};
  if(doc.format==='pdf' && layout.mode==='spread')Object.assign(layout,{mode:'paged',pdfFacing:true});
  return layout;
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
  article.toggleAttribute('data-original-paper',prefs.originalPaper);
  const custom=fonts.find(f=>f.id===prefs.font);
  if(custom)installFont(custom).catch(e=>notice(errorText(e)));
  document.body.style.setProperty('--font',custom?'"lb-'+custom.id+'",serif':prefs.font==='sans'?'system-ui,sans-serif':'var(--serif)');
  article.dir=prefs.direction==='rtl'?'rtl':prefs.direction==='auto'&&/^(ar|he|fa|ur)/i.test(doc.lang)?'rtl':'ltr';
  viewport.dir=doc.kind==='reflow'&&prefs.direction==='vertical'?'rtl':article.dir;
  article.lang=doc.lang||lang;applyReadingType(article,prefs,doc,custom);storePrefs();
  syncRail();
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
function prefsPanel(opener) {
  const trigger=opener instanceof HTMLElement ? opener : $('settings');
  dialog.classList.toggle('rail-settings',trigger===$('rail-type'));
  const root=modal('appearance',trigger);
  const fontSettingsURL='/settings?'+new URLSearchParams({book:id,lang})+'#fonts';
  unmountPanel=controls.appearance(root,{t,prefs:doc.format==='pdf'?{...prefs,pdfModes:['scroll','paged']}:prefs,presets:typePresets,reflow:doc.kind==='reflow',fonts,narrow:narrow.matches,fontSettingsURL,tapZones,layouts:namedLayouts(),
    saveDefaults(){localStorage.setItem(profileKey(),JSON.stringify(profileValues(prefs)));},
    resetDefaults:layoutDefaults,
    changeTapZones(next){tapZones=readTapZones(next);localStorage.setItem(owner+'/tap-zones',JSON.stringify(tapZones));},
    change(values,commit){
      if(doc.kind==='reflow' && ('mode' in values || 'direction' in values))paragraph=visibleParagraph();
      if('theme' in values)delete prefs.railThemeBase;
      if (doc.format==='pdf' && values.mode==='spread')values={...values,mode:'paged',pdfFacing:true};
      Object.assign(prefs,values);applyPrefs();updateGuide();
      if(values.theme && article.classList.contains('fixed'))article.className='fixed '+prefs.theme;
      if(!commit || Object.keys(values).every(key=>['theme','guide','highContrast','contrast','originalPaper'].includes(key)))return;
      if(doc.kind==='fixed'){showPage(position,paragraph).catch(failed);return;}
      layoutSection();
      if(focus.active || prefs.mode==='focus')focus.reset(prefs,paragraph);
      if(focus.active)paragraph=focus.index;
      else if('mode' in values||'direction' in values||'facingPages' in values||'threeColumns' in values){
        viewport.scrollTo(0,0);
        alignParagraph(paragraph);
      }else if(paragraph>0)paragraphs()[paragraph]?.scrollIntoView({block:'nearest',inline:'nearest'});
      informPosition();
    }});
}
function paragraphs(){return sectionBlocks(article);}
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
  navigation.setBookmark(saved);
  b.setAttribute('aria-pressed',String(saved));b.title=t(saved?'remove-bookmark':'bookmark');b.setAttribute('aria-label',b.title);
}
let guidedBlock=null;
function updateGuide() {
  let next=null;
  if(!focus.active&&prefs.guide&&doc.kind==='reflow'){
    const nodes=paragraphs();
    for(let i=paragraph;i<nodes.length;i++)if(nodes[i].matches('p,li,blockquote,pre,figcaption')){next=nodes[i];break;}
  }
  if(guidedBlock===next)return;
  guidedBlock?.removeAttribute('data-guided');
  guidedBlock=next;
  guidedBlock?.setAttribute('data-guided','');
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
    mark.dataset.stroke=annotation.style||'highlight';
    mark.dataset.ink=annotation.color||'yellow';
    if(first){
      mark.tabIndex=0;mark.setAttribute('role','button');
      mark.setAttribute('aria-description',t('mark-actions'));
      mark.setAttribute('aria-haspopup','dialog');mark.setAttribute('aria-expanded','false');
      first=false;
    }
    mark.style.setProperty('--mark','var(--wash)');
    part.replaceWith(mark);mark.append(part);
  }
}
let repaintAfterSelection=false;
let drawings;
function paintDrawings(page) {
  if(!drawings || drawings.active)return;
  const root=page||article, active=document.activeElement;
  const focusedMark=root.contains(active)?active.getAttribute('data-drawing-id'):null;
  root.querySelectorAll('.pdf-mark-layer,.reflow-shape-surface').forEach(layer=>layer.remove());
  const groups=new Map();
  for(const note of annotations){
    if(!graphical(note.style) || !note.locator_start?.rect)continue;
    const index=indexOf(note);
    let surface;
    if(doc.kind==='reflow'){
      if(index!==position)continue;
      surface=resolveReflowShape(article,note.locator_start);
    }else surface=page?(Number(page.dataset.page)===index?page:null):article.querySelector('[data-page="'+index+'"]');
    if(surface){if(!groups.has(surface))groups.set(surface,[]);groups.get(surface).push(note);}
  }
  for(const [surface,notes] of groups)drawings.paint(surface,notes);
  if(focusedMark)root.querySelector('[data-drawing-id="'+CSS.escape(focusedMark)+'"]')?.focus({preventScroll:true});
}
function markupPanel() {
  const root=modal('drawing-tools',$('tools')),list=el('div',null,'list');
  for(const style of ['rectangle','arrow','line','sticky'])list.append(button(t('pdf-'+style),async()=>{
    if(doc.kind==='fixed' && prefs.view==='reflow'){
      prefs.view='whole';applyPrefs();
      try{await showPage(position,paragraph);}catch(error){notice(errorText(error));return;}
    }
    sheetOpener=viewport;dialog.close();drawings.arm(style);
  }));
  list.append(button(t('pdf-strikeout'),()=>{
    prefs.penStyle='strikeout';storePrefs();dialog.close();notice(t('strikeout-hint'));
  }));
  root.append(list);
}
function paintAnnotations(page) {
  updateBookmark();
  const selected=selection();
  if(selected && (!page || selected.intersectsNode(page))){
    repaintAfterSelection=true;return;
  }
  paintDrawings(page);
  const root=page||article;
  for(const m of root.querySelectorAll('mark[data-mark-id]')){const parent=m.parentNode;m.replaceWith(...m.childNodes);parent.normalize();}
  for(const a of annotations){
    if(a.type==='bookmark' || graphical(a.style) || (page && Number(page.dataset.page)!==indexOf(a)))continue;
    const scope=page||(article.classList.contains('fixed')?article.querySelector('[data-page="'+indexOf(a)+'"]'):indexOf(a)===position?article:null);
    if(!scope)continue;
    const range=rangeIn(scope,a.quote,a.locator_start?.anchor);if(range)wrapMark(range,a);
  }
  noteCards?.refresh();
  refreshPins?.();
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
function spreadStart(index){return wholePdf() ? index-index%2 : index;}
function readingPercent(){
  if(doc.kind==='fixed'){
    const end=facingFixed()?spreadStart(position)+2:position+1;
    return Math.min(100,Math.round(100*end/Math.max(1,doc.pages)));
  }
  if(focus.active){
    const percent=100*(position+focus.fraction)/Math.max(1,doc.pages);
    return Math.min(percent<100?99:100,Math.round(percent));
  }
  const limit=flowLimit(),fraction=limit>2?Math.min(1,flowOffset()/limit):1;
  return Math.min(100,Math.round(100*(position+fraction)/Math.max(1,doc.pages)));
}
function updateFolio(){
  const folio=$('folio');
  folio.hidden=!prefs.folio;
  if(folio.hidden)return;
  const chapter=chapterAt(position)?.title;
  const screens=focus.active?t('focus-block',{current:focus.ordinal,total:focus.count}):doc.kind==='reflow' && prefs.mode==='paged' && prefs.direction!=='vertical' && viewport.clientWidth
    ? t('chapter-screen',{current:1+Math.round(flowOffset()/viewport.clientWidth),total:1+Math.round(flowLimit()/viewport.clientWidth)}) : '';
  const text=[chapter,screens||locationText(position),readingPercent()+'%'].filter(Boolean).join(' · ');
  if(folio.firstElementChild.textContent!==text){
    folio.firstElementChild.textContent=text;
    folio.setAttribute('aria-label',t('skim')+' · '+text);
  }
}
function canScroll(step){
  if(focus.active)return focus.can(step);
  return doc.kind==='reflow' && (step>0?flowOffset()<flowLimit()-2:flowOffset()>2);
}
function updateFocusTools(){
  $('focus-tools').hidden=!focus.active;
  if(!focus.active)return;
  const tooLong=focus.tooLong, empty=tooLong||!focus.range();
  $('focus-tools').title=tooLong?t('focus-too-long'):'';
  for(const id of ['focus-highlight','focus-note','focus-ask'])$(id).disabled=empty;
  $('focus-split').disabled=!focus.splittable;
  $('focus-split').setAttribute('aria-pressed',String(focus.split));
}
function reportFocus(){
  paragraph=focus.index;
  informPosition();queuePosition();
}
let reportedOffset=0;
function informPosition() {
  updateFolio();
  pdfToolbar?.page(position);
  outline?.update(position,readingPercent());
  updateFocusTools();
  reportedOffset=flowOffset();
  const spread=doc.kind==='fixed'&&facingFixed();
  navigation.update({page:position,total:doc.pages,label:locationText(position),rtl:viewport.dir==='rtl',
    previous:(spread?spreadStart(position):position)>0 || canScroll(-1) || prefs.view==='columns'&&column>0,
    next:(spread?spreadStart(position)+1:position)<doc.pages-1 || canScroll(1) || prefs.view==='columns'&&column<columns.length-1});
  updateBookmark();updateGuide();
}
async function createSheet(n,w) {
  if(doc.format==='pdf') {
    const signal=loadController.signal;
    const sheet=await drawPdf(await documentPdf(),n,w,prefs.zoom,signal);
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
  for(const callout of body.querySelectorAll('pre a.co[href]')){
    const image=callout.firstElementChild;
    if(callout.children.length===1 && image.tagName==='IMG' && /^\d{1,3}$/.test(image.alt) && !callout.textContent.trim()){
      callout.classList.add('code-callout');
      callout.textContent=image.alt;
    }
  }
  return body;
}
// Only a completed download of this exact revision may bypass revalidation.
const readSection=(n,signal)=>readData('section/'+n,async()=>(await api(resource+'/sections/'+n,{signal})).text(),hasSavedSections);
const readAsset=(path,signal)=>readData('asset/'+path,async()=>(await api(path.slice('/api/v1'.length),{signal})).blob(),hasSavedSections);

// rd-format's CSS parser has already resolved every font source to a flat,
// content-addressed resource. Only those generated references need rebasing
// when the saved stylesheet is opened from a Blob on this device.
const publicationFont=/url\("([0-9a-f]{64}\.(?:woff2?|ttf|otf))"\)/g;
function publicationFonts(css) {
  return new Set(Array.from(css.matchAll(publicationFont),([,name])=>origin+'/resources/'+name));
}
async function savePublicationStyle(path,signal) {
  const entry=key('publication-style/'+path);
  if(await cached(entry)!==undefined)return;
  const css=await (await api(path.slice('/api/v1'.length),{signal})).text();
  for(const fontPath of publicationFonts(css)){
    if(!await cached(key('asset/'+fontPath)))await readAsset(fontPath,signal);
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
async function publicationStyles(body,download,signal) {
  for(const link of body.querySelectorAll('link[rel~="stylesheet"][href]')){
    const path=link.getAttribute('href');
    if(!path.startsWith(origin+'/resources/'))continue;
    if(download)await savePublicationStyle(path,signal);
    else link.href=await savedStyleURL(path);
  }
}
async function sectionAssets(body,savedImages,signal) {
  const images=body.querySelectorAll('img[src]');
  if(!savedImages){
    // The text can paint before any illustrations finish downloading.
    for(const img of images){
      img.dataset.readingSrc=img.getAttribute('src');img.removeAttribute('src');
    }
  }else{
    for(const img of images){
      const path=img.getAttribute('src');
      if(!path.startsWith(origin+'/resources/') || savedImages.has(path))continue;
      await readAsset(path,signal);
      savedImages.add(path);
    }
  }
  await publicationStyles(body,!!savedImages,signal);
}
async function showPage(target,para=0,{end=false,anchor,animate=false}={}) {
  if(!doc)return;
  const n=Math.max(0,Math.min(doc.pages-1,Number(target)||0)),version=++renderVersion;
  requestedPosition=n;
  loadController?.abort();loadController=new AbortController();
  if(wholePdf())return showPdf(n,anchor,version);
  if(pdfView){const old=pdfView;pdfView=null;(await old).close();document.body.classList.remove('pdf-workspace');}
  const body=document.createDocumentFragment();
  if(n!==position)column=0;
  const reflow=doc.kind==='fixed'&&prefs.view==='reflow';
  if(reflow){
    const sheet=await createSheet(n,Math.max(320,viewport.clientWidth));
    const lines=[...sheet.querySelectorAll('.textLayer span,.boxes span')].map(span=>span.textContent.trim()).filter(Boolean);
    body.append(el('h2',t('page')+' '+(n+1)),el('p',lines.join(' ')||t('no-text')));
  }else if(doc.kind==='fixed'){
    const spread=facingFixed()&&n+1<doc.pages;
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
    const html=await readSection(n,loadController.signal);
    const section=cleanSection(html,n);
    await sectionAssets(section);
    while(section.firstChild)body.append(section.firstChild);
  }
  if(version!==renderVersion)return;
  position=n;paragraph=para;article.className=doc.kind==='fixed'&&!reflow?'fixed '+prefs.theme:'';
  if(doc.kind==='reflow')layoutSection();
  for(const img of article.querySelectorAll('[data-temporary-url]'))URL.revokeObjectURL(img.dataset.temporaryUrl);
  replaceSection(article,body);
  if(doc.kind==='reflow')observeImages(article,viewport,origin+'/resources/',readAsset,loadController.signal,errorText);
  viewport.scrollTo(0,0);
  savedRange=null;$('selection').hidden=true;
  if(doc.kind==='reflow')focus.reset(prefs,para,end);
  if(focus.active)paragraph=focus.index;
  else if(end){
    if(horizontalFlow())viewport.scrollLeft=(viewport.dir==='rtl'?-1:1)*flowLimit();else viewport.scrollTop=flowLimit();
    paragraph=visibleParagraph();
  }else if(para>0&&doc.kind==='reflow')alignParagraph(para);
  if(doc.kind==='fixed')viewport.classList.toggle('swipe-pages',viewport.scrollWidth<=viewport.clientWidth+2);
  paintAnnotations();
  if(anchor?.quote){
    const range=rangeIn(article,anchor.quote,anchor);
    if(focus.active && range){
      focus.reveal(range.startContainer);paragraph=focus.index;
      const box=range.getBoundingClientRect();
      if(box.top>viewport.getBoundingClientRect().bottom-146)viewport.scrollTop+=box.top-viewport.getBoundingClientRect().top-90;
    }else range?.startContainer.parentElement.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  informPosition();queuePosition();
  if(animate && canAnimate() && article.animate)turnMotion=article.animate([{opacity:.88},{opacity:1}],{duration:95,easing:'ease-out'});
}
function spreadAvailable(){
  return wideReader.matches && viewport.clientWidth>=Math.max(960,40*prefs.size+4*prefs.margin) && prefs.direction!=='vertical';
}
function syncRail(){
  if(doc?.kind!=='reflow')return;
  $('rail-scroll').setAttribute('aria-pressed',String(prefs.mode==='scroll'));
  $('rail-spread').setAttribute('aria-pressed',String(article.classList.contains('facing-pages')));
  $('rail-spread').disabled=!spreadAvailable();
  const night=prefs.theme==='night'||prefs.theme==='system'&&systemDark.matches;
  $('rail-night').setAttribute('aria-pressed',String(night));
}
function quickLayout(mode,facingPages){
  if(!ready)return;
  const here=visibleParagraph();
  Object.assign(prefs,{mode,facingPages});
  applyPrefs();layoutSection();
  if(focus.active)focus.reset(prefs,here);
  viewport.scrollTo(0,0);
  alignParagraph(here);
  paragraph=visibleParagraph();informPosition();queuePosition();
}
// Measure the first fragment from the start of the freshly laid out section.
function alignParagraph(index){
  if(index===0)return;
  const target=paragraphs()[index], fragment=target?.getClientRects()[0];
  if(!fragment)return;
  const box=viewport.getBoundingClientRect();
  if(prefs.direction==='vertical'){
    target.scrollIntoView({block:'start',inline:'nearest'});
  }else if(prefs.mode==='paged'){
    const rtl=viewport.dir==='rtl';
    const inlineStart=rtl?box.right-fragment.right:fragment.left-box.left;
    const page=Math.max(0,Math.floor((inlineStart+2)/viewport.clientWidth));
    viewport.scrollLeft=(rtl?-1:1)*page*viewport.clientWidth;
  }else{
    viewport.scrollTop=Math.max(0,fragment.top-readingTop(box));
  }
}
function layoutSection() {
  article.classList.toggle('paged',prefs.mode==='paged');
  article.classList.toggle('vertical',prefs.direction==='vertical');
  article.classList.toggle('facing-pages',prefs.mode==='paged'&&prefs.facingPages&&spreadAvailable());
  const three=prefs.threeColumns && viewport.clientWidth>=Math.max(1520,60*prefs.size+6*prefs.margin);
  article.style.setProperty('--reading-columns',three?'3':'2');
  syncRail();
  viewport.classList.toggle('swipe-pages',prefs.mode==='paged'&&prefs.direction!=='vertical');

  if(!article.classList.contains('paged'))return;
  const style=getComputedStyle(article);
  article.style.setProperty('--column-gap',parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+'px');
}
function readingTop(box){
  return box.top+(document.body.classList.contains('immersive')?8:document.querySelector('.top').offsetHeight+4);
}
function visibleParagraph() {
  if(focus.active)return focus.index;
  if(doc.kind!=='reflow')return 0;
  const box=viewport.getBoundingClientRect(),top=readingTop(box);
  return firstVisibleBlock(article,box,top,paragraph);
}
function failed(err){
  if(err.name==='AbortError')return;
  const box=el('div',null,'form');
  const message=err.status===404?t('missing-book'):errorText(err);
  box.append(el('p',message));
  if(id)box.append(button(t('retry'),()=>ready?showPage(requestedPosition).catch(failed):location.reload()));
  if(doc){const link=el('a',t('original'));link.href=origin+'/file';link.download=doc.title+'.'+doc.format;box.append(link);}
  replaceSection(article,box);
  setImmersive(false);
}
function go(step, automatic = false) {
  if(!doc||dialog.open||!ready)return;
  if(!automatic)clock?.restart();
  const now=performance.now(), animate=now-lastTurn>=200 && canAnimate();lastTurn=now;turnMotion?.cancel();
  if(requestedPosition===position){
    if(doc.kind==='fixed'&&prefs.view==='columns'&&column+step>=0&&column+step<columns.length){
      column+=step;showPage(position,0,{animate}).catch(failed);return;
    }
    if(focus.move(step)){reportFocus();return;}
    if(!focus.active && canScroll(step)){
      if(horizontalFlow())viewport.scrollBy((viewport.dir==='rtl'?-1:1)*step*viewport.clientWidth,0);
      else {
        const lineHeight=parseFloat(getComputedStyle(article).lineHeight)||prefs.size*prefs.leading;
        viewport.scrollBy(0,step*Math.max(1,viewport.clientHeight-lineHeight*Number(prefs.overlap)));
      }
      return;
    }
  }
  const stride=doc.kind==='fixed'&&facingFixed()?2:1;
  const start=stride===2?spreadStart(requestedPosition):requestedPosition;
  if(stride===2 && (step>0?start+stride>=doc.pages:start===0))return;
  const target=Math.max(0,Math.min(doc.pages-1,start+step*stride));
  if(target!==requestedPosition)showPage(target,0,{end:step<0&&doc.kind==='reflow',animate}).catch(failed);
}
function selection() {
  const s=getSelection();
  if(!s?.rangeCount||s.isCollapsed||!article.contains(s.anchorNode)||!article.contains(s.focusNode))return null;
  return s.getRangeAt(0).cloneRange();
}
function selectedPageRects(range,page) {
  const lines=[];
  for(const rect of range.getClientRects()){
    const left=Math.max(rect.left,page.left), right=Math.min(rect.right,page.right);
    const top=Math.max(rect.top,page.top), bottom=Math.min(rect.bottom,page.bottom);
    if(right<=left||bottom<=top)continue;
    const last=lines.at(-1);
    if(last && Math.abs(last[1]-top)<1 && Math.abs(last[3]-bottom)<1 && left<=last[2]+1 && right>=last[0]-1){
      last[0]=Math.min(last[0],left);last[2]=Math.max(last[2],right);
    }else lines.push([left,top,right,bottom]);
  }
  return lines.map(([l,t,r,b])=>[(l-page.left)/page.width,(t-page.top)/page.height,(r-page.left)/page.width,(b-page.top)/page.height]);
}
function capture(r) {
  const quote=r.toString().slice(0,12000);
  const node=r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement;
  const scope=node.closest('.sheet,.pdfViewer .page')||article,pre=r.cloneRange();pre.selectNodeContents(scope);pre.setEnd(r.startContainer,r.startOffset);
  const post=r.cloneRange();post.selectNodeContents(scope);post.setStart(r.endContainer,r.endOffset);
  const loc=locator(Number(scope.dataset.page??position),focus.active&&node.hasAttribute('data-current-block')?focus.index:Math.max(0,paragraphs().indexOf(node.closest(paragraphSelector))));
  loc.anchor={quote,prefix:pre.toString().slice(-24),suffix:post.toString().slice(0,24)};
  if(doc.kind==='fixed' && scope.matches('.sheet,.pdfViewer .page')){
    const box=drawingBounds(scope),rect=r.getBoundingClientRect();
    loc.rect=[(rect.left-box.left)/box.width,(rect.top-box.top)/box.height,(rect.right-box.left)/box.width,(rect.bottom-box.top)/box.height].map(v=>Math.min(1,Math.max(0,v)));
    const lines=selectedPageRects(r,box);
    if(lines.length && lines.length<=1024)loc.rects=lines;
  }
  if(scope.matches('.pdfViewer .page') && prefs.rotation && loc.rect){
    const original=rect=>{
      let [x,y,xx,yy]=rect;
      for(let i=0;i<prefs.rotation;i+=90)[x,y,xx,yy]=[y,1-xx,yy,1-x];
      return [x,y,xx,yy];
    };
    loc.rect=original(loc.rect);
    if(loc.rects)loc.rects=loc.rects.map(original);
  }
  return {quote,locator_start:loc,locator_end:loc};
}
async function saveAnnotation(a,remove=false,undoOf) {
  if(!owns(a)||await activeOwner()!==owner)throw Error(t('note-read-only'));
  const data={...a,device_id:device};delete data.seq;delete data.author_id;
  const time=Date.now(),opId=uid();
  await enqueue({op_id:opId,owner,created:time,hlc:{millis:time,counter:0},entity:'annotation',id:a.id,doc_id:id,op:remove?'delete':'upsert',base_seq:a.seq||0,data},null,undoOf);
  annotations=annotations.filter(x=>x.id!==a.id||!owns(x));if(!remove)annotations.push(a);
  await remember(key('annotations'),annotations);getSelection()?.removeAllRanges();savedRange=null;$('selection').hidden=true;paintAnnotations();
  try{await flush();}catch(error){if(error.status)throw error;notice(t('offline-changes'));}
  return opId;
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
function selectPassage(mark) {
  const selector='mark[data-mark-id="'+CSS.escape(mark.dataset.markId)+'"][data-author-id="'+CSS.escape(mark.dataset.authorId)+'"]';
  const pieces=article.querySelectorAll(selector);
  if(!pieces.length)return;
  const range=new Range();
  range.setStart(pieces[0],0);
  range.setEnd(pieces[pieces.length-1],pieces[pieces.length-1].childNodes.length);
  const s=getSelection();s.removeAllRanges();s.addRange(range);placeSelection();
}
function annotationForRange(range) {
  if(!range)return null;
  function boundary(node,offset,end) {
    if(node.nodeType===Node.ELEMENT_NODE)node=node.childNodes[end?offset-1:offset]||node;
    while(node.nodeType===Node.ELEMENT_NODE && node.childNodes.length)node=end?node.lastChild:node.firstChild;
    return node.parentElement?.closest('mark[data-mark-id]');
  }
  const first=boundary(range.startContainer,range.startOffset,false),last=boundary(range.endContainer,range.endOffset,true);
  return first && last && first.dataset.markId===last.dataset.markId && first.dataset.authorId===last.dataset.authorId ? markedAnnotation(first) : null;
}
async function deleteMark(a,finish) {
  try{
    const deletion=await saveAnnotation(a,true);
    finish?.();
    notice(t('deleted'),t('undo'),()=>saveAnnotation(a,false,deletion).then(()=>{
      if(dialog.open && dialog.dataset.panel==='notebook')notesPanel();else notice(t('mark-restored'));
    }).catch(e=>notice(errorText(e))));
  }catch(error){notice(errorText(error));}
}
async function readAnnotations(){
  // Older servers and cached lists contain only this account's private notes.
  const rows=await readData('annotations',()=>api(resource+'/annotations'));
  const legacyPrivate=rows.every(a=>!Object.hasOwn(a,'author_id'));
  return legacyPrivate?rows.map(a=>({...a,author_id:owner})):rows;
}
function draftMark(type,range=savedRange) {
  return {id:uid(),author_id:owner,type,note:'',tags:[],color:prefs.penColor||'yellow',style:prefs.penStyle||'solid',...capture(range)};
}
function edit(a,fromReview=false,opener=document.activeElement,penOnly=false) {
  if(!owns(a))return;
  if($('notice').dataset.newMark===a.id)$('notice').hidden=true;
  const title=penOnly?'pen-options':a.type==='bookmark'?'bookmark-item':graphical(a.style)?'pdf-'+a.style:a.note?'note-pencil':'note';
  const root=modal(title,opener);
  if(fromReview)dialog.dataset.returnToNotebook='true';
  const finish=()=>fromReview?notesPanel(true):closePanel();
  const stored=annotations.some(existing=>existing.id===a.id&&owns(existing));
  unmountPanel=controls.markEditor(root,{note:a,lang,t,penOnly,stored,
    async save({color,style,note}){
      try{
        const type=a.type==='bookmark'?'bookmark':note.trim()||style==='sticky'?'note':'highlight';
        await saveAnnotation({...a,color,style,note,type});
        if(type!=='bookmark' && style!=='highlight' && !graphical(style)){prefs.penColor=color;prefs.penStyle=style;storePrefs();}
        finish();
      }catch(error){notice(errorText(error));}
    },
    redraw:graphical(a.style)&&stored&&(values=>{
      sheetOpener=viewport;dialog.close();drawings.arm(a.style,{...a,...values});
    }),
    remove:stored&&(()=>deleteMark(a,finish))});
}
const notebookState={filter:'all',scroll:0,editing:null};
function notesPanel(restore=false) {
  const root=modal('notebook');
  const ordered=[...annotations].sort((a,b)=>indexOf(a)-indexOf(b)||(a.locator_start.para||0)-(b.locator_start.para||0));
  const rows=ordered.map(note=>{
    const page=indexOf(note);
    const label=t(note.type==='bookmark'?'bookmark-item':note.note?'note-item':'highlight-item');
    return {note,location:label+' · '+locationText(page),excerpt:note.note||note.quote||(graphical(note.style)?t('pdf-'+note.style):chapterAt(page)?.title)||t('bookmark-item')};
  });
  const personal=ordered.filter(note=>owns(note) && (note.quote || note.note));
  const copyNotes=personal.length?async()=>{
    const text=[doc.title,...personal.map(note=>[
      chapterAt(indexOf(note))?.title || locationText(indexOf(note)),note.quote,note.note,
    ].filter(Boolean).join('\n'))].join('\n\n');
    await navigator.clipboard.writeText(text);
  }:null;
  unmountPanel=controls.noteList(root,{rows,t,copyNotes,open:openPosition,owns,initialFilter:notebookState.filter,
    setFilter:value=>{notebookState.filter=value;},
    edit:note=>{notebookState.scroll=root.scrollTop;notebookState.editing=note.id;edit(note,true);}
  });
  if(restore===true){
    root.scrollTop=notebookState.scroll;
    const item=root.querySelector('[data-note-id="'+CSS.escape(notebookState.editing||'')+'"]');
    (item?.querySelector('button:last-child')||root.querySelector('[role=combobox]'))?.focus({preventScroll:true});
  }
}
let positionPending=false, checkpoint=Promise.resolve(), restoredPlace;
function queuePosition(){
  if(restoredPlace && (!ready || samePlace(restoredPlace,locator())))return;
  restoredPlace=null;
  positionPending=true;
  if(!progressTimer)progressTimer=setTimeout(()=>writePosition().catch(e=>notice(errorText(e))),3000);
}
// A back action can arrive even before the scroll event, not just during its debounce.
function checkpointViewport(){
  if(ready && doc.kind==='reflow' && flowOffset()!==reportedOffset){
    clearTimeout(scrollTimer);
    focus.fromScroll();
    paragraph=visibleParagraph();
    informPosition();queuePosition();
  }
  return writePosition();
}
function leaveReader(){
  checkpointViewport().then(exitPage).catch(e=>notice(errorText(e)));
}
function writePosition() {
  clearTimeout(progressTimer);progressTimer=null;
  if(!positionPending||!doc||!owner)return checkpoint;
  positionPending=false;
  const data={device_id:device,locator:locator(),percent:readingPercent()};
  const time=Date.now(), entry={op_id:uid(),owner,created:time,hlc:{millis:time,counter:0},entity:'progress',id:device,doc_id:id,op:'upsert',base_seq:0,data};
  const localKey=key('position');
  // Persist the local bookmark and its outgoing operation in one transaction.
  // Leaving the reader waits only for IndexedDB, including when the server is offline.
  checkpoint=checkpoint.catch(()=>{}).then(()=>enqueue(entry,localKey)).catch(error=>{
    if(ready && error.name!=='AbortError')positionPending=true;
    throw error;
  });
  checkpoint.then(()=>flush()).catch(e=>{if(e.status)notice(errorText(e));});
  return checkpoint;
}
const findState={query:'',result:null,scroll:0};
function findPanel(selected) {
  if(typeof selected==='string' && selected!==findState.query)Object.assign(findState,{query:selected,result:null,scroll:0});
  const root=modal('find'),label=el('label',t('search-query')),input=el('input'),rows=el('div',null,'list');
  const status=el('p',null,'subtle');
  status.setAttribute('role','status');input.type='search';input.maxLength=128;input.value=findState.query;
  label.append(input);root.append(label,status,rows);input.focus();
  let timer,controller;
  function draw(result){
    rows.replaceChildren();
    const details=[];
    if(result.saved!==undefined)details.push(t('search-offline-scope',{saved:result.saved,total:doc.pages}));
    if(!result.hits.length)details.push(t('no-results'));
    if(result.hits.length===100)details.push(t('search-result-limit'));
    status.textContent=details.join(' ');
    for(const hit of result.hits){
      const n=hit.locator.page??hit.locator.section??0;
      const location=[chapterAt(n)?.title,locationText(n)].filter(Boolean).join(' · ');
      const item=button('',()=>{
        searchTerm=findState.query;
        const located=hit.locator.anchor?hit:passageHit(hit.quote,searchTerm,hit.locator);
        openPosition(located?.locator||hit.locator);
      },'passage');
      item.append(el('span',location,'subtle'),el('span',hit.quote,'excerpt'));rows.append(item);
    }
    if(!result.hits.length && doc.kind==='fixed'){
      rows.append(el('p',t('search-ocr-empty'),'subtle'));
      if(result.saved!==undefined)rows.append(el('p',t('search-ocr-online'),'subtle'));
      else rows.append(button(t('ocr'),openOcr));
    }
  }
  async function run(query,signal){
    try {
      let result;
      if(navigator.onLine){
        try {result={hits:await api('/search?doc='+encodeURIComponent(id)+'&q='+encodeURIComponent(query),{signal})};}
        catch(error){if(error.status && error.status!==503 || signal.aborted)throw error;}
      }
      if(!result)result=await searchSavedBook({doc,query,signal,cached:name=>cached(key(name)),pdfFile:offlineFile,openPdf,
        progress:current=>{if(!signal.aborted)status.textContent=t('search-progress',{current,total:doc.pages});}});
      if(!signal.aborted){findState.result=result;draw(result);}
    }catch(error){if(!signal.aborted)status.textContent=errorText(error);}
  }
  function schedule(){
    controller?.abort();clearTimeout(timer);rows.replaceChildren();status.textContent='';
    const query=input.value.trim();findState.query=query;findState.result=null;findState.scroll=0;
    if(!query){searchTerm='';paintAnnotations();return;}
    controller=new AbortController();timer=setTimeout(()=>run(query,controller.signal),180);
  }
  input.oninput=schedule;
  input.onkeydown=event=>{
    if(event.key==='Escape'){event.preventDefault();closePanel();}
  };
  if(findState.result){draw(findState.result);root.scrollTop=findState.scroll;}
  else if(input.value)schedule();
  unmountPanel=()=>{findState.scroll=root.scrollTop;clearTimeout(timer);controller?.abort();};
}
let dictionaryRevision=0;
async function lookupSelection(){
  if($('lookup-word').hidden)return;
  const word=savedRange?.toString().trim();
  if(!word)return;
  const revision=dictionaryRevision;
  const anchor=[...savedRange.getClientRects()].find(rect=>rect.width&&rect.height&&rect.bottom>0&&rect.top<innerHeight);
  const root=modal('dictionary-title'),title=el('h3',word.slice(0,128),'lookup-word');
  const feedback=el('p',t('dictionary-loading'),'subtle');
  feedback.setAttribute('role','status');root.append(title,feedback);
  if(anchor&&!narrow.matches){
    const width=dialog.offsetWidth, left=Math.max(12,Math.min(innerWidth-width-12,anchor.left));
    dialog.style.setProperty('--lookup-left',left+'px');
    if(innerHeight-anchor.bottom>=200){
      dialog.style.setProperty('--lookup-top',Math.max(12,anchor.bottom+8)+'px');
      dialog.style.removeProperty('--lookup-bottom');
    }else{
      dialog.style.setProperty('--lookup-bottom',Math.max(12,innerHeight-anchor.top+8)+'px');
      dialog.style.removeProperty('--lookup-top');
    }
  }
  try{
    const hit=await lookupDictionary(session,word);
    if(revision!==dictionaryRevision||!dialog.open||!title.isConnected)return;
    if(!hit.available){feedback.textContent=t('dictionary-unavailable');void syncDictionary();return;}
    if(!hit.matches.length){
      feedback.textContent=t(hit.tooLong?'dictionary-too-long':'dictionary-no-match');
      return;
    }
    feedback.remove();
    for(const [index,entry] of hit.matches.entries()){
      const source=el('details',null,'lookup-source');
      source.open=index===0;
      source.append(el('summary',entry.name),el('p',entry.definition,'lookup-definition'));
      root.append(source);
    }
  }catch(error){
    if(error.name==='AbortError'){void syncDictionary(true);return;}
    if(revision===dictionaryRevision&&feedback.isConnected)feedback.textContent=errorText(error);
  }
}
function dismissDictionary(){
  if(!dialog.open||dialog.dataset.panel!=='dictionary-title')return;
  sheetMotion?.cancel();
  dialog.close();
  panel.replaceChildren();
}
async function syncDictionary(invalidate=false){
  const revision=++dictionaryRevision;
  const trigger=$('lookup-word');
  if(invalidate){trigger.hidden=true;dismissDictionary();}
  const state=await dictionaryState(session).catch(()=>null);
  if(revision!==dictionaryRevision)return;
  trigger.hidden=!(state?.enabled&&state.rows.some(entry=>entry.enabled));
  if(trigger.hidden)dismissDictionary();
  if(!$('selection').hidden)placeSelection();
}
async function saveSections(signal,progress){
  const savedImages=new Set();
  let batch=true;
  for(let start=0;start<doc.pages;){
    signal.throwIfAborted();
    let sections=[];
    if(batch){
      try{
        const page=await api(resource+'/sections?start='+start,{signal});
        if(!page || page.hash!==doc.hash || !Array.isArray(page.sections) || page.sections.length>Math.min(256,doc.pages-start) ||
          !page.sections.every(html=>typeof html==='string'))throw Error(t('connection-error'));
        sections=page.sections;
      }catch(error){
        // Older servers only have the single-section route. Never mask an access denial.
        if(error.status!==404 && error.status!==405 && !(error instanceof TypeError))throw error;
        signal.throwIfAborted();
        batch=false;
      }
    }
    if(sections.length){
      signal.throwIfAborted();
      await readerEntry(session,'readwrite',store=>{
        sections.forEach((html,i)=>store.put(html,key('section/'+(start+i))));
      },id);
    }else{
      // A chapter larger than the batch budget travels as ordinary HTML.
      sections=[await readSection(start,signal)];
    }
    for(const html of sections){
      signal.throwIfAborted();
      if(/<(?:img|link)\b/i.test(html))await sectionAssets(cleanSection(html,start),savedImages,signal);
      progress(++start,doc.pages);
    }
  }
}
async function downloadOffline(signal, progress) {
  if(doc.kind==='reflow')return saveSections(signal,progress);
  if(doc.format==='pdf'){
    const {savePdfRuntime,waitForPdfShell}=await import('./pdf-offline.js');
    await waitForPdfShell(signal,t('pdf-offline-unavailable'));
    await savePdfRuntime(signal);
    signal.throwIfAborted();
    if(offlineFile?.size===doc.size)return;
    const response=await api(resource+'/file',{signal});
    let received=0;
    const counted=response.body.pipeThrough(new TransformStream({transform(chunk,out){
      received+=chunk.byteLength;progress(received,doc.size);out.enqueue(chunk);
    }}));
    const data=await new Response(counted,{headers:{'content-type':'application/pdf'}}).blob();
    signal.throwIfAborted();
    if(data.size!==doc.size)throw Error(t('connection-error'));
    await remember(key('file'),data);offlineFile=data;
  }else for(let n=0;n<doc.pages;n++){
    signal.throwIfAborted();
    await readData('image/'+n,async()=>(await api(resource+'/pages/'+n+'/img',{signal})).blob());
    await readData('boxes/'+n,()=>api(resource+'/pages/'+n+'/text',{signal})).catch(()=>[]);
    progress(n+1,doc.pages);
  }
}
function setFolio(show){
  prefs.folio=show;storePrefs();updateFolio();
}
async function statusPanel(){
  const root=modal('reading-status'), content=el('div',null,'form');root.append(content);
  const here=el('p',[chapterAt(position)?.title,locationText(position),readingPercent()+'%'].filter(Boolean).join(' · '));
  const folio=button(t('show-folio'),()=>{
    setFolio(!prefs.folio);folio.setAttribute('aria-pressed',String(prefs.folio));
  });
  folio.setAttribute('aria-pressed',String(!!prefs.folio));
  const state=el('p',null,'subtle'),pending=el('p',null,'subtle');
  state.textContent=t(offlineSaved?'saved-offline':'offline-incomplete');
  async function report(){
    try{
      const queue=await changes(owner);
      pending.textContent=t('pending-changes',{count:queue.filter(op=>op.doc_id===id).length});
    }catch(error){pending.textContent=errorText(error);}
  }
  const sync=button(t('sync-now'),async()=>{
    sync.disabled=true;
    try{await writePosition();await flush();await report();}catch(error){pending.textContent=errorText(error);}
    finally{sync.disabled=false;}
  });
  content.append(here,folio,state,pending,sync);
  if(offlineSaved){
    const remove=button(t('remove-offline-copy'),async()=>{
      remove.disabled=true;
      try{
        await readerEntry(session,'readwrite',entries=>{
          for(const field of ['file','offline-complete'])entries.delete(key(field));
          for(const field of ['section/','image/','asset/','boxes/','publication-style/','layout/']){
            const prefix=key(field);
            entries.delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));
          }
        },id);
        offlineFile=null;offlineSaved=hasSavedSections=false;state.textContent=t('offline-incomplete');remove.remove();sync.focus();
      }catch(error){state.textContent=errorText(error);remove.disabled=false;}
    });
    remove.disabled=!!offlineDownload;content.append(remove);
  }
  await report();
}
function shortcutsPanel(){
  if(!ready)return;
  const root=modal('reader-shortcuts'),list=el('dl',null,'reader-shortcuts');
  const rtl=viewport.dir==='rtl';
  for(const [label,keys] of [
    ['previous',(rtl?'→':'←')+' / Page Up'],['next',(rtl?'←':'→')+' / Page Down'],
    ...(focus.active?[["focus-step",'↑ / ↓'],['focus-tools','Space'],['focus-highlight','1'],['focus-note','2'],['focus-split','3']]:[]),
    ['find',/Mac|iPhone|iPad/.test(navigator.platform)?'⌘ F':'Ctrl + F'],
    ['skim','G'],['show-folio','I'],['show-controls','C / Enter'],['reader-shortcuts','?'],
  ]){
    const key=el('dd');key.append(el('kbd',keys));list.append(el('dt',t(label)),key);
  }
  root.append(list);
}
function toolsPanel() {
  const root=modal('layout-tools'),items=el('div',null,'list');root.append(items);
  if(doc.format==='md')items.append(button(t('md-edit'),async()=>{
    try{
      const {markdownEditor}=await controls.loadEditor();
      if(dialog.open && items.isConnected)unmountPanel=markdownEditor(modal('md-edit'),doc,resource);
    }catch(error){notice(errorText(error));}
  }));
  const download=button('',async()=>{
    if(offlineDownload){offlineDownload.abort();return;}
    if(hasSavedSections)return statusPanel();
    const controller=new AbortController();offlineDownload=controller;
    const progress=(done,total)=>{
      const percent=Math.floor(100*done/total);
      if(percent===offlinePercent)return;
      offlinePercent=percent;updateDownload();
    };
    offlinePercent=0;updateDownload();
    try{
      await downloadOffline(controller.signal,progress);
      controller.signal.throwIfAborted();
      const complete=doc.kind==='reflow'?doc.hash:true;
      await remember(key('offline-complete'),complete);
      offlineSaved=true;hasSavedSections=doc.kind==='reflow';
      if($('offline-download') && dialog.open)closePanel();
      notice(t('saved-offline'));
    }catch(error){if(!controller.signal.aborted)notice(errorText(error));}
    finally{offlineDownload=null;updateDownload();}
  });
  download.id='offline-download';
  function updateDownload(){
    const current=$('offline-download')||download;
    current.textContent=offlineDownload?t('cancel')+' · '+offlinePercent+'%':t(hasSavedSections?'manage-offline':'save-offline');
  }
  updateDownload();
  items.append(button(t('drawing-tools'),markupPanel),button(t('skim'),openSkim),button(t('notes'),notesPanel),
    button(t('reading-clock'),()=>{unmountPanel=clock.panel(modal('reading-clock'));}),
    button(t('reading-status'),statusPanel),button(t('reader-shortcuts'),shortcutsPanel),download);
  const link=(label,href,filename)=>{const a=el('a',t(label),'action');a.href=href;a.download=filename;items.append(a);};
  link('open-file',origin+'/file',doc.title+'.'+doc.format);link('export',origin+'/notes.md',doc.title+'.md');
  if(doc.format==='pdf')link('annotated-pdf',origin+'/annotated.pdf',doc.title+'.annotated.pdf');
  if(serviceMode==='server')items.append(button(t('open-device'),async()=>{
    try{
      const url=new URL('/reader',location.origin);url.search=new URLSearchParams({id,page:String(position),lang});
      if(doc.kind==='reflow')url.searchParams.set('para',String(visibleParagraph()));
      const res=await api('/transfer/qr',json('POST',{url:url.href})),img=el('img',null,'qr'),src=URL.createObjectURL(await res.blob());
      img.src=src;img.alt=t('open-device');const dest=modal('open-device');dest.append(img,el('p',t('same-account'),'subtle'));
      if(navigator.clipboard)dest.append(button(t('copy-link'),()=>navigator.clipboard.writeText(url.href).catch(e=>notice(errorText(e)))));
      dialog.addEventListener('close',()=>URL.revokeObjectURL(src),{once:true});
    }catch(e){notice(errorText(e));}
  }));
  if(doc.kind==='fixed'){items.append(button(t('ocr'),openOcr));link('searchable-pdf',origin+'/searchable.pdf',doc.title+'.pdf');}
}
function openOcr(){
  const index=position,loc=locator(index);
  unmountPanel=ocrPanel(modal('ocr-review'),{
    id,index,resource,label:locationText(index),lang,
    preview:doc.format==='pdf'?async signal=>pageThumbnail(await documentPdf(),index,signal,6):null,
    text:signal=>readData('boxes/'+index,()=>api(resource+'/pages/'+index+'/text',{signal})),
    save:note=>saveAnnotation({id:uid(),author_id:owner,type:'note',note,quote:'',tags:[],color:'yellow',style:'solid',locator_start:loc,locator_end:loc})
  });
}
function placeSelection() {
  const toolbar=$('selection'),r=selection();
  if(!r && repaintAfterSelection){repaintAfterSelection=false;paintAnnotations();}
  if(r)noteCards?.close();
  if(!r||dialog.open){
    if(!toolbar.contains(document.activeElement))toolbar.hidden=true;
    return;
  }
  savedRange=r;
  const marked=annotationForRange(r),editable=marked&&owns(marked);
  $('highlight').hidden=!!marked;
  $('mark-style').hidden=!!marked&&!editable;
  $('mark-style').textContent=t(marked?'mark-style-edit':'pen-tool');
  $('note').hidden=!!marked&&!editable;
  $('note').textContent=t(marked?(marked.note?'note-pencil':'add-note'):'note');
  $('remove-mark').hidden=!editable;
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
  if(doc.kind==='reflow'){
    document.body.classList.add('reflow-reader');
    $('rail-type').onclick=()=>prefsPanel($('rail-type'));
    $('rail-scroll').onclick=()=>quickLayout('scroll',false);
    $('rail-spread').onclick=()=>quickLayout('paged',!article.classList.contains('facing-pages'));
    $('rail-night').onclick=()=>{
      if(prefs.railThemeBase){
        prefs.theme=prefs.railThemeBase;delete prefs.railThemeBase;
      }else{
        prefs.railThemeBase=prefs.theme;
        prefs.theme=$('rail-night').getAttribute('aria-pressed')==='true'?'day':'night';
      }
      applyPrefs();
    };
    systemDark.addEventListener('change',syncRail);
  }
  drawings=drawingTools({viewport,article,t,control:$('cancel-drawing'),notice,
    surfaceAt:(target,e)=>doc.kind==='reflow'?reflowSurface(target,article,e):target.closest('.pdfViewer .page[data-page],.sheet[data-page]'),
    currentSurface:()=>doc.kind==='reflow'?currentReflowSurface(article,visibleParagraph()):article.querySelector('[data-page="'+position+'"]'),
    rotation:surface=>surface.matches('.pdfViewer .page')?prefs.rotation||0:0,
    locate:surface=>doc.kind==='reflow'?reflowShapeLocator(surface,article,locator()):locator(Number(surface.dataset.page)),
    draft:style=>({id:uid(),author_id:owner,type:style==='sticky'?'note':'highlight',color:prefs.penColor||'blue',note:'',quote:'',tags:[],style}),
    edit:(note,opener)=>edit(note,false,opener),
  });
  clock=readingClock({t,choice:controls.choice,turn:()=>go(1,true),notice,close:closePanel,indicator:$('pause-turns'),
    focusReading:()=>viewport.focus({preventScroll:true}),
    canTurn:()=>ready&&!document.hidden&&!dialog.open&&!$('reader-outline')?.matches(':modal')&&!lastTouch&&!selection()&&!document.getElementById('note-preview')&&
      (position<doc.pages-1 || canScroll(1) || prefs.view==='columns'&&column<columns.length-1)});
  document.addEventListener('selectionchange',()=>{if(selection())clock.pause();});
  let clickGesture, textClick, cancelClickOnScroll, drag;
  viewport.addEventListener('pointerdown',e=>{
    if(!panning||!wholePdf()||e.pointerType!=='mouse'||e.button!==0)return;
    e.preventDefault();drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener('pointermove',e=>{if(drag)viewport.scrollTo(drag.left+drag.x-e.clientX,drag.top+drag.y-e.clientY);});
  viewport.addEventListener('lostpointercapture',()=>drag=null);
  const interactive='a,button,input,select,textarea,summary,[contenteditable=true]';
  document.addEventListener('pointerdown',e=>{
    clearTimeout(textClick);
    if(!e.isPrimary){lastTouch=null;clickGesture=null;}
  },true);
  viewport.addEventListener('pointerdown',e=>{
    clock.restart();
    dismissTapHint();activity=Date.now();clickGesture=null;
    if((e.defaultPrevented&&!drag)||!e.isPrimary||e.button!==0){lastTouch=null;return;}
    lastTouch={id:e.pointerId,x:e.clientX,y:e.clientY,travelX:0,travelY:0,at:performance.now(),top:viewport.scrollTop,left:viewport.scrollLeft,selected:!!selection()};
  });
  viewport.addEventListener('pointermove',e=>{
    if(lastTouch?.id!==e.pointerId)return;
    lastTouch.travelX=Math.max(lastTouch.travelX,Math.abs(e.clientX-lastTouch.x));
    lastTouch.travelY=Math.max(lastTouch.travelY,Math.abs(e.clientY-lastTouch.y));
  });
  viewport.addEventListener('pointercancel',()=>{clock.restart();lastTouch=null;clickGesture=null;});
  viewport.addEventListener('contextmenu',()=>{lastTouch=null;clearTimeout(textClick);});
  function zoneAt(x){
    const box=viewport.getBoundingClientRect();
    return tapZone((x-box.left)/box.width,tapZones);
  }
  viewport.addEventListener('pointerup',e=>{
    clock.restart();
    const g=lastTouch;lastTouch=null;
    if(!g||g.id!==e.pointerId||performance.now()-g.at>420||dialog.open)return;
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    const scrolled=Math.abs(viewport.scrollTop-g.top)>4||Math.abs(viewport.scrollLeft-g.left)>4;
    const stationary=Math.max(Math.abs(dx),Math.abs(dy),g.travelX,g.travelY)<=8;
    if(g.selected||scrolled){
      // A stationary mouse click can dismiss a selection or land during trackpad momentum.
      if(!stationary||e.pointerType!=='mouse'||!document.body.classList.contains('immersive')||
        zoneAt(e.clientX)!==0||e.target.closest(interactive+',img,mark'))return;
    }
    if(!g.selected&&selection())return;
    if(!drag&&Math.abs(dx)>60&&Math.max(Math.abs(dy),g.travelY)<32 && viewport.classList.contains('swipe-pages') && !e.target.closest(interactive+',img,mark')){
      go((dx<0?1:-1)*(viewport.dir==='rtl'?-1:1));return;
    }
    if(stationary)clickGesture={type:e.pointerType,at:performance.now(),hadSelection:g.selected};
  });
  document.addEventListener('pointerup',e=>{
    if(lastTouch?.id===e.pointerId){lastTouch=null;clock.restart();}
  });
  viewport.addEventListener('click',async e=>{
    const link=e.target.closest('a[href]'),img=e.target.closest('img'),marked=e.target.closest('mark[data-mark-id]');
    if(link && article.contains(link)&&doc.kind==='reflow'&&link.closest('.rd-book'))e.preventDefault();
    if(!ready||dialog.open||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    const gesture=clickGesture;clickGesture=null;
    const keyboard=e.detail===0;
    if(!keyboard&&(!gesture||performance.now()-gesture.at>650||(!gesture.hadSelection&&selection())))return;
    if(keyboard && marked && !link){noteCards.show(marked,'focus');return;}
    if(link&&link.closest('.rd-book')&&doc.kind==='reflow'){
      const target=link.dataset.section?Number(link.dataset.section):position;
      const fragment=link.getAttribute('href').replace(/^#/,'');
      if(target<0||target>=doc.pages)return;
      try{
        if(fragment && (link.closest('sup')||link.getAttribute('role')==='doc-noteref')){
          let node=article;
          if(target!==position){const html=await readSection(target);node=cleanSection(html,target);}
          const note=node.querySelector('#'+CSS.escape(fragment));
          if(note){modal('footnote',link).append(el('p',note.textContent));return;}
        }
        const back=snapshot();await showPage(target);
        const targetNode=fragment&&article.querySelector('#'+CSS.escape(fragment));
        if(targetNode && focus.active){focus.reveal(targetNode);reportFocus();}
        else if(targetNode)targetNode.scrollIntoView({block:'start'});
        recordJump(back);
      }catch(error){notice(errorText(error));}
      return;
    }
    if(img&&doc.kind==='reflow'){
      const big=el('img');big.src=img.src;big.alt=img.alt;modal('illustration',viewport).append(big);return;
    }
    if(keyboard||e.target.closest(interactive))return;
    clearTimeout(textClick);
    const zone=zoneAt(e.clientX), immersive=document.body.classList.contains('immersive');
    const reveal=zone===0&&immersive&&!marked;
    if(wholePdf()&&gesture.type==='mouse'&&!marked&&!reveal)return;
    const inText=e.target.closest(paragraphSelector+',mark,.textLayer span,.boxes span');
    const pdfFit=doc.kind==='fixed'&&zone===0&&!inText;
    // Chromium can collapse a previous selection after dispatching click.
    const waitForDoubleClick=gesture.type==='mouse'&&(inText||gesture.hadSelection)||pdfFit;
    if(waitForDoubleClick&&e.detail>1){
      if(pdfFit&&e.detail===2)pdfOption('fit',prefs.fit==='width'?'height':'width');
      return;
    }
    function tap(){
      if(selection()||dialog.open)return;
      const annotation=marked&&markedAnnotation(marked);
      if(annotation){
        noteCards.show(marked,'press',{x:e.clientX,y:e.clientY});
        return;
      }
      if(zone){
        if(tapZones.action!=='disabled')go(zone*(viewport.dir==='rtl'?-1:1)*(tapZones.action==='reverse'?-1:1));
      }
      else setImmersive(!immersive,true);
    }
    // A mouse double-click selects a word (or changes the PDF fit on blank paper).
    if(waitForDoubleClick){
      cancelClickOnScroll=!reveal;
      textClick=setTimeout(tap,300);
    }
    else tap();
  });
  let lastPagedWheel=-Infinity;
  viewport.addEventListener('wheel',e=>{
    clock.restart();
    if(!e.ctrlKey&&!e.metaKey){
      if(doc.kind==='reflow'&&(prefs.mode==='paged'||focus.active)&&!e.shiftKey&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){
        e.preventDefault();
        const now=performance.now();
        if(now-lastPagedWheel>160)go(Math.sign(e.deltaY));
        lastPagedWheel=now;
        return;
      }
      if(wholePdf() && prefs.mode!=='scroll' && Math.abs(e.deltaY)>Math.abs(e.deltaX)){
        const step=Math.sign(e.deltaY),atEdge=step>0?viewport.scrollTop>=viewport.scrollHeight-viewport.clientHeight-1:viewport.scrollTop<=1;
        if(atEdge){e.preventDefault();if(performance.now()-lastTurn>180)go(step);}
      }
      return;
    }
    e.preventDefault();
    if(wholePdf()){zoomPdf(Math.exp(-Math.max(-120,Math.min(120,e.deltaY))*.002),[e.clientX,e.clientY]).catch(failed);return;}
    const delta=Math.sign(-e.deltaY);
    if(doc.kind==='fixed')prefs.zoom=Math.max(.6,Math.min(2.5,prefs.zoom+delta*.1));
    else prefs.size=Math.max(14,Math.min(40,prefs.size+delta));
    applyPrefs();showPage(position,paragraph).catch(failed);
  },{passive:false});
  $('folio').onclick=openSkim;
  $('folio').title=t('skim');
  $('reveal').onclick=()=>{setImmersive(false);(outline?($('outline-toggle').hidden?$('outline-close'):$('outline-toggle')):$('toc')).focus({preventScroll:true});};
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
  readingAssistant({owner,choice:controls.choice,path:resource,book:doc,modal,jump:openPosition,describe:locationText,notice,
    passage:()=>({para:focus.index,quote:focus.range()?.toString().trim()}),
    mount: cleanup => { unmountPanel = cleanup; },
    location: () => {
      const chapter = chapterAt(position), start = chapter?.index ?? position;
      const next = chapter && toc.reduce((end, entry) =>
        entry.index > start && entry.level <= chapter.level ? Math.min(end, entry.index) : end, doc.pages);
      return {part:position,start,end:next || position + 1,chapter:chapter?.title};
    }});
  void syncDictionary();
  watchDictionary(()=>void syncDictionary(true));
  window.addEventListener('pageshow',event=>{if(event.persisted)void syncDictionary(true);});
  $('lookup-word').onclick=lookupSelection;
  $('find-selection').onclick=()=>findPanel((savedRange?.toString()||'').trim().slice(0,128));
  $('find').onclick=findPanel;$('tools').onclick=toolsPanel;$('review').onclick=notesPanel;
  $('bookmark').onclick=async()=>{
    paragraph=visibleParagraph();const b=$('bookmark'),found=currentBookmark();b.disabled=true;
    try{await saveAnnotation(found||{id:uid(),author_id:owner,type:'bookmark',quote:'',note:'',color:'yellow',tags:[],locator_start:locator()},!!found);}
    catch(e){notice(errorText(e));}finally{b.disabled=false;}
  };
  document.addEventListener('selectionchange',placeSelection);
  window.visualViewport?.addEventListener('resize',placeSelection);
  $('selection').addEventListener('mousedown',e=>e.preventDefault());
  async function highlight(range){
    if(!range)return;
    const a=draftMark('highlight',range);
    try{
      await saveAnnotation(a);
      notice(t('highlighted'),t('add-note'),()=>edit(annotations.find(x=>x.id===a.id&&owns(x))||a));
      $('notice').dataset.newMark=a.id;
    }
    catch(e){notice(errorText(e));}
  }
  $('highlight').onclick=()=>highlight(savedRange);
  $('focus-highlight').onclick=()=>highlight(focus.range());
  $('focus-note').onclick=()=>{
    const range=focus.range();
    if(range)edit(draftMark('note',range));
  };
  $('focus-split').onclick=()=>{
    const wasSplit=focus.split;
    focus.toggleSentences();
    if(!wasSplit&&!focus.split)notice(t('focus-single'));
    informPosition();
  };
  $('mark-style').onclick=()=>{if(savedRange)edit(annotationForRange(savedRange)||draftMark('highlight'),false,$('mark-style'),true);};
  $('note').onclick=()=>{if(savedRange)edit(annotationForRange(savedRange)||draftMark('note'));};
  $('remove-mark').onclick=()=>{const a=annotationForRange(savedRange);if(a&&owns(a))deleteMark(a);};
  $('copy').onclick=async()=>{
    if(!savedRange)return;
    if(navigator.clipboard)try{await navigator.clipboard.writeText(selection()?getSelection().toString():savedRange.toString());notice(t('copied'));return;}catch{}
    const text=getSelection();text.removeAllRanges();text.addRange(savedRange);
    notice(t(document.execCommand('copy')?'copied':'copy-selection-manual'));
  };
  viewport.addEventListener('scroll',()=>{
    activity=Date.now();if(cancelClickOnScroll)clearTimeout(textClick);clearTimeout(scrollTimer);
    if(!$('selection').hidden)placeSelection();
    scrollTimer=setTimeout(()=>{focus.fromScroll();paragraph=visibleParagraph();informPosition();queuePosition();},110);
  });
  document.addEventListener('keydown',e=>{
    activity=Date.now();
    if(dialog.open||e.defaultPrevented||e.isComposing||e.target.closest('#note-preview,#reader-outline,.pdf-choices,.pdf-choice-overlay,input,textarea,select,[contenteditable=true]'))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();findPanel();return;}
    if(wholePdf() && (e.ctrlKey||e.metaKey)){
      if(['+','=','-'].includes(e.key)){e.preventDefault();zoomPdf(e.key==='-'?1/1.2:1.2).catch(failed);}
      if(e.key==='0'){e.preventDefault();pdfOption('fit','height');}
      if(e.key==='1'){e.preventDefault();pdfOption('fit','actual');}
      if(e.key==='g'){e.preventDefault();setImmersive(false);$('pdf-page-number').focus();}
    }
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(focus.active && !e.shiftKey && !selection() && !e.target.closest(interactive+',mark,[role=button]')){
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();go(e.key==='ArrowDown'?1:-1);return;
      }
      if(e.key===' '){
        e.preventDefault();setImmersive(false);
        $('focus-tools').querySelector('button:not(:disabled)')?.focus({preventScroll:true});return;
      }
      const command={'1':'focus-highlight','2':'focus-note','3':'focus-split'}[e.key];
      if(command){e.preventDefault();if(!e.repeat)$(command).click();return;}
    }
    if(e.key==='?' && e.target===viewport && !selection()){e.preventDefault();shortcutsPanel();return;}
    if(e.key.toLowerCase()==='i' && !e.shiftKey && !e.repeat && !selection()){
      e.preventDefault();
      dismissTapHint();
      const immersive=document.body.classList.contains('immersive');
      if(!immersive)setImmersive(true,true);
      setFolio(!immersive || !prefs.folio);
      viewport.focus({preventScroll:true});return;
    }
    if(e.key.toLowerCase()==='g' && !selection()){e.preventDefault();openSkim();return;}
    if(wholePdf()&&['Home','End'].includes(e.key)){e.preventDefault();jumpIndex(e.key==='Home'?0:doc.pages-1);return;}
    if(wholePdf()&&prefs.mode==='scroll'&&['PageDown','PageUp',' '].includes(e.key)&&!e.target.closest(interactive)){
      e.preventDefault();viewport.scrollBy(0,viewport.clientHeight*.9*(e.key==='PageUp'||e.shiftKey?-1:1));return;
    }
    if(e.key==='F10'&&e.shiftKey&&selection()){e.preventDefault();$('selection').querySelector('button:not([hidden])')?.focus({preventScroll:true});return;}
    if(e.key==='Escape'){
      e.preventDefault();
      if(selection()){getSelection().removeAllRanges();viewport.focus({preventScroll:true});}
      else if(outline?.close())return;
      else if(document.body.classList.contains('immersive'))$('reveal').click();
      else leaveReader();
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
  document.querySelector('[data-back]').onclick=leaveReader;
  window.addEventListener('pagehide',event=>{checkpointViewport().catch(()=>{});if(!event.persisted){offlineDownload?.abort();loadController?.abort();pdf?.then(document=>document.destroy()).catch(()=>{});}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpointViewport().catch(()=>{});else activity=Date.now();});
  setInterval(()=>{if(!document.hidden&&Date.now()-activity<30000)api('/sessions/heartbeat',json('POST',{doc_id:id,device_id:device,page:position,active:true})).catch(()=>{});},20000);
  let resize;
  const resized=()=>{clearTimeout(resize);resize=setTimeout(async()=>{
    if(!ready)return;
    try {
      if(pdfView)(await pdfView).resize();
      if(focus.active){focus.align();informPosition();}
      else if(doc.kind==='fixed'||prefs.mode==='paged')await showPage(position,paragraph);
    }catch(error){failed(error);}
  },120);};
  let width=viewport.clientWidth,height=viewport.clientHeight;
  wideReader.addEventListener('change',()=>{syncRail();resized();});
  const observer=new ResizeObserver(()=>{
    syncRail();
    if(width===viewport.clientWidth && height===viewport.clientHeight)return;
    width=viewport.clientWidth;height=viewport.clientHeight;resized();
  });observer.observe(viewport);
}
async function loadBook() {
  if(!id)throw Error(t('no-doc'));
  const initial=await shelfSession();
  try {const me=await api('/me');session=await readerSession(initial,me.id);}
  catch(e){if(e.status){if(e.status===401)await signOut(initial);throw e;}if(!initial.owner)throw e;session=initial;}
  if(!session){location.replace('/');return;}
  owner=session.owner;
  device=localStorage.getItem('lampbean.device')||uid();localStorage.setItem('lampbean.device',device);
  try{tapZones=readTapZones(JSON.parse(localStorage.getItem(owner+'/tap-zones')));}catch{tapZones=readTapZones();}
  let status,remote,local,outbox,complete,onlineProgress=false;
  [[doc,toc,annotations,remote,fonts,status],[local,outbox,offlineFile,complete]]=await Promise.all([
    Promise.all([
      readData('meta',()=>api(resource)),readData('toc',()=>api(resource+'/toc')),
      readAnnotations(),
      readData('remote-progress',async()=>{const value=await api(resource+'/progress');onlineProgress=true;return value;}).catch(()=>null),
      readData('fonts',()=>api('/fonts')).catch(()=>[]),readData('service-mode',()=>api('/status')).catch(()=>null),
    ]),
    Promise.all([cached(key('position')),changes(owner),cached(key('file')),cached(key('offline-complete'))])
  ]);
  prefs={...defaults,...layoutDefaults(),...storedSettings(key('settings'))};
  if(doc.format==='pdf' && prefs.mode==='spread')Object.assign(prefs,{mode:'paged',pdfFacing:true});
  serviceMode=status?.mode;
  for(const op of outbox)if(op.entity==='annotation'&&op.doc_id===id){
    annotations=annotations.filter(a=>a.id!==op.id||!owns(a));
    if(op.op!=='delete')annotations.push({...op.data,author_id:op.owner,seq:op.base_seq});
  }
  const saved=local||remote;
  const handoff=onlineProgress && !params.has('page') && otherDevicePlace(local,remote,device,
    outbox.some(op=>op.entity==='progress' && op.doc_id===id));
  if(handoff)restoredPlace=local.locator;
  hasSavedSections=doc.kind==='reflow' && !!doc.hash && complete===doc.hash;
  offlineSaved=hasSavedSections || complete===true || offlineFile?.size===doc.size;
  return {saved,handoff};
}
async function init({saved,handoff}) {
  $('title').textContent=doc.title;$('author').textContent=doc.authors||doc.format.toUpperCase();document.title=windowTitle(doc.title);
  const entries=contentsEntries();
  let picked;
  outline=readerOutline({entries,prefs,storePrefs,book:doc,t,contents:controls.contents,
    location:()=>({locationLabel:locationText(position),percent:readingPercent(),current:picked?.index===position?picked:toc.length?chapterAt(position):entries[position]}),
    async choose(entry){
      const here=snapshot();
      picked=entry;
      try{
        if(!await moveTo(doc.kind==='fixed'?{page:entry.index}:{section:entry.index}))return;
        if(doc.kind==='reflow'){
          // Older cached outlines contain only titles and section indexes.
          const heading=entry.fragment?article.querySelector('#'+CSS.escape(entry.fragment)):
            [...article.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(node=>node.textContent.trim()===entry.title.trim());
          if(heading && focus.active){focus.reveal(heading);informPosition();}
          else heading?.scrollIntoView({block:'start',inline:'nearest'});
          paragraph=visibleParagraph();
          queuePosition();
        }
        if(position!==positionOf(here)||paragraph!==(here.para??0))recordJump(here);
      }catch(error){failed(error);}
    }});
  if(doc.format==='pdf'){
    document.body.classList.add('pdf-reader');
    if(!localStorage.getItem(key('settings')) && !narrow.matches){prefs.immersive=false;}
    const {pdfTools}=await import('./pdf-tools.js');
    pdfToolbar=pdfTools({total:doc.pages,jump:jumpIndex,mountChoices:controls.pdfChoices,zoom:f=>zoomPdf(f).catch(failed),
      fit:value=>pdfOption('fit',value),mode:value=>pdfOption('mode',value),facing:()=>pdfOption('pdfFacing',!facingFixed()),rotate:()=>pdfOption('rotation',((prefs.rotation||0)+90)%360),pan:value=>{panning=value;viewport.classList.toggle('hand-tool',value);}});
    const css=el('link');css.rel='stylesheet';css.href='/assets/pdf/viewer.css';
    await new Promise((resolve,reject)=>{css.onload=resolve;css.onerror=()=>reject(Error(t('connection-error')));document.head.append(css);});
  }else if(doc.kind==='fixed' && prefs.mode==='scroll')prefs.mode='paged';applyPrefs();setImmersive(prefs.immersive);wire();
  await showPage(params.has('page')?Number(params.get('page')):saved?.locator?.page??saved?.locator?.section??0,params.has('page')?Math.max(0,Math.min(1000000,parseInt(params.get('para'),10)||0)):saved?.locator?.para??0);
  ready=true;document.body.classList.add('ready');
  if(params.get('panel')==='appearance' && doc.kind==='reflow'){
    setImmersive(false);
    prefsPanel();
    panel.querySelector('.reader-type-picker [role=combobox]')?.focus({preventScroll:true});
    const address=new URL(location.href);address.searchParams.delete('panel');history.replaceState(history.state,'',address);
  }
  if(handoff){restoredPlace=snapshot();notice(t('other-device'),t('jump'),()=>openPosition(handoff));}
  else showTapHint();
  await flush().catch(()=>{});
}
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('/sw.js',{type:'module'}).catch(()=>{});
  navigator.serviceWorker.addEventListener('message',e=>{
    if(e.data?.type!=='signed-out')return;
    ready=false;clearTimeout(progressTimer);noteCards?.close();
    loadController?.abort();replaceSection(article,document.createDocumentFragment());refreshPins?.();
    for(const modal of document.querySelectorAll('dialog[open]'))modal.close();
    document.body.hidden=true;localStorage.removeItem('lampbean.last-owner');location.replace('/');
  });
}
function entryError(error){
  document.body.classList.add('entry-error');setImmersive(false);
  for(const node of document.querySelectorAll('.bar button:not([data-back]),.bar input'))node.disabled=true;
  if(error.status!==401)failed(error);
}
// The HTML starts this module alongside the controls bundle. Its later import
// reuses the same module, so authentication and book reads run just once.
const opening=loadBook().catch(entryError);
export function startReader(ui){
  controls=ui;
  noteCards=ui.notePreview({article,t,lookup:markedAnnotation,owns,edit:(note,mark,style)=>edit(note,false,mark,style),select:selectPassage,remove:deleteMark,
    canOpen:()=>ready&&!dialog.open&&!selection()});
  refreshPins=markPins({article,viewport,t,open:mark=>{getSelection()?.removeAllRanges();noteCards.show(mark,'press');}});
  navigation=ui.navigation(document.querySelector('.bottom'),{t,turn:go,jump:jumpIndex,skim:openSkim,contents:openContents,settings:prefsPanel});
  opening.then(book=>book && init(book)).catch(entryError);
}
