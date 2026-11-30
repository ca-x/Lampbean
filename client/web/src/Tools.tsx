import { cleanup, computed, effect, Picker, signal, Text, View } from "nsh";
import * as s from "./service";
import type { Connection } from "./model";
import type { Schemas } from "./generated-api";
import { language, tr, type Word } from "./strings";
import { Action, Choice, Field, Muted, Row } from "./ui";

type ListPath = { [P in s.GetPath]: s.GetResult<P> extends unknown[] ? P : never }[s.GetPath];
export function collection<P extends ListPath>(path:P) {
  type T = s.GetResult<P> extends Array<infer Item> ? Item : never;
  const snapshot=signal<{owner:Connection; rows:T[]}|null>(null);
  const current=computed(()=>snapshot()?.owner === s.connection() ? snapshot() : null);
  const rows=computed(()=>current()?.rows ?? []), loading=signal(true), serial=signal(0);
  effect(()=>{
    s.revision(); serial();
    const conn=s.connection();
    if (!conn || s.offline()) return;
    let alive=true; loading.set(true); cleanup(()=>{alive=false;});
    void s.api<T[]>(path,"GET",undefined,conn).then(data=>{if(alive)snapshot.set({owner:conn,rows:data});})
      .catch(e=>{if(alive)s.report(e);}).finally(()=>{if(alive)loading.set(false);});
  });
  return {rows,loading,loaded:()=>!!current(),reload:()=>serial.update(n=>n+1)};
}

export function Fonts() {
  const fonts=collection("/fonts");
  async function upload() {
    await s.action(async()=>{
      const [selected]=await Picker.pickFiles({maxSize:32*1024*1024,filters:[{name:tr("fonts"),extensions:["ttf","otf","ttc","woff","woff2"]}]});
      if (!selected) return;
      if (!selected.file) throw new Error(tr("fontLimit"));
      await s.request("/fonts?name="+encodeURIComponent(selected.name),{method:"POST",body:selected.file,headers:{"Content-Type":"application/octet-stream"}});
      fonts.reload();s.status.set(tr("fontAdded"));
    });
  }
  return <View class="gap-3">
    <Row><Action label={tr("uploadFont")} primary onPress={()=>void upload()} disabled={s.working() || s.offline()}/></Row>
    <If when={!fonts.rows().length}><Muted>{tr(fonts.loading()?"loading":"emptyFonts")}</Muted></If>
    <Each of={fonts.rows()} key={f=>f.id}>{f=><View class="border-b border-border py-2 gap-1">
      <Text class="font-medium text-foreground">{f().family}</Text><Muted>{f().style} · {f().weight} · {Math.ceil(f().size/1024)} KB{f().shared?" · "+tr("sharedFont"):""}</Muted>
    </View>}</Each>
  </View>;
}
export function Jobs() {
  const jobs=collection("/jobs"), langs=collection("/ocr/languages");
  const documents=computed(()=>s.books().filter(b=>b.kind==="fixed"));
  const pickedDoc=signal(""), pickedLang=signal("");
  const doc=()=>documents().find(b=>b.id===pickedDoc())?.id || documents()[0]?.id || "";
  const lang=()=>langs.rows().includes(pickedLang())?pickedLang():langs.rows().includes("eng")?"eng":langs.rows()[0] || "";
  effect(()=>{
    if(!jobs.rows().some(j=>j.state==="pending"||j.state==="running"))return;
    const id=setTimeout(jobs.reload,2500); cleanup(()=>clearTimeout(id));
  });
  const submit=()=>s.action(async()=>{
    await s.api("/docs/"+encodeURIComponent(doc())+"/ocr?lang="+encodeURIComponent(lang()),"POST");
    jobs.reload();s.status.set(tr("ocrQueued"));
  });
  const act=(job:Schemas["Job"],op:string)=>s.action(async()=>{
    await s.api("/jobs/"+encodeURIComponent(job.id)+"/"+op,"POST");jobs.reload();
  });
  return <View class="gap-3">
    <If when={langs.rows().length && documents().length} else={<Muted>{tr(langs.loading()?"loading":!langs.rows().length?"noOcr":"noFixedBooks")}</Muted>}>
      <Muted>{tr("document")}</Muted><Choice label={tr("document")} value={doc()} items={documents().map(b=>({value:b.id,title:b.title}))} change={v=>pickedDoc.set(v)}/>
      <Muted>{tr("ocrLanguage")}</Muted><Choice label={tr("ocrLanguage")} value={lang()} items={langs.rows().map(v=>({value:v,title:v}))} change={v=>pickedLang.set(v)}/>
      <Row><Action label={tr("startOcr")} onPress={()=>void submit()} disabled={s.working()}/></Row>
    </If>
    <View class="flex-row items-center justify-between"><Text class="font-semibold text-foreground">{tr("jobs")}</Text><Action quiet label={tr("refresh")} onPress={jobs.reload}/></View>
    <If when={!jobs.loading()&&!jobs.rows().length}><Muted>{tr("emptyJobs")}</Muted></If>
    <Each of={jobs.rows()} key={j=>j.id}>{j=><View class="border-t border-border py-2 gap-2">
      <Text class="font-medium text-foreground">{s.books().find(b=>b.id===j().doc_id)?.title || j().doc_id}</Text>
      <Muted>{tr(j().state==="done"?"completed":j().state)} · {j().lang} · {Math.round(j().progress)}%</Muted>
      <If when={j().error}><Text class="text-sm text-destructive">{j().error}</Text></If>
      <Row><If when={j().state==="running"||j().state==="pending"}><Action label={tr("pause")} onPress={()=>void act(j(),"pause")}/></If>
        <If when={j().state==="paused"||j().state==="failed"}><Action label={tr(j().state==="failed"?"retry":"resumeJob")} onPress={()=>void act(j(),j().state==="failed"?"retry":"resume")}/></If>
        <If when={["pending","paused","running"].includes(j().state)}><Action quiet label={tr("cancel")} onPress={()=>void act(j(),"cancel")}/></If></Row>
    </View>}</Each>
  </View>;
}
export function Devices() {
  const sessions=collection("/auth/sessions"), devices=collection("/devices");
  const selected=signal(""), editing=signal(""), name=signal("");
  function rename(id:string) {
    return s.action(async()=>{
      await s.api("/devices/"+encodeURIComponent(id),"PUT",{name:name().trim()});
      editing.set(""); devices.reload();
    });
  }
  function revoke(id:string) {
    return s.action(async()=>{
      await s.api("/auth/sessions/"+encodeURIComponent(id),"DELETE");
      selected.set("");await s.refresh();sessions.reload();
    });
  }
  return <View class="gap-2">
    <If when={!devices.loading() && !devices.rows().length}><Muted>{tr("emptyDevices")}</Muted></If>
    <Each of={devices.rows()} key={d=>d.id}>{d=><View class="gap-2 border-t border-border py-2">
      <If when={editing()===d().id} else={<View class="flex-row items-center gap-2">
        <View class="flex-1 gap-1"><Text class="font-medium text-foreground" style={{numberOfLines:1}}>{d().name}</Text>
          <Muted>{tr("lastSeen",{date:new Intl.DateTimeFormat(language(),{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(d().last_seen*1000)})}</Muted></View>
        <Action label={tr("renameDevice")} onPress={()=>{editing.set(d().id);name.set(d().name);}}/>
      </View>}>
        <Field label={tr("deviceName")} value={name()} change={v=>name.set(v)}/>
        <Row><Action label={tr("save")} primary disabled={!name().trim()||s.working()} onPress={()=>void rename(d().id)}/>
          <Action label={tr("cancel")} onPress={()=>editing.set("")}/></Row>
      </If>
    </View>}</Each>
    <Text class="font-semibold text-foreground">{tr("sessions")}</Text><Muted>{tr("devicesHint")}</Muted>
    <Each of={sessions.rows()} key={d=>d.id}>{d=><View class="gap-2 border-t border-border py-2">
      <View class="flex-row items-center gap-2">
        <View class="flex-1 gap-1"><Text class="font-medium text-foreground">{d().name || tr("sessionId",{id:d().id.slice(0,8)})}</Text>
          <If when={d().current}><Muted>{tr("currentSession")}</Muted></If>
          <Muted>{tr("expires",{date:new Intl.DateTimeFormat(language(),{year:"numeric",month:"short",day:"numeric"}).format(new Date(d().expires_at*1000))})}</Muted></View>
        <If when={!s.serverLocal() && !d().current && selected()!==d().id}><Action label={tr("revoke")} onPress={()=>selected.set(d().id)}/></If>
      </View>
      <If when={selected()===d().id}><Muted>{tr("revokeHint")}</Muted><Row><Action label={tr("signOutSession")} primary onPress={()=>void revoke(d().id)}/><Action label={tr("cancel")} onPress={()=>selected.set("")}/></Row></If>
    </View>}</Each>
  </View>;
}
