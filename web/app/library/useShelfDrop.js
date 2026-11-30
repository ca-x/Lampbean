import { useCallback, useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { useDrop } from 'react-aria-components/useDrop';
import { maxSelection, shelfBookType } from './catalog.js';

export function acceptsBooks(target, ids) {
  return ids.length > 0 && (target.kind !== 'book' || (ids.length < maxSelection && !ids.includes(target.id)));
}

export default function useShelfDrop(target, placement, draggableRef) {
  const ref = useRef(null);
  const { setNodeRef, isOver } = useDroppable({ id:target.kind + ':' + target.id, data:{target}, disabled:placement.locked });
  const attach = useCallback(node => { ref.current = node; setNodeRef(node); draggableRef?.(node); }, [setNodeRef, draggableRef]);
  const operation = target.kind === 'category' ? 'copy' : 'move';
  const { dropProps, isDropTarget } = useDrop({
    ref, isDisabled:placement.locked,
    getDropOperation:types => types.has(shelfBookType) && acceptsBooks(target, placement.carried.current) ? operation : 'cancel',
    onDrop:event => {
      if (event.dropOperation !== 'cancel' && event.items.some(item => item.kind === 'text' && item.types.has(shelfBookType))) {
        placement.place(target, placement.carried.current);
      }
    },
  });
  return { attach, dropProps, over:isDropTarget || isOver };
}
