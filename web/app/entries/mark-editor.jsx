import React,{useState} from 'react';
import {Textarea} from '@cloudflare/kumo/components/input';
import {Button} from '@cloudflare/kumo/components/button';
import {MarkOptions} from '../MarkOptions.jsx';
import {mount} from '../standalone.jsx';

function MarkEditor({note,lang,t,penOnly,stored,save,remove,redraw}) {
  const [color,setColor]=useState(note.color || 'yellow');
  const [style,setStyle]=useState(note.style || 'highlight');
  const [text,setText]=useState(note.note || '');
  const [busy,setBusy]=useState(false);
  async function submit(action) {
    if(busy)return;
    setBusy(true);
    try {await action();} finally {setBusy(false);}
  }
  return <form className="form mark-editor" onSubmit={e=>{e.preventDefault();submit(()=>save({color,style,note:text}));}}>
    {note.quote && <blockquote dir="auto"><span className="mark-sample" data-stroke={style} data-ink={color}>{note.quote}</span></blockquote>}
    {!penOnly && <Textarea label={t('note')} rows={4} maxLength={16000} autoFocus value={text} onChange={e=>setText(e.target.value)}/>}
    {note.type!=='bookmark' && <MarkOptions lang={lang} style={style} color={color} onStyle={setStyle} onColor={setColor} legacy={note.style==='highlight' || !note.style}/>}
    {redraw && <Button type="button" variant="secondary" disabled={busy} onClick={()=>redraw({color,style,note:text})}>{t('redraw-shape')}</Button>}
    <div className="actions"><button type="submit" className="primary" disabled={busy}>{t(penOnly&&!stored?'apply-pen':'save')}</button>
      {remove && <Button variant="ghost" type="button" disabled={busy} onClick={()=>submit(remove)}>{t('delete')}</Button>}
    </div>
  </form>;
}
export const markEditor=(target,props)=>mount(target,<MarkEditor {...props}/>).unmount;
