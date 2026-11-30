import { Clipboard, computed, List, Scroll, signal, Text, token, View } from "nsh";
import { Button, Input } from "nsh/base";
import { locationIndex, type Note } from "./model";
import type { Schemas } from "./generated-api";
import * as s from "./service";
import { tr, type Word } from "./strings";
import { collection } from "./Tools";
import { Action, Choice, Empty, Field, Heading, inset, Muted, phone, Row } from "./ui";

const inks={yellow:"#eed58c",green:"#b4d5b2",blue:"#b1cee2",rose:"#e6bbc2"} as const;
const palette=Object.keys(inks) as (keyof typeof inks)[];
function known(value:string):value is keyof typeof inks {return Object.hasOwn(inks,value);}
function paint(value:string) {return known(value)?inks[value]:token("input");}
function colorName(value:string) {return tr(known(value)?value:"customColor");}
function Swatch(p:{value:string;checked?:boolean}) {
  return <View accessible={false} class="items-center justify-center rounded-full border border-input"
    style={{width:18,height:18,backgroundColor:paint(p.value)}}>
    <If when={p.checked}><Text class="font-semibold" style={{fontSize:12,color:"#25303b"}}>✓</Text></If>
  </View>;
}
function Quote(p:{text:string;color:string}) {
  return <View class="rounded-sm bg-muted px-3 py-2" style={{borderLeftWidth:4,borderLeftColor:paint(p.color)}}>
    <Text class="text-base text-foreground" style={{userSelect:"text"}}>{p.text}</Text>
  </View>;
}

export function Notebook() {
  const {rows,loading}=collection("/annotations");
  const query=signal(""), filter=signal("all"), editing=signal<Note|null>(null), draft=signal(""), ink=signal("");
  const bookTitle=(id:string)=>s.books().find(b=>b.id===id)?.title || id;
  const legacy=computed(()=>rows().every(n=>!Object.hasOwn(n,"author_id")));
  function editable(n:Note) {
    const owner=s.connection()?.user.id;
    return !!owner && !s.offline() && (n.author_id===owner || (legacy() && !Object.hasOwn(n,"author_id")));
  }
  const visible=computed(()=>{
    const q=query().trim().toLocaleLowerCase();
    return rows().filter(n=>(filter()==="all"||n.type===filter()) && [n.quote,n.note,...n.tags,bookTitle(n.doc_id)].some(v=>v.toLocaleLowerCase().includes(q)));
  });
  function edit(n:Note) {
    if(!editable(n))return;
    draft.set(n.note);ink.set(n.color || "yellow");editing.set(n);
  }
  function save(n:Note) {
    const conn=s.connection();
    if(!conn || !editable(n))return;
    return s.action(async()=>{
      const patch:Schemas["AnnotationPatch"]={note:draft(),base_seq:n.seq};
      if(n.type!=="bookmark" && ink()!==(n.color || "yellow"))patch.color=ink();
      const updated=await s.api<Note>("/docs/"+encodeURIComponent(n.doc_id)+"/annotations/"+encodeURIComponent(n.id),"PATCH",patch,conn);
      if(conn!==s.connection())return;
      editing.set(null);s.revision.update(v=>v+1);s.status.set(tr(updated.conflict_of?"conflict":"saved"));
    });
  }
  function copy(json:boolean) {
    return s.action(async()=>{
      const output=json?JSON.stringify(visible(),null,2):visible().map(n=>"## "+bookTitle(n.doc_id)+"\n\n"+(n.quote?"> "+n.quote.replace(/\n/g,"\n> ")+"\n\n":"")+n.note).join("\n\n");
      await Clipboard.writeText(output);s.status.set(tr("copied"));
    });
  }
  return <If when={!s.offline()} else={<Empty title={tr("notes")} hint={tr("offlineNotes")}/>}>
    <If when={editing()} else={<View class="flex-1">
      <View class="gap-2 pb-3" style={{paddingHorizontal:inset()}}>
        <Heading>{tr("notes")}</Heading>
        <Field label={tr("findNote")} value={query()} change={v=>query.set(v)}/>
        <Row><Choice label={tr("notes")} value={filter()} items={["all","note","highlight","bookmark"].map(v=>({value:v,title:tr(v as Word)}))} change={v=>filter.set(v)}/>
          <Action quiet label={tr("copyNotes")} onPress={()=>void copy(false)} disabled={!visible().length}/>
          <Action quiet label={tr("copyJson")} onPress={()=>void copy(true)} disabled={!visible().length}/></Row>
      </View>
      <List class="flex-1" each={visible()} keyExtractor={n=>JSON.stringify([n.doc_id,n.author_id,n.id])} estimatedItemSize={190}
        contentStyle={{paddingLeft:inset(),paddingRight:inset(),paddingBottom:20}}
        empty={<Empty title={loading()?tr("loading"):query()||filter()!=="all"?tr("noResultsNotes"):tr("noNotes")} hint={loading()?"":tr("notesHint")}/>}>
        {n=><View class="gap-2 rounded-lg border border-border bg-card p-3 mb-2">
          <Text class="font-semibold text-foreground">{bookTitle(n().doc_id)}</Text>
          <View class="flex-row items-center flex-wrap gap-2">
            <If when={n().type!=="bookmark"}><Swatch value={n().color}/><Muted>{colorName(n().color)}</Muted></If>
            <Muted>{tr(n().type)} · {tr(n().locator_start.kind==="fixed"?"page":"section",{n:1+locationIndex(n().locator_start)})}</Muted>
          </View>
          <If when={n().quote}><Text class="text-base text-foreground" style={{userSelect:"text"}}>{n().quote}</Text></If>
          <If when={n().note}><Text class="text-base text-foreground" style={{userSelect:"text"}}>{n().note}</Text></If>
          <If when={n().tags.length}><Muted>{n().tags.map(tag=>"#"+tag).join("  ")}</Muted></If>
          <If when={n().conflict_of}><Muted>{tr("conflict")}</Muted></If>
          <Row><Action label={tr("original")} onPress={()=>s.openBook(n().doc_id,bookTitle(n().doc_id),n().locator_start)}/>
            <Action id={"export-note-card-"+n().id} label={tr("exportNoteCard")} onPress={()=>s.openNoteCards(n().id)}/>
            <If when={editable(n())}><Action quiet label={tr("editNote")} onPress={()=>edit(n())}/></If></Row>
        </View>}
      </List>
    </View>}>{n=><Scroll class="flex-1"><View class="gap-4 pb-6" style={{paddingHorizontal:inset(),maxWidth:740}}>
      <Heading>{tr("editNote")}</Heading><Muted>{bookTitle(n().doc_id)}</Muted>
      <If when={n().quote}><Quote text={n().quote} color={ink()}/></If>
      <Input testID="note-draft" multiline autoFocus={!phone()} accessibilityLabel={tr("editNote")} value={draft()}
        onChange={e=>draft.set(e.value)} maxLength={16000} placeholder={tr("editNote")}
        class="rounded-lg border border-border bg-card p-3 text-base text-foreground focus:border-ring" style={{minHeight:100}}/>
      <If when={n().type!=="bookmark"}><View class="gap-2">
        <Text class="font-medium text-foreground">{tr("color")} · {colorName(ink())}</Text>
        <Row><Each of={palette}>{v=><Button selected={v()===ink()} accessibilityLabel={tr(v())} onPress={()=>ink.set(v())}
          class="flex-row items-center gap-2 rounded-md border px-2 focus-visible:ring-2 focus-visible:ring-ring"
          classList={{"bg-accent border-ring":v()===ink(),"bg-card border-border hover:bg-muted":v()!==ink()}} style={{minHeight:44}}>
          <Swatch value={v()} checked={v()===ink()}/><Text class="text-sm text-foreground">{tr(v())}</Text>
        </Button>}</Each></Row>
      </View></If>
      <Row><Action label={tr("save")} primary disabled={s.working() || !editable(n())} onPress={()=>void save(n())}/>
        <Action label={tr("cancel")} onPress={()=>editing.set(null)}/></Row>
    </View></Scroll>}</If>
  </If>;
}
