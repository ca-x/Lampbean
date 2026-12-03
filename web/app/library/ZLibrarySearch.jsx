import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@cloudflare/kumo/components/button';
import { Input } from '@cloudflare/kumo/components/input';
import { Choice, Feedback, useAction } from '../pages/PageParts.jsx';
import { requestOptions } from './catalog.js';

export default function ZLibrarySearch({ api, t, sources, inputRef, entries, openBook }) {
  const [sourceId, setSourceId] = useState(''), [query, setQuery] = useState('');
  const [format, setFormat] = useState('all'), [language, setLanguage] = useState('all');
  const [result, setResult] = useState(null);
  const action = useAction();
  const source = sources.find(item => item.id === sourceId) ?? sources[0];
  const current = result?.source === source?.id ? result : null;
  if (!source) return <p className="lb-muted">{t('请先在插件设置中连接 Z-Library。', 'Connect to Z-Library in plugin settings first.')} <Link to="/settings#plugins">{t('打开设置', 'Open settings')}</Link></p>;
  const formats = [
    { value:'all', label:t('EPUB 和 PDF', 'EPUB and PDF') },
    { value:'epub', label:'EPUB' },
    { value:'pdf', label:'PDF' },
  ];
  const languages = [
    { value:'all', label:t('全部语言', 'All languages') },
    { value:'chinese', label:t('中文', 'Chinese') },
    { value:'english', label:t('英语', 'English') },
    { value:'japanese', label:t('日语', 'Japanese') },
    { value:'korean', label:t('韩语', 'Korean') },
    { value:'french', label:t('法语', 'French') },
    { value:'german', label:t('德语', 'German') },
    { value:'spanish', label:t('西班牙语', 'Spanish') },
    { value:'russian', label:t('俄语', 'Russian') },
    { value:'portuguese', label:t('葡萄牙语', 'Portuguese') },
    { value:'italian', label:t('意大利语', 'Italian') },
    { value:'arabic', label:t('阿拉伯语', 'Arabic') },
    { value:'dutch', label:t('荷兰语', 'Dutch') },
    { value:'polish', label:t('波兰语', 'Polish') },
    { value:'turkish', label:t('土耳其语', 'Turkish') },
    { value:'hindi', label:t('印地语', 'Hindi') },
  ];
  const path = '/remote/zlibrary/sources/' + encodeURIComponent(source.id) + '/search';
  function search(parameters) {
    void action.run(async () => {
      const page = await api(path, requestOptions('POST', parameters));
      setResult({ ...page, source:source.id, parameters });
    });
  }
  function submit(event) {
    event.preventDefault();
    if (!query.trim()) return;
    setResult(null);
    search({ query:query.trim(), format:format === 'all' ? null : format, language:language === 'all' ? null : language, page:1 });
  }
  function pick(book, trigger) {
    const saved = entries.find(entry => entry.source_id === source.id && entry.reference === book.reference);
    openBook(saved ? { ...saved, remoteId:saved.id } : { ...book, source_id:source.id, source_name:source.name }, trigger);
  }
  return <div className="lb-online-catalog">
    <search aria-label="Z-Library">
      <form className="lb-online-search" method="post" action={'/api/v1' + path} onSubmit={submit}>
        <div className="lb-online-search-line">
          <Input ref={inputRef} name="query" type="search" label={t('书名、作者或 ISBN', 'Title, author or ISBN')} value={query}
            onChange={event => setQuery(event.target.value)} maxLength={200} disabled={action.busy} enterKeyHint="search" required/>
          <Button type="submit" variant="primary" disabled={action.busy}>{t('搜索', 'Search')}</Button>
        </div>
        <div className="lb-online-filters">
          {sources.length > 1 && <Choice label={t('书源账号', 'Source account')} value={source.id}
            options={sources.map(item => ({ value:item.id, label:item.name }))} onChange={id => { setSourceId(id); setResult(null); }} disabled={action.busy}/>}
          <Choice label={t('格式', 'Format')} options={formats} value={format} onChange={setFormat} disabled={action.busy}/>
          <Choice label={t('语言', 'Language')} options={languages} value={language} onChange={setLanguage} disabled={action.busy}/>
        </div>
      </form>
    </search>
    <Feedback error={action.error} t={t}/>
    <div aria-busy={action.busy}>
      {current && <>
        <p className="lb-muted" role="status">{current.books.length ? t('第 ' + current.page + ' 页', 'Page ' + current.page)
          : t('这一页没有匹配的 EPUB 或 PDF。', 'No matching EPUB or PDF books on this page.')}</p>
        <ul className="lb-online-books" role="list">
          {current.books.map(book => <li key={book.reference}>
            <div><strong>{book.title}</strong><small>{[book.author, book.language, book.year, book.format.toUpperCase()].filter(Boolean).join(' · ')}</small></div>
            <Button type="button" variant="secondary" disabled={action.busy} aria-label={t('下载', 'Download') + ' · ' + book.title}
              onClick={event => pick(book, event.currentTarget)}>{t('下载', 'Download')}</Button>
          </li>)}
        </ul>
        {(current.page > 1 || current.has_more) && <nav className="lb-online-pages" aria-label={t('搜索结果分页', 'Search result pages')}>
          <Button type="button" variant="secondary" disabled={action.busy || current.page === 1}
            onClick={() => search({ ...current.parameters, page:current.page - 1 })}>{t('上一页', 'Previous')}</Button>
          <Button type="button" variant="secondary" disabled={action.busy || !current.has_more}
            onClick={() => search({ ...current.parameters, page:current.page + 1 })}>{t('下一页', 'Next')}</Button>
        </nav>}
      </>}
      {action.busy && <p className="lb-muted" role="status">{t('正在搜索…', 'Searching…')}</p>}
    </div>
  </div>;
}
