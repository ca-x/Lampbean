import React from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { DropdownMenu } from '@cloudflare/kumo/components/dropdown';
import BookmarkIcon from 'kubai-icons-react/line/icons/bookmark';
import CornerUpLeftIcon from 'kubai-icons-react/line/icons/corner-up-left';
import BookshelfIcon from 'kubai-icons-react/line/icons/bookshelf';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import CheckIcon from 'kubai-icons-react/line/icons/check';
import MoreHorizontalIcon from 'kubai-icons-react/line/icons/more-horizontal';
import FolderIcon from 'kubai-icons-react/line/icons/folder';
import FoldersIcon from 'kubai-icons-react/line/icons/folders';
import PlusIcon from 'kubai-icons-react/line/icons/plus';
import TagIcon from 'kubai-icons-react/line/icons/tag';
import TrashIcon from 'kubai-icons-react/line/icons/trash';
import { Glyph } from '../Glyph.jsx';
import { folderTrail, maxSelection } from './catalog.js';
import useShelfDrop from './useShelfDrop.js';
import { FolderPreview } from './BookDisplay.jsx';

function Destination({ target, placement, onClick, children, label, active, className = 'lb-index-item' }) {
  const {attach, dropProps, over} = useShelfDrop(target, placement);
  return <Button {...dropProps} ref={attach} variant="ghost" className={className}
    data-kind={target.kind} data-drop-target={over || undefined} aria-pressed={active} aria-label={label} title={label}
    onClick={onClick || (() => placement.place(target, placement.selected))}>
    {children}
  </Button>;
}

const folderTarget = (id, name) => ({kind:'folder', id, name});
const categoryTarget = category => ({kind:'category', id:category.id, name:category.name});

export function FolderExit({ folder, folders, t, placement, choosing, chooseFolder }) {
  const parent = folders.find(f => f.id === folder.parent_id);
  const id = parent?.id || 'root', name = parent?.name || t('书架根目录', 'Shelf root');
  const target = {kind:'parent', id, name};
  const { attach, dropProps, over } = useShelfDrop(target, placement);
  const label = t('移出到上一级', 'Move up one level') + ' · ' + name;
  return <Button {...dropProps} ref={attach} variant="ghost" className="lb-exit-folder" data-drop-target={over || undefined}
    aria-label={choosing ? label : t('返回上一级', 'Go to parent folder') + ' · ' + name}
    onClick={() => choosing && placement.selected.length ? placement.place(target, placement.selected) : chooseFolder(id)}>
    <Glyph as={CornerUpLeftIcon} size={19}/><span>{name}</span>
    <small>{t('拖到这里移出文件夹', 'Drop here to move out')}</small>
  </Button>;
}

export function folderContents(folders, books) {
  const groups = new Map(folders.map(f => [f.id, { covers:[], books:0, folders:0 }]));
  for (const folder of folders) if (groups.has(folder.parent_id)) groups.get(folder.parent_id).folders++;
  for (const book of books) {
    const group = groups.get(book.folder_id);
    if (!group) continue;
    group.books++;
    if (group.covers.length < 3) group.covers.push(book);
  }
  return groups;
}

export function ShelfIndex({ t, folders, categories, folder, children, folderCards, hasBooks, contents, category, chooseFolder, chooseCategory, total, create, placement }) {
  const trail = folderTrail(folders, folder);
  const root = t('书架根目录', 'Shelf root');
  return <div className="lb-shelf-index">
    <nav className="lb-index-row lb-category-index" aria-label={t('按分类浏览', 'Browse by category')}>
      <span className="lb-index-label"><Glyph as={TagIcon} size={17}/>{t('分类', 'Categories')}</span>
      <Button variant="ghost" className="lb-index-item" aria-pressed={!category} onClick={() => chooseCategory('all')}>
        {!category && <Glyph as={CheckIcon} size={14}/>}<span>{t('全部', 'All')}</span><span className="lb-index-count">{total}</span>
      </Button>
      <div className="lb-index-scroll">
        {categories.map(c => <Destination key={c.id} target={categoryTarget(c)} placement={placement} active={c.id === category?.id}
          label={t(c.name + '，' + c.doc_count + ' 本书', c.name + ', ' + c.doc_count + (c.doc_count === 1 ? ' book' : ' books'))}
          onClick={() => chooseCategory(c.id)}>
          {c.id === category?.id && <Glyph as={CheckIcon} size={14}/>}<span className="lb-index-name">{c.name}</span><span className="lb-index-count">{c.doc_count}</span>
        </Destination>)}
        {!placement.offline && !categories.length && <Button variant="ghost" className="lb-new-index" onClick={() => create('category')} icon={<Glyph as={PlusIcon} size={14}/>}>{t('新建分类', 'New category')}</Button>}
      </div>
    </nav>
    {!!folders.length && <nav className="lb-index-folders" aria-label={t('文件夹路径', 'Folder path')}>
      {folder !== 'all' && <div className="lb-breadcrumbs">
        <Button variant="ghost" onClick={() => chooseFolder('all')}>{t('所有文件夹', 'All folders')}</Button><Glyph as={ChevronRightIcon} size={13}/>
        <Destination target={folderTarget('root',root)} placement={placement} onClick={() => chooseFolder('root')} label={root} active={folder === 'root'}>
          <FolderPreview books={[]}/><span>{root}</span>
        </Destination>
        {trail.map(f => <React.Fragment key={f.id}><Glyph as={ChevronRightIcon} size={13}/>
          <Destination target={folderTarget(f.id,f.name)} placement={placement} onClick={() => chooseFolder(f.id)} label={f.name} active={folder === f.id}>
            <FolderPreview books={contents.get(f.id).covers}/><span className="lb-index-name">{f.name}</span>
          </Destination>
        </React.Fragment>)}
      </div>}
      {(!folderCards || hasBooks) && !!children.length && <div className="lb-index-row">
        <span className="lb-index-label"><Glyph as={FoldersIcon} size={17}/>{t('文件夹', 'Folders')}</span>
        <div className="lb-index-scroll">{children.map(f => <Destination key={f.id} target={folderTarget(f.id,f.name)} placement={placement}
          onClick={() => chooseFolder(f.id)} label={f.name}>
          <FolderPreview books={contents.get(f.id).covers}/>
          <span className="lb-index-name">{f.name}</span>
        </Destination>)}</div>
      </div>}
    </nav>}
  </div>;
}

export function ShelfFolders({ children, contents, layout, placement, chooseFolder, t }) {
  const label = t('子文件夹', 'Subfolders');
  return <nav className="lb-shelf-folders" aria-label={label}>
    <h2>{label}</h2>
    <div className="lb-folder-cards" data-layout={layout}>
      {children.map(f => {
        const { covers, books, folders:subfolders } = contents.get(f.id);
        const count = [books || !subfolders ? t(books + ' 本书', books + (books === 1 ? ' book' : ' books')) : '',
          subfolders ? t(subfolders + ' 个文件夹', subfolders + (subfolders === 1 ? ' folder' : ' folders')) : ''].filter(Boolean).join(' · ');
        return <Destination key={f.id} className="lb-folder-card" target={folderTarget(f.id,f.name)} placement={placement}
          label={f.name} onClick={() => chooseFolder(f.id)}>
          <FolderPreview books={covers}/>
          <span className="lb-folder-caption"><strong>{f.name}</strong><small>{count}</small></span>
          <Glyph as={ChevronRightIcon} size={15}/>
        </Destination>;
      })}
    </div>
  </nav>;
}

function NewTarget({ label, onClick }) {
  return <Button variant="ghost" className="lb-new-index" onClick={onClick} icon={<Glyph as={PlusIcon} size={15}/>}>{label}</Button>;
}

export function Organizer({ t, folderOptions, categories, currentFolder, placement, manage, create, groupSelected, allListed, updateReadingList, selectAll, allSelected, remove, feedback }) {
  const parent = currentFolder?.parent_id || 'root';
  // Place the parent first, even when a large shelf has many intervening folders.
  const destinations = currentFolder ? [...folderOptions].sort((a, b) => Number(b.value === parent) - Number(a.value === parent)) : folderOptions;
  const count = placement.selected.length;
  return <section className="lb-organizer" aria-label={t('整理书架', 'Organize shelf')}>
    <div className="lb-organizer-head">
      <div className="lb-organizer-copy"><strong aria-live="polite">{t('已选 ' + count + ' 本', count + ' selected')}</strong>
        <span>{count > maxSelection ? t('每次最多整理 256 本书。', 'Select up to 256 books at a time.')
          : t('拖动封面，或选书后点下方目标。', 'Drag a cover here, or select books and tap a destination.')}</span></div>
      <div className="lb-organizer-actions">
        <Button variant="ghost" onClick={selectAll}>{allSelected ? t('清空选择', 'Deselect all') : t('全选', 'Select all')}</Button>
        <DropdownMenu>
          <DropdownMenu.Trigger render={<Button variant="ghost" shape="square" aria-label={t('更多整理操作', 'More organizing actions')} icon={<Glyph as={MoreHorizontalIcon} size={22} strokeWidth={2.5}/>}/>}/>
          <DropdownMenu.Content align="end" className="lb-shelf-menu">
            <DropdownMenu.Item disabled={!count || count > maxSelection || placement.locked} onClick={updateReadingList}>
              <Glyph as={BookmarkIcon} size={17}/>{allListed ? t('移出待读','Remove from reading list') : t('加入待读','Read later')}
            </DropdownMenu.Item>
            <DropdownMenu.Item disabled={count < 2 || count > maxSelection || placement.locked} onClick={groupSelected}><Glyph as={FolderIcon} size={17}/>{t('用所选书籍新建文件夹', 'New folder from selection')}</DropdownMenu.Item>
            <DropdownMenu.Item onClick={manage}><Glyph as={FoldersIcon} size={17}/>{t('管理文件夹与分类', 'Manage folders and categories')}</DropdownMenu.Item>
            <DropdownMenu.Item disabled={!count || count > maxSelection || placement.locked} onClick={remove}><Glyph as={TrashIcon} size={17}/>{t('移除所选书籍', 'Remove selected books')}</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </div>
    </div>
    <div className="lb-index-row" role="group" aria-label={t('移至文件夹', 'Move to folder')}>
      <span className="lb-index-label"><Glyph as={FolderIcon} size={17}/>{t('移至', 'Move to')}</span>
      <div className="lb-index-scroll">
        {destinations.map(({value, label}) => {
          const isParent = currentFolder && value === parent;
          const name = isParent ? t('上一级 · ', 'Parent · ') + label : label;
          const Icon = isParent ? CornerUpLeftIcon : value === 'root' ? BookshelfIcon : FolderIcon;
          return <Destination key={value} target={folderTarget(value,label)} placement={placement} label={t('移至', 'Move to') + ' · ' + name}>
            <Glyph as={Icon} size={17}/><span className="lb-index-name">{name}</span>
          </Destination>;
        })}
        <NewTarget label={t('新建文件夹', 'New folder')} onClick={() => create('folder')}/>
      </div>
    </div>
    <div className="lb-index-row" role="group" aria-label={t('加入分类', 'Add to category')}>
      <span className="lb-index-label"><Glyph as={TagIcon} size={17}/>{t('归类', 'Tag with')}</span>
      <div className="lb-index-scroll">
        {categories.map(c => <Destination key={c.id} target={categoryTarget(c)} placement={placement} label={t('加入分类', 'Add to category') + ' · ' + c.name}>
          <Glyph as={TagIcon} size={16}/><span className="lb-index-name">{c.name}</span><span className="lb-index-count">{c.doc_count}</span>
        </Destination>)}
        <NewTarget label={t('新建分类', 'New category')} onClick={() => create('category')}/>
      </div>
    </div>
    {feedback}
  </section>;
}
