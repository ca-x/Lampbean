import React, { useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Dialog } from '@cloudflare/kumo/components/dialog';
import { Input } from '@cloudflare/kumo/components/input';
import { Select } from '@cloudflare/kumo/components/select';
import { Tabs } from '@cloudflare/kumo/components/tabs';
import { CaretRightIcon, CheckIcon, XIcon } from '@phosphor-icons/react';
import { readerPath } from '../../../client/web/src/model.ts';
import { BookCover } from './BookDisplay.jsx';
import { folderChoices, useResource } from './catalog.js';

function FolderEditor({ folders, categories, kind, t, initialParent, apply, busy }) {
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
    if (saved) pick('new');
  }
  async function remove() {
    if (await apply(path, 'DELETE')) pick('new');
  }
  return <form className="lb-editor" onSubmit={save}>
    <Select label={isFolder ? t('文件夹', 'Folder') : t('分类', 'Category')} value={id} onValueChange={pick}
      items={[{ value:'new', label:isFolder ? t('新建文件夹', 'New folder') : t('新建分类', 'New category') }, ...choices]} />
    <Input label={t('名称', 'Name')} value={name} required maxLength={160} onChange={event => setName(event.target.value)} />
    {isFolder && <Select label={t('上级文件夹', 'Parent folder')} value={parent} onValueChange={setParent}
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

function Organize({ folders, categories, currentFolder, t, apply, busy, close, startSelecting, hasBooks }) {
  const [kind, setKind] = useState('folder');
  return <>
    <Tabs variant="underline" value={kind} onValueChange={setKind}
      tabs={[{ value:'folder', label:t('文件夹', 'Folders') }, { value:'category', label:t('分类', 'Categories') }]} />
    <FolderEditor key={kind} {...{ folders, categories, kind, t, apply, busy }} initialParent={currentFolder === 'all' ? 'root' : currentFolder} />
    {hasBooks && <Button className="lb-select-command" variant="ghost" onClick={() => { close(); startSelecting(); }}>
      {t('批量整理书籍', 'Select books to organize')}<CaretRightIcon size={16}/></Button>}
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
  if (toc.error) return <div className="lb-feedback"><p role="alert">{t('目录暂时不可用', 'Contents are unavailable')}</p>
    <Button onClick={() => setAttempt(value => value + 1)}>{t('重试', 'Retry')}</Button></div>;
  if (!toc.data) return <p className="lb-muted" role="status">{t('正在读取目录…', 'Loading contents…')}</p>;
  if (!valid.length) return <p className="lb-muted">{t('本书没有目录', 'This book has no table of contents.')}</p>;
  return <div className="lb-outline">
    <Input type="search" aria-label={t('搜索目录', 'Search contents')} placeholder={t('搜索章节', 'Find a chapter')} value={query}
      onChange={event => setQuery(event.target.value)}/>
    <ol>{found.map(entry => {
      const position = book.kind === 'fixed' ? { kind:'fixed', page:entry.index } : { kind:'reflow', section:entry.index };
      return <li key={entry.order}><a aria-current={current?.order === entry.order ? 'location' : undefined}
        style={{ '--chapter-depth':Math.min(4, Math.max(0, entry.level - 1)) }} href={readerPath(book.id, lang, position)}
        onClick={() => remember(book.id)}>
        <span className="lb-outline-label">{entry.title}</span><span className="lb-location-index">{entry.index + 1}</span>
      </a></li>;
    })}</ol>
    {!found.length && <p className="lb-muted">{t('没有找到匹配的章节', 'No matching chapters')}</p>}
  </div>;
}

function Membership({ api, t, book, categories, apply, busy, revision }) {
  const [id, setId] = useState(null);
  const active = categories.find(c => c.id === id)?.id || categories[0]?.id;
  const path = active && '/collections/' + encodeURIComponent(active) + '/docs';
  const docs = useResource(api, path, revision);
  if (!categories.length) return null;
  const member = docs.data?.some(row => row.id === book.id);
  return <div className="lb-editor lb-editor-section">
    <Select label={t('分类', 'Category')} value={active} onValueChange={setId}
      items={categories.map(c => ({ value:c.id, label:c.name }))}/>
    <Button disabled={busy || !docs.data} onClick={() => apply(path + '/' + encodeURIComponent(book.id), member ? 'DELETE' : 'PUT')}>
      {member ? t('从此分类移除', 'Remove from category') : t('加入此分类', 'Add to category')}</Button>
    {docs.error && <p role="alert">{docs.error.message}</p>}
  </div>;
}

function Record({ book, api, t, lang, categories, folders, apply, busy, revision, remember, close, detailsMode }) {
  const [tab, setTab] = useState(detailsMode), [name, setName] = useState(book.title), [author, setAuthor] = useState(book.authors);
  const [folder, setFolder] = useState(book.folder_id || 'root');
  return <>
    <div className="lb-record-id"><BookCover book={book}/><div>
      <h3>{book.title}</h3>{book.authors && <p>{book.authors}</p>}
      <small>{book.format.toUpperCase()} · {book.kind === 'fixed' ? t(book.pages + ' 页', book.pages + ' pages') : t(book.pages + ' 节', book.pages + ' sections')}</small>
    </div></div>
    <Tabs variant="underline" value={tab} onValueChange={setTab}
      tabs={[{ value:'contents', label:t('目录', 'Contents') }, { value:'record', label:t('书籍信息', 'Book information') }]} />
    {tab === 'contents' ? <Contents {...{ api, book, t, lang, remember }}/> : <>
      <form className="lb-editor" onSubmit={async event => {
        event.preventDefault();
        if (await apply('/docs/' + encodeURIComponent(book.id), 'PATCH', { title:name.trim(), authors:author.trim(), folder_id:folder === 'root' ? null : folder })) close();
      }}>
        <Input label={t('书名', 'Title')} value={name} required onChange={event => setName(event.target.value)}/>
        <Input label={t('作者', 'Author')} value={author} onChange={event => setAuthor(event.target.value)}/>
        <Select label={t('文件夹', 'Folder')} value={folder} onValueChange={setFolder} items={folderChoices(folders, t)}/>
        <Button className="lb-submit" type="submit" variant="primary" disabled={!name.trim() || busy}>{t('保存', 'Save')}</Button>
      </form>
      <Membership {...{ api, t, book, categories, apply, busy, revision }}/>
    </>}
  </>;
}

function SelectionAction({ mode, ids, folders, categories, t, apply, busy, complete, close }) {
  const [chosen, setChosen] = useState(mode === 'category' ? categories[0]?.id : 'root');
  const count = ids.length;
  const selected = t('已选 ' + count + ' 本书', count + (count === 1 ? ' book selected' : ' books selected'));
  if (mode === 'delete') return <>
    <Dialog.Description>{t('从书架移除所选的 ' + count + ' 本书？', 'Remove the ' + count + (count === 1 ? ' selected book' : ' selected books') + ' from your shelf?')}</Dialog.Description>
    <div className="lb-dialog-actions"><Button disabled={busy} onClick={close}>{t('取消', 'Cancel')}</Button>
      <Button variant="destructive" disabled={busy} onClick={async () => {
        const saved = count === 1 ? await apply('/docs/' + encodeURIComponent(ids[0]), 'DELETE') : await apply('/docs', 'DELETE', { doc_ids:ids });
        if (saved) complete();
      }}>{t('移除', 'Remove')}</Button></div>
  </>;
  const isFolder = mode === 'move';
  const options = isFolder ? folderChoices(folders, t) : categories.map(c => ({ value:c.id, label:c.name }));
  return <div className="lb-editor"><Dialog.Description>{selected}</Dialog.Description>
    <Select label={isFolder ? t('移至文件夹', 'Destination folder') : t('加入分类', 'Category')}
      items={options} value={chosen || null} onValueChange={setChosen} />
    <div className="lb-dialog-actions"><Button disabled={busy} onClick={close}>{t('取消', 'Cancel')}</Button>
      <Button disabled={busy || !chosen} variant="primary" onClick={async () => {
        const saved = isFolder ? await apply('/folders/books', 'PUT', { doc_ids:ids, folder_id:chosen === 'root' ? null : chosen })
          : await apply('/collections/' + encodeURIComponent(chosen) + '/docs', 'POST', { doc_ids:ids });
        if (saved) complete();
      }}>{isFolder ? t('移动', 'Move') : t('添加', 'Add')}</Button>
    </div>
  </div>;
}

export default function CatalogDialogs({ panel, close, complete, mutate, ...props }) {
  const { t } = props;
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(null);
  const busyRef = React.useRef(false);
  const mode = panel?.mode;
  const closeDialog = () => { if (!busyRef.current) { setFeedback(null); close(); } };
  async function apply(path, method, body) {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(true); setFeedback(null);
    try {
      await mutate(path, method, body);
      setFeedback({ text:t('已保存', 'Saved') });
      return true;
    } catch (error) {
      setFeedback({ text:error.message, error:true });
      return false;
    } finally { busyRef.current = false; setBusy(false); }
  }
  const heading = {
    organize:t('整理书架', 'Organize shelf'), detail:t('书籍详情', 'Book details'), move:t('移动书籍', 'Move books'),
    category:t('加入分类', 'Add to category'), delete:t('移除书籍', 'Remove books')
  };
  const shared = { ...props, apply, busy:busy || props.offline, close:closeDialog };
  return <Dialog.Root role={mode === 'delete' ? 'alertdialog' : 'dialog'} open={!!panel} onOpenChange={open => { if (!open) closeDialog(); }}>
    <Dialog size="lg" className="lb-shelf-dialog">
      <div className="lb-dialog-title"><Dialog.Title>{heading[mode]}</Dialog.Title>
        {mode !== 'delete' && <Button shape="square" variant="ghost" disabled={busy} aria-label={t('关闭', 'Close')} icon={<XIcon size={18}/>} onClick={closeDialog}/>}
      </div>
      {mode === 'organize' && <Organize {...shared}/>}
      {mode === 'detail' && <Record key={panel.book.id} {...shared} book={panel.book} detailsMode={panel.detailsMode || 'contents'}/>}
      {['category', 'delete', 'move'].includes(mode) && <SelectionAction key={mode} {...shared} mode={mode} ids={panel.ids} complete={() => { setFeedback(null); complete(); }}/>}
      {feedback && <p className={feedback.error ? 'lb-shelf-error' : 'lb-saved'} role={feedback.error ? 'alert' : 'status'}>
        {!feedback.error && <CheckIcon size={16}/>} {feedback.text}</p>}
    </Dialog>
  </Dialog.Root>;
}
