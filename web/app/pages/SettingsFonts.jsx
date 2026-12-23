import React, { useEffect, useRef, useState } from "react";
import { Combobox } from "@cloudflare/kumo/components/combobox";
import { Button } from "@cloudflare/kumo/components/button";
import ArrowLeftIcon from 'kubai-icons-react/line/icons/arrow-left';
import ArrowRightIcon from 'kubai-icons-react/line/icons/arrow-right';
import UploadIcon from 'kubai-icons-react/line/icons/upload';
import { Glyph } from '../Glyph.jsx';
import { Choice, Feedback, Modal, jsonRequest, useAction, useResources } from "./PageParts.jsx";

const fontPaths = ["/fonts"];
const builtIns = [
  ["serif", "Source Serif 4", "source-serif-4-latin-standard-normal.woff2"],
  ["sans", "Source Sans 3", "source-sans-3-latin-wght-normal.woff2"],
  ["round", "Nunito", "nunito-latin-wght-normal.woff2"],
  ["wenkai", "霞鹜文楷", "LXGWWenKai-Regular.woff2"],
  ["helix", "Helix Mono", "HelixMono-Regular.woff2"],
  ["maple", "Maple Mono CN", "MapleMono-CN-Regular.woff2"],
];

function FontSpecimen({ source, name, t, lang, specimenRef }) {
  const [state, setState] = useState("loading");
  useEffect(() => {
    const controller = new AbortController();
    let face;
    setState("loading");
    async function load() {
      const response = await fetch(source, { credentials: "same-origin", signal: controller.signal });
      if (!response.ok) throw new Error(String(response.status));
      face = await new FontFace("LampbeanSettingsSpecimen", await response.arrayBuffer()).load();
      if (!controller.signal.aborted) {
        document.fonts.add(face);
        setState("ready");
      }
    }
    load().catch(() => { if (!controller.signal.aborted) setState("failed"); });
    return () => {
      controller.abort();
      if (face) document.fonts.delete(face);
    };
  }, [source]);
  return <figure className="st-specimen" ref={specimenRef} tabIndex={-1}
    aria-label={t("字样预览", "Type specimen")} aria-busy={state === "loading"}>
    <figcaption>{name}</figcaption>
    {state === "failed" ? <p role="status">{t("暂时无法载入此字体的预览。", "The font preview could not be loaded.")}</p> :
      <div className="st-specimen-type" data-ready={state === "ready"}>
        <p lang={lang}>{t("一盏灯，一页书。", "A lamp and a book.")}</p>
        <p lang="en">{t("A lamp and a book. 0123456789", "Aa Bb Cc · 0123456789")}</p>
      </div>}
  </figure>;
}

export default function SettingsFonts({ api, t, lang, user, status, offline, book, headingRef }) {
  const rows = useResources(api, fontPaths), action = useAction();
  const [selected, setSelected] = useState(""), [remove, setRemove] = useState(null);
  const localAccess = useAction(), localImport = useAction();
  const [installed, setInstalled] = useState(null), [chosenFace, setChosenFace] = useState(null);
  const fileInput = useRef(null), specimen = useRef(null);
  const unavailable = offline && status.mode === "server";
  useEffect(() => {
    window.addEventListener("online", rows.reload);
    return () => window.removeEventListener("online", rows.reload);
  }, [rows.reload]);
  const fonts = rows.data?.[0] || [];
  const catalog = builtIns.map(([id, family, file]) => ({
    id, label: id === "wenkai" ? t(family, "LXGW WenKai") : family,
    source: "/assets/app/type/" + file,
  })).concat(fonts.map(font => ({
    id: font.id, label: font.family + " " + font.style,
    source: "/api/v1/fonts/" + encodeURIComponent(font.id) + "/file",
  })));
  const preview = catalog.find(font => font.id === selected) ||
    catalog.find(font => font.id === (lang === "zh-CN" ? "wenkai" : "serif"));
  const reader = book && "/reader?" + new URLSearchParams({ id: book, lang, panel: "appearance" });
  async function addFont(file, name, selectedFace) {
    if (file.size > 32 * 1024 * 1024) throw new Error(t("单个字体文件最大为 32 MB。", "Choose a font file no larger than 32 MB."));
    const added = await api("/fonts?name=" + encodeURIComponent(name), {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
    });
    const first = added.find(font => selectedFace?.family === font.family && selectedFace?.style === font.style) || added[0];
    if (first) setSelected(first.id);
    rows.reload();
  }
  function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file && !unavailable) void action.run(() => addFont(file, file.name), t("字体已添加", "Font added"));
  }
  function chooseInstalled() {
    void localAccess.run(async () => {
      try {
        const fonts = await window.queryLocalFonts();
        // Chromium can return an empty list when permission is denied.
        if (!fonts.length) throw new Error();
        setChosenFace(null);
        setInstalled([...new Map(fonts.map(font => [font.postscriptName, font])).values()]
          .sort((a, b) => a.fullName.localeCompare(b.fullName, lang)));
      } catch {
        throw new Error(t("暂时无法读取本机字体。也可以直接选择字体文件。", "Could not access installed fonts. You can still choose a font file."));
      }
    });
  }
  function closeInstalled() {
    setInstalled(null);
    setChosenFace(null);
  }
  return <div className="st-stack">
    <section className="st-group">
      <div className="st-heading-actions">
        <div><h2 ref={headingRef} id="fonts" className="st-deep-target" tabIndex={-1}>{t("阅读字体", "Reader fonts")}</h2>
          <p className="st-hint">{t("支持 TTF、OTF、TTC、WOFF 和 WOFF2，单个文件最大 32 MB。", "TTF, OTF, TTC, WOFF and WOFF2 files, up to 32 MB each.")}</p></div>
        <input ref={fileInput} type="file" accept=".ttf,.otf,.ttc,.woff,.woff2" hidden aria-label={t("字体文件", "Font file")} onChange={upload}/>
        <div className="st-row-actions">
          {typeof window.queryLocalFonts === "function" && <Button variant="ghost" disabled={unavailable || action.busy || localAccess.busy || localImport.busy} onClick={chooseInstalled}>
            {t("本机字体", "Installed fonts")}</Button>}
          <Button variant="primary" icon={<Glyph as={UploadIcon} size={17}/>} disabled={action.busy || unavailable} onClick={() => fileInput.current?.click()}>
            {t("上传字体", "Upload font")}</Button>
        </div>
      </div>
      <Feedback error={localAccess.error} notice={localImport.notice} t={t}/>
      <div className="st-font-desk">
        <FontSpecimen source={preview.source} name={preview.label} t={t} lang={lang} specimenRef={specimen}/>
        <div className="st-font-options">
          <Choice label={t("预览字体", "Preview typeface")} value={preview.id}
            options={catalog.map(font => ({ value: font.id, label: font.label }))} onChange={setSelected}/>
          <p>{t("在 EPUB、TXT 等书籍的「Aa 阅读设置」中选择字体。", "Choose a typeface in the Aa menu of an EPUB, TXT, or other reflowable book.")}</p>
          <a className="st-text-link" href={reader || "/"}>{book ? <Glyph as={ArrowLeftIcon} size={15}/> : null}
            {book ? t("返回本书选用字体", "Choose a typeface in this book") : t("前往书架", "Go to bookshelf")}
            {book ? null : <Glyph as={ArrowRightIcon} size={15}/>}</a>
        </div>
      </div>
    </section>
    <section className="st-group">
      <h2>{t("已上传字体", "Uploaded fonts")}</h2>
      <Feedback error={(!unavailable && rows.error) || (!remove && action.error)} notice={action.notice}
        retry={!unavailable && rows.error && rows.reload} t={t}/>
      {unavailable && <p className="st-hint">{t("联网后可管理书库中的字体。", "Connect to manage the fonts in your library.")}</p>}
      {!unavailable && rows.loading && !rows.data && <p className="st-hint" role="status">{t("正在读取字体…", "Loading fonts…")}</p>}
      {rows.data && !fonts.length && <p className="st-empty">{t("还没有上传的字体。", "No fonts have been uploaded yet.")}</p>}
      {fonts.length > 0 && <ul className="st-index">
        {fonts.map(font => {
          const owned = font.owned ?? !font.shared;
          const canShare = owned && status.mode === "server" && user.role === "admin";
          const size = new Intl.NumberFormat(lang).format(Math.ceil(font.size / 1024)) + " KB";
          const name = font.family + " " + font.style;
          return <li key={font.id}><div className="st-item-text"><strong>{font.family}</strong>
            <small>{font.style} · {size}{font.shared ? " · " + t("书库共享", "Shared with library") : ""}</small></div>
            <div className="st-row-actions">
              <Button variant="ghost" aria-label={t("预览 ", "Preview ") + name} onClick={() => {
                setSelected(font.id);
                specimen.current?.focus({ preventScroll: true });
                specimen.current?.scrollIntoView({ block: "nearest" });
              }}>{t("预览", "Preview")}</Button>
              {canShare && <Button variant="ghost" disabled={action.busy || unavailable}
                onClick={() => action.run(async () => {
                  await api("/fonts/" + encodeURIComponent(font.id), jsonRequest("PATCH", { shared: !font.shared }));
                  rows.reload();
                })}>{font.shared ? t("取消共享", "Stop sharing") : t("共享", "Share")}</Button>}
              {owned && <Button variant="ghost" disabled={action.busy || unavailable} aria-label={t("删除 ", "Delete ") + name}
                onClick={() => setRemove(font)}>{t("删除", "Delete")}</Button>}
            </div>
          </li>;
        })}
      </ul>}
    </section>
    <Modal open={installed !== null} close={closeInstalled} busy={localImport.busy} title={t("选择本机字体", "Choose an installed font")}>
      {!!installed?.length && <Combobox items={installed} value={chosenFace} onValueChange={setChosenFace}
        itemToStringLabel={font => font.fullName} isItemEqualToValue={(item, value) => item.postscriptName === value.postscriptName}>
        <Combobox.TriggerValue aria-label={t("本机字体", "Installed fonts")}>
          {font => font?.fullName || t("选择字体", "Choose a font")}
        </Combobox.TriggerValue>
        <Combobox.Content align="start">
          <Combobox.Input aria-label={t("搜索字体", "Search fonts")} placeholder={t("搜索字体", "Search fonts")}/>
          <Combobox.Empty>{t("没有匹配的字体", "No matching fonts")}</Combobox.Empty>
          <Combobox.List>{font => <Combobox.Item key={font.postscriptName} value={font}>{font.fullName}</Combobox.Item>}</Combobox.List>
        </Combobox.Content>
      </Combobox>}
      <p className="lb-subtle">{t("只将选中的字体加入你的书库。", "Only the selected font will be added to your library.")}</p>
      <Feedback error={localImport.error} t={t}/>
      <div className="lb-actions">
        <Button disabled={localImport.busy} onClick={closeInstalled}>{t("取消", "Cancel")}</Button>
        <Button variant="primary" disabled={!chosenFace || localImport.busy || unavailable} onClick={() => void localImport.run(async () => {
          const file = await chosenFace.blob();
          const basename = chosenFace.postscriptName.replace(/[^a-z0-9_-]/gi, "_").slice(0, 100) || "font";
          await addFont(file, basename + ".ttf", chosenFace);
          closeInstalled();
        }, t("字体已添加", "Font added"))}>{t("添加到书库", "Add to library")}</Button>
      </div>
    </Modal>
    <Modal open={!!remove} close={() => setRemove(null)} title={t("删除字体？", "Delete font?")} busy={action.busy}>
      {remove && <p>{t("将从书库移除 ", "Remove ")}<strong>{remove.family} {remove.style}</strong>{t("。", " from this library?")}</p>}
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button variant="secondary" disabled={action.busy} onClick={() => setRemove(null)}>{t("取消", "Cancel")}</Button>
        <Button variant="destructive" disabled={action.busy || unavailable} onClick={() => action.run(async () => {
          await api("/fonts/" + encodeURIComponent(remove.id), { method: "DELETE" });
          setRemove(null); rows.reload();
        }, t("字体已删除", "Font deleted"))}>{t("删除字体", "Delete font")}</Button>
      </div>
    </Modal>
  </div>;
}
