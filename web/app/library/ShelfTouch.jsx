import React, { useState } from 'react';
import { DndContext, DragOverlay, TouchSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import { BookCover } from './BookDisplay.jsx';
import { acceptsBooks } from './useShelfDrop.js';

function visibleTargets(context) {
  const point = context.pointerCoordinates;
  if (!point) return [];
  const hit = document.elementFromPoint(point.x, point.y);
  return pointerWithin(context).filter(({data}) => {
    const container = data.droppableContainer;
    return container.node.current?.contains(hit) && acceptsBooks(container.data.current.target, context.active.data.current.ids);
  });
}

// Mobile WebViews differ in native HTML drag support. A delayed touch sensor leaves normal swipes to the scroller.
export default function ShelfTouch({ children, choosing, organize, placement, t }) {
  const sensors = useSensors(useSensor(TouchSensor, { activationConstraint:{ delay:480, tolerance:9 } }));
  const [preview, setPreview] = useState(null);
  const [overBook, setOverBook] = useState(false);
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
  function clear() { placement.carried.current = []; setPreview(null); setOverBook(false); }
  const accessibility = {
    screenReaderInstructions:{ draggable:t('长按封面拖动，或选书后轻点目标。', 'Hold a cover to drag, or select books and tap a destination.') },
    announcements:{
      onDragStart:({active}) => active.data.current.book.title,
      onDragOver:({over}) => over?.data.current?.target.name,
      onDragEnd:() => undefined,
      onDragCancel:() => t('已取消拖动', 'Drag canceled'),
    },
  };
  return <DndContext sensors={sensors} accessibility={accessibility} collisionDetection={visibleTargets} onDragStart={start}
    onDragOver={({over}) => setOverBook(over?.data.current?.target.kind === 'book')} onDragEnd={end} onDragCancel={clear}>
    {children}
    <DragOverlay dropAnimation={null} style={{pointerEvents:'none'}}>
      {preview && <div className="lb-touch-preview" data-grouping={overBook || undefined} aria-hidden="true"><BookCover book={preview.book}/>
        {preview.count > 1 && <span>{t(preview.count + ' 本', preview.count + ' books')}</span>}
      </div>}
    </DragOverlay>
  </DndContext>;
}
