import React from 'react';
import {Label, Radio, RadioGroup} from 'react-aria-components';
import {CheckIcon} from '@phosphor-icons/react/Check';
import './mark-options.css';

const strokes = {solid:['实线','Solid'], dashed:['虚线','Dashed'], double:['双线','Double'], wavy:['波浪线','Wavy'], highlight:['荧光笔','Highlighter']};
const inks = {yellow:['琥珀','Amber'], green:['绿色','Green'], blue:['蓝色','Blue'], rose:['玫红','Rose']};

export function MarkOptions({lang, style, color, onStyle, onColor, legacy=false}) {
  const zh = lang.startsWith('zh');
  return <div className="mark-options" data-ink={color}>
    <RadioGroup className="mark-choice" value={style} onChange={onStyle} orientation="horizontal">
      <Label>{zh?'笔触':'Stroke'}</Label><div className="mark-strokes">
        {Object.entries(strokes).filter(([id])=>legacy || id!=='highlight').map(([id,labels])=>
          <Radio className="mark-option" key={id} value={id}><span className="mark-sample" data-stroke={id}>{labels[zh?0:1]}</span></Radio>)}
      </div>
    </RadioGroup>
    {onColor && <RadioGroup className="mark-choice" value={color} onChange={onColor} orientation="horizontal">
      <Label>{zh?'颜色':'Ink color'}</Label><div className="mark-inks">
        {Object.entries(inks).map(([id,labels])=><Radio className="mark-option" key={id} value={id} data-ink={id}>
          <span className="mark-swatch"><CheckIcon size={14} weight="bold" aria-hidden="true"/></span>{labels[zh?0:1]}
        </Radio>)}
      </div>
    </RadioGroup>}
  </div>;
}
