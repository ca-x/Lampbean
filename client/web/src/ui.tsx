import { Desktop } from "./DesktopKit";
import { eink, staticDisplay } from "./display";
import { colorScheme, Image, platform, Text, token, View, windowSize, type InputRef, type JSX, type ViewStyle, type ViewRef } from "nsh";
import { Button, Input, Select, Tooltip } from "nsh/base";
import type { Section } from "./model";
import { shelfSize } from "./model";
import { navigationIcons } from "./navigationIcons";
import mark from "../assets/mark.png";

export const form = () => shelfSize(windowSize().width, platform.idiom);
export const phone = () => form() === "phone";
export const touchLayout = () => form() !== "desktop";
export const shortPhone = () => phone() && windowSize().height < 480 && windowSize().width > windowSize().height;
export const inset = () => phone() ? 16 : form() === "pad" ? 22 : 34;
export function Hint(p:{label:string}) {
  return <Tooltip class="rounded-md bg-foreground px-2 py-1"><Text class="text-xs text-background">{p.label}</Text></Tooltip>;
}
export function Disclosure(p:{collapsed?:boolean}) {
  const kit=Desktop();
  if (kit) return <kit.Symbol name={p.collapsed?"next":"down"} size={14}/>;
  return <Text accessible={false} class="text-xs text-muted-foreground">{p.collapsed?"›":"▾"}</Text>;
}
export function Glyph(p: { name: Section; size?: number; selected?:boolean }) {
  const kit=Desktop();
  if (kit) return <kit.Symbol name={p.name} selected={p.selected} size={p.size ?? 20}/>;
  return <Image src={navigationIcons[eink() ? "eink" : colorScheme()][p.name]}
    style={{width:p.size ?? 26,height:p.size ?? 26,objectFit:"contain"}} />;
}
export function Mark(p: {size: number}) {
  return <Image src={mark} style={{width:p.size,height:p.size,objectFit:"contain"}} />;
}
export function Heading(p: {children: JSX.Element; small?: boolean}) {
  return <Text role="header" class="font-semibold text-foreground" style={{fontSize:p.small ? 19 : phone() ? 27 : Desktop() ? 28 : 34}}>{p.children}</Text>;
}
export function Muted(p: {children: JSX.Element}) {
  return <Text class="text-sm text-muted-foreground">{p.children}</Text>;
}
export function Row(p: {children: JSX.Element}) {
  return <View class="flex-row flex-wrap items-center gap-2">{p.children}</View>;
}
export function menuSurface(minWidth?:number): ViewStyle {
  return {
    minWidth, padding:4, borderRadius:13, borderWidth:1, borderColor:token("floating-edge"),
    backgroundColor:token("floating"), backdropFilter:eink()?undefined:"blur(18px)",
    boxShadow:[{x:0,y:12,blur:32,color:token("ambient-shadow")},{x:0,y:2,blur:5,color:token("contact-shadow")}],
    transformOrigin:"top", transitionProperty:"opacity, transform", transitionDuration:staticDisplay()?0:145,
    transitionTimingFunction:"cubic-bezier(0.18, 0.8, 0.24, 1)"
  };
}
export function menuEdge(): ViewStyle | undefined {
  return staticDisplay() ? undefined : {opacity:0,transform:[{scale:0.985},{translateY:-3}]};
}
export function Action(p: {label:string; onPress:()=>void; primary?:boolean; quiet?:boolean; selected?:boolean; disabled?:boolean; id?:string; buttonRef?:(view:ViewRef)=>void}) {
  return <Button ref={p.buttonRef} onPress={p.onPress} disabled={p.disabled} selected={p.selected} testID={p.id} accessibilityLabel={p.label}
    class={'items-center justify-center rounded-lg px-3 focus-visible:ring-2 focus-visible:ring-ring active:opacity-80' + (eink() ? "" : ' motion-safe:active:scale-[0.975] motion-safe:transition-transform duration-100 ease-out') + " disabled:opacity-50"}
    classList={{"bg-primary":!!p.primary, "bg-accent":!!p.selected && !p.primary,
      "bg-card border border-border":!p.primary && !p.selected && !p.quiet, "hover:bg-muted":!p.primary && !p.selected}}
    style={{minHeight:touchLayout() ? 44 : 36,minWidth:touchLayout()?44:undefined,
      boxShadow:p.primary?[{x:0,y:2,blur:4,color:token("ambient-shadow")}]:undefined}}>
    <Text class="text-sm font-medium" classList={{"text-primary-foreground":!!p.primary,"text-accent-foreground":!!p.selected && !p.primary,"text-foreground":!p.primary && !p.selected}}>{p.label}</Text>
  </Button>;
}
export function Field(p: {label:string; placeholder?:string; value:string; change:(v:string)=>void; password?:boolean; submit?:()=>void; id?:string; inputRef?:(r:InputRef)=>void}) {
  return <Input testID={p.id} accessibilityLabel={p.label} ref={p.inputRef} value={p.value} placeholder={p.placeholder || p.label}
    masked={p.password} autoCapitalize="none" autoCorrect={false} returnKeyType={p.submit ? "go" : "done"}
    class="rounded-lg border border-border bg-card px-3 text-base text-foreground hover:border-input focus:border-ring focus-visible:ring-1 focus-visible:ring-ring"
    style={{minHeight:44}} onChange={e=>p.change(e.value)} onSubmit={()=>p.submit?.()} />;
}
export function SelectFace(p:{label:string; preview?:JSX.Element}) {
  return <View class="flex-row self-stretch items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 focus-visible:ring-2 focus-visible:ring-ring"
    style={{minHeight:touchLayout()?44:36,minWidth:44}}>
    {p.preview}
    <Text class="text-sm font-medium text-foreground" style={{numberOfLines:1,minWidth:0,flexShrink:1}}>{p.label}</Text>
    <Disclosure/>
  </View>;
}
export function Choice(p: {value:string; label:string; items:{value:string;title:string}[]; change:(v:string)=>void}) {
  return <Select items={p.items} value={p.value} accessibilityLabel={p.label} onChange={e=>{if(e.value!==null)p.change(e.value);}}
    popupStyle={menuSurface()} popupStartingStyle={menuEdge()} popupEndingStyle={menuEdge()} itemStyle={{minHeight:touchLayout()?44:36}}
    itemClass="justify-center rounded-lg px-3 text-popover-foreground hover:bg-muted focus:bg-muted selected:bg-accent"
    trigger={<SelectFace label={p.items.find(i=>i.value===p.value)?.title ?? p.label}/>} />;
}
export function Empty(p:{title:string; hint?:string; illustration?:boolean; children?:JSX.Element}) {
  return <View class="items-center justify-center gap-3 px-4 py-6">
    <If when={p.illustration}><Mark size={phone()?92:128}/></If>
    <Text role="header" class="text-xl font-semibold text-foreground text-center">{p.title}</Text>
    <If when={p.hint}><Text class="text-sm text-muted-foreground text-center" style={{maxWidth:380}}>{p.hint}</Text></If>
    {p.children}
  </View>;
}
