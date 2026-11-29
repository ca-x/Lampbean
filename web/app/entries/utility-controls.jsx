import React,{useRef,useState} from 'react';
import {Action,mount} from '../standalone.jsx';

function DropArea({t,title,upload,directories=false,samples}) {
  const input=useRef(null),folder=useRef(null);
  const [busy,setBusy]=useState(false),[dragging,setDragging]=useState(false);
  function picked(e){const files=Array.from(e.target.files);e.target.value='';if(files.length)upload(files);}
  return <div id="drop" className={'drop'+(dragging?' drag':'')} onDragOver={e=>{e.preventDefault();setDragging(true);}}
    onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);upload(Array.from(e.dataTransfer.files));}}>
    <h2>{t(title)}</h2><p className="subtle">{t('formats')}</p>
    <div className="actions">
      <Action id="choose" variant="primary" className="primary" onClick={()=>input.current.click()}>{t('upload')}</Action>
      {directories&&<Action onClick={()=>folder.current.click()}>{t('choose-folder')}</Action>}
      {samples&&<Action id="samples" disabled={busy} onClick={async()=>{setBusy(true);try{await samples();}finally{setBusy(false);}}}>{t('samples')}</Action>}
    </div>
    <input id="files" ref={input} type="file" multiple hidden onChange={picked}/>
    {directories&&<input ref={folder} type="file" webkitdirectory="" multiple hidden onChange={picked}/>}
  </div>;
}
function UtilityForm({fields,label,submit,onError}) {
  const [busy,setBusy]=useState(false);
  async function send(e){
    e.preventDefault();if(busy)return;
    const values=Object.fromEntries(new FormData(e.currentTarget));setBusy(true);
    try{await submit(values);}catch(error){onError(error);}finally{setBusy(false);}
  }
  return <form className="form" onSubmit={send}>{fields.map(({name,label,options,value,attrs})=><label key={name}>{label}
    {options?<select name={name} aria-label={label} defaultValue={value}>{options.map(v=><option key={v}>{v}</option>)}</select>:
      <input name={name} required {...attrs}/>}
    </label>)}
    <Action type="submit" variant="primary" className="primary" disabled={busy}>{label}</Action>
  </form>;
}
const page=location.pathname==='/import'?'import':'transfer';
import(/* @vite-ignore */ new URL('/assets/'+page+'.js',location.origin).href)
  .then(module=>module.startUtility({
    dropArea:(target,props)=>mount(target,<DropArea {...props}/>).unmount,
    form:(target,props)=>mount(target,<UtilityForm {...props}/>).unmount
  }));
