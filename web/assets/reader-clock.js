// Reading timers belong to the open reader, so a background tab cannot turn pages.
import {button, el} from './common.js';

export function readingClock({t, choice, turn, canTurn, notice, close, indicator}){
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
    const cleanup=[];
    function duration(label,choices,selected,change){
      const host=el('div');list.append(host);
      cleanup.push(choice(host,{label:t(label),initial:String(selected),
        items:Object.fromEntries(choices.map(n=>[String(n),String(n)])),change:value=>change(Number(value))}).unmount);
    }
    duration('turn-seconds',[5,10,20,30,45,60,90,120],seconds,n=>seconds=n);
    list.append(button(t('start-turns'),start));
    duration('timer-minutes',[1,5,10,15,20,30,45,60],minutes,n=>minutes=n);
    list.append(button(t('start-timer'),()=>{
        stopAlarm();deadline=Date.now()+minutes*60000;
        alarmTimer=setTimeout(elapsed,minutes*60000);close();notice(t('timer-started',{minutes}));
      }));
    if(deadline)list.append(button(t('stop-timer'),()=>{stopAlarm();close();}));
    return ()=>cleanup.forEach(unmount=>unmount());
  }
  return {pause,panel};
}
