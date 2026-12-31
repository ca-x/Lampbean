import React, { useEffect, useRef, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Choice, Feedback, Modal, jsonRequest, useAction } from "./PageParts.jsx";

const path = "/plugins/assistant/neutts";
const license = "https://github.com/neuphonic/neutts/blob/v2.0.1/LICENSE";

export function OfflinePlugin({assistant, api, t}) {
  const plugin = assistant.value?.neutts;
  const [confirm, setConfirm] = useState(false);
  const action = useAction();
  if (!plugin) return null;
  const install = !plugin.installed;
  const title = install ? t("下载并安装", "Download and install") : t("卸载", "Uninstall");
  return <div className="st-row">
    <div className="st-item-text"><strong>NeuTTS Mini 1 · {t("离线朗读", "Offline narration")}</strong>
      <small>{!install ? t("已安装。启用阅读助手后，可在书籍朗读中选择音色。", "Installed. Enable Reading assistant and choose a voice in Read aloud.") :
        !plugin.supported ? t("书库设备不支持此运行时。", "Not supported on this library host.") :
        plugin.manage ? t("在书库设备上合成语音、提取音色，不调用云端。", "Synthesize speech and extract voices on the library host without a cloud service.") : t("请联系书库管理员安装。", "Ask your library administrator to install.")}</small>
    </div>
    {plugin.manage && (plugin.supported || !install) && <Button variant="secondary" disabled={assistant.offline || action.busy} onClick={() => setConfirm(true)}>{title}</Button>}
    {confirm && <Modal open title={`${title} NeuTTS Mini 1`} close={() => setConfirm(false)} busy={action.busy}>
      {install ? <p>{t("下载约 128 MB 模型，未预装运行时的设备另需约 11 MB。模型、运行时与生成的音频受商业使用限制，年收入达到 100 万美元请先确认授权。", "Downloads about 128 MB of models and, if needed, an 11 MB runtime. Commercial restrictions apply to models, runtime and output. Check licensing first at annual revenue of US$1 million or more.")} <a href={license} target="_blank" rel="noreferrer">NeuTTS Open License 1.1</a></p> :
        <p>{t("所有用户的离线朗读将停止。保留个人音色与配置，不自动切换到云端。", "Stops offline narration for all users. Personal voices and settings remain. No cloud fallback.")}</p>}
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button variant="secondary" disabled={action.busy} onClick={() => setConfirm(false)}>{t("取消", "Cancel")}</Button>
        <Button variant={install ? "primary" : "destructive"} disabled={action.busy} onClick={() => action.run(async () => {
          assistant.update(await api(path, jsonRequest("PUT", {installed:install, accept_license:install})));
          setConfirm(false);
        })}>{action.busy ? t("正在处理…", "Working…") : install ? t("同意许可并安装", "Accept license and install") : title}</Button>
      </div>
    </Modal>}
  </div>;
}

async function pcm16(file, t) {
  if (!file || file.size > 10 * 1024 * 1024) throw new Error(t("请选择不超过 10 MB 的录音。", "Choose a recording up to 10 MB."));
  const ctx = new OfflineAudioContext(1, 1, 24000);
  const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  if (buffer.duration < 2 || buffer.duration > 20) throw new Error(t("录音时长应为 2–20 秒。", "Use a 2–20 second recording."));
  const samples = buffer.getChannelData(0);
  let bytes = "", peak = 0;
  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
    const n = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
    bytes += String.fromCharCode(n & 255, (n >> 8) & 255);
  }
  if (peak < 0.01) throw new Error(t("录音音量太低。", "Recording is too quiet."));
  return btoa(bytes);
}

export function PersonalVoices({assistant, api, lang, t}) {
  const plugin = assistant.value?.neutts;
  const [language, setLanguage] = useState(lang === "zh-CN" ? "zh" : "en");
  const [file, setFile] = useState(null);
  const [recording, setRecording] = useState(false);
  const [remove, setRemove] = useState(null);
  const recorder = useRef(null), input = useRef(null);
  const action = useAction();
  useEffect(() => () => { recorder.current?.stream.getTracks().forEach(track => track.stop()); }, []);
  if (!plugin?.installed && !plugin?.voices.length) return null;
  const disabled = action.busy || recording || assistant.offline;
  async function record() {
    const stream = await navigator.mediaDevices.getUserMedia({audio:true});
    try {
      if (!input.current) return;
      const mic = recorder.current = new MediaRecorder(stream);
      const chunks = [];
      setRecording(true);
      await new Promise((resolve, reject) => {
        mic.ondataavailable = e => chunks.push(e.data);
        mic.onstop = resolve;
        mic.onerror = reject;
        mic.start();
        setTimeout(() => { if (mic.state === "recording") mic.stop(); }, 6000);
      });
      if (input.current) input.current.value = "";
      setFile(new File(chunks, t("麦克风录音", "Microphone recording"), {type:mic.mimeType}));
    } finally {
      stream.getTracks().forEach(track => track.stop());
      recorder.current = null;
      setRecording(false);
    }
  }
  async function mutate(suffix, method, data) {
    try {
      assistant.update(await api(path + "/voices" + suffix, jsonRequest(method, {revision:assistant.value.revision, ...data})));
    } catch (e) { if (e.status === 409) assistant.refresh(); throw e; }
  }
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget, fields = new FormData(form);
    action.run(async () => {
      await mutate("", "POST", {name:fields.get("name"), transcript:fields.get("transcript"), authorized:fields.has("authorized"), language, pcm:await pcm16(file, t)});
      form.reset(); setFile(null);
    }, t("音色已添加。请在上方选择并测试保存。", "Voice added. Choose it above, then test and save."));
  }
  return <section className="st-group">
    <h2>{t("个人音色", "Personal voices")} · {plugin.voices.length}/16</h2>
    {plugin.voices.map(item => <div key={item.id} className="st-row">
      <strong>{item.name}</strong>
      {assistant.value.speech?.voice === item.id && assistant.value.speech.protocol === "neutts" ? <small>{t("使用中，请先切换音色", "In use. Switch voices first.")}</small> :
        <Button variant="secondary" disabled={disabled} onClick={() => setRemove(item)}>{t("删除", "Delete")}</Button>}
    </div>)}
    {remove && <Modal open title={`${t("删除音色", "Delete voice")} · ${remove.name}?`} close={() => setRemove(null)} busy={action.busy}>
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions"><Button variant="secondary" disabled={action.busy} onClick={() => setRemove(null)}>{t("取消", "Cancel")}</Button>
        <Button variant="destructive" disabled={action.busy} onClick={() => action.run(async () => { await mutate("/" + remove.id, "DELETE"); setRemove(null); })}>{t("删除", "Delete")}</Button></div>
    </Modal>}
    {plugin.installed && plugin.voices.length < 16 && <form className="st-box st-assistant-form" onSubmit={submit}>
      <p className="st-hint">{t("建议使用 5–8 秒的清晰单人录音。提取时录音会发送至书库设备，仅加密保存音色编码和原文，不保存录音。", "Use 5–8 seconds of clear speech from one speaker. Audio goes to your library host for extraction. Only the encoded voice and transcript are stored encrypted, not the recording.")}</p>
      <div className="st-assistant-fields">
        <Input name="name" label={t("音色名称", "Voice name")} required maxLength={16} disabled={disabled}/>
        <Choice label={t("录音语言", "Recording language")} options={[{label:"中文", value:"zh"}, {label:"English", value:"en"}]} value={language} onChange={setLanguage} disabled={disabled}/>
        <Input name="transcript" label={t("录音原文", "Exact transcript")} required maxLength={160} disabled={disabled}/>
      </div>
      <input ref={input} type="file" accept="audio/*" aria-label={t("选择录音", "Choose audio")} disabled={disabled} onChange={e => setFile(e.target.files[0])}/>
      {navigator.mediaDevices?.getUserMedia && window.MediaRecorder && <Button type="button" variant="secondary" disabled={disabled} onClick={() => action.run(record)}>{recording ? t("正在录音…", "Recording…") : t("录制 6 秒", "Record 6 seconds")}</Button>}
      {file && <small>{file.name}</small>}
      <label><input type="checkbox" name="authorized" required disabled={disabled}/> {t("这是我的声音，或我已获得提取并使用该音色的明确授权。", "This is my voice or I have explicit permission to extract and use it.")}</label>
      <Button type="submit" variant="primary" disabled={disabled || !file}>{t("提取音色", "Extract voice")}</Button>
    </form>}
    {!remove && <Feedback error={action.error} notice={action.notice} t={t}/>}
  </section>;
}
