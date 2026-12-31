import { expect, open, test, type App, type OpenOptions } from "nsh/test";
import type { Book } from "./src/model";
import type { Schemas } from "./src/generated-api";

const base = "https://folders.example", api = base+"/api/v1";
const options = {platform:"web", locale:"en", width:900, height:980, modules:{nsh:{"UrlScheme.url":base+"/"}}} satisfies OpenOptions;
const seed: Schemas["Folder"][] = [
  {id:"coast",name:"沿岸书房",parent_id:null},
  {id:"logs",name:"航海记录",parent_id:"coast"},
  {id:"studio",name:"Studio",parent_id:null}
];
const book: Book = {
  id:"root-book",title:"Harbour",authors:"Lin",format:"epub",kind:"reflow",lang:"en",hash:"h",pages:9,added_at:4,
  percent:0,deleted_at:null,size:823,cover_url:"",folder_id:null,last_read_at:null
};
function fixture() {
  let folders=seed.map(f=>({...f})), books=[book,{...book,id:"nested",title:"沿着海岸整理的自然笔记与潮汐观察",folder_id:"logs"}];
  const network: NonNullable<Exclude<OpenOptions["network"],"live">> = {
    [api+"/status"]:{body:{mode:"server",registered:true}},
    [api+"/me"]:{body:{id:"owner",name:"Lin",role:"admin"}},
    [api+"/collections"]:{body:[{id:"coastal",name:"Coastal",doc_count:1}]},
    [api+"/collections/coastal/docs"]:()=>({body:books.filter(b=>b.id==="nested")}),
    [api+"/docs"]:()=>({body:books}),
    [api+"/uploads/limits"]:{status:404},
    [api+"/folders"]:()=>({body:folders}),
    ["POST "+api+"/folders"]:req=>{
      const v = JSON.parse(req.body!);
      const row = {id:"created",name:v.name,parent_id:v.parent_id};
      folders = folders.concat(row); return {body:row};
    },
    ["PATCH "+api+"/folders/created"]:req=>{
      const row = {...folders.find(f=>f.id==="created")!,...JSON.parse(req.body!)};
      folders=folders.map(f=>f.id===row.id ? row : f); return {body:row};
    },
    ["DELETE "+api+"/folders/created"]:()=>{
      const row=folders.find(f=>f.id==="created")!;
      books=books.map(b=>b.folder_id===row.id?{...b,folder_id:row.parent_id}:b);
      folders=folders.filter(f=>f.id!==row.id);
      return {status:204};
    },
    ["PUT "+api+"/reading-list/books"]:req=>{
      const change:Schemas["ReadingListUpdate"]=JSON.parse(req.body!);
      books=books.map(b=>change.doc_ids.includes(b.id)?{...b,read_later:change.read_later}:b);
      return {status:204};
    },
    ["PUT "+api+"/folders/books?report_empty=true"]:req=>{
      const move:Schemas["MoveBooksToFolder"]=JSON.parse(req.body!);
      books=books.map(b=>move.doc_ids.includes(b.id)?{...b,folder_id:move.folder_id}:b);
      return {status:204};
    }
  };
  return {network,folders:()=>folders,books:()=>books};
}
async function choose(app: App, trigger:string, word:string) {
  await app.press("id:"+trigger); await app.press("text:"+word);
}

test("nested folder navigation intersects categories and survives transport failure without exposing a previous owner",async()=>{
  const {network}=fixture();
  const app=await open("./App.tsx",{...options,network});
  await app.waitFor("id:folder-scope");
  await choose(app,"folder-scope","Shelf root");
  await app.waitFor("label:Open folder · 沿岸书房 · 1 folder");
  await app.waitFor("label:Open folder · Studio · 0 books");
  expect(app.layout("id:open-folder-studio >> id:folder-board")?.height).toBe(4);
  await app.press("id:open-folder-coast");
  await app.waitFor("label:Open folder · 航海记录 · 1 book");
  expect(app.layout("id:open-folder-logs >> id:folder-board")?.height).toBe(4);
  expect(app.shows("No books in this folder")).toBe(false);
  expect(app.shows("0 books")).toBe(false);
  await app.press("id:open-folder-logs");
  await app.waitFor("id:book-nested");expect(app.shows("id:book-root-book")).toBe(false);
  await app.press("id:folder-up");await app.waitFor("id:open-folder-logs");
  expect(app.shows("id:book-nested")).toBe(false);
  await app.press("label:Categories");await app.press("text:Coastal · 1");
  expect(app.layout("id:open-folder-logs >> id:folder-board")?.height).toBe(2);
  await app.press("id:open-folder-logs");await app.waitFor("id:book-nested");
  await app.waitUntil(()=>JSON.stringify(app.storage()).includes("航海记录"));
  const storage=app.storage();
  const offline=await open("./App.tsx",{...options,storage});
  await offline.waitFor("Offline · Saved bookshelf");await offline.waitFor("id:folder-scope");
  await choose(offline,"folder-scope","沿岸书房 / 航海记录");
  await offline.waitFor("id:book-nested");expect(offline.shows("id:book-root-book")).toBe(false);
  const switched=await open("./App.tsx",{...options,storage,network:{...network,[api+"/me"]:{body:{id:"other",name:"Wei",role:"member"}},
    [api+"/docs"]:{body:[]},[api+"/folders"]:{body:[]},[api+"/collections"]:{body:[]}}});
  await switched.waitFor("Your shelf is ready");expect(switched.shows("id:folder-scope")).toBe(false);
  expect(JSON.stringify(switched.storage()).includes("航海记录")).toBe(false);
});

test("create, rename, reparent, bulk and individual filing, then delete from the shelf",async()=>{
  const f=fixture(),app=await open("./App.tsx",{...options,network:f.network});
  await app.waitFor("id:folder-scope");await app.press("Organize");
  await choose(app,"folder-edit-location","沿岸书房");
  await app.press("id:folder-new");await app.type("id:folder-name","潮间带");await app.press("id:folder-save");
  await app.waitFor("id:folder-edit");expect(f.folders().find(f=>f.id==="created")?.parent_id).toBe("coast");
  await app.press("id:folder-edit");await app.clear("id:folder-name");await app.type("id:folder-name","季节记录");
  await choose(app,"folder-parent","Studio");await app.press("id:folder-save");
  await app.waitFor("id:folder-edit");expect(f.folders().find(f=>f.id==="created")).toEqual({id:"created",name:"季节记录",parent_id:"studio"});
  await app.press("Back");await choose(app,"folder-scope","All books");await app.press("Organize");
  await app.press("Select books");await app.press("Select all");await app.press("Move");
  await choose(app,"book-folder-destination","Studio / 季节记录");await app.press("id:book-folder-move");
  await app.waitFor("id:book-nested");expect(f.books().map(b=>b.folder_id)).toEqual(["created","created"]);
  await app.press("label:Book details · Harbour");await choose(app,"book-folder-destination","Shelf root");
  await app.press("id:book-folder-move");await app.waitFor("id:book-root-book");
  expect(f.books()[0].folder_id).toBe(null);
  await choose(app,"folder-scope","Studio / 季节记录");await app.press("Organize");
  await app.press("id:folder-edit");await app.press("id:folder-delete");await app.press("id:folder-confirm-delete");
  await app.waitFor("id:folder-new");
  expect(f.folders().some(f=>f.id==="created")).toBe(false);expect(f.books()[1].folder_id).toBe("studio");
  await app.press("Back");await app.waitFor("id:book-nested");expect(app.shows("id:book-root-book")).toBe(false);
});

test("read later from the selection toolbar and book details keeps folder membership",async()=>{
  const f=fixture(),app=await open("./App.tsx",{...options,width:390,network:f.network});
  await app.waitFor("id:book-root-book");expect(app.shows("id:bulk-read-later")).toBe(false);
  await app.press("Organize");await app.press("Select books");await app.press("Select all");
  await app.press("id:bulk-read-later");await app.waitUntil(()=>!app.shows("id:book-selection"));
  expect(f.books().map(b=>b.read_later)).toEqual([true,true]);
  await app.press("label:Book details · Harbour");await app.press("Remove from reading list");
  await app.waitFor("id:book-root-book");expect(f.books().map(b=>b.read_later)).toEqual([false,true]);
  expect(f.books().map(b=>b.folder_id)).toEqual([null,"logs"]);
});

test("an older server keeps all books and category management available",async()=>{
  const {network}=fixture();
  const app=await open("./App.tsx",{...options,width:390,locale:"zh-CN",network:{...network,[api+"/folders"]:{status:404}}});
  await app.waitFor("id:book-root-book");expect(app.shows("id:folder-scope")).toBe(false);
  await app.press("整理");await app.waitFor("分类名称");expect(app.shows("id:folder-new")).toBe(false);
});

test("folder triggers accept presses in the bottom padding on phones and wider layouts",async()=>{
  const {network}=fixture(), app=await open("./App.tsx",{...options,width:390,network});
  await app.waitFor("label:Folder");
  for (const width of [390,820,1280]) {
    await app.setViewport(width,900);
    const height=width<1024?44:36, bounds=app.layout("label:Folder")!;
    expect(bounds.height).toBeGreaterThanOrEqual(height);
    const active=app.shows("id:folder-root-crumb");
    await app.press("label:Folder",{position:{x:5,y:bounds.height-4}});
    await app.press("text:"+(active?"All books":"Shelf root"));
    expect(app.shows("id:folder-root-crumb")).toBe(!active);
  }
});

test("invalid folder operations preserve the selection and do not submit an oversized batch",async()=>{
  const {network}=fixture();
  const many=Array.from({length:257},(_,i)=>({...book,id:"archive-"+i}));
  const app=await open("./App.tsx",{...options,network:{...network,[api+"/docs"]:{body:many},
    ["POST "+api+"/folders"]:{status:409,body:{message:"folder name conflict"}}}});
  await app.waitFor("id:folder-scope");await app.press("Organize");await app.press("id:folder-new");
  await app.type("id:folder-name","Studio");await app.press("id:folder-save");
  await app.waitFor("A folder with this name already exists here.");expect(app.value("id:folder-name")).toBe("Studio");
  await app.press("Select books");await app.press("Select all");await app.press("Move");
  await choose(app,"book-folder-destination","Studio");await app.waitFor("Move up to 256 books at a time.");
  expect(app.enabled("id:book-folder-move")).toBe(false);
  expect(app.requests().some(r=>r.method==="PUT" && r.url.startsWith(api+"/folders/books"))).toBe(false);
});

function dragBetween(app:App, from:string, to:string) {
  const a=app.layout("id:"+from)!, b=app.layout("id:"+to)!;
  return app.drag("id:"+from,{x:b.x+b.width/2-a.x-a.width/2,y:b.y+b.height/2-a.y-a.height/2},{hold:660});
}

for (const device of [
  {platform:"android",width:390,height:844,layout:"grid"},
  {platform:"ios",width:390,height:844,layout:"gallery"},
  {platform:"ios",width:834,height:1112,layout:"list"},
  {platform:"linux",width:1200,height:900,layout:"grid"}
] as const) {
  test(device.platform+" "+device.layout+" groups two books by dragging and moves the last book up safely",async()=>{
    const f=fixture(), created={id:"pair",name:"Voyages",parent_id:"logs"};
    let shelf=[...f.books()], folders=[...f.folders()];
    let group: Schemas["GroupBooks"]|undefined, deletes=0;
    const moving="new-book", anchor="nested";
    const app=await open("./App.tsx",{...options,...device,storage:{"lampbean.layout":device.layout},network:{...f.network,
      [api+"/docs"]:()=>({body:shelf}),[api+"/folders"]:()=>({body:folders}),
      ["POST "+api+"/docs?name=Journey.txt"]:()=>{
        const doc={...book,id:moving,title:"Journey"}; shelf=shelf.concat(doc); return {status:201,body:doc};
      },
      ["POST "+api+"/folders/group"]:req=>{
        group=JSON.parse(req.body!);folders=folders.concat(created);
        shelf=shelf.map(b=>[anchor,moving].includes(b.id)?{...b,folder_id:created.id}:b);
        return {body:{folder:created,empty_folders:[]}};
      },
      ["PUT "+api+"/folders/books?report_empty=true"]:req=>{
        const body:Schemas["MoveBooksToFolder"]=JSON.parse(req.body!);
        shelf=shelf.map(b=>body.doc_ids.includes(b.id)?{...b,folder_id:body.folder_id}:b);
        return {body:{empty_folders:shelf.some(b=>b.folder_id===created.id)?[]:[created]}};
      },
      ["DELETE "+api+"/folders/pair?if_empty=true"]:()=>{
        deletes++;return {status:409,body:{message:"this folder is no longer empty"}};
      }
    }});
    await app.waitFor("id:book-"+anchor);
    app.onPick(()=>[{name:"Journey.txt",data:new TextEncoder().encode("Journey"),type:"text/plain"}]);
    await app.press("Import books");await app.waitFor("id:book-"+moving);
    await dragBetween(app,"book-"+moving,"book-"+anchor);await app.waitFor("id:group-dialog");expect(group).toBe(undefined);
    await app.press("id:group-cancel");await app.waitFor("id:book-"+moving);expect(group).toBe(undefined);
    await dragBetween(app,"book-"+moving,"book-"+anchor);await app.waitFor("id:group-folder-name");
    await app.type("id:group-folder-name","Voyages");await app.press("id:group-confirm");
    await app.waitFor("id:folder-crumb-pair");
    expect(group).toEqual({name:"Voyages",parent_id:"logs",anchor_id:anchor,doc_ids:[moving]});
    await dragBetween(app,"book-"+moving,"folder-up");
    await app.waitUntil(()=>shelf.find(b=>b.id===moving)?.folder_id==="logs");
    expect(app.shows("id:empty-folder-dialog")).toBe(false);
    await app.press("label:Book details · "+shelf.find(b=>b.id===anchor)!.title);
    await app.press("id:book-folder-up");await app.waitFor("id:empty-folder-dialog");
    expect(deletes).toBe(0);
    await app.press("id:delete-empty-folder");await app.waitFor("“Voyages” has new contents and was kept.");
    expect(deletes).toBe(1);expect(folders.some(folder=>folder.id===created.id)).toBe(true);
  });
}

test("grouping from the selection toolbar keeps one empty folder and removes the next after confirmation",async()=>{
  const f=fixture(), first={id:"first",name:"First",parent_id:null}, second={id:"second",name:"Second",parent_id:null};
  const grouped={id:"together",name:"Together",parent_id:null};
  let shelf=[book,{...book,id:"a",title:"Alpha",folder_id:first.id},{...book,id:"b",title:"Bravo",folder_id:second.id}];
  let folders=[first,second], submitted:Schemas["GroupBooks"]|undefined;
  const deleted:string[]=[];
  const app=await open("./App.tsx",{...options,network:{...f.network,
    [api+"/docs"]:()=>({body:shelf}),[api+"/folders"]:()=>({body:folders}),
    ["POST "+api+"/folders/group"]:req=>{
      submitted=JSON.parse(req.body!);folders=folders.concat(grouped);shelf=shelf.map(b=>({...b,folder_id:grouped.id}));
      return {body:{folder:grouped,empty_folders:[first,second]}};
    },
    ["DELETE "+api+"/folders/second?if_empty=true"]:()=>{deleted.push(second.id);folders=folders.filter(f=>f.id!==second.id);return {status:204};}
  }});
  await app.waitFor("id:book-root-book");await app.press("Organize");await app.press("Select books");await app.press("Select all");
  await app.press("id:group-selected");await app.waitFor("id:group-folder-name");
  await app.press("label:Use the folder of");await app.press("role:option[Harbour]");
  await app.type("id:group-folder-name","Together");await app.press("id:group-confirm");
  await app.waitFor("The last book has left “First”.");await app.press("id:keep-empty-folder");
  await app.waitFor("The last book has left “Second”.");
  expect(deleted).toEqual([]);await app.press("id:delete-empty-folder");await app.waitFor("id:folder-crumb-together");
  await app.waitUntil(()=>!app.shows("id:empty-folder-dialog"));
  expect(submitted?.anchor_id).toBe(book.id);expect(submitted?.doc_ids.slice().sort()).toEqual(["a","b"]);
  expect(submitted?.parent_id).toBe(null);expect(deleted).toEqual(["second"]);
  expect(folders.map(f=>f.id)).toEqual(["first","together"]);expect(app.shows("id:book-selection")).toBe(false);
});
