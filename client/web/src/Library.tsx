import { Desktop } from "./DesktopKit";
import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Book, CloudBook, Locator, ShelfBook, Sort } from "./model";
import { cloudBook, isCloudBook, matchesReadingState, readingSummary, readingStates, sortedBooks, type ReadingState } from "./model";
import * as s from "./service";
import { AddBooksToCategory, CategoryIndex, Membership, ShelfEditor, shelfBooks } from "./Collections";
import { createFolderBrowser, DownloadFolderDialog, FilingDialogs, FolderChoice, FolderEditor, FolderNavigation, MoveBooks } from "./Folders";
import { createShelfDrag, parentDrop, type ShelfDrag } from "./ShelfDrag";
import { folderContentsCount, ft } from "./folder-strings";
import { SearchScope, ShelfSearch } from "./ShelfSearch";
import { BookContents } from "./BookContents";
import { BookShelf, Cover, LayoutChoice, readingProgress } from "./BookShelf";
import { collection } from "./Tools";
import { countBooks, language, tr } from "./strings";
import { Action, Choice, Empty, Field, Heading, inset, Muted, Row, shortPhone, touchLayout } from "./ui";

const sorts:Sort[]=["recent","added","title","progress"];
const dismissedResumes = new Set<string>();
function updateReadingList(ids:string[], readLater:boolean, done:()=>void) {
  const conn=s.connection();
  if (!conn || !ids.length || ids.length>256) return;
  void s.action(async()=>{
    await s.api<void>("/reading-list/books","PUT",{doc_ids:ids,read_later:readLater},conn);
    if(s.connection()!==conn)return;
    await s.refresh();
    if(s.connection()===conn){ done(); s.status.set(tr("saved")); }
  });
}

type Panel="books"|"folders"|"categories"|"move"|"addCategory";
export function Library() {
  const q=signal(""), fullText=signal(false);
  const folders=createFolderBrowser(), categories=collection("/collections"), category=signal("");
  const active=()=>!s.offline() && categories.rows().some(c=>c.id===category())?category():"";
  const members=shelfBooks(active);
  const reading=signal<ReadingState>("allStates");
  const choosing=signal(false), selection=signal<string[]>([]);
  const cloudView=signal(false), selectedSource=signal("");
  const download=signal<{book:CloudBook;redownload:boolean}|null>(null);
  const cloudEntries=computed(()=>s.remoteBooks().map(cloudBook));
  const sources=computed(()=>[...new Map(cloudEntries().map(b=>[b.sourceId,b.authors]))].map(([value,title])=>({value,title}))
    .sort((a,b)=>a.title.localeCompare(b.title,language()) || a.value.localeCompare(b.value)));
  const cloudSource=()=>sources().some(source=>source.value===selectedSource())?selectedSource():"";
  const catalog=computed<ShelfBook[]>(()=>cloudView()?cloudEntries():[...s.books(), ...cloudEntries().filter(b=>!b.docId)]);
  const format=signal("");
  const formatItems=computed(()=>{
    const counts=new Map<string,number>();
    for (const b of catalog()) counts.set(b.format,(counts.get(b.format)??0)+1);
    return [{value:"",title:tr("allFormats")},...[...counts].sort().map(([value,n])=>({value,title:value.toUpperCase()+" · "+n}))];
  });
  const source=computed(()=>{
    if (cloudView()) return cloudEntries().filter(book=>!cloudSource() || book.sourceId===cloudSource());
    const local = (active()?members.rows():s.books()).filter(b=>folders.accepts(b));
    const cloud = active() || choosing() || folders.scope()!=="all" ? [] : cloudEntries().filter(b=>!b.docId);
    return [...local, ...cloud].filter(b=>(!format()||format()===b.format)&&matchesReadingState(b,reading(),s.recent()[b.id]));
  });
  const visible=computed(()=>new Set(source().map(book=>book.id)));
  const scope=computed(()=>{
    if (cloudView()) return sources().find(source=>source.value===cloudSource())?.title ?? "";
    const folder=folders.current(), cat=categories.rows().find(c=>c.id===active());
    return [folder?tr("scopeFolder",{name:folder.name}):folders.scope()==="root"?ft("root"):"",
      format().toUpperCase(),cat?tr("scopeCategory",{name:cat.name}):"",reading()==="allStates"?"":tr(reading())].filter(Boolean).join(" · ");
  });
  function clearScope() {format.set("");folders.select("all");category.set("");reading.set("allStates");selectedSource.set("");}
  const width=signal(720), details=signal<Book|null>(null), panel=signal<Panel>("books");
  const eligible=computed(()=>selection().filter(id=>s.books().some(b=>b.id===id)));
  const allListed=computed(()=>eligible().length>0 && eligible().every(id=>s.books().some(b=>b.id===id && b.read_later)));
  const drag=createShelfDrag(()=>!cloudView() && folders.writable() && !s.working() && panel()==="books" && !details(),(source,target)=>{
    const ids=selection().includes(source)?eligible():[source];
    if (target===parentDrop) {
      const folder=folders.current();
      if (folder) {
        const here=new Set(s.books().filter(b=>b.folder_id===folder.id).map(b=>b.id));
        if (here.has(source)) void folders.move(ids.filter(id=>here.has(id)),folder.parent_id,finishSelection);
      }
    } else {
      const anchor=s.books().find(b=>b.id===target);
      if (anchor) folders.beginGroup(anchor,ids);
    }
  });
  effect(()=>{s.connection();folders.scope();drag.cancel();});
  effect(()=>{if (s.offline()) {cloudView.set(false);download.set(null);}});
  const titles=computed(()=>sortedBooks(catalog(),q(),s.sort(),s.recent(),language()));
  const result=computed(()=>titles().filter(book=>visible().has(book.id)));
  const groupStart=signal(0);
  const groupScope=computed(()=>JSON.stringify([
    s.connection()?.origin,s.connection()?.user.id,s.shelfDepth(),s.layout()==="list",s.sort(),
    folders.scope(),active(),cloudView(),cloudSource(),reading(),q().trim()
  ]));
  effect(()=>{groupScope(); groupStart.set(0);});
  const searchInside=()=>fullText() && !s.offline() && !cloudView() && !choosing() && !!q().trim();
  const summary=computed(()=>readingSummary(source(),s.recent(),language()));
  const dismissed=signal(0);
  function resumeKey(id:string) {
    const conn=s.connection();
    return JSON.stringify([conn?.origin,conn?.user.id,id]);
  }
  const resumeBook=computed(()=>{
    dismissed();
    const book=summary().lead;
    if (book && !dismissedResumes.has(resumeKey(book.id))) return book;
  });
  function dismissResume(book:ShelfBook) {dismissedResumes.add(resumeKey(book.id));dismissed.update(n=>n+1);}
  const kit=Desktop();
  const wide=()=>!!kit && !touchLayout();
  let focusSearch:(()=>void)|undefined;
  effect(()=>{if(s.searchFocus())focusSearch?.();});
  function inspect(b:Book) {details.set(b);}
  function chooseDestination(book:CloudBook,redownload:boolean) {
    if (s.working() || s.offline()) return;
    s.error.set("");
    download.set({book,redownload});
  }
  function openResult(book:ShelfBook,locator?:Locator) {
    if (isCloudBook(book) && !book.docId) chooseDestination(book,false);
    else void s.openShelfBook(book,locator);
  }
  function open(b:ShelfBook) {
    if (!choosing()) { openResult(b); return; }
    if (isCloudBook(b)) return;
    selection.update(ids=>ids.includes(b.id)?ids.filter(id=>id!==b.id):[...ids,b.id]);
  }
  function hold(b:Book) {
    if (s.offline()) return;
    choosing.set(true);
    selection.update(ids=>ids.includes(b.id)?ids:[...ids,b.id]);
  }
  function finishSelection() {selection.set([]);choosing.set(false);panel.set("books");}
  function toggleCloudView() {
    finishSelection(); drag.cancel(); q.set(""); cloudView.update(value=>!value);
  }
  function submitSearch() {
    if(q().trim() && !searchInside() && !choosing() && !cloudView() && !members.loading() && result().length===1)openResult(result()[0]);
  }
  function SearchField() {
    return <If when={catalog().length}><View class="flex-row items-center gap-2">
      <If when={wide()} else={<View class="flex-1"><Field label={tr("search")} placeholder={tr(searchInside()?"fullPlaceholder":"titlePlaceholder")} id="shelf-search" inputRef={r=>{focusSearch=()=>r.focus();}}
        value={q()} change={v=>q.set(v)} submit={submitSearch}/></View>}>
        {kit && <kit.Search submit={submitSearch} value={q()} change={q.set} placeholder={tr(searchInside()?"fullPlaceholder":"titlePlaceholder")}
          focusRef={focus=>{focusSearch=focus;}}/>}
      </If>
      <If when={q()}><Action label={tr("clear")} quiet onPress={()=>{q.set("");focusSearch?.();}}/></If>
    </View></If>;
  }
  function organize() {finishSelection();panel.set(folders.supported()?"folders":"categories");}
  const title=()=>tr(cloudView()?"remoteShelves":"shelf");
  const count=()=>folderCards()?folderContentsCount(source().length,folders.children().length):countBooks(source().length);
  function ShelfControls() {
    return <View class="gap-2 pb-3" style={{paddingHorizontal:shortPhone()?0:inset()}}>
        <If when={wide()} else={<View class="flex-row items-center justify-between gap-2">
          <View class="flex-1 gap-1" style={{minWidth:0}}><Heading>{title()}</Heading><Muted>{count()}</Muted></View>
          <If when={!s.offline() && !cloudView()}><Row><Action quiet label={tr("organize")} onPress={organize}/>
            <Action label={tr("importBooks")} primary onPress={()=>void s.importFiles()} disabled={s.working()}/></Row></If>
        </View>}>
          {kit && <kit.ShelfTitle title={title()} count={count()} cloud={cloudView()} organize={organize}/>}
        </If>
        <If when={(s.remoteAvailable() || cloudView()) && !choosing()}><Row>
          <Action id="open-remote-shelves" quiet label={tr(cloudView()?"back":"remoteShelves")} onPress={toggleCloudView}/>
          <If when={cloudView()}>
            <If when={s.onlineBooksAvailable()}><Action id="find-books-online" quiet label={tr("findBooksOnline")} onPress={()=>void s.openOnlineBooks()}/></If>
            <Action id="manage-remote-sources" quiet label={tr("manageSources")} onPress={()=>void s.openPlugins()}/>
            <Action id="open-download-history" quiet label={tr("downloadHistory")} onPress={()=>void s.openDownloadHistory()}/>
          </If>
        </Row></If>
        <If when={!shortPhone() && (!wide() || searchInside())}><SearchField/></If>
        <If when={q().trim() && !choosing() && !cloudView()}><If when={!s.offline()} else={<Muted>{tr("cachedSearch")}</Muted>}>
          <Row><Muted>{tr("searchIn")}</Muted>
            <Choice label={tr("searchIn")} value={fullText()?"text":"titles"} change={v=>fullText.set(v==="text")}
              items={[{value:"titles",title:tr("searchTitles")},{value:"text",title:tr("searchFull")}]}/>
          </Row>
        </If></If>
        <If when={catalog().length}>
          <View class="flex-row flex-wrap items-center justify-between gap-1">
            <If when={wide() && !searchInside()}><View class="flex-1 mr-2" style={{minWidth:220}}><SearchField/></View></If>
            <If when={!searchInside()}><LayoutChoice/></If>
            <If when={!cloudView() && !choosing() && !q().trim() && (reading()==="inProgress" || (reading()==="allStates" && summary().count>0))}>
              <Action label={tr("inProgress")+" · "+summary().count} selected={reading()==="inProgress"}
                onPress={()=>reading.set(reading()==="inProgress"?"allStates":"inProgress")}/>
            </If>
            <Row><Choice label={tr("sort")} value={s.sort()} items={sorts.map(v=>({value:v,title:tr(v)}))} change={v=>s.chooseSort(v as Sort)}/>
              <If when={cloudView()} else={
                <Choice label={tr("readingState")} value={reading()} items={readingStates.map(value=>({value,title:tr(value)}))}
                  change={value=>{const state=readingStates.find(v=>v===value);if(state)reading.set(state);}}/>
              }><If when={sources().length>1}><Choice label={tr("source")} value={cloudSource()}
                items={[{value:"",title:tr("allSources")},...sources()]} change={selectedSource.set}/></If></If></Row>
          </View>
        </If>
        <If when={!cloudView() && (formatItems().length>2 || !!format())}><Choice label={tr("allFormats")} value={format()} items={formatItems()} change={format.set}/></If>
        <If when={!catalog().length && !wide()}><LayoutChoice/></If>
        <If when={!cloudView() && (folders.rows().length || (categories.rows().length && !s.offline()))}><View class="flex-row items-center gap-2 border-t border-border pt-2">
          <If when={folders.rows().length}><FolderChoice browser={folders}/></If>
          <If when={categories.rows().length && !s.offline()}><CategoryIndex categories={categories.rows()} total={catalog().length}
            value={active()} change={v=>category.set(v)}/></If>
        </View></If>
      </View>;
  }
  const showFolders=()=>!cloudView() && folders.supported() && (folders.scope()!=="all" || !catalog().length) && (!q().trim() || choosing());
  const folderCards=()=>showFolders() && !choosing() && !active() && !format() && reading()==="allStates" && folders.children().length>0;
  function EmptyResults() {
    return <If when={!folderCards()}><If when={!catalog().length} else={<If when={!q() && !active() && !format() && reading()==="allStates" && folders.scope()!=="all"} else={
            <Empty title={tr(!q()&&active()?"emptyCollection":"noMatches")} hint={tr(!q()&&active()?"emptyCollectionHint":"noMatchesHint")}>
              <If when={!q().trim()}><Action label={tr("clear")} onPress={clearScope}/></If></Empty>
          }><Empty title={tr("emptyFolder")} hint={s.offline()?undefined:tr("emptyFolderHint")}/></If>}>
            <Empty illustration={!cloudView()} title={tr(cloudView()?"emptyRemoteShelves":"emptyShelf")} hint={cloudView()?undefined:tr("emptyHint")}/>
          </If></If>;
  }
  function ResultHeader() {
    return <View class="gap-2">
      <If when={shortPhone()}><ShelfControls/></If>
      <If when={q().trim() && !choosing() && !members.loading()}><SearchScope scope={scope()} hidden={titles().length-result().length} clearScope={clearScope}/></If>
      <If when={!cloudView()&&!choosing()&&!q()&&!s.offline()&&!drag.source()?resumeBook():undefined}>{get=>
        <View class="flex-row items-center gap-1 p-1.5 rounded-xl border border-border bg-muted">
          <Button accessibilityLabel={tr("resume")+" · "+get().title} onPress={()=>openResult(get())} class="flex-1 flex-row items-center gap-2 p-2 rounded-lg focus-visible:ring-2 focus-visible:ring-ring" style={{minWidth:0,minHeight:60}}>
            <If when={!isCloudBook(get())}><Cover book={get()} width={34}/></If>
            <View class="flex-1 gap-0.5" style={{minWidth:0}}><Text class="text-xs text-muted-foreground">{tr("resume")}</Text>
              <Text class="text-sm font-medium text-foreground" style={{numberOfLines:1}}>{get().title}</Text>
              <Text class="text-xs text-muted-foreground">{readingProgress(get())}</Text></View>
            {kit ? <kit.Symbol name="next" size={18}/> : <Text class="text-muted-foreground" accessible={false}>›</Text>}
          </Button>
          <Button accessibilityLabel={tr("dismissResume")} onPress={()=>dismissResume(get())}
            class="items-center justify-center rounded-lg hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" style={{width:44,height:44}}>
            {kit ? <kit.Symbol name="dismiss" size={16}/> : <Text class="text-lg text-muted-foreground" accessible={false}>×</Text>}
          </Button>
        </View>}
      </If>
      <If when={showFolders()}><FolderNavigation browser={folders} drag={drag} preview={folderCards()}/></If>
    </View>;
  }
  return <View class="flex-1" onLayout={e=>width.set(e.bounds.size.width)}>
    <If when={details()} else={<If when={panel()==="books"} else={
      <Scroll class="flex-1"><View class="gap-4 pb-6" style={{paddingHorizontal:inset(),maxWidth:740}}>
        <View class="flex-row items-center justify-between"><Heading>{tr(panel()==="move"?"moveSelected":panel()==="addCategory"?"addToShelf":"organize")}</Heading>
          <Action label={tr("back")} onPress={()=>panel.set("books")}/></View>
        <If when={panel()==="move" || panel()==="addCategory"} else={<>
          <Row><If when={folders.supported()}><Action label={tr("foldersTab")} selected={panel()==="folders"} onPress={()=>panel.set("folders")}/></If>
            <Action label={tr("collections")} selected={panel()==="categories"} onPress={()=>panel.set("categories")}/>
            <If when={s.books().length}><Action label={tr("selectBooks")} onPress={()=>{choosing.set(true);panel.set("books");}}/></If></Row>
          <If when={panel()==="folders"&&folders.supported()} else={<ShelfEditor/>}><FolderEditor browser={folders}/></If>
        </>}>
          <If when={panel()==="move"} else={
            <AddBooksToCategory categories={categories.rows()} bookIds={eligible()} onAdded={finishSelection}/>
          }><MoveBooks browser={folders} bookIds={eligible()} onMoved={finishSelection}/></If>
        </If>
      </View></Scroll>
    }>
      <If when={!shortPhone()} else={<View class="px-4 pb-1"><SearchField/></View>}><ShelfControls/></If>
      <If when={searchInside()} else={
        <BookShelf groupStart={groupStart()} changeGroup={groupStart.set} books={result()} drag={drag} width={Math.max(1,width()-2*inset())} header={<ResultHeader/>} empty={<EmptyResults/>} choosing={choosing()}
          selected={id=>selection().includes(id)} open={open} hold={hold} details={inspect} redownload={book=>chooseDestination(book,true)}/>
      }>
        <ShelfSearch query={q()} titles={titles()} visible={visible()} scope={scope()} clearScope={clearScope} scopeLoading={members.loading()} open={openResult}
          header={<If when={shortPhone()}><ShelfControls/></If>}/>
      </If>
      <If when={drag.source() && folders.current()}><ParentDropZone drag={drag} label={ft("moveUp",folders.name(folders.current()?.parent_id ?? "root"))}/></If>
      <If when={choosing() && !drag.source()}><View testID="book-selection" class="flex-row flex-wrap items-center justify-between gap-2 rounded-xl border border-floating-edge bg-floating backdrop-blur-lg mx-3 mb-2 px-3 py-2 shadow-md">
        <Muted>{tr("selection",{n:eligible().length})}</Muted><Row>
          <Action label={tr("selectAll")} onPress={()=>selection.set(result().map(b=>b.id))}/>
          <If when={!s.offline()}><Action id="bulk-read-later" label={tr(allListed()?"removeLater":"addLater")}
            disabled={!eligible().length || eligible().length>256 || s.working()} onPress={()=>updateReadingList(eligible(),!allListed(),finishSelection)}/></If>
          <If when={categories.rows().length && !s.offline()}><Action id="bulk-add-category" label={tr("addToShelf")} disabled={!eligible().length} onPress={()=>panel.set("addCategory")}/></If>
          <If when={folders.writable()}>
            <If when={eligible().length>1}><Action id="group-selected" label={ft("groupTitle")} disabled={eligible().length>256 || s.working()}
              onPress={()=>{const anchor=s.books().find(book=>book.id===eligible()[0]);if(anchor)folders.beginGroup(anchor,eligible(),true);}}/></If>
            <Action label={tr("moveSelected")} primary disabled={!eligible().length} onPress={()=>panel.set("move")}/>
          </If>
          <Action quiet label={tr("done")} onPress={finishSelection}/></Row>
      </View></If>
    </If>}>{b=><Details book={b()} shelf={active()} folders={folders} close={()=>details.set(null)}/>}</If>
    <FilingDialogs browser={folders} onGrouped={()=>{q.set("");category.set("");reading.set("allStates");finishSelection();}}/>
    <If when={download()}>{draft=><DownloadFolderDialog browser={folders} book={draft().book}
      redownload={draft().redownload} dismiss={()=>download.set(null)}/>}</If>
  </View>;
}
function ParentDropZone(p:{drag:ShelfDrag;label:string}) {
  const ref=p.drag.register(()=>parentDrop);
  return <View ref={ref} testID="drop-to-parent" class="mx-3 mb-2 flex-row items-center justify-center rounded-lg border-2 border-ring px-3"
    classList={{"bg-accent":p.drag.over()===parentDrop,"bg-card":p.drag.over()!==parentDrop}} style={{minHeight:48}}>
    <Text class="font-semibold text-foreground">↑  {p.label}</Text>
  </View>;
}
function Details(p:{book:Book;shelf:string;folders:ReturnType<typeof createFolderBrowser>;close:()=>void}) {
  const title=signal(p.book.title), authors=signal(p.book.authors), contents=signal(false);
  const delivery=signal<s.GetResult<"/plugins/device-send">|null>(null);
  let request=0;
  effect(()=>{
    const conn=s.connection(), run=++request;
    delivery.set(null);
    if (!conn || s.offline()) return;
    void s.get("/plugins/device-send",conn).then(value=>{
      if (request===run && s.connection()===conn) delivery.set(value);
    }).catch(()=>{});
  });
  async function apply(remove:boolean) {
    await s.action(async()=>{
      await s.api("/docs/"+encodeURIComponent(p.book.id),remove?"DELETE":"PATCH",remove?undefined:{title:title(),authors:authors()});
      await s.refresh(); p.close(); s.status.set(tr(remove?"removed":"saved"));
    });
  }
  return <If when={contents()} else={<Scroll class="flex-1"><View class="gap-4 pb-6" style={{paddingHorizontal:inset(),maxWidth:640}}>
    <View class="flex-row justify-between items-center"><Heading>{tr("record")}</Heading><Action quiet label={tr("back")} onPress={p.close}/></View><Row><Cover book={p.book} width={80}/>
      <View class="flex-1 gap-1"><Text class="text-lg font-semibold text-foreground">{p.book.title}</Text>
        <Muted>{p.book.format.toUpperCase()} · {tr(p.book.kind==="fixed"?"pages":"sections",{n:p.book.pages})}</Muted>
        <If when={!s.offline()}><View class="flex-row pt-1"><Action id="browse-contents" label={tr("showContents")} onPress={()=>contents.set(true)}/></View></If>
      </View></Row>
    <View class="gap-1"><Muted>{tr("title")}</Muted><Field label={tr("title")} value={title()} change={v=>title.set(v)}/></View>
    <View class="gap-1"><Muted>{tr("author")}</Muted><Field label={tr("author")} value={authors()} change={v=>authors.set(v)}/></View>
    <Row><If when={!s.offline()}><Action label={tr(p.book.read_later?"removeLater":"addLater")} disabled={s.working()}
      onPress={()=>updateReadingList([p.book.id],!p.book.read_later,p.close)}/></If>
      <Action primary label={tr("save")} onPress={()=>void apply(false)} disabled={!title().trim()||s.working()||s.offline()}/>
      <Action label={tr("cancel")} onPress={p.close}/><Action quiet label={tr("remove")} onPress={()=>void apply(true)} disabled={s.working()}/></Row>
    <If when={!s.offline()}>
      <If when={delivery()?.kindle.enabled || delivery()?.boox.enabled}><Row>
        <If when={delivery()?.kindle.enabled}><Action label={tr("sendToKindle")} onPress={()=>void s.openPage(
          "/settings?book="+encodeURIComponent(p.book.id)+"&lang="+language()+"#send-to-kindle",tr("sendToKindle"))}/></If>
        <If when={delivery()?.boox.enabled}><Action label={tr("sendToBoox")} onPress={()=>void s.openPage(
          "/settings?book="+encodeURIComponent(p.book.id)+"&lang="+language()+"#send-to-boox",tr("sendToBoox"))}/></If>
      </Row></If>
      <Membership bookId={p.book.id} shelf={p.shelf}/>
      <If when={p.folders.supported()}><MoveBooks browser={p.folders} bookIds={[p.book.id]} onMoved={p.close}/></If>
    </If>
  </View></Scroll>}><BookContents book={p.book} close={()=>contents.set(false)}/></If>;
}
