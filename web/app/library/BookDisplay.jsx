import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { useDraggable } from '@dnd-kit/core';
import { useDrag } from 'react-aria-components/useDrag';
import { defaultRangeExtractor, useWindowVirtualizer } from '@tanstack/react-virtual';
import RotateCwIcon from 'kubai-icons-react/line/icons/rotate-cw';
import ArrowUpIcon from 'kubai-icons-react/line/icons/arrow-up';
import ChevronLeftIcon from 'kubai-icons-react/line/icons/chevron-left';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import CheckIcon from 'kubai-icons-react/line/icons/check';
import CloudDownloadIcon from 'kubai-icons-react/line/icons/cloud-download';
import CloudCheckIcon from 'kubai-icons-react/line/icons/cloud-check';
import MoreHorizontalIcon from 'kubai-icons-react/line/icons/more-horizontal';
import { Glyph } from '../Glyph.jsx';
import { columns, lastReadAt, readerPath } from '../../../client/web/src/model.ts';
import oak from '../../../client/web/assets/shelf-oak.png';
import walnut from '../../../client/web/assets/shelf-walnut.png';
import metal from '../../../client/web/assets/shelf-metal.png';
import glass from '../../../client/web/assets/shelf-glass.png';
import enamel from '../../../client/web/assets/shelf-enamel.png';
import oakBack from '../../../client/web/assets/shelf-back-oak.jpg';
import walnutBack from '../../../client/web/assets/shelf-back-walnut.jpg';
import { maxSelection, shelfBookType } from './catalog.js';
import useShelfDrop from './useShelfDrop.js';

export const finishes = { oak, walnut, metal, glass, enamel };
const backboards = { light: oakBack, dark: walnutBack };

function CloudStatus({ book, t }) {
  if (!book.remoteId && !book.cloud_downloaded) return null;
  const downloaded = book.cloud_downloaded || book.doc_id;
  const Icon = downloaded ? CloudCheckIcon : CloudDownloadIcon;
  const label = downloaded ? t('已下载到书库', 'Downloaded to library') : t('尚未下载', 'Not downloaded');
  return <span className="lb-cloud-status" role="img" aria-label={label} title={label}><Glyph as={Icon} size={17}/></span>;
}

export function BookCover({ book }) {
  const [image, setImage] = useState(null);
  const path = '/api/v1/docs/' + encodeURIComponent(book.doc_id || book.id) + '/cover';
  const status = image?.path === path ? image.status : 'loading';
  return <span className="lb-book-cover">
    {(!book.cover_url || status !== 'ready') && <span className="lb-cover-fallback">
      <small>{book.format.toUpperCase()}</small><strong>{book.title}</strong><span>{book.authors}</span>
    </span>}
    {book.cover_url && status !== 'error' && <img src={path} alt="" width="174" height="245" loading="lazy" decoding="async" draggable="false"
      onLoad={() => setImage({path,status:'ready'})} onError={() => setImage({path,status:'error'})}/>}
  </span>;
}

export function FolderPreview({ books }) {
  return <span className="lb-folder-preview" aria-hidden="true"><span className="lb-folder-miniatures">
    {books.slice(0, 3).map(book => <BookCover key={book.id} book={book}/>)}
  </span></span>;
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
  const target = { kind:'book', id:book.id, name:book.title, book };
  const {attach, dropProps, over} = useShelfDrop(target, placement, touch.setNodeRef);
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
  return <a ref={attach} className="lb-book-action" href={choosing ? undefined : readerPath(book.id, lang)}
    role={choosing ? 'button' : undefined} tabIndex={0} aria-pressed={choosing ? selected : undefined}
    aria-description={book.cloud_downloaded && !choosing ? t('已下载到书库', 'Downloaded to library') : undefined}
    aria-label={label + ' · ' + book.title} data-selected={selected} data-dragging={touch.isDragging || (isDragging && placement.carried.current.length > 0) || undefined}
    {...dropProps} {...dragProps} {...pointerEvents} {...touch.listeners} data-group-target={over || undefined}
    onKeyDown={event => {
      if (choosing && event.key === ' ') { event.preventDefault(); toggle(book.id); }
    }}
    onClick={event => {
      if (held.current) { event.preventDefault(); held.current = false; return; }
      // A click also selects for touch readers. React Aria handles keyboard pickup with Enter.
      if (choosing) { event.preventDefault(); toggle(book.id); } else remember(book.id);
    }}>
    {children}
    {choosing && <span className="lb-book-check" aria-hidden="true">{selected && <Glyph as={CheckIcon} strokeWidth={2.5}/>}</span>}
    {over && <span className="lb-group-hover"><FolderPreview books={[book, ...placement.carried.current.slice(0,2).map(id => placement.byId.get(id)).filter(Boolean)]}/>
      <span>{t('新建文件夹', 'New folder')}</span></span>}
  </a>;
}

function BookInfoButton({ book, t, onDetails }) {
  return <Button shape="square" variant="ghost" className="lb-book-info" icon={<Glyph as={MoreHorizontalIcon} size={22} strokeWidth={2.5}/>}
    aria-label={t('书籍详情', 'Book details') + ' · ' + book.title} onClick={() => onDetails(book)} />;
}

export function progressLabel(book, opened, t) {
  if (book.percent >= 100) return t('已读完', 'Finished');
  if (book.percent > 0) {
    const percentage = Math.min(99, Math.max(1, Math.round(book.percent)));
    return t('在读 ' + percentage + '%', percentage + '% read');
  }
  return lastReadAt(book, opened) ? t('刚开始', 'Just started') : '';
}

export default function BookDisplay({ books, layout, material, tiers = 0, backboard, recent, onDetails, selection, ...actions }) {
  const [firstBook, setFirstBook] = useState(0);
  const shelf = useRef(null), pinnedRow = useRef(-1);
  const previousSection = useRef(null), nextSection = useRef(null);
  const [size, setSize] = useState({ columns:3, width:0, top:0 });
  useLayoutEffect(() => {
    const el = shelf.current;
    if (!el) return;
    const measure = () => {
      const shortTouch = matchMedia('(max-height: 540px) and (orientation: landscape) and (pointer: coarse)').matches;
      const width = el.clientWidth, top = Math.round(el.getBoundingClientRect().top + window.scrollY);
      const count = columns(width, shortTouch || window.innerWidth < 650);
      setSize(old => old.width === width && old.top === top && old.columns === count ? old : { columns:count, width, top });
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    resize.observe(el.parentElement);
    return () => resize.disconnect();
  }, []);
  const { t, lang, choosing, toggle, openRemote, remember } = actions;
  const list = layout === 'list', perRow = list ? 1 : size.columns;
  const rowCount = Math.ceil(books.length / perRow);
  const paged = !list && tiers > 0;
  const sectionCount = paged ? Math.max(1, Math.ceil(rowCount / tiers)) : 1;
  const currentSection = paged ? Math.min(sectionCount - 1, Math.floor(firstBook / (tiers * perRow))) : 0;
  const firstRow = paged ? currentSection * tiers : 0;
  const visibleRows = paged ? Math.min(tiers, rowCount - firstRow) : rowCount;
  const windowed = !paged && books.length > 80;
  function stepSection(offset) {
    const next = currentSection + offset;
    if (next < 0 || next >= sectionCount) return;
    setFirstBook(next * tiers * perRow);
  }
  const rowKey = useCallback(index => layout + '-' + perRow + '-' + books[index * perRow].id, [layout, perRow, books]);
  // Keep a keyboard focus or drag source mounted when the window scrolls away from it.
  const rangeExtractor = useCallback(range => {
    const rows = defaultRangeExtractor(range), pin = pinnedRow.current;
    if (pin >= 0 && pin < range.count && !rows.includes(pin)) {
      if (pin < rows[0]) rows.unshift(pin);
      else rows.push(pin);
    }
    return rows;
  }, []);
  const virtualizer = useWindowVirtualizer({
    enabled:windowed, count:rowCount, getItemKey:rowKey, scrollMargin:size.top, overscan:3, rangeExtractor,
    estimateSize:() => list ? 86 : Math.min(174, size.width / perRow) / .71 + (size.width < 650 ? 92 : 132),
  });
  function pinRow(event) {
    const row = event.target.closest('[data-index]');
    if (row) pinnedRow.current = Number(row.dataset.index);
  }
  function bookAction(book, children) {
    if (book.remoteId && book.doc_id) return <a key={book.id} className="lb-book-action"
      href={readerPath(book.doc_id, lang)} aria-label={t('阅读', 'Read') + ' · ' + book.title}
      aria-description={t('已下载到书库', 'Downloaded to library')} onClick={() => remember(book.doc_id)}>{children}</a>;
    if (book.remoteId) return <button key={book.id} type="button" className="lb-book-action lb-remote-action"
      aria-label={t('下载并阅读', 'Download and read') + ' · ' + book.title}
      aria-description={book.source_name}
      onClick={event => openRemote(book, event.currentTarget)}>
      {children}
    </button>;
    return <BookAction key={book.id} book={book} selected={selection.includes(book.id)} selection={selection} {...actions}>{children}</BookAction>;
  }
  const authors = book => book.remoteId ? book.source_name : book.authors || t('作者未知', 'Unknown author');
  function redownload(book) {
    const label = t('重新下载', 'Download again');
    return <Button variant="ghost" className="lb-remote-redownload" onClick={event => openRemote(book, event.currentTarget)}
      aria-label={label + ' · ' + book.title} title={label} icon={<Glyph as={RotateCwIcon} size={16}/>}>
      {!list && label}
    </Button>;
  }
  function renderRow(index, props) {
    const start = index * perRow, book = books[start];
    if (list) return <li key={rowKey(index)} {...props} aria-setsize={books.length} aria-posinset={index + 1}>
      {bookAction(book, <><BookCover book={book}/><span className="lb-book-caption">
        <strong>{book.title}</strong><span>{authors(book)}</span></span>{!choosing && <CloudStatus {...{book, t}}/>}</>)}
      <span className="lb-list-progress">{progressLabel(book, recent[book.id], t) || book.format.toUpperCase()}</span>
      {!choosing && !book.remoteId && <BookInfoButton book={book} t={t} onDetails={onDetails}/>}
      {book.remoteId && book.doc_id && redownload(book)}
    </li>;
    const row = books.slice(start, start + perRow);
    return <div className="lb-shelf-row" key={rowKey(index)} {...props}>
      <div className="lb-shelf-plank">
        <div className="lb-shelf-covers">{row.map(book => bookAction(book, <>
          <BookCover book={book}/>{!choosing && <CloudStatus {...{book, t}}/>}
        </>))}</div>
      </div>
      <div className="lb-shelf-labels">{row.map(book => book.remoteId
        ? <div key={book.id} className="lb-shelf-label lb-remote-caption"><div className="lb-book-caption">
          <strong>{book.title}</strong><span className="lb-author-line"><span>{authors(book)}</span></span>
          {book.doc_id && <span className="lb-book-progress">{progressLabel(book, recent[book.doc_id], t)}</span>}
        </div>{book.doc_id && redownload(book)}</div>
        : <Button key={book.id} className="lb-shelf-label"
        variant="ghost" aria-pressed={choosing ? selection.includes(book.id) : undefined}
        aria-label={(choosing ? t('勾选书籍', 'Select book') : t('书籍详情', 'Book details')) + ' · ' + book.title}
        onClick={() => choosing ? toggle(book.id) : onDetails(book)}>
        <span className="lb-book-caption"><strong>{book.title}</strong>
          <span className="lb-author-line"><span>{authors(book)}</span>{!choosing && <Glyph as={ChevronRightIcon} size={13}/>}</span>
          <span className="lb-book-progress">{progressLabel(book, recent[book.id], t)}</span>
        </span>
      </Button>)}</div>
    </div>;
  }
  const Container = list ? 'ul' : 'div';
  const backing = layout === 'grid' ? backboards[backboard] : undefined;
  return <div ref={shelf} className="lb-bookcase" data-finish={material} data-layout={layout}
    data-backboard={backing ? backboard : undefined}
    style={{ '--shelf-columns':size.columns, '--board-image':'url("' + finishes[material] + '")',
      ...(backing && { '--backboard-image':'url("' + backing + '")' }) }}>
    {sectionCount > 1 && <nav className="lb-shelf-pagination" aria-label={t('书架分组', 'Shelf sections')}>
      <Button ref={previousSection} variant="ghost" shape="square" aria-disabled={currentSection === 0}
        aria-label={t('上一组', 'Previous shelf section')} onClick={() => stepSection(-1)}
        icon={<Glyph as={ChevronLeftIcon} size={18}/>}/>
      <span aria-live="polite">{t('第 ' + (currentSection + 1) + ' 组，共 ' + sectionCount + ' 组',
        'Section ' + (currentSection + 1) + ' of ' + sectionCount)}</span>
      <Button ref={nextSection} variant="ghost" shape="square" aria-disabled={currentSection + 1 === sectionCount}
        aria-label={t('下一组', 'Next shelf section')} onClick={() => stepSection(1)}
        icon={<Glyph as={ChevronRightIcon} size={18}/>}/>
    </nav>}
    <Container className={list ? 'lb-book-list' : 'lb-grid-rows'} data-windowed={windowed || undefined}
      style={windowed ? {height:virtualizer.getTotalSize()} : undefined}
      onFocusCapture={windowed ? pinRow : undefined} onPointerDownCapture={windowed ? pinRow : undefined}>
      {windowed ? virtualizer.getVirtualItems().map(row => renderRow(row.index, {
        ref:virtualizer.measureElement, 'data-index':row.index, style:{transform:'translateY(' + (row.start - size.top) + 'px)'},
      })) : Array.from({length:visibleRows}, (_, index) => renderRow(firstRow + index))}
    </Container>
    {sectionCount > 1 && <div className="lb-shelf-pagination">
      <Button className="lb-pager-return" variant="ghost" icon={<Glyph as={ArrowUpIcon} size={16}/>}
        onClick={() => (currentSection === 0 ? nextSection : previousSection).current?.focus()}>
        {t('返回书架分组', 'Back to shelf sections')}
      </Button>
    </div>}
  </div>;
}
