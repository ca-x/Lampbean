import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Dialog } from '@cloudflare/kumo/components/dialog';
import { Input } from '@cloudflare/kumo/components/input';
import { Select } from '@cloudflare/kumo/components/select';
import { Tabs } from '@cloudflare/kumo/components/tabs';
import CheckIcon from 'kubai-icons-react/line/icons/check';
import SearchIcon from 'kubai-icons-react/line/icons/search';
import TagIcon from 'kubai-icons-react/line/icons/tag';
import XIcon from 'kubai-icons-react/line/icons/x';
import { Glyph } from '../Glyph.jsx';
import { readerPath } from '../../../client/web/src/model.ts';
import { BookCover, FolderPreview } from './BookDisplay.jsx';
import { folderChoices, useResource } from './catalog.js';
import './chapter-contents.css';
import { DeviceSendBook, useDeviceSend } from './DeviceSend.jsx';

function FolderEditor({ folders, categories, kind, t, initialParent, apply, busy, creating, close }) {
  const [id, setId] = useState('new'), [name, setName] = useState('');
  const [parent, setParent] = useState(initialParent), [confirm, setConfirm] = useState(false);
  const isFolder = kind === 'folder';
  const rows = isFolder ? folders : categories;
  const selected = rows.find(row => row.id === id);
  const base = isFolder ? '/folders' : '/collections';
  const path = base + (selected ? '/' + encodeURIComponent(id) : '');
  const choices = isFolder ? folderChoices(folders, t).slice(1) : categories.map(row => ({ value:row.id, label:row.name }));
  function pick(value) {
    const row = rows.find(item => item.id === value);
    setId(value); setName(row?.name || ''); setParent(row?.parent_id || (row ? 'root' : initialParent)); setConfirm(false);
  }
  async function save(event) {
    event.preventDefault();
    if (!name.trim()) return;
    const body = { name:name.trim() };
    if (isFolder) body.parent_id = parent === 'root' ? null : parent;
    const saved = await apply(path, selected ? 'PATCH' : 'POST', body);
    if (saved) { if (creating) close(); else pick('new'); }
  }
  async function remove() {
    if (await apply(path, 'DELETE')) pick('new');
  }
  return <form className="lb-editor" onSubmit={save}>
    {!creating && <Select label={isFolder ? t('文件夹', 'Folder') : t('分类', 'Category')} value={id} onValueChange={pick}
      items={[{ value:'new', label:isFolder ? t('新建文件夹', 'New folder') : t('新建分类', 'New category') }, ...choices]} />}
    <Input label={t('名称', 'Name')} value={name} required maxLength={160} onChange={event => setName(event.target.value)} />
    {isFolder && folders.length > 0 && <Select label={t('上级文件夹', 'Parent folder')} value={parent} onValueChange={setParent}
      items={folderChoices(folders, t, selected?.id)} />}
    {confirm
      ? <div className="lb-confirm"><p>{isFolder ? t('删除后，书和下级文件夹将移至上一级。', 'Books and child folders will move up one level.') : t('删除后，书籍仍保留在书架上。', 'The books will stay on your shelf.')}</p>
        <div className="lb-dialog-actions"><Button type="button" disabled={busy} onClick={() => setConfirm(false)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={remove}>{t('确认删除', 'Confirm deletion')}</Button></div></div>
      : <div className="lb-dialog-actions">
        {selected && <Button type="button" variant="secondary-destructive" disabled={busy} onClick={() => setConfirm(true)}>{t('删除', 'Delete')}</Button>}
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>{selected ? t('保存更改', 'Save changes') : t('创建', 'Create')}</Button>
      </div>}
  </form>;
}

function ManageIndex({ folders, categories, currentFolder, t, apply, busy }) {
  const [kind, setKind] = useState('folder');
  return <>
    <Tabs variant="underline" value={kind} onValueChange={setKind}
      tabs={[{ value:'folder', label:t('文件夹', 'Folders') }, { value:'category', label:t('分类', 'Categories') }]} />
    <FolderEditor key={kind} {...{ folders, categories, kind, t, apply, busy }} initialParent={currentFolder === 'all' ? 'root' : currentFolder} />
  </>;
}

function Contents({ api, book, t, lang, remember }) {
  const [query, setQuery] = useState(''), [attempt, setAttempt] = useState(0);
  const path = '/docs/' + encodeURIComponent(book.id);
  const toc = useResource(api, path + '/toc', attempt);
  const progress = useResource(api, path + '/progress', attempt);
  const valid = (toc.data || []).map((entry, order) => ({ ...entry, order }))
    .filter(entry => Number.isInteger(entry.index) && entry.index >= 0 && entry.index < book.pages);
  const term = query.trim().toLocaleLowerCase(lang);
  const found = valid.filter(item => item.title.toLocaleLowerCase(lang).includes(term));
  const locator = progress.data?.locator;
  const at = locator?.page ?? locator?.section;
  const current = valid.reduce((previous, item) => item.index <= at && (!previous || item.index >= previous.index) ? item : previous, undefined);
  const list = useRef(null);
  useEffect(() => {
    if (query || current === undefined) return;
    const item = list.current?.querySelector('[aria-current]');
    if (!item) return;
    const viewport = list.current;
    // Layout offsets stay in scroll coordinates while the opening dialog is scaled.
    if (item.offsetTop < viewport.scrollTop || item.offsetTop + item.offsetHeight > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = item.offsetTop - (viewport.clientHeight - item.offsetHeight) / 2;
    }
  }, [current?.order, query]);
  if (toc.error) return <div className="lb-feedback"><p role="alert">{t('目录暂时不可用', 'Contents are unavailable')}</p>
    <Button onClick={() => setAttempt(value => value + 1)}>{t('重试', 'Retry')}</Button></div>;
  if (!toc.data) return <p className="lb-muted" role="status">{t('正在读取目录…', 'Loading contents…')}</p>;
  if (!valid.length) return <p className="lb-muted">{t('本书没有目录', 'This book has no table of contents.')}</p>;
  return <div className="lb-outline" data-filtered={!!term || undefined}>
    <div className="lb-chapter-search">
      <Glyph as={SearchIcon} size={16}/>
      <Input type="search" aria-label={t('搜索目录', 'Search contents')} placeholder={t('搜索章节', 'Find a chapter')} value={query}
        onChange={event => setQuery(event.target.value)}/>
    </div>
    <ol ref={list}>{found.map(entry => {
      const position = book.kind === 'fixed' ? { kind:'fixed', page:entry.index } : { kind:'reflow', section:entry.index };
      return <li key={entry.order} data-nested={entry.level > 1 || undefined}><a aria-current={current?.order === entry.order ? 'location' : undefined}
        style={{ '--chapter-depth':Math.min(4, Math.max(0, entry.level - 1)) }} href={readerPath(book.id, lang, position)}
        onClick={() => remember(book.id)}>
        <span className="lb-outline-label">{entry.title}</span>
        <span className="lb-chapter-leader" aria-hidden="true"/>
        <span className="lb-location-index">{entry.index + 1}</span>
      </a></li>;
    })}</ol>
    <p className="lb-muted lb-chapter-status" role="status">{!found.length && t('没有找到匹配的章节', 'No matching chapters')}</p>
  </div>;
}

function Membership({ api, t, book, categories, apply, busy, revision }) {
  const [id, setId] = useState(null), [expanded, setExpanded] = useState(false);
  const active = categories.find(c => c.id === id)?.id || categories[0]?.id;
  const path = active && '/collections/' + encodeURIComponent(active) + '/docs';
  const docs = useResource(api, expanded ? path : null, revision);
  if (!categories.length) return null;
  const member = docs.data?.some(row => row.id === book.id);
  const name = categories.find(c => c.id === active)?.name;
  return <details className="lb-membership" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><Glyph as={TagIcon} size={16}/>{t('查看分类归属', 'Check category membership')}</summary>
    <div className="lb-editor">
      <Select label={t('分类', 'Category')} value={active} onValueChange={setId}
        items={categories.map(c => ({ value:c.id, label:c.name }))}/>
      {docs.data && <p>{member ? t('这本书已归入「' + name + '」。', 'This book is in “' + name + '”.')
        : t('这本书尚未归入「' + name + '」。', 'This book is outside “' + name + '”.')}</p>}
      <Button disabled={busy || !docs.data} onClick={() => apply(path + '/' + encodeURIComponent(book.id), member ? 'DELETE' : 'PUT')}>
        {member ? t('从此分类移除', 'Remove from category') : t('加入此分类', 'Add to category')}</Button>
      {docs.error && <p role="alert">{docs.error.message}</p>}
    </div>
  </details>;
}

function Record({ book, api, t, lang, categories, apply, busy, revision, remember, organizeBook, close, detailsMode, offline, onSendingChange }) {
  const [tab, setTab] = useState(detailsMode), [name, setName] = useState(book.title), [author, setAuthor] = useState(book.authors);
  const deviceSend = useDeviceSend(api, offline);
  return <>
    <div className="lb-record-id"><BookCover book={book}/><div>
      <h3>{book.title}</h3>{book.authors && <p>{book.authors}</p>}
      <small>{book.format.toUpperCase()} · {book.kind === 'fixed' ? t(book.pages + ' 页', book.pages + ' pages') : t(book.pages + ' 节', book.pages + ' sections')}</small>
    </div></div>
    {!offline && <div className="lb-record-actions">
      <Button disabled={busy} onClick={async () => {
        if (await apply('/reading-list/books','PUT',{doc_ids:[book.id],read_later:!book.read_later})) close();
      }}>{book.read_later ? t('移出待读','Remove from reading list') : t('加入待读','Read later')}</Button>
      <a href={readerPath(book.id,lang)} target="_blank" rel="noopener" onClick={()=>remember(book.id)}>{t('在新窗口打开','Open in new window')}</a>
    </div>}
    <DeviceSendBook state={deviceSend} {...{api, book, offline, t}} disabled={busy} onBusyChange={onSendingChange}/>
    <Tabs variant="underline" value={tab} onValueChange={setTab}
      tabs={[{ value:'contents', label:t('目录', 'Contents') }, { value:'record', label:t('书籍信息', 'Book information') }]} />
    {tab === 'contents' ? <Contents {...{ api, book, t, lang, remember }}/> : <>
      <form className="lb-editor" onSubmit={async event => {
        event.preventDefault();
        if (await apply('/docs/' + encodeURIComponent(book.id), 'PATCH', { title:name.trim(), authors:author.trim() })) close();
      }}>
        <Input label={t('书名', 'Title')} value={name} required onChange={event => setName(event.target.value)}/>
        <Input label={t('作者', 'Author')} value={author} onChange={event => setAuthor(event.target.value)}/>
        <div className="lb-record-actions"><Button type="button" disabled={busy} onClick={() => { close(); organizeBook(book.id); }}>{t('整理这本书', 'Organize this book')}</Button>
          <Button type="submit" variant="primary" disabled={!name.trim() || busy}>{t('保存', 'Save')}</Button></div>
      </form>
      <Membership {...{ api, t, book, categories, apply, busy, revision }}/>
    </>}
  </>;
}

function RemoveBooks({ ids, t, apply, busy, complete, close }) {
  const count = ids.length;
  return <>
    <Dialog.Description>{t('从书架移除所选的 ' + count + ' 本书？', 'Remove the ' + count + (count === 1 ? ' selected book' : ' selected books') + ' from your shelf?')}</Dialog.Description>
    <div className="lb-dialog-actions"><Button disabled={busy} onClick={close}>{t('取消', 'Cancel')}</Button>
      <Button variant="destructive" disabled={busy} onClick={async () => {
        const saved = count === 1 ? await apply('/docs/' + encodeURIComponent(ids[0]), 'DELETE') : await apply('/docs', 'DELETE', { doc_ids:ids });
        if (saved) complete();
      }}>{t('移除', 'Remove')}</Button></div>
  </>;
}

function GroupBooks({ panel, t, apply, busy, close, grouped }) {
  const [name, setName] = useState('');
  const { anchor, others } = panel, books = [anchor, ...others];
  const trimmed = name.trim();
  async function submit(event) {
    event.preventDefault();
    if (!trimmed) return;
    const result = await apply('/folders/group', 'POST', { name:trimmed, anchor_id:anchor.id, parent_id:anchor.folder_id || null, doc_ids:others.map(b => b.id) });
    if (result) grouped(result);
  }
  return <form className="lb-editor" onSubmit={submit}>
    <div className="lb-group-summary"><FolderPreview books={books}/>
      <div><strong>{t(books.length + ' 本书', books.length + ' books')}</strong><p>{books.map(b => b.title).join(' · ')}</p></div>
    </div>
    <Input label={t('文件夹名称', 'Folder name')} value={name} onChange={event => setName(event.target.value)} required autoFocus/>
    <div className="lb-dialog-actions"><Button type="button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</Button>
      <Button type="submit" variant="primary" disabled={busy || !trimmed || new TextEncoder().encode(trimmed).length > 200}>{t('创建文件夹', 'Create folder')}</Button></div>
  </form>;
}

function EmptyFolder({ folder, t, busy, apply, close, deletedEmpty }) {
  return <>
    <Dialog.Description>{t('「' + folder.name + '」里的书已全部移出。要保留这个文件夹吗？',
      'All books have been moved out of “' + folder.name + '”. Keep this folder?')}</Dialog.Description>
    <div className="lb-dialog-actions">
      <Button variant="secondary-destructive" disabled={busy} onClick={async () => {
        if (await apply('/folders/' + encodeURIComponent(folder.id) + '?if_empty=true', 'DELETE')) deletedEmpty(folder);
      }}>{t('删除空文件夹', 'Delete empty folder')}</Button>
      <Button variant="primary" autoFocus disabled={busy} onClick={close}>{t('保留文件夹', 'Keep folder')}</Button>
    </div>
  </>;
}

export default function CatalogDialogs({ panel, close, complete, mutate, ...props }) {
  const { t } = props;
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(null);
  const [sending, setSending] = useState(false);
  const busyRef = React.useRef(false);
  const mode = panel?.mode;
  const closeDialog = () => { if (!busyRef.current && !sending) { setFeedback(null); close(); } };
  async function apply(path, method, body) {
    if (busyRef.current || sending) return false;
    busyRef.current = true; setBusy(true); setFeedback(null);
    try {
      const result = await mutate(path, method, body);
      if (mode !== 'group' && mode !== 'emptyFolder') setFeedback({ text:t('已保存', 'Saved') });
      return result ?? true;
    } catch (error) {
      if (mode === 'emptyFolder' && error.status === 404) return true;
      const message = mode === 'emptyFolder' && error.status === 409 ? t('文件夹已有新内容，已保留。', 'The folder has new contents and was kept.')
        : mode === 'group' && error.status === 409 ? t('文件夹名称已被使用，或目标书的位置已改变。', 'The name is in use or the target book has moved.') : error.message;
      setFeedback({ text:message, error:true });
      return false;
    } finally { busyRef.current = false; setBusy(false); }
  }
  const heading = {
    group:t('新建书籍文件夹', 'Group books in a folder'), emptyFolder:t('文件夹已空', 'Empty folder'),
    create:panel?.kind === 'folder' ? t('新建文件夹', 'New folder') : t('新建分类', 'New category'),
    manage:t('管理文件夹与分类', 'Manage folders and categories'), detail:t('书籍详情', 'Book details'), delete:t('移除书籍', 'Remove books')
  };
  const shared = { ...props, apply, busy:busy || sending || props.offline, close:closeDialog };
  return <Dialog.Root role={mode === 'delete' ? 'alertdialog' : 'dialog'} open={!!panel} onOpenChange={open => { if (!open) closeDialog(); }}>
    <Dialog size="lg" className="lb-shelf-dialog">
      <div className="lb-dialog-title"><Dialog.Title>{heading[mode]}</Dialog.Title>
        {mode !== 'delete' && <Button shape="square" variant="ghost" disabled={busy || sending} aria-label={t('关闭', 'Close')} icon={<Glyph as={XIcon} size={18}/>} onClick={closeDialog}/>}
      </div>
      {mode === 'manage' && <ManageIndex {...shared}/>}
      {mode === 'group' && <GroupBooks {...shared} panel={panel}/>}
      {mode === 'emptyFolder' && <EmptyFolder {...shared} folder={panel.folder}/>}
      {mode === 'create' && <FolderEditor {...shared} key={panel.kind} kind={panel.kind} creating initialParent={props.currentFolder === 'all' ? 'root' : props.currentFolder}/>}
      {mode === 'detail' && <Record key={panel.book.id} {...shared} book={panel.book} detailsMode={panel.detailsMode || 'contents'} onSendingChange={setSending}/>}
      {mode === 'delete' && <RemoveBooks {...shared} ids={panel.ids} complete={() => { setFeedback(null); complete(); }}/>}
      {feedback && <p className={feedback.error ? 'lb-shelf-error' : 'lb-saved'} role={feedback.error ? 'alert' : 'status'}>
        {!feedback.error && <Glyph as={CheckIcon} size={16}/>} {feedback.text}</p>}
    </Dialog>
  </Dialog.Root>;
}
