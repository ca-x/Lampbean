import React, { useEffect, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import HardDriveIcon from 'kubai-icons-react/line/icons/hard-drive';
import { Glyph } from '../Glyph.jsx';
import { Feedback, Modal, dateTime, jsonRequest, useAction, useResources } from "./PageParts.jsx";

const sessionPaths = ["/auth/sessions"], devicePaths = ["/devices"];

function LibraryCode({ origin, t }) {
  const [image, setImage] = useState(""), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectURL;
    setFailed(false);
    async function load() {
      const response = await fetch("/api/v1/transfer/qr", {
        ...jsonRequest("POST", { url: origin }), credentials: "same-origin", signal: controller.signal,
      });
      if (!response.ok) throw new Error(String(response.status));
      const svg = await response.blob();
      if (!controller.signal.aborted) {
        objectURL = URL.createObjectURL(svg);
        setImage(objectURL);
      }
    }
    load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [origin, attempt]);
  return <figure className="st-code">
    {image ? <img src={image} width="144" height="144" alt={t("本书库地址的二维码", "QR code for this library’s address")}/> :
      failed ? <Button variant="secondary" onClick={() => setAttempt(n => n + 1)}>{t("重新载入二维码", "Reload QR code")}</Button> :
        <span role="status">{t("正在载入二维码…", "Loading QR code…")}</span>}
  </figure>;
}

function deviceCanUse(host) {
  const name = host.replace(/\.$/, "");
  return name !== "localhost" && !name.endsWith(".localhost") && !/^127\./.test(name) &&
    !/^\[::ffff:7f[0-9a-f]{2}:/.test(name) && !["0.0.0.0", "[::]", "[::1]"].includes(name);
}

function ServerAddress({ origin, t, offline }) {
  const initial = deviceCanUse(window.location.hostname) ? origin : "";
  const [address, setAddress] = useState(initial), [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState(!initial), [error, setError] = useState("");
  function update(event) {
    event.preventDefault();
    let target;
    try { target = new URL(draft.trim()); } catch { /* Show the translated validation below. */ }
    if (!target || !["http:", "https:"].includes(target.protocol) || target.username || target.password ||
      !deviceCanUse(target.hostname)) {
      setError(t("请输入其他设备可访问的 HTTP 或 HTTPS 地址，例如书库域名或局域网 IP。", "Enter an HTTP or HTTPS address the other device can reach, such as your library’s domain or LAN IP."));
      return;
    }
    setAddress(target.origin);
    setDraft(target.origin);
    setEditing(false);
    setError("");
  }
  return <div className="st-box st-connection-box">
    <div className="st-library-details">
      <div className="st-person"><Glyph as={HardDriveIcon} size={28}/>
        <div className="st-item-text"><strong>{t("服务端书库", "Server library")}</strong><small>{origin}</small></div></div>
      {!offline && (editing ? <>
        <p>{initial ? t("输入在其他设备上打开本书库的地址。", "Enter the address that opens this library on your other device.") :
          t("当前地址仅在本机有效。请填写此书库的局域网或公网地址，供手机和平板扫码。", "The current address works only on this device. Enter this library’s LAN or public address for your phone or tablet to scan.")}</p>
        <form onSubmit={update} className="st-address-form">
          <Input label={t("设备访问地址", "Address for other devices")} type="url" autoCapitalize="none" spellCheck={false}
            required placeholder="http://192.168.1.20:8080" value={draft} onChange={event => { setDraft(event.target.value); setError(""); }}/>
          <div className="st-row-actions">
            {address && <Button type="button" variant="ghost" onClick={() => { setDraft(address); setError(""); setEditing(false); }}>{t("取消", "Cancel")}</Button>}
            <Button type="submit" variant="secondary" disabled={!draft.trim()}>{t("生成二维码", "Generate QR code")}</Button>
          </div>
        </form>
        {error && <p role="alert" className="st-address-error">{error}</p>}
      </> : <>
        <p>{t("用另一台设备扫码打开此书库，再登录你的账号。", "Scan on another device to open this library and sign in.")}</p>
        {address !== origin && <div className="st-item-text"><strong>{t("设备访问地址", "Address for other devices")}</strong><small>{address}</small></div>}
        <Button variant="ghost" className="st-address-edit" onClick={() => setEditing(true)}>{t("更换二维码地址", "Change QR address")}</Button>
      </>)}
    </div>
    {!offline && !editing && address && <LibraryCode key={address} origin={address} t={t}/>}
  </div>;
}

function ConnectedClients({ api, t, lang, signOut }) {
  const rows = useResources(api, sessionPaths), action = useAction();
  const [selected, setSelected] = useState(null);
  const sessions = (rows.data?.[0] || []).slice().sort((a, b) => Number(!!b.current) - Number(!!a.current));
  const name = client => client.name || t("客户端", "Client") + (client.id ? " " + client.id.slice(0, 8) : "");
  function disconnect() {
    action.run(async () => {
      if (selected.current) {
        await signOut();
      } else {
        await api("/auth/sessions/" + encodeURIComponent(selected.id), { method: "DELETE" });
        setSelected(null);
        rows.reload();
      }
    }, t("客户端已断开", "Client disconnected"));
  }
  return <section className="st-group">
    <div className="st-heading-actions"><h2>{t("已连接的客户端", "Connected clients")}</h2>
      <Button variant="ghost" onClick={rows.reload} disabled={rows.loading}>{t("刷新", "Refresh")}</Button></div>
    <Feedback error={rows.error} retry={rows.error && rows.reload} notice={!selected && action.notice} t={t}/>
    {rows.loading && !rows.data && <p className="st-hint" role="status">{t("正在读取客户端…", "Loading clients…")}</p>}
    {rows.data && !sessions.length && <p className="st-empty">{t("没有已连接的客户端。", "No clients are connected.")}</p>}
    {sessions.length > 0 && <ul className="st-index">{sessions.map((client, index) => <li key={client.id ?? index}>
      <div className="st-item-text"><div className="st-client-name"><strong>{name(client)}</strong>
        {client.current && <span>{t("当前设备", "This device")}</span>}</div>
        <small>{t("到期", "Expires")} · {dateTime(client.expires_at, lang)}</small></div>
      {client.id && <Button variant="secondary" aria-label={t("断开 ", "Disconnect ") + name(client)}
        disabled={action.busy} onClick={() => setSelected(client)}>{t("断开连接", "Disconnect")}</Button>}
    </li>)}</ul>}
    <Modal open={!!selected} close={() => setSelected(null)} busy={action.busy} title={selected?.current ?
      t("断开当前设备？", "Disconnect this device?") : t("断开客户端？", "Disconnect client?")}>
      {selected && <p><strong>{name(selected)}</strong> · {selected.current ?
        t("本机将退出登录并清除离线阅读缓存。", "This device will sign out and clear its offline reading cache.") :
        t("这个客户端需要重新登录才能访问书库。", "This client will need to sign in again to access the library.")}</p>}
      <Feedback error={action.error} t={t}/><div className="lb-actions">
        <Button variant="secondary" disabled={action.busy} onClick={() => setSelected(null)}>{t("保持连接", "Keep connected")}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={disconnect}>{t("断开连接", "Disconnect")}</Button>
      </div>
    </Modal>
  </section>;
}

function ReadingDevices({ api, lang, t, local }) {
  const rows = useResources(api, devicePaths), action = useAction();
  const [edit, setEdit] = useState(null), [name, setName] = useState("");
  const devices = rows.data?.[0] || [];
  if (!local && !devices.length && !rows.error) return null;
  return <section className="st-group"><h2>{t("已同步的阅读设备", "Synced reading devices")}</h2>
    <Feedback error={rows.error} retry={rows.error && rows.reload} t={t}/>
    {rows.data && !devices.length && <p className="st-empty">{t("此账号尚未同步任何设备。", "No devices have synced with this account yet.")}</p>}
    {devices.length > 0 && <ul className="st-index">{devices.map(device => <li key={device.id}>
      <div className="st-item-text"><strong>{device.name || device.id}</strong>
        <small>{t("上次活动", "Last active")} · {dateTime(device.last_seen, lang)}</small></div>
      <Button variant="secondary" onClick={() => { setName(device.name || ""); setEdit(device); }}>{t("重命名", "Rename")}</Button>
    </li>)}</ul>}
    <Modal open={!!edit} close={() => setEdit(null)} title={t("重命名设备", "Rename device")} busy={action.busy}>
      <form className="lb-form" onSubmit={event => {
        event.preventDefault();
        action.run(async () => {
          await api("/devices/" + encodeURIComponent(edit.id), jsonRequest("PUT", { name: name.trim() }));
          setEdit(null); rows.reload();
        });
      }}>
        <Input label={t("设备名称", "Device name")} value={name} onChange={event => setName(event.target.value)} maxLength={128} required autoFocus/>
        <Feedback error={action.error} t={t}/>
        <div className="lb-actions"><Button type="button" variant="secondary" disabled={action.busy} onClick={() => setEdit(null)}>{t("取消", "Cancel")}</Button>
          <Button type="submit" disabled={!name.trim() || action.busy}>{t("保存", "Save")}</Button></div>
      </form>
    </Modal>
  </section>;
}

export default function SettingsConnection(props) {
  const { status, t, offline } = props;
  const local = status.mode === "local", remoteOffline = !local && offline;
  const origin = window.location.origin;
  return <div className="st-stack"><section className="st-group">
    <h2 ref={props.headingRef} id="connection" className="st-deep-target" tabIndex={-1}>{t("书库连接", "Library connection")}</h2>
    {local ? <div className="st-box st-connection-box"><div className="st-person"><Glyph as={HardDriveIcon} size={28}/>
      <div className="st-item-text"><strong>{t("本机书库", "On this device")}</strong><small>{origin}</small></div></div></div> :
      <ServerAddress origin={origin} t={t} offline={remoteOffline}/>}
    <p className="st-hint">{t("要切换书库，请在浏览器中打开另一个书库的网址。", "To switch libraries, open the other library’s address in your browser.")}</p>
  </section>
  {remoteOffline ? <p className="st-hint">{t("联网后可管理已连接的设备。", "Connect to manage your devices.")}</p> : <>
    {!local && <ConnectedClients {...props}/>}
    <ReadingDevices {...props} local={local}/>
  </>}
  </div>;
}
