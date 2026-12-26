import { platform, Text, View, type JSX } from "nsh";
import { Button, Input, InputGroup, InputGroupAddon, Kbd } from "nsh-ui";
import { Icon } from "nsh-icon";
import { Bookshelf, NotebookPen, ChartBar, Send, Settings, BookOpen, Grid, List,
  Monitor, Server, ChevronDown, ChevronRight, Search as Magnifier, FileUp, Folders, X } from "nsh-icon-kubai";
import { sections } from "./web/src/model";
import * as s from "./web/src/service";
import { tr } from "./web/src/strings";
import { Mark } from "./web/src/ui";

const icons = {shelf:Bookshelf, notes:NotebookPen, stats:ChartBar, transfer:Send, settings:Settings,
  grid:BookOpen, gallery:Grid, list:List, next:ChevronRight, down:ChevronDown, dismiss:X};
function Symbol(p:{name:keyof typeof icons; size:number; selected?:boolean}) {
  return <Icon icon={icons[p.name]} size={p.size} strokeWidth={p.selected?2:1.75}
    class={p.selected?"text-accent-foreground":"text-muted-foreground"}/>;
}

function Sidebar(p:{profile:JSX.Element}) {
  const label=()=>tr(s.deviceLibrary()?"local":"remote");
  return <View class="bg-sidebar border-r border-border p-3" style={{width:212}}>
    <View class="flex-row gap-2 items-center px-2 pt-2 pb-6">
      <Mark size={38}/><Text class="text-lg font-semibold text-sidebar-foreground">{tr("appName")}</Text>
    </View>
    <View role="tablist" accessibilityLabel={tr("library")} testID="side-navigation" class="gap-1">
      <Each of={sections}>{section=><Button variant="ghost" role="tab" testID={"nav-"+section()}
        selected={s.tab()===section()} accessibilityLabel={tr(section())} onPress={()=>s.go(section())}
        class={s.tab()===section()?"bg-accent":""} style={{height:42}}>
        <View class="flex-1 flex-row items-center gap-3">
          <Symbol name={section()} size={19} selected={s.tab()===section()}/>
          <Text class={s.tab()===section()?"flex-1 text-sm font-semibold text-accent-foreground":"flex-1 text-sm text-sidebar-foreground"}>{tr(section())}</Text>
          <If when={section()==="shelf" && s.books().length>0}><Text class="text-xs text-muted-foreground">{s.books().length}</Text></If>
        </View>
      </Button>}</Each>
    </View>
    <View class="flex-1"/>
    {p.profile}
    <View class="border-t border-border mt-2 pt-2">
      <Button variant="ghost" testID="sidebar-connection" style={{height:54}} onPress={()=>s.go("settings",true)}
        accessibilityLabel={tr(s.offline()?"offlineConnection":"openConnection",{library:label()})}>
        <View class="flex-1 flex-row gap-3 items-center">
          <Icon icon={s.deviceLibrary()?Monitor:Server} size={19} class="text-muted-foreground"/>
          <View class="flex-1 gap-1"><Text class="text-sm text-sidebar-foreground" style={{numberOfLines:1}}>{label()}</Text>
            <Text class={s.offline()?"text-xs text-destructive":"text-xs text-primary"}>{tr(s.offline()?"disconnected":"connected")}</Text>
          </View>
          <Symbol name="next" size={15}/>
        </View>
      </Button>
    </View>
  </View>;
}

function ShelfTitle(p:{title:string; count:string; cloud:boolean; organize:()=>void}) {
  return <View class="flex-row items-center gap-3 pb-2">
    <Text role="header" class="font-semibold text-foreground" style={{fontSize:28}}>{p.title}</Text>
    <Text class="text-sm text-muted-foreground">{p.count}</Text>
    <View class="flex-1"/>
    <If when={!s.offline() && !p.cloud}>
      <Button variant="outline" accessibilityLabel={tr("organize")} onPress={p.organize}>
        <Icon icon={Folders} size={17} class="text-foreground"/><Text class="text-sm text-foreground">{tr("organize")}</Text>
      </Button>
      <Button accessibilityLabel={tr("importBooks")} onPress={()=>void s.importFiles()} disabled={s.working()}>
        <Icon icon={FileUp} size={17} class="text-primary-foreground"/><Text class="text-sm font-medium text-primary-foreground">{tr("importBooks")}</Text>
      </Button>
    </If>
  </View>;
}

function Search(p:{value:string; change:(value:string)=>void; placeholder:string; submit:()=>void; focusRef:(focus:()=>void)=>void}) {
  return <InputGroup class="flex-1 bg-card">
    <InputGroupAddon><Icon icon={Magnifier} size={17} class="text-muted-foreground"/></InputGroupAddon>
    <Input ref={r=>p.focusRef(()=>r.focus())} testID="shelf-search" cleanable={false} accessibilityLabel={tr("search")}
      placeholder={p.placeholder} value={p.value} onChange={e=>p.change(e.value)} onSubmit={p.submit}/>
    <If when={!p.value}><InputGroupAddon align="inlineEnd"><Kbd>{platform.os==="macos"?"⌘ F":"Ctrl F"}</Kbd></InputGroupAddon></If>
  </InputGroup>;
}

export const desktopKit = {Sidebar, Symbol, ShelfTitle, Search};
