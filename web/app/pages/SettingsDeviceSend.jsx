import React, { useEffect, useId, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Link } from "react-router-dom";
import CheckIcon from 'kubai-icons-react/line/icons/check';
import TabletIcon from 'kubai-icons-react/line/icons/tablet';
import SendIcon from 'kubai-icons-react/line/icons/send';
import { Glyph } from '../Glyph.jsx';
import { DeviceSendBook, deviceHash, deviceKinds, deviceName, devicePath, deviceReady, useDeviceSend } from "../library/DeviceSend.jsx";
import { Feedback, jsonRequest, useAction } from "./PageParts.jsx";

import "./settings-device-send.css";

const identifierInput = {autoCapitalize:"none", autoCorrect:"off", spellCheck:false, dir:"ltr"};
const smtpPorts = [465, 587];

function conflict(t, error) {
  return error.status === 409 && t("设置已在另一台设备上更改。请加载最新设置后重试。", "Settings changed on another device. Load the latest settings and try again.");
}

function KindleSettings({ plugin, api, state, t }) {
  const saved = plugin.config;
  const [draft, setDraft] = useState(() => ({
    recipient:saved?.recipient ?? "", sender:saved?.sender ?? "", host:saved?.host ?? "",
    port:saved?.port ?? 465, username:saved?.username ?? "", password:"",
  }));
  const action = useAction(), [outdated, setOutdated] = useState(false);
  const formId = useId();
  const passwordStored = saved?.has_password && saved.host === draft.host.trim().replace(/\.+$/, "").toLowerCase()
    && saved.sender.toLowerCase() === draft.sender.trim().toLowerCase() && saved.port === draft.port && saved.username === draft.username.trim();
  function field(name, label, options = {}) {
    return <Input {...identifierInput} name={name} label={label} value={draft[name]}
      disabled={action.busy} onChange={event => setDraft({...draft, [name]:event.target.value})} {...options}/>;
  }
  function save(event) {
    event.preventDefault();
    if (outdated || action.busy || !navigator.onLine) return;
    const {password, recipient, sender, host, port, username} = draft;
    action.run(async () => {
      try {
        const response = await api(devicePath + "/kindle/settings", jsonRequest("PUT", {
          recipient:recipient.trim(), sender:sender.trim(), host:host.trim(), port, username:username.trim(),
          ...(password ? {password} : {}), revision:plugin.revision,
        }));
        state.update(response);
        setDraft({...response.kindle.config, password:""});
      } catch (error) {
        if (error.status === 409) { setOutdated(true); throw Error(conflict(t, error)); }
        throw Error(t("未能验证 SMTP 连接。请核对邮箱、服务器和应用专用密码。", "Could not verify the SMTP connection. Check the email addresses, server, and app password."));
      }
    }, t("SMTP 连接已验证，设置已保存。", "SMTP connection verified. Settings saved."));
  }
  return <>
    <form method="post" onSubmit={save} aria-label={t("Kindle 发送配置", "Kindle delivery settings")} aria-busy={action.busy}
      className="st-box st-send-editor">
      <div className="st-send-fields">
        {field("recipient", t("Kindle 收件地址", "Kindle email address"), {
          type:"email", required:true, autoComplete:"off", pattern:".+@[kK][iI][nN][dD][lL][eE]\\.[cC][oO][mM]",
          placeholder:"name@kindle.com", "aria-describedby":formId + "-recipient",
        })}
        {field("sender", t("发件邮箱", "Sender email address"), {type:"email", required:true, autoComplete:"section-smtp email", "aria-describedby":formId + "-recipient"})}
      </div>
      <p className="st-hint" id={formId + "-recipient"}>{t("在亚马逊的个人文档设置中查找 @kindle.com 地址，并将发件邮箱添加到已批准的发件人列表。", "Find your @kindle.com address in Amazon’s Personal Document Settings. Add your sender email to the approved list.")}{" "}
        <a href="https://www.amazon.com/hz/mycd/myx#/home/settings/payment" target="_blank" rel="noreferrer">{t("打开亚马逊设置", "Open Amazon settings")}</a>
      </p>
      <fieldset className="st-send-smtp">
        <legend>{t("SMTP 连接", "SMTP connection")}</legend>
        <div className="st-send-fields">
          <div className="st-send-host">
            {field("host", t("SMTP 服务器", "SMTP server"), {required:true, placeholder:"smtp.example.com", maxLength:253})}
            <Button type="button" variant="secondary" onClick={() => setDraft({...draft, host:"smtp.gmail.com", port:465})}
              disabled={action.busy}>{t("用 Gmail", "Use Gmail")}</Button>
          </div>
          <div role="group" className="st-send-port" aria-labelledby={formId + "-tls"}>
            <span id={formId + "-tls"}>{t("加密和端口", "Encryption and port")}</span>
            <div>{smtpPorts.map(port => <label key={port}>
              <input type="radio" name="smtpPort" checked={draft.port === port} value={port}
                disabled={action.busy} onChange={() => setDraft({...draft, port})}/>
              <span>{port === 465 ? "TLS · 465" : "STARTTLS · 587"}</span>
            </label>)}</div>
          </div>
          {field("username", t("SMTP 用户名（可选）", "SMTP username (optional)"), {
            autoComplete:"section-smtp username", placeholder:t("默认使用发件邮箱", "Sender email by default"), maxLength:320,
          })}
          {field("password", t("SMTP 密码或应用专用密码", "SMTP password or app password"), {
            type:"password", autoComplete:"section-smtp current-password", required:!passwordStored, maxLength:1024,
            placeholder:passwordStored ? t("已保存，可留空", "Saved. Leave blank to keep it.") : undefined,
          })}
        </div>
      </fieldset>
      <div className="st-row-actions">
        <Button type="submit" variant="primary" disabled={action.busy || state.loading || outdated}>
          {action.busy ? t("正在测试…", "Testing…") : t("测试并保存", "Test and save")}
        </Button>
      </div>
    </form>
    <Feedback error={action.error} notice={action.notice} retry={outdated && state.refresh} t={t}/>
  </>;
}

function BooxSettings({ plugin, api, state, t }) {
  const saved = plugin.config;
  const [draft, setDraft] = useState(() => ({network:saved?.network ?? "", address:saved?.address ?? "", to_library:saved?.to_library ?? true}));
  const [devices, setDevices] = useState(null), [pending, setPending] = useState(null), [outdated, setOutdated] = useState(false);
  const action = useAction(), formId = useId();
  const networkMatches = !!saved?.network && saved.network === draft.network.trim();
  function run(kind, description, work, success) {
    if (outdated || action.busy || !navigator.onLine) return;
    void action.run(async () => {
      setPending(kind);
      try { await work(); }
      catch (error) {
        if (error.status === 409) { setOutdated(true); throw Error(conflict(t, error)); }
        throw Error(description);
      } finally { setPending(null); }
    }, success);
  }
  function save(event) {
    event.preventDefault();
    run("save", t("无法保存。请确认网段是 /24 到 /32 的私有 IPv4 网段，且设备地址位于该网段内。", "Check that the subnet is private IPv4 (/24 to /32) and that the device address is within it."), async () => {
      const response = await api(devicePath + "/boox/settings", jsonRequest("PUT", {
        network:draft.network.trim(), address:draft.address.trim() || null, to_library:draft.to_library, revision:plugin.revision,
      }));
      state.update(response);
      const {network,address,to_library} = response.boox.config;
      setDraft({network,address:address ?? "",to_library});
    }, t("文石设置已保存。", "Boox settings saved."));
  }
  function discover() {
    if (!networkMatches) return;
    run("discover", t("无法搜索文石设备。请确认 BooxDrop 已打开。", "Could not scan for Boox devices. Make sure BooxDrop is open."), async () => {
      setDevices(await api(devicePath + "/boox/discover", jsonRequest("POST", {revision:plugin.revision})));
    });
  }
  return <>
    <form method="post" onSubmit={save} aria-label={t("文石发送配置", "Boox delivery settings")} aria-busy={action.busy} className="st-box st-send-editor">
      <Input {...identifierInput} name="network" label={t("局域网网段", "Local subnet")} required placeholder="192.168.1.0/24"
        value={draft.network} maxLength={18} disabled={action.busy} aria-describedby={formId + "-network"}
        onChange={event => {setDraft({...draft, network:event.target.value}); setDevices(null);}}/>
      <p className="st-hint" id={formId + "-network"}>{t("示例：192.168.1.0/24。使用书库服务器可访问的私有网段。", "Example: 192.168.1.0/24. Use a private subnet that the library server can reach.")}</p>
      <div className="st-send-fields st-send-device">
        <Input {...identifierInput} name="address" label={t("设备 IP 地址", "Device IP address")} placeholder="192.168.1.42"
          value={draft.address} maxLength={15} disabled={action.busy} aria-describedby={formId + "-device"}
          onChange={event => setDraft({...draft, address:event.target.value})}/>
        <Button type="button" variant="secondary" disabled={!networkMatches || outdated || action.busy || state.loading} onClick={discover}>
          {pending === "discover" ? t("正在搜索…", "Finding devices…") : t("搜索设备", "Find devices")}
        </Button>
      </div>
      <p className="st-hint" id={formId + "-device"}>{networkMatches
        ? t("可手动输入，也可以先在文石上打开 BooxDrop，再搜索设备。", "Enter the address manually, or open BooxDrop on your reader and find it on the network.")
        : t("请先保存网段，再搜索设备。已知地址时可以直接填写。", "Save the subnet to find devices. You can enter a known address directly.")}</p>
      {devices && <div className="st-send-results">
        <p role="status">{devices.length ? t("选择要发送到的文石", "Choose a Boox reader") : t("未找到设备。请确认文石已打开 BooxDrop，或手动填入地址。", "No devices found. Open BooxDrop on your reader, or enter its address manually.")}</p>
        {devices.length > 0 && <ul>{devices.map(device => <li key={device.address}>
          <Button type="button" variant="secondary" aria-pressed={draft.address === device.address} disabled={action.busy}
            icon={draft.address === device.address ? <Glyph as={CheckIcon} size={16}/> : undefined}
            onClick={() => setDraft({...draft, address:device.address})}>{device.model} · {device.address}</Button>
        </li>)}</ul>}
      </div>}
      <div className="st-row st-send-mode">
        <div className="st-item-text">
          <span id={formId + "-import"}>{t("自动导入文石书库", "Import to the Boox library")}</span>
          <small id={formId + "-import-hint"}>{t("关闭后，文石会将文件保存到本机存储。", "Turn off to save the file to device storage.")}</small>
        </div>
        <Switch name="to_library" checked={draft.to_library} disabled={action.busy} aria-labelledby={formId + "-import"}
          aria-describedby={formId + "-import-hint"} onCheckedChange={to_library => setDraft({...draft, to_library})}/>
      </div>
      <div className="st-row-actions"><Button type="submit" variant="primary" disabled={action.busy || state.loading || outdated}>
        {pending === "save" ? t("正在保存…", "Saving…") : t("保存设置", "Save settings")}
      </Button></div>
    </form>
    <Feedback error={action.error} notice={action.notice} retry={outdated && state.refresh} t={t}/>
  </>;
}

function BookOnDevicePage({ bookId, api, kind, state, t }) {
  const [book, setBook] = useState(null), [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api("/docs/" + encodeURIComponent(bookId), {signal:controller.signal}).then(value => {
      if (!controller.signal.aborted) setBook(value);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [api, bookId]);
  if (error) return <p role="alert">{t("无法读取这本书。", "Could not load this book.")}</p>;
  if (!book) return <p role="status">{t("正在读取书籍…", "Loading book…")}</p>;
  return <section className="st-group st-book-send" aria-label={t("发送书籍", "Send book")}>
    <h3>{book.title}</h3>
    <DeviceSendBook {...{api, book, kind, state, t}}/>
  </section>;
}

function PluginRow({ kind, plugin, api, state, t }) {
  const action = useAction();
  const label = deviceName(kind, t);
  const Icon = kind === "kindle" ? SendIcon : TabletIcon;
  const toggleLabel = kind === "kindle" ? t("启用 Kindle 发送", "Enable Send to Kindle") : t("启用文石发送", "Enable Send to Boox");
  return <>
    <div className="st-row st-send-plugin-row">
      <div className="st-person">
        <Glyph as={Icon} size={20}/>
        <div className="st-item-text"><strong>{label}</strong>
          <small>{kind === "kindle" ? t("通过邮件发送到 Kindle 书库。", "Send books to your Kindle library by email.")
            : t("在局域网内通过 BooxDrop 传书。", "Send books over your local network with BooxDrop.")}</small>
        </div>
      </div>
      <div className="st-row-actions">
        {plugin.enabled && <Link to={"/settings#" + deviceHash(kind)} className="st-text-link">
          {kind === "kindle" ? t("配置 Kindle", "Configure Kindle") : t("配置文石", "Configure Boox")}
        </Link>}
        <Switch checked={plugin.enabled} disabled={action.busy || state.loading} aria-label={toggleLabel} onCheckedChange={enabled => action.run(async () => {
          try {
            state.update(await api(devicePath + "/" + kind + "/enabled", jsonRequest("PUT", {enabled, revision:plugin.revision})));
          } catch (error) {
            if (error.status === 409) state.refresh();
            throw Error(conflict(t, error) || t("无法更改插件状态，请重试。", "Could not change the plugin state. Try again."));
          }
        })}/>
      </div>
    </div>
    <Feedback error={action.error} t={t}/>
  </>;
}

export default function SettingsDeviceSend({ api, offline, active, book, t, headingRef }) {
  const state = useDeviceSend(api, offline);
  const plugin = active && state.value?.[active];
  const heading = active ? deviceName(active, t) : t("发送到阅读器", "Send to e-readers");
  if (!active && state.error?.status === 404 && !state.value) return null;
  return <section className="st-group st-send-settings">
    <div className="st-heading-actions">
      <h2 ref={headingRef} tabIndex={-1} className="st-deep-target" id={active ? deviceHash(active) : "send-to-e-readers"}>{heading}</h2>
      {active && <Link className="st-text-link" to="/settings#send-to-e-readers">{t("返回插件", "Back to plugins")}</Link>}
    </div>
    {offline ? <p className="st-hint">{t("联网后可管理发送设置。", "Connect to manage delivery settings.")}</p>
      : state.error ? <Feedback error={state.error.status === 404
        ? t("当前书库不支持此插件。", "This library does not offer this plugin.")
        : t("无法读取发送设置。", "Could not load delivery settings.")} retry={state.error.status !== 404 && state.refresh} t={t}/>
      : !state.value ? <p role="status" className="st-hint">{t("正在读取发送设置…", "Loading delivery settings…")}</p>
      : active ? plugin?.available && plugin.enabled ? <>
        {book && deviceReady(active, plugin) && <BookOnDevicePage key={book} {...{api, state, t}} kind={active} bookId={book}/>}
        {active === "kindle" ? <KindleSettings key={state.generation} {...{api, plugin, state, t}}/>
          : <BooxSettings key={state.generation} {...{api, plugin, state, t}}/>}
      </> : <p className="st-hint">{plugin?.available
        ? t("请先在插件列表中启用此发送方式。", "Enable this delivery method in the plugin list.")
        : t("当前账号无法使用此插件。", "This plugin is unavailable for this account.")}</p>
      : <div className="st-box st-plugin-list">{deviceKinds.filter(kind => state.value[kind]?.available).map(kind =>
        <PluginRow key={kind} {...{api, kind, state, t}} plugin={state.value[kind]}/>)}</div>}
  </section>;
}
