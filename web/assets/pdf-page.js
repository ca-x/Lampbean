import {el} from './common.js';
let engine;
async function pdfjs() {
  if(!engine){
    engine=await import('./pdf/pdf.mjs');
    engine.GlobalWorkerOptions.workerSrc='/assets/pdf/worker.mjs';
  }
  return engine;
}
export async function openPdf(url, bytes){
  const lib=await pdfjs();
  return lib.getDocument({...bytes?{data:new Uint8Array(bytes)}:{url,withCredentials:true},isEvalSupported:false,cMapUrl:'/assets/pdf/cmaps/',cMapPacked:true,standardFontDataUrl:'/assets/pdf/standard_fonts/'}).promise;
}
export async function drawPdf(pdf,index,width,zoom) {
  const lib=await pdfjs(), page=await pdf.getPage(index+1);
  const view=page.getViewport({scale:1});
  const scale=Math.max(.1,Math.min(4,width/view.width*zoom)), viewport=page.getViewport({scale});
  const sheet=el('div',null,'sheet'); sheet.style.width=viewport.width+'px';sheet.style.height=viewport.height+'px';sheet.style.setProperty('--scale-factor',String(scale));sheet.dataset.page=index;
  const canvas=el('canvas');const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt(12e6/(viewport.width*viewport.height)));
  canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
  const textLayer=el('div',null,'textLayer');sheet.append(canvas,textLayer);
  await Promise.all([page.render({canvasContext:canvas.getContext('2d'),viewport,transform:[ratio,0,0,ratio,0,0]}).promise,
    new lib.TextLayer({textContentSource:page.streamTextContent(),container:textLayer,viewport}).render()]);
  return sheet;
}
export function overlay(sheet,blocks) {
  const layer=el('div',null,'boxes');
  for(const block of blocks){
    const [x,y,x2,y2]=block.rect;
    const span=el('span',block.text);
    span.style.left=x*100+'%';span.style.top=y*100+'%';span.style.width=(x2-x)*100+'%';span.style.height=(y2-y)*100+'%';
    span.style.fontSize=Math.max(5,(y2-y)*parseFloat(sheet.style.height))+'px';
    if(block.confidence!=null && block.confidence<.65)span.dataset.uncertain='true';
    layer.append(span,document.createTextNode(' '));
  }
  sheet.append(layer);
}

// The same normalized page bounds are used for PDF.js, server rasters and annotations.
export async function preview(sheet) {
  const source=sheet.querySelector('canvas,img');
  const width=source.width||source.naturalWidth,height=source.height||source.naturalHeight;
  const scale=Math.min(1,384/Math.max(width,height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(source,0,0,canvas.width,canvas.height);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('PNG preview failed'))));
}

export function frame(sheet,rect,width,height) {
  const w=parseFloat(sheet.style.width),h=parseFloat(sheet.style.height);
  const sw=(rect[2]-rect[0])*w,sh=(rect[3]-rect[1])*h;
  const scale=Math.min(width/sw,height/sh);
  const box=el('div',null,'page-frame');
  box.style.width=scale*sw+'px';box.style.height=scale*sh+'px';
  Object.assign(sheet.style,{position:'absolute',left:-rect[0]*w*scale+'px',top:-rect[1]*h*scale+'px',transform:'scale('+scale+')',transformOrigin:'top left'});
  box.append(sheet);return box;
}
