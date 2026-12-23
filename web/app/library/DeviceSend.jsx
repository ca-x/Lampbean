import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import TabletIcon from 'kubai-icons-react/line/icons/tablet';
import SendIcon from 'kubai-icons-react/line/icons/send';
import { Glyph } from '../Glyph.jsx';
import { Feedback, jsonRequest } from "../pages/PageParts.jsx";

import "./device-send.css";

export const devicePath = "/plugins/device-send";
export const deviceKinds = ["kindle", "boox"];
export const deviceHash = kind => "send-to-" + kind;

const kindleFormats = new Set(["epub", "pdf", "txt", "md", "markdown", "html", "htm", "jpg", "jpeg", "png", "gif", "bmp", "mobi", "azw", "azw3", "prc", "djvu"]);

export function deviceName(kind, t) {
  return kind === "kindle" ? t("发送到 Kindle", "Send to Kindle") : t("发送到文石", "Send to Boox");
}

export function useDeviceSend(api, offline) {
  const [value, setValue] = useState(null), [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0), [generation, setGeneration] = useState(0);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(() => { setLoading(true); setAttempt(n => n + 1); }, []);
  const update = useCallback(response => {
    setValue(current => Object.fromEntries(deviceKinds.map(kind => [
      kind, current?.[kind]?.revision > response[kind]?.revision ? current[kind] : response[kind],
    ])));
  }, []);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    setError(null); setLoading(true);
    api(devicePath, {signal:controller.signal}).then(data => {
      if (!controller.signal.aborted) { update(data); setGeneration(n => n + 1); }
    }).catch(err => {
      if (!controller.signal.aborted) setError(err);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, attempt, offline, update]);
  return {value, error, refresh, update, generation, loading};
}

export function deviceReady(kind, plugin) {
  return !!(plugin?.available && plugin.enabled && (kind === "kindle" ? plugin.config?.recipient : plugin.config?.address));
}

function sendError(error, kind, t) {
  if (error.status === 409) return t("设置已更改，请核对收件地址后再发送。", "Settings changed. Review the destination before sending again.");
  if (error.status === 401 || error.status === 403) return t("当前账号无法发送这本书。", "This account cannot send the book.");
  if (error.status === 404) return t("书籍已不在书架上。", "The book is no longer on the shelf.");
  if (error.status === 413) return t("此文件超过发送大小限制。", "This file is too large to send.");
  if (kind === "boox") return t("未能确认送达。请确认文石仍开启 BooxDrop，再查看设备上是否已收到文件。", "Delivery could not be confirmed. Keep BooxDrop open and check the reader for the file before trying again.");
  return t("未能确认送达。重试前请查看发件邮箱与 Kindle 书库。", "Could not confirm delivery. Check your mail account and Kindle library before trying again.");
}

export function DeviceSendBook({ book, api, state, kind:only, offline, disabled, onBusyChange, t }) {
  const [confirm, setConfirm] = useState(null), [sending, setSending] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const cancel = useRef(null), actions = useRef({}), restore = useRef(null), running = useRef(false);
  const confirmationId = useId();
  const kinds = (only ? [only] : deviceKinds).filter(kind => state.value?.[kind]?.available && state.value[kind].enabled);
  const activePlugin = confirm && state.value?.[confirm.kind];
  const stale = confirm && (!deviceReady(confirm.kind, activePlugin) || activePlugin.revision !== confirm.revision);
  const unavailable = offline || disabled || state.loading;

  useLayoutEffect(() => {
    if (confirm) cancel.current?.focus();
    else if (restore.current) {
      actions.current[restore.current]?.focus();
      restore.current = null;
    }
  }, [confirm]);

  function prepare(kind, plugin) {
    setNotice(""); setError("");
    const destination = kind === "kindle" ? plugin.config.recipient : plugin.config.address;
    setConfirm({kind, destination, revision:plugin.revision, toLibrary:plugin.config.to_library});
  }

  function dismiss() {
    restore.current = confirm.kind;
    setConfirm(null);
  }

  async function send(event) {
    event.preventDefault();
    if (unavailable || stale || !confirm || running.current) return;
    running.current = true;
    setSending(true); setError(""); onBusyChange?.(true);
    try {
      await api("/docs/" + encodeURIComponent(book.id) + "/send/" + confirm.kind, jsonRequest("POST", {revision:confirm.revision}));
      setNotice(confirm.kind === "kindle"
        ? t("已提交给邮件服务。请在 Kindle 联网同步后查看。", "Submitted to your mail service. Check your Kindle after it syncs.")
        : t("文石设备已接收文件。", "The Boox reader received the file."));
      dismiss();
    } catch (err) {
      setError(sendError(err, confirm.kind, t));
      if (err.status === 409) { dismiss(); state.refresh(); }
    } finally {
      running.current = false; setSending(false); onBusyChange?.(false);
    }
  }

  if (!kinds.length && !confirm && !notice && !error) return null;
  return <div className="lb-device-send">
    <div className="lb-device-actions">
      {kinds.map(kind => {
        const plugin = state.value[kind], label = deviceName(kind, t);
        const Icon = kind === "kindle" ? SendIcon : TabletIcon;
        if (!deviceReady(kind, plugin)) return !only && !offline &&
          <LinkButton key={kind} variant="secondary" href={"/settings#" + deviceHash(kind)} icon={<Glyph as={Icon} size={16}/>}>
            {kind === "kindle" ? t("配置 Kindle", "Configure Kindle") : t("配置文石", "Configure Boox")}
          </LinkButton>;
        const unsupported = kind === "kindle" && !kindleFormats.has(String(book.format).toLowerCase());
        return <Button key={kind} ref={node => { actions.current[kind] = node; }} variant="secondary"
          icon={<Glyph as={Icon} size={16}/>} disabled={unavailable || unsupported || sending}
          aria-describedby={unsupported ? confirmationId + "-format" : undefined}
          aria-expanded={confirm?.kind === kind} aria-controls={confirm?.kind === kind ? confirmationId : undefined}
          onClick={() => prepare(kind, plugin)}>{label}</Button>;
      })}
    </div>
    {kinds.includes("kindle") && deviceReady("kindle", state.value.kindle) && !kindleFormats.has(String(book.format).toLowerCase()) &&
      <p className="lb-subtle" id={confirmationId + "-format"}>{t("此格式不适合发送到 Kindle。请使用 EPUB、PDF 或 Kindle 支持的其他格式。", "Use EPUB, PDF, or another Kindle-compatible format for this book.")}</p>}
    {offline && <p className="lb-subtle">{t("联网后可发送书籍。", "Connect to send books.")}</p>}
    {confirm && <form id={confirmationId} method="post" className="lb-device-confirm" aria-labelledby={confirmationId + "-heading"}
      onSubmit={send} aria-busy={sending} onKeyDown={event => {
        if (event.key === "Escape" && !sending) {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      }}>
      <h3 id={confirmationId + "-heading"}>{deviceName(confirm.kind, t)}</h3>
      <p><strong>{book.title}</strong></p>
      <p>{t("发送至", "To")} <bdi>{confirm.destination}</bdi></p>
      {confirm.kind === "boox" && <p>{confirm.toLibrary
        ? t("文石会将文件导入书库。", "Boox will import the file to its library.")
        : t("文石会将文件保存到本机存储。", "Boox will save the file to device storage.")}</p>}
      {stale && <p role="status">{t("设置已更改，请取消并重新选择。", "Settings changed. Cancel and choose the destination again.")}</p>}
      <div className="lb-device-actions">
        <Button ref={cancel} type="button" variant="secondary" disabled={sending} onClick={dismiss}>{t("取消", "Cancel")}</Button>
        <Button type="submit" variant="primary" disabled={sending || unavailable || stale}>
          {sending ? t("正在发送…", "Sending…") : t("发送书籍", "Send book")}
        </Button>
      </div>
    </form>}
    <Feedback error={error} notice={notice} t={t}/>
  </div>;
}
