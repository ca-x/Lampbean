import { staticDisplay } from "./display";
import { appInfo, openUrl, signal, Text, token, View, type ViewRef } from "nsh";
import { Button, Dialog } from "nsh/base";
import type { Book, Connection } from "./model";
import * as s from "./service";
import { collection } from "./Tools";
import { countBooks, tr } from "./strings";
import { Action, Heading, Mark, Muted, Row, touchLayout } from "./ui";

const downloads = [
  {name:"Windows", detail:"x86_64 · ZIP", file:"windows-x86_64.zip"},
  {name:"macOS", detail:"Apple Silicon · ZIP", file:"macos.zip"},
  {name:"Linux", detail:"x86_64 · tar.gz", file:"linux-x86_64.tar.gz"},
  {name:"Android", detail:"arm64-v8a · x86_64 · APK", file:"android-arm64-v8a-x86_64.apk"},
  {name:"iPhone / iPad", detail:"", file:"ios.zip"},
  {name:"", detail:"Apple Silicon · ZIP", file:"ios-simulator.zip"},
] as const;
const releases="https://github.com/ca-x/Lampbean/releases";
export function About() {
  const info=appInfo(), version=info.version;
  function visit(file?:typeof downloads[number]["file"]) {
    if (!version) return;
    const v=encodeURIComponent(version);
    const url=file?releases+"/download/v"+v+"/Lampbean-"+v+"-"+file:releases+"/tag/v"+v;
    void openUrl(url).then(result=>{if (!result.opened) throw new Error(tr("viewError"));}).catch(s.report);
  }
  return <View class="gap-4">
    <View class="flex-row items-center gap-3"><Mark size={52}/><View class="flex-1 gap-1">
      <Heading small>{tr("appName")}</Heading><Muted>{tr("version",{v:version ?? "—",b:info.build ?? "—"})}</Muted>
    </View></View>
    <Row><Muted>{tr(s.deviceLibrary()?"local":"remote")}</Muted><Action label={tr("releaseNotes")} disabled={!version} onPress={()=>visit()}/></Row>
    <Each of={["desktopClients","mobileClients"] as const}>{group=><View class="gap-2 border-t border-border pt-3">
      <Heading small>{tr(group())}</Heading>
      <Each of={group()==="desktopClients"?downloads.slice(0,3):downloads.slice(3)} key={client=>client.file}>{client=>
        <Button testID={"download-"+client().file} accessibilityLabel={tr("downloadClient",{name:client().name || tr("iosSimulator")})}
          disabled={!version} onPress={()=>visit(client().file)}
          class="flex-row items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" style={{minHeight:44}}>
          <View class="flex-1 gap-1"><Text class="font-medium text-foreground">{client().name || tr("iosSimulator")}</Text>
            <Muted>{client().detail || tr("selfSign")+" · ZIP"}</Muted></View>
          <Text accessible={false} class="text-foreground">↓</Text>
        </Button>
      }</Each></View>}</Each>
  </View>;
}

type Purge = {owner:Connection; ids:string[]; title:string; bulk:boolean};
export function Trash() {
  const items=collection("/trash"), pending=signal<Purge|null>(null), stale=signal(false);
  let cancelButton:ViewRef|undefined;
  const available=()=>!!s.connection() && !s.offline() && !s.working();
  function choose(books:Book[], bulk:boolean) {
    const owner=s.connection();
    if (!owner || !available() || !books.length || !items.loaded()) return;
    s.error.set(""); stale.set(false);
    pending.set({owner,ids:books.map(b=>b.id),title:books[0].title,bulk});
  }
  function cancel() { if (!s.working()) {pending.set(null);s.error.set("");} }
  function confirm(request:Purge) {
    if (!available() || stale() || request!==pending() || request.owner!==s.connection()) return;
    void s.action(async()=>{
      try { await s.api("/trash","DELETE",{doc_ids:request.ids},request.owner); }
      catch(e) {
        if (request.owner===s.connection() && e instanceof s.ApiError && e.statusCode===404) {
          stale.set(true); items.reload(); throw new Error(tr("trashChanged"));
        }
        throw e;
      }
      if (request.owner===s.connection()) {pending.set(null); items.reload(); s.status.set(tr("saved"));}
    });
  }
  function restore(id:string) {
    const owner=s.connection();
    if (!owner || !available()) return;
    void s.action(async()=>{
      await s.api("/trash/"+encodeURIComponent(id)+"/restore","POST",undefined,owner);
      if (owner===s.connection()) {items.reload(); await s.refresh();}
    });
  }
  const description=(r:Purge)=>r.bulk?tr("purgeAllHint",{count:countBooks(r.ids.length)}):tr("purgeBookHint",{title:r.title});
  return <View class="gap-2">
    <If when={!items.rows().length && (items.loading() || items.loaded())}><Muted>{tr(items.loading()?"loading":"emptyTrash")}</Muted></If>
    <If when={items.rows().length}><Row><Action id="trash-empty" label={tr("purgeAll")} disabled={!available()}
      onPress={()=>choose(items.rows(),true)}/></Row></If>
    <Each of={items.rows()} key={b=>b.id}>{b=><View class="gap-1 border-t border-border py-2">
      <Text class="font-medium text-foreground">{b().title}</Text><Row>
        <Action label={tr("restore")} disabled={!available()} onPress={()=>restore(b().id)}/>
        <Action id={"trash-delete-"+b().id} label={tr("purge")} disabled={!available()} onPress={()=>choose([b()],false)}/>
      </Row></View>}</Each>
    <If when={pending()?.owner===s.connection() && !s.offline() ? pending():null}>{request=>
      <Dialog role="alertdialog" testID="purge-dialog" accessibilityLabel={tr(request().bulk?"purgeAll":"purge")}
        accessibilityDescription={description(request())} animation={staticDisplay()?"none":"fade"}
        style={{margin:"auto",width:400,maxWidth:"92%"}} backdropStyle={{backgroundColor:token("shelf-shadow")}}
        onOpen={()=>cancelButton?.focus()} closeOnEscape={!s.working()} closeOnBackdropPress={!s.working()} closeOnSwipe={!s.working()}
        onOpenChange={e=>{if (!e.open) cancel();}}>
        <View class="gap-3 rounded-xl border border-border bg-card p-4">
          <Heading small>{tr(request().bulk?"purgeAll":"purge")}</Heading><Muted>{description(request())}</Muted>
          <If when={s.error()}><Text role="alert" class="text-sm text-destructive">{s.error()}</Text></If>
          <Row><Action id="purge-cancel" buttonRef={v=>{cancelButton=v;}} label={tr("cancel")} disabled={s.working()} onPress={cancel}/>
            <Button testID="purge-confirm" disabled={!available() || stale()} onPress={()=>confirm(request())}
              class="items-center justify-center rounded-lg border border-destructive bg-card px-3 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              style={{minHeight:touchLayout()?44:36}}><Text class="text-sm font-medium text-destructive">{tr(request().bulk?"purgeAll":"purge")}</Text></Button>
          </Row>
        </View>
      </Dialog>
    }</If>
  </View>;
}
