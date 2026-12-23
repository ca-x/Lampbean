import React, {useEffect, useRef, useState} from 'react';
import {Button} from '@cloudflare/kumo/components/button';
import {Switch} from '@cloudflare/kumo/components/switch';
import BookOpenIcon from 'kubai-icons-react/line/icons/book-open';
import PlusIcon from 'kubai-icons-react/line/icons/plus';
import { Glyph } from '../Glyph.jsx';
import {convertedEntries, dictionaryBinary, dictionaryState, installDictionary, saveDictionary, enableDictionary, removeDictionary} from '../../assets/reader-dictionary.js';
import {Feedback, Modal, useAction} from './PageParts.jsx';

export default function SettingsDictionary({api, dictionary, offline, lang, t}) {
  const tsvPicker = useRef(null), binaryPicker = useRef(null), importing = useRef(null), removeTrigger = useRef(null);
  const heading = useRef(null), action = useAction();
  const [removing, setRemoving] = useState(null), [stage, setStage] = useState('');
  const {rows, scope} = dictionary;
  useEffect(() => () => importing.current?.abort(), [scope.owner, scope.generation]);
  const errors = {
    'dictionary-format':t('请选择有效的 UTF-8 TSV 文件，词条与释义之间须用制表符分隔。', 'Choose a valid UTF-8 TSV file with a tab between each word and definition.'),
    'dictionary-size':t('TSV 文件不能为空，最多 4 MiB、32,000 个词条。', 'A TSV file must contain entries and can hold up to 32,000 entries and 4 MiB.'),
    'dictionary-duplicate':t('词典包含重复词条。请合并释义后重试。', 'This dictionary has duplicate words. Combine their definitions and try again.'),
    'dictionary-limit':t('此设备的词典已达 12 部。请先移除一部词典。', 'This device can hold up to 12 dictionaries. Remove a dictionary first.'),
    'dictionary-binary-format':t('请选择一个 .mdx 文件，或一组文件名匹配且完整的 StarDict 文件。', 'Choose one .mdx file or a complete StarDict set with matching filenames.'),
    'dictionary-incomplete':t('词典转换未完成。请检查文件和连接，然后重试。', 'Dictionary conversion did not complete. Check the files and connection, then try again.'),
    'dictionary-disabled':t('请在插件中打开阅读器词典后重试。', 'Turn on Reader dictionary in Plugins and try again.'),
    'dictionary-host':t('无法在当前书库主机上转换这些文件。请检查文件和连接，然后重试。', 'Could not convert these files on the current book host. Check the files and connection, then try again.'),
    'dictionary-upload-size':t('这些文件超过了书库主机允许的大小。', 'These files exceed the book host’s upload limit.'),
  };
  const error = action.error && (errors[action.error] || t('无法更新此设备的词典。', 'Could not update dictionaries on this device.'));
  function importFiles(event, binary) {
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length || importing.current || action.busy) return;
    const controller = new AbortController(), {signal} = controller;
    importing.current = controller;
    void action.run(async () => {
      try {
        if (!binary) {
          setStage(t('正在设备上导入 TSV…', 'Importing TSV on this device…'));
          await installDictionary(scope, files[0], signal);
          return;
        }
        const info = dictionaryBinary(files);
        const current = await dictionaryState(scope);
        if (!current.enabled) throw Error('dictionary-disabled');
        if (current.rows.length >= 12) throw Error('dictionary-limit');
        signal.throwIfAborted();
        const body = new FormData();
        for (const file of files) body.append('files', file);
        setStage(t('正在书库主机上转换词典…', 'Converting on the book host…'));
        const response = await api('/dictionary/convert', {
          method:'POST', body, raw:true, signal, headers:{'X-Lampbean-Owner':scope.owner},
        }).catch(error => {throw Error(error.status === 413 ? 'dictionary-upload-size' : 'dictionary-host');});
        const entries = await convertedEntries(response);
        signal.throwIfAborted();
        setStage(t('正在将词典保存到此设备…', 'Saving dictionary to this device…'));
        await saveDictionary(scope, {...info, entries}, signal);
      } finally {
        importing.current = null;
        setStage('');
      }
    }, t('词典已保存，可离线查阅。', 'Dictionary saved for offline lookup.'));
  }
  function closeRemoval() {
    setRemoving(null);
    requestAnimationFrame(() => removeTrigger.current?.focus({preventScroll:true}));
  }
  return <div className="st-stack st-dictionary-settings">
    <section className="st-group" aria-labelledby="dictionary-import-heading">
      <h2 id="dictionary-import-heading">{t('添加词典', 'Add a dictionary')}</h2>
      <div className="st-box">
        <div className="st-row st-dictionary-import">
          <div className="st-item-text">
            <strong>{t('TSV 文件', 'TSV file')}</strong>
            <p className="st-hint" id="dictionary-tsv-help">{t('使用 UTF-8 编码，每行的词条与释义用制表符分隔。文件完全在此设备上处理。', 'Use UTF-8 with one word and definition per line, separated by a tab. The file is processed entirely on this device.')}</p>
          </div>
          <input ref={tsvPicker} type="file" accept=".tsv,.txt,text/tab-separated-values,text/plain" hidden onChange={event => importFiles(event, false)}/>
          <Button variant="primary" icon={<Glyph as={PlusIcon} size={17}/>} disabled={action.busy}
            aria-describedby="dictionary-tsv-help" onClick={() => tsvPicker.current.click()}>{t('选择 TSV 文件', 'Choose TSV file')}</Button>
        </div>
        <div className="st-row st-dictionary-import">
          <div className="st-item-text">
            <strong>{t('MDict 或 StarDict', 'MDict or StarDict')}</strong>
            <p className="st-hint" id="dictionary-binary-help">{t('选择一个 .mdx 文件，或同时选择同名的 .ifo、.idx 和一个 .dict 或 .dict.dz 文件，可附带 .syn。当前书库主机会短暂处理文件，词典随后保存在此设备上，供离线查阅。', 'Choose one .mdx file, or select matching .ifo and .idx files, one .dict or .dict.dz file, and an optional .syn. Your current book host briefly processes these files. The dictionary is then saved on this device for offline lookup.')}</p>
            {offline && <p className="st-hint">{t('连接书库主机后即可导入这些格式。', 'Connect to the book host to import these formats.')}</p>}
          </div>
          <input ref={binaryPicker} type="file" accept=".mdx,.ifo,.idx,.dict,.dz,.syn" multiple hidden onChange={event => importFiles(event, true)}/>
          <Button variant="secondary" disabled={offline || action.busy} aria-describedby="dictionary-binary-help"
            onClick={() => binaryPicker.current.click()}>{t('选择词典文件', 'Choose dictionary files')}</Button>
        </div>
      </div>
      <p className="st-hint st-dictionary-progress" role="status">{stage}</p>
      <Feedback error={!removing && error} notice={action.notice} t={t}/>
    </section>
    <section className="st-group" aria-labelledby="dictionary-heading">
      <h2 ref={heading} id="dictionary-heading" className="st-deep-target" tabIndex={-1}>{t('本机词典', 'Dictionaries on this device')}</h2>
      {rows.length ? <ul className="st-box st-dictionaries">{rows.map(info => <li className="st-row" key={info.id}>
        <div className="st-item-text"><strong>{info.name}</strong>
          <small>{info.format || 'TSV'} · {info.count.toLocaleString(lang)} {t('个词条', info.count === 1 ? 'entry' : 'entries')}</small>
        </div>
        <div className="st-row-actions">
          <span className="st-hint" aria-hidden="true">{t('查词', 'Lookup')}</span>
          <Switch checked={info.enabled} disabled={action.busy} aria-label={t('启用查词', 'Enable lookup') + ' · ' + info.name}
            onCheckedChange={enabled => void action.run(() => enableDictionary(scope, info.id, enabled))}/>
          <Button variant="ghost" disabled={action.busy} onClick={event => {removeTrigger.current = event.currentTarget; setRemoving(info);}}
            aria-label={t('移除', 'Remove') + ' · ' + info.name}>{t('移除', 'Remove')}</Button>
        </div>
      </li>)}</ul> : <div className="st-box st-dictionary-empty"><Glyph as={BookOpenIcon} size={24}/>
        <p>{t('此设备还没有词典。', 'No dictionaries on this device yet.')}</p>
      </div>}
    </section>
    {removing && <Modal open title={t('移除词典', 'Remove dictionary')} close={closeRemoval} busy={action.busy}>
      <p>{removing.name}</p>
      <Feedback error={error} t={t}/>
      <div className="lb-actions">
        <Button variant="secondary" disabled={action.busy} onClick={closeRemoval}>{t('取消', 'Cancel')}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={() => void action.run(async () => {
          await removeDictionary(scope, removing.id);
          setRemoving(null);
          requestAnimationFrame(() => heading.current?.focus({preventScroll:true}));
        })}>{t('移除', 'Remove')}</Button>
      </div>
    </Modal>}
  </div>;
}
