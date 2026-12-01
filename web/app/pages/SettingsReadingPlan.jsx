import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Feedback, jsonRequest, useAction, useResources } from "./PageParts.jsx";

import ReadingPlanProgress from "./ReadingPlanProgress.jsx";

const path = "/plugins/reading-plan";
const resources = [path];

function Editor({ plugin, api, t, reload, toggleRef }) {
  const plan = plugin.plan;
  const [draft, setDraft] = useState(null);
  const action = useAction();
  const [notice, setNotice] = useState("");
  const inputRef = useRef(null), editRef = useRef(null), focusNext = useRef("");
  useLayoutEffect(() => {
    const next = focusNext.current;
    const target = next === "input" ? inputRef.current :
      next === "edit" ? editRef.current : next === "toggle" ? toggleRef.current : null;
    if (target) { target.focus(); focusNext.current = ""; }
  });
  function edit() {
    setNotice(""); focusNext.current = "input"; setDraft(current);
  }
  function discard() {
    focusNext.current = plan ? "edit" : plugin.enabled ? "input" : "toggle";
    setNotice(t("已放弃草稿。","Draft discarded.")); setDraft(null);
  }
  const current = {name:plan?.name ?? "", minutes:String(plan?.minutes ?? 20), revision:plugin.revision};
  const values = draft ?? current;
  const editing = !!draft || (plugin.enabled && !plan);
  const changed = draft && draft.revision !== plugin.revision;
  function update(field, value) {
    setDraft(old => ({...(old ?? current), [field]:value}));
  }
  function save(event) {
    event.preventDefault();
    action.run(async () => {
      try {
        await api("/reading-plan", jsonRequest("PUT", {name:values.name.trim(), minutes:Number(values.minutes), revision:values.revision}));
      } catch (error) {
        if (error.status !== 409) throw error;
        reload();
        return;
      }
      focusNext.current = "edit";
      setNotice(t("读书计划已保存。","Reading plan saved."));
      setDraft(null);
      reload();
    });
  }
  if (!plugin.enabled && !draft && !notice) return null;
  return <div className="reading-plan-body">
    {plan && <div className="st-row"><div className="st-item-text">
      <strong>{plan.name}</strong>
      <small><time dateTime={plan.day}>{plan.day}</time></small>
      <ReadingPlanProgress {...{plan,t}}/>
      {!plan.tracking_enabled && <small>{t("阅读统计已暂停，新的阅读时长不会计入。", "Reading activity is paused. New reading time will not be counted.")}</small>}
    </div>{!editing && <Button ref={editRef} variant="secondary" onClick={edit}>{t("编辑计划", "Edit plan")}</Button>}</div>}
    {editing && <form className="st-stack" onSubmit={save}>
      <Input ref={inputRef} disabled={action.busy} label={t("计划名称", "Plan name")} value={values.name} onChange={e=>update("name", e.target.value)} required maxLength={100}/>
      <Input disabled={action.busy} label={t("每日阅读分钟数", "Daily reading minutes")} type="number" min={1} max={1440} step={1}
        value={values.minutes} onChange={e=>update("minutes", e.target.value)} required/>
      {changed && <div role="status"><p>{t("另一台设备已更改计划。草稿仍保留。","The plan changed on another device. Your draft is still here.")}</p>
        <div className="lb-actions">
          {plugin.enabled && <Button type="button" variant="secondary" onClick={()=>setDraft({...draft,revision:plugin.revision})}>{t("继续编辑草稿","Keep editing draft")}</Button>}
          <Button type="button" variant="secondary" onClick={discard}>{t("放弃草稿","Discard draft")}</Button>
        </div></div>}
      <div className="lb-actions"><Button type="submit" variant="primary" disabled={action.busy || changed || !plugin.enabled || !values.name.trim()}>
        {plan ? t("保存计划", "Save plan") : t("创建计划", "Create plan")}
      </Button></div>
    </form>}
    <Feedback error={action.error} notice={notice} retry={reload} t={t}/>
  </div>;
}

function OnlinePlan({ api, t }) {
  const resource = useResources(api, resources), action = useAction();
  const plugin = resource.data?.[0];
  const toggleRef = useRef(null);
  useEffect(() => {
    window.addEventListener("focus", resource.reload);
    return () => window.removeEventListener("focus", resource.reload);
  }, [resource.reload]);
  function toggle(enabled) {
    action.run(async () => {
      await api(path, jsonRequest("PUT", {enabled, revision:plugin.revision}));
      resource.reload();
    });
  }
  return <>
    {plugin && <div className="st-box">
      <div className="st-row"><span>{t("启用读书计划", "Enable reading plan")}</span>
        <Switch ref={toggleRef} aria-label={t("启用读书计划", "Enable reading plan")} checked={plugin.enabled}
          disabled={action.busy || resource.loading} onCheckedChange={toggle}/></div>
      <Editor {...{plugin, api, t}} reload={resource.reload} toggleRef={toggleRef}/>
    </div>}
    {resource.loading && !plugin && <p role="status">{t("正在读取计划…", "Loading plan…")}</p>}
    <Feedback error={action.error || resource.error} retry={resource.reload} t={t}/>
  </>;
}

export default function SettingsReadingPlan({ api, t, offline, headingRef }) {
  return <section className="st-group"><h2 ref={headingRef} id="reading-plan" tabIndex={-1} className="st-deep-target">{t("读书计划", "Reading plan")}</h2>
    {offline ? <p className="st-hint">{t("联网后可查看和管理读书计划。", "Connect to view and manage your reading plan.")}</p> :
      <OnlinePlan {...{api,t}}/>}
  </section>;
}
