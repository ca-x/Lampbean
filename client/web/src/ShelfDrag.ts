import { batch, cleanup, signal, type GestureResponderEvent, type Point, type ResponderGestureState, type ViewRef } from "nsh";

export const parentDrop = Symbol("parent-folder");
type Target = string | typeof parentDrop;
type Frame = {target:Target; x:number; y:number; width:number; height:number};

export function createShelfDrag(allowed:()=>boolean, drop:(source:string,target:Target)=>void) {
  const source=signal<string|null>(null), over=signal<Target|null>(null), held=signal<string|null>(null);
  const views=new Map<ViewRef,()=>Target|null>();
  let viewport:ViewRef|undefined, frames:Frame[]=[], serial=0, last:Point|null=null;

  function register(key:()=>Target|null) {
    let node:ViewRef|undefined;
    cleanup(()=>{if (node) views.delete(node);});
    return (ref:ViewRef)=>{
      if (node) views.delete(node);
      node=ref; views.set(ref,key);
    };
  }
  async function measure() {
    const clip=await viewport?.measure().catch(()=>null);
    const boxes=await Promise.all(Array.from(views,async ([ref,key])=>{
      const target=key(), rect=await ref.measure().catch(()=>null);
      if (target===null || !rect || !views.has(ref) || key()!==target) return null;
      let {x,y}=rect.pagePosition;
      let right=x+rect.bounds.size.width, bottom=y+rect.bounds.size.height;
      if (clip && target!==parentDrop) {
        x=Math.max(x,clip.pagePosition.x); y=Math.max(y,clip.pagePosition.y);
        right=Math.min(right,clip.pagePosition.x+clip.bounds.size.width);
        bottom=Math.min(bottom,clip.pagePosition.y+clip.bounds.size.height);
      }
      return {target,x,y,width:right-x,height:bottom-y};
    }));
    return boxes.filter((box):box is Frame=>box!==null);
  }
  function hit(point:Point, boxes:Frame[]) {
    const matches=boxes.filter(b=>b.target!==source() && point.x>=b.x && point.y>=b.y && point.x<b.x+b.width && point.y<b.y+b.height);
    return matches.find(b=>b.target===parentDrop)?.target ?? matches[0]?.target ?? null;
  }
  function cancel() {
    ++serial; frames=[]; last=null;
    batch(()=>{source.set(null); over.set(null); held.set(null);});
  }
  cleanup(cancel);
  function book(id:()=>string) {
    const ref=register(id);
    let dragged=false;
    const point=(e:GestureResponderEvent)=>({x:e.pageX,y:e.pageY});
    function move(e:GestureResponderEvent) {
      if (source()!==id()) return;
      last=point(e); over.set(hit(last,frames));
    }
    return {
      ref,
      arm:()=>{if (allowed()) held.set(id());},
      pressed:()=>{const tap=!dragged; dragged=false; return tap;},
      handlers:{
        onTouchStart:()=>{dragged=false; held.set(null);},
        onTouchEnd:()=>held.set(null),
        onTouchCancel:()=>held.set(null),
        onMoveShouldSetResponder:(e:GestureResponderEvent,g:ResponderGestureState)=>
          allowed() && g.numberActiveTouches===1 && (e.pointerType!=="touch" || held()===id()) && Math.hypot(g.dx,g.dy)>=8,
        onResponderGrant:(e:GestureResponderEvent)=>{
          if (!allowed()) return false;
          const sequence=++serial;
          dragged=true; source.set(id()); last=point(e); frames=[];
          void measure().then(boxes=>{
            if (serial!==sequence || !last) return;
            frames=boxes; over.set(hit(last,frames));
          });
          return true;
        },
        onResponderMove:move,
        onResponderTerminationRequest:()=>source()===null,
        onResponderTerminate:cancel,
        onResponderRelease:(e:GestureResponderEvent)=>{
          const sequence=serial, from=source(), at=point(e);
          if (from===null || from!==id()) { cancel(); return; }
          // List recycling, the selection bar and the parent drop zone can change
          // geometry while held. Resolve the release against the current views.
          void measure().then(boxes=>{
            if (serial!==sequence) return;
            const target=hit(at,boxes); cancel();
            if (allowed() && target!==null) drop(from,target);
          });
        }
      }
    };
  }
  return {source,over,held,book,register,cancel,allowed,viewport:(ref:ViewRef)=>{viewport=ref;}};
}
export type ShelfDrag = ReturnType<typeof createShelfDrag>;
