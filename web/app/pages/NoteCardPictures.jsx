import React, { useEffect, useRef, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Select } from "@cloudflare/kumo/components/select";
import ImageIcon from 'kubai-icons-react/line/icons/image';
import UploadIcon from 'kubai-icons-react/line/icons/upload';
import TrashIcon from 'kubai-icons-react/line/icons/trash';
import { Glyph } from '../Glyph.jsx';
import { createStore, get, update } from "idb-keyval";
import fern from "../art/card-fern.webp";
import moon from "../art/card-moon.webp";
import tides from "../art/card-tides.webp";
import { Feedback, useAction } from "./PageParts.jsx";
import { imageBlob, loadImage } from "./noteCardImage.js";
import "./noteCards.css";

const initial = { selected: "fern", photos: [] };
let storage;
const store = () => storage ||= createStore("lampbean-note-cards", "preferences");

export function usePictures(owner, t) {
  const [prefs, setPrefs] = useState(null), [failed, setFailed] = useState(false);
  const [urls, setUrls] = useState([]);
  const key = "lampbean.quote-picture." + owner;
  const readDefault = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const [preferred, setPreferred] = useState(readDefault);
  useEffect(() => {
    const changed = event => { if (event.key === key) setPreferred(event.newValue); };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [key]);
  useEffect(() => {
    let active = true;
    const refresh = () => Promise.resolve().then(() => get(owner, store())).then(value => {
      if (!active) return;
      const next = value || initial;
      setPrefs(last => {
        const samePhotos = last?.photos.length === next.photos.length && next.photos.every((photo, i) => photo.id === last.photos[i].id);
        if (!samePhotos) return next;
        return last.selected === next.selected ? last : { ...next, photos: last.photos };
      });
      setFailed(false);
    }).catch(() => { if (active) { setPrefs(initial); setFailed(true); } });
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("lampbean-note-pictures", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); window.removeEventListener("lampbean-note-pictures", refresh); };
  }, [owner]);
  useEffect(() => {
    const photos = (prefs?.photos || []).map(photo => ({ id: photo.id, name: photo.name, src: URL.createObjectURL(photo.blob), personal: true }));
    setUrls(photos);
    return () => photos.forEach(photo => URL.revokeObjectURL(photo.src));
  }, [prefs?.photos]);
  async function change(transform) {
    try { await update(owner, value => transform(value || initial), store()); }
    catch { throw new Error(t("无法在当前浏览器保存配图，请检查设备存储空间。", "Pictures could not be saved. Check the storage available to this browser.")); }
    window.dispatchEvent(new Event("lampbean-note-pictures"));
  }
  async function setDefault(id) {
    try {
      localStorage.setItem(key, id);
      setPreferred(id);
    } catch {
      await change(prefs => ({ ...prefs, selected: id }));
    }
  }
  async function removePicture(id) {
    await change(prefs => ({ selected: prefs.selected === id ? "none" : prefs.selected,
      photos: prefs.photos.filter(photo => photo.id !== id) }));
    if (readDefault() === id) await setDefault("none");
  }
  const builtIn = [
    { id: "none", name: t("无配图", "No picture") },
    { id: "fern", name: t("蕨叶", "Fern"), src: fern },
    { id: "moon", name: t("月相", "Moon phases"), src: moon },
    { id: "tides", name: t("潮汐", "Tides"), src: tides },
  ];
  const pictures = [...builtIn, ...urls];
  const candidate = preferred || prefs?.selected || initial.selected;
  const selected = pictures.some(item => item.id === candidate) ? candidate : "none";
  return { ready: Boolean(prefs) && prefs.photos.length === urls.length, failed, selected, pictures, change, setDefault, removePicture };
}

async function preparePicture(file, t) {
  if (!file.size || file.size > 24 * 1024 * 1024) throw new Error(t("请选择不超过 24 MiB 的图片。", "Choose a picture up to 24 MiB."));
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f7f5ed"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await imageBlob(canvas, "image/jpeg", .9);
    const id = "photo-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, "0")).join("");
    return { id, name: file.name.replace(/\.[^.]+$/, "") || t("个人配图", "Personal picture"), blob };
  } catch { throw new Error(t("无法读取这张图片。请尝试 JPEG、PNG 或 WebP。", "This picture could not be opened. Try a JPEG, PNG or WebP file.")); }
  finally { URL.revokeObjectURL(url); }
}

export function PictureFile({ t, save, label, disabled = false }) {
  const input = useRef(null), action = useAction();
  return <div className="nc-file">
    <Button variant="secondary" disabled={disabled || action.busy} onClick={() => input.current?.click()}>
      <Glyph as={UploadIcon} size={17}/>{label}
    </Button>
    <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif" aria-label={label}
      onChange={event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (file) action.run(async () => save(await preparePicture(file, t)));
      }}/>
    <Feedback t={t} error={action.error}/>
  </div>;
}

export function PictureChoice({ items, selected, choose, label, disabled }) {
  const current = items.find(item => item.id === selected);
  return <div className="nc-choice">
    <span className="nc-mini" aria-hidden="true">{current?.src ? <img src={current.src} alt=""/> : <Glyph as={ImageIcon} size={20}/>}</span>
    <Select aria-label={label} disabled={disabled} value={selected} onValueChange={id => { if (id) choose(id); }}
      renderValue={id => items.find(item => item.id === id)?.name || ""}>
      {items.map(item => <Select.Option key={item.id} value={item.id} label={item.name}>
        <span className="nc-option"><span className="nc-mini" aria-hidden="true">
          {item.src ? <img src={item.src} alt=""/> : <Glyph as={ImageIcon} size={18}/>}</span>{item.name}</span>
      </Select.Option>)}
    </Select>
  </div>;
}

export function NoteCardSettings({ user, t, headingRef }) {
  const { pictures, selected, ready, failed, change, setDefault, removePicture } = usePictures(user.id, t);
  const action = useAction();
  const personal = pictures.filter(item => item.personal);
  return <section className="st-group nc-settings">
    <h2 ref={headingRef} tabIndex={-1} className="st-deep-target" id="note-cards">{t("书摘卡片", "Quote cards")}</h2>
    <div className="st-box">
      <div className="st-row"><div className="st-item-text"><strong>{t("默认配图", "Default picture")}</strong>
        <small>{t("保存在此设备供当前账号使用。导出时可以另选。", "Saved for your account on this device. Choose a different picture when exporting.")}</small></div>
        <PictureChoice items={pictures} selected={selected} label={t("默认配图", "Default picture")} disabled={!ready || failed || action.busy}
          choose={id => action.run(() => setDefault(id))}/>
      </div>
      <div className="st-row"><strong>{t("个人配图", "Personal pictures")}</strong>
        <PictureFile t={t} label={t("添加配图", "Add picture")} disabled={!ready || failed} save={photo =>
          change(prefs => ({ ...prefs, photos: [...prefs.photos, photo] }))}/></div>
      {personal.map(item => <div key={item.id} className="st-row nc-personal"><div><img src={item.src} alt=""/><span>{item.name}</span></div>
        <Button variant="ghost" aria-label={t("移除配图 ", "Remove picture ") + item.name} disabled={action.busy}
          onClick={() => action.run(() => removePicture(item.id))}><Glyph as={TrashIcon} size={17}/></Button></div>)}
    </div>
    <Feedback error={failed ? t("当前浏览器无法保存个人配图。", "Personal pictures cannot be stored in this browser.") : action.error} t={t}/>
  </section>;
}
