import React, { useEffect, useRef, useState } from "react";
import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Feedback, Modal, dateTime, jsonRequest, useAction, useResources } from "./PageParts.jsx";
import { setDictionaryPlugin } from "../../assets/reader-dictionary.js";

import SettingsReadingPlan from "./SettingsReadingPlan.jsx";
import SettingsDeviceSend from "./SettingsDeviceSend.jsx";
import { AssistantPlugin } from "./SettingsAssistant.jsx";
import ZLibraryForm from "./ZLibraryForm.jsx";

const paths = ["/remote/plugins", "/remote/sources"];
const historyPaths = ["/remote/history"];
const devicePath = "/remote/onedrive/authorize";
const pluginPath = id => "/remote/plugins/" + encodeURIComponent(id);
const sourcePath = id => "/remote/sources/" + encodeURIComponent(id);
const primaryProviders = ["webdav", "s3", "onedrive", "opds", "zlibrary"];
const translatedProviders = {s3:"兼容 S3 的存储", github:"GitHub 仓库"};
const translatedFields = {
  feed_url: "OPDS 目录地址", endpoint: "服务器地址", root: "根目录", username: "用户名", password: "密码", token: "访问令牌",
  bucket: "存储桶", region: "区域", access_key_id: "访问密钥 ID",
  secret_access_key: "访问密钥", security_token: "会话令牌", session_token: "会话令牌",
  enable_virtual_host_style: "使用虚拟主机方式寻址", access_token: "访问令牌",
  client_id: "应用程序（客户端）ID", skip_signature: "匿名访问",
  owner: "仓库所有者", repo: "仓库", repo_name: "资料库名称", repository: "仓库",
  bucket_id: "存储桶 ID", application_key_id: "应用密钥 ID", application_key: "应用密钥",
  email: "电子邮箱", container: "容器", operator: "操作员", branch: "分支",
};

const isSecret = field => field.secret || field.kind === "secret" || field.kind === "password";
const providerLabel = (plugin, t) => t(
  Object.hasOwn(translatedProviders, plugin.id) ? translatedProviders[plugin.id] : plugin.label,
  plugin.label,
);

function verificationLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* There is no verification link to open. */ }
  return null;
}

function SourceForm({ plugin, api, t, close, saved }) {
  const action = useAction(), signIn = useAction();
  const code = useRef(null);
  const [name, setName] = useState(""), [options, setOptions] = useState({});
  const [manual, setManual] = useState(false), [clientId, setClientId] = useState("");
  const [device, setDevice] = useState(null), [authorizedId, setAuthorizedId] = useState("");
  const [pollFeedback, setPollFeedback] = useState(null), [copied, setCopied] = useState(false);
  const oneDrive = plugin.id === "onedrive";
  const deviceFlow = oneDrive && !manual;
  const needsClientId = deviceFlow && !plugin.device_login_configured;
  useEffect(() => {
    if (!device || !deviceFlow) return;
    const controller = new AbortController();
    let timer;
    function schedule(interval) {
      const delay = Math.max(1, Number(interval) || 5) * 1000;
      timer = setTimeout(poll, Math.min(delay, Math.max(0, device.expiresAt - Date.now())));
    }
    async function poll() {
      if (Date.now() >= device.expiresAt) {
        setDevice(null);
        setPollFeedback({expired:true});
        return;
      }
      try {
        const response = await api(devicePath + "/" + encodeURIComponent(device.id), {
          ...jsonRequest("POST", {}), signal:controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === "authorized") {
          setAuthorizedId(device.id);
          setDevice(null);
        } else {
          schedule(response.interval || device.interval);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setDevice(null);
          setPollFeedback({message:error.message});
        }
      }
    }
    schedule(device.interval);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, device, deviceFlow]);
  function resetDevice() {
    setDevice(null); setAuthorizedId(""); setPollFeedback(null); setCopied(false);
  }
  function authorize() {
    resetDevice();
    void signIn.run(async () => {
      const response = await api(devicePath, jsonRequest("POST", clientId.trim() ? {client_id:clientId.trim()} : {}));
      if (!verificationLink(response.verification_uri)) {
        throw new Error(t("无法打开微软登录页面。", "Couldn’t open the Microsoft sign-in page."));
      }
      setDevice({...response, expiresAt:Date.now() + response.expires_in * 1000});
    });
  }
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(device.user_code);
      setCopied(true);
    } catch {
      code.current?.focus();
      code.current?.select();
    }
  }
  const fields = plugin.fields.filter(field => !oneDrive || (field.key !== "client_id" && (!deviceFlow || field.key !== "access_token")));
  function submit(event) {
    event.preventDefault();
    if (deviceFlow && !authorizedId) return;
    void action.run(async () => {
      const config = Object.fromEntries(fields.flatMap(field => {
        const secret = isSecret(field);
        const entered = options[field.key] ?? (secret || field.default == null ? undefined : String(field.default));
        const value = secret ? entered : entered?.trim();
        return value ? [[field.key, value]] : [];
      }));
      await api("/remote/sources", jsonRequest("POST", {
        name:name.trim(), provider:plugin.id, options:config,
        ...(deviceFlow && {authorization_id:authorizedId}),
      }));
      saved();
    });
  }
  const pollError = pollFeedback?.expired ? t("登录代码已过期，请重新获取。", "The code expired. Request a new one to continue.") : pollFeedback?.message;
  return <Modal open close={close} busy={action.busy || signIn.busy} title={t("连接 ", "Connect ") + providerLabel(plugin, t)}>
    <form className="lb-form st-source-form" onSubmit={submit} autoComplete="off">
      <Input label={t("书架名称", "Shelf name")} value={name} maxLength={128} required autoFocus disabled={action.busy}
        onChange={event => setName(event.target.value)}/>
      {fields.map(field => {
        const label = t(Object.hasOwn(translatedFields, field.key) ? translatedFields[field.key] : field.label, field.label);
        const setValue = value => setOptions(old => ({...old, [field.key]:value}));
        if (field.kind === "boolean") return <Switch key={field.key} label={label} disabled={action.busy}
          checked={(options[field.key] ?? field.default ?? false).toString() === "true"} onCheckedChange={checked => setValue(String(checked))}/>;
        const secret = isSecret(field);
        const type = secret ? "password" : ["url", "number"].includes(field.kind) ? field.kind : "text";
        return <Input key={field.key} label={label} type={type} required={field.required || undefined} disabled={action.busy}
          value={options[field.key] ?? (secret ? "" : field.default ?? "")} onChange={event => setValue(event.target.value)}
          spellCheck={false} autoCapitalize="none" autoComplete={secret ? "new-password" : "off"}
          description={field.key === "root" ? t("留空使用根目录。", "Leave blank to use the root folder.") : undefined}/>;
      })}
      {deviceFlow && <section className="st-device-signin" aria-label={t("微软账号登录", "Microsoft sign-in")}>
        {authorizedId ? <p className="lb-notice" role="status">{t("已登录微软账号。", "Signed in to Microsoft.")}</p>
          : device ? <>
            <p>{t("在微软登录页面输入以下代码。", "Enter this code on the Microsoft sign-in page.")}</p>
            <div className="st-device-code">
              <Input ref={code} readOnly aria-label={t("登录代码", "Sign-in code")} value={device.user_code}/>
              <Button type="button" variant="secondary" onClick={copyCode}>{copied ? t("已复制", "Copied") : t("复制代码", "Copy code")}</Button>
            </div>
            <LinkButton href={verificationLink(device.verification_uri)} target="_blank" rel="noopener noreferrer" variant="secondary">
              {t("打开微软登录页面", "Open Microsoft sign-in")}
            </LinkButton>
            <p role="status" className="lb-subtle">{t("正在等待你完成登录…", "Waiting for you to sign in…")}</p>
          </> : <>
            {needsClientId && <Input label={t("应用程序（客户端）ID", "Application (client) ID")}
              description={t("使用已启用公共客户端流程的 Microsoft Entra 应用。", "Use a Microsoft Entra app with public client flows enabled.")}
              value={clientId} required disabled={signIn.busy} onChange={event => setClientId(event.target.value)} spellCheck={false} autoCapitalize="none"/>}
            <Button type="button" variant="secondary" disabled={signIn.busy || (needsClientId && !clientId.trim())} onClick={authorize}>
              {signIn.busy ? t("正在获取登录代码…", "Getting sign-in code…") : t("使用微软账号登录", "Sign in with Microsoft")}
            </Button>
            <Feedback error={pollError || signIn.error} t={t}/>
          </>}
      </section>}
      {oneDrive && <Button type="button" className="st-auth-method" variant="ghost" disabled={action.busy || signIn.busy}
        onClick={() => { resetDevice(); setManual(!manual); }}>
        {manual ? t("使用微软登录", "Use Microsoft sign-in") : t("改用访问令牌", "Use an access token")}
      </Button>}
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button type="button" variant="secondary" disabled={action.busy || signIn.busy} onClick={close}>{t("取消", "Cancel")}</Button>
        <Button type="submit" disabled={action.busy || !name.trim() || (deviceFlow && !authorizedId)}>
          {action.busy ? t("正在连接…", "Connecting…") : t("连接书架", "Connect shelf")}
        </Button>
      </div>
    </form>
  </Modal>;
}

function RemoteShelves({ api, lang, t }) {
  const rows = useResources(api, paths), action = useAction();
  const [adding, setAdding] = useState(null), [disconnecting, setDisconnecting] = useState(null);
  const [editing, setEditing] = useState(null);
  const [refreshing, setRefreshing] = useState(null);
  const trigger = useRef(null), connectedShelves = useRef(null);
  const [plugins = [], sources = []] = rows.data || [];
  const byId = new Map(plugins.map(plugin => [plugin.id, plugin]));
  const primary = primaryProviders.map(id => byId.get(id)).filter(Boolean);
  const additional = plugins.filter(plugin => !primaryProviders.includes(plugin.id));
  const blocked = action.busy || rows.loading;
  function close() {
    setAdding(null);
    setEditing(null);
    setDisconnecting(null);
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : connectedShelves.current)?.focus({preventScroll:true}));
  }
  function toggle(id, enabled) {
    void action.run(async () => {
      await api(pluginPath(id), jsonRequest("PUT", {enabled}));
      rows.reload();
    });
  }
  function refresh(source) {
    setRefreshing(source.id);
    void action.run(async () => {
      try {
        await api(sourcePath(source.id) + "/sync", {method:"POST"});
        rows.reload();
      } finally { setRefreshing(null); }
    }, source.provider === "zlibrary" ? t("连接测试通过。", "Connection test passed.") : t("书架已刷新。", "Shelf refreshed."));
  }
  function saved() {
    setAdding(null);
    setEditing(null);
    rows.reload();
    requestAnimationFrame(() => connectedShelves.current?.focus({preventScroll:true}));
  }
  function disconnect() {
    void action.run(async () => {
      await api(sourcePath(disconnecting.id), {method:"DELETE"});
      setDisconnecting(null);
      rows.reload();
      requestAnimationFrame(() => connectedShelves.current?.focus({preventScroll:true}));
    }, t("书架已断开。", "Shelf disconnected."));
  }
  function pluginList(list) {
    return <ul className="st-index st-plugin-list">
      {list.map(plugin => {
        const label = providerLabel(plugin, t);
        return <li key={plugin.id}>
          <div className="st-item-text"><strong>{label}</strong></div>
          <div className="st-row-actions">
            {plugin.enabled && <Button variant="secondary" disabled={blocked} onClick={event => {
              trigger.current = event.currentTarget;
              setAdding(plugin);
            }}
              aria-label={t("添加书架", "Add shelf") + " · " + label}>{t("添加书架", "Add shelf")}</Button>}
            <Switch checked={plugin.enabled} disabled={blocked} aria-label={t("启用", "Enable") + " " + label}
              onCheckedChange={enabled => toggle(plugin.id, enabled)}/>
          </div>
        </li>;
      })}
    </ul>;
  }
  return <>
    <Feedback error={rows.error || (!disconnecting && action.error)} notice={action.notice} retry={rows.error && rows.reload} t={t}/>
    {!rows.data && rows.loading && <p className="st-hint" role="status">{t("正在加载插件…", "Loading plugins…")}</p>}
    {rows.data && !plugins.length && <p className="st-empty">{t("此书库没有可用的远程书架插件。", "This library has no remote shelf plugins.")}</p>}
    {primary.length > 0 && pluginList(primary)}
    {additional.length > 0 && (primary.length > 0 ? <details className="st-extra-providers">
      <summary>{t("更多存储服务", "More storage providers")}</summary>{pluginList(additional)}
    </details> : pluginList(additional))}
    {rows.data && <section className="st-group st-connected-shelves">
      <h2 ref={connectedShelves} tabIndex={-1}>{t("已连接的书架", "Connected shelves")}</h2>
      {!sources.length ? <p className="st-empty">{t("尚未连接远程书架。", "No remote shelves connected.")}</p>
        : <ul className="st-index st-source-list">
          {sources.map(source => {
            const plugin = byId.get(source.provider);
            const enabled = source.enabled && (plugin?.enabled ?? true);
            const online = source.provider === "zlibrary";
            const refreshLabel = online ? t("测试连接", "Test connection") : t("刷新", "Refresh");
            const detail = enabled ? source.last_synced_at
              ? (online ? t("上次验证", "Last checked") : t("上次刷新", "Last refreshed")) + " " + dateTime(source.last_synced_at, lang)
              : t("尚未刷新", "Not refreshed yet") : t("已停用", "Disabled");
            return <li key={source.id}>
              <div className="st-item-text"><strong>{source.name}</strong><small>{plugin ? providerLabel(plugin, t) : source.provider} · {detail}</small></div>
              <div className="st-row-actions">
                <Button variant="secondary" disabled={blocked || !enabled} onClick={() => refresh(source)}
                  aria-label={refreshLabel + " · " + source.name}>
                  {refreshing === source.id ? (online ? t("正在验证…", "Checking…") : t("正在刷新…", "Refreshing…")) : refreshLabel}
                </Button>
                {online && <Button variant="secondary" disabled={blocked || !enabled} onClick={event => {
                  trigger.current = event.currentTarget;
                  setEditing(source);
                }} aria-label={t("编辑连接", "Edit connection") + " · " + source.name}>{t("编辑连接", "Edit connection")}</Button>}
                <Button variant="ghost" disabled={blocked} onClick={event => {
                  trigger.current = event.currentTarget;
                  setDisconnecting(source);
                }}
                  aria-label={t("断开连接", "Disconnect") + " · " + source.name}>{t("断开连接", "Disconnect")}</Button>
              </div>
            </li>;
          })}
        </ul>}
    </section>}
    {adding && (adding.id === "zlibrary" ? <ZLibraryForm plugin={adding} {...{api, t, close, saved}}/>
      : <SourceForm plugin={adding} {...{api, t, close, saved}}/>)}
    {editing && <ZLibraryForm plugin={byId.get("zlibrary")} source={editing} {...{api, t, close, saved}}/>}
    {disconnecting && <Modal open close={close} busy={action.busy} title={t("断开书架连接？", "Disconnect shelf?")}>
      <p>{t("断开「" + disconnecting.name + "」后，已下载的书籍将保留在书库中。",
        "Books already downloaded from “" + disconnecting.name + "” will stay in the library.")}</p>
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button variant="secondary" disabled={action.busy} onClick={close}>{t("取消", "Cancel")}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={disconnect}>{t("断开连接", "Disconnect")}</Button>
      </div>
    </Modal>}
  </>;
}

function DownloadHistory({ api, lang, t, headingRef }) {
  const rows = useResources(api, historyPaths), action = useAction();
  const [confirming, setConfirming] = useState(false);
  const clearButton = useRef(null);
  const records = rows.data?.[0] || [];
  function clear() {
    void action.run(async () => {
      await api(historyPaths[0], {method:"DELETE"});
      setConfirming(false);
      rows.reload();
      requestAnimationFrame(() => headingRef.current?.focus({preventScroll:true}));
    }, t("已清空下载记录。", "Download history cleared."));
  }
  function close() {
    setConfirming(false);
    requestAnimationFrame(() => clearButton.current?.focus({preventScroll:true}));
  }
  return <section className="st-group">
    <div className="st-heading-actions">
      <h2 ref={headingRef} id="download-history" tabIndex={-1} className="st-deep-target">{t("下载记录", "Download history")}</h2>
      {records.length > 0 && <Button ref={clearButton} variant="secondary" disabled={rows.loading || action.busy} onClick={() => setConfirming(true)}>
        {t("清空记录", "Clear history")}
      </Button>}
    </div>
    <Feedback error={rows.error} notice={action.notice} retry={rows.error && rows.reload} t={t}/>
    {!rows.data && rows.loading && <p className="st-hint" role="status">{t("正在加载下载记录…", "Loading download history…")}</p>}
    {rows.data && !records.length && <p className="st-empty">{t("暂无下载记录。", "No downloads recorded.")}</p>}
    {records.length > 0 && <ol className="st-index st-download-history">
      {records.map(record => <li key={record.id}>
        <div className="st-item-text">
          <strong>{record.title}</strong><small>{record.source_name} · {record.path}</small>
          <small>{t("保存到", "Saved to")} {record.folder_name || t("书架根目录", "Shelf root")}</small>
        </div>
        <div className="st-history-timestamp">
          <small>{dateTime(record.downloaded_at, lang)}</small>
          {record.redownload && <small>{t("重新下载", "Downloaded again")}</small>}
        </div>
      </li>)}
    </ol>}
    {confirming && <Modal open close={close} busy={action.busy} title={t("清空下载记录？", "Clear download history?")}>
      <p>{t("已下载的书籍将保留在书库中。", "Downloaded books will stay in the library.")}</p>
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button variant="secondary" disabled={action.busy} onClick={close}>{t("取消", "Cancel")}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={clear}>{t("清空记录", "Clear history")}</Button>
      </div>
    </Modal>}
  </section>;
}

function DictionaryPlugin({dictionary, dictionaryError, lang, t}) {
  const action = useAction();
  const label = t("阅读器词典", "Reader dictionary");
  const description = t("在此设备的阅读器中查词。关闭后，已添加的词典会保留。", "Look up words on this device. Your dictionaries stay installed when you turn this off.");
  return <section className="st-group" aria-labelledby="dictionary-plugin-heading">
    <h2 id="dictionary-plugin-heading">{t("离线词典", "Offline dictionaries")}</h2>
    <div className="st-box">
      <div className="st-row st-dictionary-plugin">
        <div className="st-item-text">
          <strong id="dictionary-plugin-label">{label}</strong>
          <p className="st-hint" id="dictionary-plugin-help">{description}</p>
        </div>
        <Switch checked={dictionary?.enabled ?? false} disabled={!dictionary || action.busy}
          aria-labelledby="dictionary-plugin-label" aria-describedby="dictionary-plugin-help"
          onCheckedChange={enabled => void action.run(() => setDictionaryPlugin(dictionary.scope, enabled))}/>
      </div>
      {dictionary?.enabled && <div className="st-row">
        <LinkButton variant="secondary" href={"/settings?lang="+encodeURIComponent(lang)+"#dictionary"}>
          {t("管理词典", "Manage dictionaries")}
        </LinkButton>
      </div>}
    </div>
    <Feedback error={(dictionaryError || action.error) && t("无法访问此设备的词典设置。", "Could not access dictionary settings on this device.")} t={t}/>
  </section>;
}

export default function SettingsPlugins({ api, lang, offline, t, navigate, assistant, dictionary, dictionaryError, headingRef, historyHeadingRef, planHeadingRef, showHistoryFirst, deviceKind, deviceBook, deviceHeadingRef }) {
  const deviceSend = <SettingsDeviceSend key={deviceKind || "device-send"} {...{api, offline, t}}
    active={deviceKind} book={deviceBook} headingRef={deviceHeadingRef}/>;
  if (deviceKind) return deviceSend;
  const plugins = <section key="plugins" className="st-group">
      <h2 ref={headingRef} id="plugins" className="st-deep-target" tabIndex={-1}>{t("远程书架插件", "Remote shelf plugins")}</h2>
      {offline ? <p className="st-hint">{t("联网后可管理远程书架。", "Connect to manage your remote shelves.")}</p>
        : <RemoteShelves {...{api, lang, t}}/>}
    </section>;
  const history = !offline && <DownloadHistory key="history" {...{api, lang, t}} headingRef={historyHeadingRef}/>;
  const dictionaries = <DictionaryPlugin key="dictionary" {...{dictionary, dictionaryError, lang, t}}/>;
  const plan = <SettingsReadingPlan key="reading-plan" headingRef={planHeadingRef} {...{api, t, offline}}/>;
  const readingAssistant = <AssistantPlugin key="assistant" {...{assistant, api, t, navigate}}/>;
  return <div className="st-stack">{showHistoryFirst
    ? [history, plugins, readingAssistant, plan, dictionaries, deviceSend]
    : [readingAssistant, plan, dictionaries, deviceSend, plugins, history]}</div>;
}
