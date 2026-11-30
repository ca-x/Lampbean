import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button, Select } from "nsh/base";
import { api, action, connection, revision, status, working } from "./service";
import { countBooks, tr } from "./strings";
import { Action, Choice, Field, menuEdge, menuSurface, Muted, phone, Row, touchLayout } from "./ui";
import { collection } from "./Tools";
import type { Book } from "./model";
import type { Schemas } from "./generated-api";

export function CategoryIndex(p:{categories:Schemas["Collection"][]; total:number; value:string; change:(value:string)=>void}) {
  const entries=computed(()=>[{id:"",name:tr("allCategories"),doc_count:p.total},...p.categories]);
  const current=()=>entries().find(c=>c.id===p.value) ?? entries()[0]!;
  const rowHeight=()=>touchLayout()?44:36;
  return <View class="flex-1 flex-row items-center gap-2" style={{minWidth:0}}>
    <Select testID="category-index" accessibilityLabel={tr("collections")} value={p.value}
      items={entries().map(c=>({value:c.id,title:c.name+" · "+c.doc_count}))}
      searchable={p.categories.length>6} searchPlaceholder={tr("searchCategories")} searchAccessibilityLabel={tr("searchCategories")}
      searchClass="border-b border-border bg-card px-3 text-foreground" searchStyle={{minHeight:44}}
      onChange={e=>{if(e.value!==null)p.change(e.value);}}
      style={{minWidth:0,flexShrink:1}} popupStyle={menuSurface(202)} popupStartingStyle={menuEdge()} popupEndingStyle={menuEdge()}
      itemStyle={{minHeight:rowHeight()}} itemClass="group justify-center rounded-md px-3 hover:bg-muted focus:bg-muted selected:bg-accent"
      empty={<View class="p-3"><Muted>{tr("noCategoryMatch")}</Muted></View>}
      renderItem={item=><View class="flex-row items-center gap-2">
        <Text class="flex-1 text-sm text-popover-foreground">{item.title}</Text>
        <Text accessible={false} class="text-accent-foreground opacity-0 group-selected:opacity-100">✓</Text>
      </View>}
      trigger={<View class="flex-row items-center gap-2 rounded-md bg-secondary px-2 focus-visible:ring-2 focus-visible:ring-ring" style={{minHeight:rowHeight()}}>
        <View accessible={false} class="border-y-2 border-ring" style={{width:12,height:9}}/>
        <Text class="text-sm font-medium text-secondary-foreground" style={{flexShrink:1,numberOfLines:1}}>{phone()?current().name:tr("collections")}</Text>
        <If when={phone()}><Text class="text-xs text-secondary-foreground">{current().doc_count}</Text></If>
        <Text accessible={false} class="text-xs text-muted-foreground">▾</Text>
      </View>}/>
    <If when={!phone()}><Scroll horizontal class="flex-1" contentClass="flex-row items-center gap-1"
      style={{height:rowHeight()+2}} scrollbar={false}>
      <Each of={entries()} key={c=>c.id}>{c=><Button selected={p.value===c().id} onPress={()=>p.change(c().id)}
        accessibilityLabel={c().name+" · "+countBooks(c().doc_count)}
        class="flex-row items-center gap-2 rounded-t-md px-3 border-b-2 focus-visible:ring-2 focus-visible:ring-ring"
        classList={{"bg-accent border-ring":p.value===c().id,"bg-card border-border hover:bg-muted":p.value!==c().id}}
        style={{minHeight:rowHeight(),maxWidth:210}}>
        <Text class="text-sm font-medium text-foreground" style={{flexShrink:1,numberOfLines:1}}>{c().name}</Text>
        <Text class="text-xs text-muted-foreground">{c().doc_count}</Text>
      </Button>}</Each>
    </Scroll></If>
  </View>;
}

export function shelfBooks(active:()=>string) {
  const rows=signal<Book[]>([]), loading=signal(false);
  effect(()=>{
    const id=active(), conn=connection(); revision();
    if (!id || !conn) { loading.set(false); return; }
    let alive=true; cleanup(()=>{alive=false;});
    rows.set([]); loading.set(true);
    void api<Book[]>("/collections/"+encodeURIComponent(id)+"/docs","GET",undefined,conn)
      .then(v=>{if(alive)rows.set(v);})
      .catch(e=>{if(alive)void action(async()=>{throw e;});})
      .finally(()=>{if(alive)loading.set(false);});
  });
  return {rows,loading};
}
export function ShelfEditor() {
  const shelves=collection("/collections"), id=signal(""), name=signal(""), confirm=signal(false);
  function select(v:string) {id.set(v); name.set(shelves.rows().find(c=>c.id===v)?.name || "");confirm.set(false);}
  function submit(remove=false) {
    return action(async()=>{
      const path="/collections"+(id()?"/"+encodeURIComponent(id()):"");
      await api(path,remove?"DELETE":id()?"PATCH":"POST",remove?undefined:{name:name().trim()});
      select("");revision.update(v=>v+1);status.set(tr("saved"));
    });
  }
  return <View class="gap-3">
    <Choice label={tr("collections")} value={id()} items={[{value:"",title:tr("newShelf")},...shelves.rows().map(c=>({value:c.id,title:c.name}))]} change={select}/>
    <Muted>{tr("shelfName")}</Muted><Field label={tr("shelfName")} value={name()} change={v=>name.set(v)}/>
    <Row><Action label={tr(id()?"save":"createShelf")} disabled={!name().trim()||working()} onPress={()=>void submit()}/>
      <If when={id()}><Action quiet label={tr("deleteShelf")} onPress={()=>confirm.set(true)}/></If></Row>
    <If when={confirm()}><Muted>{tr("deleteShelfHint")}</Muted><Row>
      <Action label={tr("deleteShelf")} primary onPress={()=>void submit(true)}/><Action label={tr("cancel")} onPress={()=>confirm.set(false)}/></Row></If>
  </View>;
}
export function Membership(p:{bookId:string;shelf:string}) {
  const shelves=collection("/collections"), picked=signal(p.shelf);
  const target=()=>shelves.rows().find(c=>c.id===picked())?.id || shelves.rows()[0]?.id || "";
  const docs=shelfBooks(target);
  const member=()=>docs.rows().some(b=>b.id===p.bookId);
  return <If when={shelves.rows().length}><View class="gap-2 border-t border-border pt-4">
    <Muted>{tr("collections")}</Muted><Choice label={tr("collections")} value={target()} items={shelves.rows().map(c=>({value:c.id,title:c.name}))} change={v=>picked.set(v)}/>
    <Row><Action disabled={working()} label={tr(member()?"removeFromShelf":"addToShelf")} onPress={()=>void action(async()=>{
      await api("/collections/"+encodeURIComponent(target())+"/docs/"+encodeURIComponent(p.bookId),member()?"DELETE":"PUT");
      revision.update(v=>v+1);status.set(tr("saved"));
    })}/></Row>
  </View></If>;
}

export function AddBooksToCategory(p:{categories:Schemas["Collection"][]; bookIds:string[]; onAdded:()=>void}) {
  const picked=signal("");
  const target=()=>p.categories.find(c=>c.id===picked()) ?? p.categories[0];
  async function add() {
    const category=target(), conn=connection(), ids=p.bookIds;
    if (!conn || !category || !ids.length || ids.length>256) return;
    await action(async()=>{
      const body:Schemas["BookSelection"]={doc_ids:ids};
      await api("/collections/"+encodeURIComponent(category.id)+"/docs","POST",body,conn);
      if (conn!==connection()) return;
      revision.update(n=>n+1);
      status.set(tr("categoryAdded",{n:ids.length,category:category.name}));
      p.onAdded();
    });
  }
  return <View class="gap-3">
    <Muted>{tr("selection",{n:p.bookIds.length})}</Muted>
    <Choice label={tr("collections")} value={target()?.id ?? ""} items={p.categories.map(c=>({value:c.id,title:c.name}))} change={v=>picked.set(v)}/>
    <If when={p.bookIds.length>256}><Muted>{tr("categoryLimit")}</Muted></If>
    <Row><Action primary id="confirm-add-category" label={tr("addToShelf")}
      disabled={working()||!target()||!p.bookIds.length||p.bookIds.length>256} onPress={()=>void add()}/></Row>
  </View>;
}
