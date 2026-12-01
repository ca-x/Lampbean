// Reading timers belong to the open reader, so a background tab cannot turn pages.
import {button, el} from './common.js';

export function readingClock({t, choice, turn, canTurn, notice, close, indicator, focusReading}){
  let turnTimer, alarmTimer, seconds=30, minutes=15, deadline, turnAt;
  const pace=indicator.querySelector('progress'),remaining=indicator.querySelector('.turn-remaining');
  function pause(){
    clearTimeout(turnTimer);turnAt=undefined;indicator.hidden=true;
  }
  function tick(){
    clearTimeout(turnTimer);
    if(turnAt===undefined)return;
    let delay=turnAt-performance.now();
    if(delay<=0){
      if(!canTurn()){pause();return;}
      turn();
      turnAt=performance.now()+seconds*1000;
      delay=seconds*1000;
    }
    const eink=window.lampbeanDisplay.enabled;
    const left=Math.ceil(delay/1000);
    if(!eink){
      const label=t('turn-seconds-left',{count:left});
      if(remaining.textContent!==label)remaining.textContent=label;
      if(pace.max!==seconds)pace.max=seconds;
      if(pace.value!==seconds-left)pace.value=seconds-left;
    }
    // A stepped update leaves the page still between seconds. Low-refresh
    // displays use only the static pause button and wake for the turn itself.
    turnTimer=setTimeout(tick,Math.max(1,eink?delay:delay-(left-1)*1000));
  }
  function restart(){
    if(turnAt===undefined)return;
    turnAt=performance.now()+seconds*1000;
    tick();
  }
  function start(){
    close();
    indicator.hidden=false;turnAt=performance.now()+seconds*1000;
    tick();
  }
  indicator.onclick=()=>{pause();focusReading();};
  window.addEventListener('lampbean-display',tick);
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
  return {pause,panel,restart};
}
