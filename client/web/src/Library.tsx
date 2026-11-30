import { cleanup, computed, effect, List, Scroll, signal, Text, View, type InputRef } from "nsh";
import { Button } from "nsh/base";
import type { Book, Hit, Sort } from "./model";
import { matchesReadingState, readingStates, sortedBooks, type ReadingState } from "./model";
import * as s from "./service";
import { AddBooksToCategory, CategoryIndex, Membership, ShelfEditor, shelfBooks } from "./Collections";
import { createFolderBrowser, FolderChoice, FolderEditor, FolderNavigation, MoveBooks } from "./Folders";
import { BookContents } from "./BookContents";
import { BookShelf, Cover, StyleChoice } from "./BookShelf";
import { collection } from "./Tools";
import { countBooks, language, tr } from "./strings";
import { Action, Choice, Empty, Field, Heading, inset, Muted, Row, shortPhone, touchLayout } from "./ui";

const sorts:Sort[]=["recent","added","title","progress"];
type Panel="books"|"folders"|"categories"|"move"|"addCategory";
export function Library() {
  const q=signal(""), full=signal(false), hits=signal<Hit[]>([]), searching=signal(false);
  const folders=createFolderBrowser(), categories=collection("/collections"), category=signal("");
  const active=()=>!s.offline() && categories.rows().some(c=>c.id===category())?category():"";
  const members=shelfBooks(active);
  const reading=signal<ReadingState>("allStates");
  const source=computed(()=>(active()?members():s.books()).filter(b=>folders.accepts(b) && matchesReadingState(b,reading(),s.recent()[b.id])));
  const width=signal(720), details=signal<Book|null>(null), panel=signal<Panel>("books");
  const choosing=signal(false), selection=signal<string[]>([]);
  const eligible=computed(()=>selection().filter(id=>s.books().some(b=>b.id===id)));
  const result=computed(()=>sortedBooks(source(),q(),s.sort(),s.recent(),language()));
  const lead=computed(()=>sortedBooks(source().filter(b=>b.percent<100 && (b.percent>0 || !!s.recent()[b.id])),"","recent",s.recent(),language())[0]);
  const visibleHits=computed(()=>hits().filter(h=>source().some(b=>b.id===h.doc_id)));
  let input:InputRef|undefined;
  effect(()=>{if(s.searchFocus())input?.focus();});
  effect(()=>{
    const term=q().trim(), conn=s.connection();s.revision();
    hits.set([]);searching.set(false);
    if(!full() || !term || !conn || s.offline())return;
    let current=true;searching.set(true);
    const timer=setTimeout(()=>{void s.api<Hit[]>("/search?q="+encodeURIComponent(term),"GET",undefined,conn)
      .then(rows=>{if(current)hits.set(rows);}).catch(e=>{if(current)s.report(e);})
      .finally(()=>{if(current)searching.set(false);});},220);
    cleanup(()=>{current=false;clearTimeout(timer);});
  });
  function inspect(b:Book) {details.set(b);}
  function open(b:Book) {
    if(!choosing()){s.openBook(b.id,b.title);return;}
    selection.update(ids=>ids.includes(b.id)?ids.filter(id=>id!==b.id):[...ids,b.id]);
  }
  function hold(b:Book) {
    if (s.offline()) return;
    full.set(false);choosing.set(true);
    selection.update(ids=>ids.includes(b.id)?ids:[...ids,b.id]);
  }
  function finishSelection() {selection.set([]);choosing.set(false);panel.set("books");}
  function ShelfControls() {
    return <View class="gap-2 pb-3" style={{paddingHorizontal:shortPhone()?0:inset()}}>
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-1 gap-1" style={{minWidth:0}}><Heading>{tr("shelf")}</Heading><Muted>{countBooks(source().length)}</Muted></View>
          <If when={!s.offline()}><Row><Action quiet label={tr("organize")} onPress={()=>{finishSelection();panel.set(folders.supported()?"folders":"categories");}}/>
            <Action label={tr("importBooks")} primary onPress={()=>void s.importFiles()} disabled={s.working()}/></Row></If>
        </View>
        <If when={s.books().length}>
          <View class="flex-row items-center gap-2"><View class="flex-1"><Field label={tr("search")} id="shelf-search" inputRef={r=>{input=r;}}
            placeholder={tr(full()?"findText":"findBook")} value={q()} change={v=>q.set(v)}/></View>
            <Action label={tr("fullText")} selected={full()} disabled={s.offline()||choosing()} onPress={()=>full.update(v=>!v)}/></View>
        </If>
        <If when={s.books().length && !full()}>
          <View class="flex-row flex-wrap items-center justify-between gap-1">
            <Row><Choice label={tr("sort")} value={s.sort()} items={sorts.map(v=>({value:v,title:tr(v)}))} change={v=>s.chooseSort(v as Sort)}/>
              <If when={s.layout()==="grid"}><StyleChoice/></If>
              <Choice label={tr("readingState")} value={reading()} items={readingStates.map(value=>({value,title:tr(value)}))}
                change={value=>{const state=readingStates.find(v=>v===value);if(state)reading.set(state);}}/></Row>
            <Row><Action label={tr("grid")} selected={s.layout()==="grid"} onPress={()=>s.chooseLayout("grid")}/>
              <Action label={tr("list")} selected={s.layout()==="list"} onPress={()=>s.chooseLayout("list")}/></Row>
          </View>
        </If>
        <If when={!s.books().length}><Row><StyleChoice/></Row></If>
        <If when={folders.rows().length || (categories.rows().length && !s.offline())}><View class="flex-row items-center gap-2 border-t border-border pt-2">
          <If when={folders.rows().length}><FolderChoice browser={folders}/></If>
          <If when={categories.rows().length && !s.offline()}><CategoryIndex categories={categories.rows()} total={s.books().length}
            value={active()} change={v=>category.set(v)}/></If>
        </View></If>
      </View>;
  }
  function EmptyResults() {
    return <If when={!s.books().length} else={<If when={!q() && !active() && reading()==="allStates" && folders.scope()!=="all"} else={
            <Empty title={tr(!q()&&active()?"emptyCollection":"noMatches")} hint={tr(!q()&&active()?"emptyCollectionHint":"noMatchesHint")}>
              <Action label={tr("clear")} onPress={()=>{q.set("");category.set("");reading.set("allStates");folders.select("all");}}/></Empty>
          }><Empty title={tr("emptyFolder")} hint={s.offline()?undefined:tr("emptyFolderHint")}/></If>}>
            <Empty illustration title={tr("emptyShelf")} hint={tr("emptyHint")}><Action label={tr("samples")}
              onPress={()=>void s.samples()} disabled={s.working() || s.loading() || s.offline()}/></Empty>
          </If>;
  }
  function ResultHeader() {
    return <View class="gap-2">
      <If when={shortPhone()}><ShelfControls/></If>
      <If when={folders.scope()!=="all" && folders.supported()}><FolderNavigation browser={folders}/></If>
      <If when={!choosing()&&!q()&&!s.offline()?lead():undefined}>{get=>
        <Button accessibilityLabel={tr("resume")+" · "+get().title} onPress={()=>s.openBook(get().id,get().title)}
          class="flex-row items-center gap-2 border-b border-border pb-2 mb-1 focus-visible:ring-2 focus-visible:ring-ring" style={{minHeight:touchLayout()?44:undefined}}>
          <Text class="text-xs font-semibold text-muted-foreground">{tr("resume")}</Text>
          <Text class="flex-1 text-sm font-medium text-foreground" style={{numberOfLines:1}}>{get().title}</Text>
          <Text class="text-xs text-muted-foreground">{Math.round(get().percent)}%  ›</Text>
        </Button>}</If>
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
            <If when={s.books().length}><Action label={tr("selectBooks")} onPress={()=>{full.set(false);choosing.set(true);panel.set("books");}}/></If></Row>
          <If when={panel()==="folders"&&folders.supported()} else={<ShelfEditor/>}><FolderEditor browser={folders}/></If>
        </>}>
          <If when={panel()==="move"} else={
            <AddBooksToCategory categories={categories.rows()} bookIds={eligible()} onAdded={finishSelection}/>
          }><MoveBooks browser={folders} bookIds={eligible()} onMoved={finishSelection}/></If>
        </If>
      </View></Scroll>
    }>
      <If when={!shortPhone()}><ShelfControls/></If>
      <If when={full() && !s.offline()} else={
        <BookShelf books={result()} width={Math.max(1,width()-2*inset())} header={<ResultHeader/>} empty={<EmptyResults/>} choosing={choosing()}
          selected={id=>selection().includes(id)} open={open} hold={hold} details={inspect}/>
      }>
        <List class="flex-1" header={<If when={shortPhone()}><ShelfControls/></If>} each={visibleHits()} keyExtractor={h=>h.doc_id+"."+JSON.stringify(h.locator)} estimatedItemSize={82}
          contentStyle={{paddingLeft:inset(),paddingRight:inset()}} empty={<Empty title={searching()?tr("search")+"…":q()?tr("noMatches"):tr("findText")}/>}>
          {h=><Button class="gap-1 py-3 border-b border-border focus-visible:ring-2 focus-visible:ring-ring" onPress={()=>s.openBook(h().doc_id,h().title,h().locator)}>
            <Text class="font-semibold text-foreground">{h().title}</Text><Muted>{h().quote}</Muted></Button>}
        </List>
      </If>
      <If when={choosing()}><View testID="book-selection" class="flex-row flex-wrap items-center justify-between gap-2 rounded-xl border border-floating-edge bg-floating backdrop-blur-lg mx-3 mb-2 px-3 py-2 shadow-md">
        <Muted>{tr("selection",{n:eligible().length})}</Muted><Row>
          <Action label={tr("selectAll")} onPress={()=>selection.set(result().map(b=>b.id))}/>
          <If when={categories.rows().length && !s.offline()}><Action id="bulk-add-category" label={tr("addToShelf")} disabled={!eligible().length} onPress={()=>panel.set("addCategory")}/></If>
          <If when={folders.writable()}><Action label={tr("moveSelected")} primary disabled={!eligible().length} onPress={()=>panel.set("move")}/></If>
          <Action quiet label={tr("done")} onPress={finishSelection}/></Row>
      </View></If>
    </If>}>{b=><Details book={b()} shelf={active()} folders={folders} close={()=>details.set(null)}/>}</If>
  </View>;
}
function Details(p:{book:Book;shelf:string;folders:ReturnType<typeof createFolderBrowser>;close:()=>void}) {
  const title=signal(p.book.title), authors=signal(p.book.authors), contents=signal(false);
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
    <Row><Action primary label={tr("save")} onPress={()=>void apply(false)} disabled={!title().trim()||s.working()||s.offline()}/>
      <Action label={tr("cancel")} onPress={p.close}/><Action quiet label={tr("remove")} onPress={()=>void apply(true)} disabled={s.working()}/></Row>
    <If when={!s.offline()}>
      <Membership bookId={p.book.id} shelf={p.shelf}/>
      <If when={p.folders.supported()}><MoveBooks browser={p.folders} bookIds={[p.book.id]} onMoved={p.close}/></If>
    </If>
  </View></Scroll>}><BookContents book={p.book} close={()=>contents.set(false)}/></If>;
}
