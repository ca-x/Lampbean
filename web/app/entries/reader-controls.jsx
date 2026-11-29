import React,{useState} from 'react';
import {Button as Disclosure,Label,Slider,SliderTrack,SliderThumb,Tree,TreeItem,TreeItemContent} from 'react-aria-components';
import {Action,mount} from '../standalone.jsx';
import {iconPaths} from '../../assets/icons.js';

function Navigation({state,t,turn,jump,contents,settings,preview}) {
  function icon(id,name,label,action,attrs={}) {
    return <Action id={id} className="ico" aria-label={t(label)} title={t(label)} onClick={action} {...attrs}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={iconPaths[name]}/></svg>
    </Action>;
  }
  return <>
    {icon('toc','contents','contents',contents,{'aria-haspopup':'dialog'})}
    <Action id="settings" className="type-control" aria-haspopup="dialog" aria-label={t('appearance')} title={t('appearance')} onClick={settings}>Aa</Action>
    <div className="navigation" dir={state.rtl?'rtl':'ltr'}>
      {icon('prev',state.rtl?'next':'prev','previous',()=>turn(-1),{disabled:!state.previous})}
      <input id="progress" type="range" min={0} max={Math.max(0,state.total-1)} value={state.page} aria-label={t('position')}
        aria-valuetext={state.label} disabled={state.total<2} ref={node=>{if(node)node.onchange=e=>jump(Number(e.target.value));}}
        onInput={e=>preview(Number(e.target.value))} onChange={()=>{}}/>
      {icon('next',state.rtl?'prev':'next','next',()=>turn(1),{disabled:!state.next})}
    </div>
    <span id="position" aria-live="polite">{state.total>0 && (state.page+1)+' / '+state.total}</span>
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

function contents(target,{entries,current,t,choose}) {
  const tree=[],levels=[tree],expanded=[];
  entries.forEach((entry,key)=>{
    const level=Math.min(Math.max(1,entry.level||1),levels.length+(levels.at(-1).length?1:0));
    while(levels.length>level)levels.pop();
    if(levels.length<level){const parent=levels.at(-1).at(-1);expanded.push(parent.key);levels.push(parent.children);}
    levels.at(-1).push({entry,key,children:[]});
  });
  function rows(nodes) {
    return nodes.map(({entry,key,children})=><TreeItem key={key} id={key} textValue={entry.title} className="toc-row"
      ref={row=>{if(row && entry===current)row.setAttribute('aria-current','location');}} data-current={entry===current||undefined} onAction={()=>choose(entry)}>
      <TreeItemContent>{({level,isExpanded,hasChildItems})=><div className="toc-entry" style={{'--depth':Math.min(level-1,5)}}>
        {hasChildItems && <Disclosure slot="chevron" className="toc-disclosure" aria-label={t(isExpanded?'collapse':'expand')}><span aria-hidden="true">{isExpanded?'⌄':'›'}</span></Disclosure>}
        <span>{entry.title}</span><span className="folio" aria-hidden="true">{entry.index+1}</span>
      </div>}</TreeItemContent>
      {rows(children)}
    </TreeItem>);
  }
  const root=mount(target,<Tree aria-label={t('contents')} className="toc-list" defaultExpandedKeys={expanded}>{rows(tree)}</Tree>);
  const active=target.querySelector('[data-current]');
  active?.focus({preventScroll:true});active?.scrollIntoView({block:'nearest'});
  return root.unmount;
}

function Appearance({t,prefs,presets,reflow,fonts,narrow,change}) {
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
    return <label>{t(label)}<select aria-label={t(label)} value={settings[field]} onChange={e=>set({[field]:e.target.value})}>
      {items.map(item=>{const [v,name]=Array.isArray(item)?item:[item,t(item)];return <option key={v} value={v}>{name}</option>;})}
    </select></label>;
  }
  function slider(label,field,min,max,step) {
    return <Slider className="setting-slider" minValue={min} maxValue={max} step={step} value={settings[field]}
      onChange={v=>set({[field]:v},false)} onChangeEnd={v=>set({[field]:v})}>
      <Label>{t(label)} · {settings[field]}</Label>
      <SliderTrack className="slider-track"><SliderThumb className="slider-thumb"/></SliderTrack>
    </Slider>;
  }
  return <div className="form">
    {reflow&&choices('text-preset','type-options',Object.keys(presets),v=>Object.entries(presets[v]).every(([k,n])=>settings[k]===n),v=>set(presets[v]))}
    {choices('theme','theme-options',['system','day','paper','night'],v=>settings.theme===v,v=>set({theme:v}))}
    <div className="toggle-row">{toggle('high-contrast','highContrast')}{reflow&&toggle('paragraph-guide','guide')}</div>
    <details className="details-settings"><summary>{t('fine-tune')}</summary><div className="form">{reflow?<>
      {choice('font','font',[['serif',t('serif')],['sans',t('sans')],['round',t('round')],['helix','Helix Mono'],['wenkai',t('wenkai')],['maple','Maple Mono CN'],...fonts.map(f=>[f.id,f.family+' '+f.style])])}
      {slider('size','size',14,40,1)}{slider('type-weight','weight',400,700,75)}{slider('tracking','tracking',0,.12,.01)}{slider('leading','leading',1.25,2.5,.05)}{slider('paragraph-gap','gap',0,2,.05)}
      {slider('first-indent','indent',0,3,.25)}{slider('page-margins','margin',0,48,2)}{choice('alignment','align',['start','justify'])}
      {choice('embedded-fonts','bookFonts',['off','on'])}{choice('mode','mode',['scroll','paged'])}{choice('direction','direction',['auto','horizontal','vertical','rtl'])}
    </>:<>
      {choice('mode','mode',narrow?['paged']:['paged','spread'])}{slider('zoom','zoom',.6,2.5,.1)}
      {choice('direction','direction',['auto','horizontal','rtl'])}{choice('page-area','view',['whole','trim','columns','reflow'])}{choice('fit-page','fit',['width','height'])}{slider('scan-contrast','contrast',.7,1.8,.05)}
    </>}</div></details>
  </div>;
}
const appearance=(target,props)=>mount(target,<Appearance {...props}/>).unmount;

// Let the bundled PDF.js engine resolve its own same-origin worker and font resources.
import(/* @vite-ignore */ new URL('/assets/reader.js',location.origin).href)
  .then(engine=>engine.startReader({navigation,contents,appearance}));
