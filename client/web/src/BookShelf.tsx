import { eink } from "./display";
import { cleanup, computed, effect, Image, List, signal, Text, token, View, type JSX, type ViewStyle } from "nsh";
import { Button, Select } from "nsh/base";
import oak from "../assets/shelf-oak.png";
import walnut from "../assets/shelf-walnut.png";
import metal from "../assets/shelf-metal.png";
import glass from "../assets/shelf-glass.png";
import enamel from "../assets/shelf-enamel.png";
import { columns, isCloudBook, lastReadAt, materials, type Book, type CloudBook, type Material, type ShelfBook } from "./model";
import * as s from "./service";
import { tr } from "./strings";
import { ft } from "./folder-strings";
import type { ShelfDrag } from "./ShelfDrag";
import { inset, menuEdge, menuSurface, phone, SelectFace, touchLayout } from "./ui";

const surfaces = {
  oak: {image:oak, back:"oak-back"}, walnut: {image:walnut, back:"walnut-back"},
  metal: {image:metal, back:"metal-back"}, glass: {image:glass, back:"glass-back"},
  enamel: {image:enamel, back:"enamel-back"}
} as const;
const ratio = 0.71;

function MaterialSwatch(p:{material:Material}) {
  return <View accessible={false} class="rounded-sm overflow-hidden" style={{width:23,height:14,borderColor:token("floating-edge"),borderWidth:1}}>
    <Image src={surfaces[p.material].image} style={{width:128,height:14.4,objectFit:"fill"}}/>
  </View>;
}
export function StyleChoice() {
  return <Select accessibilityLabel={tr("shelfStyle")} testID="shelf-style" value={s.material()}
    items={materials.map(value=>({value,title:tr(value)}))}
    onChange={e=>{const pick=materials.find(m=>m===e.value);if(pick)s.chooseMaterial(pick);}}
    popupStyle={menuSurface(190)} popupStartingStyle={menuEdge()} popupEndingStyle={menuEdge()}
    itemClass="group justify-center rounded-lg px-3 hover:bg-muted focus:bg-muted selected:bg-accent"
    itemStyle={{minHeight:touchLayout()?44:38}}
    renderItem={item=><View class="flex-row items-center gap-3">
      <MaterialSwatch material={item.value as Material}/>
      <Text class="flex-1 text-sm text-popover-foreground">{item.title}</Text>
      <Text accessible={false} class="font-semibold text-accent-foreground opacity-0 group-selected:opacity-100">✓</Text>
    </View>}
    trigger={<SelectFace label={tr(s.material())} preview={<MaterialSwatch material={s.material()}/>}/>} />;
}

export function Cover(p:{book:ShelfBook;width:number;height?:number;miniature?:boolean}) {
  const src=signal("");
  effect(()=>{
    const b=p.book, conn=s.connection(), path="/api/v1/docs/"+encodeURIComponent(b.id)+"/cover";
    src.set("");
    if (!conn || s.offline() || isCloudBook(b) || !b.cover_url || new URL(b.cover_url,conn.origin).href!==conn.origin+path) return;
    const abort=new AbortController();let object="";
    cleanup(()=>{abort.abort();if(object)URL.revokeObjectURL(object);});
    void s.request(path.slice(7),{signal:abort.signal},conn).then(r=>r.blob()).then(blob=>{
      if(!abort.signal.aborted) {object=URL.createObjectURL(blob);src.set(object);}
    }).catch(()=>{});
  });
  return <View class="bg-muted overflow-hidden" style={{width:p.width,height:p.height??p.width/ratio,borderRadius:3}}>
    <If when={src()} else={<View class="flex-1 border-ring"
      classList={{"justify-center border-l-2 px-1":!!p.miniature,"justify-between border-l-4 p-3":!p.miniature}}>
      <If when={!p.miniature}><Text class="text-xs text-muted-foreground">{p.book.format.toUpperCase()}</Text></If>
      <Text class="font-semibold text-foreground" classList={{"text-xs":!!p.miniature}}
        style={{numberOfLines:p.miniature?1:3}}>{p.miniature?Array.from(p.book.title)[0]:p.book.title}</Text>
    </View>}>
      <Image accessibilityLabel={p.book.title} src={src()} style={{width:"100%",height:"100%",objectFit:"contain"}} onError={()=>src.set("")}/>
    </If>
  </View>;
}
interface Actions {
  drag:ShelfDrag;
  choosing:boolean;
  selected:(id:string)=>boolean;
  open:(book:ShelfBook)=>void;
  hold:(book:Book)=>void;
  details:(book:Book)=>void;
  redownload:(book:CloudBook)=>void;
}
function cloudStatus(book: ShelfBook): "cloudDownloading" | "cloudOnly" | "cloudDownloaded" | undefined {
  if (isCloudBook(book)) {
    if (s.downloading()===book.remoteId) return "cloudDownloading";
    return book.docId?"cloudDownloaded":"cloudOnly";
  }
  return book.cloud_downloaded===true?"cloudDownloaded":undefined;
}
export function bookReadLabel(book: ShelfBook) {
  const state = cloudStatus(book);
  const action = tr(state==="cloudDownloading"?"cloudDownloading":state==="cloudOnly"?"downloadAndOpen":"openBook");
  return [action, book.title, state && state!=="cloudDownloading" ? tr(state) : ""].filter(Boolean).join(" · ");
}
export function CloudMark(p:{book:ShelfBook}) {
  return <If when={cloudStatus(p.book)}>{status=>
    <Text accessible={false} testID={"cloud-status-"+p.book.id} tooltip={tr(status())}
      class="text-sm text-muted-foreground" style={{flexShrink:0}}>
      {status()==="cloudDownloading"?"…":status()==="cloudDownloaded"?"✓":"☁︎"}
    </Text>
  }</If>;
}
interface Face {actions:Actions;faceClass:string;style?:ViewStyle;children:JSX.Element}
function LocalFace(p:Face & {book:Book}) {
  const drag=p.actions.drag, grip=drag.book(()=>p.book.id);
  return <View {...grip.handlers} ref={grip.ref} role="button" accessible focusable testID={"book-"+p.book.id}
    accessibilityLabel={p.actions.choosing ? tr(p.actions.selected(p.book.id)?"deselectBook":"selectBook")+" · "+p.book.title : bookReadLabel(p.book)}
    accessibilityHint={drag.allowed()?ft("dragHint"):undefined}
    accessibilityState={{selected:p.actions.selected(p.book.id)}}
    onPress={e=>{if (grip.pressed() || e.clickCount===0) p.actions.open(p.book);}}
    onLongPress={()=>{grip.arm();p.actions.hold(p.book);}} onContextMenu={()=>{if (!drag.source() && !drag.held()) p.actions.details(p.book);}}
    class={p.faceClass} style={p.style}
    classList={{"bg-accent":p.actions.selected(p.book.id),"ring-2 ring-ring":drag.over()===p.book.id,"opacity-60":drag.source()===p.book.id}}>
    {p.children}
  </View>;
}
function BookFace(p:Face & {book:ShelfBook}) {
  return <If when={isCloudBook(p.book) ? null : p.book} else={
    <Button testID={"book-"+p.book.id} accessibilityLabel={bookReadLabel(p.book)}
      disabled={s.working()} onPress={()=>p.actions.open(p.book)} class={p.faceClass} style={p.style}>
      {p.children}
    </Button>
  }>{book=><LocalFace book={book()} actions={p.actions} faceClass={p.faceClass} style={p.style}>{p.children}</LocalFace>}</If>;
}
function Caption(p:{book:ShelfBook;dense?:boolean}) {
  return <View class="gap-1" style={{minWidth:0}}>
    <Text class="font-semibold text-foreground" style={{fontSize:16,lineHeight:21,numberOfLines:2,minHeight:p.dense?undefined:42}}>{p.book.title}</Text>
    <Text class="text-xs text-muted-foreground" style={{lineHeight:17,minHeight:17,numberOfLines:1}}>{p.book.authors || tr("unknownAuthor")}</Text>
  </View>;
}
export function readingProgress(book:ShelfBook) {
  if (book.percent>=100) return tr("finished");
  if (book.percent>0) return tr("coverProgress",{n:Math.min(99,Math.max(1,Math.round(book.percent)))});
  return lastReadAt(book,s.recent()[book.id])>0?tr("justStarted"):"";
}
function Progress(p:{book:ShelfBook;compact?:boolean;details:(b:Book)=>void;redownload:(b:CloudBook)=>void}) {
  const percent=()=>Math.max(0,Math.min(100,Math.round(p.book.percent)));
  return <View class="flex-row items-center gap-1" style={{minHeight:touchLayout()?44:28}}>
    <View class="flex-1 gap-1"><Text class="text-xs text-muted-foreground">{p.compact?p.book.format.toUpperCase():readingProgress(p.book) || p.book.format.toUpperCase()}</Text>
    <If when={!p.compact && p.book.percent>0}><View class="rounded-full bg-muted overflow-hidden" style={{height:3}}>
      <View class="bg-ring" style={{height:3,width:(percent()+"%") as `${number}%`}}/>
    </View></If></View>
    <CloudMark book={p.book}/>
    <If when={isCloudBook(p.book) ? null : p.book}>{book=><Button accessibilityLabel={tr("record")+" · "+book().title} onPress={()=>p.details(book())}
      class="items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      style={{minWidth:touchLayout()?44:32,minHeight:touchLayout()?44:28}}><Text class="font-semibold text-muted-foreground">···</Text></Button>}</If>
    <If when={isCloudBook(p.book) && p.book.docId ? p.book : null}>{book=><Button
      testID={"redownload-"+book().remoteId} accessibilityLabel={tr("downloadAgain")+" · "+book().title} tooltip={tr("downloadAgain")}
      disabled={s.working()} onPress={()=>p.redownload(book())}
      class="items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      style={{minWidth:touchLayout()?44:32,minHeight:touchLayout()?44:28}}>
      <Text class="font-semibold text-muted-foreground">↻</Text>
    </Button>}</If>
  </View>;
}
function Board(p:{width:number; material:Material}) {
  // The 640:72 frame sets the grain scale. Fill the rounded physical pixels
  // at fractional display densities so adjacent tiles meet without a gap.
  const tile=256;
  return <View accessibilityElementsHidden class="flex-row overflow-hidden"
    testID="shelf-board" style={{pointerEvents:"none",position:"absolute",left:0,right:0,bottom:0,height:tile*72/640}}>
    <Each of={Array.from({length:Math.ceil(p.width/tile)},(_,i)=>i)}>{()=>(
      <Image src={surfaces[p.material].image} style={{width:tile,height:tile*72/640,flexShrink:0,objectFit:"fill"}}/>
    )}</Each>
  </View>;
}
interface ShelfProps extends Actions {books:ShelfBook[];width:number;header:JSX.Element;empty:JSX.Element}
export function BookShelf(p:ShelfProps) {
  const edge=()=>phone()?6:12, gap=()=>phone()?12:20, count=()=>columns(p.width,phone());
  const jacket=()=>Math.max(24,(p.width-2*edge()-gap()*(count()-1))/count());
  const rows=computed(()=>{
    const books=p.books, size=count(), grouped:ShelfBook[][]=[];
    for(let i=0;i<books.length;i+=size)grouped.push(books.slice(i,i+size));
    return grouped;
  });
  return <If when={s.layout()==="grid"} else={
    <List class="flex-1" testID="book-results" ref={p.drag.viewport} scrollable={!p.drag.held() && !p.drag.source()} each={p.books} keyExtractor={b=>b.id} estimatedItemSize={90}
      header={p.header} empty={p.empty} contentStyle={{paddingHorizontal:inset(),paddingBottom:20}}>
      {book=><View class="flex-row items-center gap-3 py-2 border-b border-border">
        <BookFace book={book()} actions={p} faceClass="flex-1 flex-row items-center gap-3 rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
          <Cover book={book()} width={42}/><View class="flex-1" style={{minWidth:0}}><Caption book={book()} dense/></View>
        </BookFace>
        <View style={{width:phone()?101:142}}><Progress book={book()} details={p.details} redownload={p.redownload}/></View>
      </View>}
    </List>
  }>
    <List class="flex-1" testID="book-results" ref={p.drag.viewport} scrollable={!p.drag.held() && !p.drag.source()} each={rows()} keyExtractor={row=>row[0].id}
      estimatedItemSize={jacket()/ratio+147} header={p.header} empty={p.empty}
      contentStyle={{paddingLeft:inset(),paddingRight:inset(),paddingBottom:24,rowGap:16}}>
      {row=><View style={{width:p.width}}>
        <View style={{width:p.width,height:jacket()/ratio+40,backgroundColor:token(surfaces[s.material()].back),borderTopLeftRadius:4,borderTopRightRadius:4}}>
          <If when={!eink()} else={<View class="absolute bottom-0 left-0 right-0 border-b border-border"/>}><Board width={p.width} material={s.material()}/></If>
          <View class="flex-row items-end" style={{position:"absolute",left:edge(),bottom:23,gap:gap()}}>
            <Each of={row()} key={b=>b.id}>{book=>
              <BookFace book={book()} actions={p}
                faceClass={"rounded-sm origin-bottom focus-visible:ring-2 focus-visible:ring-ring active:opacity-90" + (eink()?"":" motion-safe:transition-transform duration-150 ease-out motion-safe:pointer-fine:hover:-translate-y-0.5 motion-safe:active:scale-[0.975]")}
                style={{width:jacket(),height:jacket()/ratio,boxShadow:[{x:1,y:2,blur:2,color:token("shelf-shadow")},{x:2,y:6,blur:9,color:token("ambient-shadow")}]}}>
                <Cover book={book()} width={jacket()}/>
                <If when={!eink()}><View accessible={false} style={{pointerEvents:"none",position:"absolute",top:0,bottom:0,left:2,width:4,
                  backgroundImage:"linear-gradient(90deg, rgba(255,255,255,0.26), rgba(29,22,16,0.13), transparent)"}}/></If>
                <If when={!p.choosing && readingProgress(book())}>{label=><View class="absolute bottom-2 left-2 rounded-md px-2 py-1"
                  style={{backgroundColor:token("ink-label"),pointerEvents:"none"}}>
                  <Text class="text-xs font-medium" style={{color:token("ink-label-text")}}>{label()}</Text>
                </View>}</If>
                <If when={p.choosing}><View class="absolute right-2 top-2 items-center justify-center rounded-full border-2"
                  classList={{"bg-primary border-primary":p.selected(book().id),"bg-card border-ring":!p.selected(book().id)}}
                  style={{width:24,height:24}}><Text class="font-semibold text-primary-foreground">{p.selected(book().id)?"✓":""}</Text></View></If>
              </BookFace>
            }</Each>
          </View>
        </View>
        <View class="flex-row pt-1" style={{paddingHorizontal:edge(),gap:gap()}}>
          <Each of={row()} key={b=>b.id}>{book=><View style={{width:jacket()}}>
            <Button accessibilityLabel={isCloudBook(book())?bookReadLabel(book()):book().title}
              disabled={isCloudBook(book()) && s.working()} onPress={()=>p.open(book())}
              class="rounded-sm focus-visible:ring-2 focus-visible:ring-ring"><Caption book={book()}/></Button>
            <Progress book={book()} details={p.details} redownload={p.redownload} compact/>
          </View>}</Each>
        </View>
      </View>}
    </List>
  </If>;
}
