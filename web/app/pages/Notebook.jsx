import React, { useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import NoteCardExport from "./NoteCardExport.jsx";
import { Button } from "@cloudflare/kumo/components/button";
import { Input, Textarea } from "@cloudflare/kumo/components/input";
import { MarkOptions } from "../MarkOptions.jsx";
import ArrowUpRightIcon from 'kubai-icons-react/line/icons/arrow-up-right';
import BookOpenIcon from 'kubai-icons-react/line/icons/book-open';
import ChevronLeftIcon from 'kubai-icons-react/line/icons/chevron-left';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import CheckIcon from 'kubai-icons-react/line/icons/check';
import HistoryIcon from 'kubai-icons-react/line/icons/history';
import ListIcon from 'kubai-icons-react/line/icons/list';
import SearchIcon from 'kubai-icons-react/line/icons/search';
import { Glyph } from '../Glyph.jsx';
import { Choice, Feedback, Modal, jsonRequest, readerURL, useAction, useResources } from "./PageParts.jsx";
import "./notebook.css";

const sources = ["/annotations", "/docs"];
const colors = {
  yellow: ["黄色", "Yellow"], green: ["绿色", "Green"],
  blue: ["蓝色", "Blue"], rose: ["玫红", "Rose"],
};

function recordTime(note) {
  // The API's unsuffixed timestamps are Unix seconds. Keep the source on each entry.
  for (const [key, scale, basis] of [
    ["created_at", 1000, "created"], ["created_at_ms", 1, "created"],
    ["updated_at", 1000, "updated"], ["updated_at_ms", 1, "updated"],
  ]) {
    const value = note[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    const ms = value * scale;
    if (Number.isFinite(new Date(ms).getTime())) return { ms, basis };
  }
  return null;
}

function calendarFormats(lang, zone) {
  let timeZone;
  try {
    timeZone = new Intl.DateTimeFormat(lang, { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  return {
    key: new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
    day: new Intl.DateTimeFormat(lang, { timeZone, dateStyle: "long" }),
    shortDay: new Intl.DateTimeFormat(lang, { timeZone, dateStyle: "medium" }),
    time: new Intl.DateTimeFormat(lang, { timeZone, timeStyle: "short" }),
    full: new Intl.DateTimeFormat(lang, { timeZone, dateStyle: "long", timeStyle: "short" }),
  };
}

function entriesLabel(n, t) {
  return t(n + " 条记录", n + (n === 1 ? " entry" : " entries"));
}

function groupByBook(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const id = entry.note.doc_id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(entry);
  }
  return groups;
}

function owns(note, userId, legacyPrivate) {
  return Boolean(userId && (note.author_id === userId || (legacyPrivate && !Object.hasOwn(note, "author_id"))));
}

function positionLabel(locator, t) {
  const fixed = locator?.kind === "fixed";
  const index = fixed ? locator.page : locator?.section;
  if (!Number.isInteger(index) || index < 0) return "";
  return fixed ? t("第 " + (index + 1) + " 页", "Page " + (index + 1)) : t("第 " + (index + 1) + " 节", "Section " + (index + 1));
}

function NoteCard({ entry, kinds, calendar, lang, t, compact, editable, onEdit, onCard }) {
  const { note, stamp } = entry;
  const color = Object.hasOwn(colors, note.color) ? note.color : "plain";
  const locator = note.locator_start;
  const position = positionLabel(locator, t);
  let timestamp = null;
  if (stamp) {
    const prefix = stamp.basis === "created" ? t("创建于", "Created") : t("更新于", "Updated");
    const full = prefix + " " + calendar.full.format(stamp.ms);
    timestamp = <time dateTime={new Date(stamp.ms).toISOString()} title={full} aria-label={full}>
      {prefix} {compact ? calendar.shortDay.format(stamp.ms) : calendar.time.format(stamp.ms)}
    </time>;
  }

  return <li className="nb-slip" data-note-color={color}>
    <article>
      <header className="nb-slip-meta">
        <span className="nb-locator">
          <span className="nb-chip" role="img" aria-label={colors[color] ? t(...colors[color]) : t("未指定颜色", "Unspecified color")}/>
          {kinds[note.type] || t("笔记", "Note")}{position && <><span aria-hidden="true">·</span>{position}</>}
        </span>
        {timestamp || (compact && <span>{t("日期未记录", "Date unavailable")}</span>)}
      </header>
      {note.quote && <blockquote dir="auto">{note.quote}</blockquote>}
      {note.note && <div className="nb-thought">
        {note.quote && <span className="nb-thought-label">{t("想法", "Reflection")}</span>}
        <p>{note.note}</p>
      </div>}
      {note.tags?.length > 0 && <ul className="nb-tags" aria-label={t("标签", "Tags")}>
        {note.tags.map(tag => <li key={tag}>#{tag}</li>)}
      </ul>}
      {note.conflict_of && <p className="nb-conflict">{t("冲突副本", "Conflicting copy")}</p>}
      <footer className="nb-slip-actions">
        <a href={readerURL(note.doc_id, lang, position ? locator : null)}>
          {position ? t("查看原文", "Go to passage") : t("打开书籍", "Open book")}<Glyph as={ArrowUpRightIcon} size={14}/>
        </a>
        <Button variant="ghost" onClick={() => onCard(note)}>{t("书摘卡片", "Quote card")}</Button>
        {editable && <Button variant="ghost" onClick={() => onEdit(note)}>{t("编辑笔记", "Edit note")}</Button>}
      </footer>
    </article>
  </li>;
}

function BookGroups({ entries, titles, userId, legacyPrivate, compact = false, ...props }) {
  const Heading = compact ? "h2" : "h3";
  const books = useMemo(() => groupByBook(entries), [entries]);
  return <div className={compact ? "nb-book-list" : "nb-stacks"}>
    {Array.from(books, ([id, group]) => <section key={id} className="nb-book">
      <header className="nb-book-heading">
        <Glyph as={BookOpenIcon} size={20}/>
        <Heading>{titles.get(id) || id}</Heading>
        {group.length > 1 && <span>{entriesLabel(group.length, props.t)}</span>}
      </header>
      <ul className="nb-slips">{group.map(entry => <NoteCard key={(entry.note.author_id || "") + "/" + entry.note.id}
        entry={entry} compact={compact} editable={owns(entry.note, userId, legacyPrivate)} {...props}/>)}</ul>
    </section>)}
  </div>;
}

function DateNavigator({ days, index, select, calendar, t }) {
  const label = t("笔记时间轴", "Note timeline");
  if (days.length === 1) return <div className="nb-one-day" role="group" aria-label={label}>
    <span className="nb-one-mark" aria-hidden="true"/>{t("仅这一天有记录", "Entries on one date")}
  </div>;
  const current = days[index];
  const first = calendar.shortDay.format(days[0].stamp.ms);
  const last = calendar.shortDay.format(days.at(-1).stamp.ms);
  const selectIndex = next => select(days[next].key);
  return <div className="nb-navigator" role="group" aria-label={label}>
    <div className="nb-axis-row">
      <Button variant="ghost" aria-label={t("上一个记录日", "Previous date with entries")} disabled={index === 0} onClick={() => selectIndex(index - 1)}>
        <Glyph as={ChevronLeftIcon} size={18}/>
      </Button>
      <div className="nb-track" style={{ "--nb-progress": (100 * index / (days.length - 1)) + "%" }}>
        <div className="nb-track-line" aria-hidden="true">
          {days.length <= 24 && days.map((day, i) => <i key={day.key} data-past={i <= index}/>)}
        </div>
        <input type="range" min={0} max={days.length - 1} step={1} value={index}
          aria-label={label} aria-valuetext={calendar.day.format(current.stamp.ms) + " · " + entriesLabel(current.entries.length, t)}
          aria-controls="nb-active-day" onChange={event => selectIndex(event.currentTarget.valueAsNumber)}/>
      </div>
      <Button variant="ghost" aria-label={t("下一个记录日", "Next date with entries")} disabled={index === days.length - 1} onClick={() => selectIndex(index + 1)}>
        <Glyph as={ChevronRightIcon} size={18}/>
      </Button>
    </div>
    <div className="nb-axis-labels"><span>{first}</span><span>{last}</span></div>
  </div>;
}

function NotebookPage({ api, user, lang, t, navigate }) {
  const route = useLocation();
  const [exported, setExported] = useState(null);
  const rows = useResources(api, sources), copy = useAction();
  const [query, setQuery] = useState(""), [type, setType] = useState("all"), [format, setFormat] = useState("md");
  const [view, setView] = useState("timeline"), [selectedDay, selectDay] = useState(null);
  const [editor, setEditor] = useState(null), [saving, setSaving] = useState(false), [saved, setSaved] = useState(false);
  const [annotations = [], books = []] = rows.data || [];
  const titles = useMemo(() => new Map(books.map(book => [book.id, book.title])), [books]);
  const calendar = useMemo(() => calendarFormats(lang, user?.tz), [lang, user?.tz]);
  const legacyPrivate = useMemo(() => annotations.every(note => !Object.hasOwn(note, "author_id")), [annotations]);
  const kinds = { note: t("笔记", "Note"), bookmark: t("书签", "Bookmark"), highlight: t("高亮", "Highlight") };
  const typeOptions = [
    { value: "all", label: t("全部类型", "All types") }, { value: "note", label: t("笔记", "Notes") },
    { value: "bookmark", label: t("书签", "Bookmarks") }, { value: "highlight", label: t("高亮", "Highlights") },
  ];
  const entries = useMemo(() => {
    const search = query.trim().toLocaleLowerCase(lang);
    return annotations.filter(note => !note.deleted_at && (type === "all" || note.type === type)
      && (!search || [titles.get(note.doc_id), note.note, note.quote, ...(note.tags || [])].some(value => value?.toLocaleLowerCase(lang).includes(search))))
      .map(note => ({ note, stamp: recordTime(note) }))
      .sort((a, b) => (b.stamp?.ms || 0) - (a.stamp?.ms || 0));
  }, [annotations, query, type, titles, lang]);

  const { days, undated } = useMemo(() => {
    const dates = new Map(), undated = [];
    for (const entry of entries) {
      if (!entry.stamp) { undated.push(entry); continue; }
      const key = calendar.key.format(entry.stamp.ms);
      if (!dates.has(key)) dates.set(key, { key, stamp: entry.stamp, entries: [] });
      dates.get(key).entries.push(entry);
    }
    // Entries are newest first. The slider runs from oldest on the left to newest on the right.
    return { days: [...dates.values()].reverse(), undated };
  }, [entries, calendar]);
  const selectedIndex = days.findIndex(day => day.key === selectedDay);
  const index = selectedIndex < 0 ? days.length - 1 : selectedIndex;
  const day = days[index];
  const dayEntries = day?.entries || undated;
  const onlyUpdated = day && dayEntries.every(entry => entry.stamp.basis === "updated");
  const onlyCreated = day && dayEntries.every(entry => entry.stamp.basis === "created");
  const filtered = !!query.trim() || type !== "all";

  function edit(note) {
    if (!owns(note, user?.id, legacyPrivate)) return;
    setSaved(false);
    setEditor({ note, text: note.note || "", color: Object.hasOwn(colors, note.color) ? note.color : "", style:note.style || "highlight", error: "" });
  }
  async function save(event) {
    event.preventDefault();
    if (!editor || saving || !owns(editor.note, user?.id, legacyPrivate)) return;
    const { note, text, color, style } = editor;
    const patch = { base_seq: note.seq };
    if (text !== (note.note || "")) patch.note = text;
    if (color && color !== note.color) patch.color = color;
    if (style !== (note.style || "highlight")) patch.style = style;
    if (patch.color === undefined && patch.note === undefined && patch.style === undefined) { setEditor(null); return; }
    setSaving(true);
    try {
      const updated = await api("/docs/" + encodeURIComponent(note.doc_id) + "/annotations/" + encodeURIComponent(note.id), jsonRequest("PATCH", patch));
      const stamp = updated && recordTime(updated);
      if (stamp) selectDay(calendar.key.format(stamp.ms));
      setEditor(null);
      setSaved(true);
      rows.reload();
    } catch (error) {
      setEditor(current => current && { ...current, error: error.message || String(error) });
    } finally {
      setSaving(false);
    }
  }

  function exportText() {
    if (format === "json") return JSON.stringify(entries.map(entry => entry.note), null, 2);
    return Array.from(groupByBook(entries), ([id, group]) => {
      const passages = group.map(({ note }) => [
        note.quote?.split("\n").map(line => "> " + line).join("\n"),
        note.note, note.tags?.map(tag => "#" + tag).join(" "),
      ].filter(Boolean).join("\n\n") || [kinds[note.type], positionLabel(note.locator_start, t)].filter(Boolean).join(" · "));
      return ["## " + (titles.get(id) || id), ...passages].join("\n\n");
    }).join("\n\n");
  }
  function download() {
    const url = URL.createObjectURL(new Blob([exportText()], { type: format === "json" ? "application/json" : "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = t("阅读笔记", "Reading notes") + "." + format;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const cardId = new URLSearchParams(route.search).get("card");
  const card = exported || (cardId && annotations.find(note => note.id === cardId)) || null;
  const sourceBook = card && books.find(book => book.id === card.doc_id);
  const cardTime = card && recordTime(card);
  function closeCard() {
    setExported(null);
    if (cardId) {
      const params = new URLSearchParams(route.search);
      params.delete("card");
      navigate("/notes" + (params.size ? "?" + params : ""), { replace: true });
    }
  }
  const groupProps = { titles, kinds, calendar, lang, t, userId: user?.id, legacyPrivate, onEdit: edit, onCard: setExported };
  return <section className="lb-page nb-page" aria-labelledby="notebook-title">
    <header className="nb-heading">
      <div className="nb-heading-title"><h1 id="notebook-title">{t("笔记", "Notebook")}</h1>
        {rows.data && <span>{entriesLabel(entries.length, t)}</span>}
      </div>
      <div className="nb-views" role="group" aria-label={t("笔记视图", "Notebook view")}>
        <Button variant="ghost" aria-pressed={view === "timeline"} onClick={() => setView("timeline")}><Glyph as={HistoryIcon} size={17}/>{t("时间轴", "Timeline")}</Button>
        <Button variant="ghost" aria-pressed={view === "list"} onClick={() => setView("list")}><Glyph as={ListIcon} size={17}/>{t("列表", "List")}</Button>
      </div>
    </header>
    <div className="nb-filters">
      <div className="nb-search"><Glyph as={SearchIcon} size={17}/>
        <Input type="search" aria-label={t("搜索笔记", "Search notes")} placeholder={t("搜索书名、摘录或想法", "Search books, passages or reflections")} value={query} onChange={event => setQuery(event.target.value)}/>
      </div>
      <Choice hideLabel label={t("类型", "Type")} value={type} onChange={setType} options={typeOptions}/>
    </div>
    <Feedback error={rows.error} retry={rows.error && rows.reload} notice={saved && t("笔记已保存", "Note saved")} t={t}/>
    {!rows.data && rows.loading && <p role="status">{t("正在加载笔记…", "Loading notes…")}</p>}
    {rows.data && (entries.length ? <>
      {view === "list" ? <BookGroups entries={entries} compact {...groupProps}/> : <>
        <section className="nb-journal" aria-labelledby="nb-day-heading">
          <header className="nb-day-heading" aria-live="polite" aria-atomic="true">
            <span>{onlyUpdated ? t("更新日期", "Date updated") : onlyCreated ? t("创建日期", "Date created") : t("记录日期", "Entry date")}</span>
            <div><h2 id="nb-day-heading">{day ? calendar.day.format(day.stamp.ms) : t("日期未记录", "Date unavailable")}</h2>
              {dayEntries.length < entries.length && <span>{entriesLabel(dayEntries.length, t)}</span>}</div>
          </header>
          <div id="nb-active-day" key={day?.key || "undated"} className={days.length > 1 ? "nb-day-pages nb-browsable" : "nb-day-pages"}
            role="region" aria-labelledby="nb-day-heading" tabIndex={days.length > 1 ? 0 : undefined}>
            <BookGroups entries={dayEntries} {...groupProps}/>
          </div>
          {day && <DateNavigator days={days} index={index} select={selectDay} calendar={calendar} t={t}/>}
        </section>
        {day && undated.length > 0 && <details className="nb-undated">
          <summary>{t("日期未记录", "Date unavailable")} · {entriesLabel(undated.length, t)}</summary>
          <BookGroups entries={undated} {...groupProps}/>
        </details>}
      </>}
      <section className="nb-export" aria-labelledby="nb-export-title">
        <h2 id="nb-export-title">{t("导出", "Export")} <span>{filtered ? t("筛选结果", "Matching entries") : t("全部笔记", "All entries")} · {entries.length}</span></h2>
        <div className="nb-export-actions">
          <Choice hideLabel label={t("导出格式", "Export format")} value={format} onChange={setFormat} options={[{value:"md",label:"Markdown"},{value:"json",label:"JSON"}]}/>
          <Button onClick={download}>{t("下载笔记", "Download notes")}</Button>
          <Button variant="ghost" disabled={copy.busy} onClick={() => copy.run(async () => {
            if (!navigator.clipboard) throw new Error(t("当前浏览器无法复制，请下载笔记。", "Clipboard access is unavailable. Download your notes instead."));
            await navigator.clipboard.writeText(exportText());
          }, t("已复制笔记", "Notes copied"))}>{t("复制笔记", "Copy notes")}</Button>
        </div>
        <Feedback error={copy.error} notice={copy.notice} t={t}/>
      </section>
    </> : <div className="nb-empty"><p>{filtered ? t("没有匹配的笔记。", "No matching notes.") : t("阅读时添加的笔记、高亮和书签会出现在这里。", "Notes, highlights and bookmarks you save while reading appear here.")}</p>
      {filtered && <Button variant="secondary" onClick={() => { setQuery(""); setType("all"); }}>{t("清除筛选", "Clear filters")}</Button>}
    </div>)}
    {cardId && rows.data && !card && <p role="status">{t("此笔记已移除或当前账号无法访问。", "This note has been removed or is unavailable to this account.")}</p>}
    <NoteCardExport note={card} book={sourceBook} user={user} lang={lang} t={t} close={closeCard}
      date={cardTime ? calendar.shortDay.format(cardTime.ms) : ""} position={card ? positionLabel(card.locator_start, t) : ""}/>
    <Modal open={!!editor} close={() => setEditor(null)} busy={saving} title={t("编辑笔记", "Edit note")}>
      {editor && <form className="lb-form nb-editor" onSubmit={save}>
        {editor.note.quote && <blockquote data-note-color={editor.color}>{editor.note.quote}</blockquote>}
        <Textarea label={t("笔记内容", "Note text")} maxLength={16000} rows={4} value={editor.text}
          onChange={event => setEditor({ ...editor, text: event.target.value })} autoFocus/>
        {editor.note.type !== "bookmark" && <MarkOptions lang={lang} style={editor.style} color={editor.color} legacy={!editor.note.style || editor.note.style === "highlight"}
          onStyle={style => setEditor({ ...editor, style })}/>}
        <fieldset className="nb-color-field"><legend>{t("便签颜色", "Note color")}</legend>
          <div className="nb-color-options">{Object.entries(colors).map(([color, labels]) => <label key={color} className="nb-color-option" data-note-color={color}>
            <input type="radio" name="nb-note-color" value={color} checked={editor.color === color}
              onChange={() => setEditor({ ...editor, color })}/>
            <span className="nb-swatch"><Glyph as={CheckIcon} size={14} strokeWidth={2.5}/></span>{t(...labels)}
          </label>)}</div>
        </fieldset>
        <Feedback error={editor.error} t={t}/>
        <div className="lb-actions"><Button type="button" variant="secondary" disabled={saving} onClick={() => setEditor(null)}>{t("取消", "Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={saving}>{t("保存", "Save")}</Button></div>
      </form>}
    </Modal>
  </section>;
}

export default function Notebook(props) { return <NotebookPage key={props.user?.id} {...props}/>; }
