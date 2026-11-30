import React, { useEffect, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Empty } from '@cloudflare/kumo/components/empty';
import { Pagination } from '@cloudflare/kumo/components/pagination';
import { locationIndex, readerPath } from '../../../client/web/src/model.ts';

export function SearchScope({ scope, hiddenCount, clear, t }) {
  if (!scope.length) return null;
  return <div className="lb-search-scope">
    <div><span>{scope.join(' · ')}</span>{hiddenCount > 0 && <p role="status">{t(
      '当前范围外，另有 ' + hiddenCount + ' 本书匹配',
      hiddenCount + (hiddenCount === 1 ? ' matching book is' : ' matching books are') + ' outside this scope.'
    )}</p>}</div>
    <Button variant="ghost" onClick={clear}>{t('搜索整个书架', 'Search entire shelf')}</Button>
  </div>;
}

function Highlight({ text, query }) {
  const at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (at < 0) return text;
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>;
}

function TitleResults({ books, query, lang, remember, t }) {
  const [page, setPage] = useState(1), perPage = 8;
  const current = Math.min(page, Math.ceil(books.length / perPage));
  if (!books.length) return null;
  return <section aria-labelledby="lb-title-results">
    <h2 id="lb-title-results">{t('书名与作者', 'Titles and authors')} <small>{books.length}</small></h2>
    <ul>{books.slice((current - 1) * perPage, current * perPage).map(book => <li key={book.id}>
      <a className="lb-hit-book" href={readerPath(book.id, lang)} onClick={() => remember(book.id)}>
        <strong><Highlight text={book.title} query={query}/></strong>
        {book.authors && <span><Highlight text={book.authors} query={query}/></span>}
      </a>
    </li>)}</ul>
    {books.length > perPage && <Pagination page={current} setPage={setPage} perPage={perPage} totalCount={books.length}
      labels={{navigation:t('书名结果翻页', 'Title result pages'), previousPage:t('上一页', 'Previous page'), nextPage:t('下一页', 'Next page')}}>
      <Pagination.Info>{({pageShowingRange}) => pageShowingRange}</Pagination.Info><Pagination.Controls controls="simple"/>
    </Pagination>}
  </section>;
}

function PassageResults({ title, id, groups, query, lang, remember, t }) {
  if (!groups.size) return null;
  return <section aria-labelledby={id}><h2 id={id}>{title}</h2>
    {Array.from(groups, ([doc, hits]) => <div className="lb-hit-group" key={doc}>
      <h3>{hits[0].title}</h3><ul>{hits.map((hit, index) => {
        const at = locationIndex(hit.locator) + 1;
        const location = hit.locator.kind === 'fixed' ? t('第 ' + at + ' 页', 'Page ' + at) : t('第 ' + at + ' 节', 'Section ' + at);
        return <li key={index}><a href={readerPath(doc, lang, hit.locator)} onClick={() => remember(doc)}>
          <small>{location}</small><span><Highlight text={hit.quote} query={query}/></span>
        </a></li>;
      })}</ul>
    </div>)}
  </section>;
}

// Mounted with a new key for each query and library revision. Requests from an old search never append here.
export default function ShelfSearch({ query, api, byId, titleBooks, visibleIds, scope, clear, scopeLoading, t, lang, remember }) {
  const [hits, setHits] = useState([]), [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true), [more, setMore] = useState(false);
  const [error, setError] = useState(''), [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const page = await api('/search?q=' + encodeURIComponent(query) + (offset ? '&offset=' + offset : ''), {signal:controller.signal});
        if (controller.signal.aborted) return;
        setHits(old => offset ? old.concat(page) : page);
        // Earlier servers always returned the first 100 rows and omitted the source.
        setMore(page.length === 100 && Boolean(page[0]?.source));
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message || String(e));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, offset || retry ? 0 : 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, query, offset, retry]);

  if (!query) return <p className="lb-muted">{t('输入文字，搜索书名和书中内容', 'Enter text to search titles and passages.')}</p>;
  if (scopeLoading) return <p className="lb-muted" role="status">{t('正在打开分类…', 'Opening category…')}</p>;
  const titles = new Map(titleBooks.map(book => [book.id, book])), text = new Map(), notes = new Map(), other = new Map(), hidden = new Set();
  for (const hit of hits) {
    const book = byId.get(hit.doc_id);
    if (!book) continue;
    if (hit.source === 'metadata') {
      titles.set(book.id, book);
    } else if (!visibleIds.has(book.id)) {
      hidden.add(book.id);
    } else {
      const group = hit.source === 'part' ? text : hit.source === 'annotation' ? notes : other;
      if (!group.has(book.id)) group.set(book.id, []);
      group.get(book.id).push(hit);
    }
  }
  const matchedBooks = [];
  for (const book of titles.values()) {
    if (visibleIds.has(book.id)) matchedBooks.push(book);
    else hidden.add(book.id);
  }
  const any = matchedBooks.length || text.size || notes.size || other.size;
  const props = {query, lang, t, remember};
  return <div className="lb-search-hits">
    <SearchScope {...{scope, clear, t}} hiddenCount={hidden.size}/>
    <TitleResults books={matchedBooks} {...props}/>
    <PassageResults title={t('书中正文', 'Book text')} id="lb-text-results" groups={text} {...props}/>
    <PassageResults title={t('笔记与划线', 'Notes and highlights')} id="lb-note-results" groups={notes} {...props}/>
    <PassageResults title={t('索引匹配', 'Indexed matches')} id="lb-indexed-results" groups={other} {...props}/>
    {error && <div className="lb-shelf-error" role="alert">{error}<Button variant="ghost" onClick={() => {
      setError(''); setLoading(true); setRetry(n => n + 1);
    }}>{t('重试', 'Retry')}</Button></div>}
    {loading && <p className="lb-muted" role="status">{t('正在搜索正文…', 'Searching book text…')}</p>}
    {!any && !loading && !error && <Empty size="sm" title={more ? t('本批结果均在当前范围外', 'These matches are outside this scope')
      : scope.length ? t('当前范围内暂无匹配', 'No matches in this scope') : t('没有找到匹配结果', 'No matches found')}/>}
    {more && !loading && !error && <Button className="lb-more-hits" variant="secondary" onClick={() => {
      setLoading(true); setOffset(hits.length);
    }}>{t('继续查找', 'Find more matches')}</Button>}
  </div>;
}
