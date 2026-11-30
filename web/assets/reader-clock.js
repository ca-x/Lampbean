// Reading timers belong to the open reader, so a background tab cannot turn pages.
import {button, el} from './common.js';

export function readingClock({t, turn, canTurn, notice, close, indicator}){
  let turnTimer, alarmTimer, seconds=30, minutes=15, deadline;
  function pause(){
    clearTimeout(turnTimer);turnTimer=undefined;indicator.hidden=true;
  }
  function advance(){
    if(!canTurn()){pause();return;}
    turn();
    turnTimer=setTimeout(advance,seconds*1000);
  }
  function start(){
    pause();close();
    indicator.hidden=false;turnTimer=setTimeout(advance,seconds*1000);
  }
  indicator.onclick=pause;
  function stopAlarm(){clearTimeout(alarmTimer);deadline=undefined;}
  function elapsed(){
    stopAlarm();pause();notice(t('timer-elapsed'));
  }
  function onVisibility(){
    if(document.hidden)pause();else if(deadline && Date.now()>=deadline)elapsed();
  }
  document.addEventListener('visibilitychange',onVisibility);
  window.addEventListener('pagehide',()=>{pause();stopAlarm();});
  function panel(root){
    const list=el('div',null,'form');root.append(list);
    function duration(label,choices,selected,change){
      const wrap=el('label',t(label)),select=el('select');
      for(const n of choices){const opt=el('option',String(n));opt.value=n;select.append(opt);}
      select.value=selected;select.onchange=()=>change(Number(select.value));wrap.append(select);return wrap;
    }
    list.append(duration('turn-seconds',[5,10,20,30,45,60,90,120],seconds,n=>seconds=n),
      button(t('start-turns'),start),
      duration('timer-minutes',[1,5,10,15,20,30,45,60],minutes,n=>minutes=n),
      button(t('start-timer'),()=>{
        stopAlarm();deadline=Date.now()+minutes*60000;
        alarmTimer=setTimeout(elapsed,minutes*60000);close();notice(t('timer-started',{minutes}));
      }));
    if(deadline)list.append(button(t('stop-timer'),()=>{stopAlarm();close();}));
  }
  return {pause,panel};
}
