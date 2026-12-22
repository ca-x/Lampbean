import {useEink} from '../useEink.js';
import React,{useId,useRef,useState} from 'react';
import {Input} from '@cloudflare/kumo/components/input';
import {Select} from '@cloudflare/kumo/components/select';
import {ReaderChoice,mountReaderChoice} from './reader-choice.jsx';
import {noteList, notePreview} from './note-preview.jsx';
import {markEditor} from './mark-editor.jsx';
import {Label,Slider,SliderOutput,SliderTrack,SliderThumb} from 'react-aria-components';
import {BookOpenIcon} from '@phosphor-icons/react/BookOpen';
import {CaretLeftIcon} from '@phosphor-icons/react/CaretLeft';
import {CaretRightIcon} from '@phosphor-icons/react/CaretRight';
import {ListIcon} from '@phosphor-icons/react/List';
import {contents} from './reader-contents.jsx';
import {Action,mount} from '../standalone.jsx';
import {iconPaths} from '../../assets/icons.js';
import {equalZones,maxSideWidth,minSideWidth} from '../../assets/reader-taps.js';

function Navigation({state,t,turn,jump,contents,settings,preview,skim}) {
  function icon(id,name,label,action,attrs={}) {
    return <Action id={id} className="ico" aria-label={t(label)} title={t(label)} onClick={action} {...attrs}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={iconPaths[name]}/></svg>
    </Action>;
  }
  return <>
    <Action id="toc" className="contents-control" aria-haspopup="dialog" aria-controls="dialog" aria-label={t('contents')} title={t('contents')} onClick={contents}>
      <BookOpenIcon size={21} aria-hidden="true"/>
    </Action>
    <Action id="settings" className="type-control" aria-haspopup="dialog" aria-label={t('appearance')} title={t('appearance')} onClick={settings}>Aa</Action>
    <div className="navigation" dir={state.rtl?'rtl':'ltr'}>
      {icon('prev',state.rtl?'next':'prev','previous',()=>turn(-1),{disabled:!state.previous})}
      <input id="progress" type="range" min={0} max={Math.max(0,state.total-1)} value={state.page} aria-label={t('position')}
        aria-valuetext={state.label} disabled={state.total<2} ref={node=>{if(node)node.onchange=e=>jump(Number(e.target.value));}}
        onInput={e=>preview(Number(e.target.value))} onChange={()=>{}}/>
      {icon('next',state.rtl?'prev':'next','next',()=>turn(1),{disabled:!state.next})}
    </div>
    <Action id="position" aria-haspopup="dialog" title={t('skim')} aria-label={t('skim')+' · '+state.label} onClick={skim}>{state.total>0 && (state.page+1)+' / '+state.total}</Action>
  </>;
}
function navigation(target,props) {
  let state={page:0,total:0,previous:false,next:false,label:''};
  function preview(page){update({...state,page});}
  const view=()=> <Navigation {...props} state={state} preview={preview}/>;
  const root=mount(target,view());
  function update(next){state=next;root.render(view());}
  return update;
}

function TapZones({t,initial,change}) {
  const [zones,setZones]=useState(initial);
  function update(next) { setZones(next); change(next); }
  return <details className="details-settings tap-settings">
    <summary>{t('tap-zones')}</summary>
    <ReaderChoice label={t('side-taps')} value={zones.action||'normal'}
      onValueChange={action=>update({...zones,action})}
      items={Object.fromEntries(['normal','reverse','disabled'].map(v=>[v,t('taps-'+v)]))}/>
    <p className="subtle">{t(zones.action==='disabled'?'center-tap-hint':'tap-hint')}</p>
    <div className="tap-map" dir="ltr" aria-hidden="true" style={{gridTemplateColumns:zones.left+'% 1fr '+zones.right+'%'}}>
      <span>{zones.action!=='disabled' && (zones.action==='reverse'?<CaretRightIcon size={18}/>:<CaretLeftIcon size={18}/>)}</span><span><ListIcon size={20}/></span><span>{zones.action!=='disabled' && (zones.action==='reverse'?<CaretLeftIcon size={18}/>:<CaretRightIcon size={18}/>)}</span>
    </div>
    {['left','right'].map(side=><Slider key={side} className="setting-slider tap-slider" minValue={minSideWidth}
      maxValue={maxSideWidth} step={1} value={Math.round(zones[side])} formatOptions={{style:'unit',unit:'percent'}}
      onChange={value=>update({...zones,[side]:value})}>
      <Label>{t('tap-'+side)}</Label><SliderOutput/>
      <SliderTrack className="slider-track"><SliderThumb className="slider-thumb"/></SliderTrack>
    </Slider>)}
    <Action className="reset-zones" disabled={zones.left===equalZones.left && zones.right===equalZones.right}
      onClick={()=>update({...zones,...equalZones})}>{t('tap-reset')}</Action>
  </details>;
}

function SavedLayouts({t,layouts,apply}) {
  const heading=useId(), feedbackId=useId(), nameField=useRef(null);
  const [saved,setSaved]=useState(layouts.saved), [selected,select]=useState('');
  const [name,setName]=useState(''), [feedback,report]=useState(null);
  const options=Object.fromEntries(saved.map(row=>[row.name,row.name]));
  const duplicate=saved.some(row=>row.name===name.trim());
  const limitReached=saved.length>=layouts.limit;
  function save(event){
    event.preventDefault();
    const label=name.trim();
    if(!label||duplicate){
      report({error:true,key:duplicate?'layout-name-in-use':'layout-name-required'});
      nameField.current?.focus();
      return;
    }
    try{
      setSaved(layouts.save(label));select(label);setName('');
      report({key:'layout-saved',name:label});
    }catch{report({error:true,key:'layout-storage-error'});}
  }
  function remove(){
    try{
      setSaved(layouts.remove(selected));select('');
      report({key:'layout-removed',name:selected});
      requestAnimationFrame(()=>nameField.current?.focus());
    }catch{report({error:true,key:'layout-storage-error'});}
  }
  return <details className="details-settings saved-layouts">
    <summary id={heading}>{t('saved-layouts')}</summary>
    <div className="form">
      {!!saved.length&&<>
        <ReaderChoice label={t('saved-layout')} value={selected||null} placeholder={t('choose-layout')}
          items={options} onValueChange={select}/>
        <div className="actions">
          <Action variant="secondary" disabled={!selected} onClick={()=>{
            const values=layouts.get(selected);
            if(!values)return;
            apply(values);report({key:'layout-applied',name:selected});
          }}>{t('apply-layout')}</Action>
          <Action disabled={!selected} onClick={remove}>{t('remove-layout')}</Action>
        </div>
      </>}
      {limitReached?<p className="subtle">{t('layout-limit',{count:layouts.limit})}</p>:
        <form className="saved-layout-form" aria-labelledby={heading} onSubmit={save}>
          <Input ref={nameField} name="name" required maxLength={40} autoComplete="off"
            label={t('layout-name')} value={name} aria-invalid={feedback?.error && ['layout-name-in-use','layout-name-required'].includes(feedback.key) || undefined}
            aria-describedby={feedback?.error?feedbackId:undefined}
            onChange={event=>{setName(event.target.value);report(null);}}/>
          <Action type="submit" variant="secondary">{t('save-current-layout')}</Action>
        </form>}
      <p id={feedbackId} role="status" className="subtle" hidden={!feedback}>
        {feedback&&t(feedback.key,feedback.name?{name:feedback.name}:{})}
      </p>
    </div>
  </details>;
}

function Appearance({t,prefs,presets,reflow,fonts,narrow,change,fontSettingsURL,tapZones,changeTapZones,saveDefaults,resetDefaults,layouts}) {
  const eink=useEink();
  const [feedback,setFeedback]=useState('');
  const [settings,setSettings]=useState({...prefs});
  function set(values,commit=true){setSettings(old=>({...old,...values}));change(values,commit);}
  function choices(label,cls,options,selected,choose) {
    return <fieldset className="settings-group"><legend>{t(label)}</legend><div className={'options '+cls}>
      {options.map(v=><Action key={v} data-choice={v} aria-pressed={selected(v)} onClick={()=>choose(v)}>{t(v)}</Action>)}
    </div></fieldset>;
  }
  function toggle(label,field) {
    return <Action className="toggle" aria-pressed={settings[field]} onClick={()=>set({[field]:!settings[field]})}>{t(label)}</Action>;
  }
  function choice(label,field,items) {
    return <ReaderChoice label={t(label)} value={settings[field]} onValueChange={v=>set({[field]:v})}
      items={Object.fromEntries(items.map(item=>Array.isArray(item)?item:[item,t(item)]))}/>;
  }
  function slider(label,field,min,max,step) {
    return <Slider className="setting-slider" minValue={min} maxValue={max} step={step} value={settings[field]}
      onChange={v=>set({[field]:v},false)} onChangeEnd={v=>set({[field]:v})}>
      <Label>{t(label)} · {settings[field]}</Label>
      <SliderTrack className="slider-track"><SliderThumb className="slider-thumb"/></SliderTrack>
    </Slider>;
  }
  return <div className="form">
    {reflow&&<div className="reader-type-picker">
      <div className="reader-font-field">
        <ReaderChoice label={t('font')} value={settings.font} onValueChange={font=>set({font})}
          items={{serif:t('serif'),sans:t('sans'),round:t('round'),helix:'Helix Mono',wenkai:t('wenkai'),maple:'Maple Mono CN',
            ...Object.fromEntries(fonts.map(font=>[font.id,font.family+' '+font.style]))}}/>
      </div>
      <a href={fontSettingsURL}>{t('manage-fonts')}<CaretRightIcon aria-hidden="true" size={14}/></a>
    </div>}
    {reflow&&choices('text-preset','type-options',Object.keys(presets),v=>Object.entries(presets[v]).every(([k,n])=>settings[k]===n),v=>set(presets[v]))}
    {choices('theme','theme-options',['system','day','paper','night'],v=>settings.theme===v,v=>set({theme:v}))}
    <div className="toggle-row"><Action className="toggle" aria-pressed={eink} onClick={()=>window.lampbeanDisplay.set(!eink)}>{t('eink-mode')}</Action>{toggle('high-contrast','highContrast')}{reflow&&toggle('paragraph-guide','guide')}</div>
    <details className="details-settings"><summary>{t('fine-tune')}</summary><div className="form">{reflow?<>
      {slider('size','size',14,40,1)}{slider('type-weight','weight',400,700,75)}{slider('tracking','tracking',0,.12,.01)}{slider('leading','leading',1.25,2.5,.05)}{slider('paragraph-gap','gap',0,2,.05)}
      {slider('first-indent','indent',0,3,.25)}{slider('page-margins','margin',0,48,2)}{choice('alignment','align',['start','justify'])}
      {choice('overlap-lines','overlap',[['0',t('no-lines')],['1',t('one-line')],['2',t('two-lines')]])}
      <div className="toggle-row">
        <Action className="toggle" aria-pressed={settings.mode==='paged' && settings.facingPages}
          onClick={()=>set({mode:'paged',facingPages:settings.mode!=='paged'||!settings.facingPages})}>{t('spread')}</Action>
        <Action className="toggle" aria-pressed={settings.threeColumns}
          onClick={()=>set({mode:'paged',facingPages:true,threeColumns:!settings.threeColumns})}>{t('three-columns')}</Action>
      </div>
      {choice('embedded-fonts','bookFonts',['off','on'])}{choice('mode','mode',['scroll','paged'])}{choice('direction','direction',['auto','horizontal','vertical','rtl'])}
    </>:<>
      <div className="toggle-row">{settings.pdfModes && toggle('spread','pdfFacing')}{toggle('original-paper','originalPaper')}</div>
      {choice('mode','mode',settings.pdfModes || (narrow?['paged']:['paged','spread']))}{slider('zoom','zoom',.6,2.5,.1)}
      {choice('direction','direction',['auto','horizontal','rtl'])}{choice('page-area','view',['whole','trim','columns','reflow'])}{choice('fit-page','fit',['width','height'])}{slider('scan-contrast','contrast',.7,1.8,.05)}
    </>}</div></details>
    <div className="actions"><Action onClick={()=>{saveDefaults();setFeedback('new-defaults-saved');}}>{t('save-new-defaults')}</Action>
      <Action onClick={()=>{set(resetDefaults());setFeedback('book-defaults-restored');}}>{t('restore-book-defaults')}</Action></div>
    {feedback&&<p role="status" className="subtle">{t(feedback)}</p>}
    <SavedLayouts t={t} layouts={layouts} apply={set}/>
    <TapZones t={t} initial={tapZones} change={changeTapZones}/>
  </div>;
}
const appearance=(target,props)=>mount(target,<Appearance {...props}/>).unmount;

function pdfChoices(target,{t,fit,mode,popup}) {
  const props={size:'sm',side:'bottom',sideOffset:5,align:'start',alignItemWithTrigger:false,
    positionMethod:'fixed',container:popup,modal:false};
  const fits={width:t('width'),height:t('height'),actual:t('actual-size'),custom:{label:t('zoom'),disabled:true}};
  const modes={scroll:t('scroll'),paged:t('paged')};
  const view=(fitValue,modeValue)=><>
    <Select {...props} aria-label={t('fit-page')} value={fitValue} items={fits}
      onValueChange={value=>{if(value!==null)fit(value);}}/>
    <Select {...props} aria-label={t('mode')} value={modeValue} items={modes}
      onValueChange={value=>{if(value!==null)mode(value);}}/>
  </>;
  const {render}=mount(target,view('width','paged'));
  return (fitValue,modeValue)=>render(view(fitValue,modeValue));
}

// Let the bundled PDF.js engine resolve its own same-origin worker and font resources.
import(/* @vite-ignore */ new URL('/assets/reader.js',location.origin).href)
  .then(engine=>engine.startReader({loadEditor:()=>import('./markdown-editor.js'),navigation,contents,appearance,noteList,notePreview,markEditor,pdfChoices,choice:mountReaderChoice}));
