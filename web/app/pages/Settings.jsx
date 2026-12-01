import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@cloudflare/kumo/components/button";
import { Tabs } from "@cloudflare/kumo/primitives/tabs";
import { Avatar } from "../ProfileMenu.jsx";
import { Choice, Feedback, jsonRequest, useAction, useResources } from "./PageParts.jsx";
import { NoteCardSettings } from "./NoteCardPictures.jsx";
import SettingsConnection from "./SettingsConnection.jsx";
import SettingsDictionary from "./SettingsDictionary.jsx";
import { dictionaryState, watchDictionary } from "../../assets/reader-dictionary.js";
import { shelfSession } from "../../assets/offline.js";
import SettingsFonts from "./SettingsFonts.jsx";
import SettingsLibrary from "./SettingsLibrary.jsx";
import SettingsAssistant, { useAssistantSettings } from "./SettingsAssistant.jsx";
import SettingsAbout from "./SettingsAbout.jsx";
import SettingsMcp from "./SettingsMcp.jsx";
import SettingsPlugins from "./SettingsPlugins.jsx";
import { deviceHash, deviceKinds } from "../library/DeviceSend.jsx";
import SettingsTimeZone from "./SettingsTimeZone.jsx";
import { watchLibrary } from "../libraryEvents.js";
import { useEink } from "../useEink.js";
import { usePreference } from "../library/preferences.js";
import { materials, shelfDepths, shelfBackboards, resolveShelfBackboard } from "../../../client/web/src/model.ts";
import "./settings.css";

const jobPaths = ["/jobs"], ocrPaths = ["/docs", "/ocr/languages"];

function Recognition({ api, t }) {
  const options = useResources(api, ocrPaths), jobs = useResources(api, jobPaths), action = useAction();
  const [selected, setSelected] = useState(""), [language, setLanguage] = useState("");
  const [books = [], languages = []] = options.data || [];
  const documents = books.filter(book => book.kind === "fixed");
  const doc = documents.find(book => book.id === selected)?.id || documents[0]?.id || "";
  const lang = languages.includes(language) ? language : languages.includes("eng") ? "eng" : languages[0] || "";
  const tasks = jobs.data?.[0] || [], active = tasks.some(task => ["pending","running"].includes(task.state));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(jobs.reload, 30000);
    return () => clearInterval(timer);
  }, [active, jobs.reload]);
  useEffect(() => watchLibrary(events => {
    if (events.has("doc.progress") || events.has("refresh")) jobs.reload();
    if (events.has("doc.ready") || events.has("refresh")) options.reload();
  }), [jobs.reload, options.reload]);
  const states = { pending:t("排队中","Queued"), running:t("进行中","Running"), paused:t("已暂停","Paused"), done:t("已完成","Complete"), failed:t("失败","Failed"), cancelled:t("已取消","Cancelled") };
  const operations = { pause:t("暂停","Pause"), resume:t("继续","Resume"), retry:t("重试","Retry"), cancel:t("取消任务","Cancel task") };
  function perform(id, op) {
    action.run(async () => {await api("/jobs/" + encodeURIComponent(id) + "/" + op, {method:"POST"}); jobs.reload();});
  }
  return <section className="lb-section"><h2>{t("文字识别", "Text recognition")}</h2>
    {options.data && (documents.length && languages.length ? <form className="lb-tools" onSubmit={event => {
      event.preventDefault();
      action.run(async () => {await api("/docs/" + encodeURIComponent(doc) + "/ocr?lang=" + encodeURIComponent(lang), {method:"POST"}); jobs.reload();}, t("已加入识别队列","Recognition queued"));
    }}>
      <Choice label={t("文档","Document")} value={doc} options={documents.map(book => ({value:book.id,label:book.title}))} onChange={setSelected}/>
      <Choice label={t("识别语言","Recognition language")} value={lang} options={languages.map(value => ({value,label:value}))} onChange={setLanguage}/>
      <Button type="submit" disabled={action.busy}>{t("识别文字","Recognize text")}</Button>
    </form> : <p className="lb-subtle">{!languages.length ? t("当前书库没有安装 OCR 识别语言。","This library has no OCR languages installed.") : t("导入固定版式文档后即可识别文字。","Import a fixed-layout document to recognize its text.")}</p>)}
    <div className="lb-row lb-between"><h3>{t("任务", "Tasks")}</h3><Button variant="ghost" onClick={jobs.reload}>{t("刷新","Refresh")}</Button></div>
    <Feedback error={options.error || jobs.error || action.error} notice={action.notice} retry={(options.error || jobs.error) && (() => {options.reload();jobs.reload();})} t={t}/>
    {jobs.data && !tasks.length && <p className="lb-empty">{t("暂无任务", "No tasks")}</p>}
    <ul className="lb-lines">{tasks.map(task => {
      const controls = ["pending","running"].includes(task.state) ? ["pause","cancel"] : task.state === "paused" ? ["resume","cancel"] : task.state === "failed" ? ["retry"] : [];
      return <li className="lb-section" key={task.id}><div className="lb-row lb-between"><strong className="lb-row-text">{books.find(book => book.id === task.doc_id)?.title || task.doc_id}</strong>
        <small>{states[task.state]} · {task.lang} · {task.progress}%</small></div>
        {task.error && <p className="lb-subtle">{task.error}</p>}
        {controls.length > 0 && <div className="lb-row">{controls.map(op => <Button variant="secondary" key={op} disabled={action.busy} onClick={() => perform(task.id,op)}>{operations[op]}</Button>)}</div>}
      </li>;
    })}</ul>
  </section>;
}

function ShelfAppearance({t}) {
  const [material, setMaterial] = usePreference("material", materials);
  const [depth, setDepth] = usePreference("shelf-tiers", shelfDepths);
  const [backboard, setBackboard] = usePreference("shelf-backboard", shelfBackboards, value => resolveShelfBackboard(value, material));
  const materialLabels = {
    oak:t("浅橡木", "Light oak"), walnut:t("胡桃木", "Walnut"), metal:t("哑光钢", "Matte steel"),
    glass:t("磨砂玻璃", "Frosted glass"), enamel:t("馆藏绿漆", "Library enamel"),
  };
  const depthLabel = t("每组层数", "Shelves per group"), materialLabel = t("层板材质", "Shelf material");
  const backboardLabel = t("实木背板", "Wood backing");
  return <section className="st-group"><h2>{t("书架显示", "Bookshelf display")}</h2>
    <div className="st-box">
      <div className="st-row"><div className="st-item-text"><strong>{depthLabel}</strong>
        <small>{t("适用于层板和纯封面视图。", "Applies to the shelf and cover views.")}</small></div>
        <Choice hideLabel label={depthLabel} value={depth} onChange={setDepth} options={shelfDepths.map(value=>({
          value, label:value==="continuous" ? t("连续展示", "Continuous") : t(value+" 层", value+(value==="1" ? " shelf" : " shelves")),
        }))}/>
      </div>
      <div className="st-row"><strong>{materialLabel}</strong>
        <Choice hideLabel label={materialLabel} value={material} onChange={setMaterial}
          options={materials.map(value=>({value, label:materialLabels[value]}))}/>
      </div>
      <div className="st-row"><div className="st-item-text"><strong>{backboardLabel}</strong>
        <small>{t("层板视图的背板可独立选择浅色或深色木纹。", "Choose light or dark wood behind covers in the shelf view.")}</small></div>
        <Choice hideLabel label={backboardLabel} value={backboard} onChange={setBackboard}
          options={[{value:"off", label:t("无背板", "No backing")}, {value:"light", label:t("浅色木纹", "Light wood")}, {value:"dark", label:t("深色木纹", "Dark wood")}]}/>
      </div>
    </div>
  </section>;
}

function General({ api, user, lang, t, navigate, refreshUser, status, appearance, setAppearance, setLang, signOut, offline, cardHeading }) {
  const eink = useEink();
  const savedZone = user.tz || "UTC";
  const [zone, setZone] = useState(savedZone);
  const action = useAction();
  const unavailable = offline && status.mode === "server";
  useEffect(() => setZone(savedZone), [savedZone]);
  function saveTimeZone() {
    action.run(async () => {
      await api("/me", jsonRequest("PATCH", { tz: zone }));
      await refreshUser();
    }, t("时区已保存", "Time zone saved"));
  }
  return <div className="st-stack">
    <section className="st-group">
      <h2>{t("界面与阅读", "Interface and reading")}</h2>
      <div className="st-box">
        <div className="st-row"><strong>{t("界面语言", "Language")}</strong>
          <Choice hideLabel label={t("界面语言", "Language")} value={lang} onChange={setLang}
            options={[{ value: "zh-CN", label: "简体中文" }, { value: "en", label: "English" }]}/>
        </div>
        <div className="st-row"><strong>{t("外观", "Appearance")}</strong>
          <Choice hideLabel label={t("外观", "Appearance")} value={appearance} onChange={setAppearance}
            options={[{ value: "system", label: t("跟随系统", "System") }, { value: "light", label: t("浅色", "Light") }, { value: "dark", label: t("深色", "Dark") }]}/>
        </div>
        <div className="st-row">
          <div className="st-item-text"><strong>{t("墨水屏模式", "E-ink mode")}</strong>
            <small>{t("此设备使用高对比界面，并关闭过渡动画。", "Use high contrast and turn off transitions on this device.")}</small></div>
          <Choice hideLabel label={t("墨水屏模式", "E-ink mode")} value={eink ? "on" : "off"} onChange={v => window.lampbeanDisplay.set(v === "on")}
            options={[{ value: "off", label: t("关闭", "Off") }, { value: "on", label: t("开启", "On") }]}/>
        </div>
        <div className="st-row st-time-row">
          <div className="st-item-text"><strong>{t("阅读统计时区", "Reading time zone")}</strong>
            <small>{t("用于划分每日阅读记录。", "Sets the day boundary for your reading activity.")}</small></div>
          <div className="st-zone-controls">
            <SettingsTimeZone value={zone} savedValue={savedZone} onChange={setZone} disabled={unavailable || action.busy} lang={lang} t={t}/>
            {zone !== savedZone && <Button variant="primary" disabled={unavailable || action.busy} onClick={saveTimeZone}>{t("保存时区", "Save time zone")}</Button>}
          </div>
        </div>
      </div>
      <Feedback error={action.error} notice={action.notice} t={t}/>
    </section>
    <ShelfAppearance t={t}/>
    <NoteCardSettings user={user} t={t} headingRef={cardHeading}/>
    <section className="st-group"><h2>{t("账号", "Account")}</h2>
      <div className="st-box"><div className="st-row st-account">
        <div className="st-person"><Avatar user={user}/>
          <div className="st-item-text"><strong>{user.nickname || user.name}</strong>
            <small>{user.role === "admin" ? t("管理员", "Administrator") : t("成员", "Member")}</small></div>
        </div>
        <div className="st-row-actions">
          <Button variant="secondary" onClick={() => navigate("/settings#account")}>{t("个人资料", "Profile")}</Button>
          {status.mode === "server" && user.role === "admin" && <Button variant="ghost" onClick={() => navigate("/admin")}>{t("管理成员", "Manage members")}</Button>}
          {status.mode === "server" && <Button variant="ghost" disabled={action.busy} onClick={() => action.run(signOut)}>{t("退出登录", "Sign out")}</Button>}
        </div>
      </div></div>
    </section>
  </div>;
}

const tabs = [
  ["general", "通用", "General"], ["fonts", "字体管理", "Fonts"], ["dictionary", "词典", "Dictionaries"], ["library", "书库整理", "Library"],
  ["plugins", "插件", "Plugins"], ["assistant", "阅读助手", "Reading assistant"], ["connection", "连接与设备", "Connections"],
  ["mcp", "MCP", "MCP"], ["ocr", "文字识别", "OCR"], ["about", "关于", "About"],
];

function SettingsPage(props) {
  const { t, navigate, offline, status } = props;
  const location = useLocation(), connection = useRef(null), fonts = useRef(null), plugins = useRef(null);
  const readingPlan = useRef(null), downloadHistory = useRef(null), cardHeading = useRef(null), tabList = useRef(null);
  const deviceHeading = useRef(null);
  const assistant = useAssistantSettings(props.api, offline, props.user.id);
  const [dictionary, setDictionary] = useState(null), [dictionaryError, setDictionaryError] = useState(false);
  const hash = location.hash.slice(1);
  const deviceKind = deviceKinds.find(kind => deviceHash(kind) === hash);
  const devicePanel = deviceKind || hash === "send-to-e-readers";
  const dictionaryEnabled = dictionary?.enabled === true;
  const assistantEnabled = assistant.value?.enabled === true;
  const visibleTabs = tabs.filter(([key]) =>
    (key !== "dictionary" || dictionaryEnabled) && (key !== "assistant" || assistantEnabled));
  const active = devicePanel || ["download-history", "reading-plan"].includes(hash) || (hash === "dictionary" && !dictionaryEnabled)
    || (hash === "assistant" && !assistantEnabled)
    ? "plugins" : visibleTabs.some(([key]) => key === hash) ? hash : "general";
  const query = new URLSearchParams(location.search);
  const book = query.get("book");
  const disconnected = offline && status.mode === "server";
  useEffect(() => {
    let revision = 0;
    async function refresh(sessionChanged) {
      const pending = ++revision;
      if (sessionChanged) setDictionary(null);
      try {
        const scope = await shelfSession();
        if (scope.owner !== props.user.id) throw Error('Dictionary session changed');
        const state = await dictionaryState(scope);
        if (revision === pending) {setDictionary({...state, scope}); setDictionaryError(false);}
      } catch {
        if (revision === pending) {setDictionary(null); setDictionaryError(true);}
      }
    }
    const stopWatching = watchDictionary(refresh);
    const restored = event => {if (event.persisted) void refresh(true);};
    window.addEventListener('pageshow', restored);
    void refresh();
    return () => {++revision; stopWatching(); window.removeEventListener('pageshow', restored);};
  }, [props.user.id]);
  useEffect(() => {
    if (hash !== "dictionary" || dictionary?.enabled !== false) return;
    if (document.activeElement === document.body) {
      tabList.current?.querySelector('[aria-selected="true"]')?.focus({preventScroll:true});
    }
    navigate(location.pathname + location.search + "#plugins", {replace:true, preventScrollReset:true, state:{settingsTab:true}});
  }, [hash, dictionary, location.pathname, location.search, navigate]);
  useEffect(() => {
    const list = tabList.current, tab = list?.querySelector('[aria-selected="true"]');
    if (!tab || list.scrollWidth <= list.clientWidth) return;
    const bounds = list.getBoundingClientRect(), item = tab.getBoundingClientRect();
    if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right;
  }, [active, props.lang]);
  useEffect(() => {
    if (location.state?.settingsTab) return;
    const targets = {connection, fonts, plugins, "download-history":downloadHistory, "reading-plan":readingPlan, "note-cards":cardHeading};
    const target = devicePanel ? deviceHeading.current :
      Object.hasOwn(targets, hash) ? targets[hash].current : null;
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    }
  }, [devicePanel, hash, location.key, location.state]);
  function chooseTab(next) {
    if (next === active) return;
    if (query.has("lang")) query.set("lang", props.lang);
    const search = query.toString();
    navigate("/settings" + (search ? "?" + search : "") + (next === "general" ? "" : "#" + next), {
      state: { settingsTab: true }, preventScrollReset: true,
    });
  }
  return <section className="lb-page st-page" aria-labelledby="settings-title">
    <header className="lb-header"><h1 id="settings-title">{t("设置", "Settings")}</h1></header>
    <Tabs.Root value={active} onValueChange={chooseTab} className="st-tabs-root">
      <Tabs.List ref={tabList} className="st-tabs" aria-label={t("设置分类", "Settings sections")}>
        {visibleTabs.map(([id, zh, en]) => <Tabs.Tab key={id} value={id}>{t(zh, en)}</Tabs.Tab>)}
      </Tabs.List>
      <Tabs.Panel value="general" className="st-panel"><General {...props} cardHeading={cardHeading}/></Tabs.Panel>
      <Tabs.Panel value="fonts" className="st-panel"><SettingsFonts {...props} book={book} headingRef={fonts}/></Tabs.Panel>
      {dictionaryEnabled && <Tabs.Panel value="dictionary" className="st-panel"><SettingsDictionary {...props} dictionary={dictionary}/></Tabs.Panel>}
      <Tabs.Panel value="library" className="st-panel"><SettingsLibrary {...props}/></Tabs.Panel>
      <Tabs.Panel value="plugins" className="st-panel">
        <SettingsPlugins {...props} assistant={assistant} dictionary={dictionary} dictionaryError={dictionaryError} headingRef={plugins} historyHeadingRef={downloadHistory} planHeadingRef={readingPlan} showHistoryFirst={hash === "download-history"}
          deviceKind={deviceKind} deviceBook={book} deviceHeadingRef={deviceHeading}/>
      </Tabs.Panel>
      {assistant.value?.enabled && <Tabs.Panel value="assistant" className="st-panel">
        {active === "assistant" && <SettingsAssistant assistant={assistant} api={props.api} lang={props.lang} t={t}/>}
      </Tabs.Panel>}
      <Tabs.Panel value="connection" className="st-panel">
        <SettingsConnection {...props} headingRef={connection}/>
      </Tabs.Panel>
      <Tabs.Panel value="mcp" className="st-panel">{active === "mcp" && <SettingsMcp {...props}/>}</Tabs.Panel>
      <Tabs.Panel value="ocr" className="st-panel">{disconnected ?
        <p className="st-hint">{t("联网后可识别文字和管理任务。", "Connect to recognize text and manage tasks.")}</p> : <Recognition {...props}/>}
      </Tabs.Panel>
      <Tabs.Panel value="about" className="st-panel"><SettingsAbout t={t} status={status}/></Tabs.Panel>
    </Tabs.Root>
  </section>;
}

export default function Settings(props) { return <SettingsPage key={props.user.id} {...props}/>; }
