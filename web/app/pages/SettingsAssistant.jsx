import { OfflinePlugin, PersonalVoices } from "./OfflineSpeech.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Combobox } from "@cloudflare/kumo/components/combobox";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Choice, Feedback, Modal, jsonRequest, useAction } from "./PageParts.jsx";

const path = "/plugins/assistant";
const changeEvent = "lampbean.assistant-change";
const publicEdge = "https://edge-tts.czyt.eu.org";

const textPresets = {
  open_ai_responses: ["OpenAI Responses", "https://api.openai.com/v1", "gpt-4.1-mini"],
  open_ai_chat: ["OpenAI Chat Completions", "https://api.openai.com/v1", "gpt-4.1-mini"],
  claude: ["Claude Messages", "https://api.anthropic.com/v1", "claude-sonnet-4-6"],
  gemini: ["Gemini generateContent", "https://generativelanguage.googleapis.com/v1beta", "gemini-2.5-flash"],
};

export function useAssistantSettings(api, offline, owner) {
  const [value, setValue] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload(count => count + 1), []);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    const {signal} = controller;
    setError("");
    api(path, {signal}).then(row => { if (!signal.aborted) setValue(row); }).catch(err => {
      if (!signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [api, offline, reload]);
  useEffect(() => {
    function visible() { if (!document.hidden) refresh(); }
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [refresh]);
  useEffect(() => {
    function changed(event) {
      if (event.key !== changeEvent) return;
      try { if (JSON.parse(event.newValue)?.owner === owner) refresh(); } catch { /* Older event values are ignored. */ }
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [owner, refresh]);
  function update(response) {
    const {preview: _preview, ...row} = response;
    setValue(current => current?.revision > row.revision ? current : row);
    try { localStorage.setItem(changeEvent, JSON.stringify({owner, revision:row.revision})); }
    catch { /* Other tabs revalidate when brought forward. */ }
  }
  return {value, error, update, refresh, offline};
}

export function AssistantPlugin({ assistant, api, t, navigate }) {
  const action = useAction();
  const {value, error, update, refresh, offline} = assistant;
  const label = t("阅读助手", "Reading assistant");
  return <section className="st-group">
    <h2>{t("阅读插件", "Reading plugins")}</h2>
    <div className="st-box">
      <div className="st-row">
        <div className="st-item-text"><strong>{label}</strong>
          <small>{t("为当前书籍提供问答、关键词检索和朗读。", "Ask questions, find passages and listen to the current book.")}</small>
        </div>
        <div className="st-row-actions">
          {value?.enabled && <Button variant="secondary" onClick={() => navigate("/settings#assistant")}>{t("配置", "Configure")}</Button>}
          <Switch aria-label={t("启用阅读助手", "Enable reading assistant")} checked={!!value?.enabled}
            disabled={offline || !value || action.busy} onCheckedChange={enabled => action.run(async () => {
              try { update(await api(path, jsonRequest("PUT", {enabled, revision:value.revision}))); }
              catch (error) { if (error.status === 409) refresh(); throw error; }
            })}/>
        </div>
      </div>
      <OfflinePlugin {...{assistant, api, t}}/>
    </div>
    {offline && <p className="st-hint">{t("连接书库后可修改阅读助手。", "Connect to your library to change the reading assistant.")}</p>}
    <Feedback error={action.error || error} retry={error && refresh} t={t}/>
  </section>;
}

function speechHelp(t) {
  return <details className="st-assistant-help">
    <summary>{t("自建语音服务", "Self-host a speech service")}</summary>
    <ol>
      <li>{t("想先试听，可以用「填入公共服务器」；开始朗读后，书籍片段会发送给所选服务。", "To try it first, use “Fill in public server.” When you start reading aloud, the passage is sent to the selected service.")}</li>
      <li>{t("在 Cloudflare 部署原版 Worker 后，选择「Cloudflare 托管的 Edge TTS」。填写 Worker 地址（例如 https://example.workers.dev），音色可先试 zh-CN-XiaoxiaoNeural。也可点「获取音色」从服务列表中选择。仅当部署要求 Bearer 密钥时填写密钥。", "After deploying the original Worker to Cloudflare, choose “Cloudflare-hosted Edge TTS.” Enter the Worker address (for example, https://example.workers.dev) and try en-US-AvaMultilingualNeural. Select “Load voices” to find other voices. Enter a key if your deployment requires a Bearer token.")} <a href="https://github.com/DIYgod/cloudflare-edge-tts#deployment" target="_blank" rel="noreferrer">{t("原版部署说明", "Worker deployment guide")}</a></li>
      <li>{t("如果部署提供 /v1/audio/speech，选择「OpenAI 格式的音频服务」。地址填到 /v1，模型使用服务指定的名称（例如 tts-1）。", "If the deployment exposes /v1/audio/speech, choose “OpenAI-compatible audio service.” End the address with /v1 and use the service’s model name, such as tts-1.")} <a href="https://github.com/linshenkx/edge-tts-openai-cf-worker" target="_blank" rel="noreferrer">{t("兼容部署示例", "Compatible deployment example")}</a></li>
      <li>{t("点「测试并保存」，再用试听播放器检查音色。", "Select “Test and save,” then listen to the preview to check the voice.")}</li>
    </ol>
  </details>;
}

function EdgeVoicePicker({ catalog, voice, choose, disabled, t }) {
  const placeholder = t("搜索音色、语言或 ID", "Search voices, languages or IDs");
  const name = option => option.name ? option.name + " · " + option.id : option.id;
  return <Combobox items={catalog} value={catalog.find(option => option.id === voice) || null}
    disabled={disabled} itemToStringLabel={name} isItemEqualToValue={(a,b) => a.id === b.id}
    onValueChange={option => { if (option) choose(option.id); }}>
    <Combobox.TriggerValue className="st-zone-trigger" aria-label={t("选择音色", "Choose a voice")}>
      {option => option?.name || option?.id || t("选择音色", "Choose a voice")}
    </Combobox.TriggerValue>
    <Combobox.Content align="start" className="st-zone-popup">
      <Combobox.Input placeholder={placeholder} aria-label={placeholder}/>
      <Combobox.Empty>{t("没有匹配的音色", "No matching voices")}</Combobox.Empty>
      <Combobox.List>{option => <Combobox.Item key={option.id} value={option}>
        <span className="st-zone-option"><span>{option.name || option.id}</span>
          <small>{[option.locale, option.id].filter(Boolean).join(" · ")}</small></span>
      </Combobox.Item>}</Combobox.List>
    </Combobox.Content>
  </Combobox>;
}

function ProviderForm({ kind, assistant, api, t, lang, blocked }) {
  const speech = kind === "speech", saved = assistant.value?.[kind], action = useAction();
  const [draft, setDraft] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [voiceFeedback, setVoiceFeedback] = useState(null);
  const voiceRequest = useRef(null);
  const plugin = assistant.value?.neutts;
  const speechPresets = {
    ...((plugin?.installed || saved?.protocol === "neutts" || draft?.protocol === "neutts") ? {
      neutts: [t("NeuTTS · 离线朗读", "NeuTTS · Offline"), "", "neutts-mini-1", lang === "zh-CN" ? "mei" : "amelia"],
    } : {}),
    open_ai: [t("OpenAI 格式的音频服务", "OpenAI-compatible audio service"), "https://api.openai.com/v1", "tts-1", "alloy"],
    cloudflare_edge: [t("Cloudflare 托管的 Edge TTS", "Cloudflare-hosted Edge TTS"), "", "",
      lang === "zh-CN" ? "zh-CN-XiaoxiaoNeural" : "en-US-AvaMultilingualNeural"],
  };
  const presets = speech ? speechPresets : textPresets;
  const protocol = draft?.protocol || saved?.protocol || (speech ? "open_ai" : "open_ai_responses");
  const [, defaultEndpoint, defaultModel, defaultVoice] = presets[protocol];
  const local = speech && protocol === "neutts";
  const edge = speech && protocol === "cloudflare_edge";
  const endpoint = draft?.endpoint ?? saved?.endpoint ?? defaultEndpoint;
  const model = draft?.model ?? saved?.model ?? defaultModel;
  const voice = draft?.voice ?? saved?.voice ?? defaultVoice;
  const key = draft?.key || "";
  const hasKey = saved?.has_key && saved.protocol === protocol && saved.endpoint === endpoint.trim().replace(/\/+$/, "");
  const label = t("接口类型", "API type");
  const heading = speech ? t("书籍朗读", "Read aloud") : t("问答与检索", "Questions and search");
  const disabled = action.busy || blocked;
  useEffect(() => () => voiceRequest.current?.abort(), []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const current = () => ({protocol, endpoint, model, voice, key});
  function resetCatalog() {
    voiceRequest.current?.abort();
    voiceRequest.current = null;
    setCatalog(null);
    setVoiceFeedback(null);
  }
  function change(field, next) {
    if (field === "endpoint" || field === "key") resetCatalog();
    setDraft({...current(), [field]:next});
    if (preview) setPreview(null);
  }
  function choose(protocol) {
    resetCatalog();
    const [, endpoint, model, voice] = presets[protocol];
    setDraft({protocol, endpoint, model, voice, key:""});
    setPreview(null);
  }
  async function loadVoices() {
    voiceRequest.current?.abort();
    const controller = new AbortController();
    voiceRequest.current = controller;
    const {signal} = controller;
    const body = {revision:assistant.value.revision, endpoint};
    if (key.trim()) body.key = key;
    setVoiceFeedback({loading:true});
    try {
      const options = await api(path + "/voices", {...jsonRequest("POST",body),signal});
      if (signal.aborted) return;
      setCatalog(options);
      setVoiceFeedback({status:t("请选择音色。", "Choose a voice from the list.")});
    } catch (error) {
      if (signal.aborted) return;
      if (error.status === 409) assistant.refresh();
      setVoiceFeedback({error:t("暂时无法获取音色。请检查地址和密钥，或直接输入音色 ID。", "Could not load voices. Check the address and key, or enter a voice ID directly.")});
    }
  }
  function submit(event) {
    event.preventDefault();
    voiceRequest.current?.abort();
    setVoiceFeedback(null);
    action.run(async () => {
      const body = {revision:assistant.value.revision, protocol, endpoint, model, locale:lang};
      if (speech) body.voice = voice;
      if (key.trim()) body.key = key;
      try {
        const result = await api(path + "/" + kind, jsonRequest("POST", body));
        if (result.preview) {
          const audio = Uint8Array.from(atob(result.preview), value => value.charCodeAt(0));
          setPreview(URL.createObjectURL(new Blob([audio], {type:local ? "audio/wav" : "audio/mpeg"})));
        }
        assistant.update(result);
        setDraft(null);
      } catch (error) {
        if (error.status === 409) assistant.refresh();
        if (local) throw error;
        if (error.status === 400) throw new Error(t("测试失败。请检查接口类型、地址、密钥以及模型或音色。", "The test failed. Check the API type, address, key and model or voice."));
        throw error;
      }
    }, speech ? t("已保存。可试听测试音频。", "Saved. You can play the preview.") : t("已验证并保存。", "Tested and saved."));
  }
  return <section className="st-group st-assistant-section" aria-labelledby={`assistant-${kind}-heading`}>
    <div className="st-heading-actions"><h2 id={`assistant-${kind}-heading`}>{heading}</h2>
      <span className="st-assistant-state" data-tested={!!saved}>
        {saved ? t("已验证", "Tested") : t("待配置", "Setup needed")}
      </span>
    </div>
    <form className="st-box st-assistant-form" onSubmit={submit}>
      <div className="st-assistant-fields">
        <Choice label={label} value={protocol} onChange={choose} disabled={disabled}
          options={Object.entries(presets).map(([value, [label]]) => ({value, label}))}/>
        {!local && !edge && <Input label={t("模型", "Model")} value={model} onChange={e => change("model", e.target.value)}
          required maxLength={128} spellCheck={false} disabled={disabled}/>}
        {speech && !local && !edge && <Input label={t("音色", "Voice")} value={voice} onChange={e => change("voice", e.target.value)}
          required maxLength={128} spellCheck={false} disabled={disabled}/>}
        {local && <Choice label={t("音色", "Voice")} value={voice} onChange={v => change("voice", v)} disabled={disabled}
          options={[...(plugin?.voices || []).map(({id,name}) => ({value:id,label:name})),
            ...["mei", "wei", "hao", "amelia", "oscar", "chloe"].map(value => ({value,label:value + " · " + (["mei","wei","hao"].includes(value) ? "中文" : value === "chloe" ? "Français" : "English")}))]}/>}
        {!local && <Input label={edge ? t("API 密钥（可选）", "API key (optional)") : t("API 密钥", "API key")}
          type="password" maxLength={2048} value={key} onChange={e => change("key", e.target.value)} autoComplete="new-password"
          placeholder={hasKey ? t("保留已保存的密钥", "Keep the saved key") : undefined}
          required={!edge && !hasKey ? true : undefined} disabled={disabled}/>}
      </div>
      {local ? (!plugin?.installed && <p>{t("请先在插件中安装 NeuTTS。", "Install NeuTTS in Plugins first.")}</p>) : edge ? <div className="st-assistant-edge">
        <Input label={t("Worker 地址", "Worker address")} required type="url" maxLength={1024}
          placeholder="https://example.workers.dev" value={endpoint} autoComplete="off" spellCheck={false}
          onChange={event => change("endpoint", event.target.value)} disabled={disabled}/>
        <Button type="button" variant="secondary" disabled={disabled || endpoint === publicEdge} onClick={() => {
          resetCatalog();
          setDraft({...current(), endpoint:publicEdge, key:""});
          setPreview(null);
        }}>{t("填入公共服务器", "Fill in public server")}</Button>
      </div> : <details className="st-assistant-help" open={endpoint !== defaultEndpoint ? true : undefined}>
          <summary>{t("自定义服务地址", "Custom service address")}</summary>
          <Input label={t("API 地址", "API address")} required type="url" maxLength={1024}
            value={endpoint} autoComplete="off" spellCheck={false} onChange={event => change("endpoint", event.target.value)} disabled={disabled}/>
          {speech && <p>{t("兼容服务填写基础地址（通常以 /v1 结尾）。", "For compatible services, enter the base URL, usually ending in /v1.")}</p>}
        </details>}
      {edge && <div className="st-assistant-voice">
        <div className="st-assistant-edge">
          <Input label={t("音色 ID", "Voice ID")} value={voice} onChange={event => change("voice", event.target.value)}
            required maxLength={128} spellCheck={false} disabled={disabled}/>
          {catalog
            ? <EdgeVoicePicker {...{catalog, voice, disabled, t}} choose={value => change("voice",value)}/>
            : <Button type="button" variant="secondary" disabled={disabled || !endpoint.trim() || voiceFeedback?.loading}
              onClick={loadVoices}>{voiceFeedback?.loading ? t("正在获取…", "Loading voices…") : t("获取音色", "Load voices")}</Button>}
        </div>
        <Feedback error={voiceFeedback?.error} notice={voiceFeedback?.status} t={t}/>
      </div>}
      <div className="st-assistant-submit">
        <Button type="submit" variant="primary" disabled={disabled || (local && !plugin?.installed)}>{action.busy ? t("正在连接…", "Connecting…") : t("测试并保存", "Test and save")}</Button>
        {saved && <Button type="button" variant="secondary" disabled={disabled} onClick={() => setConfirm(true)}>{t("移除配置", "Remove setup")}</Button>}
      </div>
      <Feedback error={action.error} notice={action.notice} t={t}/>
      {preview && <audio controls src={preview} aria-label={t("试听音频", "Voice preview")}/>}
    </form>
    {speech && !local && speechHelp(t)}
    {confirm && <Modal open close={() => setConfirm(false)} busy={action.busy} title={t("移除此项配置？", "Remove this setup?")}>
      <p>{t("移除后，阅读器会隐藏此项功能。", "This feature will disappear from the reader.")}</p>
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button variant="secondary" onClick={() => setConfirm(false)} disabled={action.busy}>{t("取消", "Cancel")}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={() => action.run(async () => {
          try { assistant.update(await api(path + "/" + kind, jsonRequest("DELETE", {revision:assistant.value.revision}))); }
          catch (error) { if (error.status === 409) assistant.refresh(); throw error; }
          setDraft(null); setPreview(null); setConfirm(false);
        }, t("已移除配置。", "Setup removed."))}>{t("移除", "Remove")}</Button>
      </div>
    </Modal>}
  </section>;
}

export default function SettingsAssistant({ assistant, api, t, lang }) {
  return <div className="st-stack">
    <p className="st-hint">{t("使用问答或朗读时，灯豆阅读会向你配置的服务发送相应的书籍片段。", "When you ask a question or start narration, Lampbean sends the relevant book excerpts to the service you configure.")}</p>
    {assistant.offline && <p className="st-hint">{t("连接书库后可测试或修改配置。", "Connect to your library to test or change these settings.")}</p>}
    <ProviderForm kind="text" {...{assistant, api, t, lang}} blocked={assistant.offline}/>
    <ProviderForm kind="speech" {...{assistant, api, t, lang}} blocked={assistant.offline}/>
    <PersonalVoices {...{assistant, api, t, lang}}/>
  </div>;
}
