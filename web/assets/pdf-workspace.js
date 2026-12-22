// PDFViewer keeps a bounded rendering queue and supplies position-preserving zoom,
// text selection, native continuous scrolling and spread/single-page layout.
export async function workspace({pdf,article,viewport,t,onPage,onText,onPaint,onError,onZoom,beforeDestination}) {
  const {EventBus,PDFViewer,PDFLinkService,ScrollMode,SpreadMode}=await import('./pdf/viewer.mjs');
  const life=new AbortController(), bus=new EventBus(), host=document.createElement('div');
  host.className='pdfViewer';
  article.replaceChildren(host);
  const links=new PDFLinkService({eventBus:bus});
  const viewer=new PDFViewer({container:viewport,viewer:host,eventBus:bus,linkService:links,
    annotationMode:0,maxCanvasPixels:4_000_000,abortSignal:life.signal});
  links.setViewer(viewer);links.setDocument(pdf);
  let initialized, firstPaint;
  const mounted=new Promise(resolve=>{initialized=resolve;});
  const painted=new Promise((resolve,reject)=>{firstPaint={resolve,reject};});
  bus.on('pagesinit',()=>initialized());
  bus.on('pagechanging',({pageNumber})=>onPage(pageNumber-1));
  bus.on('scalechanging',({scale})=>onZoom(scale));
  bus.on('pagerendered',async({pageNumber,error,cssTransform})=>{
    if(error){firstPaint.reject(error);onError(error);return;}
    firstPaint.resolve();
    const page=viewer.getPageView(pageNumber-1);
    page.div.dataset.page=pageNumber-1;
    onPaint(page.div);
    if(cssTransform || !page.pdfPage)return;
    const canvas=page.canvas;
    const annotations=await page.pdfPage.getAnnotations({intent:'display'}).catch(()=>[]);
    if(life.signal.aborted||page.canvas!==canvas)return;
    page.div.querySelector('.pdf-destinations')?.remove();
    // Expose only intra-document destinations. Forms, actions, attachments,
    // script and external navigation have no execution surface in this layer.
    const layer=document.createElement('div');layer.className='pdf-destinations';
    const {width,height}=page.viewport;
    for(const item of annotations){
      if(item.subtype!=='Link'||!item.dest||!item.rect)continue;
      const [x,y,xx,yy]=page.viewport.convertToViewportRectangle(item.rect);
      const a=document.createElement('a');a.href='#';a.title=t('pdf-destination');
      a.setAttribute('aria-label',a.title);
      Object.assign(a.style,{left:Math.min(x,xx)/width*100+'%',top:Math.min(y,yy)/height*100+'%',width:Math.abs(x-xx)/width*100+'%',height:Math.abs(y-yy)/height*100+'%'});
      a.onclick=async event=>{
        event.preventDefault();
        const from=viewer.currentPageNumber,remember=beforeDestination();
        try{
          await links.goToDestination(item.dest);
          if(viewer.currentPageNumber!==from)remember();
        }catch(error){onError(error);}
      };
      layer.append(a);
    }
    if(layer.childElementCount)page.div.append(layer);
  });
  bus.on('textlayerrendered',async({pageNumber})=>{
    const page=viewer.getPageView(pageNumber-1);
    page.div.dataset.page=pageNumber-1;
    await onText(page.div,pageNumber-1);
  });
  viewer.setDocument(pdf);
  await Promise.race([mounted,viewer.pagesPromise]);
  let lastFit,lastZoom;
  return {
    painted,
    display(n,prefs,facing) {
      if(viewer.pagesRotation!==(prefs.rotation||0))viewer.pagesRotation=prefs.rotation||0;
      const scrolling=prefs.mode==='scroll';
      const mode=scrolling?ScrollMode.VERTICAL:ScrollMode.PAGE;
      const spread=facing?SpreadMode.ODD:SpreadMode.NONE;
      const changed=viewer.scrollMode!==mode||viewer.spreadMode!==spread;
      if(viewer.scrollMode!==mode)viewer.scrollMode=mode;
      if(viewer.spreadMode!==spread)viewer.spreadMode=spread;
      if(changed||prefs.zoom!==lastZoom||prefs.fit!==lastFit){
        viewer.currentScaleValue=prefs.fit==='width'?'page-width':prefs.fit==='actual'?'page-actual':'page-fit';
        if(prefs.zoom!==1)viewer.currentScale=viewer.currentScale*prefs.zoom;
        lastFit=prefs.fit;lastZoom=prefs.zoom;
      }
      if(changed || viewer.currentPageNumber!==n+1 || !scrolling)viewer.currentPageNumber=n+1;
      viewer.update();
    },
    zoom(factor,point){
      viewer.updateScale({scaleFactor:factor,origin:point,drawingDelay:120});
      return viewer.currentScale;
    },
    resize(){lastFit=null;},
    close(){life.abort();viewer.setDocument(null);host.remove();}
  };
}
