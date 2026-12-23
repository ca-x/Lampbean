import React, {useState} from 'react';
import {Popover} from '@cloudflare/kumo/components/popover';
import PencilIcon from 'kubai-icons-react/line/icons/pencil';
import XIcon from 'kubai-icons-react/line/icons/x';
import { Glyph } from '../Glyph.jsx';
import {ReaderChoice} from './reader-choice.jsx';
import {Action, mount} from '../standalone.jsx';

const popupId = 'note-preview';
const noteMark = 'mark[data-mark-id]';

function EditNote({t, onClick}) {
  return <Action className="note-icon" aria-label={t('note-pencil')} title={t('note-pencil')} onClick={onClick}>
    <Glyph as={PencilIcon} size={18}/>
  </Action>;
}

function Notebook({rows, t, open, owns, edit, copyNotes, initialFilter, setFilter}) {
  const [filter, select] = useState(initialFilter), [copyStatus, setCopyStatus] = useState('');
  const visible = rows.filter(({note}) => filter === 'all' ||
    filter === (note.type === 'bookmark' ? 'bookmarks' : note.note ? 'thoughts' : 'highlights'));
  return <div className="list">
    <ReaderChoice label={t('notes-filter')} value={filter}
      onValueChange={value => { select(value); setFilter(value); }}
      items={Object.fromEntries(['all','bookmarks','highlights','thoughts'].map(value => [value,t('notes-' + value)]))}/>
    {copyNotes && <div className="actions"><Action onClick={async()=>{
      setCopyStatus('');
      try { await copyNotes(); setCopyStatus('copied'); }
      catch { setCopyStatus('copy-notes-error'); }
    }}>{t('copy-book-notes')}</Action><small role="status">{copyStatus && t(copyStatus)}</small></div>}
    {!visible.length && <p className="subtle">{t(rows.length ? 'notes-no-match' : 'highlight-list-empty')}</p>}
    {visible.map(({note, location, excerpt}) => <div data-note-id={note.id} key={note.author_id + '/' + note.id} className="note-item">
      <Action className="passage" onClick={() => open(note.locator_start)}>
        <span className="subtle">{location}</span><span className="excerpt">{excerpt}</span>
      </Action>
      {owns(note) && (note.note ? <EditNote t={t} onClick={() => edit(note)}/> : <Action onClick={() => edit(note)}>{t('edit-mark')}</Action>)}
    </div>)}
  </div>;
}

export function noteList(target, props) {
  return mount(target, <Notebook {...props}/>).unmount;
}

function NoteCard({detail, open, t, canEdit, act, close, stay, leave}) {
  const hasNote = !!detail?.note.note;
  return <Popover.Root open={open} modal={false} onOpenChange={next => { if (!next) close(); }}>
    <Popover.Portal>
      <Popover.Positioner anchor={detail?.anchor} side="bottom" align="start" sideOffset={5}
        positionMethod="fixed" collisionPadding={12} className="note-positioner"
        onPointerEnter={stay} onPointerLeave={leave}>
        <Popover.Popup id={popupId} className="note-preview" initialFocus={false} finalFocus={false}
          aria-labelledby="note-preview-title" onFocus={stay} onBlur={leave}>
          <header>
            <Popover.Title id="note-preview-title">{t(hasNote ? canEdit ? 'note-preview-own' : 'note-preview-reader' : 'marked-passage')}</Popover.Title>
            {canEdit && hasNote && <EditNote t={t} onClick={() => act('note')}/>}
            <Action className="note-icon" aria-label={t('close')} title={t('close')} onClick={() => close(true)}>
              <Glyph as={XIcon}/>
            </Action>
          </header>
          <Popover.Description className={'note-preview-text' + (hasNote ? '' : ' mark-excerpt')} dir="auto">{hasNote ? detail.note.note : detail?.note.quote}</Popover.Description>
          <div className="mark-card-actions">
            {canEdit && <Action onClick={() => act('style')}>{t('mark-style-edit')}</Action>}
            {canEdit && !hasNote && <Action onClick={() => act('note')}>{t('add-note')}</Action>}
            <Action onClick={() => act('select')}>{t('select-passage')}</Action>
            {canEdit && <Action className="remove-mark" onClick={() => act('remove')}>{t('delete')}</Action>}
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

// A selection can wrap onto several lines. Anchor to the line under the
// pointer, even if another line belonging to this <mark> is outside the page.
function lineAnchor(mark, point) {
  const rects = Array.from(mark.getClientRects());
  const line = point ? rects.findIndex(rect => point.x >= rect.left && point.x <= rect.right
    && point.y >= rect.top && point.y <= rect.bottom) : 0;
  return {
    contextElement: mark,
    getBoundingClientRect: () => mark.getClientRects()[Math.max(0, line)] || mark.getBoundingClientRect(),
  };
}

export function notePreview({article, t, lookup, owns, edit, select, remove, canOpen}) {
  const host = document.createElement('div');
  document.body.append(host);
  let active = null, last = null, timer, ignoredFocus = null;
  const popup = () => document.getElementById(popupId);
  const stay = () => clearTimeout(timer);
  const view = mount(host, null);
  const viewport = article.parentElement;
  let dismissingPress = false;

  // On a touch reader the paper itself is a page-turn control. An outside
  // tap dismissing a pinned card must finish before that control can fire.
  document.addEventListener('pointerdown', event => {
    dismissingPress = !!active && active.mode !== 'hover' && event.isPrimary && event.button === 0
      && viewport.contains(event.target) && !event.target.closest('a, button, img, mark[data-mark-id]');
    if (dismissingPress) close();
  }, true);
  viewport.addEventListener('click', event => {
    if (dismissingPress && event.detail) {
      dismissingPress = false;
      event.stopImmediatePropagation();
    }
  }, true);

  function draw() {
    const detail = active || last;
    view.render(<NoteCard detail={detail} open={!!active} t={t}
      canEdit={!!detail && owns(detail.note)} close={close} stay={stay} leave={leave}
      act={action => {
        if (!active || (action !== 'select' && !owns(active.note))) return;
        const {note, mark} = active;
        close();
        if (action === 'select') select(mark);
        else if (action === 'remove') remove(note);
        else edit(note, mark, action === 'style');
      }}/>);
  }
  function close(restore = false) {
    stay();
    if (!active) return;
    const mark = active.mark;
    mark.setAttribute('aria-expanded', 'false');
    mark.removeAttribute('aria-controls');
    active = null;
    draw();
    if (restore && mark.isConnected) {
      focusMark(mark);
    }
  }
  function focusMark(mark) {
    ignoredFocus = mark;
    mark.focus({preventScroll: true});
    ignoredFocus = null;
  }
  function show(mark, mode, point) {
    stay();
    updateCard(mark, mode, point);
  }
  function updateCard(mark, mode, point) {
    const note = lookup(mark);
    if (!note || !canOpen()) return;
    if (active?.mark !== mark) {
      active?.mark.setAttribute('aria-expanded', 'false');
      active?.mark.removeAttribute('aria-controls');
    }
    mark.setAttribute('aria-expanded', 'true');
    mark.setAttribute('aria-controls', popupId);
    active = {mark, note, mode, anchor: lineAnchor(mark, point)};
    last = active;
    draw();
  }
  function leave(event) {
    const next = event.relatedTarget;
    if (!active || next instanceof Node && (active.mark.contains(next) || popup()?.contains(next))) return;
    if (event.type.includes('pointer') && active.mode !== 'hover') return;
    stay();
    timer = setTimeout(() => {
      if (!popup()?.matches(':hover, :focus-within') && !active?.mark.matches(':hover, :focus-visible')) close();
    }, 240);
  }
  article.addEventListener('pointerover', event => {
    const mark = event.target.closest(noteMark);
    if (!mark?.classList.contains('has-note') || event.pointerType !== 'mouse' || event.buttons || !canOpen()) return;
    if (active && active.mode !== 'hover') return;
    if (active?.mark === mark) { stay(); return; }
    stay();
    const point = {x: event.clientX, y: event.clientY};
    timer = setTimeout(() => show(mark, 'hover', point), 120);
  });
  article.addEventListener('pointerout', event => {
    const mark = event.target.closest(noteMark);
    if (!mark || event.relatedTarget instanceof Node && mark.contains(event.relatedTarget)) return;
    stay();
    if (mark === active?.mark) leave(event);
  });
  article.addEventListener('focusin', event => {
    const mark = event.target.closest(noteMark);
    if (mark && mark !== ignoredFocus && document.documentElement.dataset.input !== 'pointer') show(mark, 'focus');
  });
  article.addEventListener('focusout', event => { if (event.target === active?.mark) leave(event); });
  article.addEventListener('keydown', event => {
    const mark = event.target.closest(noteMark);
    if (!mark || !['Enter', ' ', 'Tab'].includes(event.key) || event.shiftKey) return;
    if (event.key === 'Tab' && active?.mark !== mark) return;
    event.preventDefault();
    if (active?.mark !== mark) show(mark, 'focus');
    requestAnimationFrame(() => popup()?.querySelector('button')?.focus({preventScroll: true}));
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      event.stopPropagation();
      close(popup()?.contains(document.activeElement));
    }
  }, true);
  function refresh() {
    if (!active) return;
    const {note, mode} = active;
    const mark = findMark(note.id, note.author_id || '');
    // Sync can replace the mark after the pointer has already left the card.
    if (mark) updateCard(mark, mode);
    else close();
  }
  function findMark(id, author) {
    return article.querySelector('mark[tabindex="0"][data-mark-id="' + CSS.escape(id) + '"][data-author-id="' + CSS.escape(author) + '"]');
  }
  function restoreFocus(opener) {
    if (!opener?.matches(noteMark)) return false;
    const mark = findMark(opener.dataset.markId, opener.dataset.authorId);
    if (mark) focusMark(mark);
    return !!mark;
  }
  return {show, close, refresh, restoreFocus};
}
