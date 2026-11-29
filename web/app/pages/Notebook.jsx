import React, { useMemo, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input, Textarea } from "@cloudflare/kumo/components/input";
import { Choice, Feedback, Modal, jsonRequest, readerURL, useAction, useResources } from "./PageParts.jsx";

const sources = ["/annotations", "/docs"];

function NotebookPage({ api, lang, t }) {
  const rows = useResources(api, sources), action = useAction();
  const [query, setQuery] = useState(""), [type, setType] = useState("all"), [format, setFormat] = useState("md");
  const [editing, setEditing] = useState(null), [draft, setDraft] = useState("");
  const [annotations = [], books = []] = rows.data || [];
  const titles = useMemo(() => new Map(books.map(book => [book.id, book.title])), [books]);
  const kinds = { all:t("全部", "All types"), note:t("笔记", "Notes"), bookmark:t("书签", "Bookmarks"), highlight:t("高亮", "Highlights") };
  const results = useMemo(() => {
    const search = query.trim().toLocaleLowerCase(lang);
    return annotations.filter(note => !note.deleted_at && (type === "all" || note.type === type)
      && [titles.get(note.doc_id), note.note, note.quote, ...(note.tags || [])].some(value => (value || "").toLocaleLowerCase(lang).includes(search)));
  }, [annotations, type, query, titles, lang]);

  function exportText() {
    if (format === "json") return JSON.stringify(results, null, 2);
    return results.map(note => [
      "## " + (titles.get(note.doc_id) || note.doc_id),
      note.quote?.split("\n").map(line => "> " + line).join("\n"),
      note.note,
      note.tags?.map(tag => "#" + tag).join(" "),
    ].filter(Boolean).join("\n\n")).join("\n\n");
  }
  function download() {
    const url = URL.createObjectURL(new Blob([exportText()], { type: format === "json" ? "application/json" : "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = (lang === "zh-CN" ? "阅读笔记" : "Reading notes") + "." + format;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function save(event) {
    event.preventDefault();
    await action.run(async () => {
      await api("/docs/" + encodeURIComponent(editing.doc_id) + "/annotations/" + encodeURIComponent(editing.id),
        jsonRequest("PATCH", { note:draft, base_seq:editing.seq }));
      setEditing(null); rows.reload();
    }, t("笔记已保存", "Note saved"));
  }
  return <section className="lb-page" aria-labelledby="notebook-title">
    <header className="lb-header"><h1 id="notebook-title">{t("笔记", "Notebook")}</h1>
      {rows.data && <span className="lb-subtle">{t(`共 ${results.length} 条`, `${results.length} ${results.length === 1 ? "entry" : "entries"}`)}</span>}
    </header>
    <div className="lb-tools">
      <div className="lb-search"><Input type="search" label={t("搜索笔记", "Search notes")} value={query} onChange={e => setQuery(e.target.value)}/></div>
      <Choice label={t("类型", "Type")} value={type} onChange={setType} options={Object.entries(kinds).map(([value,label]) => ({value,label}))}/>
    </div>
    <Feedback error={rows.error || (!editing && action.error)} notice={!editing && action.notice} retry={rows.error && rows.reload} t={t}/>
    {!rows.data && rows.loading && <p role="status">{t("正在加载笔记…", "Loading notes…")}</p>}
    {rows.data && (results.length ? <>
      <ul className="lb-lines lb-notes">
        {results.map(note => {
          const position = note.locator_start, fixed = position.kind === "fixed", number = (fixed ? position.page : position.section) + 1;
          return <li key={note.id}>
            <div className="lb-row lb-between"><h2>{titles.get(note.doc_id) || note.doc_id}</h2>
              <small>{kinds[note.type]} · {fixed ? t(`第 ${number} 页`, `Page ${number}`) : t(`第 ${number} 节`, `Section ${number}`)}</small></div>
            {note.quote && <blockquote>{note.quote}</blockquote>}
            {note.note && <p className="lb-note-text">{note.note}</p>}
            {note.tags?.length > 0 && <small>{note.tags.join(" · ")}</small>}
            {note.conflict_of && <small>{t("冲突副本", "Conflicting copy")}</small>}
            <div className="lb-row lb-links"><a href={readerURL(note.doc_id, lang, position)}>{t("查看原文", "Go to passage")}</a>
              <Button variant="ghost" onClick={() => { setDraft(note.note || ""); setEditing(note); }}>{t("编辑笔记", "Edit note")}</Button></div>
          </li>;
        })}
      </ul>
      <div className="lb-tools">
        <Choice label={t("导出格式", "Export format")} value={format} onChange={setFormat} options={[{value:"md",label:"Markdown"},{value:"json",label:"JSON"}]}/>
        <Button onClick={download}>{t("下载笔记", "Download notes")}</Button>
        <Button variant="secondary" disabled={action.busy} onClick={() => action.run(async () => {
          if (!navigator.clipboard) throw new Error(t("当前浏览器无法复制，请下载笔记。", "Clipboard access is unavailable. Download your notes instead."));
          await navigator.clipboard.writeText(exportText());
        }, t("已复制笔记", "Notes copied"))}>{t("复制笔记", "Copy notes")}</Button>
      </div>
    </> : <p className="lb-empty">{annotations.length ? t("没有匹配的笔记。", "No matching notes.") : t("阅读时添加的笔记、高亮和书签会出现在这里。", "Notes, highlights and bookmarks you save while reading appear here.")}</p>)}
    <Modal open={!!editing} close={() => setEditing(null)} busy={action.busy} title={t("编辑笔记", "Edit note")}>
      <form className="lb-form" onSubmit={save}>
        {editing?.quote && <p className="lb-subtle">{editing.quote}</p>}
        <Textarea label={t("笔记内容", "Note text")} rows={5} value={draft} onChange={event => setDraft(event.target.value)} autoFocus/>
        <Feedback error={action.error} t={t}/>
        <div className="lb-actions"><Button type="button" variant="secondary" disabled={action.busy} onClick={() => setEditing(null)}>{t("取消", "Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={action.busy}>{t("保存", "Save")}</Button></div>
      </form>
    </Modal>
  </section>;
}

export default function Notebook(props) { return <NotebookPage key={props.user?.id} {...props}/>; }
