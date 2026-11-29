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
  percent:0,deleted_at:null,size:823,cover_url:"",folder_id:null
};
function fixture() {
  let folders=seed.map(f=>({...f})), books=[book,{...book,id:"nested",title:"沿着海岸整理的自然笔记与潮汐观察",folder_id:"logs"}];
  const network: NonNullable<Exclude<OpenOptions["network"],"live">> = {
    [api+"/status"]:{body:{mode:"server",registered:true}},
    [api+"/me"]:{body:{id:"owner",name:"Lin",role:"admin"}},
    [api+"/collections"]:{body:[{id:"coastal",name:"Coastal",doc_count:1}]},
    [api+"/collections/coastal/docs"]:()=>({body:books.filter(b=>b.id==="nested")}),
    [api+"/docs"]:()=>({body:books}),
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
    ["PUT "+api+"/folders/books"]:req=>{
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
  await app.waitFor("id:open-folder-coast"); await app.press("id:open-folder-coast");
  await app.waitFor("id:open-folder-logs");await app.press("id:open-folder-logs");
  await app.waitFor("id:book-nested");expect(app.shows("id:book-root-book")).toBe(false);
  await app.press("id:folder-up");await app.waitFor("id:open-folder-logs");
  expect(app.shows("id:book-nested")).toBe(false);
  await app.press("label:Categories");await app.press("text:Coastal · 1");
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
  expect(app.requests().some(r=>r.method==="PUT" && r.url===api+"/folders/books")).toBe(false);
});
