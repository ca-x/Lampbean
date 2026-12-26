import { expect, open, test } from "nsh/test";
import { bridgeUrl, columns, readerPath, serverOrigin, shelfSize, sortedBooks, type Book } from "./src/model";

const origin="https://library.test";
const user={id:"owner",name:"Lin",role:"admin"};
const book:Book={id:"b1",title:"A field notebook",authors:"M. Lin",format:"epub",kind:"reflow",lang:"en",hash:"h",pages:9,added_at:4,percent:18,deleted_at:null,size:823,cover_url:"",folder_id:null,last_read_at:null};
const core={
  [origin+"/api/v1/status"]:{body:{mode:"server",registered:true}},
  [origin+"/api/v1/me"]:{body:user},
  [origin+"/api/v1/docs"]:{body:[book]},
  [origin+"/api/v1/collections"]:{body:[]},
  [origin+"/api/v1/search?q=*"]:{body:[]},
};

test("phone, pad and desktop keep the library navigable as the window resizes",async()=>{
  const app=await open("./App.tsx",{platform:"web",modules:{"nsh":{"UrlScheme.url":origin+"/"}},locale:"en",width:390,height:844,network:core});
  await app.waitFor("id:bottom-navigation");
  expect(app.shows("id:sidebar-connection")).toBe(false);
  await app.waitFor("id:book-b1");
  await app.setViewport(820,1024);
  await app.waitFor("id:side-navigation");
  expect(app.count("id:bottom-navigation")).toBe(0);
  expect(app.shows("text:"+origin)).toBe(false);
  await app.press("label:Server library · Open library connection settings");
  await app.waitFor("text:"+origin);
  await app.waitFor("To use another library, open its address in your browser.");
  await app.press("id:nav-shelf");
  await app.setViewport(1200,780);
  await app.press("label:List");
  await app.type("id:shelf-search","unmatched");
  await app.waitFor("No matches");
  await app.press("Clear");
  await app.waitFor("id:book-b1");
});

test("the local web library opens its connection settings in Chinese and keeps the same shelf",async()=>{
  const app=await open("./App.tsx",{platform:"web",locale:"zh-CN",width:1140,height:760,
    modules:{nsh:{"UrlScheme.url":origin+"/"}},network:{...core,[origin+"/api/v1/status"]:{body:{mode:"local",registered:true}}}});
  await app.waitFor("text:灯豆阅读");
  await app.waitFor("label:本机书库 · 打开书库连接设置");
  expect(app.shows("text:"+origin)).toBe(false);
  await app.press("id:sidebar-connection");
  await app.waitFor("书籍和笔记保存在这台设备上。");
  await app.waitFor("text:"+origin);
  await app.press("id:nav-shelf");await app.waitFor("id:book-b1");
  expect(app.openedUrls()).toEqual([]);
});

test("a new Chinese library opens with an empty shelf and file import",async()=>{
  const app=await open("./App.tsx",{platform:"web",modules:{"nsh":{"UrlScheme.url":origin+"/"}},locale:"zh-CN",network:{
    ...core, [origin+"/api/v1/docs"]:{body:[]},
  }});
  await app.waitFor("书架已就绪");
  expect(app.shows("导入书籍")).toBe(true);
});

test("notes and reading time use authenticated collection data",async()=>{
  const app=await open("./App.tsx",{platform:"web",modules:{"nsh":{"UrlScheme.url":origin+"/"}},locale:"en",width:1000,network:{
    ...core,[origin+"/api/v1/annotations"]:{body:[{id:"n",doc_id:"b1",type:"note",quote:"Watch the tide",note:"Check at noon",tags:[],locator_start:{v:1,kind:"reflow",section:2}}]},
    [origin+"/api/v1/stats/daily"]:{body:[]},[origin+"/api/v1/stats/books"]:{body:[{doc_id:"b1",title:book.title,seconds:360}]}
  }});
  await app.waitFor("id:nav-notes");await app.press("id:nav-notes");await app.waitFor("Check at noon");
  await app.press("Go to passage");await app.waitUntil(()=>app.openedUrls().length>0);
  expect(app.openedUrls()).toEqual([origin+"/reader?id=b1&lang=en&page=2"]);
  await app.press("id:nav-stats");await app.waitFor("6 min");
});

test("search groups titles, passages, annotations and unclassified older hits without mislabelling an entry",async()=>{
  const locator={v:1,kind:"reflow",section:2}, base={doc_id:book.id,title:book.title,locator};
  const app=await open("./App.tsx",{platform:"web",width:834,height:1112,locale:"en",modules:{nsh:{"UrlScheme.url":origin+"/"}},
    network:{...core,[origin+"/api/v1/search?q=*"]:{body:[
      {...base,source:"metadata",quote:book.title},{...base,source:"part",quote:"A meadow"},
      {...base,source:"annotation",quote:"My observation"},{...base,quote:"Older result"}
    ]}}});
  await app.waitFor("id:shelf-search");expect(app.shows("Book text")).toBe(false);
  await app.type("id:shelf-search","field");
  expect(app.requests().some(request=>request.url.includes("/search?"))).toBe(false);
  await app.press("label:Search in");await app.press("text:Titles and full text");await app.waitFor("Other matches");
  for (const heading of ["Titles and authors","Book text","Annotations","Other matches"]) expect(app.shows(heading)).toBe(true);
  expect(app.count("text:"+book.title)).toBe(4);
  await app.press("text:My observation");await app.waitUntil(()=>app.openedUrls().length>0);
  expect(app.openedUrls()[0]).toBe(origin+"/reader?id=b1&lang=en&page=2");
  await app.press("Clear");await app.waitFor("id:book-b1");expect(app.shows("Other matches")).toBe(false);
});

test("a search preserves its query when expanding the folder scope and pages indexed matches",async()=>{
  const folder={id:"coast",name:"Coast",parent_id:null}, shore={...book,id:"shore",title:"Tides",folder_id:folder.id};
  const hit={doc_id:book.id,title:book.title,quote:"Field margin",source:"annotation",locator:{v:1,kind:"reflow",section:2}};
  const app=await open("./App.tsx",{platform:"web",width:1000,height:1000,locale:"en",modules:{nsh:{"UrlScheme.url":origin+"/"}},
    network:{...core,[origin+"/api/v1/docs"]:{body:[book,shore]},[origin+"/api/v1/folders"]:{body:[folder]},
      [origin+"/api/v1/search?q=*"]:req=>({body:req.url.endsWith("&offset=100")?[{...hit,doc_id:shore.id,source:"part",quote:"A field of salt"}]:Array.from({length:100},()=>hit)})
    }});
  await app.waitFor("id:folder-scope");await app.press("id:folder-scope");await app.press("text:Coast");
  await app.type("id:shelf-search","field");await app.waitFor("1 matching book is outside this scope.");
  await app.press("label:Search in");await app.press("text:Titles and full text");
  await app.waitFor("Find more matches");expect(app.shows("1 matching book is outside this scope.")).toBe(true);
  await app.press("Find more matches");await app.waitFor("A field of salt");
  await app.press("Search entire shelf");
  expect(app.value("id:shelf-search")).toBe("field");await app.waitFor("Book text");
  expect(app.shows("1 matching book is outside this scope.")).toBe(false);
});

test("a held jacket selects books, adds a category as a batch, and returns to the current folder",async()=>{
  const folder={id:"field",name:"Fieldwork",parent_id:null};
  const titles=[{...book,folder_id:folder.id},{...book,id:"b2",title:"绿色馆藏的长书名与沿岸水文笔记",folder_id:folder.id}];
  let submitted:string[]=[];
  const app=await open("./App.tsx",{platform:"web",locale:"en",width:390,height:844,modules:{nsh:{"UrlScheme.url":origin+"/"}},network:{
    ...core,[origin+"/api/v1/docs"]:{body:titles},
    [origin+"/api/v1/folders"]:{body:[folder]},
    [origin+"/api/v1/collections"]:()=>({body:[{id:"fieldnotes",name:"Nature",doc_count:submitted.length}]}),
    ["POST "+origin+"/api/v1/collections/fieldnotes/docs"]:req=>{submitted=JSON.parse(req.body!).doc_ids;return {status:204};},
  }});
  await app.waitFor("id:folder-scope");await app.press("id:folder-scope");await app.press("text:Fieldwork");
  await app.waitFor("id:folder-crumb-field");await app.longPress("id:book-b1");
  await app.waitFor("1 selected");expect(app.openedUrls()).toEqual([]);
  await app.press("label:Select · "+titles[1].title);await app.waitFor("2 selected");
  await app.press("id:bulk-add-category");await app.press("id:confirm-add-category");
  await app.waitFor("id:folder-crumb-field");await app.waitFor("Added 2 to Nature");
  expect(submitted.sort()).toEqual(["b1","b2"]);
  expect(app.shows("id:book-selection")).toBe(false);
  await app.press("Organize");await app.press("Select books");await app.waitFor("0 selected");
});

test("each shelf material persists across launches and grid/list switches",async()=>{
  const options={platform:"web" as const,locale:"en",modules:{nsh:{"UrlScheme.url":origin+"/"}},network:core};
  let app=await open("./App.tsx", options);
  for(const title of ["Dark walnut","Matte steel","Frosted glass","Library green","Light oak"]) {
    await app.press("id:nav-settings");
    await app.waitFor("id:shelf-style");await app.press("id:shelf-style");await app.press("text:"+title);
    await app.waitFor("text:"+title);
    await app.press("id:nav-shelf");await app.press("label:List");
    expect(app.shows("id:shelf-board")).toBe(false);
    await app.press("label:Shelves");await app.waitFor("id:shelf-board");
    app=await open("./App.tsx",{...options,storage:app.storage()});
    await app.press("id:nav-settings");
    await app.waitFor("text:"+title);
    await app.press("id:nav-shelf");
  }
});

test("server last_read_at orders the shelf and marks a book just started on another device",async()=>{
  const docs=[{...book,title:"Older",percent:40,added_at:3000,last_read_at:1400000000000},
    {...book,id:"newest",title:"Voyages",percent:0,added_at:1,last_read_at:1700000000000},
    {...book,id:"unopened",title:"Atlas",percent:0,added_at:9000,last_read_at:null}];
  const app=await open("./App.tsx",{platform:"web",locale:"en",width:880,height:1180,modules:{nsh:{"UrlScheme.url":origin+"/"}},
    storage:{"lampbean.layout":"list"},network:{...core,[origin+"/api/v1/docs"]:{body:docs}}});
  await app.waitFor("label:Continue reading · Voyages");await app.waitFor("Just started");
  expect(app.layout("id:book-newest")!.y).toBeLessThan(app.layout("id:book-b1")!.y);
  expect(app.layout("id:book-b1")!.y).toBeLessThan(app.layout("id:book-unopened")!.y);
  await app.press("label:Reading · 2");
  expect(app.shows("id:book-unopened")).toBe(false);
  await app.press("label:Reading · 2");await app.waitFor("id:book-unopened");
  await app.press("label:Reading status");await app.press("role:option[Unread]");
  await app.waitFor("id:book-unopened");expect(app.shows("id:book-newest")).toBe(false);
});

test("only a selected origin can receive native credentials and reader handoffs",()=>{
  expect(serverOrigin("https://library.test/")).toBe(origin);
  expect(serverOrigin("https://reader:pass@library.test")).toBe(null);
  expect(serverOrigin("https://library.test/path")).toBe(null);
  expect(bridgeUrl(origin,"/bridge/one-use")).toBe(origin+"/bridge/one-use");
  for (const bad of ["//other.test/bridge/x","https://reader@library.test/bridge/x","/reader","/bridge/../evil"]) {
    let rejected=false;try{bridgeUrl(origin,bad);}catch{rejected=true;}expect(rejected).toBe(true);
  }
  expect(readerPath("id/a","en",{v:1,kind:"fixed",page:0})).toBe("/reader?id=id%2Fa&lang=en&page=0");
  expect([shelfSize(390),shelfSize(640),shelfSize(1024)]).toEqual(["phone","pad","desktop"]);
  expect([shelfSize(844,"phone"),shelfSize(1366,"pad"),shelfSize(410,"pad")]).toEqual(["phone","pad","phone"]);
  expect(columns(295)).toBe(2);
  expect(sortedBooks([book,{...book,id:"b2",title:"Water",percent:80}],"","progress",{},"en")[0].id).toBe("b2");
});

test("a saved shelf survives transport failures at status, profile and document loading",async()=>{
  const options={platform:"web" as const,locale:"en",width:1180,height:760,modules:{nsh:{"UrlScheme.url":origin+"/"}}};
  const online=await open("./App.tsx",{...options,network:core});
  await online.waitFor("id:book-b1");
  await online.waitUntil(()=>JSON.stringify(online.storage()).includes("A field notebook"));
  const storage=online.storage(), statusUrl=origin+"/api/v1/status", meUrl=origin+"/api/v1/me";
  for (const network of [{},{[statusUrl]:core[statusUrl]},{[statusUrl]:core[statusUrl],[meUrl]:core[meUrl]}]) {
    const app=await open("./App.tsx",{...options,network,storage});
    await app.waitFor("Offline · Saved bookshelf");await app.waitFor("id:book-b1");
    await app.press("label:Server library · Offline · Open library connection settings");
    await app.waitFor("text:"+origin);await app.press("id:nav-shelf");await app.waitFor("id:book-b1");
  }
});

test("authorization errors invalidate a cached owner and signed out shelves stay private after restart",async()=>{
  const options={platform:"web" as const,locale:"en",modules:{nsh:{"UrlScheme.url":origin+"/"}}};
  const online=await open("./App.tsx",{...options,network:core});
  await online.waitUntil(()=>JSON.stringify(online.storage()).includes("A field notebook"));
  const storage=online.storage();
  for(const status of [401,403]) {
    const denied=await open("./App.tsx",{...options,storage,network:{...core,[origin+"/api/v1/me"]:{status,body:{message:"denied"}}}});
    await denied.waitFor("label:Username");
    expect(JSON.stringify(denied.storage()).includes("A field notebook")).toBe(false);
    const again=await open("./App.tsx",{...options,storage:denied.storage()});
    await again.waitFor("label:Username");expect(again.shows("id:book-b1")).toBe(false);
  }
  const offline=await open("./App.tsx",{...options,storage});
  await offline.waitFor("id:book-b1");await offline.press("id:nav-settings");await offline.press("Sign out");
  await offline.waitFor("label:Username");
  expect(JSON.stringify(offline.storage()).includes("A field notebook")).toBe(false);
  const other=await open("./App.tsx",{...options,modules:{nsh:{"UrlScheme.url":"https://other.test/"}},storage});
  await other.waitFor("label:Username");expect(other.shows("id:book-b1")).toBe(false);
  const switched=await open("./App.tsx",{...options,storage,network:{...core,
    [origin+"/api/v1/me"]:{body:{...user,id:"second"}},[origin+"/api/v1/docs"]:{body:[]}
  }});
  await switched.waitFor("Your shelf is ready");
  expect(JSON.stringify(switched.storage()).includes("A field notebook")).toBe(false);
});

test("About displays the installed version and opens only public release links",async()=>{
  const app=await open("./App.tsx",{platform:"web",locale:"en",width:1000,height:1000,modules:{nsh:{"UrlScheme.url":origin+"/"}},network:core});
  await app.waitFor("id:nav-settings"); await app.press("id:nav-settings"); await app.press("id:settings-about");
  await app.waitFor("Phones and tablets");
  const version=app.texts().map(value=>/^Version (.+) · Build (\d+)$/.exec(value)).find(match=>match)?.[1];
  expect(!!version).toBe(true);
  await app.press("Release notes");
  const files=["windows-x86_64.zip","macos.zip","linux-x86_64.tar.gz","android-arm64-v8a-x86_64.apk","ios.zip","ios-simulator.zip"];
  for (const file of files) await app.press("id:download-"+file);
  expect(app.openedUrls()).toEqual(["https://github.com/ca-x/Lampbean/releases/tag/v"+version,
    ...files.map(file=>"https://github.com/ca-x/Lampbean/releases/download/v"+version+"/Lampbean-"+version+"-"+file)]);
  expect(app.requests().some(req=>req.url.endsWith("/bridge"))).toBe(false);
});

test("native trash freezes confirmations, handles stale selections and permits restore",async()=>{
  let removed:string[][]=[], docs=[book,{...book,id:"later",title:"Another book"}];
  const app=await open("./App.tsx",{platform:"web",locale:"en",width:1000,height:1000,modules:{nsh:{"UrlScheme.url":origin+"/"}},network:{
    ...core,[origin+"/api/v1/trash"]:()=>({body:docs}),
    ["DELETE "+origin+"/api/v1/trash"]:req=>{
      const ids=JSON.parse(req.body!).doc_ids as string[];
      removed.push(ids);
      if (ids.some(id=>!docs.some(d=>d.id===id))) return {status:404};
      docs=docs.filter(d=>!ids.includes(d.id)); return {status:204};
    },
    ["POST "+origin+"/api/v1/trash/extra/restore"]:()=>{docs=docs.filter(d=>d.id!=="extra");return {status:204};}
  }});
  await app.waitFor("id:nav-settings");await app.press("id:nav-settings");await app.press("id:settings-manage");await app.press("Trash");
  await app.waitFor("id:trash-delete-b1");await app.press("id:trash-delete-b1");
  await app.waitFor("Permanently delete “A field notebook”, including its notes and reading progress?");
  await app.keyboard.press("Enter"); expect(app.shows("id:purge-dialog")).toBe(false); expect(removed).toEqual([]);
  await app.press("id:trash-delete-b1");await app.press("id:purge-confirm");await app.waitUntil(()=>!app.shows("id:trash-delete-b1"));
  expect(removed).toEqual([["b1"]]);
  await app.press("id:trash-empty"); await app.waitFor("id:purge-dialog");
  docs=[]; await app.press("id:purge-confirm"); await app.waitFor("The trash has changed. Cancel and choose the books again.");
  expect(app.enabled("id:purge-confirm")).toBe(false);
  await app.press("id:purge-cancel");
  docs=[book,{...book,id:"second",title:"Second book"}];
  await app.press("id:settings-general"); await app.press("id:settings-manage"); await app.waitFor("id:trash-empty");
  await app.press("id:trash-empty");await app.waitFor("Permanently delete 2 books, including their notes and reading progress?");
  docs=docs.concat({...book,id:"extra",title:"Newly trashed"}); await app.press("id:purge-confirm");
  await app.waitFor("Newly trashed"); expect(removed).toEqual([["b1"],["later"],["b1","second"]]);
  await app.press("Restore");await app.waitFor("Trash is empty");
});

test("shelf groups count responsive rows, persist independently of layout, and reset on a new search",async()=>{
  const docs=Array.from({length:18},(_,i)=>({...book,id:"r"+i,title:"Volume "+String(i+1).padStart(2,"0"),added_at:18-i,percent:0}));
  const options={platform:"web" as const,width:390,height:844,locale:"en",modules:{nsh:{"UrlScheme.url":origin+"/"}},
    network:{...core,[origin+"/api/v1/docs"]:{body:docs},[origin+"/api/v1/folders"]:{body:[]}}};
  let app=await open("./App.tsx",options);
  async function chooseDepth(label:string) {
    await app.press("id:nav-settings");
    await app.waitFor("Bookshelf display");
    await app.press("label:Shelves per group"); await app.press("text:"+label);
    await app.press("id:nav-shelf");
  }
  await app.waitFor("id:book-r0");
  expect(app.shows("id:shelf-pages")).toBe(false);
  expect(app.shows("label:Shelves per group")).toBe(false);
  for(const depth of [1,2,3,4]) {
    await chooseDepth(depth+(depth===1?" shelf":" shelves"));
    const total=Math.ceil(docs.length/(3*depth));
    await app.waitFor("1 of "+total); expect(app.enabled("Previous group")).toBe(false);
    await app.press("Next group"); await app.waitFor("id:book-r"+(3*depth));
    expect(app.shows("id:book-r0")).toBe(false);
    await app.press("Previous group"); await app.waitFor("id:book-r0");
  }
  await chooseDepth("1 shelf");
  for(let page=1;page<6;page++)await app.press("Next group");
  await app.waitFor("6 of 6"); expect(app.enabled("Next group")).toBe(false);
  await app.press("label:Book details · Volume 16");await app.press("Back");
  await app.waitFor("6 of 6");
  await app.type("id:shelf-search","Volume 01");await app.waitFor("id:book-r0");expect(app.shows("id:shelf-pages")).toBe(false);
  await app.press("Clear");await app.waitFor("1 of 6");
  await app.setViewport(1280,900);
  const usable=app.layout("id:book-results")!.width-2*34, perRow=columns(usable,false);
  await app.waitFor("1 of "+Math.ceil(docs.length/perRow));await app.press("Next group");await app.waitFor("id:book-r"+perRow);
  await app.press("label:List");await app.waitFor("id:book-r0");
  expect(app.shows("id:shelf-pages")).toBe(false);expect(app.shows("label:Shelves per group")).toBe(false);
  await app.press("label:Covers");await app.waitFor("id:book-r0");
  expect(app.shows("id:shelf-board")).toBe(false);
  expect(app.accessibility("label:Covers")?.pressed).toBe("true");
  app=await open("./App.tsx",{...options,storage:app.storage()});await app.waitFor("1 of 6");
  expect(app.accessibility("label:Covers")?.pressed).toBe("true");
  await app.press("Next group");await app.waitFor("id:book-r3");
  await app.press("label:Shelves");await app.waitFor("id:shelf-board");await app.waitFor("2 of 6");
  await app.press("label:Covers");await app.waitFor("2 of 6");
  await chooseDepth("Continuous");
  expect(app.shows("id:shelf-pages")).toBe(false);
  await app.press("id:nav-settings");await app.press("label:Wood backing");await app.press("text:Dark wood");
  await app.press("id:nav-shelf");await app.press("label:Shelves");await app.waitFor("id:shelf-backboard");
  await app.press("label:Covers");expect(app.shows("id:shelf-backboard")).toBe(false);
  app=await open("./App.tsx",{...options,storage:app.storage()});
  await app.waitFor("id:nav-settings");await app.press("id:nav-settings");await app.waitFor("text:Dark wood");
  await app.press("label:Wood backing");await app.press("text:Light wood");
  await app.press("id:nav-shelf");await app.press("label:Shelves");await app.waitFor("id:shelf-backboard");
  await app.press("id:nav-settings");await app.press("label:Wood backing");await app.press("text:No backing");
  await app.press("id:nav-shelf");await app.waitFor("id:shelf-board");
  expect(app.shows("id:shelf-backboard")).toBe(false);
});
