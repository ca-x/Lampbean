import { batch, cleanup, Clipboard, computed, effect, List, Scroll, signal, Text, View, type JSX, type ViewRef } from "nsh";
import { locationIndex } from "./model";
import { Button } from "nsh/base";
import type { Appearance, Locale, Note } from "./model";
import * as s from "./service";
import { language, tr, type Word } from "./strings";
import { Action, Choice, Empty, Field, Glyph, Heading, inset, Mark, Muted, phone, Row } from "./ui";

import { ShelfEditor } from "./Collections";
import { collection, Devices, Fonts, Jobs } from "./Tools";

function Pane(p:{children:JSX.Element}) {
  return <Scroll class="flex-1"><View class="gap-5 pb-8" style={{paddingHorizontal:inset(),maxWidth:860}}>{p.children}</View></Scroll>;
}
function Group(p:{title:string;children:JSX.Element}) {
  return <View class="gap-3 border-t border-border pt-4"><Heading small>{p.title}</Heading>{p.children}</View>;
}
function Labeled(p:{label:string;value:string;change:(v:string)=>void; password?:boolean;placeholder?:string;submit?:()=>void}) {
  return <View class="gap-1"><Text class="text-sm font-medium text-foreground">{p.label}</Text>
    <Field label={p.label} value={p.value} change={p.change} password={p.password} placeholder={p.placeholder} submit={p.submit}/></View>;
}
function Language() {
  return <Choice label={tr("language")} value={s.langPref()} change={v=>s.chooseLanguage(v as Locale)}
    items={[{value:"system",title:tr("system")},{value:"zh-CN",title:"简体中文"},{value:"en",title:"English"}]}/>;
}
function ConnectionForm() {
  const address=signal(s.mode()==="remote"?s.origin():"");
  return <View class="gap-3" style={{maxWidth:520}}>
    <Labeled label={tr("serverAddress")} value={address()} placeholder="https://…" change={v=>address.set(v)} submit={()=>void s.inspectServer(address())}/>
    <Row><Action label={tr("connect")} onPress={()=>void s.inspectServer(address())} disabled={!address().trim()||s.loading()}/></Row>
  </View>;
}
export function SignIn() {
  const name=signal(""), password=signal("");
  const doLogin=()=>void s.authenticate(name(),password());
  return <Scroll class="flex-1"><View class="gap-5 self-center" style={{width:"100%",maxWidth:480,padding:inset(),paddingTop:phone()?32:56}}>
    <View class="flex-row items-center gap-3"><Mark size={phone()?46:54}/><Heading>{tr("appName")}</Heading></View>
    <If when={s.ready()} else={<Muted>{tr("connecting")}</Muted>}>
      <If when={s.origin() && !s.serverLocal()}>
        <View class="gap-4 rounded-xl border border-border bg-card p-5">
        <Muted>{tr(s.initialAdmin()?"firstAccount":"loginHint")}</Muted>
        <Labeled label={tr("name")} value={name()} change={v=>name.set(v)}/>
        <Labeled label={tr("password")} password value={password()} change={v=>password.set(v)} submit={doLogin}/>
        <Action primary label={tr(s.initialAdmin()?"register":"signIn")} onPress={doLogin} disabled={s.working()}/>
        </View>
      </If>
      <If when={s.native()}>
        <Group title={tr("connection")}><Action label={tr("goLocal")} onPress={()=>void s.openLocal()} disabled={s.loading()}/>
          <ConnectionForm/></Group>
      </If>
      <If when={!s.native() && (!s.origin() || s.serverLocal() || s.error())}>
        <If when={s.serverLocal()}><Muted>{tr("bootstrapHint")}</Muted></If>
        <Action label={tr("retry")} onPress={()=>void s.retryWeb()}/>
      </If>
    </If>
    <Row><Muted>{tr("language")}</Muted><Language/></Row>
  </View></Scroll>;
}
export function Notebook() {
  const {rows,loading}=collection("/annotations");
  const query=signal(""), filter=signal("all"), editing=signal<Note|null>(null), draft=signal("");
  const visible=computed(()=>{
    const q=query().trim().toLocaleLowerCase();
    return rows().filter(n=>(filter()==="all"||n.type===filter()) && [n.quote,n.note,...n.tags,bookTitle(n.doc_id)].some(v=>v.toLocaleLowerCase().includes(q)));
  });
  function bookTitle(id:string){return s.books().find(b=>b.id===id)?.title || id;}
  function saveNote(n:Note) {
    return s.action(async()=>{
      await s.api("/docs/"+encodeURIComponent(n.doc_id)+"/annotations/"+encodeURIComponent(n.id),"PATCH",{note:draft()});
      editing.set(null); s.revision.update(v=>v+1); s.status.set(tr("saved"));
    });
  }
  function copy(json:boolean) {
    return s.action(async()=>{
      const output=json?JSON.stringify(visible(),null,2):visible().map(n=>"## "+bookTitle(n.doc_id)+"\n\n"+(n.quote?"> "+n.quote.replace(/\n/g,"\n> ")+"\n\n":"")+n.note).join("\n\n");
      await Clipboard.writeText(output); s.status.set(tr("copied"));
    });
  }
  return <View class="flex-1">
    <View class="gap-3 pb-3" style={{paddingHorizontal:inset()}}>
      <Heading>{tr("notes")}</Heading>
      <Field label={tr("findNote")} value={query()} change={v=>query.set(v)}/>
      <Row><Choice label={tr("notes")} value={filter()} items={["all","note","highlight","bookmark"].map(v=>({value:v,title:tr(v as Word)}))} change={v=>filter.set(v)}/>
        <Action quiet label={tr("copyNotes")} onPress={()=>void copy(false)} disabled={!visible().length}/>
        <Action quiet label={tr("copyJson")} onPress={()=>void copy(true)} disabled={!visible().length}/></Row>
    </View>
    <If when={editing()} else={<List class="flex-1" each={visible()} keyExtractor={n=>n.id} estimatedItemSize={145}
      contentStyle={{paddingLeft:inset(),paddingRight:inset(),paddingBottom:20}}
      empty={<Empty title={loading()?tr("loading"):query()||filter()!=="all"?tr("noResultsNotes"):tr("noNotes")} hint={loading()?"":tr("notesHint")}/>}>
      {(n)=><View class="gap-2 border-b border-border py-4">
        <Text class="font-semibold text-foreground">{bookTitle(n().doc_id)}</Text>
        <If when={n().quote}><View class="border-l-2 border-ring pl-3"><Text class="text-base text-foreground">{n().quote}</Text></View></If>
        <If when={n().note}><Text class="text-base text-foreground">{n().note}</Text></If>
        <Muted>{tr(n().type)} · {tr(n().locator_start.kind==="fixed"?"page":"section",{n:1+locationIndex(n().locator_start)})} {n().tags.join(" · ")}</Muted>
        <Row><Action label={tr("original")} onPress={()=>s.openBook(n().doc_id,bookTitle(n().doc_id),n().locator_start)}/>
          <Action quiet label={tr("editNote")} onPress={()=>{draft.set(n().note);editing.set(n());}}/></Row>
      </View>}
    </List>}>{n=><View class="gap-3" style={{paddingHorizontal:inset()}}>
      <Muted>{n().quote}</Muted><Labeled label={tr("editNote")} value={draft()} change={v=>draft.set(v)}/>
      <Row><Action label={tr("save")} primary disabled={s.working()} onPress={()=>void saveNote(n())}/><Action label={tr("cancel")} onPress={()=>editing.set(null)}/></Row>
    </View>}</If>
  </View>;
}
function dayKeys(count:number,tz:string) {
  const parts=new Intl.DateTimeFormat("en",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const part=(key:string)=>Number(parts.find(p=>p.type===key)?.value);
  const today=Date.UTC(part("year"),part("month")-1,part("day"));
  return Array.from({length:count},(_,i)=>new Date(today-(count-1-i)*86400000).toISOString().slice(0,10));
}
export function Statistics() {
  const days=collection("/stats/daily"), books=collection("/stats/books"), period=signal(7);
  const series=computed(()=>{
    const byDay=new Map(days.rows().map(v=>[v.day,v.seconds]));
    return dayKeys(period(),s.connection()?.user.tz || "UTC").map(day=>({day,seconds:byDay.get(day)||0}));
  });
  const minutes=(sec:number)=>tr("minutes",{n:Math.round(sec/60)});
  const peak=computed(()=>Math.max(1,...series().map(d=>d.seconds)));
  return <Pane><Heading>{tr("stats")}</Heading>
    <Row><Action label={tr("week")} selected={period()===7} onPress={()=>period.set(7)}/><Action label={tr("month")} selected={period()===30} onPress={()=>period.set(30)}/></Row>
    <View class="bg-card border border-border rounded-lg p-4 gap-4">
      <Row><View class="flex-1 gap-1"><Muted>{tr("today")}</Muted><Heading small>{minutes(series().at(-1)?.seconds ?? 0)}</Heading></View>
        <View class="flex-1 gap-1"><Muted>{tr("total")}</Muted><Heading small>{minutes(series().reduce((sum,v)=>sum+v.seconds,0))}</Heading></View></Row>
      <View class="flex-row items-end gap-1 border-b border-border" style={{height:94}}>
        <Each of={series()} key={d=>d.day}>{d=><View class="flex-1 bg-ring rounded-t-sm"
          accessibilityLabel={d().day+" · "+minutes(d().seconds)} tooltip={d().day+" · "+minutes(d().seconds)}
          style={{height:Math.max(2,90*d().seconds/peak()),opacity:d().seconds?1:0.25}}/>}</Each>
      </View>
      <View class="flex-row justify-between"><Muted>{series()[0]?.day}</Muted><Muted>{series().at(-1)?.day}</Muted></View>
    </View>
    <Group title={tr("byBook")}>
      <If when={books.rows().length} else={<Empty title={tr(books.loading()?"loading":"noActivity")} hint={books.loading()?"":tr("timeHint")}/>}>
        <Each of={books.rows()} key={b=>b.doc_id}>{b=><Button onPress={()=>s.openBook(b().doc_id,b().title)} class="flex-row justify-between items-center gap-3 py-3 border-b border-border focus-visible:ring-2 focus-visible:ring-ring">
          <Text class="flex-1 font-medium text-foreground">{b().title}</Text><Muted>{minutes(b().seconds)}</Muted>
        </Button>}</Each>
      </If>
    </Group>
  </Pane>;
}
export function Transfer() {
  return <Pane><Heading>{tr("transfer")}</Heading><View class="gap-3 bg-card border border-border rounded-lg p-5">
    <Glyph name="transfer" size={52}/><Heading small>{tr("transferTitle")}</Heading><Muted>{tr("transferHint")}</Muted>
    <If when={s.serverLocal()}><Muted>{tr("transferLocal")}</Muted></If>
    <Row><Action primary label={tr("openTransfer")} onPress={()=>s.smallPage("transfer")}/><Action label={tr("importFiles")} onPress={()=>void s.importFiles()}/></Row>
  </View></Pane>;
}
function Accounts() {
  const accounts=collection("/users"), name=signal(""), password=signal("");
  const submit=()=>s.action(async()=>{
    await s.api("/users","POST",{name:name().trim(),password:password(),role:"member"});
    batch(()=>{name.set("");password.set("");s.revision.update(v=>v+1);s.status.set(tr("accountCreated"));});
  });
  return <View class="gap-3">
    <Each of={accounts.rows()} key={u=>u.id}>{u=><View class="flex-row items-center justify-between border-b border-border py-2">
      <Text class="text-foreground">{u().name}</Text><Muted>{tr(u().role==="admin"?"admin":"member")}</Muted></View>}</Each>
    <Labeled label={tr("name")} value={name()} change={v=>name.set(v)}/><Labeled label={tr("password")} password value={password()} change={v=>password.set(v)}/>
    <Row><Action label={tr("newAccount")} disabled={!name().trim()||!password()||s.working()} onPress={()=>void submit()}/></Row>
  </View>;
}
function Trash() {
  const items=collection("/trash");
  return <View class="gap-2"><If when={!items.rows().length}><Muted>{tr(items.loading()?"loading":"emptyTrash")}</Muted></If>
    <Each of={items.rows()} key={b=>b.id}>{b=><View class="flex-row gap-3 items-center">
      <Text class="flex-1 text-foreground">{b().title}</Text><Action label={tr("restore")} disabled={s.working()} onPress={()=>void s.action(async()=>{
        await s.api("/trash/"+encodeURIComponent(b().id)+"/restore","POST");await s.refresh();s.status.set(tr("saved"));
      })}/></View>}</Each></View>;
}
export function Settings() {
  const editServer=signal(false), showUsers=signal(false), showTrash=signal(false);
  const tool=signal<"collections"|"fonts"|"ocr"|"devices"|null>(null);
  const connectionPanel=signal<ViewRef|null>(null);
  effect(()=>{
    const panel=connectionPanel();
    if(s.connectionRequested() && panel) {
      panel.focus();
      panel.reveal({vertical:"start",animated:false});
      s.connectionRequested.set(false);
    }
  });
  return <Pane><Heading>{tr("settings")}</Heading>
    <Group title={tr("prefs")}>
      <View class="flex-row items-center justify-between gap-3"><Muted>{tr("language")}</Muted><Language/></View>
      <View class="flex-row items-center justify-between gap-3"><Muted>{tr("appearance")}</Muted>
        <Choice label={tr("appearance")} value={s.colorPref()} change={v=>s.chooseColor(v as Appearance)} items={["system","light","dark"].map(v=>({value:v,title:tr(v as Word)}))}/></View>
    </Group>
    <View testID="library-connection" ref={v=>connectionPanel.set(v)} focusable accessibilityLabel={tr("connection")}
      class="gap-3 rounded-xl border border-border bg-card p-4 focus-visible:ring-2 focus-visible:ring-ring">
      <Heading small>{tr("connection")}</Heading>
      <Text class="font-medium text-foreground">{tr(s.deviceLibrary()?"local":"remote")}</Text>
      <If when={s.deviceLibrary()}><Muted>{tr("localHint")}</Muted></If>
      <If when={s.mode()!=="local" && !editServer()}><Text style={{userSelect:"text"}} class="text-sm text-foreground">{s.origin()}</Text></If>
      <If when={!s.native()}><Muted>{tr("webConnectionHint")}</Muted></If>
      <If when={s.native()}><Row><Action label={tr("tryServer")} selected={editServer()} onPress={()=>editServer.update(v=>!v)}/>
        <If when={s.mode()!=="local"}><Action label={tr("goLocal")} onPress={()=>void s.openLocal()}/></If></Row>
        <If when={editServer()}><ConnectionForm/></If>
      </If>
    </View>
    <Group title={tr("account")}><Text class="text-foreground">{s.connection()?.user.name} · {tr(s.connection()?.user.role==="admin"?"admin":"member")}</Text>
      <If when={!s.serverLocal()}><Row><If when={s.connection()?.user.role==="admin"}><Action label={tr("accounts")} selected={showUsers()} onPress={()=>showUsers.update(v=>!v)}/></If>
        <Action label={tr("signOut")} onPress={()=>void s.signOut()}/></Row></If>
      <If when={showUsers()}><Accounts/></If>
    </Group>
    <Group title={tr("manage")}>
      <Row><Each of={["collections","fonts","ocr","devices"] as const}>{k=><Action label={tr(k())} selected={tool()===k()}
        onPress={()=>tool.set(tool()===k()?null:k())}/>}</Each></Row>
      <If when={tool()==="collections"}><ShelfEditor/></If>
      <If when={tool()==="fonts"}><Fonts/></If><If when={tool()==="ocr"}><Jobs/></If><If when={tool()==="devices"}><Devices/></If>
      <Row><Action label={tr("sync")} onPress={()=>void s.refresh()} disabled={s.loading()}/>
      <Action label={tr("samples")} onPress={()=>void s.samples()} disabled={s.working()}/>
      <Action label={tr("importPage")} onPress={()=>s.smallPage("import")}/><Action label={tr("trash")} selected={showTrash()} onPress={()=>showTrash.update(v=>!v)}/></Row>
      <If when={s.refreshed()}><Muted>{tr("syncAt",{time:new Intl.DateTimeFormat(language(),{hour:"2-digit",minute:"2-digit"}).format(new Date(s.refreshed()))})}</Muted></If>
      <If when={showTrash()}><Trash/></If>
    </Group>
  </Pane>;
}
