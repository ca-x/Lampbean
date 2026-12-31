import {useEink} from '../useEink.js';
import React,{useId,useRef,useState} from 'react';
import {Input} from '@cloudflare/kumo/components/input';
import {Select} from '@cloudflare/kumo/components/select';
import {ReaderChoice,mountReaderChoice} from './reader-choice.jsx';
import {noteList, notePreview} from './note-preview.jsx';
import {markEditor} from './mark-editor.jsx';
import {Label,Slider,SliderOutput,SliderTrack,SliderThumb} from 'react-aria-components';
import {createPortal} from 'react-dom';
import Bookmark from 'kubai-icons-react/icons/bookmark';
import BookmarkIcon from 'kubai-icons-react/line/icons/bookmark';
import BookOpenIcon from 'kubai-icons-react/line/icons/book-open';
import BotIcon from 'kubai-icons-react/line/icons/bot';
import ChevronLeftIcon from 'kubai-icons-react/line/icons/chevron-left';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import FileTextIcon from 'kubai-icons-react/line/icons/file-text';
import HeadphonesIcon from 'kubai-icons-react/line/icons/headphones';
import LayoutPanelTopIcon from 'kubai-icons-react/line/icons/layout-panel-top';
import ListIcon from 'kubai-icons-react/line/icons/list';
import MoonIcon from 'kubai-icons-react/line/icons/moon';
import MoreHorizontalIcon from 'kubai-icons-react/line/icons/more-horizontal';
import NotebookIcon from 'kubai-icons-react/line/icons/notebook';
import PanelLeftOpenIcon from 'kubai-icons-react/line/icons/panel-left-open';
import PanelLeftCloseIcon from 'kubai-icons-react/line/icons/panel-left-close';
import SearchIcon from 'kubai-icons-react/line/icons/search';
import TextSizeIcon from 'kubai-icons-react/line/icons/text-size';
import XIcon from 'kubai-icons-react/line/icons/x';
import {Glyph, useIconMotion} from '../Glyph.jsx';
import {contents} from './reader-contents.jsx';
import {Action,mount} from '../standalone.jsx';
import {equalZones,maxSideWidth,minSideWidth} from '../../assets/reader-taps.js';

const toolbarIcons = {
  expandOutline:PanelLeftOpenIcon, collapseOutline:PanelLeftCloseIcon,
  controls:LayoutPanelTopIcon, back:ChevronLeftIcon, find:SearchIcon, notes:NotebookIcon,
  assistant:BotIcon, listen:HeadphonesIcon, more:MoreHorizontalIcon, close:XIcon,
  type:TextSizeIcon, single:FileTextIcon, spread:BookOpenIcon, moon:MoonIcon,
};

// The engine owns the buttons and persists bookmarks. Only animate a confirmed change.
function BookmarkGlyph({saved}) {
  const animate=useIconMotion();
  return animate ? <Bookmark variant="soft" active={saved} trigger="auto"/>
    : <BookmarkIcon variant={saved?'fill':'outline'} trigger="none"/>;
}

function Navigation({state,t,turn,jump,contents,settings,preview,skim}) {
  function icon(id,Icon,label,action,attrs={}) {
    return <Action id={id} className="ico" aria-label={t(label)} title={t(label)} onClick={action} {...attrs}>
      <Glyph as={Icon} size={20}/>
    </Action>;
  }
  return <>
    <Action id="toc" className="contents-control" aria-haspopup="dialog" aria-controls="dialog" aria-label={t('contents')} title={t('contents')} onClick={contents}>
      <Glyph as={BookOpenIcon} size={21}/>
    </Action>
    <Action id="settings" className="type-control" aria-haspopup="dialog" aria-label={t('appearance')} title={t('appearance')} onClick={settings}>Aa</Action>
    <div className="navigation" dir={state.rtl?'rtl':'ltr'}>
      {icon('prev',state.rtl?ChevronRightIcon:ChevronLeftIcon,'previous',()=>turn(-1),{disabled:!state.previous})}
      <input id="progress" type="range" min={0} max={Math.max(0,state.total-1)} value={state.page} aria-label={t('position')}
        aria-valuetext={state.label} disabled={state.total<2} ref={node=>{if(node)node.onchange=e=>jump(Number(e.target.value));}}
        onInput={e=>preview(Number(e.target.value))} onChange={()=>{}}/>
      {icon('next',state.rtl?ChevronLeftIcon:ChevronRightIcon,'next',()=>turn(1),{disabled:!state.next})}
    </div>
    <Action id="position" aria-haspopup="dialog" title={t('skim')} aria-label={t('skim')+' · '+state.label} onClick={skim}>{state.total>0 && (state.page+1)+' / '+state.total}</Action>
  </>;
}
function navigation(target,props) {
  let state={page:0,total:0,previous:false,next:false,label:''};
  function preview(page){update({...state,page});}
  const buttons=Array.from(document.querySelectorAll('button[data-icon]'));
  const toolbar=buttons.map((button,index)=>{
    const name=button.dataset.icon;
    if(name==='bookmark') return null;
    return createPortal(<Glyph as={toolbarIcons[name]} size={20}/>,button,index);
  });
  const bookmark=document.getElementById('bookmark');
  let saved=false;
  const view=()=> <>
    {toolbar}
    {createPortal(<BookmarkGlyph saved={saved}/>,bookmark)}
    <Navigation {...props} state={state} preview={preview}/>
  </>;
  const root=mount(target,view());
  function update(next){state=next;root.render(view());}
  function setBookmark(value){
    if(saved===value)return;
    saved=value;
    root.render(view());
  }
  return {update,setBookmark};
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
      <span>{zones.action!=='disabled' && (zones.action==='reverse'?<Glyph as={ChevronRightIcon} size={18}/>:<Glyph as={ChevronLeftIcon} size={18}/>)}</span><span><Glyph as={ListIcon} size={20}/></span><span>{zones.action!=='disabled' && (zones.action==='reverse'?<Glyph as={ChevronLeftIcon} size={18}/>:<Glyph as={ChevronRightIcon} size={18}/>)}</span>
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

const layoutLabels={weight:'type-weight',gap:'paragraph-gap',indent:'first-indent',margin:'page-margins',
  align:'alignment',bookFonts:'embedded-fonts',guide:'paragraph-guide',focusStyle:'focus-style',overlap:'overlap-lines',
  facingPages:'spread',pdfFacing:'spread',threeColumns:'three-columns',originalPaper:'original-paper',
  highContrast:'high-contrast',rotation:'layout-rotation',view:'page-area',fit:'fit-page',contrast:'scan-contrast'};

function LayoutChanges({t,settings,values,fonts}) {
  function format(key,value) {
    if(typeof value==='boolean')return t(value?'on':'off');
    if(key==='font')return fonts.find(font=>font.id===value)?.family||({helix:'Helix Mono',maple:'Maple Mono CN'})[value]||t(value);
    if(key==='rotation')return `${value||0}°`;
    if(key==='size'||key==='margin')return `${value} px`;
    return typeof value==='string'?t(value):value;
  }
  const changes=Object.entries(values).filter(([key,value])=>settings[key]!==value);
  if(!changes.length)return <p className="subtle">{t('layout-same')}</p>;
  return <dl className="layout-diff" aria-label={t('layout-changes')}>
    {changes.map(([key,value])=><React.Fragment key={key}>
      <dt>{t(layoutLabels[key]||key)}</dt>
      <dd>{format(key,settings[key])} → {format(key,value)}</dd>
    </React.Fragment>)}
  </dl>;
}

function SavedLayouts({t,layouts,apply,settings,fonts}) {
  const heading=useId(), feedbackId=useId(), nameField=useRef(null);
  const [saved,setSaved]=useState(layouts.saved), [selected,select]=useState('');
  const [name,setName]=useState(''), [feedback,report]=useState(null);
  const options=Object.fromEntries(saved.map(row=>[row.name,row.name]));
  const duplicate=saved.some(row=>row.name===name.trim());
  const limitReached=saved.length>=layouts.limit;
  const preview=selected&&layouts.get(selected);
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
        {preview&&<LayoutChanges {...{t,settings,fonts}} values={preview}/>}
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
  function set(values,commit=true){
    if(values.mode==='focus' && (values.direction??settings.direction)==='vertical')values={...values,direction:'auto'};
    else if(values.direction==='vertical' && settings.mode==='focus' && !values.mode)values={...values,mode:'scroll'};
    setSettings(old=>({...old,...values}));change(values,commit);
  }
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
      <a href={fontSettingsURL}>{t('manage-fonts')}<Glyph as={ChevronRightIcon} size={14}/></a>
    </div>}
    {reflow&&choices('text-preset','type-options',Object.keys(presets),v=>Object.entries(presets[v]).every(([k,n])=>settings[k]===n),v=>set(presets[v]))}
    {choices('theme','theme-options',['system','day','paper','night'],v=>settings.theme===v,v=>set({theme:v}))}
    <div className="toggle-row"><Action className="toggle" aria-pressed={eink} onClick={()=>window.lampbeanDisplay.set(!eink)}>{t('eink-mode')}</Action>{toggle('high-contrast','highContrast')}{reflow&&settings.mode!=='focus'&&toggle('paragraph-guide','guide')}</div>
    {reflow&&choice('mode','mode',['scroll','paged','focus'])}
    {reflow&&settings.mode==='focus'&&<>
      {choice('focus-style','focusStyle',['dim','wash'])}
      <p className="subtle">{t('focus-hint')}</p>
    </>}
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
      {choice('embedded-fonts','bookFonts',['off','on'])}{choice('direction','direction',['auto','horizontal','vertical','rtl'])}
    </>:<>
      <div className="toggle-row">{settings.pdfModes && toggle('spread','pdfFacing')}{toggle('original-paper','originalPaper')}</div>
      {choice('mode','mode',settings.pdfModes || (narrow?['paged']:['paged','spread']))}{slider('zoom','zoom',.6,2.5,.1)}
      {choice('direction','direction',['auto','horizontal','rtl'])}{choice('page-area','view',['whole','trim','columns','reflow'])}{choice('fit-page','fit',['width','height'])}{slider('scan-contrast','contrast',.7,1.8,.05)}
    </>}</div></details>
    <div className="actions"><Action onClick={()=>{saveDefaults();setFeedback('new-defaults-saved');}}>{t('save-new-defaults')}</Action>
      <Action onClick={()=>{set(resetDefaults());setFeedback('book-defaults-restored');}}>{t('restore-book-defaults')}</Action></div>
    {feedback&&<p role="status" className="subtle">{t(feedback)}</p>}
    <SavedLayouts {...{t,layouts,settings,fonts}} apply={set}/>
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
