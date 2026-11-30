import { cleanup, effect, Image, lifecycle, platform, signal, Text, untracked, View, WebView, type WebViewRef } from "nsh";
import { Button, createNavStack, NavPage, NavStack } from "nsh/base";
import { Head } from "nsh/web";
import type { NativeLibrary, Section } from "./model";
import { sections } from "./model";
import { Library } from "./Library";
import { installPhotoPicker, pickProfilePhoto, profilePath } from "./ProfilePhoto";
import { Notebook } from "./Notebook";
import { Settings, SignIn, Statistics, Transfer } from "./Pages";
import * as s from "./service";
import { language, tr } from "./strings";
import { Action, form, Glyph, inset, Mark, phone, shortPhone } from "./ui";

function Navigation(p:{bottom?:boolean}) {
  return <View role="tablist" accessibilityLabel={tr("library")} testID={p.bottom?"bottom-navigation":"side-navigation"} classList={{
    "flex-row border-t border-border bg-sidebar":!!p.bottom, "gap-1":!p.bottom
  }}>
    <Each of={sections}>{section=><Button role="tab" selected={section()===s.tab()} accessibilityLabel={tr(section())}
      onPress={()=>s.go(section())} testID={"nav-"+section()}
      class="rounded-lg items-center gap-2 focus-visible:ring-2 focus-visible:ring-ring active:opacity-75"
      classList={{"justify-center flex-1":!!p.bottom,"flex-row px-3":!p.bottom,"bg-accent":section()===s.tab(),"hover:bg-muted":section()!==s.tab()}}
      style={{minHeight:p.bottom?54:44,gap:p.bottom?1:10}}>
      <Glyph name={section()} size={p.bottom?23:26}/>
      <Text class="font-medium" classList={{"text-accent-foreground":section()===s.tab(),"text-sidebar-foreground":section()!==s.tab()}}
        style={{fontSize:p.bottom?11:14,numberOfLines:1}}>{tr(section())}</Text>
    </Button>}</Each>
  </View>;
}
function ConnectionRow(p:{compact?:boolean}) {
  const label=()=>tr(s.deviceLibrary()?"local":"remote");
  return <View class="border-t border-border bg-sidebar">
    <Button testID={p.compact?"bottom-connection":"sidebar-connection"} accessibilityLabel={tr(s.offline()?"offlineConnection":"openConnection",{library:label()})}
      onPress={()=>s.go("settings",true)}
      class="flex-row items-center gap-2 rounded-lg px-2 hover:bg-muted active:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      style={{minHeight:44,paddingHorizontal:p.compact?inset():8}}>
      <View accessible={false} class="rounded-full border border-ring" classList={{"bg-ring":!s.offline()}} style={{width:7,height:7}}/>
      <View class="flex-1" classList={{"flex-row justify-between items-center":!!p.compact}}>
        <Text class="text-sm font-medium text-sidebar-foreground" style={{numberOfLines:1}}>{label()}</Text>
        <Text class="text-xs text-muted-foreground">{tr(s.offline()?"disconnected":"connected")}</Text>
      </View>
      <Text accessible={false} class="text-muted-foreground">›</Text>
    </Button>
  </View>;
}
function ProfileButton() {
  const image=signal("");
  const name=()=>s.connection()?.user.nickname?.trim() || s.connection()?.user.name || tr("profile");
  effect(()=>{
    const conn=s.connection(), path=conn?.user.avatar_url;
    image.set("");
    if (!conn || s.offline() || !path || !/^\/api\/v1\/me\/avatar(?:\?v=[a-zA-Z0-9_-]{1,128})?$/.test(path)) return;
    const abort=new AbortController();
    let url="";
    cleanup(()=>{abort.abort();if(url)URL.revokeObjectURL(url);});
    void s.request(path.slice(7),{signal:abort.signal},conn).then(r=>r.blob()).then(blob=>{
      if (!abort.signal.aborted && conn===s.connection()) {url=URL.createObjectURL(blob);image.set(url);}
    }).catch(()=>{});
  });
  return <Button testID="open-profile" accessibilityLabel={tr("profile")+" · "+name()} disabled={s.offline()}
    onPress={()=>void s.openPage(profilePath,tr("profile"))}
    class="flex-row items-center gap-2 rounded-lg px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
    style={{minHeight:44,maxWidth:phone()?176:240}}>
    <View class="items-center justify-center rounded-full bg-secondary overflow-hidden" style={{width:30,height:30}}>
      <If when={image()} else={<Text class="font-semibold text-secondary-foreground">{Array.from(name())[0]}</Text>}>
        <Image accessible={false} src={image()} style={{width:30,height:30,objectFit:"cover"}} onError={()=>image.set("")}/>
      </If>
    </View>
    <Text class="text-sm font-medium text-foreground" style={{flexShrink:1,numberOfLines:1}}>{name()}</Text>
  </Button>;
}
function Feedback() {
  return <If when={s.error() || s.status()}><View class="flex-row items-center gap-3 bg-muted px-4 py-2">
    <Text class="flex-1 text-sm" role="alert" classList={{"text-destructive":!!s.error(),"text-foreground":!s.error()}}>{s.error() || s.status()}</Text>
    <Action quiet label={tr("close")} onPress={()=>{s.error.set("");s.status.set("");}}/>
  </View></If>;
}
function Workspace() {
  const drag=signal(false);
  return <View class="flex-1 bg-background" style={{paddingTop:"env(safe-area-inset-top)",paddingBottom:"env(safe-area-inset-bottom)",
    paddingLeft:"env(safe-area-inset-left)",paddingRight:"env(safe-area-inset-right)"}}>
    <Feedback/>
    <If when={s.offline()}><View class="flex-row items-center gap-2 bg-muted px-4 py-1">
      <Text class="flex-1 text-sm text-foreground">{tr("cachedShelf")}</Text>
      <Action quiet label={tr("retry")} onPress={()=>void s.refresh()}/>
    </View></If>
    <If when={s.connection()} else={<SignIn/>}>
      <View class="flex-1 flex-row" onFileDragEnter={()=>drag.set(true)} onFileDragLeave={()=>drag.set(false)}
        onFileDrop={e=>{drag.set(false); if(e.files.length)void s.importDrop(e.files); else if(s.native()) {
          const paths=e.uris.filter(v=>v.startsWith("file:")).map(v=>decodeURIComponent(new URL(v).pathname));
          void s.importPaths(paths);
        }}}>
        <If when={!phone()}><View class="bg-sidebar border-r border-border p-3 gap-5"
          style={{width:form()==="pad"?156:202}}>
          <View class="flex-row items-center gap-2 py-3"><Mark size={form()==="pad"?34:40}/>
            <Text class="flex-1 text-lg font-semibold text-sidebar-foreground" style={{numberOfLines:1}}>{tr("appName")}</Text></View>
          <Navigation/>
          <View class="flex-1"/><ConnectionRow/>
        </View></If>
        <View class="flex-1" style={{minWidth:0}}>
          <View class="flex-row items-center gap-2" style={{paddingHorizontal:inset(),minHeight:shortPhone()?44:50}}>
            <If when={phone()}><Mark size={26}/><Text class="font-semibold text-foreground">{tr("appName")}</Text></If>
            <View class="flex-1"/><ProfileButton/>
          </View>
          <If when={drag()}><Text class="bg-accent px-4 py-2 text-accent-foreground">{tr("drop")}</Text></If>
          <If when={s.tab()==="shelf"}><Library/></If><If when={s.tab()==="notes"}><Notebook/></If>
          <If when={s.tab()==="stats"}><Statistics/></If><If when={s.tab()==="transfer"}><Transfer/></If>
          <If when={s.tab()==="settings"}><Settings/></If>
        </View>
      </View>
      <If when={phone()}><ConnectionRow compact/><Navigation bottom/></If>
    </If>
  </View>;
}
type Page = {kind:"library"} | {kind:"web";url:string;path:string;title:string};
function WebPage(p:{page:Extract<Page,{kind:"web"}>}) {
  const failed=signal(false), photoError=signal("");
  const origin=new URL(p.page.url).origin;
  const androidProfile=platform.os==="android" && p.page.path===profilePath;
  let view:WebViewRef|undefined, navigation=0, picking=false;
  cleanup(()=>{view=undefined;});
  async function pickPhoto() {
    const conn=s.connection(), source=view, start=navigation;
    if (!androidProfile || !source || !conn || conn.origin!==origin || picking) return;
    const current=()=>view===source && start===navigation && s.destination()?.url===p.page.url;
    picking=true;photoError.set("");
    try {await pickProfilePhoto(source,conn,current);}
    catch {if(current())photoError.set(tr("avatarImage"));}
    finally {picking=false;}
  }
  return <NavPage title={p.page.title} headerVisible={!p.page.path.startsWith("/reader?")} headerBackTitle={tr("shelf")} class="flex-1 bg-background"
    header={<View class="flex-row items-center gap-3 px-4 py-2 bg-sidebar border-b border-border">
      <Action label={tr("returnLibrary")} onPress={s.closePage}/><Text class="flex-1 font-semibold text-foreground" style={{numberOfLines:1}}>{p.page.title}</Text>
    </View>}>
    <If when={photoError()}><View class="flex-row items-center gap-2 px-3 bg-muted"><Text role="alert" class="flex-1 text-destructive">{photoError()}</Text>
      <Action quiet label={tr("close")} onPress={()=>photoError.set("")}/></View></If>
    <If when={failed()} else={<WebView ref={v=>{view=v;}} class="flex-1" allowOrigin={origin} src={p.page.url}
      injectedJavaScript={androidProfile?installPhotoPicker(origin):undefined} onLoadStart={()=>{navigation++;}} onError={()=>failed.set(true)} onMessage={e=>{
      try {
        const m=JSON.parse(e.data);
        if(m.type==="back")s.closePage();
        if(m.type==="pickProfileAvatar")void pickPhoto();
      } catch { /* Other web content has no shell commands. */ }
    }}/>}>
      <View class="items-center gap-3 p-5"><Text class="text-foreground">{tr("viewError")}</Text>
        <Action label={tr("browser")} onPress={()=>void s.openPage(p.page.path,p.page.title,true)}/><Action label={tr("returnLibrary")} onPress={s.closePage}/></View>
    </If>
  </NavPage>;
}
export function Shell(p:{nativeHost?:NativeLibrary;clearReader:(origin:string)=>Promise<void>}) {
  const stack=createNavStack<Page>([{kind:"library"}]);
  let prior: ReturnType<typeof s.destination>=null;
  effect(()=>{
    const page=s.destination();
    if(page===prior)return;
    const previous=prior; prior=page;
    untracked(()=>{
      if(page) { const route:Page={kind:"web",...page}; if(previous)stack.replace(route);else stack.push(route); }
      else stack.popToRoot();
    });
  });
  let away=false;
  effect(()=>{
    if(lifecycle()!=="active"){away=true;return;}
    if(away){away=false;untracked(()=>{if(s.connection() && !s.destination()) void s.refresh();});}
  });
  cleanup(s.observeAccount());
  void s.start(p.nativeHost, p.clearReader);
  return <View class="flex-1 bg-background">
    <Head lang={language()} title={tr(s.tab())+" · "+tr("appName")}/>
    <NavStack state={stack} class="flex-1" onChange={e=>{if(e.routes.length===1 && s.destination())s.closePage();}}>
      {r=>r.kind==="library"?<NavPage headerVisible={false} class="flex-1"><Workspace/></NavPage>:<WebPage page={r}/>}
    </NavStack>
  </View>;
}
