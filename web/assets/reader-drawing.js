// Shapes use unzoomed page fractions. Rotation is applied only when painting or
// picking, so the same annotation can be opened on another screen and exported.
export const graphical = style => ['rectangle','line','arrow','sticky'].includes(style);
export function drawingBounds(surface) {
  // PDF.js adds its own border outside the displayed crop box.
  const content=surface.matches('.pdfViewer .page')?surface.querySelector('.canvasWrapper'):null;
  return (content||surface).getBoundingClientRect();
}
const clamp = value => Math.min(1,Math.max(0,value));
const inks = {yellow:'#8c6114',green:'#30734d',blue:'#2e6999',rose:'#a64d66'};
function rotate([x,y],angle) {
  for(let i=0;i<(angle+360)%360;i+=90)[x,y]=[1-y,x];
  return [x,y];
}
function svg(name,attrs) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  return node;
}
function layer(page,preview) {
  const cls=preview?'pdf-mark-draft':'pdf-mark-layer';
  let root=page.querySelector('.'+cls);
  if(!root){root=svg('svg',{class:cls,preserveAspectRatio:'none'});page.append(root);}
  return root;
}
function shape(root,style,loc,angle,color) {
  const {width:w,height:h}=drawingBounds(root.parentElement);
  root.setAttribute('viewBox','0 0 '+w+' '+h);
  const xy=point=>{const [x,y]=rotate(point,angle);return [x*w,y*h];};
  const [l,t,r,b]=loc.rect, [x,y]=xy([l,t]),[xx,yy]=xy([r,b]);
  const g=svg('g',{stroke:inks[color]||inks.yellow,fill:'none','stroke-width':2,'stroke-linejoin':'round'});
  root.append(g);
  if(style==='arrow'||style==='line'){
    const p=loc.points;if(!p)return g;
    const [a,c]=xy(p),[d,e]=xy(p.slice(2));
    const draw=(width,stroke)=>svg('line',{x1:a,y1:c,x2:d,y2:e,'stroke-width':width,stroke});
    g.append(draw(12,'transparent'),draw(2,'inherit'));
    if(style==='arrow'){
      const length=Math.hypot(d-a,e-c)||1,size=Math.min(11,length*.35);
      const dx=(d-a)*size/length,dy=(e-c)*size/length;
      g.append(svg('polyline',{points:[d-dx-dy*.5,e-dy+dx*.5,d,e,d-dx+dy*.5,e-dy-dx*.5].join(' ')}));
    }
  }else{
    const left=Math.min(x,xx),top=Math.min(y,yy),width=Math.abs(x-xx),height=Math.abs(y-yy);
    g.append(svg('rect',{x:left,y:top,width,height,fill:style==='sticky'?'currentColor':'none'}));
    if(style==='sticky'){
      g.style.color=inks[color]||inks.yellow;
      for(const f of [.38,.64])g.append(svg('line',{x1:left+.2*width,x2:left+.8*width,y1:top+f*height,y2:top+f*height,stroke:'white'}));
    }else g.append(svg('rect',{x:left,y:top,width,height,stroke:'transparent','stroke-width':12}));
  }
  return g;
}
export function drawingTools({viewport,article,t,currentSurface,surfaceAt,rotation,locate,edit,draft,notice,control}) {
  let tool,existing,drag,cursor;
  function clear() {
    if(drag?.id!=null && viewport.hasPointerCapture(drag.id))viewport.releasePointerCapture(drag.id);
    article.querySelectorAll('.pdf-mark-draft').forEach(el=>el.remove());
    tool=existing=drag=cursor=null;
    viewport.classList.remove('drawing-pdf');
    control.hidden=true;
  }
  function arm(style,note) {
    clear();tool=style;existing=note;
    viewport.classList.add('drawing-pdf');control.hidden=false;
    viewport.focus({preventScroll:true});notice(t(style==='sticky'?'place-sticky':'draw-shape'));
  }
  control.onclick=()=>{clear();viewport.focus({preventScroll:true});};
  function geometry(page,start,end) {
    const box=drawingBounds(page);
    const toPage=pt=>rotate(pt,-rotation(page));
    const a=toPage(start),b=toPage(end),corners=[a,b];
    if(tool==='sticky'){
      const w=Math.min(.12,24/box.width),h=Math.min(.12,24/box.height);
      const l=Math.min(start[0],1-w),t=Math.min(start[1],1-h);
      corners.splice(0,2,toPage([l,t]),toPage([l+w,t+h]));
    }
    const [[x,y],[xx,yy]]=corners,pad=.0002;
    const loc=locate(page);
    loc.rect=[clamp(Math.min(x,xx)-pad),clamp(Math.min(y,yy)-pad),clamp(Math.max(x,xx)+pad),clamp(Math.max(y,yy)+pad)];
    if(tool==='arrow'||tool==='line')loc.points=[...a,...b];
    return loc;
  }
  function preview(page,start,end) {
    const root=layer(page,true);root.replaceChildren();
    shape(root,tool,geometry(page,start,end),rotation(page),existing?.color||'blue');
  }
  function finish(page,start,end) {
    const loc=geometry(page,start,end),style=tool,note=existing;
    clear();
    edit({...(note||draft(style)),style,locator_start:loc,locator_end:loc},viewport);
  }
  function point(e,page) {
    const b=drawingBounds(page);return [clamp((e.clientX-b.left)/b.width),clamp((e.clientY-b.top)/b.height)];
  }
  viewport.addEventListener('pointerdown',e=>{
    if(!tool||!e.isPrimary||e.button!==0)return;
    const page=surfaceAt(e.target,e);if(!page)return;
    e.preventDefault();e.stopImmediatePropagation();
    drag={id:e.pointerId,page,start:point(e,page)};
    viewport.setPointerCapture(e.pointerId);
  },true);
  viewport.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    e.stopImmediatePropagation();preview(drag.page,drag.start,point(e,drag.page));
  },true);
  viewport.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    e.preventDefault();e.stopImmediatePropagation();
    const {page,start}=drag,end=point(e,page),b=drawingBounds(page);
    if(tool!=='sticky' && Math.hypot((start[0]-end[0])*b.width,(start[1]-end[1])*b.height)<4){
      drag=null;article.querySelector('.pdf-mark-draft')?.remove();return;
    }
    finish(page,start,end);
  },true);
  viewport.addEventListener('pointercancel',()=>{if(drag)clear();},true);
  viewport.addEventListener('keydown',e=>{
    if(!tool || !['Escape','Enter','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Escape'){clear();viewport.focus();return;}
    const page=drag?.page||currentSurface();if(!page)return;
    cursor??=[.5,.5];
    if(e.key==='Enter'){
      if(tool==='sticky' || drag && (cursor[0]!==drag.start[0] || cursor[1]!==drag.start[1]))finish(page,drag?.start||cursor,cursor);
      else if(!drag)drag={page,start:[...cursor]};
    }else{
      const step=e.shiftKey?.01:.05;
      cursor=[clamp(cursor[0]+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0)),clamp(cursor[1]+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0))];
      preview(page,drag?.start||cursor,cursor);
    }
  });
  return {arm,clear,get active(){return !!tool;},paint(page,notes) {
    page.querySelector('.pdf-mark-layer')?.remove();if(!notes.length)return;
    const root=layer(page,false);
    for(const note of notes) {
      const g=shape(root,note.style,note.locator_start,rotation(page),note.color);
      g.setAttribute('data-drawing-id',note.id);
      g.setAttribute('tabindex','0');g.setAttribute('role','button');
      g.setAttribute('aria-label',t('pdf-'+note.style)+(note.note?' · '+note.note:''));
      function activate(e){if(tool)return;e.preventDefault();e.stopPropagation();edit(note,viewport);}
      g.onclick=activate;g.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')activate(e);};
    }
  }};
}
