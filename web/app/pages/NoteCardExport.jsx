import React, { useEffect, useState } from "react";
import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import { Dialog } from "@cloudflare/kumo/components/dialog";
import ArrowDownIcon from 'kubai-icons-react/line/icons/arrow-down';
import ChevronLeftIcon from 'kubai-icons-react/line/icons/chevron-left';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import { Glyph } from '../Glyph.jsx';
import { PictureChoice, PictureFile, usePictures } from "./NoteCardPictures.jsx";
import { composeCard } from "./noteCardImage.js";

function ExportContent({ note, book, user, lang, t, date, position, close }) {
  const { selected, ready, pictures } = usePictures(user.id, t);
  const [override, setOverride] = useState(null), [temporary, setTemporary] = useState(null);
  const [custom, setCustom] = useState(null), [layout, setLayout] = useState(null);
  const [page, setPage] = useState(0), [png, setPng] = useState(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!temporary) return;
    const src = URL.createObjectURL(temporary.blob);
    setCustom({ id: temporary.id, name: temporary.name, src });
    return () => URL.revokeObjectURL(src);
  }, [temporary]);
  const choices = custom ? [...pictures, custom] : pictures;
  const chosen = choices.find(item => item.id === (override || selected)) || choices[0];
  const title = book?.title || t("未知书名", "Untitled book");
  const author = book?.authors || "";
  useEffect(() => {
    let active = true;
    setLayout(null); setPage(0); setFailed(false);
    if (ready) composeCard({ quote: note.quote || "", thought: note.note || "", title, author, date, position, lang, t, art: chosen.src })
      .then(doc => { if (active) setLayout(doc); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [ready, chosen.src, note.quote, note.note, title, author, date, position, lang, t]);
  useEffect(() => {
    let active = true, url;
    setPng(null);
    if (layout) layout.png(page).then(blob => {
      if (active) { url = URL.createObjectURL(blob); setPng({ url, layout, page }); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [layout, page]);
  const current = png && png.page === page && png.layout === layout ? png.url : null;
  const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").slice(0, 65).trim() || "Lampbean";
  const file = name + " - " + t("书摘", "quote") + (layout?.count > 1 ? "-" + (page + 1) : "") + ".png";
  return <div className="nc-body">
    <figure className="nc-proof" aria-busy={!current && !failed}>
      {current ? <img src={current} alt={t("书摘卡片预览", "Quote card preview") + " · " + title}/> :
        <p role={failed ? "alert" : "status"}>{failed ? t("未能生成图片。请重新选择配图。", "The image could not be generated. Choose another picture.") : t("正在排版…", "Typesetting…")}</p>}
    </figure>
    <div className="nc-controls">
      <div className="nc-options"><h3>{t("卡片配图", "Card picture")}</h3>
        <PictureChoice label={t("卡片配图", "Card picture")} items={choices} selected={chosen.id} disabled={!ready}
          choose={value => setOverride(value)}/>
        <PictureFile t={t} label={t("从设备选图", "Choose from device")} save={photo => { setTemporary(photo); setOverride(photo.id); }}/>
      </div>
      {layout?.count > 1 && <div className="nc-pagination" aria-label={t("卡片分页", "Card pages")}>
        <Button variant="ghost" aria-label={t("上一张卡片", "Previous card")} disabled={page === 0} onClick={() => setPage(page - 1)}><Glyph as={ChevronLeftIcon} size={18}/></Button>
        <span role="status">{t("第 " + (page + 1) + " / " + layout.count + " 张", (page + 1) + " of " + layout.count)}</span>
        <Button variant="ghost" aria-label={t("下一张卡片", "Next card")} disabled={page + 1 === layout.count} onClick={() => setPage(page + 1)}><Glyph as={ChevronRightIcon} size={18}/></Button>
      </div>}
      <div className="nc-actions">
        {current ? <LinkButton variant="primary" href={current} download={file}><Glyph as={ArrowDownIcon} size={17}/>
          {t("下载 PNG", "Download PNG")}</LinkButton> : <Button variant="primary" disabled>{t("下载 PNG", "Download PNG")}</Button>}
        <Button variant="ghost" onClick={close}>{t("完成", "Done")}</Button>
      </div>
    </div>
  </div>;
}

export default function NoteCardExport({ note, close, t, ...props }) {
  return <Dialog.Root open={Boolean(note)} onOpenChange={open => { if (!open) close(); }}>
    <Dialog className="lb-dialog nc-dialog">
      <Dialog.Title>{t("导出书摘卡片", "Export quote card")}</Dialog.Title>
      {note && <ExportContent key={note.id} note={note} {...props} t={t} close={close}/>}
    </Dialog>
  </Dialog.Root>;
}
