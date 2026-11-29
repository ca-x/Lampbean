import React, { useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Table } from "@cloudflare/kumo/components/table";
import { Choice, Feedback, Modal, jsonRequest, readerURL, useAction, useResources } from "./PageParts.jsx";

const sources = ["/stats/daily", "/stats/books", "/stats/goal"];

function StatisticsPage({ api, t, lang }) {
  const rows = useResources(api, sources), action = useAction();
  const [period, setPeriod] = useState("7"), [editing, setEditing] = useState(false);
  const [minutes, setMinutes] = useState("30"), [enabled, setEnabled] = useState(true);
  const [daily = [], books = [], goal] = rows.data || [];
  const dayLength = 86400000;
  const recorded = new Map(daily.map(day => [day.day, day.seconds]));
  const days = goal ? Array.from({ length:Number(period) }, (_, index) => {
    const date = new Date(Date.parse(goal.day + "T00:00:00Z") - (Number(period) - index - 1) * dayLength);
    const day = date.toISOString().slice(0, 10);
    return { day, seconds:recorded.get(day) || 0 };
  }) : [];
  const peak = Math.max(1, ...days.map(day => day.seconds));
  function duration(seconds) {
    const value = Math.round(seconds / 60);
    if (seconds > 0 && value === 0) return t("不足 1 分钟", "Under 1 min");
    return t(`${value} 分钟`, `${value} min`);
  }
  const dayName = value => new Intl.DateTimeFormat(lang, { month:"short", day:"numeric", timeZone:"UTC" }).format(new Date(value + "T00:00:00Z"));
  async function save(event) {
    event.preventDefault();
    await action.run(async () => {
      await api("/stats/goal", jsonRequest("PUT", { minutes:Number(minutes), enabled }));
      setEditing(false); rows.reload();
    }, t("阅读目标已保存", "Reading goal saved"));
  }
  return <section className="lb-page" aria-labelledby="stats-title">
    <header className="lb-header"><h1 id="stats-title">{t("阅读统计", "Reading time")}</h1>
      <Choice label={t("统计周期", "Date range")} hideLabel value={period} onChange={setPeriod}
        options={[{value:"7",label:t("近 7 天", "Last 7 days")},{value:"30",label:t("近 30 天", "Last 30 days")}]}/></header>
    <Feedback error={rows.error || (!editing && action.error)} notice={!editing && action.notice} retry={rows.error && rows.reload} t={t}/>
    {!rows.data && rows.loading && <p role="status">{t("正在加载统计…", "Loading statistics…")}</p>}
    {goal && <>
      <section className="lb-surface lb-section">
        <div className="lb-metrics">
          <div><small>{t("今天", "Today")}</small><strong>{duration(goal.today_seconds)}</strong></div>
          <div><small>{t("所选时段", "Selected period")}</small><strong>{duration(days.reduce((sum, day) => sum + day.seconds, 0))}</strong></div>
          <div><small>{t("连续达标", "Goal streak")}</small><strong>{t(`${goal.streak_days} 天`, `${goal.streak_days} ${goal.streak_days === 1 ? "day" : "days"}`)}</strong></div>
        </div>
        <div role="img" aria-label={t("每日阅读时长，逐日明细见下方。", "Daily reading time. Exact values are in the daily breakdown below.")} className="lb-chart">
          {days.map(day => <span key={day.day} data-empty={!day.seconds} title={dayName(day.day) + " · " + duration(day.seconds)} style={{height:(day.seconds / peak * 100) + "%"}}/>)}
        </div>
        <div className="lb-axis"><span>{dayName(days[0].day)}</span><span>{dayName(goal.day)}</span></div>
        <details><summary>{t("逐日明细", "Daily breakdown")}</summary><dl>{days.map(day => <div className="lb-row lb-between" key={day.day}>
          <dt>{dayName(day.day)}</dt><dd>{duration(day.seconds)}</dd></div>)}</dl></details>
      </section>
      <section className="lb-section">
        <div className="lb-row lb-between"><div className="lb-row-text"><h2>{t("每日阅读目标", "Daily reading goal")}</h2>
          <small>{goal.enabled ? t(`每天 ${goal.minutes} 分钟`, `${goal.minutes} min per day`) : t("已暂停记录阅读时长", "Reading time tracking is paused")}</small></div>
          <Button variant="secondary" onClick={() => {setMinutes(String(goal.minutes)); setEnabled(goal.enabled); setEditing(true);}}>{t("调整目标", "Edit goal")}</Button></div>
        {goal.enabled && <progress aria-label={t("今日目标进度", "Today's goal progress")} max={goal.minutes * 60} value={Math.min(goal.today_seconds, goal.minutes * 60)}/>}
      </section>
      <section className="lb-section"><h2>{t("各书累计时长", "Time by book")}</h2>
        {books.length ? <div className="lb-table"><Table><Table.Header><Table.Row><Table.Head>{t("书名", "Book")}</Table.Head><Table.Head>{t("累计时长", "Reading time")}</Table.Head></Table.Row></Table.Header>
          <Table.Body>{books.map(book => <Table.Row key={book.doc_id}><Table.Cell><a href={readerURL(book.doc_id, lang)}>{book.title}</a></Table.Cell><Table.Cell>{duration(book.seconds)}</Table.Cell></Table.Row>)}</Table.Body>
        </Table></div> : <p className="lb-empty">{t("阅读后，可以在这里查看各本书的时长。", "Your reading time for each book will appear here.")}</p>}
      </section>
    </>}
    <Modal open={editing} close={() => setEditing(false)} title={t("调整阅读目标", "Edit reading goal")} busy={action.busy}>
      <form className="lb-form" onSubmit={save}>
        <Input type="number" label={t("每天的目标分钟数", "Daily target in minutes")} min={1} max={1440} step={1} required value={minutes} onChange={e => setMinutes(e.target.value)}/>
        <Switch label={t("记录阅读时长", "Track reading time")} checked={enabled} onCheckedChange={setEnabled}/>
        <Feedback error={action.error} t={t}/>
        <div className="lb-actions"><Button type="button" variant="secondary" onClick={() => setEditing(false)} disabled={action.busy}>{t("取消", "Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={action.busy}>{t("保存", "Save")}</Button></div>
      </form>
    </Modal>
  </section>;
}

export default function Statistics(props) { return <StatisticsPage key={props.user?.id} {...props}/>; }
