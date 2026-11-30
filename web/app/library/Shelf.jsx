import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, LinkButton } from '@cloudflare/kumo/components/button';
import { DropdownMenu } from '@cloudflare/kumo/components/dropdown';
import { Empty } from '@cloudflare/kumo/components/empty';
import { Input } from '@cloudflare/kumo/components/input';
import { Select } from '@cloudflare/kumo/components/select';
import { I18nProvider } from 'react-aria-components/I18nProvider';
import { BooksIcon, CaretRightIcon, CheckIcon, CheckSquareOffsetIcon, FunnelIcon, ListIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react';
import { materials, matchesReadingState, readerPath, sortedBooks } from '../../../client/web/src/model.ts';
import BookDisplay, { finishes, progressLabel } from './BookDisplay.jsx';
import CatalogDialogs from './CatalogDialogs.jsx';
import { Organizer, ShelfIndex } from './ShelfIndex.jsx';
import ShelfTouch from './ShelfTouch.jsx';
import { folderChoices, maxSelection, requestOptions, useResource } from './catalog.js';
import './shelf.css';

const all = 'all';

function usePreference(name, values) {
  const key = 'lampbean.' + name;
  const [choice, setChoice] = useState(() => {
    try { const value = localStorage.getItem(key); if (values.includes(value)) return value; } catch { /* Private storage can be read-only. */ }
    return values[0];
  });
  function choose(value) {
    if (!values.includes(value)) return;
    setChoice(value);
    try { localStorage.setItem(key, value); } catch { /* Keep the preference for this session. */ }
  }
  return [choice, choose];
}

const materialNames = t => ({
  oak:t('浅橡木', 'Light oak'), walnut:t('胡桃木', 'Walnut'), metal:t('哑光钢', 'Matte steel'),
  glass:t('磨砂玻璃', 'Frosted glass'), enamel:t('馆藏绿漆', 'Library enamel')
});

function ShelfStyle({ material, layout, setMaterial, setLayout, t }) {
  const names = materialNames(t), current = layout === 'list' ? t('列表', 'List') : names[material];
  return <DropdownMenu>
    <DropdownMenu.Trigger render={<Button className="lb-finish-trigger" variant="secondary" aria-label={t('书架样式', 'Shelf style')} />}>
      {layout === 'list' ? <ListIcon size={17}/> : <span className="lb-finish-swatch" style={{ backgroundImage:'url("' + finishes[material] + '")' }} aria-hidden="true"/>}
      <span>{current}</span>
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" sideOffset={6} className="lb-shelf-menu">
      <DropdownMenu.RadioGroup value={layout === 'list' ? 'list' : material} onValueChange={value => {
        if (value === 'list') setLayout('list');
        else { setMaterial(value); setLayout('grid'); }
      }}>
        <DropdownMenu.Label>{t('书架样式', 'Shelf style')}</DropdownMenu.Label>
        {materials.map(m => <DropdownMenu.RadioItem key={m} value={m} closeOnClick>
          <span className="lb-finish-swatch" style={{ backgroundImage:'url("' + finishes[m] + '")' }}/>
          {names[m]}<DropdownMenu.RadioItemIndicator/>
        </DropdownMenu.RadioItem>)}
        <DropdownMenu.Separator/><DropdownMenu.RadioItem value="list" closeOnClick><ListIcon size={16}/>{t('列表', 'List')}<DropdownMenu.RadioItemIndicator/></DropdownMenu.RadioItem>
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu>;
}

export default function Shelf({ api, user, lang, t, offline:cachedMode = false }) {
  const [revision, setRevision] = useState(0);
  const library = useResource(api, '/docs', revision), folderData = useResource(api, '/folders', revision);
  const categoryData = useResource(api, '/collections', revision);
  const books = library.data || [], folders = folderData.data || [], categories = categoryData.data || [];
  const [folder, setFolder] = useState(all), [category, setCategory] = useState(all);
  const [query, setQuery] = useState(''), [term, setTerm] = useState(''), [fullText, setFullText] = useState(false);
  const [reading, setReading] = useState('allStates'), [filters, setFilters] = useState(false);
  const [material, setMaterial] = usePreference('material', materials);
  const [layout, setLayout] = usePreference('layout', ['grid', 'list']);
  const [sort, setSort] = usePreference('sort', ['recent', 'added', 'title', 'progress']);
  const [choosing, setChoosing] = useState(false), [selection, setSelection] = useState([]);
  const [panel, setPanel] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), pending = useRef(false);
  const [dragged, setDragged] = useState(false), enterCount = useRef(0);
  const carried = useRef([]);
  const [connected, setConnected] = useState(navigator.onLine);
  const search = useRef(null);
  const offline = cachedMode || !connected;
  // Origins already isolate Web Storage. Include the account so separate readers' history never mixes.
  const recentKey = 'lampbean.recent.' + location.origin + '.' + user.id;
  const [recent, setRecent] = useState(() => {
    try { return JSON.parse(localStorage.getItem(recentKey)) || {}; } catch { return {}; }
  });
  function remember(id) {
    const updated = { ...recent, [id]:Date.now() };
    setRecent(updated);
    try { localStorage.setItem(recentKey, JSON.stringify(updated)); } catch { /* Reading works without browser storage. */ }
  }
  useEffect(() => {
    const online = () => { setConnected(navigator.onLine); if (navigator.onLine) setRevision(n => n + 1); };
    const back = event => { if (event.persisted) setRevision(n => n + 1); };
    const focusSearch = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !event.altKey && !document.querySelector('[role="dialog"]')) {
        event.preventDefault(); search.current?.focus();
      }
    };
    window.addEventListener('online', online); window.addEventListener('offline', online);
    window.addEventListener('pageshow', back); window.addEventListener('keydown', focusSearch);
    return () => {
      window.removeEventListener('online', online); window.removeEventListener('offline', online);
      window.removeEventListener('pageshow', back); window.removeEventListener('keydown', focusSearch);
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 220);
    return () => clearTimeout(timer);
  }, [query]);
  const currentFolder = folder === 'root' || folders.some(f => f.id === folder) ? folder : all;
  const currentCategory = categories.find(c => c.id === category);
  const members = useResource(api, currentCategory && '/collections/' + encodeURIComponent(currentCategory.id) + '/docs', revision);
  const searchInside = fullText && !offline && !choosing;
  const hits = useResource(api, searchInside && term ? '/search?q=' + encodeURIComponent(term) : null, revision);
  const source = (currentCategory ? members.data || [] : books)
    .filter(book => (currentFolder === all || (book.folder_id || 'root') === currentFolder) && matchesReadingState(book, reading, recent[book.id]));
  const shown = sortedBooks(source, searchInside ? '' : query, sort, recent, lang);
  const visibleIds = new Set(source.map(b => b.id));
  const matches = (hits.data || []).filter(hit => visibleIds.has(hit.doc_id));
  const lead = !query && !choosing && sortedBooks(source.filter(b => matchesReadingState(b, 'inProgress', recent[b.id])), '', 'recent', recent, lang)[0];
  const SORTS = { recent:t('最近阅读', 'Recently read'), added:t('添加时间', 'Date added'), title:t('书名', 'Title'), progress:t('阅读进度', 'Reading progress') };
  const STATES = { allStates:t('全部状态', 'All reading states'), inProgress:t('正在读', 'Reading'), halfway:t('已读过半', 'Past halfway'), unread:t('未开始', 'Unread'), finished:t('已读完', 'Finished') };
  const fChoices = useMemo(() => folderChoices(folders, t), [folders, t]);
  const shownIds = new Set(shown.map(book => book.id));
  const selected = selection.filter(id => shownIds.has(id));
  const filterCount = Number(currentFolder !== all) + Number(reading !== 'allStates') + Number(searchInside);
  const activeFolder = folders.find(f => f.id === currentFolder);
  const close = () => setPanel(null);
  function finishSelection() { carried.current = []; setSelection([]); setChoosing(false); close(); }
  function organize(ids = []) {
    if (offline) return;
    setChoosing(true); setSelection(ids); setFullText(false); setFilters(false); setNotice(''); setError(''); close();
  }
  function toggle(id) { setSelection(ids => ids.includes(id) ? ids.filter(existing => existing !== id) : [...ids, id]); }
  const reload = () => setRevision(n => n + 1);
  async function mutate(path, method, body) {
    const result = await api(path, requestOptions(method, body));
    reload();
    return result;
  }
  async function action(operation) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    try { await operation(); }
    catch (e) { setError(e.message || String(e)); }
    finally { pending.current = false; setBusy(false); reload(); }
  }
  function drop(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault(); event.stopPropagation(); enterCount.current = 0; setDragged(false);
    const files = Array.from(event.dataTransfer.files);
    if (offline || !files.length) return;
    action(async () => {
      for (const file of files) {
        await api('/docs?name=' + encodeURIComponent(file.name), { method:'POST', headers:{ 'Content-Type':'application/octet-stream' }, body:file });
      }
      setNotice(t('已导入 ' + files.length + ' 本书', files.length + (files.length === 1 ? ' book imported' : ' books imported')));
    });
  }
  function clearFilters() { setReading('allStates'); setFolder(all); setCategory(all); setFullText(false); setQuery(''); }
  const bookCount = count => t(count + ' 本书', count + (count === 1 ? ' book' : ' books'));
  function place(target, ids) {
    if (pending.current || offline) return;
    const accepted = ids.filter(id => shownIds.has(id));
    if (!accepted.length) {
      document.querySelector('.lb-book-action')?.focus();
      return;
    }
    if (accepted.length > maxSelection) { setError(t('每次最多整理 256 本书', 'Select up to 256 books at a time.')); return; }
    const count = bookCount(accepted.length);
    action(async () => {
      if (target.kind === 'folder') {
        await api('/folders/books', requestOptions('PUT', { doc_ids:accepted, folder_id:target.id === 'root' ? null : target.id }));
        setNotice(t(count + '已移至「' + target.name + '」', 'Moved ' + count + ' to “' + target.name + '”.'));
      } else {
        await api('/collections/' + encodeURIComponent(target.id) + '/docs', requestOptions('POST', { doc_ids:accepted }));
        setNotice(t(count + '已归入「' + target.name + '」', count + (accepted.length === 1 ? ' is' : ' are') + ' in “' + target.name + '”.'));
      }
    });
  }
  const placement = { selected, carried, place, offline, locked:offline || busy };
  const create = kind => setPanel({ mode:'create', kind });
  const feedback = <>
    {notice && <p className="lb-saved" role="status"><CheckIcon size={16}/>{notice}</p>}
    {error && <p className="lb-shelf-error" role="alert">{error}</p>}
  </>;
  const loadError = library.error || folderData.error || categoryData.error || members.error;
  return <I18nProvider locale={lang}><ShelfTouch {...{ choosing, organize, placement, t }}><section className="lb-library" onDragEnterCapture={event => {
    if (!offline && event.dataTransfer.types.includes('Files')) { event.preventDefault(); enterCount.current++; setDragged(true); }
  }} onDragOverCapture={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = offline ? 'none' : 'copy'; } }}
    onDragLeaveCapture={event => { if (event.dataTransfer.types.includes('Files') && --enterCount.current <= 0) { enterCount.current = 0; setDragged(false); } }}
    onDropCapture={drop}>
    <header className="lb-shelf-heading">
      <div><h1>{choosing ? t('整理书架', 'Organize shelf') : t('我的书架', 'Bookshelf')}</h1>{library.data && <p>{choosing
        ? [activeFolder?.name, currentCategory?.name, bookCount(shown.length)].filter(Boolean).join(' · ') : bookCount(books.length)}</p>}</div>
      <div className="lb-heading-actions">
        <Button variant={choosing ? 'primary' : 'ghost'} disabled={offline && !choosing} onClick={() => choosing ? finishSelection() : organize()}
          icon={choosing ? <CheckIcon size={17}/> : <CheckSquareOffsetIcon size={18}/>}>{choosing ? t('完成', 'Done') : t('整理', 'Organize')}</Button>
        {!offline && !choosing && <LinkButton variant="primary" href={'/import?lang=' + encodeURIComponent(lang)} icon={<PlusIcon size={18}/>} >{t('导入书籍', 'Import books')}</LinkButton>}
      </div>
    </header>
    {dragged && <div className="lb-drop-message" role="status">{t('松开以导入书籍', 'Drop to import books')}</div>}
    {!choosing && feedback}
    {loadError && <p className="lb-shelf-error" role="alert">{loadError.message}
      <Button variant="ghost" onClick={reload}>{t('重试', 'Retry')}</Button></p>}
    {!library.data && !library.error && <p className="lb-muted" role="status">{t('正在打开书架…', 'Opening bookshelf…')}</p>}
    {!!books.length && !choosing && <>
      <div className="lb-shelf-toolbar">
        <div className="lb-shelf-search"><MagnifyingGlassIcon aria-hidden="true" size={18}/>
          <Input id="shelf-search" type="search" ref={search} aria-label={t('搜索书架', 'Search bookshelf')}
            placeholder={searchInside ? t('搜索书中内容', 'Search inside books') : t('搜索书名或作者', 'Search titles or authors')}
            value={query} onChange={e => setQuery(e.target.value)}/></div>
        <Button variant={filters ? 'secondary' : 'ghost'} className="lb-filter-button" aria-expanded={filters} aria-controls="shelf-filters"
          onClick={() => setFilters(!filters)} icon={<FunnelIcon size={17}/>}>
          {t('筛选', 'Filters')}{filterCount > 0 && <span className="lb-filter-count">{filterCount}</span>}</Button>
        <ShelfStyle {...{ t, layout, material, setLayout, setMaterial }}/>
      </div>
      {filters && <div id="shelf-filters" className="lb-shelf-filters">
        <Select label={t('排序', 'Sort by')} value={sort} onValueChange={setSort} items={SORTS}/>
        <Select label={t('阅读状态', 'Reading state')} value={reading} onValueChange={setReading} items={STATES}/>
        {!!folders.length && <Select label={t('文件夹', 'Folder')} value={currentFolder} onValueChange={setFolder}
          items={[{ value:all, label:t('所有文件夹', 'All folders') }, ...fChoices]} />}
        <Select label={t('搜索范围', 'Search in')} value={searchInside ? 'text' : 'titles'} disabled={offline || choosing}
          onValueChange={value => setFullText(value === 'text')} items={{ titles:t('书名和作者', 'Titles and authors'), text:t('书中内容', 'Book text') }}/>
        {filterCount > 0 && <Button variant="ghost" onClick={clearFilters}>{t('清除筛选', 'Clear filters')}</Button>}
      </div>}
    </>}
    {choosing ? <Organizer {...{ t, categories, placement, feedback, create }} folderOptions={fChoices} currentFolder={activeFolder}
      manage={() => setPanel({ mode:'manage' })} remove={() => setPanel({ mode:'delete', ids:selected })}
      allSelected={!!shown.length && selected.length === shown.length}
      selectAll={() => setSelection(selected.length === shown.length ? [] : shown.map(b => b.id))}/>
      : library.data && (!!books.length || !!categories.length || !!folders.length) && <ShelfIndex {...{ t, folders, categories, placement, create }}
        total={books.length} folder={currentFolder} category={currentCategory} chooseCategory={setCategory} chooseFolder={setFolder}/>}
    {lead && !searchInside && <a className="lb-resume" href={readerPath(lead.id, lang)} onClick={() => remember(lead.id)}>
      <span>{t('继续阅读', 'Continue reading')}</span><strong>{lead.title}</strong><span>{progressLabel(lead, recent[lead.id], t)}</span><CaretRightIcon size={15}/></a>}
    {library.data && (searchInside ? <div className="lb-search-hits">
      {hits.error && <p role="alert">{hits.error.message}</p>}
      {!term || !hits.data ? <p className="lb-muted">{term ? t('正在搜索…', 'Searching…') : t('输入文字，搜索书中内容', 'Enter text to search inside your books.')}</p>
        : !matches.length ? <Empty size="sm" title={t('没有找到匹配的原文', 'No matching passages')}/>
        : <ul>{matches.map((hit, i) => <li key={hit.doc_id + '-' + i}><a href={readerPath(hit.doc_id, lang, hit.locator)} onClick={() => remember(hit.doc_id)}>
          <strong>{hit.title}</strong><span>{hit.quote}</span></a></li>)}</ul>}
    </div> : currentCategory && !members.data ? !members.error && <p className="lb-muted" role="status">{t('正在打开分类…', 'Opening category…')}</p>
      : shown.length ? <BookDisplay books={shown} selection={selected} {...{ t, lang, choosing, layout, material, recent, toggle, remember, placement }} hold={id => organize([id])}
      onDetails={book => setPanel({ mode:'detail', book })}/>
      : !books.length ? <Empty className="lb-shelf-empty" icon={<img src="/logo.png" width="96" height="96" alt=""/>}
        title={t('书架还是空的', 'Your bookshelf is empty')} description={t('导入一本自己的书，或从馆藏样书开始。', 'Import a book of your own or start with the sample collection.')}
        contents={<Button onClick={() => action(() => api('/samples', { method:'POST' }))} disabled={busy || offline}>{t('添加样书', 'Add sample books')}</Button>}/>
      : <Empty className="lb-shelf-empty" size="sm" icon={<BooksIcon size={32}/>} title={t('这里暂时没有书', 'No books here')}
        contents={<Button onClick={clearFilters}>{t('查看全部书籍', 'Show all books')}</Button>}/>)}
    <CatalogDialogs {...{ panel, close, api, lang, t, folders, categories, currentFolder, mutate, revision, remember, offline }}
      organizeBook={id => organize([id])}
      complete={finishSelection} />
  </section></ShelfTouch></I18nProvider>;
}
