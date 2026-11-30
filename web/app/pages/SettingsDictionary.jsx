import React, {useEffect, useRef, useState} from 'react';
import {Button} from '@cloudflare/kumo/components/button';
import {Switch} from '@cloudflare/kumo/components/switch';
import {dictionaryInfo, installDictionary, enableDictionary, removeDictionary} from '../../assets/reader-dictionary.js';
import {shelfSession} from '../../assets/offline.js';
import {Feedback, useAction} from './PageParts.jsx';

export default function SettingsDictionary({user, t}) {
  const picker = useRef(null), session = useRef(null), action = useAction();
  const [info, setInfo] = useState(undefined), [loadError, setLoadError] = useState('');
  useEffect(() => {
    let live = true;
    async function load() {
      const scope = await shelfSession();
      if (scope.owner !== user.id) throw Error(t('请重新打开设置。', 'Reopen settings to load this account.'));
      const saved = await dictionaryInfo(scope);
      if (live) {session.current = scope; setInfo(saved || null);}
    }
    load().catch(error => {if (live) setLoadError(error.message);});
    return () => {live = false; session.current = null;};
  }, [user.id]);
  const errors = {
    'dictionary-format':t('请使用 UTF-8 TSV，每行一个词条和释义，用制表符分隔。词条最多 128 个字符，释义最多 4096 个字符。', 'Use UTF-8 TSV with a word and definition on each line, separated by a tab. Limit words to 128 characters and definitions to 4096.'),
    'dictionary-size':t('词典须包含 1 至 32000 个词条，文件最多 4 MiB。', 'Choose a dictionary with 1–32,000 entries, up to 4 MiB.'),
    'dictionary-duplicate':t('词典包含重复词条。请合并释义后重试。', 'This dictionary has duplicate words. Combine their definitions and try again.'),
  };
  async function change(operation) {
    await action.run(async () => {
      const scope = session.current;
      await operation(scope);
      setInfo(await dictionaryInfo(scope) || null);
      localStorage.setItem('lampbean.dictionary-change', String(Date.now()));
    });
  }
  return <section className="st-group">
    <h2>{t('离线词典', 'Offline dictionary')}</h2>
    <p className="st-hint">{t('在此设备上查阅选词。导入 UTF-8 TSV，每行依次填写词条、制表符和释义。最多 4 MiB、32000 个词条。', 'Look up selected words on this device. Import UTF-8 TSV with a word, a tab and its definition on each line. Up to 4 MiB and 32,000 entries.')}</p>
    {info && <div className="st-heading-actions"><span>{info.name} · {info.count.toLocaleString()} {t('个词条', 'entries')}</span>
      <Switch checked={info.enabled} disabled={action.busy} label={t('启用查词', 'Enable lookup')} onCheckedChange={value => change(scope => enableDictionary(scope, value))}/>
    </div>}
    <div className="lb-actions">
      <input ref={picker} type="file" accept=".tsv,.txt,text/tab-separated-values,text/plain" hidden onChange={event => {
        const file = event.target.files?.[0]; event.target.value = '';
        if (file) void change(scope => installDictionary(scope, file));
      }}/>
      <Button variant="secondary" disabled={info === undefined || action.busy} onClick={() => picker.current.click()}>
        {action.busy ? t('正在更新…','Updating…') : info ? t('替换词典','Replace dictionary') : t('安装词典','Install dictionary')}
      </Button>
      {info && <Button variant="ghost" disabled={action.busy} onClick={() => change(removeDictionary)}>{t('卸载词典','Uninstall dictionary')}</Button>}
    </div>
    <Feedback error={errors[action.error] || action.error || loadError} t={t}/>
  </section>;
}
