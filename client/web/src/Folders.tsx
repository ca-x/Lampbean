import { eink, staticDisplay } from "./display";
import { batch, cleanup, computed, effect, List, Scroll, signal, Text, token, untracked, View } from "nsh";
import { Button, Dialog, Select } from "nsh/base";
import type { Schemas } from "./generated-api";
import { downloadRequestId } from "./model";
import type { Book, CloudBook, Connection } from "./model";
import * as s from "./service";
import * as cache from "./shelf-cache";
import { folderContentsCount, ft } from "./folder-strings";
import { parentDrop, type ShelfDrag } from "./ShelfDrag";
import { Cover, ShelfBoard } from "./BookShelf";
import { language, tr } from "./strings";
import { Action, Choice, Field, Heading, menuEdge, menuSurface, Muted, Row, SelectFace, touchLayout } from "./ui";

type Folder = Schemas["Folder"];
type GroupDraft = {anchor:Book; books:Book[]; chooseAnchor:boolean};
const root = "root", all = "all";

function ancestors(byId: Map<string, Folder>, id: string) {
  const path: Folder[] = [], seen = new Set<string>();
  let row = byId.get(id);
  while (row && !seen.has(row.id)) {
    path.push(row); seen.add(row.id);
    row = row.parent_id ? byId.get(row.parent_id) : undefined;
  }
  return path.reverse();
}

export function createFolderBrowser() {
  const scope = signal(all);
  const data = signal<{owner:Connection; folders:Folder[]; fresh:boolean} | null>(null);
  const currentData = computed(() => data()?.owner === s.connection() ? data() : null);
  const rows = computed(() => currentData()?.folders ?? []);
  const byId = computed(() => new Map(rows().map(row => [row.id, row])));
  const paths = computed(() => rows().map(row => {
    const trail = ancestors(byId(), row.id);
    return {value:row.id, title:trail.map(folder => folder.name).join(" / "), trail};
  }).sort((a,b) => a.title.localeCompare(b.title, language()) || a.value.localeCompare(b.value)));
  const current = computed(() => byId().get(scope()));
  const children = computed(() => rows().filter(row => row.parent_id === (current()?.id ?? null)));
  const crumbs = computed(() => ancestors(byId(), scope()));
  const grouping = signal<GroupDraft|null>(null), emptyFolders = signal<Folder[]>([]);
  const writable = () => !!currentData()?.fresh && !s.offline();
  let previous: Connection | null = null, serial = 0;

  function show(conn: Connection, folders: Folder[] | undefined, fresh: boolean) {
    if (conn !== s.connection()) return;
    batch(() => {
      data.set(folders ? {owner:conn, folders, fresh} : null);
      const id = untracked(scope);
      if (!folders || (id !== all && id !== root && !folders.some(f => f.id === id))) scope.set(all);
    });
  }
  function save(conn: Connection, folders: Folder[]) {
    if (s.mode() !== "local") {
      void cache.rememberFolders(conn.origin, conn.user.id, folders).catch(() => {
        if (conn === s.connection()) s.status.set(tr("cacheFull"));
      });
    }
  }
  effect(() => {
    const conn = s.connection(), offline = s.offline(), local = s.mode() === "local";
    s.revision();
    const attempt = ++serial;
    if (previous !== conn) {
      previous = conn;
      batch(() => { data.set(null); scope.set(all); grouping.set(null); emptyFolders.set([]); });
    }
    if (!conn) return;
    const live = () => serial === attempt && s.connection() === conn;
    cleanup(() => { if (serial === attempt) ++serial; });
    async function saved() {
      if (!conn || !live()) return;
      const memory = untracked(currentData);
      if (memory) { show(conn, memory.folders, false); return; }
      if (local) return;
      const snap = await cache.active(conn.origin);
      if (live()) show(conn, snap?.user.id === conn.user.id ? snap.folders : undefined, false);
    }
    void (async () => {
      if (offline) { await saved(); return; }
      try {
        const folders = await s.get("/folders", conn);
        if (live()) { show(conn, folders, true); save(conn, folders); }
      } catch (e) {
        if (!live()) return;
        if (e instanceof s.ApiError) {
          if (e.statusCode === 404) { show(conn, undefined, false); save(conn, []); }
          else s.report(e);
        } else await saved();
      }
    })().catch(e => { if (live()) s.report(e); });
  });

  function updated(conn: Connection, folders: Folder[]) {
    if (s.connection() !== conn) return;
    ++serial;
    show(conn, folders, true); save(conn, folders);
  }
  function upsert(conn: Connection, folder: Folder) {
    const next = rows().filter(f => f.id !== folder.id).concat(folder);
    next.sort((a,b) => a.name.localeCompare(b.name, language()) || a.id.localeCompare(b.id));
    updated(conn, next);
  }
  function removed(conn: Connection, folder: Folder) {
    updated(conn, rows().filter(f => f.id !== folder.id).map(f => f.parent_id === folder.id ? {...f, parent_id:folder.parent_id} : f));
  }
  function select(id: string) {
    if (id === all || id === root || byId().has(id)) scope.set(id);
  }
  function beginGroup(anchor:Book, moving:string[], chooseAnchor=false) {
    const ids = new Set(moving);
    ids.delete(anchor.id);
    if (!writable() || s.working() || !ids.size || ids.size >= 256) return;
    const books = s.books().filter(book => ids.has(book.id));
    if (books.length !== ids.size) return;
    s.error.set("");
    grouping.set({anchor, books:[anchor,...books], chooseAnchor});
  }
  function reportEmpty(report:Schemas["MovedBooks"]|undefined) {
    // Servers predating empty-folder reporting return 204 after a successful move.
    if (report?.empty_folders.length) emptyFolders.set(report.empty_folders);
  }
  function group(name:string, anchor:Book, done:()=>void) {
    const draft=grouping(), ids=draft?.books.map(book=>book.id);
    if (!draft || !ids || !ids.includes(anchor.id) || !name.trim() || invalidName(name)) return;
    return folderAction(browser, async conn=>{
      const body:Schemas["GroupBooks"]={
        name:name.trim(),parent_id:anchor.folder_id ?? null,anchor_id:anchor.id,doc_ids:ids.filter(id=>id!==anchor.id)
      };
      const result=await s.api<Schemas["GroupedBooks"]>("/folders/group","POST",body,conn);
      if (conn!==s.connection()) return;
      upsert(conn,result.folder); select(result.folder.id);
      grouping.set(null); done();
      const moved=new Set(ids);
      await applyPlacement(conn,book=>moved.has(book.id),result.folder.id);
      if (conn===s.connection()) { reportEmpty(result); s.status.set(ft("moved",result.folder.name)); }
    });
  }
  function move(ids:string[], destination:string|null, done:()=>void) {
    if (!ids.length || ids.length>256) return;
    return folderAction(browser,async conn=>{
      const body:Schemas["MoveBooksToFolder"]={doc_ids:ids,folder_id:destination};
      const report=await s.api<Schemas["MovedBooks"]|undefined>("/folders/books?report_empty=true","PUT",body,conn);
      if (conn!==s.connection()) return;
      const moved=new Set(ids), name=byId().get(destination ?? "")?.name ?? ft("root");
      await applyPlacement(conn,book=>moved.has(book.id),destination);
      if (conn===s.connection()) { done(); reportEmpty(report); s.status.set(ft("moved",name)); }
    });
  }
  function keepEmpty(id:string) { emptyFolders.update(rows=>rows[0]?.id===id?rows.slice(1):rows); }
  function deleteEmpty() {
    const folder=emptyFolders()[0];
    if (!folder) return;
    return folderAction(browser,async conn=>{
      try { await s.api<void>("/folders/"+encodeURIComponent(folder.id)+"?if_empty=true","DELETE",undefined,conn); }
      catch (e) {
        if (!(e instanceof s.ApiError) || (e.statusCode!==409 && e.statusCode!==404)) throw e;
        if (s.connection()!==conn) return;
        if (e.statusCode===409) {
          keepEmpty(folder.id); await s.refresh();
          if (s.connection()===conn) s.status.set(ft("noLongerEmpty",folder.name));
          return;
        }
        // A second device already removed it.
      }
      if (s.connection()!==conn) return;
      const wasHere=scope()===folder.id;
      removed(conn,folder); if (wasHere) select(folder.parent_id ?? root);
      keepEmpty(folder.id); await s.refresh();
    });
  }
  const browser = {
    scope, select, rows, children, crumbs, current, paths, upsert, removed,
    grouping, beginGroup, group, move, emptyFolders, keepEmpty, deleteEmpty,
    supported: () => currentData() !== null,
    writable,
    accepts: (book:Book) => scope() === all || (book.folder_id ?? null) === (current()?.id ?? null),
    name: (id:string) => byId().get(id)?.name ?? ft("root")
  };
  return browser;
}
type Browser = ReturnType<typeof createFolderBrowser>;

export function FilingDialogs(p:{browser:Browser; onGrouped:()=>void}) {
  const b=p.browser;
  const error=()=><If when={s.error()}><Text role="alert" class="text-sm text-destructive">{s.error()}</Text></If>;
  const surface={margin:"auto",width:400,maxWidth:"92%"} as const;
  return <>
    <If when={b.grouping()}>{request=>{
      const name=signal(""), anchorId=signal(request().anchor.id);
      const anchor=()=>request().books.find(book=>book.id===anchorId()) ?? request().anchor;
      const parent=()=>b.name(anchor().folder_id ?? root);
      const close=()=>{ if (!s.working()) { b.grouping.set(null); s.error.set(""); } };
      const submit=()=>void b.group(name(),anchor(),p.onGrouped);
      return <Dialog testID="group-dialog" accessibilityLabel={ft("groupTitle")} animation={staticDisplay()?"none":"fade"}
        style={surface} backdropStyle={{backgroundColor:token("shelf-shadow")}} closeOnEscape={!s.working()} closeOnBackdropPress={!s.working()}
        closeOnSwipe={!s.working()} onOpenChange={e=>{if (!e.open) close();}}>
        <View class="gap-3 rounded-xl border border-border bg-card p-4">
          <Heading small>{ft("groupTitle")}</Heading>
          <Muted>{ft("groupIn",parent())} · {tr(request().books.length===1?"oneBook":"manyBooks",{n:request().books.length})}</Muted>
          <If when={request().chooseAnchor && new Set(request().books.map(book=>book.folder_id ?? null)).size>1}>
            <View class="gap-1"><Muted>{ft("anchor")}</Muted>
              <Choice label={ft("anchor")} value={anchor().id} items={request().books.map(book=>({value:book.id,title:book.title}))}
                change={value=>anchorId.set(value)}/></View>
          </If>
          <View class="gap-1"><Muted>{ft("name")}</Muted>
            <Field id="group-folder-name" label={ft("name")} value={name()} change={value=>name.set(value)} submit={submit}/></View>
          <If when={invalidName(name())}><Muted>{ft("invalid")}</Muted></If>{error()}
          <Row><Action id="group-confirm" primary label={ft("create")} disabled={!b.writable() || s.working() || !name().trim() || invalidName(name())} onPress={submit}/>
            <Action id="group-cancel" label={tr("cancel")} disabled={s.working()} onPress={close}/></Row>
        </View>
      </Dialog>;
    }}</If>
    <Each of={b.emptyFolders().slice(0,1)} key={folder=>folder.id}>{folder=>
      <Dialog testID="empty-folder-dialog" role="alertdialog" accessibilityLabel={ft("emptyTitle")}
        accessibilityDescription={ft("emptyHint",folder().name)} animation={staticDisplay()?"none":"fade"} style={surface}
        backdropStyle={{backgroundColor:token("shelf-shadow")}} closeOnEscape={!s.working()} closeOnBackdropPress={!s.working()}
        closeOnSwipe={!s.working()} onOpenChange={e=>{if (!e.open && !s.working()) b.keepEmpty(folder().id);}}>
        <View class="gap-3 rounded-xl border border-border bg-card p-4">
          <Heading small>{ft("emptyTitle")}</Heading><Muted>{ft("emptyHint",folder().name)}</Muted>{error()}
          <Row><Action id="keep-empty-folder" primary label={ft("keep")} disabled={s.working()} onPress={()=>b.keepEmpty(folder().id)}/>
            <Action id="delete-empty-folder" label={ft("remove")} disabled={!b.writable() || s.working()} onPress={()=>void b.deleteEmpty()}/></Row>
        </View>
      </Dialog>
    }</Each>
  </>;
}

function FolderPicker(p: {browser:Browser; value:string; change:(id:string)=>void; label:string; id:string; includeAll?:boolean; exclude?:string; compact?:boolean; emptyLabel?:string; disabled?:boolean}) {
  const items = computed(() => [
    ...(p.includeAll ? [{value:all,title:tr("collected")}] : []),
    {value:root,title:ft("root")},
    ...p.browser.paths().filter(path => !p.exclude || !path.trail.some(f => f.id === p.exclude)).map(({value,title}) => ({value,title}))
  ]);
  const title = () => p.compact && p.value !== all ? p.browser.name(p.value) : items().find(item => item.value === p.value)?.title ?? p.emptyLabel ?? ft("root");
  return <Select testID={p.id} accessibilityLabel={p.label} value={p.value || null} items={items()} disabled={p.disabled}
    onChange={e => { if (e.value !== null) p.change(e.value); }}
    searchable={items().length > 7} searchPlaceholder={ft("search")} searchAccessibilityLabel={ft("search")}
    style={{minWidth:0,maxWidth:p.compact?220:undefined,flexShrink:1}}
    popupStyle={menuSurface(240)} popupStartingStyle={menuEdge()} popupEndingStyle={menuEdge()}
    itemClass="justify-center rounded-md px-3 py-2 text-popover-foreground hover:bg-muted focus:bg-muted selected:bg-accent"
    itemStyle={{minHeight:touchLayout()?44:36}}
    renderItem={entry=><View class="flex-row items-center gap-2" style={{paddingLeft:Math.min(4,Math.max(0,(p.browser.paths().find(f=>f.value===entry.value)?.trail.length??1)-1))*8}}>
      <FolderMark/><Text class="flex-1 text-sm text-popover-foreground" style={{minWidth:0}}>{entry.title}</Text>
    </View>}
    trigger={<SelectFace label={title()}/>} />;
}

export function FolderChoice(p: {browser:Browser}) {
  return <If when={p.browser.supported()}><FolderPicker browser={p.browser} label={ft("folder")} id="folder-scope"
    includeAll compact value={p.browser.scope()} change={p.browser.select} /></If>;
}

export function DownloadFolderDialog(p:{browser:Browser;book:CloudBook;redownload:boolean;dismiss:()=>void}) {
  const picked=signal("");
  let request: {folder:string;id?:string} | undefined;
  const valid=()=>picked()===root || (p.browser.writable() && p.browser.rows().some(folder=>folder.id===picked()));
  const close=()=>{ if (!s.working()) { p.dismiss(); s.error.set(""); } };
  const submit=()=>{
    if (!valid() || s.working()) return;
    const folder=picked();
    if (request?.folder!==folder) request={folder,id:downloadRequestId()};
    void s.downloadBook(p.book,{folder_id:folder===root?null:folder,redownload:p.redownload,request_id:request.id},p.dismiss);
  };
  return <Dialog testID="download-folder-dialog" accessibilityLabel={tr("downloadFolder")} animation={staticDisplay()?"none":"fade"}
    style={{margin:"auto",width:400,maxWidth:"92%"}} backdropStyle={{backgroundColor:token("shelf-shadow")}}
    closeOnEscape={!s.working()} closeOnBackdropPress={!s.working()} closeOnSwipe={!s.working()}
    onOpenChange={e=>{if (!e.open) close();}}>
    <View class="gap-3 rounded-xl border border-border bg-card p-4">
      <Heading small>{tr("downloadFolder")}</Heading>
      <Muted>{p.book.title}</Muted>
      <FolderPicker browser={p.browser} value={picked()} change={picked.set} label={tr("downloadFolder")}
        id="download-folder" emptyLabel={tr("chooseFolder")} disabled={s.working()}/>
      <If when={s.error()}><Text role="alert" class="text-sm text-destructive">{s.error()}</Text></If>
      <Row><Action id="confirm-cloud-download" primary disabled={!valid() || s.working() || s.offline()} onPress={submit}
        label={tr(s.working()?"cloudDownloading":p.redownload?"downloadAgain":"downloadAndOpen")}/>
        <Action id="cancel-cloud-download" label={tr("cancel")} disabled={s.working()} onPress={close}/></Row>
    </View>
  </Dialog>;
}

function FolderMark(p:{books?:Book[];large?:boolean}) {
  const width=()=>p.large?62:28, height=()=>p.large?50:22;
  const coverWidth=()=>p.large?28:12, coverHeight=()=>p.large?38:16;
  const step=()=>p.large?10:4;
  const start=()=>(width()-coverWidth()-Math.max(0,(p.books?.length ?? 0)-1)*step())/2;
  return <View accessible={false} accessibilityElementsHidden style={{width:width(),height:height()}}>
    <View class="absolute left-0 right-0 rounded-sm border border-border" style={{top:2,bottom:1}}/>
    <If when={p.books?.length} else={
      <View class="absolute rounded-t-sm border-t border-l border-r border-border bg-background"
        style={{left:p.large?4:2,top:0,width:p.large?21:10,height:3}}/>
    }>
      <Each of={p.books ?? []} key={book=>book.id}>{(book,index)=>
        <View class="rounded-sm border border-border bg-card" style={{position:"absolute",left:start()+index()*step(),
          bottom:(p.large?4:2)+(index()===1 && !eink()?2:0),transform:eink()?undefined:[{rotate:["-6deg","0deg","6deg"][index()]}]}}>
          <Cover book={book()} width={coverWidth()} height={coverHeight()} miniature/>
        </View>
      }</Each>
    </If>
    <ShelfBoard width={width()} miniature/>
  </View>;
}
export function FolderNavigation(p: {browser:Browser;drag:ShelfDrag;preview:boolean}) {
  const b = p.browser, up = () => b.current()?.parent_id ?? (b.current() ? root : all);
  const contents=computed(()=>{
    const groups=new Map(b.children().map(f=>[f.id,{books:0,folders:0,preview:[] as Book[]}]));
    for (const f of b.rows()) {
      const group=groups.get(f.parent_id ?? "");
      if (group) group.folders++;
    }
    for (const book of s.books()) {
      const group=groups.get(book.folder_id ?? "");
      if (!group) continue;
      group.books++;
      if (group.preview.length<3) group.preview.push(book);
    }
    return groups;
  });
  function count(id:string) {
    const group=contents().get(id);
    if (!group) return "";
    return folderContentsCount(group.books,group.folders);
  }
  const upTarget=p.drag.register(()=>b.current()?parentDrop:null);
  return <If when={b.supported() && (b.scope() !== all || b.children().length > 0)}><View class="gap-1" testID="folder-navigation">
    <If when={b.scope() !== all}><View class="flex-row items-center gap-2" style={{minWidth:0}}>
      <View ref={upTarget} class="rounded-md" classList={{"bg-accent ring-2 ring-ring":!!p.drag.source() && p.drag.over()===parentDrop}}>
      <Button testID="folder-up" accessibilityLabel={ft("up")+" · "+(up() === all ? tr("collected") : b.name(up()))}
        onPress={() => b.select(up())} class="items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        style={{width:touchLayout()?44:34,height:touchLayout()?44:34}}><Text class="text-xl text-foreground">‹</Text></Button></View>
      <Scroll horizontal scrollbar={false} class="flex-1" contentClass="flex-row items-center gap-1" style={{height:touchLayout()?44:34}}>
        <Button onPress={() => b.select(root)} testID="folder-root-crumb" accessibilityLabel={ft("root")}
          class="justify-center rounded-sm px-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" style={{minWidth:touchLayout()?44:34,minHeight:touchLayout()?44:34}}>
          <Text class="text-sm text-foreground">{ft("root")}</Text>
        </Button>
        <Each of={b.crumbs()} key={folder=>folder.id}>{folder=><View class="flex-row items-center gap-1">
          <Text class="text-sm text-muted-foreground">›</Text>
          <Button testID={"folder-crumb-"+folder().id} onPress={()=>b.select(folder().id)}
            accessibilityLabel={ft("open")+" · "+folder().name}
            class="justify-center rounded-sm px-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            style={{minWidth:touchLayout()?44:34,minHeight:touchLayout()?44:34,maxWidth:200}}>
            <Text class="text-sm" classList={{"font-semibold text-foreground":folder().id===b.scope(),"text-muted-foreground":folder().id!==b.scope()}} style={{numberOfLines:1}}>{folder().name}</Text>
          </Button>
        </View>}</Each>
      </Scroll>
    </View></If>
    <If when={b.children().length}><If when={p.preview} else={<List horizontal scrollbar={false} each={b.children()} keyExtractor={folder=>folder.id}
      estimatedItemSize={114} contentStyle={{columnGap:8}} style={{height:touchLayout()?44:36}}>
      {folder=><Button testID={"open-folder-"+folder().id}
        accessibilityLabel={ft("open")+" · "+folder().name} onPress={()=>b.select(folder().id)}
        class={'flex-row items-center justify-start gap-2 rounded-md px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring' + (eink() ? "" : ' motion-safe:transition-transform duration-100 motion-safe:active:scale-[0.98]')}
        style={{minHeight:touchLayout()?44:34,maxWidth:224}}>
        <FolderMark books={contents().get(folder().id)?.preview}/><Text class="text-sm font-medium text-foreground" style={{numberOfLines:1,flexShrink:1}}>{folder().name}</Text>
      </Button>}
    </List>}>
      <List horizontal scrollbar={false} each={b.children()} keyExtractor={folder=>folder.id} estimatedItemSize={208}
        style={{height:76}} contentStyle={{columnGap:8}}>
        {folder=><Button testID={"open-folder-"+folder().id} onPress={()=>b.select(folder().id)}
          accessibilityLabel={ft("open")+" · "+folder().name+" · "+count(folder().id)}
          class="flex-row items-center gap-3 rounded-md px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          style={{height:70,width:200}}>
          <FolderMark large books={contents().get(folder().id)?.preview}/>
          <View class="flex-1 gap-1" style={{minWidth:0}}><Text class="text-sm font-medium text-foreground" style={{numberOfLines:1}}>{folder().name}</Text>
            <Text class="text-xs text-muted-foreground" style={{numberOfLines:1}}>{count(folder().id)}</Text></View>
        </Button>}
      </List>
    </If></If>
  </View></If>;
}

function invalidName(value: string) {
  return /[\u0000-\u001f\u007f-\u009f]/.test(value) || new TextEncoder().encode(value.trim()).length > 200;
}
async function folderAction(browser: {writable:()=>boolean}, work: (conn: Connection)=>Promise<void>, deleting = false) {
  const conn = s.connection();
  if (!conn || !browser.writable()) return;
  return s.action(async () => {
    try { await work(conn); }
    catch (e) {
      if (e instanceof s.ApiError) {
        if (e.statusCode === 404) throw new Error(ft("unavailable"));
        if (e.statusCode === 409) throw new Error(ft(deleting ? "collision" : e.message.includes("target book") ? "unavailable" : e.message.includes("subtree") ? "cycle" : "duplicate"));
        if (e.statusCode === 400 && e.message.includes("folder name")) throw new Error(ft("invalid"));
      }
      throw e;
    }
  });
}
async function applyPlacement(conn:Connection, includes:(book:Book)=>boolean, destination:string|null) {
  if (s.connection() !== conn) return;
  const docs = s.books().map(book => includes(book) ? {...book,folder_id:destination} : book);
  s.books.set(docs);
  if (s.mode() !== "local") {
    void cache.rememberBooks(conn.origin,conn.user.id,docs,Date.now()).catch(() => {
      if (s.connection() === conn) s.status.set(tr("cacheFull"));
    });
  }
  await s.refresh();
}

export function FolderEditor(p: {browser:Browser}) {
  const b = p.browser, pane = signal<"new"|"edit"|"delete"|null>(null);
  const input = signal(""), parent = signal(root);
  effect(() => { b.scope(); pane.set(null); });
  const changed = () => !!b.current() && (input().trim() !== b.current()?.name || parent() !== (b.current()?.parent_id ?? root));
  function begin(which:"new"|"edit") {
    const current = b.current();
    batch(() => { input.set(which === "edit" ? current?.name ?? "" : ""); parent.set(current?.parent_id ?? root); pane.set(which); });
  }
  async function submit() {
    const current = b.current(), name = input().trim(), creating = pane() === "new";
    if (!name || invalidName(input()) || (!creating && (!current || !changed()))) return;
    await folderAction(b, async conn => {
      let folder: Folder;
      if (creating) {
        const body: Schemas["NewFolder"] = {name, parent_id:current?.id ?? null};
        folder = await s.api<Folder>("/folders", "POST", body, conn);
      } else {
        const body: Schemas["FolderUpdate"] = {};
        if (name !== current!.name) body.name = name;
        if (parent() !== (current!.parent_id ?? root)) body.parent_id = parent() === root ? null : parent();
        folder = await s.api<Folder>("/folders/"+encodeURIComponent(current!.id), "PATCH", body, conn);
      }
      if (s.connection() !== conn) return;
      b.upsert(conn, folder); b.select(folder.id); pane.set(null); s.status.set(tr("saved"));
    });
  }
  async function remove() {
    const current = b.current();
    if (!current) return;
    await folderAction(b, async conn => {
      await s.api<void>("/folders/"+encodeURIComponent(current.id), "DELETE", undefined, conn);
      if (s.connection() !== conn) return;
      b.removed(conn, current); b.select(current.parent_id ?? root); pane.set(null);
      await applyPlacement(conn, book => book.folder_id === current.id, current.parent_id);
      if (s.connection() === conn) s.status.set(tr("saved"));
    }, true);
  }
  return <If when={b.supported()}><View class="gap-3" testID="folder-editor">
    <View class="gap-1"><Muted>{ft("current")}</Muted><FolderPicker browser={b} value={b.current()?.id ?? root}
      label={ft("current")} id="folder-edit-location" change={b.select}/></View>
    <If when={b.writable()} else={<Muted>{ft("offline")}</Muted>}>
      <If when={pane() === null}><Row>
        <Action label={ft("newFolder")} id="folder-new" onPress={()=>begin("new")} />
        <If when={b.current()}><Action label={ft("edit")} id="folder-edit" onPress={()=>begin("edit")} /></If>
      </Row></If>
      <If when={pane() === "new" || pane() === "edit"}><View class="gap-3">
        <View class="gap-1"><Muted>{ft("name")}</Muted><Field label={ft("name")} id="folder-name" value={input()} change={value=>input.set(value)} submit={()=>void submit()}/></View>
        <If when={invalidName(input())}><Muted>{ft("invalid")}</Muted></If>
        <If when={pane() === "edit"}><View class="gap-1"><Muted>{ft("parent")}</Muted>
          <FolderPicker browser={b} value={parent()} label={ft("parent")} id="folder-parent" change={id=>parent.set(id)} exclude={b.current()?.id}/>
        </View></If>
        <Row><Action label={pane()==="new"?ft("create"):tr("save")} id="folder-save" primary
          disabled={s.working() || !input().trim() || invalidName(input()) || (pane() === "edit" && !changed())} onPress={()=>void submit()}/>
          <Action label={tr("cancel")} onPress={()=>pane.set(null)}/>
          <If when={pane() === "edit"}><Action label={ft("remove")} quiet id="folder-delete" onPress={()=>pane.set("delete")}/></If>
        </Row>
      </View></If>
      <If when={pane() === "delete" && b.current()}><View class="gap-2">
        <Muted>{ft("deleteHint", b.name(b.current()?.parent_id ?? root))}</Muted><Row>
          <Action label={ft("remove")} id="folder-confirm-delete" disabled={s.working()} onPress={()=>void remove()}/>
          <Action label={tr("cancel")} onPress={()=>pane.set("edit")}/>
        </Row>
      </View></If>
    </If>
  </View></If>;
}

export function MoveBooks(p: {browser:Browser; bookIds:string[]; onMoved:()=>void}) {
  const b = p.browser, picked = signal("");
  const selection = computed(() => new Set(p.bookIds));
  const docs = computed(() => s.books().filter(book => selection().has(book.id)));
  const shared = computed(() => {
    const books = docs(), first = books[0]?.folder_id ?? null;
    return books.length && books.every(book => (book.folder_id ?? null) === first) ? first ?? root : "";
  });
  const target = () => {
    const id = picked() || shared() || root;
    return id !== root && !b.rows().some(f => f.id === id) ? root : id;
  };
  const valid = () => selection().size > 0 && selection().size <= 256 && docs().length === selection().size
    && (!picked() || picked() === target()) && target() !== shared();
  const sourceFolder=()=>b.rows().find(folder=>folder.id===shared());
  async function commit() {
    if (!valid()) return;
    const dest = target();
    await b.move([...selection()],dest===root?null:dest,p.onMoved);
  }
  return <If when={b.supported()}><View class="gap-2" testID="move-books">
    <Muted>{selection().size > 1 ? ft("destinationCount", String(selection().size)) : ft("destination")}</Muted>
    <FolderPicker browser={b} value={target()} label={ft("destination")} id="book-folder-destination" change={id=>picked.set(id)}/>
    <If when={selection().size > 256}><Muted>{ft("limit")}</Muted></If>
    <If when={b.writable()} else={<Muted>{ft("offline")}</Muted>}><Row>
      <Action label={ft("move")} id="book-folder-move" primary disabled={!valid() || s.working()} onPress={()=>void commit()}/>
      <If when={sourceFolder()}>{folder=><Action id="book-folder-up" label={ft("moveUp",b.name(folder().parent_id ?? root))}
        disabled={s.working() || selection().size>256} onPress={()=>void b.move([...selection()],folder().parent_id,p.onMoved)}/>}</If>
    </Row></If>
  </View></If>;
}
