import { cleanup, computed, effect, List, signal, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { isCloudBook, locationIndex, type Hit, type Locator, type ShelfBook } from "./model";
import { bookReadLabel, CloudMark } from "./BookShelf";
import * as s from "./service";
import { tr, type Word } from "./strings";
import { Action, Empty, inset, Muted } from "./ui";

type SearchRow = {key:string; group:Word; first:boolean; book:ShelfBook; detail:string; locator?:Locator};
type SearchScopeProps = {scope:string; hidden:number; clearScope:()=>void};

export function SearchScope(p:SearchScopeProps) {
  return <If when={p.scope}><View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-2">
    <View class="flex-1 gap-1" style={{minWidth:120}}>
      <Text class="text-sm font-medium text-foreground">{p.scope}</Text>
      <If when={p.hidden>0}><Text accessibilityLiveRegion="polite" class="text-sm text-muted-foreground">
        {tr(p.hidden===1?"outsideOne":"outsideMany",{n:p.hidden})}
      </Text></If>
    </View>
    <Action label={tr("entireShelf")} quiet onPress={p.clearScope}/>
  </View></If>;
}

export function ShelfSearch(p:{
  query:string; titles:ShelfBook[]; visible:Set<string>; scope:string; clearScope:()=>void; scopeLoading:boolean; header:JSX.Element;
  open:(book:ShelfBook,locator?:Locator)=>void;
}) {
  const hits=signal<Hit[]>([]), loading=signal(false), more=signal(false), error=signal("");
  let loadPage: (()=>Promise<void>)|undefined;
  effect(()=>{
    const term=p.query.trim(), conn=s.connection(); s.revision();
    hits.set([]); error.set(""); more.set(false); loading.set(false);
    if (!term || !conn || s.offline()) return;
    const abort=new AbortController();
    let offset=0, pending=false;
    const fetchPage=async()=>{
      if (pending || abort.signal.aborted) return;
      pending=true; loading.set(true); error.set("");
      try {
        const path="/search?q="+encodeURIComponent(term)+(offset?"&offset="+offset:"");
        const response=await s.request(path,{signal:abort.signal},conn);
        const page:Hit[]=await response.json();
        if (abort.signal.aborted) return;
        hits.update(previous=>previous.concat(page));
        offset+=page.length;
        // Older servers omit source and ignore offset. Only show their first page.
        more.set(page.length===100 && !!page[0]?.source);
      } catch (e) {
        if (!abort.signal.aborted) error.set(e instanceof Error?e.message:tr("unknownError"));
      } finally {
        pending=false;
        if (!abort.signal.aborted) loading.set(false);
      }
    };
    loadPage=fetchPage; loading.set(true);
    const timer=setTimeout(()=>void fetchPage(),220);
    cleanup(()=>{clearTimeout(timer);abort.abort();loadPage=undefined;});
  });
  const result=computed(()=>{
    const catalog=new Map(s.books().map(book=>[book.id,book]));
    const groups=new Map<Word,SearchRow[]>([["searchTitles",[]],["searchPassages",[]],["searchAnnotations",[]],["searchOther",[]]]);
    const titles=new Set<string>(), hidden=new Set<string>(), visible=p.visible;
    function append(group:Word,book:ShelfBook,detail:string,locator?:Locator) {
      if (!visible.has(book.id)) {hidden.add(book.id);return;}
      const section=groups.get(group)!;
      section.push({key:JSON.stringify([group,book.id,locator,section.length]),group,first:section.length===0,
        book,detail,locator});
    }
    function title(book:ShelfBook) {
      if (titles.has(book.id)) return;
      titles.add(book.id); append("searchTitles",book,book.authors);
    }
    for (const book of p.titles) title(book);
    for (const hit of hits()) {
      const book=catalog.get(hit.doc_id);
      if (!book) continue;
      if (hit.source==="metadata") { title(book); continue; }
      const group=hit.source==="part"?"searchPassages":hit.source==="annotation"?"searchAnnotations":"searchOther";
      append(group,book,hit.quote,hit.locator);
    }
    return {rows:Array.from(groups.values()).flat(),hidden:hidden.size};
  });
  return <List class="flex-1" testID="shelf-search-results" each={result().rows} keyExtractor={r=>r.key}
    estimatedItemSize={88} contentStyle={{paddingHorizontal:inset(),paddingBottom:18}}
    header={<View>{p.header}<If when={!p.scopeLoading}><SearchScope scope={p.scope} hidden={result().hidden} clearScope={p.clearScope}/></If></View>}
    empty={<If when={!error()}><Empty title={loading()||p.scopeLoading?tr("loading"):tr("noMatches")}/></If>}
    footer={<View class="items-start gap-1">
      <If when={error()}><Text role="alert" class="text-sm text-destructive">{error()}</Text>
        <Action quiet label={tr("retry")} onPress={()=>void loadPage?.()}/></If>
      <If when={more() && !error()}><Action label={tr(loading()?"loading":"moreResults")} disabled={loading()} onPress={()=>void loadPage?.()}/></If>
    </View>}>
    {r=><View><If when={r().first}><Text role="header" class="pt-3 pb-1 text-sm font-semibold text-muted-foreground">{tr(r().group)}</Text></If>
      <Button class="gap-1 py-2 border-b border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" style={{minHeight:48}}
        accessibilityLabel={r().group==="searchTitles"?bookReadLabel(r().book):undefined}
        disabled={isCloudBook(r().book) && s.working()} onPress={()=>p.open(r().book,r().locator)}>
        <View class="flex-row items-center gap-2">
          <Text class="flex-1 font-semibold text-foreground">{r().book.title}</Text>
          <If when={r().group==="searchTitles"}><CloudMark book={r().book}/></If>
        </View>
        <If when={r().detail}><Muted>{r().detail}</Muted></If>
        <If when={r().locator}>{loc=><Text class="text-xs text-muted-foreground">{tr(loc().kind==="fixed"?"page":"section",{n:locationIndex(loc())+1})}</Text>}</If>
      </Button>
    </View>}
  </List>;
}
