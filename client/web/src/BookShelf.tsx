import { Desktop } from "./DesktopKit";
import { eink } from "./display";
import { Canvas, cleanup, computed, effect, Image, List, Path2D, signal, Text, token, View, type JSX, type ListRef, type ViewStyle } from "nsh";
import { Button, Select, Toggle, Toolbar } from "nsh/base";
import oak from "../assets/shelf-oak.png";
import walnut from "../assets/shelf-walnut.png";
import metal from "../assets/shelf-metal.png";
import glass from "../assets/shelf-glass.png";
import enamel from "../assets/shelf-enamel.png";
import oakBack from "../assets/shelf-back-oak.jpg";
import walnutBack from "../assets/shelf-back-walnut.jpg";
import { columns, isCloudBook, lastReadAt, layouts, materials, shelfDepths, type Book, type CloudBook, type Material, type ShelfBook } from "./model";
import * as s from "./service";
import { tr } from "./strings";
import { ft } from "./folder-strings";
import type { ShelfDrag } from "./ShelfDrag";
import { Action, Choice, Hint, inset, menuEdge, menuSurface, phone, SelectFace, touchLayout } from "./ui";

const surfaces = {
  oak, walnut, metal, glass, enamel
} as const;
const ratio = 0.71;

const layoutIcons = {
  grid:"M2 16.5h16 M3 14V4h3v10z M8 14V3h3v11z M13 5l2.6-.7 2.4 9.1-2.6.7z",
  gallery:"M3 2.5h5.5V9H3z M11.5 2.5H17V9h-5.5z M3 11.5h5.5V18H3z M11.5 11.5H17V18h-5.5z",
  list:"M2.5 4h1 M7 4h10.5 M2.5 10h1 M7 10h10.5 M2.5 16h1 M7 16h10.5",
} as const;
export function LayoutChoice() {
  const kit=Desktop();
  return <Toolbar accessibilityLabel={tr("layoutMenu")} class="flex-row rounded-lg border border-border bg-card">
    <Each of={layouts}>{layout=>
      <Toggle testID={"shelf-layout-"+layout()} pressed={s.layout()===layout()} accessibilityLabel={tr(layout())} tooltip={<Hint label={tr(layout())}/>}
        onChange={()=>s.chooseLayout(layout())} class="items-center justify-center rounded-md hover:bg-muted aria-pressed:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        style={{width:touchLayout()?44:36,height:touchLayout()?44:36}}>
        {kit ? <kit.Symbol name={layout()} selected={s.layout()===layout()} size={18}/> :
        <Canvas accessible={false} style={{width:20,height:20}} draw={ctx=>{
          ctx.strokeStyle=token(s.layout()===layout()?"accent-foreground":"muted-foreground");
          ctx.lineWidth=1.5;ctx.lineCap="round";ctx.lineJoin="round";
          ctx.stroke(new Path2D(layoutIcons[layout()]));
        }}/> }
      </Toggle>
    }</Each>
  </Toolbar>;
}

function MaterialSwatch(p:{material:Material}) {
  return <View accessible={false} class="rounded-sm overflow-hidden" style={{width:23,height:14,borderColor:token("floating-edge"),borderWidth:1}}>
    <Image src={surfaces[p.material]} style={{width:128,height:14.4,objectFit:"fill"}}/>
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

export function ShelfDepthChoice() {
  return <Choice label={tr("shelfDepth")} value={s.shelfDepth()}
    items={shelfDepths.map(value=>({value,title:value==="continuous"?tr("continuousShelves"):tr(value==="1"?"oneShelf":"severalShelves",{n:value})}))}
    change={value=>{const depth=shelfDepths.find(d=>d===value);if (depth) s.chooseShelfDepth(depth);}}/>;
}

export function Cover(p:{book:ShelfBook;width:number;height?:number;miniature?:boolean;onShelf?:boolean}) {
  const src=signal(""), aspect=signal(ratio);
  const maxHeight=()=>p.height ?? p.width/ratio;
  const width=()=>p.onShelf ? Math.min(p.width,maxHeight()*aspect()) : p.width;
  const height=()=>p.onShelf ? Math.min(maxHeight(),p.width/aspect()) : maxHeight();
  effect(()=>{
    const entry=p.book, conn=s.connection();
    src.set(""); aspect.set(ratio);
    if (!conn || s.offline()) return;
    const b=isCloudBook(entry) ? entry.docId && s.books().find(doc=>doc.id===entry.docId) : entry;
    if (!b || !b.cover_url) return;
    const path="/api/v1/docs/"+encodeURIComponent(b.id)+"/cover";
    if (URL.parse(b.cover_url,conn.origin)?.href!==conn.origin+path) return;
    const abort=new AbortController();let object="";
    cleanup(()=>{abort.abort();if(object)URL.revokeObjectURL(object);});
    void s.request(path.slice(7),{signal:abort.signal},conn).then(r=>r.blob()).then(blob=>{
      if(!abort.signal.aborted) {object=URL.createObjectURL(blob);src.set(object);}
    }).catch(()=>{});
  });
  return <View class="bg-muted" style={{width:width(),height:height(),borderRadius:2,
    boxShadow:p.onShelf && !eink() ? [{x:1,y:1,blur:2,color:token("contact-shadow")},{x:3,y:4,blur:6,color:token("ambient-shadow")}] : undefined}}>
    <View class="flex-1 rounded-sm overflow-hidden">
    <If when={src()} else={<View class="flex-1 border-ring"
      classList={{"justify-center border-l-2 px-1":!!p.miniature,"justify-between border-l-4 p-3":!p.miniature}}>
      <If when={!p.miniature}><Text class="text-xs text-muted-foreground">{p.book.format.toUpperCase()}</Text></If>
      <Text class="font-semibold text-foreground" classList={{"text-xs":!!p.miniature}}
        style={{numberOfLines:p.miniature?1:3}}>{p.miniature?Array.from(p.book.title)[0]:p.book.title}</Text>
    </View>}>
      <Image accessibilityLabel={p.book.title} src={src()} style={{width:"100%",height:"100%",objectFit:"contain",objectPosition:"center bottom"}}
        onLoad={e=>{if (p.onShelf && e.size.width>0 && e.size.height>0) aspect.set(e.size.width/e.size.height);}}
        onError={()=>{src.set("");aspect.set(ratio);}}/>
    </If></View>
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
    <Text accessible={false} testID={"cloud-status-"+p.book.id} tooltip={<Hint label={tr(status())}/>}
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
  return <View class="gap-1" classList={{"items-center":!p.dense}} style={{minWidth:0}}>
    <Text class="font-semibold text-foreground" style={{fontSize:p.dense?16:14,lineHeight:19,numberOfLines:2,textAlign:p.dense?"left":"center"}}>{p.book.title}</Text>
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
  return <View class="flex-row items-center gap-1" style={{minHeight:p.compact?0:touchLayout()?44:28}}>
    <View class="flex-1 gap-1" classList={{"items-center":!!p.compact}}>
      <If when={!p.compact || readingProgress(p.book)}><Text class="text-xs text-muted-foreground">{readingProgress(p.book) || p.book.format.toUpperCase()}</Text></If>
    <If when={!p.compact && p.book.percent>0}><View class="rounded-full bg-muted overflow-hidden" style={{height:3}}>
      <View class="bg-ring" style={{height:3,width:(percent()+"%") as `${number}%`}}/>
    </View></If></View>
    <CloudMark book={p.book}/>
    <If when={isCloudBook(p.book) || p.compact ? null : p.book}>{book=><Button accessibilityLabel={tr("record")+" · "+book().title} onPress={()=>p.details(book())}
      class="items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      style={{minWidth:touchLayout()?44:32,minHeight:touchLayout()?44:28}}><Text class="font-semibold text-muted-foreground">···</Text></Button>}</If>
    <If when={isCloudBook(p.book) && p.book.docId ? p.book : null}>{book=><Button
      testID={"redownload-"+book().remoteId} accessibilityLabel={tr("downloadAgain")+" · "+book().title} tooltip={<Hint label={tr("downloadAgain")}/>}
      disabled={s.working()} onPress={()=>p.redownload(book())}
      class="items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      style={{minWidth:touchLayout()?44:32,minHeight:touchLayout()?44:28}}>
      <Text class="font-semibold text-muted-foreground">↻</Text>
    </Button>}</If>
  </View>;
}
export function ShelfBoard(p:{width:number; miniature?:boolean}) {
  const height=()=>p.miniature ? (p.width<=32?2:4) : phone()?5:7;
  const tile=p.miniature?96:240;
  return <If when={!eink()} else={<View accessible={false} class="absolute bottom-0 left-0 right-0 bg-border" style={{height:p.miniature?2:1}}/>}>
    <View accessible={false} accessibilityElementsHidden testID={p.miniature?"folder-board":"shelf-board"}
      style={{pointerEvents:"none",position:"absolute",left:0,right:0,bottom:0,height:height(),borderRadius:2,
        boxShadow:p.miniature ? [{x:0,y:1,blur:2,color:token("ambient-shadow")}] :
          [{x:0,y:2,blur:2,color:token("contact-shadow")},{x:0,y:5,blur:7,color:token("ambient-shadow")} ]}}>
      <View class="flex-1 flex-row overflow-hidden rounded-sm">
        <Each of={Array.from({length:Math.ceil(p.width/tile)},(_,i)=>i)}>{()=>
          <Image src={surfaces[s.material()]} style={{width:tile,height:height(),flexShrink:0,objectFit:"fill"}}/>
        }</Each>
      </View>
    </View>
  </If>;
}
interface ShelfProps extends Actions {groupStart:number;changeGroup:(start:number)=>void;books:ShelfBook[];width:number;header:JSX.Element;empty:JSX.Element}
export function BookShelf(p:ShelfProps) {
  const edge=()=>phone()?4:12, gap=()=>phone()?8:16, count=()=>columns(p.width,phone());
  const slot=()=>Math.max(24,(p.width-2*edge()-gap()*(count()-1))/count());
  const jacket=()=>Math.min(phone()?112:174,slot()*0.84);
  const perGroup=()=>s.shelfDepth()==="continuous" ? 0 : Number(s.shelfDepth())*count();
  const pages=()=>perGroup() ? Math.ceil(p.books.length/perGroup()) : 1;
  const page=()=>perGroup() ? Math.max(0,Math.min(pages()-1,Math.floor(p.groupStart/perGroup()))) : 0;
  let grid:ListRef|undefined;
  function turn(offset:number) {
    p.changeGroup((page()+offset)*perGroup());
    grid?.scrollToOffset({offset:0,animated:false});
  }
  const rows=computed(()=>{
    const start=page()*perGroup(), books=p.books;
    const end=perGroup()?Math.min(books.length,start+perGroup()):books.length;
    const size=count(), grouped:ShelfBook[][]=[];
    for(let i=start;i<end;i+=size)grouped.push(books.slice(i,i+size));
    return grouped;
  });
  return <If when={s.layout()!=="list"} else={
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
    <List class="flex-1" testID="book-results" ref={ref=>{grid=ref;p.drag.viewport(ref);}} scrollable={!p.drag.held() && !p.drag.source()} each={rows()} keyExtractor={row=>row[0].id}
      estimatedItemSize={jacket()/ratio+100} header={p.header} empty={p.empty}
      contentStyle={{paddingLeft:inset(),paddingRight:inset(),paddingBottom:24,rowGap:12}}>
      {row=><View style={{width:p.width}}>
        <View style={{width:p.width,height:jacket()/ratio+(s.layout()==="gallery"?8:phone()?17:24)}}>
          <If when={s.layout()==="grid" && s.shelfBackboard()!=="off" && !eink()}>
            <Image testID="shelf-backboard" accessible={false} src={s.shelfBackboard()==="dark"?walnutBack:oakBack}
              style={{position:"absolute",left:0,top:0,width:p.width,height:jacket()/ratio+(phone()?17:24),
                objectFit:"cover",opacity:.78,borderRadius:6,pointerEvents:"none"}}/>
          </If>
          <If when={s.layout()==="grid"}><ShelfBoard width={p.width}/></If>
          <View class="flex-row items-end" style={{position:"absolute",left:edge(),bottom:s.layout()==="gallery"?0:eink()?1:phone()?4:6,gap:gap()}}>
            <Each of={row()} key={b=>b.id}>{book=>
              <View class="items-center justify-end" style={{width:slot()}}><BookFace book={book()} actions={p}
                faceClass={"items-center justify-end rounded-sm origin-bottom focus-visible:ring-2 focus-visible:ring-ring active:opacity-90" + (eink()?"":" motion-safe:transition-transform duration-150 ease-out motion-safe:pointer-fine:hover:-translate-y-0.5 motion-safe:active:scale-[0.975]")}
                style={{width:jacket(),height:jacket()/ratio}}>
                <Cover book={book()} width={jacket()} onShelf/>
                <If when={p.choosing}><View class="absolute right-2 top-2 items-center justify-center rounded-full border-2"
                  classList={{"bg-primary border-primary":p.selected(book().id),"bg-card border-ring":!p.selected(book().id)}}
                  style={{width:24,height:24}}><Text class="font-semibold text-primary-foreground">{p.selected(book().id)?"✓":""}</Text></View></If>
              </BookFace></View>
            }</Each>
          </View>
        </View>
        <View class="flex-row pt-2" style={{paddingHorizontal:edge(),gap:gap()}}>
          <Each of={row()} key={b=>b.id}>{book=><View style={{width:slot()}}>
            <Button selected={p.choosing && p.selected(book().id)}
              accessibilityLabel={p.choosing || isCloudBook(book()) ? book().title : tr("record")+" · "+book().title}
              disabled={isCloudBook(book()) && s.working()} onPress={()=>{const b=book();if (isCloudBook(b) || p.choosing) p.open(b);else p.details(b);}}
              class="justify-center rounded-sm focus-visible:ring-2 focus-visible:ring-ring" style={{minHeight:touchLayout()?44:36}}><Caption book={book()}/></Button>
            <Progress book={book()} details={p.details} redownload={p.redownload} compact/>
          </View>}</Each>
        </View>
      </View>}
    </List>
    <If when={perGroup()>0 && pages()>1}><View testID="shelf-pages" class="flex-row items-center justify-center gap-3 border-t border-border py-1">
      <Action label={tr("previousGroup")} disabled={page()===0} onPress={()=>turn(-1)}/>
      <Text accessibilityLiveRegion="polite" class="text-sm text-muted-foreground">{tr("groupPosition",{page:page()+1,total:pages()})}</Text>
      <Action label={tr("nextGroup")} disabled={page()+1>=pages()} onPress={()=>turn(1)}/>
    </View></If>
  </If>;
}
