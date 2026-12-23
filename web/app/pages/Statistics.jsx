import React, { useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Table } from "@cloudflare/kumo/components/table";
import ChevronLeftIcon from 'kubai-icons-react/line/icons/chevron-left';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import { Glyph } from '../Glyph.jsx';
import ReadingPlanProgress from "./ReadingPlanProgress.jsx";
import { Feedback, Modal, jsonRequest, readerURL, useAction, useResources } from "./PageParts.jsx";

const sources = ["/stats/daily", "/stats/books", "/stats/goal"];
const planSource = ["/plugins/reading-plan"];
const dayLength = 86400000;

function duration(seconds, t, precise = false) {
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  const parts = [];
  if (hours) parts.push(t(hours + " 小时", hours + " h"));
  if (minutes % 60 || !seconds) parts.push(t(minutes % 60 + " 分钟", minutes % 60 + " min"));
  if (seconds % 60 && (precise || !minutes)) parts.push(t(seconds % 60 + " 秒", seconds % 60 + " s"));
  return parts.join(" ");
}

function MetricTime({ seconds, t }) {
  const minutes = Math.floor(seconds / 60);
  return <>
    {minutes >= 60 && <span>{Math.floor(minutes / 60)} <small>{t("小时","h")}</small></span>}
    {(minutes % 60 > 0 || seconds === 0) && <span>{minutes % 60} <small>{t("分钟","min")}</small></span>}
    {seconds > 0 && seconds < 60 && <span>{seconds} <small>{t("秒","s")}</small></span>}
  </>;
}

function dailySeries(daily, end, period) {
  const recorded = new Map(daily.map(day => [day.day, day.seconds]));
  const first = Date.parse(end + "T00:00:00Z") - (period - 1) * dayLength;
  return Array.from({length: period}, (_, index) => {
    const date = new Date(first + index * dayLength);
    const key = date.toISOString().slice(0, 10);
    return {key, date, seconds: recorded.get(key) || 0};
  });
}

function DailyReading({ days, lang, t }) {
  const [picked, setPicked] = useState(days.length - 1);
  const selected = days[picked];
  const label = new Intl.DateTimeFormat(lang, {weekday: "short", month: "short", day: "numeric", timeZone: "UTC"});
  const short = new Intl.DateTimeFormat(lang, {month: "short", day: "numeric", timeZone: "UTC"});
  const highest = Math.max(...days.map(day => day.seconds));
  const half = [30,60,120,300,600,900,1800,3600,7200,14400,21600,43200].find(step => step * 2 >= highest) || Math.ceil(highest / 7200) * 3600;
  const readout = label.format(selected.date) + " · " + duration(selected.seconds, t, true);
  return <section className="stats-activity" aria-labelledby="activity-title">
    <div className="stats-chart-head"><h2 id="activity-title">{t("每日阅读", "Daily reading")}</h2>
      {highest > 0 && <div className="stats-day-controls">
        <button type="button" aria-label={t("前一天","Previous day")} disabled={!picked} onClick={() => setPicked(picked - 1)}><Glyph as={ChevronLeftIcon}/></button>
        <span className="stats-readout">{readout}</span>
        <button type="button" aria-label={t("后一天","Next day")} disabled={picked === days.length - 1} onClick={() => setPicked(picked + 1)}><Glyph as={ChevronRightIcon}/></button>
      </div>}
    </div>
    {highest > 0 ? <div className="stats-graph" style={{"--bar-count": days.length}}>
      <div className="stats-scale" aria-hidden="true"><span>{duration(half * 2,t)}</span><span>{duration(half,t)}</span><span>0</span></div>
      <div className="stats-plot">
        <div className="stats-bars" aria-hidden="true">{days.map((day, index) =>
          <div key={day.key} data-selected={index === picked || undefined}>
            <i data-empty={!day.seconds || undefined} style={{height: (day.seconds / (half * 2) * 100) + "%"}}/>
          </div>)}</div>
        <input type="range" min={0} max={days.length - 1} step={1} value={picked}
          aria-label={t("查看每日阅读时长","Explore daily reading time")} aria-valuetext={readout}
          onChange={e => setPicked(e.target.valueAsNumber)}/>
      </div>
      <div className="stats-axis" aria-hidden="true">
        {[0, Math.floor((days.length - 1) / 2), days.length - 1].map(index =>
          <span key={index}>{short.format(days[index].date)}</span>)}
      </div>
    </div> : <p className="stats-empty">{t("这段时间还没有阅读记录。","No reading recorded in this period.")}</p>}
    <details className="stats-breakdown"><summary>{t("逐日明细", "Daily breakdown")}</summary>
      <dl>{days.map(day => <div key={day.key}><dt><time dateTime={day.key}>{label.format(day.date)}</time></dt>
        <dd>{duration(day.seconds, t, true)}</dd></div>)}</dl>
    </details>
  </section>;
}

function StatisticsPage({ api, t, lang }) {
  const rows = useResources(api, sources), action = useAction();
  const planRows = useResources(api, planSource), plugin = planRows.data?.[0];
  const [period, setPeriod] = useState(7), [editing, setEditing] = useState(false);
  const [minutes, setMinutes] = useState("30"), [enabled, setEnabled] = useState(true);
  const [daily = [], books = [], goal] = rows.data || [];
  const days = goal ? dailySeries(daily, goal.day, period) : [];
  const target = (goal?.minutes || 0) * 60;
  function editGoal() { setMinutes(String(goal.minutes)); setEnabled(goal.enabled); setEditing(true); }
  async function save(event) {
    event.preventDefault();
    await action.run(async () => {
      await api("/stats/goal", jsonRequest("PUT", {minutes: Number(minutes), enabled}));
      setEditing(false); rows.reload(); planRows.reload();
    }, t("阅读目标已保存", "Reading goal saved"));
  }
  return <section className="lb-page stats-page" aria-labelledby="stats-title">
    <header className="lb-header"><h1 id="stats-title">{t("阅读统计", "Reading time")}</h1>
      <div className="stats-period" role="group" aria-label={t("统计周期", "Date range")}>
        {[7,30].map(value => <button key={value} type="button" aria-pressed={period === value}
          onClick={() => setPeriod(value)}>{t("近 " + value + " 天", "Last " + value + " days")}</button>)}
      </div>
    </header>
    <Feedback error={rows.error || (!editing && action.error)} notice={!editing && action.notice} retry={rows.error && rows.reload} t={t}/>
    {!rows.data && rows.loading && <p role="status">{t("正在加载统计…", "Loading statistics…")}</p>}
    {goal && <>
      <div className="stats-history">
        <dl className="stats-totals">
          <div><dt>{t("今天", "Today")}</dt><dd><MetricTime seconds={goal.today_seconds} t={t}/></dd></div>
          <div><dt>{t("近 " + period + " 天", "Last " + period + " days")}</dt><dd><MetricTime seconds={days.reduce((sum, day) => sum + day.seconds, 0)} t={t}/></dd></div>
          <div><dt>{t("连续阅读", "Reading streak")}</dt><dd><span>{goal.streak_days} <small>{t("天",goal.streak_days === 1 ? "day" : "days")}</small></span></dd></div>
        </dl>
        <DailyReading key={period + goal.day} days={days} lang={lang} t={t}/>
      </div>
      <section className="stats-goal" aria-labelledby="goal-title">
        <div><h2 id="goal-title">{t("每日阅读目标", "Daily reading goal")}</h2>
          <p>{goal.enabled ? t("每天 " + goal.minutes + " 分钟", goal.minutes + " min per day") : t("已暂停记录阅读时长", "Reading time tracking is paused")}</p></div>
        <Button variant="secondary" onClick={editGoal}>{t("调整目标", "Edit goal")}</Button>
        {goal.enabled && <div className="stats-goal-progress">
          <progress aria-label={t("今日目标进度", "Today's goal progress")} max={target} value={Math.min(goal.today_seconds, target)}/>
          <span>{goal.achieved ? t("今日已达标","Goal met today") : t("还差 " + duration(target - goal.today_seconds,t,true), duration(target - goal.today_seconds,t,true) + " to go")}</span>
        </div>}
      </section>
      {planRows.error && <Feedback error={t("无法读取读书计划。","Could not load your reading plan.")} retry={planRows.reload} t={t}/>}
      {planRows.loading && !planRows.data && <p role="status">{t("正在读取计划…","Loading plan…")}</p>}
      {plugin?.enabled && <section className="stats-goal" aria-labelledby="plan-title">
        <div><h2 id="plan-title">{t("读书计划","Reading plan")}</h2>{plugin.plan && <p>{plugin.plan.name}</p>}</div>
        <a href="/settings#reading-plan">{plugin.plan ? t("管理计划","Manage plan") : t("创建计划","Create plan")}</a>
        {plugin.plan && <><ReadingPlanProgress plan={plugin.plan} t={t}/>
          {!plugin.plan.tracking_enabled && <p>{t("阅读统计已暂停，新的阅读时长不会计入。","Reading activity is paused. New reading time will not be counted.")}</p>}
        </>}
      </section>}
      <section className="lb-section stats-books"><h2>{t("各书累计时长", "Time by book")}</h2>
        {books.length ? <div className="lb-table"><Table><Table.Header><Table.Row><Table.Head>{t("书名", "Book")}</Table.Head><Table.Head>{t("累计时长", "Total time")}</Table.Head></Table.Row></Table.Header>
          <Table.Body>{books.map(book => <Table.Row key={book.doc_id}><Table.Cell><a href={readerURL(book.doc_id, lang)}>{book.title}</a></Table.Cell><Table.Cell>{duration(book.seconds, t, true)}</Table.Cell></Table.Row>)}</Table.Body>
        </Table></div> : <p className="stats-empty">{t("阅读后，可以在这里查看各本书的时长。", "Your reading time for each book will appear here.")}</p>}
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
