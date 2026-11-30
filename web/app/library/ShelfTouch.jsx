import React, { useState } from 'react';
import { DndContext, DragOverlay, TouchSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import { BookCover } from './BookDisplay.jsx';

function visibleTargets(context) {
  const point = context.pointerCoordinates;
  if (!point) return [];
  const hit = document.elementFromPoint(point.x, point.y);
  return pointerWithin(context).filter(({data}) => data.droppableContainer.node.current?.contains(hit));
}

// Mobile WebViews differ in native HTML drag support. A delayed touch sensor leaves normal swipes to the scroller.
export default function ShelfTouch({ children, choosing, organize, placement, t }) {
  const sensors = useSensors(useSensor(TouchSensor, { activationConstraint:{ delay:480, tolerance:9 } }));
  const [preview, setPreview] = useState(null);
  function start({ active }) {
    const { book, ids, lifted } = active.data.current;
    lifted();
    placement.carried.current = ids;
    if (!choosing) organize(ids);
    setPreview({book, count:ids.length});
  }
  function end(event) {
    const target = event.over?.data.current?.target;
    if (target && Math.hypot(event.delta.x, event.delta.y) > 9) placement.place(target, placement.carried.current);
    clear();
  }
  function clear() { placement.carried.current = []; setPreview(null); }
  const accessibility = {
    screenReaderInstructions:{ draggable:t('长按封面拖动，或选书后轻点目标。', 'Hold a cover to drag, or select books and tap a destination.') },
    announcements:{
      onDragStart:({active}) => active.data.current.book.title,
      onDragOver:({over}) => over?.data.current?.target.name,
      onDragEnd:() => undefined,
      onDragCancel:() => t('已取消拖动', 'Drag canceled'),
    },
  };
  return <DndContext sensors={sensors} accessibility={accessibility} collisionDetection={visibleTargets} onDragStart={start} onDragEnd={end} onDragCancel={clear}>
    {children}
    <DragOverlay dropAnimation={null} style={{pointerEvents:'none'}}>
      {preview && <div className="lb-touch-preview" aria-hidden="true"><BookCover book={preview.book}/>
        {preview.count > 1 && <span>{t(preview.count + ' 本', preview.count + ' books')}</span>}
      </div>}
    </DragOverlay>
  </DndContext>;
}
