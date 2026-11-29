import { $, api, button, el, exitPage, json, lang, showError, t, uid } from './common.js';
import './icons.js';
import { activeOwner, setOwner, signOut, cached, remember, changes, enqueue, acknowledge } from './offline.js';
import { drawPdf, openPdf, overlay, preview, frame } from './pdf-page.js';

const params=new URLSearchParams(location.search), id=params.get('id');
const resource='/docs/'+encodeURIComponent(id), origin='/api/v1'+resource;
const article=$('article'), viewport=$('viewport'), panel=$('panel'), dialog=$('dialog');
const narrow=matchMedia('(max-width: 649px)');
const colors={yellow:'#eed58c',green:'#b4d5b2',blue:'#b1cee2',rose:'#e6bbc2'};
let owner,doc,toc=[],annotations=[],fonts=[],pdf,position=0,paragraph=0,savedRange,prior,noticeTimer,renderVersion=0,progressTimer,activity=Date.now(),scrollTimer,lastTouch;
let prefs,device,flushing,offlineFile,loadController,serviceMode;
let column=0,columns=[],searchTerm='';
const linkedBlobs=new Map(), loadedFonts=new Map();
const key=field=>[owner,id,field].join('/');
const defaults={theme:'system',font:'serif',size:21,leading:1.75,mode:'scroll',direction:'auto',zoom:1,view:'whole',fit:'width',contrast:1,align:'start',indent:0,gap:1,margin:0,bookFonts:'off'};
function notice(text,action,fn) {
  const box=$('notice');clearTimeout(noticeTimer);box.hidden=false;box.replaceChildren(document.createTextNode(text));
  if(action)box.append(button(action,fn));
  noticeTimer=setTimeout(()=>box.hidden=true,action?7000:3500);
}
async function readData(name,fetchValue) {
  try {const value=await fetchValue();await remember(key(name),value);return value;}
  catch(e){if(e.status)throw e;const saved=await cached(key(name));if(saved===undefined)throw e;return saved;}
}
function modal(label) {
  $('selection').hidden=true;$('panel-title').textContent=t(label);panel.replaceChildren();
  if(!dialog.open)dialog.showModal();
  return panel;
}
function listItem(parent,text,fn,active=false){
  const b=button(text,fn);if(active)b.setAttribute('aria-current','true');parent.append(b);return b;
}
function openPosition(loc,rememberOrigin=true){
  if(rememberOrigin)prior=locator();
  const index=loc.page??loc.section??0;
  dialog.close();showPage(index,loc.para??0).catch(failed);
  if(rememberOrigin)notice(t('return-position'),t('jump'),()=>{const back=prior;prior=null;if(back)openPosition(back,false);$('notice').hidden=true});
}
function tocList(node) {
  node.replaceChildren();
  const entries=toc.length?toc:Array.from({length:doc.pages},(_,index)=>({index,title:t(doc.kind==='fixed'?'page':'section')+' '+(index+1)}));
  for(const entry of entries) {
    const b=listItem(node,entry.title,()=>openPosition(doc.kind==='fixed'?{page:entry.index}:{section:entry.index}),position===entry.index);
    b.style.paddingInlineStart=(12+Math.max(0,(entry.level||1)-1)*12)+'px';
  }
}
function openContents() {
  if(!narrow.matches) {const side=$('side');side.hidden=!side.hidden;tocList($('side-items'));if(doc.kind==='fixed')showPage(position).catch(failed);return;}
  const container=modal('contents');const rows=el('div',null,'list');container.append(rows);tocList(rows);
}
function locator(index=position,para=paragraph) {
  const loc={v:1,kind:doc.kind,doc_hash:doc.hash};
  return doc.kind==='fixed'?{...loc,page:index}:{...loc,section:index,para,offset:0};
}
function applyPrefs() {
  document.documentElement.dataset.theme=prefs.theme;
  document.body.style.setProperty('--size',prefs.size+'px');document.body.style.setProperty('--leading',prefs.leading);
  document.body.style.setProperty('--paragraph-gap',prefs.gap+'em');
  article.style.setProperty('--indent',prefs.indent+'em');article.style.setProperty('--margin-extra',prefs.margin+'px');
  article.style.setProperty('--text-align',prefs.align);article.style.setProperty('--scan-contrast',String(prefs.contrast));
  article.dataset.bookFonts=prefs.bookFonts;
  const custom=fonts.find(f=>f.id===prefs.font);
  if(custom)installFont(custom).catch(e=>notice(e.message));
  document.body.style.setProperty('--font',custom?'"lb-'+custom.id+'",serif':prefs.font==='sans'?'system-ui,sans-serif':'Georgia,"Noto Serif CJK SC",serif');
  article.dir=prefs.direction==='rtl'?'rtl':prefs.direction==='auto'&&/^(ar|he|fa|ur)/i.test(doc.lang)?'rtl':'ltr';
  article.style.writingMode=doc.kind==='reflow'&&prefs.direction==='vertical'?'vertical-rl':'';
  article.lang=doc.lang||lang;localStorage.setItem(key('settings'),JSON.stringify(prefs));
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
  const form=el('div',null,'form');modal('appearance').append(form);
  function choice(label,field,options) {
    const l=el('label',t(label)),select=el('select');
    for(const [v,text] of options){const o=el('option',text);o.value=v;select.append(o);}
    select.value=prefs[field];select.onchange=()=>{prefs[field]=select.value;applyPrefs();showPage(position,paragraph).catch(failed);};l.append(select);form.append(l);
  }
  function slider(label,field,min,max,step) {
    const l=el('label'),caption=el('span',t(label)+' · '+prefs[field]),input=el('input');
    Object.assign(input,{type:'range',min,max,step,value:prefs[field]});input.oninput=()=>{prefs[field]=+input.value;caption.textContent=t(label)+' · '+prefs[field];applyPrefs();};input.onchange=()=>showPage(position,paragraph).catch(failed);l.append(caption,input);form.append(l);
  }
  choice('theme','theme',['system','day','paper','night'].map(v=>[v,t(v)]));
  if(doc.kind==='reflow'){
    choice('font','font',[['serif',t('serif')],['sans',t('sans')],...fonts.map(f=>[f.id,f.family+' '+f.style])]);
    slider('size','size',14,40,1);slider('leading','leading',1.25,2.5,.05);
    slider('paragraph-gap','gap',0,2,.1);slider('first-indent','indent',0,3,.25);slider('page-margins','margin',0,48,2);
    choice('alignment','align',['start','justify'].map(v=>[v,t(v)]));
    choice('embedded-fonts','bookFonts',['off','on'].map(v=>[v,t(v)]));
    choice('mode','mode',['scroll','paged'].map(v=>[v,t(v)]));choice('direction','direction',['auto','horizontal','vertical','rtl'].map(v=>[v,t(v)]));
  }else{
    choice('mode','mode',(narrow.matches?['paged']:['paged','spread']).map(v=>[v,t(v)]));slider('zoom','zoom',.6,2.5,.1);
    choice('page-area','view',['whole','trim','columns','reflow'].map(v=>[v,t(v)]));
    choice('fit-page','fit',['width','height'].map(v=>[v,t(v)]));slider('scan-contrast','contrast',.7,1.8,.05);
  }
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
function paintAnnotations() {
  const bookmarks=annotations.some(a=>a.type==='bookmark'&&indexOf(a)===position);
  $('bookmark').setAttribute('aria-pressed',String(bookmarks));$('bookmark').setAttribute('aria-label',t(bookmarks?'remove-bookmark':'bookmark'));
  if(!globalThis.CSS?.highlights)return;
  for(const color of Object.keys(colors)){
    const marks=new Highlight();
    for(const a of annotations.filter(a=>a.color===color && a.type!=='bookmark')){
      const scope=doc.kind==='fixed'?article.querySelector('[data-page="'+indexOf(a)+'"]'):indexOf(a)===position?article:null;
      if(!scope)continue;
      const r=rangeIn(scope,a.quote,a.locator_start?.anchor);if(r)marks.add(r);
    }
    CSS.highlights.set('lb-'+color,marks);
  }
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
function informPosition() {
  $('position').textContent=(position+1)+' / '+doc.pages;$('progress').value=position;
  $('prev').disabled=position===0 && viewport.scrollTop<=1 && Math.abs(viewport.scrollLeft)<=1;
  $('next').disabled=position>=doc.pages-1 && (doc.kind==='fixed'||viewport.scrollWidth<=viewport.clientWidth+2 && viewport.scrollHeight<=viewport.clientHeight+2);
  paintAnnotations();if(!$('side').hidden)tocList($('side-items'));
}
async function createSheet(n,w) {
  if(doc.format==='pdf') {
    if(!pdf)pdf=await openPdf(origin+'/file',offlineFile);
    const sheet=await drawPdf(pdf,n,w,prefs.zoom);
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
async function sectionAssets(body,attach) {
  const paths=new Set([...body.querySelectorAll('img[src]')].map(img=>img.getAttribute('src')));
  for(const path of paths){
    if(!path.startsWith(origin+'/resources/'))continue;
    const data=await readData('asset/'+path,async()=>(await api(path.substring('/api/v1'.length))).blob());
    if(!attach)continue;
    if(!linkedBlobs.has(path))linkedBlobs.set(path,URL.createObjectURL(data));
    for(const img of body.querySelectorAll('img[src]'))if(img.getAttribute('src')===path)img.src=linkedBlobs.get(path);
  }
}
async function showPage(target,para=0) {
  if(!doc)return;
  const n=Math.max(0,Math.min(doc.pages-1,Number(target)||0)),version=++renderVersion;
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
  position=n;paragraph=para;article.className=doc.kind==='fixed'&&!reflow?'fixed '+prefs.theme:doc.kind==='reflow'&&prefs.mode==='paged'?'paged':'';
  if(article.classList.contains('paged')){
    article.style.setProperty('--column-width',Math.floor(viewport.clientWidth*.90)-2+'px');article.style.setProperty('--column-gap',Math.ceil(viewport.clientWidth*.10)+'px');
  }
  for(const img of article.querySelectorAll('[data-temporary-url]'))URL.revokeObjectURL(img.dataset.temporaryUrl);
  article.replaceChildren(body);viewport.scrollTo(0,0);
  if(para>0)paragraphs()[para]?.scrollIntoView({block:'start'});
  informPosition();queuePosition();
}
function failed(err){
  if(err.name==='AbortError')return;
  const box=el('div',null,'form');box.append(el('p',err.message),button(t('retry'),()=>showPage(position).catch(failed)));
  if(doc){const link=el('a',t('original'));link.href=origin+'/file';link.download=doc.title+'.'+doc.format;box.append(link);}
  article.replaceChildren(box);
}
function go(step) {
  if(!doc||dialog.open)return;
  if(doc.kind==='fixed'&&prefs.view==='columns'&&column+step>=0&&column+step<columns.length){
    column+=step;showPage(position).catch(failed);return;
  }
  if(doc.kind==='reflow'){
    if(prefs.mode==='paged'){
      const x=Math.abs(viewport.scrollLeft);
      if(step>0&&x<viewport.scrollWidth-viewport.clientWidth-3||step<0&&x>3){viewport.scrollBy((article.dir==='rtl'?-1:1)*step*viewport.clientWidth,0);return;}
    }else if(step>0&&viewport.scrollTop<viewport.scrollHeight-viewport.clientHeight-3||step<0&&viewport.scrollTop>3){viewport.scrollBy(0,step*(viewport.clientHeight-48));return;}
  }
  const stride=doc.kind==='fixed'&&prefs.mode==='spread'&&prefs.view!=='columns'&&!narrow.matches?2:1;
  showPage(position+step*stride).catch(failed);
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
  const data={...a,device_id:device};delete data.seq;
  const time=Date.now();
  await enqueue({op_id:uid(),owner,created:time,hlc:{millis:time,counter:0},entity:'annotation',id:a.id,doc_id:id,op:remove?'delete':'upsert',base_seq:a.seq||0,data});
  annotations=annotations.filter(x=>x.id!==a.id);if(!remove)annotations.push(a);
  await remember(key('annotations'),annotations);paintAnnotations();getSelection()?.removeAllRanges();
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
      annotations=await readData('annotations',()=>api(resource+'/annotations'));paintAnnotations();
    }
  };
  flushing=(navigator.locks?navigator.locks.request('lampbean-sync/'+owner,send):send()).finally(()=>flushing=null);
  return flushing;
}
function edit(a) {
  const root=modal('note'),quote=el('blockquote',a.quote),form=el('form',null,'form'),label=el('label',t('note')),area=el('textarea');
  area.rows=4;area.maxLength=16000;area.value=a.note||'';label.append(area);let color=a.color||'yellow';
  const swatches=el('div',null,'colors actions');
  for(const [name,hex] of Object.entries(colors)){
    const b=button('',()=>{color=name;for(const node of swatches.children)node.setAttribute('aria-pressed',String(node===b));});
    b.style.setProperty('--swatch',hex);b.setAttribute('aria-label',t(name));b.setAttribute('aria-pressed',String(name===color));swatches.append(b);
  }
  const actions=el('div',null,'actions'),save=el('button',t('save'),'primary');save.type='submit';actions.append(save);
  if(annotations.some(existing=>existing.id===a.id))actions.append(button(t('delete'),async()=>{
    try{await saveAnnotation(a,true);dialog.close();notice(t('deleted'),t('undo'),()=>saveAnnotation(a).catch(e=>notice(e.message)));}catch(e){notice(e.message);}
  }));
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await saveAnnotation({...a,color,note:area.value,type:a.type==='bookmark'?'bookmark':area.value.trim()?'note':'highlight'});dialog.close();}catch(e){notice(e.message);}finally{save.disabled=false;}};
  form.append(label,swatches,actions);if(a.quote)root.append(quote);root.append(form);area.focus();
}
function notesPanel() {
  const root=modal('notes'),items=el('div',null,'list');
  if(!annotations.length)items.append(el('p',t('no-notes'),'subtle'));
  for(const a of [...annotations].sort((a,b)=>indexOf(a)-indexOf(b))) {
    const row=el('div',null,'note-item');row.append(button(a.note||a.quote||t('bookmark'),()=>edit(a)),button(t('position')+' '+(1+indexOf(a)),()=>openPosition(a.locator_start),'subtle'));items.append(row);
  }
  root.append(items);
}
function queuePosition(){
  clearTimeout(progressTimer);
  progressTimer=setTimeout(()=>writePosition().catch(e=>notice(e.message)),250);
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
      }catch(e){rows.textContent=e.message;}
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
  notice(t('saved-offline'));
}
function toolsPanel() {
  const root=modal('layout-tools'),items=el('div',null,'list');root.append(items);
  items.append(button(t('notes'),notesPanel),button(t('save-offline'),async e=>{e.currentTarget.disabled=true;try{await downloadOffline();dialog.close()}catch(error){notice(error.message);toolsPanel();}}));
  const link=(label,href,filename)=>{const a=el('a',t(label),'action');a.href=href;a.download=filename;items.append(a);};
  link('open-file',origin+'/file',doc.title+'.'+doc.format);link('export',origin+'/notes.md',doc.title+'.md');
  if(doc.format==='pdf')link('annotated-pdf',origin+'/annotated.pdf',doc.title+'.annotated.pdf');
  if(serviceMode==='server')items.append(button(t('open-device'),async()=>{
    try{
      const url=new URL('/reader',location.origin);url.search=new URLSearchParams({id,page:String(position),lang});
      const res=await api('/transfer/qr',json('POST',{url:url.href})),img=el('img',null,'qr'),src=URL.createObjectURL(await res.blob());
      img.src=src;img.alt=t('open-device');const dest=modal('open-device');dest.append(img,el('p',t('same-account'),'subtle'));
      if(navigator.clipboard)dest.append(button(t('copy-link'),()=>navigator.clipboard.writeText(url.href).catch(e=>notice(e.message))));
      dialog.addEventListener('close',()=>URL.revokeObjectURL(src),{once:true});
    }catch(e){notice(e.message);}
  }));
  if(doc.kind==='fixed'){items.append(button(t('ocr'),()=>api(resource+'/ocr?page='+position,{method:'POST'}).then(()=>{dialog.close();notice(t('ocr-queued'))}).catch(e=>notice(e.message))));link('searchable-pdf',origin+'/searchable.pdf',doc.title+'.pdf');}
}
function wire(){
  article.addEventListener('click',async e=>{
    const link=e.target.closest('a[href]'),img=e.target.closest('img');
    if(img && doc.kind==='reflow'){
      const big=el('img');big.src=img.src;big.alt=img.alt;modal('illustration').append(big);return;
    }
    if(!link||doc.kind!=='reflow')return;
    e.preventDefault();const target=link.dataset.section?Number(link.dataset.section):position;
    const fragment=link.getAttribute('href').replace(/^#/,'');
    if(target<0||target>=doc.pages)return;
    try{
      if(fragment && (link.closest('sup')||link.getAttribute('role')==='doc-noteref')){
        let node=article;
        if(target!==position){const html=await readData('section/'+target,async()=>(await api(resource+'/sections/'+target)).text());node=cleanSection(html,target);}
        const note=node.querySelector('#'+CSS.escape(fragment));
        if(note){modal('footnote').append(el('p',note.textContent));return;}
      }
      prior=locator();await showPage(target);
      if(fragment)article.querySelector('#'+CSS.escape(fragment))?.scrollIntoView({block:'start'});
      notice(t('return-position'),t('jump'),()=>openPosition(prior,false));
    }catch(error){notice(error.message);}
  });
  viewport.addEventListener('wheel',e=>{
    if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();
    const delta=Math.sign(-e.deltaY);
    if(doc.kind==='fixed')prefs.zoom=Math.max(.6,Math.min(2.5,prefs.zoom+delta*.1));
    else prefs.size=Math.max(14,Math.min(40,prefs.size+delta));
    applyPrefs();showPage(position,paragraph).catch(failed);
  },{passive:false});
  viewport.addEventListener('dblclick',e=>{
    if(doc.kind!=='fixed'||selection()||e.target.closest('.textLayer span,.boxes span'))return;
    prefs.fit=prefs.fit==='width'?'height':'width';applyPrefs();showPage(position).catch(failed);
  });
  $('next').onclick=()=>go(1);$('prev').onclick=()=>go(-1);$('toc').onclick=openContents;$('close-side').onclick=openContents;
  $('dismiss').onclick=()=>dialog.close();dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
  $('settings').onclick=prefsPanel;$('find').onclick=findPanel;$('tools').onclick=toolsPanel;
  $('progress').oninput=e=>{$('position').textContent=(+e.target.value+1)+' / '+doc.pages;};$('progress').onchange=e=>showPage(+e.target.value).catch(failed);
  $('bookmark').onclick=async()=>{const found=annotations.find(a=>a.type==='bookmark'&&indexOf(a)===position);try{await saveAnnotation(found||{id:uid(),type:'bookmark',quote:'',note:'',color:'yellow',tags:[],locator_start:locator()},!!found);}catch(e){notice(e.message);}};
  document.addEventListener('selectionchange',()=>{const r=selection();if(r)savedRange=r;$('selection').hidden=!r||dialog.open;});
  $('selection').addEventListener('pointerdown',e=>e.preventDefault());
  $('highlight').onclick=()=>{if(savedRange)saveAnnotation({id:uid(),type:'highlight',color:'yellow',note:'',tags:[],...capture(savedRange)}).catch(e=>notice(e.message));};
  $('note').onclick=()=>{if(savedRange)edit({id:uid(),type:'note',note:'',color:'yellow',tags:[],...capture(savedRange)});};
  $('copy').onclick=()=>{if(savedRange)navigator.clipboard?.writeText(savedRange.toString()).catch(e=>notice(e.message));};
  viewport.addEventListener('scroll',()=>{activity=Date.now();clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{
    if(doc.kind==='reflow'){const top=viewport.getBoundingClientRect().top;const ps=paragraphs();paragraph=Math.max(0,ps.findIndex(p=>p.getBoundingClientRect().bottom>=top+8));}
    informPosition();queuePosition();
  },160);});
  viewport.addEventListener('pointerdown',e=>{activity=Date.now();lastTouch={x:e.clientX,y:e.clientY};});
  viewport.addEventListener('pointerup',e=>{
    if(!lastTouch || selection() || e.target.closest('a,button,input')||doc.kind==='reflow'&&e.target.closest('img'))return;
    const dx=e.clientX-lastTouch.x,dy=e.clientY-lastTouch.y;lastTouch=null;
    if(Math.abs(dx)>64&&Math.abs(dy)<32 && (doc.kind==='fixed'||prefs.mode==='paged')){go((dx<0?1:-1)*(article.dir==='rtl'?-1:1));return;}
    if(Math.abs(dx)>6||Math.abs(dy)>6||e.detail>1||e.pointerType==='mouse'&&e.button!==0)return;
    if(e.target.closest('.textLayer span,p,li,h1,h2,blockquote') && e.pointerType==='mouse')return;
    const box=viewport.getBoundingClientRect(),x=(e.clientX-box.left)/box.width;
    if(x<.12||x>.88)go((x<.12?-1:1)*(article.dir==='rtl'?-1:1));else document.body.classList.toggle('immersive');
  });
  document.addEventListener('keydown',e=>{
    activity=Date.now();if(dialog.open||e.target.matches('input,textarea,select'))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();findPanel();return;}
    if(['ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();go(e.key==='ArrowRight'&&article.dir==='rtl'?-1:1);}
    if(['ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();go(e.key==='ArrowLeft'&&article.dir==='rtl'?1:-1);}
    if(e.key==='Escape'){if(document.body.classList.contains('immersive'))document.body.classList.remove('immersive');else exitPage();}
  });
  window.addEventListener('online',()=>flush().catch(e=>notice(e.message)));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)writePosition().catch(()=>{});else activity=Date.now();});
  setInterval(()=>{if(!document.hidden&&Date.now()-activity<30000)api('/sessions/heartbeat',json('POST',{doc_id:id,device_id:device,page:position,active:true})).catch(()=>{});},20000);
  let resize;window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(()=>{if(narrow.matches)$('side').hidden=true;if(doc.kind==='fixed'||prefs.mode==='paged')showPage(position,paragraph).catch(failed);},160);});
}
async function init() {
  if(!id)throw Error(t('no-doc'));
  try {const me=await api('/me');owner=me.id;await setOwner(owner);}
  catch(e){if(e.status){if(e.status===401)await signOut();throw e;}owner=await activeOwner();if(!owner)throw e;}
  device=localStorage.getItem('lampbean.device')||uid();localStorage.setItem('lampbean.device',device);
  prefs={...defaults,...JSON.parse(localStorage.getItem(key('settings'))||'{}')};
  let status;
  [doc,toc,annotations,fonts,status]=await Promise.all([
    readData('meta',()=>api(resource)),readData('toc',()=>api(resource+'/toc')),
    readData('annotations',()=>api(resource+'/annotations')),readData('fonts',()=>api('/fonts')).catch(()=>[]),
    readData('service-mode',()=>api('/status')).catch(()=>null)
  ]);
  serviceMode=status?.mode;
  for(const op of await changes(owner))if(op.entity==='annotation'&&op.doc_id===id){annotations=annotations.filter(a=>a.id!==op.id);if(op.op!=='delete')annotations.push(op.data);}
  const remote=await readData('remote-progress',()=>api(resource+'/progress')).catch(()=>null);
  const local=await cached(key('position'));
  const saved=local||(remote?.device_id===device?remote:null);
  offlineFile=await cached(key('file'));$('title').textContent=doc.title;$('author').textContent=doc.authors||doc.format.toUpperCase();document.title=doc.title+' · Lampbean';$('progress').max=Math.max(0,doc.pages-1);
  if(doc.kind==='fixed' && prefs.mode==='scroll')prefs.mode='paged';applyPrefs();wire();
  await showPage(params.has('page')?Number(params.get('page')):saved?.locator?.page??saved?.locator?.section??0,params.has('page')?0:saved?.locator?.para??0);
  if(remote&&remote.device_id!==device&&remote.percent>(local?.percent||0)+3)notice(t('other-device'),t('jump'),()=>openPosition(remote.locator,false));
  await flush().catch(()=>{});
}
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('/sw.js',{type:'module'}).catch(()=>{});
  navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='signed-out'){localStorage.removeItem('lampbean.last-owner');location.replace('/');}});
}
function entryError(error){
  if(error.status!==401){failed(error);return;}
  const form=el('form',null,'form'),name=el('input'),pw=el('input'),feedback=el('p',null,'status'),action=el('button',t('signin'),'primary');
  name.autocomplete='username';pw.type='password';pw.autocomplete='current-password';
  form.append(el('h2',t('signin')));
  for(const [field,input] of [['name',name],['password',pw]]){const label=el('label',t(field));input.required=true;label.append(input);form.append(label);}
  form.append(action,feedback);article.replaceChildren(form);
  form.onsubmit=async e=>{e.preventDefault();action.disabled=true;try{await api('/auth/login',json('POST',{name:name.value,password:pw.value}));location.reload();}catch(err){showError(err,feedback);action.disabled=false;}};
}
init().catch(entryError);
