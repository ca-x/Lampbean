import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Tree, TreeItem, TreeItemContent } from 'react-aria-components';
import BookOpenIcon from 'kubai-icons-react/line/icons/book-open';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import SearchIcon from 'kubai-icons-react/line/icons/search';
import { Glyph } from '../Glyph.jsx';
import { mount } from '../standalone.jsx';

const pageSize = 64;

function Contents({ book, entries, current, locationLabel, percent, t, choose }) {
  const [query, setQuery] = useState('');
  const [coverFailed, setCoverFailed] = useState(false);
  const [page, setPage] = useState(() => Math.floor(Math.max(0, entries.indexOf(current)) / pageSize));
  const scroll = useRef(null), jumpFocus = useRef(null);
  const previous = useRef(current);
  const term = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => entries.map((entry, key) => ({ entry, key })).filter(({ entry }) =>
    !term || entry.title.toLocaleLowerCase().includes(term) || String(entry.index + 1) === term
  ), [entries, term]);
  const offset = page * pageSize;
  const { tree, expanded } = useMemo(() => {
    const tree = [], parents = [], expanded = new Set();
    const visible = matches.slice(offset, offset + pageSize);
    // Keep the hierarchy of a chapter whose parent is on the preceding page.
    if (!term && offset && visible.length) {
      let depth = visible[0].entry.level;
      for (let key = visible[0].key - 1; key >= 0 && depth > 1; key--) {
        if (entries[key].level >= depth) continue;
        visible.unshift({ entry: entries[key], key });
        depth = entries[key].level;
      }
    }
    for (const { entry, key } of visible) {
      const node = { entry, key, children: [] };
      while (parents.length && parents.at(-1).entry.level >= entry.level) parents.pop();
      const parent = parents.at(-1);
      if (parent) {
        parent.children.push(node);
        expanded.add(parent.key);
      } else {
        tree.push(node);
      }
      if (!term) parents.push(node);
    }
    return { tree, expanded };
  }, [entries, term, matches, offset]);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [page, term]);
  useLayoutEffect(() => {
    if (current === previous.current) return;
    previous.current = current;
    if (term || !current) return;
    const next = Math.floor(entries.indexOf(current) / pageSize);
    if (next >= 0) setPage(next);
  }, [current, entries, term]);
  useLayoutEffect(() => {
    const row = scroll.current?.querySelector('[data-current]');
    if (row && !scroll.current.contains(document.activeElement)) row.scrollIntoView({ block:'nearest' });
  }, [page, current]);

  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  function jump(event) {
    const rows = scroll.current.querySelectorAll('[role=row]');
    let target;
    if (event.key === 'Home' && page > 0) target = 0;
    if (event.key === 'End' && page < lastPage) target = matches.length - 1;
    if (event.key === 'ArrowDown' && event.target === rows[rows.length - 1] && page < lastPage)
      target = offset + pageSize;
    if (event.key === 'ArrowUp' && event.target === rows[0] && page > 0)
      target = offset - 1;
    if (target === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    jumpFocus.current = matches[target].key;
    setPage(Math.floor(target / pageSize));
  }

  function rows(nodes) {
    const hasBranches = nodes.some(node => node.children.length > 0);
    return nodes.map(({ entry, key, children }) =>
      <TreeItem key={key} id={key} textValue={entry.title} className="toc-row"
        ref={row => {
          if (!row) return;
          if (entry === current) row.setAttribute('aria-current', 'location');
          else row.removeAttribute('aria-current');
          // The collection mounts its rows after the containing tree changes pages.
          if (jumpFocus.current === key) {
            jumpFocus.current = null;
            row.focus();
          }
        }}
        data-current={entry === current || undefined} onAction={() => choose(entry)}>
        <TreeItemContent>{({ level, isExpanded, hasChildItems }) =>
          <div className="toc-entry" style={{ '--depth': Math.min(level - 1, 5) }} data-branch-indent={hasBranches && !hasChildItems || undefined}>
            {hasChildItems && <Button slot="chevron" className="toc-disclosure" data-open={isExpanded || undefined} aria-label={t(isExpanded ? 'collapse' : 'expand')}>
              <Glyph as={ChevronRightIcon} size={15}/>
            </Button>}
            <span className="toc-title">{entry.title}
              {entry === current && Number.isFinite(percent) && <small className="toc-percent">{t('toc-read-percent',{percent})}</small>}
            </span>
            <span className="toc-leader" aria-hidden="true"/>
            {entry === current && <Glyph as={BookOpenIcon} className="toc-ribbon" size={16}/>}
            <span className="folio">{entry.index + 1}</span>
          </div>}
        </TreeItemContent>
        {rows(children)}
      </TreeItem>
    );
  }
  return <>
    <div className="toc-publication">
      {book.cover_url && !coverFailed ? <img src={'/api/v1/docs/' + encodeURIComponent(book.id) + '/cover'} alt="" onError={() => setCoverFailed(true)}/>
        : <span className="toc-book-placeholder" aria-hidden="true"><Glyph as={BookOpenIcon} size={25}/></span>}
      <div><strong>{book.title}</strong><span>{locationLabel}</span></div>
    </div>
    {entries.length > 7 && <label className="toc-filter">
      <Glyph as={SearchIcon} size={18}/>
      <input type="search" aria-label={t('toc-filter')} placeholder={t('toc-filter')} value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}/>
    </label>}
    <div className="toc-scroll" ref={scroll} onKeyDownCapture={jump}>
      {tree.length ? <Tree key={page + ':' + term} aria-label={t('contents')} className="toc-list" data-filtered={!!term || undefined} defaultExpandedKeys={expanded}>{rows(tree)}</Tree>
        : <p className="toc-empty" role="status">{t('toc-no-results')}</p>}
    </div>
    {lastPage > 0 && <nav className="toc-pages" aria-label={t('contents')}>
      <Button aria-label={t('previous')} isDisabled={!page} onPress={() => setPage(page - 1)}><Glyph as={ChevronRightIcon} className="toc-back" size={16}/></Button>
      <span aria-live="polite">{offset + 1}–{Math.min(offset + pageSize, matches.length)} / {matches.length}</span>
      <Button aria-label={t('next')} isDisabled={page === lastPage} onPress={() => setPage(page + 1)}><Glyph as={ChevronRightIcon} size={16}/></Button>
    </nav>}
  </>;
}

export function contents(target, props, focus = true) {
  const root = mount(target, <Contents {...props}/>);
  const active = target.querySelector('[data-current]');
  if (focus) active?.focus({ preventScroll: true });
  active?.scrollIntoView({ block: 'nearest' });
  return { unmount: root.unmount, update: location => root.render(<Contents {...props} {...location}/>) };
}
