import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { useDraggable } from '@dnd-kit/core';
import { useDrag } from 'react-aria-components/useDrag';
import { CaretRightIcon, CheckIcon, DotsThreeIcon } from '@phosphor-icons/react';
import { columns, readerPath } from '../../../client/web/src/model.ts';
import oak from '../../../client/web/assets/shelf-oak.png';
import walnut from '../../../client/web/assets/shelf-walnut.png';
import metal from '../../../client/web/assets/shelf-metal.png';
import glass from '../../../client/web/assets/shelf-glass.png';
import enamel from '../../../client/web/assets/shelf-enamel.png';
import { maxSelection, shelfBookType } from './catalog.js';

export const finishes = { oak, walnut, metal, glass, enamel };

export function BookCover({ book }) {
  const [missing, setMissing] = useState(false);
  const path = '/api/v1/docs/' + encodeURIComponent(book.id) + '/cover';
  return <span className="lb-book-cover">
    {book.cover_url && !missing
      ? <img src={path} alt="" loading="lazy" draggable="false" onError={() => setMissing(true)} />
      : <span className="lb-cover-fallback"><small>{book.format.toUpperCase()}</small><strong>{book.title}</strong><span>{book.authors}</span></span>}
  </span>;
}

function BookAction({ book, lang, t, choosing, selected, selection, toggle, hold, remember, placement, children }) {
  const timer = useRef(0), start = useRef(null), held = useRef(false);
  const cancel = () => { clearTimeout(timer.current); start.current = null; };
  useEffect(() => cancel, []);
  const ids = selected ? selection : [book.id];
  const disabled = placement.locked || ids.length > maxSelection;
  const touch = useDraggable({
    id:book.id, disabled,
    data:{ book, ids, lifted:() => { cancel(); held.current = true; } },
  });
  const { dragProps, isDragging } = useDrag({
    isDisabled:disabled, hasDragButton:!choosing,
    getItems:() => ids.map(id => ({[shelfBookType]:id})),
    getAllowedDropOperations:() => ['move', 'copy'],
    onDragStart:() => { cancel(); placement.carried.current = ids; },
    onDragEnd:() => { placement.carried.current = []; },
  });
  function onPointerDown(event) {
    cancel();
    held.current = false;
    // The touch sensor owns this gesture. Suppress an OS-native drag until the next mouse press.
    event.currentTarget.draggable = event.pointerType !== 'touch' && !disabled;
    if (event.pointerType === 'touch') return;
    if (event.button !== 0 || !event.isPrimary || choosing) return;
    start.current = [event.clientX, event.clientY];
    timer.current = setTimeout(() => { held.current = true; hold(book.id); }, 500);
  }
  const pointerEvents = {
    onPointerDown,
    onPointerMove(event) {
      if (start.current && Math.hypot(event.clientX - start.current[0], event.clientY - start.current[1]) > 9) cancel();
    },
    onPointerCancel:cancel, onPointerUp:cancel, onPointerLeave:cancel,
    onContextMenu(event) {
      if (event.nativeEvent.pointerType === 'touch') event.preventDefault();
    }
  };
  const label = choosing ? t('选择', 'Select') : t('阅读', 'Read');
  // Keep the same DOM element through a long press so a synthesized click cannot open the book.
  return <a ref={touch.setNodeRef} className="lb-book-action" href={choosing ? undefined : readerPath(book.id, lang)}
    role={choosing ? 'button' : undefined} tabIndex={0} aria-pressed={choosing ? selected : undefined}
    aria-label={label + ' · ' + book.title} data-selected={selected} data-dragging={touch.isDragging || (isDragging && placement.carried.current.length > 0) || undefined}
    {...dragProps} {...pointerEvents} {...touch.listeners}
    onKeyDown={event => {
      if (choosing && event.key === ' ') { event.preventDefault(); toggle(book.id); }
    }}
    onClick={event => {
      if (held.current) { event.preventDefault(); held.current = false; return; }
      // A click also selects for touch readers. React Aria handles keyboard pickup with Enter.
      if (choosing) { event.preventDefault(); toggle(book.id); } else remember(book.id);
    }}>
    {children}
    {choosing && <span className="lb-book-check" aria-hidden="true">{selected && <CheckIcon weight="bold"/>}</span>}
  </a>;
}

function BookInfoButton({ book, t, onDetails }) {
  return <Button shape="square" variant="ghost" className="lb-book-info" icon={<DotsThreeIcon size={22} weight="bold"/>}
    aria-label={t('书籍详情', 'Book details') + ' · ' + book.title} onClick={() => onDetails(book)} />;
}

export function progressLabel(book, opened, t) {
  if (book.percent >= 100) return t('已读完', 'Finished');
  if (book.percent > 0) {
    const percentage = Math.min(99, Math.max(1, Math.round(book.percent)));
    return t('在读 ' + percentage + '%', percentage + '% read');
  }
  return opened ? t('刚开始', 'Just started') : '';
}

export default function BookDisplay({ books, layout, material, recent, onDetails, selection, ...actions }) {
  const shelf = useRef(null), [count, setCount] = useState(3);
  useLayoutEffect(() => {
    const el = shelf.current;
    if (!el) return;
    const measure = () => {
      const shortTouch = matchMedia('(max-height: 540px) and (orientation: landscape) and (pointer: coarse)').matches;
      setCount(columns(el.clientWidth, shortTouch || window.innerWidth < 650));
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  const { t, choosing, toggle } = actions;
  function bookAction(book, children) {
    return <BookAction key={book.id} book={book} selected={selection.includes(book.id)} selection={selection} {...actions}>{children}</BookAction>;
  }
  let rows = [];
  for (let i = 0; i < books.length; i += count) rows.push(books.slice(i, i + count));
  return <div ref={shelf} className="lb-bookcase" data-finish={material}
    style={{ '--shelf-columns':count, '--board-image':'url("' + finishes[material] + '")' }}>
    {layout === 'list' ? <ul className="lb-book-list">{books.map(book => <li key={book.id}>
      {bookAction(book, <><BookCover book={book}/><span className="lb-book-caption">
        <strong>{book.title}</strong><span>{book.authors || t('作者未知', 'Unknown author')}</span></span></>)}
      <span className="lb-list-progress">{progressLabel(book, recent[book.id], t) || book.format.toUpperCase()}</span>
      {!choosing && <BookInfoButton book={book} t={t} onDetails={onDetails}/>}
    </li>)}</ul> : rows.map(row => <div className="lb-shelf-row" key={row[0].id}>
      <div className="lb-shelf-plank">
        <div className="lb-shelf-covers">{row.map(book => {
          const progress = progressLabel(book, recent[book.id], t);
          return bookAction(book, <><BookCover book={book}/>{progress && <span className="lb-progress-stamp">{progress}</span>}</>);
        })}</div>
      </div>
      <div className="lb-shelf-labels">{row.map(book => <Button key={book.id} className="lb-shelf-label"
        variant="ghost" aria-pressed={choosing ? selection.includes(book.id) : undefined}
        aria-label={(choosing ? t('勾选书籍', 'Select book') : t('书籍详情', 'Book details')) + ' · ' + book.title}
        onClick={() => choosing ? toggle(book.id) : onDetails(book)}>
        <span className="lb-book-caption"><strong>{book.title}</strong>
          <span className="lb-author-line"><span>{book.authors || t('作者未知', 'Unknown author')}</span>{!choosing && <CaretRightIcon aria-hidden="true" size={13}/>}</span>
        </span>
      </Button>)}</div>
    </div>)}
  </div>;
}
