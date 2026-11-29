import { cleanup, computed, effect, Image, List, signal, Text, token, View, type JSX } from "nsh";
import { Button, Select } from "nsh/base";
import oak from "../assets/shelf-oak.png";
import walnut from "../assets/shelf-walnut.png";
import metal from "../assets/shelf-metal.png";
import glass from "../assets/shelf-glass.png";
import enamel from "../assets/shelf-enamel.png";
import { columns, materials, type Book, type Material } from "./model";
import * as s from "./service";
import { tr } from "./strings";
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

export function Cover(p:{book:Book;width:number;height?:number}) {
  const src=signal("");
  effect(()=>{
    const b=p.book, conn=s.connection(), path="/api/v1/docs/"+encodeURIComponent(b.id)+"/cover";
    src.set("");
    if (!conn || s.offline() || !b.cover_url || new URL(b.cover_url,conn.origin).href!==conn.origin+path) return;
    const abort=new AbortController();let object="";
    cleanup(()=>{abort.abort();if(object)URL.revokeObjectURL(object);});
    void s.request(path.slice(7),{signal:abort.signal},conn).then(r=>r.blob()).then(blob=>{
      if(!abort.signal.aborted) {object=URL.createObjectURL(blob);src.set(object);}
    }).catch(()=>{});
  });
  return <View class="bg-muted overflow-hidden" style={{width:p.width,height:p.height??p.width/ratio,borderRadius:3}}>
    <If when={src()} else={<View class="flex-1 justify-between border-l-4 border-ring p-3">
      <Text class="text-xs text-muted-foreground">{p.book.format.toUpperCase()}</Text>
      <Text class="font-semibold text-foreground" style={{numberOfLines:3}}>{p.book.title}</Text>
    </View>}>
      <Image accessibilityLabel={p.book.title} src={src()} style={{width:"100%",height:"100%",objectFit:"contain"}} onError={()=>src.set("")}/>
    </If>
  </View>;
}
interface Actions {
  choosing:boolean;
  selected:(id:string)=>boolean;
  open:(book:Book)=>void;
  hold:(book:Book)=>void;
  details:(book:Book)=>void;
}
function readLabel(book:Book, actions:Actions) {
  return tr(actions.choosing ? actions.selected(book.id)?"deselectBook":"selectBook" : "openBook")+" · "+book.title;
}
function Caption(p:{book:Book;dense?:boolean}) {
  return <View class="gap-1" style={{minWidth:0}}>
    <Text class="font-semibold text-foreground" style={{fontSize:16,lineHeight:21,numberOfLines:2,minHeight:p.dense?undefined:42}}>{p.book.title}</Text>
    <Text class="text-xs text-muted-foreground" style={{lineHeight:17,minHeight:17,numberOfLines:1}}>{p.book.authors || tr("unknownAuthor")}</Text>
  </View>;
}
function Progress(p:{book:Book;compact?:boolean;details:(b:Book)=>void}) {
  const percent=()=>Math.max(0,Math.min(100,Math.round(p.book.percent)));
  return <View class="flex-row items-center gap-1">
    <Text class="text-xs text-muted-foreground">{p.book.format.toUpperCase()}</Text>
    <If when={!p.compact} else={<View class="flex-1"/>}><View class="flex-1 rounded-full bg-muted overflow-hidden" style={{height:3}}>
      <View class="bg-ring" style={{height:3,width:(percent()+"%") as `${number}%`}}/>
    </View>
    <Text class="text-xs text-muted-foreground">{percent()}%</Text></If>
    <Button accessibilityLabel={tr("record")+" · "+p.book.title} onPress={()=>p.details(p.book)}
      class="items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      style={{minWidth:touchLayout()?44:32,minHeight:touchLayout()?44:28}}><Text class="font-semibold text-muted-foreground">···</Text></Button>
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
interface ShelfProps extends Actions {books:Book[];width:number;header:JSX.Element;empty:JSX.Element}
export function BookShelf(p:ShelfProps) {
  const edge=()=>phone()?6:12, gap=()=>phone()?12:20, count=()=>columns(p.width,phone());
  const jacket=()=>Math.max(24,(p.width-2*edge()-gap()*(count()-1))/count());
  const rows=computed(()=>{
    const books=p.books, size=count(), grouped:Book[][]=[];
    for(let i=0;i<books.length;i+=size)grouped.push(books.slice(i,i+size));
    return grouped;
  });
  return <If when={s.layout()==="grid"} else={
    <List class="flex-1" testID="book-results" each={p.books} keyExtractor={b=>b.id} estimatedItemSize={90}
      header={p.header} empty={p.empty} contentStyle={{paddingHorizontal:inset(),paddingBottom:20}}>
      {book=><View class="flex-row items-center gap-3 py-2 border-b border-border" testID={"book-"+book().id}>
        <View role="button" accessible focusable accessibilityLabel={readLabel(book(),p)}
          accessibilityState={{selected:p.selected(book().id)}} onPress={()=>p.open(book())} onLongPress={()=>p.hold(book())}
          class="flex-1 flex-row items-center gap-3 rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          classList={{"bg-accent":p.selected(book().id)}} onContextMenu={()=>p.details(book())}>
          <Cover book={book()} width={42}/><View class="flex-1" style={{minWidth:0}}><Caption book={book()} dense/></View>
        </View>
        <View style={{width:phone()?101:142}}><Progress book={book()} details={p.details}/></View>
      </View>}
    </List>
  }>
    <List class="flex-1" testID="book-results" each={rows()} keyExtractor={row=>row[0].id}
      estimatedItemSize={jacket()/ratio+147} header={p.header} empty={p.empty}
      contentStyle={{paddingLeft:inset(),paddingRight:inset(),paddingBottom:24,rowGap:16}}>
      {row=><View style={{width:p.width}}>
        <View style={{width:p.width,height:jacket()/ratio+40,backgroundColor:token(surfaces[s.material()].back),borderTopLeftRadius:4,borderTopRightRadius:4}}>
          <Board width={p.width} material={s.material()}/>
          <View class="flex-row items-end" style={{position:"absolute",left:edge(),bottom:23,gap:gap()}}>
            <Each of={row()} key={b=>b.id}>{book=>
              <View role="button" accessible focusable accessibilityLabel={readLabel(book(),p)} testID={"book-"+book().id}
                onPress={()=>p.open(book())} onLongPress={()=>p.hold(book())} onContextMenu={()=>p.details(book())}
                accessibilityState={{selected:p.selected(book().id)}}
                class="rounded-sm origin-bottom focus-visible:ring-2 focus-visible:ring-ring active:opacity-90 motion-safe:transition-transform duration-150 ease-out motion-safe:pointer-fine:hover:-translate-y-0.5 motion-safe:active:scale-[0.975]"
                style={{width:jacket(),height:jacket()/ratio,boxShadow:[{x:1,y:2,blur:2,color:token("shelf-shadow")},{x:2,y:6,blur:9,color:token("ambient-shadow")}]}}>
                <Cover book={book()} width={jacket()}/>
                <View accessible={false} style={{pointerEvents:"none",position:"absolute",top:0,bottom:0,left:2,width:4,
                  backgroundImage:"linear-gradient(90deg, rgba(255,255,255,0.26), rgba(29,22,16,0.13), transparent)"}}/>
                <If when={book().percent>0 && !p.choosing}><View class="absolute bottom-2 left-2 rounded-md px-2 py-1"
                  style={{backgroundColor:token("ink-label"),pointerEvents:"none"}}>
                  <Text class="text-xs font-medium" style={{color:token("ink-label-text")}}>{book().percent>=100?tr("finished"):tr("coverProgress",{n:Math.min(99,Math.max(1,Math.round(book().percent)))})}</Text>
                </View></If>
                <If when={p.choosing}><View class="absolute right-2 top-2 items-center justify-center rounded-full border-2"
                  classList={{"bg-primary border-primary":p.selected(book().id),"bg-card border-ring":!p.selected(book().id)}}
                  style={{width:24,height:24}}><Text class="font-semibold text-primary-foreground">{p.selected(book().id)?"✓":""}</Text></View></If>
              </View>
            }</Each>
          </View>
        </View>
        <View class="flex-row pt-1" style={{paddingHorizontal:edge(),gap:gap()}}>
          <Each of={row()} key={b=>b.id}>{book=><View style={{width:jacket()}}>
            <Button accessibilityLabel={book().title} onPress={()=>p.open(book())}
              class="rounded-sm focus-visible:ring-2 focus-visible:ring-ring"><Caption book={book()}/></Button>
            <Progress book={book()} details={p.details} compact/>
          </View>}</Each>
        </View>
      </View>}
    </List>
  </If>;
}
