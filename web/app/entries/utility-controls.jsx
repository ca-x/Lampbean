import {fileDigest, sendChunks, uploadBook} from '../bookUpload.js';
import React, {useRef, useState} from 'react';
import FilesIcon from 'kubai-icons-react/line/icons/files';
import FolderOpenIcon from 'kubai-icons-react/line/icons/folder-open';
import { Glyph } from '../Glyph.jsx';
import {Action, mount} from '../standalone.jsx';
import FileUp from 'kubai-icons-react/icons/file-up';

import {folderChoices} from '../library/catalog.js';
import {planFolder, packEpub} from '../folderImport.js';

function FolderPreview({t, plan, folders, cancel, confirm}) {
  const [selected, setSelected] = useState(() => new Set(plan.groups.keys()));
  const [target, setTarget] = useState('');
  const focusHeading = React.useCallback(node => node?.focus(),[]);
  const choices = folderChoices(folders, () => t('folder-root'));
  const files = Array.from(selected).flatMap(format => plan.groups.get(format));
  return <div className="folder-preview form">
    <h2 tabIndex={-1} ref={focusHeading}>{plan.name}</h2>
    <p role="status" className="subtle">{t('folder-count',{count:files.length, skipped:plan.skipped})}</p>
    {plan.bundled > 0 && <p className="subtle">{t('folder-epubs',{count:plan.bundled})}</p>}
    {plan.groups.size > 0 && <fieldset>
      <legend>{t('folder-formats')}</legend>
      <div className="folder-formats">{Array.from(plan.groups.keys()).sort().map(format =>
        <label key={format}>
          <input type="checkbox" value={format} checked={selected.has(format)} onChange={e => {
            const next = new Set(selected);
            if (e.target.checked) next.add(format); else next.delete(format);
            setSelected(next);
          }}/>
          {format.toUpperCase()} <span className="subtle">{plan.groups.get(format).length}</span>
        </label>)}</div>
    </fieldset>}
    <label>{t('folder-destination')}
      <select value={target} onChange={event => setTarget(event.target.value)}>
        <option value="">{t('folder-keep')}</option>
        {choices.map(({value,label}) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {target && <p className="subtle">{t('folder-existing')}</p>}
    <div className="actions">
      <Action variant="primary" disabled={!files.length} onClick={() => confirm(files,target)}>{t('import')}</Action>
      <Action variant="secondary" onClick={cancel}>{t('cancel')}</Action>
    </div>
  </div>;
}

function DropArea({t, title, upload, capabilities, directories = false, folders}) {
  const [plan, setPlan] = useState(null);
  const input = useRef(null), folder = useRef(null), dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  function picked(event) {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (!files.length) return;
    if (folders && event.target === folder.current) setPlan(planFolder(files, capabilities.extensions));
    else upload(files);
  }
  function enter(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current++;
    setDragging(true);
  }
  function leave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  }
  function drop(event) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length) upload(files);
  }
  if (plan) return <FolderPreview {...{t, plan, folders}} cancel={() => setPlan(null)}
    confirm={(files,target) => {setPlan(null); upload(files,target);}}/>;
  return <div className="utility-intake">
    <div id="drop" className={'drop' + (dragging ? ' drag' : '')} onDragEnter={enter} onDragLeave={leave}
      onDragOver={event => {event.preventDefault(); event.dataTransfer.dropEffect = 'copy';}} onDrop={drop}>
      <Glyph as={FileUp} className="drop-mark" size={54}/>
      <h2>{t(title)}</h2><p className="subtle">{t('formats')}</p>
      {capabilities?.converters && <p className="subtle">
        DjVu · {t(capabilities.converters.djvu?'convert-ready':'convert-missing')} (ddjvu)<br/>
        MOBI / AZW / AZW3 / PRC · {t(capabilities.converters.kindle?'convert-ready':'convert-missing')} (Calibre)
      </p>}
      <div className="actions">
        <Action id="choose" variant="primary" className="primary" icon={<Glyph as={FilesIcon} size={18}/>} onClick={() => input.current.click()}>{t('upload')}</Action>
        {directories && <Action variant="secondary" icon={<Glyph as={FolderOpenIcon} size={18}/>} onClick={() => folder.current.click()}>{t('choose-folder')}</Action>}
      </div>
      <input id="files" accept={capabilities?.extensions?.map(ext=>'.'+ext).join(',')} ref={input} type="file" multiple hidden onChange={picked}/>
      {directories && <input ref={folder} type="file" webkitdirectory="" multiple hidden onChange={picked}/>}
    </div>
  </div>;
}

function UtilityForm({fields, label, submit, onError}) {
  const [busy, setBusy] = useState(false);
  async function send(event) {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try { await submit(values); }
    catch (error) { onError(error); }
    finally { setBusy(false); }
  }
  return <form className="form" onSubmit={send} aria-busy={busy}>
    {fields.map(({name, label, options, value, attrs}) => <label key={name}>{label}
      {options ? <select name={name} defaultValue={value} disabled={busy}>{options.map(v => <option key={v}>{v}</option>)}</select> :
        <input name={name} required {...attrs}/>}
    </label>)}
    <Action type="submit" variant="primary" className="primary" disabled={busy}>{label}</Action>
  </form>;
}

const scheme = matchMedia('(prefers-color-scheme: dark)');
function setAppearance() {
  const native = document.documentElement.dataset.transferView === 'native';
  const saved = native ? new URLSearchParams(location.search).get('appearance') : localStorage.getItem('lampbean.appearance');
  document.body.dataset.appearance = saved === 'dark' || saved === 'light' ? saved : scheme.matches ? 'dark' : 'light';
}
setAppearance();
scheme.addEventListener('change', setAppearance);
window.addEventListener('storage', event => { if (event.key === 'lampbean.appearance') setAppearance(); });

const page = location.pathname === '/import' ? 'import' : 'transfer';
import(/* @vite-ignore */ new URL('/assets/' + page + '.js', location.origin).href)
  .then(module => module.startUtility({
    uploadBook, fileDigest, sendChunks,
    packEpub,
    dropArea: (target, props) => mount(target, <DropArea {...props}/>).unmount,
    form: (target, props) => mount(target, <UtilityForm {...props}/>).unmount,
  }));
