import React, { useEffect, useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { DropdownMenu } from "@cloudflare/kumo/components/dropdown";
import { Input } from "@cloudflare/kumo/components/input";
import ArrowUpRightIcon from 'kubai-icons-react/line/icons/arrow-up-right';
import MoreHorizontalIcon from 'kubai-icons-react/line/icons/more-horizontal';
import PlusIcon from 'kubai-icons-react/line/icons/plus';
import TrashIcon from 'kubai-icons-react/line/icons/trash';
import { Glyph } from '../Glyph.jsx';
import { forgetCachedBooks } from "../../assets/offline.js";
import { Feedback, Modal, jsonRequest, useAction, useResources } from "./PageParts.jsx";

const trashPaths = ["/trash"], categoryPaths = ["/collections"];

function PurgeDialog({ books, bulk, api, owner, unavailable, dismiss, reload, t }) {
  const action = useAction();
  const [committed, setCommitted] = useState(false);
  const label = bulk ? t("清空回收站", "Empty trash") : t("永久删除", "Delete permanently");
  const count = books.length;
  function confirm() {
    if (unavailable && !committed) return;
    action.run(async () => {
      const ids = books.map(book => book.id);
      if (!committed) try {
        await api("/trash", jsonRequest("DELETE", { doc_ids: ids }));
        setCommitted(true);
      } catch (error) {
        if (error.status === 404) {
          reload();
          throw new Error(t("回收站已更改。请取消并重新选择书籍。", "The trash has changed. Cancel and select the books again."));
        }
        throw error;
      }
      try {
        if (globalThis.indexedDB) await forgetCachedBooks(owner, ids);
      } catch {
        throw new Error(t("书籍已永久删除。请重试以清理此设备的离线副本。", "The books were permanently deleted. Retry to clear this device’s offline copies."));
      }
      reload();
      dismiss();
    });
  }
  return <Modal open close={dismiss} busy={action.busy} title={bulk ? t("清空回收站？", "Empty trash?") : t("永久删除这本书？", "Permanently delete this book?")}>
    <p>{bulk
      ? t("将永久删除 " + count + " 本书及其笔记和阅读进度。", "Permanently delete " + count + (count === 1 ? " book" : " books") + ", including notes and reading progress?")
      : t("将永久删除《" + books[0].title + "》及其笔记和阅读进度。", "Permanently delete “" + books[0].title + "”, including its notes and reading progress?")}</p>
    <Feedback error={action.error} t={t}/>
    <div className="lb-actions">
      <Button autoFocus variant="secondary" onClick={dismiss} disabled={action.busy}>{t("取消", "Cancel")}</Button>
      <Button variant="destructive" onClick={confirm} disabled={action.busy || (unavailable && !committed)}>{committed ? t("清理离线副本", "Clear offline copies") : label}</Button>
    </div>
  </Modal>;
}

export default function SettingsLibrary({ api, t, lang, offline, status, user }) {
  const trash = useResources(api, trashPaths), categories = useResources(api, categoryPaths);
  const action = useAction(), editing = useAction();
  const [dialog, setDialog] = useState(null), [draft, setDraft] = useState("");
  const [purge, setPurge] = useState(null);
  const books = trash.data?.[0] || [];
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
        <Button variant="primary" icon={<Glyph as={PlusIcon} size={17}/>} disabled={unavailable} onClick={() => open("create")}>{t("新建分类", "New category")}</Button>
      </div>
      <Feedback error={categories.error} retry={categories.error && categories.reload} t={t}/>
      {categories.data && (list.length ? <ul className="st-index st-category-index">
        {list.map(category => <li key={category.id}>
          <span className="st-index-tab" aria-hidden="true">{Array.from(category.name)[0]?.toLocaleUpperCase(lang)}</span>
          <div className="st-item-text"><strong>{category.name}</strong>
            <small>{t(category.doc_count + " 本书", category.doc_count + (category.doc_count === 1 ? " book" : " books"))}</small></div>
          <DropdownMenu>
            <DropdownMenu.Trigger render={<Button shape="square" variant="ghost" icon={<Glyph as={MoreHorizontalIcon} size={23} strokeWidth={2.5}/>}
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
          <a className="st-text-link" href={"/import?lang=" + encodeURIComponent(lang)}>{t("打开导入页", "Open import page")}<Glyph as={ArrowUpRightIcon} size={15}/></a>
        </div>
      </div>
    </section>
    <section className="st-group">
      <div className="st-heading-actions"><h2>{t("回收站", "Trash")}</h2>
        {books.length > 0 && <Button variant="secondary" disabled={action.busy || unavailable}
          onClick={() => setPurge({ books, bulk: true })}>{t("清空回收站", "Empty trash")}</Button>}
      </div>
      <Feedback error={action.error} notice={action.notice} t={t}/>
      <Feedback error={!unavailable && trash.error} retry={!unavailable && trash.error && trash.reload} t={t}/>
      {unavailable && <p className="st-hint">{t("联网后可查看回收站。", "Connect to view the trash.")}</p>}
      {trash.data && !books.length && <p className="st-empty">{t("回收站为空。", "Trash is empty.")}</p>}
      {books.length > 0 && <ul className="st-index">{books.map(book => <li key={book.id}>
        <div className="st-item-text"><strong>{book.title}</strong></div>
        <div className="st-row-actions"><Button variant="secondary" disabled={action.busy || unavailable} onClick={() => action.run(async () => {
          await api("/trash/" + encodeURIComponent(book.id) + "/restore", { method: "POST" }); trash.reload();
        }, t("已恢复到书架", "Restored to shelf"))}>{t("恢复", "Restore")}</Button>
          <Button shape="square" variant="ghost" icon={<Glyph as={TrashIcon} size={18}/>} disabled={action.busy || unavailable}
            title={t("永久删除", "Delete permanently")} aria-label={t("永久删除 · ", "Delete permanently · ") + book.title}
            onClick={() => setPurge({ books: [book], bulk: false })}/>
        </div>
      </li>)}</ul>}
    </section>
    {purge && <PurgeDialog {...purge} api={api} owner={user.id} t={t} unavailable={unavailable}
      dismiss={() => setPurge(null)} reload={trash.reload}/>}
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
