import { batch, cleanup, computed, effect, Scroll, signal, Text, View, WebView, type JSX, type ViewRef } from "nsh";
import { serverOrigin, resolveShelfBackboard } from "./model";
import { Button } from "nsh/base";
import { eink } from "./display";
import type { Appearance, Locale } from "./model";
import * as s from "./service";
import { language, tr, type Word } from "./strings";
import { Action, Choice, Empty, Field, Glyph, Heading, inset, Mark, Muted, phone, Row, touchLayout } from "./ui";

import { ShelfEditor } from "./Collections";
import { collection, Devices, Fonts, Jobs } from "./Tools";
import { About, Trash } from "./SettingsLibrary";
import { TimeZoneChoice } from "./TimeZone";
import { ShelfDepthChoice, StyleChoice } from "./BookShelf";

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
  const camera=signal(false), scanning=signal(false);
  const host=s.native();
  let mounted=true;
  cleanup(()=>{mounted=false;});
  void host?.cameraAvailable?.().then(value=>{if(mounted)camera.set(value);}).catch(()=>{});
  async function scan(useCamera:boolean) {
    if (!host?.scanOrigin || scanning()) return;
    scanning.set(true);
    try {
      const result=await host.scanOrigin(useCamera);
      if (!mounted || result===null) return;
      const base=serverOrigin(result);
      if (!base) throw new Error(tr("badOrigin"));
      address.set(base);s.error.set("");
    } catch(e) {
      if(mounted)s.report((e as {code?:string})?.code==="EACCES"?new Error(tr("cameraDenied")):e);
    } finally {if(mounted)scanning.set(false);}
  }
  return <View class="gap-3" style={{maxWidth:520}}>
    <Labeled label={tr("serverAddress")} value={address()} placeholder="https://…" change={v=>address.set(v)} submit={()=>void s.inspectServer(address())}/>
    <Row><Action primary label={tr("connect")} onPress={()=>void s.inspectServer(address())} disabled={!address().trim()||s.loading()||scanning()}/>
      <If when={camera()}><Action label={tr("scanCamera")} onPress={()=>void scan(true)} disabled={scanning()}/></If>
      <If when={host?.scanOrigin}><Action label={tr("scanImage")} onPress={()=>void scan(false)} disabled={scanning()}/></If>
    </Row>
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
function dayKeys(count:number,tz:string) {
  const parts=new Intl.DateTimeFormat("en",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const part=(key:string)=>Number(parts.find(p=>p.type===key)?.value);
  const today=Date.UTC(part("year"),part("month")-1,part("day"));
  return Array.from({length:count},(_,i)=>new Date(today-(count-1-i)*86400000).toISOString().slice(0,10));
}
function NativeReadingPlan(p:{settings?:boolean}) {
  const info=signal<s.GetResult<"/plugins/reading-plan">|null>(null);
  effect(()=>{
    const owner=s.connection(), offline=s.offline();
    s.revision();
    info.set(null);
    if (!owner || offline) return;
    let current=true;
    cleanup(()=>{current=false;});
    void s.get("/plugins/reading-plan",owner).then(value=>{
      if (current && owner===s.connection()) info.set(value);
    }).catch(e=>{
      if (current && owner===s.connection() && !(e instanceof s.ApiError && e.statusCode===404)) s.report(e);
    });
  });
  const open=()=>void s.openPage("/settings#reading-plan",tr("readingPlan"));
  const plan=()=>info()?.plan;
  if (p.settings) return <If when={s.offline() || !!info()}><Action id="reading-plan-settings" label={tr("readingPlan")} disabled={s.offline()} onPress={open}/></If>;
  return <If when={info()?.enabled}><Group title={tr("readingPlan")}>
    <If when={plan()}><View class="gap-2">
      <Text class="font-medium text-foreground">{plan()?.name}</Text>
      <Muted>{tr("planMinutes",{read:Math.floor((plan()?.today_seconds??0)/60),target:plan()?.minutes??0})}</Muted>
    </View></If>
    <Action id="stats-reading-plan" label={tr("manageReadingPlan")} onPress={open}/>
  </Group></If>;
}

export function Statistics() {
  const days=collection("/stats/daily"), books=collection("/stats/books"), period=signal(7), detail=signal(false);
  const series=computed(()=>{
    const byDay=new Map(days.rows().map(v=>[v.day,v.seconds]));
    return dayKeys(period(),s.connection()?.user.tz || "UTC").map(day=>({day,seconds:byDay.get(day)||0}));
  });
  const minutes=(sec:number)=>tr("minutes",{n:Math.round(sec/60)});
  const peak=computed(()=>Math.max(1,...series().map(d=>d.seconds)));
  const active=computed(()=>series().filter(d=>d.seconds>0).reverse());
  return <If when={!s.offline()} else={<Empty title={tr("stats")} hint={tr("offlineStats")}/>}><Pane><Heading>{tr("stats")}</Heading>
    <Row><Action label={tr("week")} selected={period()===7} onPress={()=>period.set(7)}/><Action label={tr("month")} selected={period()===30} onPress={()=>period.set(30)}/>
      <Muted>{s.connection()?.user.tz || "UTC"}</Muted></Row>
    <View class="bg-card border border-border rounded-lg p-4 gap-4">
      <Row><View class="flex-1 gap-1"><Muted>{tr("today")}</Muted><Heading small>{minutes(series().at(-1)?.seconds ?? 0)}</Heading></View>
        <View class="flex-1 gap-1"><Muted>{tr("total")}</Muted><Heading small>{minutes(series().reduce((sum,v)=>sum+v.seconds,0))}</Heading></View>
        <View class="flex-1 gap-1"><Muted>{tr("activeDays")}</Muted><Heading small>{tr(active().length===1?"oneDay":"readingDays",{n:active().length})}</Heading></View></Row>
      <View class="flex-row items-end gap-1 border-b border-border" style={{height:94}}>
        <Each of={series()} key={d=>d.day}>{d=><View class="flex-1 bg-ring rounded-t-sm"
          accessibilityLabel={d().day+" · "+minutes(d().seconds)} tooltip={d().day+" · "+minutes(d().seconds)}
          style={{height:Math.max(2,90*d().seconds/peak()),opacity:d().seconds?1:0.25}}/>}</Each>
      </View>
      <View class="flex-row justify-between"><Muted>{series()[0]?.day}</Muted><Muted>{series().at(-1)?.day}</Muted></View>
      <If when={active().length}><Row><Action label={tr("dailyBreakdown")} selected={detail()} onPress={()=>detail.update(v=>!v)}/></Row>
        <If when={detail()}><Each of={active()} key={d=>d.day}>{d=><View class="flex-row justify-between border-t border-border pt-2">
          <Muted>{d().day}</Muted><Text class="text-sm font-medium text-foreground">{minutes(d().seconds)}</Text></View>}</Each></If>
      </If>
    </View>
    <NativeReadingPlan/>
    <Group title={tr("byBook")+" · "+tr("allTime")}>
      <If when={books.rows().length} else={<Empty title={tr(books.loading()?"loading":"noActivity")} hint={books.loading()?"":tr("timeHint")}/>}>
        <Each of={books.rows()} key={b=>b.doc_id}>{b=><Button onPress={()=>s.openBook(b().doc_id,b().title)} class="flex-row justify-between items-center gap-3 py-3 border-b border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" style={{minHeight:touchLayout()?44:36}}>
          <Text class="flex-1 font-medium text-foreground">{b().title}</Text><Muted>{minutes(b().seconds)}</Muted>
        </Button>}</Each>
      </If>
    </Group>
  </Pane></If>;
}
export function Transfer() {
  const url=signal<string|null>(null), loading=signal(false);
  let active=true;
  cleanup(()=>{active=false;});
  async function open() {
    if (loading()) return;
    loading.set(true);
    try {
      const target=await s.inlineTransferURL();
      if (!active) return;
      if (target) url.set(target);
      else await s.smallPage("transfer");
    } catch (error) { if (active) s.report(error); }
    finally { if (active) loading.set(false); }
  }

  return <If when={url()} else={<Pane><Heading>{tr("transfer")}</Heading><View class="gap-3 bg-card border border-border rounded-lg p-5">
    <Glyph name="transfer" size={52}/><Heading small>{tr("transferTitle")}</Heading><Muted>{tr("transferHint")}</Muted>
    <If when={s.serverLocal()}><Muted>{tr("transferLocal")}</Muted></If>
    <Row><Action primary label={tr("openTransfer")} disabled={s.offline()||loading()} onPress={()=>void open()}/><Action label={tr("importFiles")} disabled={s.offline()} onPress={()=>void s.importFiles()}/></Row>
  </View></Pane>}>
    {target=><View class="flex-1 gap-3" style={{paddingHorizontal:inset()}}>
      <Row><View class="flex-1"><Heading>{tr("transfer")}</Heading></View>
        <Action quiet label={tr("importFiles")} disabled={s.offline()} onPress={()=>void s.importFiles()}/>
        <Action quiet label={tr("browser")} onPress={()=>void s.openPage("/transfer?lang="+language(),tr("transfer"),true)}/>
      </Row>
      <WebView class="flex-1" allowOrigin={new URL(target()).origin} src={target()} onError={()=>{
        url.set(null);s.report(new Error(tr("viewError")));
      }}/>
    </View>}
  </If>;
}
function Accounts() {
  const accounts=collection("/users"), name=signal(""), password=signal("");
  const submit=()=>s.action(async()=>{
    await s.api("/users","POST",{name:name().trim(),password:password(),role:"member"});
    batch(()=>{name.set("");password.set("");s.revision.update(v=>v+1);s.status.set(tr("accountCreated"));});
  });
  return <View class="gap-3">
    <If when={accounts.loading()}><Muted>{tr("loading")}</Muted></If>
    <Each of={accounts.rows()} key={u=>u.id}>{u=><View class="flex-row items-center gap-3 border-b border-border py-2">
      <Text class="flex-1 font-medium text-foreground">{u().name}</Text>
      <If when={u().disabled}><Muted>{tr("disabledAccount")}</Muted></If>
      <Muted>{tr(u().role==="admin"?"admin":"member")}</Muted></View>}</Each>
    <Heading small>{tr("newAccount")}</Heading>
    <Labeled label={tr("name")} value={name()} change={v=>name.set(v)}/><Labeled label={tr("password")} password value={password()} change={v=>password.set(v)}/>
    <Row><Action label={tr("newAccount")} disabled={!name().trim()||!password()||s.working()} onPress={()=>void submit()}/></Row>
  </View>;
}
type SettingsTab = "general" | "manage" | "connection" | "accounts" | "about";
export function Settings() {
  const current=signal<SettingsTab>(s.connectionRequested()?"connection":"general");
  const editServer=signal(false), fonts=signal(false), devices=signal(false);
  const tool=signal<"collections"|"ocr"|"trash">("collections");
  const connectionPanel=signal<ViewRef|null>(null);
  const admin=()=>!s.serverLocal() && s.connection()?.user.role==="admin" && !s.offline();
  const tabs=computed<SettingsTab[]>(()=>admin()?["general","manage","connection","accounts","about"]:["general","manage","connection","about"]);
  effect(()=>{
    if (!s.connectionRequested()) return;
    current.set("connection");
    const panel=connectionPanel();
    if (panel) {panel.focus();panel.reveal({vertical:"start",animated:false});s.connectionRequested.set(false);}
  });
  return <Pane><View class="flex-row items-center justify-between gap-3">
      <Heading>{tr("settings")}</Heading>
      <Action id="settings-mcp" label={tr("mcp")} disabled={s.offline()} onPress={()=>void s.openPage("/settings#mcp",tr("mcp"))}/>
    </View>
    <Scroll horizontal scrollbar={false} contentClass="flex-row items-center gap-1" style={{height:46}}>
      <View class="flex-row items-center gap-1" role="tablist" accessibilityLabel={tr("settings")}>
        <Each of={tabs()}>{k=><Button role="tab" selected={current()===k()} testID={"settings-"+k()}
          accessibilityLabel={tr(k())} onPress={()=>current.set(k())}
          class="justify-center rounded-t-md border-b-2 px-3 focus-visible:ring-2 focus-visible:ring-ring"
          classList={{"bg-accent border-ring":current()===k(),"border-border hover:bg-muted":current()!==k()}} style={{minHeight:44}}>
          <Text class="text-sm font-medium text-foreground">{tr(k())}</Text></Button>}</Each>
      </View>
    </Scroll>
    <If when={current()==="general"}>
      <Group title={tr("readingSettings")}>
        <Button selected={fonts()} testID="reader-fonts" onPress={()=>fonts.update(v=>!v)} disabled={s.offline()}
          accessibilityLabel={tr("readerFonts")}
          class="flex-row items-center gap-3 bg-card rounded-lg border border-border p-3 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <View accessible={false} class="rounded-md bg-secondary items-center justify-center" style={{width:44,height:44}}>
            <Text class="text-lg font-semibold text-secondary-foreground">Aa</Text></View>
          <View class="flex-1 gap-1"><Text class="font-semibold text-foreground">{tr("readerFonts")}</Text><Muted>{tr("fontHint")}</Muted></View>
          <Text accessible={false} class="text-muted-foreground">{fonts()?"▾":"›"}</Text>
        </Button>
        <If when={fonts() && !s.offline()}><Fonts/></If>
        <TimeZoneChoice/>
        <Row><Action id="note-card-preferences" label={tr("noteCardPrefs")} disabled={s.offline()}
          onPress={()=>s.openNoteCards()}/></Row>
      </Group>
      <Group title={tr("prefs")}>
        <View class="flex-row items-center justify-between gap-3"><Muted>{tr("language")}</Muted><Language/></View>
        <View class="flex-row items-center justify-between gap-3"><Muted>{tr("appearance")}</Muted>
          <Choice label={tr("appearance")} value={s.colorPref()} change={v=>s.chooseColor(v as Appearance)} items={["system","light","dark"].map(v=>({value:v,title:tr(v as Word)}))}/></View>
        <View class="flex-row items-center justify-between gap-3"><Muted>{tr("einkMode")}</Muted>
          <Choice label={tr("einkMode")} value={eink()?"on":"off"} change={v=>s.chooseEink(v==="on")}
            items={[{value:"off",title:tr("einkOff")},{value:"on",title:tr("einkOn")}]}/></View>
      </Group>
      <Group title={tr("shelfDisplay")}>
        <View class="flex-row items-center justify-between gap-3"><Muted>{tr("shelfDepth")}</Muted><ShelfDepthChoice/></View>
        <View class="flex-row items-center justify-between gap-3"><Muted>{tr("shelfStyle")}</Muted><StyleChoice/></View>
        <View class="flex-row items-center justify-between gap-3"><Muted>{tr("shelfBackboard")}</Muted>
          <Choice label={tr("shelfBackboard")} value={s.shelfBackboard()} change={v=>s.chooseShelfBackboard(resolveShelfBackboard(v,s.material()))}
            items={[{value:"off",title:tr("shelfBackboardOff")},{value:"light",title:tr("shelfBackboardLight")},{value:"dark",title:tr("shelfBackboardDark")}]}/></View>
      </Group>
      <If when={!s.serverLocal()}><Group title={tr("account")}><Row><Action label={tr("signOut")} onPress={()=>void s.signOut()}/></Row></Group></If>
    </If>
    <If when={current()==="connection"}>
      <View testID="library-connection" ref={v=>connectionPanel.set(v)} focusable accessibilityLabel={tr("connection")}
        class="gap-3 rounded-xl border border-border bg-card p-4 focus-visible:ring-2 focus-visible:ring-ring">
        <Heading small>{tr(s.deviceLibrary()?"local":"remote")}</Heading>
        <If when={s.deviceLibrary()}><Muted>{tr("localHint")}</Muted></If>
        <If when={s.mode()!=="local" && !editServer()}><Text style={{userSelect:"text"}} class="text-sm text-foreground">{s.origin()}</Text></If>
        <If when={!s.native()}><Muted>{tr("webConnectionHint")}</Muted></If>
        <If when={s.native()}><Row><Action label={tr("tryServer")} selected={editServer()} onPress={()=>editServer.update(v=>!v)}/>
          <If when={s.mode()!=="local"}><Action label={tr("goLocal")} onPress={()=>void s.openLocal()}/></If></Row>
          <If when={editServer()}><ConnectionForm/></If>
        </If>
        <Row><Action label={tr("sync")} onPress={()=>void s.refresh()} disabled={s.loading()}/>
          <If when={s.refreshed()}><Muted>{tr("syncAt",{time:new Intl.DateTimeFormat(language(),{hour:"2-digit",minute:"2-digit"}).format(new Date(s.refreshed()))})}</Muted></If></Row>
      </View>
      <Row><Action label={tr("devices")} disabled={s.offline()} selected={devices()} onPress={()=>devices.update(v=>!v)}/></Row>
      <If when={devices() && !s.offline()}><Devices/></If>
    </If>
    <If when={current()==="manage"}>
      <Group title={tr("manage")}>
        <Row><Each of={["collections","ocr","trash"] as const}>{k=><Action label={tr(k())} selected={tool()===k()}
          disabled={s.offline()} onPress={()=>tool.set(k())}/>}</Each></Row>
        <If when={!s.offline()}>
          <If when={tool()==="collections"}><ShelfEditor/></If><If when={tool()==="ocr"}><Jobs/></If><If when={tool()==="trash"}><Trash/></If>
        </If>
      </Group>
      <Group title={tr("importBooks")}><Row>
        <Action label={tr("importPage")} disabled={s.offline()} onPress={()=>s.smallPage("import")}/>
      </Row></Group>
      <Group title={tr("plugins")}><Row>
        <NativeReadingPlan settings/>
        <Action id="remote-shelves-settings" label={tr("remoteShelves")} disabled={s.offline()} onPress={()=>void s.openPlugins()}/>
      </Row></Group>
    </If>
    <If when={current()==="about"}><About/></If>
    <If when={current()==="accounts" && admin()}><Group title={tr("accounts")}><Accounts/></Group></If>
  </Pane>;
}
