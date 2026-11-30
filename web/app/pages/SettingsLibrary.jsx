import React, { useEffect, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { DropdownMenu } from "@cloudflare/kumo/components/dropdown";
import { Input } from "@cloudflare/kumo/components/input";
import { ArrowUpRightIcon, DotsThreeIcon, PlusIcon } from "@phosphor-icons/react";
import { Feedback, Modal, jsonRequest, useAction, useResources } from "./PageParts.jsx";

const trashPaths = ["/trash"], categoryPaths = ["/collections"];

export default function SettingsLibrary({ api, t, lang, offline, status }) {
  const trash = useResources(api, trashPaths), categories = useResources(api, categoryPaths);
  const action = useAction(), editing = useAction();
  const [dialog, setDialog] = useState(null), [draft, setDraft] = useState("");
  const unavailable = offline && status.mode === "server";
  useEffect(() => {
    const reload = () => { categories.reload(); trash.reload(); };
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, [categories.reload, trash.reload]);
  const list = (categories.data?.[0] || []).slice().sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true }));
  function open(kind, entry) {
    setDraft(entry?.name || "");
    setDialog({ kind, entry });
  }
  function save(event) {
    event.preventDefault();
    editing.run(async () => {
      const path = dialog.entry ? "/collections/" + encodeURIComponent(dialog.entry.id) : "/collections";
      const removing = dialog.kind === "remove";
      await api(path, removing ? { method: "DELETE" } : jsonRequest(dialog.entry ? "PATCH" : "POST", { name: draft.trim() }));
      setDialog(null); categories.reload();
    });
  }
  return <div className="st-stack">
    <section className="st-group">
      <div className="st-heading-actions">
        <div><h2>{t("分类索引", "Category index")}</h2>
          <p className="st-hint">{t("一本书可以收录到多个分类。", "A book can belong to more than one category.")}</p></div>
        <Button variant="primary" icon={<PlusIcon size={17}/>} disabled={unavailable} onClick={() => open("create")}>{t("新建分类", "New category")}</Button>
      </div>
      <Feedback error={categories.error} retry={categories.error && categories.reload} t={t}/>
      {categories.data && (list.length ? <ul className="st-index st-category-index">
        {list.map(category => <li key={category.id}>
          <span className="st-index-tab" aria-hidden="true">{Array.from(category.name)[0]?.toLocaleUpperCase(lang)}</span>
          <div className="st-item-text"><strong>{category.name}</strong>
            <small>{t(category.doc_count + " 本书", category.doc_count + (category.doc_count === 1 ? " book" : " books"))}</small></div>
          <DropdownMenu>
            <DropdownMenu.Trigger render={<Button shape="square" variant="ghost" icon={<DotsThreeIcon size={23} weight="bold"/>}
              aria-label={t("管理分类 ", "Manage category ") + category.name} disabled={unavailable}/>}/>
            <DropdownMenu.Content align="end">
              <DropdownMenu.Item onClick={() => open("rename", category)}>{t("重命名", "Rename")}</DropdownMenu.Item>
              <DropdownMenu.Item variant="danger" onClick={() => open("remove", category)}>{t("删除分类", "Delete category")}</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        </li>)}
      </ul> : <p className="st-empty">{t("还没有分类。", "No categories yet.")}</p>)}
    </section>
    <section className="st-group">
      <h2>{t("书籍导入", "Import books")}</h2>
      <div className="st-box">
        <div className="st-row">
          <strong>{t("从文件导入", "Import from a file")}</strong>
          <a className="st-text-link" href={"/import?lang=" + encodeURIComponent(lang)}>{t("打开导入页", "Open import page")}<ArrowUpRightIcon size={15}/></a>
        </div>
        <div className="st-row"><strong>{t("书库样书", "Sample books")}</strong>
          <Button variant="secondary" disabled={action.busy || unavailable}
            onClick={() => action.run(() => api("/samples", { method: "POST" }), t("已导入样书", "Sample books imported"))}>
            {t("导入样书", "Import sample books")}</Button></div>
      </div>
      <Feedback error={action.error} notice={action.notice} t={t}/>
    </section>
    <section className="st-group"><h2>{t("回收站", "Trash")}</h2>
      <Feedback error={!unavailable && trash.error} retry={!unavailable && trash.error && trash.reload} t={t}/>
      {unavailable && <p className="st-hint">{t("联网后可查看回收站。", "Connect to view the trash.")}</p>}
      {trash.data && !trash.data[0].length && <p className="st-empty">{t("回收站为空。", "Trash is empty.")}</p>}
      {trash.data?.[0].length > 0 && <ul className="st-index">{trash.data[0].map(book => <li key={book.id}>
        <div className="st-item-text"><strong>{book.title}</strong></div>
        <Button variant="secondary" disabled={action.busy || unavailable} onClick={() => action.run(async () => {
          await api("/trash/" + encodeURIComponent(book.id) + "/restore", { method: "POST" }); trash.reload();
        }, t("已恢复到书架", "Restored to shelf"))}>{t("恢复", "Restore")}</Button>
      </li>)}</ul>}
    </section>
    <Modal open={!!dialog} close={() => setDialog(null)} busy={editing.busy} title={dialog?.kind === "remove" ?
      t("删除分类？", "Delete category?") : dialog?.kind === "rename" ? t("重命名分类", "Rename category") : t("新建分类", "New category")}>
      <form className="lb-form" onSubmit={save}>
        {dialog?.kind === "remove" ? <p><strong>{dialog.entry.name}</strong> · {t("书籍仍保留在原文件夹和其他分类中。", "Books stay in their folders and other categories.")}</p> :
          <Input label={t("分类名称", "Category name")} value={draft} onChange={event => setDraft(event.target.value)} maxLength={128} required autoFocus/>}
        <Feedback error={editing.error} t={t}/><div className="lb-actions">
          <Button type="button" variant="secondary" onClick={() => setDialog(null)} disabled={editing.busy}>{t("取消", "Cancel")}</Button>
          <Button type="submit" variant={dialog?.kind === "remove" ? "destructive" : "primary"}
            disabled={unavailable || editing.busy || (dialog?.kind !== "remove" && !draft.trim())}>
            {dialog?.kind === "remove" ? t("删除分类", "Delete category") : dialog?.kind === "rename" ? t("保存", "Save") : t("创建分类", "Create category")}
          </Button>
        </div>
      </form>
    </Modal>
  </div>;
}
