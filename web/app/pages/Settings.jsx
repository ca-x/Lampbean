import React, { useEffect, useRef, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Choice, Feedback, Modal, dateTime, jsonRequest, useAction, useResources } from "./PageParts.jsx";

const fontsPath = ["/fonts"], jobPaths = ["/jobs"], ocrPaths = ["/docs", "/ocr/languages"];
const devicePaths = ["/devices", "/auth/sessions"], trashPaths = ["/trash"], categoryPaths = ["/collections"];

function Fonts({ api, t }) {
  const rows = useResources(api, fontsPath), action = useAction();
  const [file, setFile] = useState(null), input = useRef(null);
  function upload(event) {
    event.preventDefault();
    if (!file) return;
    action.run(async () => {
      if (file.size > 32 * 1024 * 1024) throw new Error(t("字体文件不能超过 32 MB。", "Choose a font of 32 MB or less."));
      await api("/fonts?name=" + encodeURIComponent(file.name), { method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:file });
      input.current.value = ""; setFile(null); rows.reload();
    }, t("字体已添加", "Font added"));
  }
  return <section className="lb-section"><h2>{t("阅读字体", "Reader fonts")}</h2>
    <p className="lb-subtle">{t("上传的字体可在此书库的阅读器中选用。", "Fonts you upload are available in this library’s reader.")}</p>
    <form onSubmit={upload} className="lb-tools"><label className="lb-field">{t("字体文件", "Font file")}
      <input ref={input} type="file" accept=".otf,.ttf,.ttc,.woff,.woff2" onChange={e => setFile(e.target.files?.[0] || null)}/></label>
      <Button type="submit" disabled={!file || action.busy}>{t("上传字体", "Upload font")}</Button></form>
    <Feedback error={rows.error || action.error} notice={action.notice} retry={rows.error && rows.reload} t={t}/>
    {rows.data && <ul className="lb-lines">{rows.data[0].map(font => <li className="lb-row lb-between" key={font.id}><strong>{font.family}</strong>
      <small>{font.style} · {font.weight} · {Math.ceil(font.size / 1024)} KB</small></li>)}</ul>}
  </section>;
}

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
    const timer = setInterval(jobs.reload, 4000);
    return () => clearInterval(timer);
  }, [active, jobs.reload]);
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

function Devices({ api, lang, t, status, refreshUser }) {
  const rows = useResources(api, devicePaths), action = useAction();
  const [edit, setEdit] = useState(null), [name, setName] = useState(""), [revoking, setRevoking] = useState(null);
  const [devices = [], sessions = []] = rows.data || [];
  return <section className="lb-section"><h2>{t("阅读设备","Reading devices")}</h2>
    <Feedback error={rows.error || (!edit && !revoking && action.error)} notice={action.notice} retry={rows.error && rows.reload} t={t}/>
    {rows.data && !devices.length && <p className="lb-subtle">{t("此账号尚未同步任何设备。","No devices have synced with this account yet.")}</p>}
    <ul className="lb-lines">{devices.map(device => <li className="lb-row lb-between" key={device.id}><div className="lb-row-text">
      <strong>{device.name || device.id}</strong><p className="lb-subtle">{t("上次活动","Last active")} · {dateTime(device.last_seen,lang)}</p></div>
      <Button variant="secondary" onClick={() => {setName(device.name || "");setEdit(device);}}>{t("重命名","Rename")}</Button>
    </li>)}</ul>
    <h3>{t("登录会话","Signed-in sessions")}</h3>
    <ul className="lb-lines">{sessions.map(session => <li className="lb-row lb-between" key={session.id}><div className="lb-row-text">
      <strong>{t("会话","Session")} {session.id.slice(0,8)}</strong><p className="lb-subtle">{t("到期","Expires")} · {dateTime(session.expires_at,lang)}</p></div>
      {status?.mode === "server" && <Button variant="secondary" onClick={() => setRevoking(session)}>{t("注销会话","Revoke session")}</Button>}
    </li>)}</ul>
    <Modal open={!!edit} close={() => setEdit(null)} title={t("重命名设备","Rename device")} busy={action.busy}>
      <form className="lb-form" onSubmit={e => {e.preventDefault();action.run(async () => {
        await api("/devices/" + encodeURIComponent(edit.id),jsonRequest("PUT",{name:name.trim()}));setEdit(null);rows.reload();
      });}}>
        <Input label={t("设备名称","Device name")} value={name} onChange={e => setName(e.target.value)} maxLength={128} required autoFocus/>
        <Feedback error={action.error} t={t}/><div className="lb-actions"><Button type="button" variant="secondary" onClick={() => setEdit(null)}>{t("取消","Cancel")}</Button>
          <Button type="submit" disabled={!name.trim() || action.busy}>{t("保存","Save")}</Button></div>
      </form>
    </Modal>
    <Modal open={!!revoking} close={() => setRevoking(null)} title={t("注销这个会话？","Revoke this session?")} busy={action.busy}>
      <p>{t("使用这个会话的设备需要重新登录。","The device using this session will need to sign in again.")}</p>
      <Feedback error={action.error} t={t}/><div className="lb-actions"><Button variant="secondary" onClick={() => setRevoking(null)}>{t("保留会话","Keep session")}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={() => action.run(async () => {
          await api("/auth/sessions/"+encodeURIComponent(revoking.id),{method:"DELETE"});setRevoking(null);rows.reload();await refreshUser();
        })}>{t("注销会话","Revoke session")}</Button></div>
    </Modal>
  </section>;
}

function LibraryTools({ api, t, lang }) {
  const trash = useResources(api, trashPaths), categories = useResources(api, categoryPaths), action = useAction();
  const [create, setCreate] = useState(""), [edit, setEdit] = useState(null), [draft, setDraft] = useState(""), [remove, setRemove] = useState(null);
  return <section className="lb-section"><h2>{t("书库整理","Library management")}</h2>
    <div className="lb-row lb-links"><a href={"/import?lang="+lang}>{t("打开导入页","Import files")}</a><Button variant="secondary" disabled={action.busy}
      onClick={() => action.run(() => api("/samples",{method:"POST"}),t("已导入样书","Sample books imported"))}>{t("导入样书","Import sample books")}</Button></div>
    <Feedback error={trash.error || categories.error || (!edit && !remove && action.error)} notice={action.notice} retry={(trash.error || categories.error) && (() => {trash.reload();categories.reload();})} t={t}/>
    <h3>{t("分类","Categories")}</h3>
    <form className="lb-tools" onSubmit={e => {e.preventDefault();action.run(async () => {await api("/collections",jsonRequest("POST",{name:create.trim()}));setCreate("");categories.reload();});}}>
      <Input label={t("分类名称","Category name")} value={create} onChange={e => setCreate(e.target.value)} maxLength={128} required/>
      <Button type="submit" disabled={!create.trim() || action.busy}>{t("创建分类","Create category")}</Button></form>
    <ul className="lb-lines">{categories.data?.[0].map(category => <li className="lb-row lb-between" key={category.id}><span className="lb-row-text">{category.name} · {category.doc_count}</span>
      <Button variant="ghost" onClick={() => {setEdit(category);setDraft(category.name);}}>{t("重命名","Rename")}</Button>
      <Button variant="ghost" onClick={() => setRemove(category)}>{t("删除","Delete")}</Button></li>)}</ul>
    <h3>{t("回收站","Trash")}</h3>
    {trash.data && !trash.data[0].length && <p className="lb-subtle">{t("回收站为空。","Trash is empty.")}</p>}
    <ul className="lb-lines">{trash.data?.[0].map(book => <li className="lb-row lb-between" key={book.id}><span className="lb-row-text">{book.title}</span>
      <Button variant="secondary" disabled={action.busy} onClick={() => action.run(async () => {await api("/trash/"+encodeURIComponent(book.id)+"/restore",{method:"POST"});trash.reload();},t("已恢复到书架","Restored to shelf"))}>{t("恢复","Restore")}</Button></li>)}</ul>
    <Modal open={!!edit || !!remove} close={() => {setEdit(null);setRemove(null);}} title={edit?t("重命名分类","Rename category"):t("删除分类？","Delete category?")} busy={action.busy}>
      <form className="lb-form" onSubmit={e => {e.preventDefault();action.run(async () => {
        await api("/collections/"+encodeURIComponent((edit || remove).id),edit?jsonRequest("PATCH",{name:draft.trim()}):{method:"DELETE"});
        setEdit(null);setRemove(null);categories.reload();
      });}}>
        {edit ? <Input label={t("分类名称","Category name")} value={draft} onChange={e => setDraft(e.target.value)} required autoFocus/> :
          <p>{remove?.name} · {t("书籍仍会保留在原文件夹和其他分类中。","Books stay in their folders and other categories.")}</p>}
        <Feedback error={action.error} t={t}/><div className="lb-actions"><Button type="button" variant="secondary" onClick={() => {setEdit(null);setRemove(null);}}>{t("取消","Cancel")}</Button>
          <Button type="submit" variant={edit?"primary":"destructive"} disabled={action.busy || (edit && !draft.trim())}>{edit?t("保存","Save"):t("删除分类","Delete category")}</Button></div>
      </form>
    </Modal>
  </section>;
}

function SettingsPage(props) {
  const {api, user, lang, t, navigate, refreshUser, status, appearance, setAppearance, setLang, signOut} = props;
  const [tool, setTool] = useState("library"), [tz, setTz] = useState(user.tz || "UTC");
  const action = useAction(), connection = useRef(null);
  const hash = window.location.hash;
  useEffect(() => {
    function reveal() {
      if (window.location.hash !== "#connection") return;
      connection.current?.focus({preventScroll:true});connection.current?.scrollIntoView({block:"start",behavior:"instant"});
    }
    reveal();window.addEventListener("hashchange",reveal);window.addEventListener("popstate",reveal);
    return () => {window.removeEventListener("hashchange",reveal);window.removeEventListener("popstate",reveal);};
  }, [hash]);
  const tools = {library:t("书库整理","Library management"),fonts:t("字体","Fonts"),ocr:t("文字识别","Text recognition"),devices:t("设备","Devices")};
  return <section className="lb-page" aria-labelledby="settings-title"><header className="lb-header"><h1 id="settings-title">{t("设置","Settings")}</h1></header>
    <section className="lb-section"><h2>{t("偏好设置","Preferences")}</h2><div className="lb-grid">
      <Choice label={t("界面语言","Language")} value={lang} options={[{value:"zh-CN",label:"简体中文"},{value:"en",label:"English"}]} onChange={setLang}/>
      <Choice label={t("外观","Appearance")} value={appearance} onChange={setAppearance}
        options={[{value:"system",label:t("跟随系统","System")},{value:"light",label:t("浅色","Light")},{value:"dark",label:t("深色","Dark")}]}/>
    </div></section>
    <section id="connection" className="lb-section lb-surface lb-connection" ref={connection} tabIndex={-1} aria-labelledby="connection-title">
      <h2 id="connection-title">{t("书库连接","Library connection")}</h2>
      <div><strong>{status?.mode === "local" ? t("本机书库","On this device") : t("服务端书库","Server library")}</strong><p>{window.location.origin}</p></div>
      <p className="lb-subtle">{t("要切换书库，请在浏览器中打开另一个书库的网址。","To use another library, open its address in your browser.")}</p>
    </section>
    <section className="lb-section"><h2>{t("账号","Account")}</h2><div className="lb-row lb-between"><div className="lb-row-text"><strong>{user.name}</strong> · {user.role === "admin"?t("管理员","Administrator"):t("成员","Member")}</div>
      {status?.mode === "server" && user.role === "admin" && <Button variant="secondary" onClick={() => navigate("/admin")}>{t("管理成员","Manage members")}</Button>}
      {status?.mode === "server" && <Button variant="secondary" onClick={() => action.run(signOut)} disabled={action.busy}>{t("退出登录","Sign out")}</Button>}</div>
      <form className="lb-tools" onSubmit={e => {e.preventDefault();action.run(async () => {await api("/me",jsonRequest("PATCH",{tz:tz.trim()}));await refreshUser();},t("时区已保存","Time zone saved"));}}>
        <Input label={t("阅读统计时区","Reading time zone")} value={tz} onChange={e => setTz(e.target.value)} required placeholder="Asia/Shanghai"/>
        <Button type="submit" variant="secondary" disabled={action.busy || !tz.trim() || tz.trim() === user.tz}>{t("保存时区","Save time zone")}</Button>
      </form><Feedback error={action.error} notice={action.notice} t={t}/>
    </section>
    <div className="lb-section"><nav aria-label={t("书库工具","Library tools")} className="lb-tabs">{Object.entries(tools).map(([key,title]) =>
      <Button key={key} aria-pressed={tool === key} variant={tool === key?"primary":"secondary"} onClick={() => setTool(key)}>{title}</Button>)}</nav>
      {tool === "library" && <LibraryTools {...props}/>}
      {tool === "fonts" && <Fonts {...props}/>}
      {tool === "ocr" && <Recognition {...props}/>}
      {tool === "devices" && <Devices {...props}/>}
    </div>
  </section>;
}

export default function Settings(props) { return <SettingsPage key={props.user?.id} {...props}/>; }
