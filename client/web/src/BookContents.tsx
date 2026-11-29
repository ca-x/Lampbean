import { cleanup, computed, effect, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Schemas } from "./generated-api";
import { locationIndex, type Book, type Locator } from "./model";
import * as s from "./service";
import { language, tr } from "./strings";
import { Action, Empty, Field, Heading, inset, Muted } from "./ui";

type Chapter = Schemas["TocEntry"] & { order:number };

export function BookContents(p:{book:Book;close:()=>void}) {
  const rows=signal<Chapter[]>([]), location=signal<number|null>(null), query=signal("");
  const status=signal<"loading"|"ready"|"failed">("loading"), retry=signal(0);
  effect(()=>{
    retry();
    const book=p.book, conn=s.connection();
    rows.set([]);location.set(null);
    if(!conn || s.offline()) {status.set("failed");return;}
    status.set("loading");
    let alive=true;
    cleanup(()=>{alive=false;});
    const path="/docs/"+encodeURIComponent(book.id);
    void s.api<Schemas["TocEntry"][]>(path+"/toc","GET",undefined,conn).then(entries=>{
      if (!alive) return;
      rows.set(entries.filter(c=>Number.isInteger(c.index) && c.index>=0 && c.index<book.pages)
        .map((entry,order)=>({...entry,order})));
      status.set("ready");
    }).catch(()=>{if(alive)status.set("failed");});
    void s.api<Schemas["Progress"]|null>(path+"/progress","GET",undefined,conn).then(saved=>{
      if(alive && saved && saved.locator.kind===book.kind) location.set(locationIndex(saved.locator));
    }).catch(()=>{});
  });
  const visible=computed(()=>{
    const term=query().trim().toLocaleLowerCase(language());
    return rows().filter(c=>c.title.toLocaleLowerCase(language()).includes(term));
  });
  const current=computed(()=>{
    const at=location(); if(at===null) return -1;
    let nearest:Chapter|undefined;
    for(const entry of rows()) {
      if(entry.index<=at && (!nearest || nearest.index<=entry.index)) nearest=entry;
    }
    return nearest?.order??-1;
  });
  function go(chapter:Chapter) {
    const target:Locator=p.book.kind==="fixed" ? {v:1,kind:"fixed",page:chapter.index}
      : {v:1,kind:"reflow",section:chapter.index,para:0,offset:0};
    s.openBook(p.book.id,p.book.title,target);
  }
  return <View class="flex-1 self-stretch" style={{maxWidth:860,paddingHorizontal:inset()}}>
    <View class="flex-row items-center justify-between gap-3 pb-3">
      <View class="flex-1 gap-1" style={{minWidth:0}}><Heading>{tr("contents")}</Heading>
        <Text class="text-sm text-muted-foreground" style={{numberOfLines:2}}>{p.book.title}</Text></View>
      <Action label={tr("back")} onPress={p.close}/>
    </View>
    <If when={rows().length>8}><Field label={tr("findChapter")} value={query()} change={v=>query.set(v)}/></If>
    <If when={status()==="ready"} else={<View class="gap-3 py-4">
      <Muted>{tr(status()==="failed"?"contentsUnavailable":"loading")}</Muted>
      <If when={status()==="failed"&&!s.offline()}><Action label={tr("retry")} onPress={()=>retry.update(n=>n+1)}/></If>
    </View>}>
      <List class="flex-1" testID="book-outline" each={visible()} keyExtractor={c=>String(c.order)} estimatedItemSize={54}
        contentStyle={{paddingTop:8,paddingBottom:28}} empty={<Empty title={tr(rows().length?"noChapterMatch":"noChapters")}/>}>
        {item=><Button testID={"chapter-"+item().order} selected={current()===item().order}
          accessibilityLabel={item().title+" · "+tr(p.book.kind==="fixed"?"fixedPosition":"chapterPosition",{n:item().index+1})}
          onPress={()=>go(item())}
          class="flex-row items-center gap-3 border-b border-border rounded-md pr-3 py-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          classList={{"bg-accent":current()===item().order}}
          style={{minHeight:52,paddingLeft:10+Math.min(4,Math.max(0,item().level-1))*14}}>
          <View class="rounded-full" classList={{"bg-ring":current()===item().order,"bg-border":current()!==item().order}} style={{width:3,height:current()===item().order?23:10}}/>
          <View class="flex-1 gap-1" style={{minWidth:0}}>
            <If when={current()===item().order}><Text class="text-xs font-semibold text-accent-foreground">{tr("currentChapter")}</Text></If>
            <Text class="text-base text-foreground" classList={{"font-semibold":item().level<=1}}>{item().title}</Text>
          </View>
          <Text class="text-xs text-muted-foreground">{item().index+1}</Text>
        </Button>}
      </List>
    </If>
  </View>;
}
