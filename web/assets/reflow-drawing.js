// Inline text may fragment across multiple columns. Store the paragraph index and
// a character offset to locate its fragment, then apply the saved relative geometry.
import {paragraphSelector as blocks,sectionBlocks} from './reader-paragraphs.js';
const surfaces=new WeakMap();
const readers=new WeakMap();

function paragraphs(article){
  const nodes=sectionBlocks(article);
  return nodes.length ? nodes : [article];
}
function fragments(node){
  return Array.from(node.getClientRects()).filter(r=>r.width>0 && r.height>0);
}
function contains(rect,x,y){
  return x>=rect.left && x<=rect.right && y>=rect.top && y<=rect.bottom;
}
function textOffset(block,x,y){
  let node,index;
  if(document.caretPositionFromPoint){
    const pos=document.caretPositionFromPoint(x,y);node=pos?.offsetNode;index=pos?.offset;
  }else{
    const range=document.caretRangeFromPoint?.(x,y);node=range?.startContainer;index=range?.startOffset;
  }
  if(!node || !block.contains(node))return;
  const prefix=document.createRange();prefix.selectNodeContents(block);prefix.setEnd(node,index);
  return prefix.toString().length;
}
function fragmentForOffset(block,offset){
  const boxes=fragments(block);
  if(boxes.length<2)return boxes[0];
  // Walk only the paragraph's text runs, then measure one character. This also
  // works when highlights have split a text node or fonts change the line breaks.
  const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(offset<node.length){
      const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+1);
      const char=range.getBoundingClientRect();
      return boxes.find(r=>contains(r,char.left+char.width/2,char.top+char.height/2)) || boxes[0];
    }
    offset-=node.length;
  }
  return boxes.at(-1);
}
function align(surface,box){
  surface.hidden=!box;
  if(!box)return;
  // The host sits outside publisher markup. Measuring its actual origin keeps
  // positioning valid for nested margins, scrolling, RTL and vertical writing.
  const old=surface.getBoundingClientRect(),style=surface.style;
  style.left=((parseFloat(style.left)||0)+box.left-old.left)+'px';
  style.top=((parseFloat(style.top)||0)+box.top-old.top)+'px';
  style.width=box.width+'px';style.height=box.height+'px';
}
function observe(article,block){
  let state=readers.get(article);
  if(!state){
    const watched=new Set();
    let frame;
    function update(){
      frame=0;
      const live=new Set();
      for(const surface of article.querySelectorAll(':scope > .reflow-shape-surface')){
        const info=surfaces.get(surface);if(!info)continue;
        if(!info.block.isConnected){surface.remove();continue;}
        live.add(info.block);
        align(surface,fragmentForOffset(info.block,info.offset));
      }
      for(const node of watched)if(!live.has(node)){observer.unobserve(node);watched.delete(node);}
    }
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
    const observer=new ResizeObserver(schedule);
    observer.observe(article.parentElement);observer.observe(article);
    const mutations=new MutationObserver(schedule);
    mutations.observe(article,{childList:true});
    document.fonts?.addEventListener('loadingdone',schedule);
    state={observer,watched};readers.set(article,state);
  }
  if(!state.watched.has(block) && block!==article){state.watched.add(block);state.observer.observe(block);}
}
function host(article,block,para,offset,box){
  if(!box)return null;
  const key=para+'-'+offset;
  let surface=article.querySelector(':scope > [data-reflow-surface="'+key+'"]');
  if(!surface){
    surface=document.createElement('span');
    surface.dataset.reflowSurface=key;surface.className='reflow-shape-surface';
    surfaces.set(surface,{block,para,offset});
    article.append(surface);
    observe(article,block);
  }
  align(surface,box);
  return surface;
}
function pick(article,block,para,event){
  const boxes=fragments(block),view=article.parentElement.getBoundingClientRect();
  const box=event && boxes.find(r=>contains(r,event.clientX,event.clientY))
    || boxes.find(r=>r.bottom>view.top && r.top<view.bottom && r.right>view.left && r.left<view.right)
    || boxes[0];
  if(!box)return null;
  const x=event?.clientX ?? (Math.max(box.left,view.left)+Math.min(box.right,view.right))/2;
  const y=event?.clientY ?? (Math.max(box.top,view.top)+Math.min(box.bottom,view.bottom))/2;
  const length=block.textContent.length;
  const offset=Math.min(Math.max(0,length-1),textOffset(block,x,y) ?? 0);
  return host(article,block,para,offset,box);
}
export function reflowSurface(target,article,event){
  if(!article.contains(target))return null;
  const existing=target.closest?.('.reflow-shape-surface');
  if(existing && surfaces.has(existing))return existing;
  const nodes=paragraphs(article),block=target.closest?.(blocks) || (nodes[0]===article && article);
  const para=nodes.indexOf(block);
  return para<0 ? null : pick(article,block,para,event);
}
export function currentReflowSurface(article,paragraphIndex){
  const nodes=paragraphs(article),para=Math.min(Math.max(0,paragraphIndex || 0),nodes.length-1);
  return pick(article,nodes[para],para);
}
export function reflowShapeLocator(surface,article,baseLocator){
  const {block,para,offset}=surfaces.get(surface);
  const text=block.textContent,quote=text.slice(offset,offset+48);
  const loc={...baseLocator,para,offset};
  if(quote)loc.anchor={quote,prefix:text.slice(Math.max(0,offset-24),offset),suffix:text.slice(offset+quote.length,offset+quote.length+24)};
  return loc;
}
export function resolveReflowShape(article,locator){
  const nodes=paragraphs(article),quote=locator.anchor?.quote;
  let para=locator.para ?? 0,offset=locator.offset ?? 0;
  if(quote && nodes[para]?.textContent.slice(offset,offset+quote.length)!==quote){
    // A newer importer can introduce paragraph tags or adjust whitespace. Use
    // the saved surrounding passage to recover before falling back to the index.
    const {prefix='',suffix=''}=locator.anchor;
    const needle=prefix+quote+suffix;
    const found=nodes.findIndex(node=>node.textContent.includes(needle));
    if(found>=0){para=found;offset=nodes[para].textContent.indexOf(needle)+prefix.length;}
  }
  const block=nodes[para];
  return block ? host(article,block,para,offset,fragmentForOffset(block,offset)) : null;
}
