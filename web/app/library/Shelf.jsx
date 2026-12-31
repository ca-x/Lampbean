import React, { lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, LinkButton } from '@cloudflare/kumo/components/button';
import { Empty } from '@cloudflare/kumo/components/empty';
import { Input } from '@cloudflare/kumo/components/input';
import { Select } from '@cloudflare/kumo/components/select';
import { Toggle } from '@cloudflare/kumo/primitives/toggle';
import { ToggleGroup } from '@cloudflare/kumo/primitives/toggle-group';
import { I18nProvider } from 'react-aria-components/I18nProvider';
import BookshelfIcon from 'kubai-icons-react/line/icons/bookshelf';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import CheckIcon from 'kubai-icons-react/line/icons/check';
import CheckboxIcon from 'kubai-icons-react/line/icons/checkbox';
import CloudIcon from 'kubai-icons-react/line/icons/cloud';
import FilterIcon from 'kubai-icons-react/line/icons/filter';
import ListIcon from 'kubai-icons-react/line/icons/list';
import SearchIcon from 'kubai-icons-react/line/icons/search';
import PlusIcon from 'kubai-icons-react/line/icons/plus';
import LayoutGridIcon from 'kubai-icons-react/line/icons/layout-grid';
import XIcon from 'kubai-icons-react/line/icons/x';
import { Glyph } from '../Glyph.jsx';
import { materials, matchesReadingState, readingSummary, readerPath, shelfDepths, shelfBackboards, resolveShelfBackboard, sortedBooks } from '../../../client/web/src/model.ts';
import BookDisplay, { BookCover, finishes, progressLabel } from './BookDisplay.jsx';
import CatalogDialogs from './CatalogDialogs.jsx';
import { folderContents, FolderExit, Organizer, ShelfFolders, ShelfIndex } from './ShelfIndex.jsx';
import ShelfSearch, { SearchScope } from './ShelfSearch.jsx';
import ShelfTouch from './ShelfTouch.jsx';
import { folderChoices, maxSelection, requestOptions, useResource } from './catalog.js';
import { watchLibrary } from '../libraryEvents.js';
import { uploadBook } from '../bookUpload.js';
import { usePreference } from './preferences.js';
import './shelf.css';

const all = 'all';
const noRows = [];
const RemoteShelf = lazy(() => import('./RemoteShelf.jsx'));

function ShelfLayout({ layout, setLayout, t }) {
  return <ToggleGroup className="lb-layout-choice" aria-label={t('书架布局', 'Shelf layout')} value={[layout]}
    onValueChange={([next]) => { if (next) setLayout(next); }}>
    {[[ 'grid', t('层板书架', 'Grid'), BookshelfIcon ], [ 'gallery', t('纯封面', 'Covers'), LayoutGridIcon ], [ 'list', t('列表', 'List'), ListIcon ]].map(([value, label, Icon]) =>
      <Toggle key={value} value={value} render={<Button variant="ghost" shape="square" />}
        aria-label={label} title={label}><Glyph as={Icon} size={18}/></Toggle>
    )}
  </ToggleGroup>;
}

export default function Shelf({ api, user, lang, t, offline:cachedMode = false }) {
  const [revision, setRevision] = useState(0);
  const library = useResource(api, '/docs', revision), folderData = useResource(api, '/folders', revision);
  const categoryData = useResource(api, '/collections', revision);
  const books = library.data || noRows, folders = folderData.data || noRows, categories = categoryData.data || noRows;
  const [folder, setFolder] = useState(all), [category, setCategory] = useState(all);
  const [query, setQuery] = useState(''), [fullText, setFullText] = useState(false);
  const [format, setFormat] = useState(all);
  const [reading, setReading] = useState('allStates'), [filters, setFilters] = useState(false);
  const [material] = usePreference('material', materials);
  const [tiers] = usePreference('shelf-tiers', shelfDepths);
  const [backboard] = usePreference('shelf-backboard', shelfBackboards, value => resolveShelfBackboard(value, material));
  const [layout, setLayout] = usePreference('layout', ['grid', 'gallery', 'list']);
  const [sort, setSort] = usePreference('sort', ['recent', 'added', 'title', 'progress']);
  const [choosing, setChoosing] = useState(false), [selection, setSelection] = useState([]);
  const [panel, setPanel] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [emptyFolders, setEmptyFolders] = useState([]);
  const [busy, setBusy] = useState(false), pending = useRef(false);
  const [dragged, setDragged] = useState(false), enterCount = useRef(0);
  const carried = useRef([]);
  const [connected, setConnected] = useState(navigator.onLine);
  const search = useRef(null);
  const offline = cachedMode || !connected;
  const sources = useResource(api, offline ? null : '/remote/sources', revision);
  const cloudCount = sources.data?.reduce((total, source) => total + (source.undownloaded_count || 0), 0) || 0;
  const [params] = useSearchParams();
  const inCloud = params.get('shelf') === 'remote';
  const online = params.get('online') === 'zlibrary';
  const shelfParams = new URLSearchParams(params);
  shelfParams.delete('shelf');
  shelfParams.delete('online');
  const shelfHref = '/' + (shelfParams.size ? '?' + shelfParams : '');
  const remoteParams = new URLSearchParams(shelfParams);
  remoteParams.set('shelf', 'remote');
  const remoteHref = '/?' + remoteParams;
  // Origins already isolate Web Storage. Include the account so separate readers' history never mixes.
  const recentKey = 'lampbean.recent.' + location.origin + '.' + user.id;
  const [recent, setRecent] = useState(() => {
    try { return JSON.parse(localStorage.getItem(recentKey)) || {}; } catch { return {}; }
  });
  const resumeKey = 'lampbean.resume.hidden.' + user.id;
  const [dismissed, setDismissed] = useState(() => {
    try {
      const ids = JSON.parse(sessionStorage.getItem(resumeKey) || '[]');
      return new Set(Array.isArray(ids) ? ids : []);
    } catch { return new Set(); }
  });
  function dismissResume(id) {
    const next = new Set(dismissed).add(id);
    setDismissed(next);
    try { sessionStorage.setItem(resumeKey, JSON.stringify([...next])); } catch {}
  }
  function remember(id) {
    const updated = { ...recent, [id]:Date.now() };
    setRecent(updated);
    try { localStorage.setItem(recentKey, JSON.stringify(updated)); } catch { /* Reading works without browser storage. */ }
  }
  useEffect(() => {
    const online = () => { setConnected(navigator.onLine); if (navigator.onLine) setRevision(n => n + 1); };
    const back = event => { if (event.persisted) setRevision(n => n + 1); };
    const focusSearch = event => {
      if (!search.current || event.defaultPrevented || event.isComposing || event.altKey || document.querySelector('[role="dialog"],dialog[open]')) return;
      const command = event.ctrlKey || event.metaKey;
      const slash = !command && event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable]');
      if (slash || (command && event.key.toLowerCase() === 'f')) {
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
    if (offline) return;
    return watchLibrary(events => {
      if (['doc.ready', 'reading.progress', 'sync.changed', 'remote.changed', 'refresh'].some(name => events.has(name))) {
        setRevision(value => value + 1);
      }
    });
  }, [offline, user.id]);
  const currentFolder = folder === 'root' || folders.some(f => f.id === folder) ? folder : all;
  const currentCategory = categories.find(c => c.id === category);
  const members = useResource(api, currentCategory && '/collections/' + encodeURIComponent(currentCategory.id) + '/docs', revision);
  const searchInside = fullText && !offline && !choosing;
  const term = query.trim();
  const formatCounts = useMemo(() => {
    const counts = new Map();
    for (const {format} of books) counts.set(format, (counts.get(format) || 0) + 1);
    return [...counts].sort(([a],[b]) => a.localeCompare(b));
  }, [books]);
  const visibleIds = useMemo(() => {
    const ids = currentCategory && new Set((members.data || noRows).map(book => book.id));
    return new Set(books.filter(book => (!ids || ids.has(book.id)) && (currentFolder === all || (book.folder_id || 'root') === currentFolder)
      && (format === all || book.format === format) && matchesReadingState(book, reading, recent[book.id])).map(book => book.id));
  }, [books, members.data, currentCategory, currentFolder, format, reading, recent]);
  const titles = useMemo(() => sortedBooks(books, term, sort, recent, lang), [books, term, sort, recent, lang]);
  const shown = useMemo(() => titles.filter(book => visibleIds.has(book.id)), [titles, visibleIds]);
  const {lead, count:readingCount} = useMemo(() => term || choosing || searchInside ? {} : readingSummary(shown, recent, lang),
    [shown, term, choosing, searchInside, recent, lang]);
  function submitSearch(event) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !term || searchInside || choosing || shown.length !== 1) return;
    event.preventDefault();
    remember(shown[0].id);
    location.assign(readerPath(shown[0].id, lang));
  }
  const SORTS = { recent:t('最近阅读', 'Recently read'), added:t('添加时间', 'Date added'), title:t('书名', 'Title'), progress:t('阅读进度', 'Reading progress') };
  const STATES = { allStates:t('全部状态', 'All reading states'), readLater:t('待读', 'Read later'), inProgress:t('正在读', 'Reading'), halfway:t('已读过半', 'Past halfway'), unread:t('未开始', 'Unread'), finished:t('已读完', 'Finished') };
  const fChoices = useMemo(() => folderChoices(folders, t), [folders, t]);
  const shownIds = new Set(shown.map(book => book.id));
  const selected = selection.filter(id => shownIds.has(id));
  const byId = useMemo(() => new Map(books.map(book => [book.id,book])), [books]);
  const allListed = selected.length > 0 && selected.every(id => byId.get(id).read_later);
  const activeFolder = folders.find(f => f.id === currentFolder);
  const contents = useMemo(() => folderContents(folders, books), [folders, books]);
  const children = useMemo(() => folders.filter(f => (f.parent_id || 'root') === (activeFolder?.id || 'root')), [folders, activeFolder]);
  const folderCards = !choosing && !term && !currentCategory && reading === 'allStates' && format === all && !searchInside
    && (currentFolder !== all || !books.length) && children.length > 0;
  const scope = [
    activeFolder ? t('文件夹「' + activeFolder.name + '」', 'Folder “' + activeFolder.name + '”') : currentFolder === 'root' ? t('书架根目录', 'Shelf root') : '',
    currentCategory && t('分类「' + currentCategory.name + '」', 'Category “' + currentCategory.name + '”'),
    format !== all && format.toUpperCase(),
    reading !== 'allStates' && STATES[reading],
  ].filter(Boolean);
  const filterCount = scope.length + Number(searchInside);
  function clearScope() {
    setFolder(all);
    setCategory(all);
    setReading('allStates');
    setFormat(all);
  }
  const close = () => {
    if (panel) setPanel(null);
    else if (emptyFolders.length) setEmptyFolders(queue => queue.slice(1));
  };
  const shownPanel = panel || (emptyFolders.length ? {mode:'emptyFolder', folder:emptyFolders[0]} : null);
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
  function updateReadingList() {
    action(async () => {
      await api('/reading-list/books',requestOptions('PUT',{doc_ids:selected,read_later:!allListed}));
      finishSelection();
      setNotice(allListed ? t('已移出待读','Removed from reading list') : t('已加入待读','Added to reading list'));
    });
  }
  const [intake,setIntake] = useState(null);
  async function importFiles(files) {
    if (!files.length || pending.current) return;
    await action(async () => {
      for (const [index,file] of files.entries()) {
        const controller = new AbortController();
        const update = (label, canCancel) => setIntake({message:file.name + ' · ' + label, cancel:canCancel ? () => controller.abort() : null});
        const stages = {checking:t('校验文件','Checking file'),uploading:t('上传中','Uploading'),reconnecting:t('正在重新连接','Reconnecting')};
        try {
          await uploadBook(api,file,{owner:user.id,signal:controller.signal,
            progress(stage,done,total){update(stages[stage] + ' ' + Math.floor(done / total * 100) + '%',true);},
            finishing(){update(t('正在解析','Importing'),false);}
          });
        } catch (error) {
          setIntake({retry:() => importFiles(files.slice(index)),message:file.name});
          if (!controller.signal.aborted) throw error;
          setNotice(t('已取消上传','Upload cancelled'));return;
        }
        reload();
      }
      setIntake(null);
      setNotice(t('已导入 ' + files.length + ' 本书', files.length + (files.length === 1 ? ' book imported' : ' books imported')));
    });
  }
  function drop(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault(); event.stopPropagation(); enterCount.current = 0; setDragged(false);
    if (!offline) void importFiles(Array.from(event.dataTransfer.files));
  }
  function clearFilters() { clearScope(); setFullText(false); setQuery(''); }
  const bookCount = count => t(count + ' 本书', count + (count === 1 ? ' book' : ' books'));
  function groupBooks(anchor, ids) {
    if (!anchor || !ids.length || ids.includes(anchor.id) || ids.length >= maxSelection) return;
    const others = ids.map(id => byId.get(id)).filter(Boolean);
    if (others.length === ids.length) setPanel({mode:'group', anchor, others});
  }
  function grouped(result) {
    clearFilters(); setFolder(result.folder.id); finishSelection();
    setEmptyFolders(result.empty_folders || []);
    setNotice(t('已创建「' + result.folder.name + '」', 'Created “' + result.folder.name + '”.'));
  }
  function place(target, ids) {
    if (pending.current || offline) return;
    const accepted = ids.filter(id => shownIds.has(id));
    if (!accepted.length) {
      document.querySelector('.lb-book-action')?.focus();
      return;
    }
    if (accepted.length > maxSelection) { setError(t('每次最多整理 256 本书', 'Select up to 256 books at a time.')); return; }
    if (target.kind === 'book') { groupBooks(target.book, accepted); return; }
    const count = bookCount(accepted.length);
    action(async () => {
      if (target.kind !== 'category') {
        const moved = await api('/folders/books?report_empty=true', requestOptions('PUT', { doc_ids:accepted, folder_id:target.id === 'root' ? null : target.id }));
        setEmptyFolders(moved?.empty_folders || []);
        setNotice(t(count + '已移至「' + target.name + '」', 'Moved ' + count + ' to “' + target.name + '”.'));
      } else {
        await api('/collections/' + encodeURIComponent(target.id) + '/docs', requestOptions('POST', { doc_ids:accepted }));
        setNotice(t(count + '已归入「' + target.name + '」', count + (accepted.length === 1 ? ' is' : ' are') + ' in “' + target.name + '”.'));
      }
    });
  }
  const placement = { selected, carried, place, byId, offline, locked:offline || busy };
  const create = kind => setPanel({ mode:'create', kind });
  const feedback = <>
    {intake && <div role="status">{intake.message} {intake.cancel && <Button onClick={intake.cancel}>{t('取消','Cancel')}</Button>} {intake.retry && <Button onClick={intake.retry}>{t('重试','Retry')}</Button>}</div>}
    {notice && <p className="lb-saved" role="status"><Glyph as={CheckIcon} size={16}/>{notice}</p>}
    {error && <p className="lb-shelf-error" role="alert">{error}</p>}
  </>;
  const loadError = library.error || folderData.error || categoryData.error || members.error;
  if (inCloud) return <RemoteShelf {...{api, t, lang, offline, revision, sources, folderData, currentFolder,
    byId, remember, recent, shelfHref, remoteHref, online, layout, material, reload}} tiers={Number(tiers) || 0} inputRef={search}
    backboard={backboard}
    layoutChoice={<ShelfLayout {...{ t, layout, setLayout }}/>} />;
  return <I18nProvider locale={lang}><ShelfTouch {...{ choosing, organize, placement, t }}><section className="lb-library" style={{'--folder-board':'url("' + finishes[material] + '")'}} onDragEnterCapture={event => {
    if (!offline && event.dataTransfer.types.includes('Files')) { event.preventDefault(); enterCount.current++; setDragged(true); }
  }} onDragOverCapture={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = offline ? 'none' : 'copy'; } }}
    onDragLeaveCapture={event => { if (event.dataTransfer.types.includes('Files') && --enterCount.current <= 0) { enterCount.current = 0; setDragged(false); } }}
    onDropCapture={drop}>
    <header className="lb-shelf-heading">
      <div><h1>{choosing ? t('整理书架', 'Organize shelf') : t('我的书架', 'Bookshelf')}</h1>{library.data && <p>{choosing
        ? [activeFolder?.name, currentCategory?.name, bookCount(shown.length)].filter(Boolean).join(' · ') : bookCount(books.length)}</p>}
        {!choosing && !offline && <Link className="lb-remote-entry" to={remoteHref} preventScrollReset>
          <Glyph as={CloudIcon} size={17}/>{t('远程书架', 'Remote shelves')}
          {cloudCount > 0 && <span className="lb-remote-count">{t(cloudCount + ' 本待下载', cloudCount + ' to download')}</span>}
          <Glyph as={ChevronRightIcon} size={13}/>
        </Link>}
      </div>
      <div className="lb-heading-actions">
        <Button variant={choosing ? 'primary' : 'ghost'} disabled={offline && !choosing} onClick={() => choosing ? finishSelection() : organize()}
          className={choosing ? undefined : 'lb-manage-trigger'} aria-label={choosing ? t('完成', 'Done') : t('整理', 'Organize')}
          icon={choosing ? <Glyph as={CheckIcon} size={17}/> : <Glyph as={CheckboxIcon} size={18}/>}>
          <span className="lb-manage-label">{choosing ? t('完成', 'Done') : t('整理', 'Organize')}</span></Button>
        {!offline && !choosing && <LinkButton variant="primary" href={'/import?lang=' + encodeURIComponent(lang)} icon={<Glyph as={PlusIcon} size={18}/>}
          aria-label={t('导入书籍', 'Import books')}><span>{t('导入', 'Import')}<span className="lb-import-suffix">{t('书籍', ' books')}</span></span></LinkButton>}
      </div>
    </header>
    {dragged && <div className="lb-drop-message" role="status">{t('松开以导入书籍', 'Drop to import books')}</div>}
    {!choosing && feedback}
    {loadError && <p className="lb-shelf-error" role="alert">
      {offline && members.error ? <>
        {t('此设备尚未缓存这个分类。', 'This category has not been cached on this device.')}
        <Button variant="ghost" onClick={clearScope}>{t('查看已缓存的书架', 'Browse cached shelf')}</Button>
      </> : <>{loadError.message}<Button variant="ghost" onClick={reload}>{t('重试', 'Retry')}</Button></>}
    </p>}
    {!library.data && !library.error && <p className="lb-muted" role="status">{t('正在打开书架…', 'Opening bookshelf…')}</p>}
    {!!books.length && !choosing && <>
      <div className="lb-shelf-toolbar">
        <div className="lb-shelf-search"><Glyph as={SearchIcon} size={18}/>
          <Input id="shelf-search" type="search" ref={search} aria-label={t('搜索书架', 'Search bookshelf')}
            placeholder={searchInside ? t('搜索书名和书中内容', 'Search titles and passages') : t('搜索书名或作者', 'Search titles or authors')}
            value={query} onKeyDown={submitSearch} aria-keyshortcuts="Control+f Meta+f /" onChange={e => setQuery(e.target.value)}/></div>
        <Button variant={filters ? 'secondary' : 'ghost'} className="lb-filter-button" aria-expanded={filters} aria-controls="shelf-filters"
          aria-label={t('筛选', 'Filters') + (filterCount ? ' ' + filterCount : '')}
          title={t('筛选', 'Filters')}
          onClick={() => setFilters(!filters)} icon={<Glyph as={FilterIcon} size={17}/>}>
          <span className="lb-filter-label">{t('筛选', 'Filters')}</span>{filterCount > 0 && <span className="lb-filter-count">{filterCount}</span>}</Button>
        {!term && !searchInside && (reading === 'inProgress' || (reading === 'allStates' && readingCount > 0)) &&
          <Button variant={reading === 'inProgress' ? 'primary' : 'secondary'} className="lb-reading-filter"
            aria-pressed={reading === 'inProgress'} onClick={() => setReading(reading === 'inProgress' ? 'allStates' : 'inProgress')}>
            <span>{STATES.inProgress} · {readingCount}</span>
          </Button>}
        {!searchInside && <ShelfLayout {...{ t, layout, setLayout }}/>}
      </div>
      {filters && <div id="shelf-filters" className="lb-shelf-filters">
        <Select label={t('排序', 'Sort by')} value={sort} onValueChange={setSort} items={SORTS}/>
        <Select label={t('格式', 'Format')} value={format} onValueChange={setFormat}
          items={{[all]:t('全部格式', 'All formats'), ...Object.fromEntries(formatCounts.map(([name,n])=>[name, name.toUpperCase()+' · '+n]))}}/>
        <Select label={t('阅读状态', 'Reading state')} value={reading} onValueChange={setReading} items={STATES}/>
        {!!folders.length && <Select label={t('文件夹', 'Folder')} value={currentFolder} onValueChange={setFolder}
          items={[{ value:all, label:t('所有文件夹', 'All folders') }, ...fChoices]} />}
        <Select label={t('搜索范围', 'Search in')} value={searchInside ? 'text' : 'titles'} disabled={offline || choosing}
          onValueChange={value => setFullText(value === 'text')} items={{ titles:t('书名和作者', 'Titles and authors'), text:t('书名与全文', 'Titles and full text') }}/>
        {filterCount > 0 && <Button variant="ghost" onClick={clearFilters}>{t('清除筛选', 'Clear filters')}</Button>}
      </div>}
    </>}
    {lead && !shownPanel && !dragged && !dismissed.has(lead.id) && <aside className="lb-resume"
      aria-label={t('继续阅读', 'Continue reading')} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); dismissResume(lead.id); search.current?.focus({preventScroll:true}); }
      }}>
      <a className="lb-resume-link" href={readerPath(lead.id, lang)} onClick={() => remember(lead.id)}>
        <BookCover book={lead}/>
        <span className="lb-resume-copy"><span>{t('继续阅读', 'Continue reading')}</span><strong>{lead.title}</strong>
          <span>{lead.format.toUpperCase()} · {progressLabel(lead, recent[lead.id], t)}</span>
          <progress value={lead.percent} max="100" aria-label={t('阅读进度', 'Reading progress')}/></span>
        <Glyph as={ChevronRightIcon} size={16}/>
      </a>
      <Button variant="ghost" shape="square" className="lb-resume-close"
        aria-label={t('关闭继续阅读提示', 'Dismiss continue reading')} onClick={() => {
          dismissResume(lead.id);
          search.current?.focus({preventScroll:true});
        }}><Glyph as={XIcon} size={18}/></Button>
    </aside>}
    {choosing ? <Organizer {...{ t, categories, placement, feedback, create, allListed, updateReadingList }} folderOptions={fChoices} currentFolder={activeFolder}
      manage={() => setPanel({ mode:'manage' })} remove={() => setPanel({ mode:'delete', ids:selected })}
      groupSelected={() => groupBooks(byId.get(selected[0]), selected.slice(1))}
      allSelected={!!shown.length && selected.length === shown.length}
      selectAll={() => setSelection(selected.length === shown.length ? [] : shown.map(b => b.id))}/>
      : library.data && (!!books.length || !!categories.length || !!folders.length) && <ShelfIndex {...{ t, folders, categories, placement, create, children, folderCards, contents }}
        hasBooks={shown.length > 0} total={books.length} folder={currentFolder} category={currentCategory} chooseCategory={setCategory} chooseFolder={setFolder}/>}
    {activeFolder && <FolderExit folder={activeFolder} {...{folders, t, placement, choosing}} chooseFolder={setFolder}/>}
    {offline && (filters || fullText) && <p className="lb-muted" role="status">{t('离线时可搜索已缓存的书名和作者。', 'Offline search covers cached titles and authors.')}</p>}
    {!choosing && !searchInside && term && (!currentCategory || !!members.data) && <SearchScope {...{scope, t}} hiddenCount={titles.length - shown.length} clear={clearScope}/>}
    {library.data && (searchInside ? <ShelfSearch key={JSON.stringify([term, revision])} query={term} titleBooks={titles}
      scopeLoading={currentCategory && !members.data && !members.error} clear={clearScope} {...{ api, byId, visibleIds, scope, t, lang, remember }}/>
      : currentCategory && !members.data ? !members.error && <p className="lb-muted" role="status">{t('正在打开分类…', 'Opening category…')}</p>
      : shown.length ? <BookDisplay key={JSON.stringify([currentFolder, currentCategory?.id, term, reading, sort, layout, tiers])}
        tiers={Number(tiers) || 0} backboard={backboard} books={shown} selection={selected} {...{ t, lang, choosing, layout, material, recent, toggle, remember, placement }} hold={id => organize([id])}
      onDetails={book => setPanel({ mode:'detail', book })}/>
      : folderCards ? null : !books.length && currentFolder === all ? <Empty className="lb-shelf-empty" icon={<img src="/logo.png" width="96" height="96" alt=""/>}
        title={t('书架还是空的', 'Your bookshelf is empty')} description={t('导入你的第一本书，即可开始阅读。', 'Import your first book to start reading.')}/>
      : <Empty className="lb-shelf-empty" size="sm" icon={<Glyph as={BookshelfIcon} size={32}/>} title={term
        ? scope.length ? t('当前范围内暂无匹配', 'No matches in this scope') : t('没有找到匹配书籍', 'No matching books')
        : t('这里暂时没有书', 'No books here')}
        contents={(!term || !scope.length) && <Button onClick={clearFilters}>{t('查看全部书籍', 'Show all books')}</Button>}/>)}
    {folderCards && <ShelfFolders {...{children, contents, layout, placement, t}} chooseFolder={setFolder}/>}
    <CatalogDialogs panel={shownPanel} {...{ close, api, lang, t, folders, categories, currentFolder, mutate, revision, remember, offline, grouped }}
      deletedEmpty={deleted => { if (currentFolder === deleted.id) setFolder(deleted.parent_id || 'root'); close(); reload(); }}
      organizeBook={id => organize([id])}
      complete={finishSelection} />
  </section></ShelfTouch></I18nProvider>;
}
