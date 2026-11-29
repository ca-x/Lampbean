import { cleanup, effect, signal, Text, View } from "nsh";
import { api, action, connection, revision, status, working } from "./service";
import { tr } from "./strings";
import { Action, Choice, Field, Muted, Row } from "./ui";
import { collection } from "./Tools";
import type { Book } from "./model";
import type { Schemas } from "./generated-api";

export function shelfBooks(active:()=>string) {
  const rows=signal<Book[]>([]);
  effect(()=>{
    const id=active(), conn=connection(); revision();
    if (!id || !conn) return;
    let alive=true; cleanup(()=>{alive=false;});
    rows.set([]);
    void api<Book[]>("/collections/"+encodeURIComponent(id)+"/docs","GET",undefined,conn)
      .then(v=>{if(alive)rows.set(v);})
      .catch(e=>{if(alive)void action(async()=>{throw e;});});
  });
  return rows;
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
  const member=()=>docs().some(b=>b.id===p.bookId);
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
