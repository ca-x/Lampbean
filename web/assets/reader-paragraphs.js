// Locator indexes must agree across search, selection, drawings and resume.
export const paragraphSelector='p,li,h1,h2,h3,h4,blockquote,pre,figcaption';
const sections=new WeakMap();

// Marks wrap text runs, not blocks. Only replacing the section changes the list.
export function replaceSection(article,content){
  sections.delete(article);
  article.replaceChildren(content);
}
export function sectionBlocks(article){
  let section=sections.get(article);
  if(!section){
    section={nodes:Array.from(article.querySelectorAll(paragraphSelector))};
    sections.set(article,section);
  }
  return section.nodes;
}

// Only use monotone bottoms for ordinary siblings under reader CSS. Publisher
// layouts, nested quotes/lists and fragmented columns need the full rect scan.
function flatFlow(article,nodes){
  const parent=nodes[0].parentElement;
  return !article.querySelector('style,link[rel~="stylesheet"],[style],[hidden],table,details') &&
    nodes.every(p=>p.parentElement===parent && /^(P|H[1-4])$/.test(p.tagName));
}
export function firstVisibleBlock(article,box,top,previous){
  const nodes=sectionBlocks(article),section=sections.get(article);
  let start=0;
  if(nodes.length>=64 && !article.matches('.paged,.vertical') && (section.flat??=flatFlow(article,nodes))){
    let end=nodes.length;
    while(start<end){
      const mid=Math.floor((start+end)/2);
      if(nodes[mid].getBoundingClientRect().bottom<=top)start=mid+1;
      else end=mid;
    }
  }
  for(let i=start;i<nodes.length;i++){
    for(const r of nodes[i].getClientRects()){
      if(r.bottom>top && r.top<box.bottom && r.right>box.left+3 && r.left<box.right-3)return i;
    }
  }
  return Math.min(previous,Math.max(0,nodes.length-1));
}
