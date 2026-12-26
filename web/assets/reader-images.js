// One queue, one URL per content-addressed image, scoped to the current chapter.
export function observeImages(article,viewport,prefix,readAsset,signal,errorText){
  const waiting=new Set(),urls=new Map();
  let active=0;
  function imageURL(path){
    if(!urls.has(path)){
      const request=readAsset(path,signal).then(data=>{
        signal.throwIfAborted();
        const url=URL.createObjectURL(data);
        signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true});
        return url;
      }).catch(error=>{urls.delete(path);throw error;});
      urls.set(path,request);
    }
    return urls.get(path);
  }
  function pump(){
    while(active<2 && waiting.size && !signal.aborted){
      const img=waiting.values().next().value;waiting.delete(img);
      observer.unobserve(img);active++;
      imageURL(img.dataset.readingSrc).then(url=>{
        if(!signal.aborted && img.isConnected)img.src=url;
      }).catch(e=>{if(!signal.aborted)img.alt=img.alt||errorText(e);}).finally(()=>{active--;pump();});
    }
  }
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(isIntersecting)waiting.add(target);else waiting.delete(target);
    }
    pump();
  },{root:viewport,rootMargin:'128px'});
  signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  for(const img of article.querySelectorAll('img[data-reading-src]')){
    if(img.dataset.readingSrc.startsWith(prefix))observer.observe(img);
  }
}
