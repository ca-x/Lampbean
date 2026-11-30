import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Dialog } from "@cloudflare/kumo/components/dialog";
import { Select } from "@cloudflare/kumo/components/select";
import "./pages.css";

export function useResources(api, paths) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ data: null, error: "", loading: true });
  const reload = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState(old => ({ ...old, error: "", loading: true }));
    Promise.all(paths.map(path => api(path, { signal }))).then(values => {
      if (!signal.aborted) setState({ data: values, loading: false, error: "" });
    }).catch(error => {
      if (!signal.aborted) setState(old => ({ ...old, loading: false, error: error.message }));
    });
    return () => controller.abort();
  }, [api, paths, revision]);
  return { ...state, reload };
}

export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function run(action, success = "") {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, notice, run };
}

export function Feedback({ error, notice, retry, t }) {
  return <>{error && <div role="alert" className="lb-feedback">{error}
    {retry && <Button variant="secondary" onClick={retry}>{t("重试", "Retry")}</Button>}
  </div>}{notice && <p className="lb-notice" role="status">{notice}</p>}</>;
}

export function Choice({ label, options, value, onChange, disabled, hideLabel = false }) {
  return <Select {...(hideLabel ? {"aria-label":label} : {label})} value={value} disabled={disabled}
    onValueChange={next => { if (next != null) onChange(next); }}
    renderValue={next => options.find(option => option.value === next)?.label ?? next}>
    {options.map(option => <Select.Option key={option.value} value={option.value}>{option.label}</Select.Option>)}
  </Select>;
}

export function Modal({ open, close, title, children, busy = false }) {
  return <Dialog.Root open={open} onOpenChange={value => { if (!value && !busy) close(); }}>
    <Dialog className="lb-dialog">
      <Dialog.Title>{title}</Dialog.Title>
      {children}
    </Dialog>
  </Dialog.Root>;
}

export function readerURL(id, lang, locator) {
  const query = new URLSearchParams({ id, lang });
  if (locator) query.set("page", String(locator.kind === "fixed" ? locator.page : locator.section));
  if (locator?.kind === "reflow" && locator.para > 0) query.set("para", String(locator.para));
  return "/reader?" + query;
}

export function dateTime(seconds, lang) {
  return seconds ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(seconds * 1000) : "—";
}

export function jsonRequest(method, body) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}
