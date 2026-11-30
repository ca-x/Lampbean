import React, { useMemo, useState } from 'react';
import { Button, Tree, TreeItem, TreeItemContent } from 'react-aria-components';
import { BookOpenIcon } from '@phosphor-icons/react/BookOpen';
import { BookmarkSimpleIcon } from '@phosphor-icons/react/BookmarkSimple';
import { CaretRightIcon } from '@phosphor-icons/react/CaretRight';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/MagnifyingGlass';
import { mount } from '../standalone.jsx';

function Contents({ book, entries, current, locationLabel, t, choose }) {
  const [query, setQuery] = useState('');
  const [coverFailed, setCoverFailed] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const { tree, expanded } = useMemo(() => {
    const tree = [], parents = [], expanded = new Set();
    for (const [key, entry] of entries.entries()) {
      if (term && !entry.title.toLocaleLowerCase().includes(term) && String(entry.index + 1) !== term) continue;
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
  }, [entries, term]);

  function rows(nodes) {
    return nodes.map(({ entry, key, children }) =>
      <TreeItem key={key} id={key} textValue={entry.title} className="toc-row"
        ref={row => { if (row && entry === current) row.setAttribute('aria-current', 'location'); }}
        data-current={entry === current || undefined} onAction={() => choose(entry)}>
        <TreeItemContent>{({ level, isExpanded, hasChildItems }) =>
          <div className="toc-entry" style={{ '--depth': Math.min(level - 1, 5) }} data-has-children={hasChildItems || undefined}>
            {hasChildItems && <Button slot="chevron" className="toc-disclosure" data-open={isExpanded || undefined} aria-label={t(isExpanded ? 'collapse' : 'expand')}>
              <CaretRightIcon size={15} aria-hidden="true"/>
            </Button>}
            <span className="toc-title">{entry.title}</span>
            {entry === current && <BookmarkSimpleIcon className="toc-ribbon" weight="fill" size={16} aria-label={t('toc-current')} role="img"/>}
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
        : <span className="toc-book-placeholder" aria-hidden="true"><BookOpenIcon size={25}/></span>}
      <div><strong>{book.title}</strong><span>{locationLabel}</span></div>
    </div>
    {entries.length > 7 && <label className="toc-filter">
      <MagnifyingGlassIcon size={18} aria-hidden="true"/>
      <input type="search" aria-label={t('toc-filter')} placeholder={t('toc-filter')} value={query} onChange={e => setQuery(e.target.value)}/>
    </label>}
    <div className="toc-scroll">
      {tree.length ? <Tree key={term ? 'filtered' : 'all'} aria-label={t('contents')} className="toc-list" defaultExpandedKeys={expanded}>{rows(tree)}</Tree>
        : <p className="toc-empty" role="status">{t('toc-no-results')}</p>}
    </div>
  </>;
}

export function contents(target, props) {
  const root = mount(target, <Contents {...props}/>);
  const active = target.querySelector('[data-current]');
  active?.focus({ preventScroll: true });
  active?.scrollIntoView({ block: 'nearest' });
  return root.unmount;
}
