import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@cloudflare/kumo/components/button';
import { Empty } from '@cloudflare/kumo/components/empty';
import { Input } from '@cloudflare/kumo/components/input';
import ChevronLeftIcon from 'kubai-icons-react/line/icons/chevron-left';
import CloudIcon from 'kubai-icons-react/line/icons/cloud';
import SearchIcon from 'kubai-icons-react/line/icons/search';
import { Glyph } from '../Glyph.jsx';
import { downloadRequestId, readerPath } from '../../../client/web/src/model.ts';
import { Choice, Feedback, Modal, useAction } from '../pages/PageParts.jsx';
import BookDisplay from './BookDisplay.jsx';
import { folderChoices, requestOptions, useResource } from './catalog.js';
import ZLibrarySearch from './ZLibrarySearch.jsx';

const allSources = 'all';

function DownloadBook({ api, book, close, offline, folderData, currentFolder, byId, remember, lang, t, reload }) {
  const action = useAction();
  const redownload = Boolean(book.doc_id);
  const [chosenFolder, setChosenFolder] = useState(null);
  const initialFolder = redownload ? byId.get(book.doc_id)?.folder_id || 'root' : currentFolder === 'all' ? 'root' : currentFolder;
  const folder = chosenFolder ?? initialFolder;
  const request = useRef(null);
  const choices = folderChoices(folderData.data || [], t);
  const valid = choices.some(choice => choice.value === folder);
  function submit(event) {
    event.preventDefault();
    if (!valid || offline || !folderData.data) return;
    if (request.current?.folder !== folder) request.current = { folder, id:downloadRequestId() };
    void action.run(async () => {
      const remoteId = book.remoteId ?? (await api('/remote/zlibrary/sources/' + encodeURIComponent(book.source_id) + '/books',
        requestOptions('POST', { reference:book.reference }))).id;
      const doc = await api('/remote/books/' + encodeURIComponent(remoteId) + '/download', requestOptions('POST', {
        folder_id:folder === 'root' ? null : folder, redownload, request_id:request.current.id,
      }));
      remember(doc.id);
      // Let the existing service worker update its private shelf snapshot with the new document.
      await api('/docs', {signal:AbortSignal.timeout(3000)}).catch(() => {});
      location.assign(readerPath(doc.id, lang));
    });
  }
  return <Modal open close={close} busy={action.busy}
    title={redownload ? t('重新下载书籍', 'Download book again') : t('下载书籍', 'Download book')}>
    <form className="lb-form" onSubmit={submit}>
      <div className="lb-remote-file"><strong>{book.title}</strong><small>{book.source_name} · {book.reference ? book.format.toUpperCase() : book.path}</small></div>
      <Choice label={t('保存到文件夹', 'Save to folder')} value={valid ? folder : null} options={choices} onChange={setChosenFolder}
        disabled={action.busy || offline || !folderData.data}/>
      {redownload && <p className="lb-subtle">{t('如果文件未更改，将继续使用书库中的副本并保留笔记。',
        'If the file is unchanged, Lampbean will reuse your library copy and keep its notes.')}</p>}
      {offline && <p className="lb-subtle" role="status">{t('联网后可下载。', 'Connect to download.')}</p>}
      <Feedback error={action.error || folderData.error?.message} retry={folderData.error && reload} t={t}/>
      <div className="lb-actions">
        <Button type="button" variant="secondary" disabled={action.busy} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" disabled={action.busy || offline || !valid || !folderData.data}>
          {action.busy ? t('正在下载…', 'Downloading…') : redownload ? t('重新下载并阅读', 'Download again and read') : t('下载并阅读', 'Download and read')}
        </Button>
      </div>
    </form>
  </Modal>;
}

export default function RemoteShelf({ api, t, lang, offline, revision, sources, folderData, currentFolder, byId,
  remember, recent, shelfHref, remoteHref, online, layout, material, tiers, backboard, layoutChoice, inputRef, reload }) {
  const [source, setSource] = useState(allSources), [query, setQuery] = useState(''), [selected, setSelected] = useState(null);
  const cloud = useResource(api, offline ? null : '/remote/books', revision);
  const heading = useRef(null), bookTrigger = useRef(null);
  useEffect(() => { heading.current?.focus({preventScroll:true}); }, [online]);
  function openBook(book, trigger) {
    bookTrigger.current = trigger;
    setSelected(book);
  }
  function closeBook() {
    setSelected(null);
    requestAnimationFrame(() => (bookTrigger.current?.isConnected ? bookTrigger.current : heading.current)?.focus({preventScroll:true}));
  }
  const options = useMemo(() => {
    const names = new Map((sources.data || []).filter(row => row.enabled).map(row => [row.id, row.name]));
    for (const book of cloud.data || []) if (!names.has(book.source_id)) names.set(book.source_id, book.source_name);
    return Array.from(names, ([value, label]) => ({value, label})).sort((a, b) => a.label.localeCompare(b.label, lang));
  }, [sources.data, cloud.data, lang]);
  const activeSource = options.some(option => option.value === source) ? source : allSources;
  const shown = useMemo(() => {
    const term = query.trim().toLocaleLowerCase(lang);
    return (cloud.data || []).filter(book => (activeSource === allSources || book.source_id === activeSource)
      && [book.title, book.path, book.format].some(value => value.toLocaleLowerCase(lang).includes(term)))
      .map(book => ({
        ...byId.get(book.doc_id), ...book,
        id:'remote:' + book.id, remoteId:book.id,
      }))
      .sort((a, b) => a.title.localeCompare(b.title, lang) || a.path.localeCompare(b.path, lang));
  }, [activeSource, cloud.data, lang, byId, query]);
  const hasSources = options.length > 0;
  const catalogs = (sources.data || []).filter(row => row.provider === 'zlibrary' && row.enabled);
  return <section className="lb-library" aria-labelledby="remote-shelf-title">
    <header className="lb-remote-header">
      <Link className="lb-remote-entry lb-remote-back" to={online ? remoteHref : shelfHref} preventScrollReset>
        <Glyph as={ChevronLeftIcon} size={15}/>{online ? t('远程书架', 'Remote shelves') : t('我的书架', 'Bookshelf')}
      </Link>
      <div className="lb-shelf-heading">
        <h1 tabIndex={-1} ref={heading} id="remote-shelf-title">{online ? t('在线找书', 'Find books online') : t('远程书架', 'Remote shelves')}</h1>
        <div className="lb-heading-actions lb-remote-nav">
          {!offline && !online && catalogs.length > 0 && <Link to={remoteHref + '&online=zlibrary'}>{t('在线找书', 'Find books online')}</Link>}
          <Link to="/settings#download-history">{t('下载记录', 'Download history')}</Link>
          <Link to="/settings#plugins">{t('管理书架', 'Manage shelves')}</Link>
        </div>
      </div>
    </header>
    {offline ? <p className="lb-muted">{t('联网后可浏览远程书架。', 'Connect to browse remote shelves.')}</p> : online ? <>
      <Feedback error={sources.error?.message} retry={sources.error && reload} t={t}/>
      {sources.data ? <ZLibrarySearch {...{api, t, inputRef, openBook}} sources={catalogs} entries={cloud.data || []}/>
        : !sources.error && <p className="lb-muted" role="status">{t('正在加载书源…', 'Loading book sources…')}</p>}
    </> : <>
      <Feedback error={cloud.error?.message || sources.error?.message} retry={(cloud.error || sources.error) && reload} t={t}/>
      {!cloud.data && !cloud.error && <p className="lb-muted" role="status">{t('正在加载远程书架…', 'Loading remote shelves…')}</p>}
      {hasSources && <div className="lb-shelf-toolbar lb-remote-toolbar">
        <Choice label={t('来源', 'Source')} hideLabel options={[{ value:allSources, label:t('所有来源', 'All sources') }, ...options]}
          value={activeSource} onChange={setSource}/>
        <div className="lb-shelf-search"><Glyph as={SearchIcon} size={18}/>
          <Input ref={inputRef} type="search" aria-label={t('搜索远程书架', 'Search remote shelves')}
            placeholder={t('搜索书名或文件名', 'Search titles or filenames')} value={query} onChange={event => setQuery(event.target.value)}/>
        </div>
        {layoutChoice}
      </div>}
      {shown.length > 0 ? <BookDisplay key={JSON.stringify([activeSource, query, layout, tiers])} books={shown} tiers={tiers} backboard={backboard} selection={[]} choosing={false} openRemote={openBook}
        {...{ t, lang, layout, material, remember, recent }} /> : cloud.data && <Empty size="sm" className="lb-shelf-empty" icon={<Glyph as={CloudIcon} size={28}/>}
        title={query.trim() ? t('没有找到匹配的书籍', 'No matching books') : hasSources ? t('没有找到书籍', 'No books found')
          : t('尚未连接远程书架', 'No remote shelves connected')}/>}
    </>}
    {selected && <DownloadBook book={selected} close={closeBook}
      {...{ api, offline, folderData, currentFolder, byId, remember, lang, t, reload }}/>}
  </section>;
}
