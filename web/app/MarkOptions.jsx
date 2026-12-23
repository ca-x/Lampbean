import React, {useId} from 'react';
import CheckIcon from 'kubai-icons-react/line/icons/check';
import { Glyph } from './Glyph.jsx';
import './mark-options.css';

const strokes = {solid:['实线','Solid'], dashed:['虚线','Dashed'], double:['双线','Double'], wavy:['波浪线','Wavy'], strikeout:['删除线','Strikeout'], highlight:['荧光笔','Highlighter']};
const inks = {yellow:['琥珀','Amber'], green:['绿色','Green'], blue:['蓝色','Blue'], rose:['玫红','Rose']};

export function MarkOptions({lang, style, color, onStyle, onColor, legacy=false}) {
  const zh = lang.startsWith('zh'), group=useId();
  return <div className="mark-options" data-ink={color}>
    {!['rectangle','line','arrow','sticky'].includes(style) && <fieldset className="mark-choice">
      <legend>{zh?'笔触':'Stroke'}</legend><div className="mark-strokes">
        {Object.entries(strokes).filter(([id])=>legacy || id!=='highlight').map(([id,labels])=>
          <label className="mark-option" key={id} data-selected={style===id?'':undefined}>
            <input name={group+'-stroke'} type="radio" value={id} checked={style===id} onChange={()=>onStyle(id)}/>
            <span className="mark-sample" data-stroke={id}>{labels[zh?0:1]}</span>
          </label>)}
      </div>
    </fieldset>}
    {onColor && <fieldset className="mark-choice">
      <legend>{zh?'颜色':'Ink color'}</legend><div className="mark-inks">
        {Object.entries(inks).map(([id,labels])=><label className="mark-option" key={id} data-ink={id} data-selected={color===id?'':undefined}>
          <input name={group+'-ink'} type="radio" value={id} checked={color===id} onChange={()=>onColor(id)}/>
          <span className="mark-swatch"><Glyph as={CheckIcon} size={14} strokeWidth={2.5}/></span>{labels[zh?0:1]}
        </label>)}
      </div>
    </fieldset>}
  </div>;
}
