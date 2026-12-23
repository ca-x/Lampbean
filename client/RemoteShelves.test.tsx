import { expect, open, test, type App, type OpenOptions } from "nsh/test";
import { downloadRequestId } from "./web/src/model";
import type { Book, RemoteBook } from "./web/src/model";

const origin="https://cloud-shelf.test", api=origin+"/api/v1";
const options={locale:"en",width:1080,height:700,platform:"linux",modules:{nsh:{"WebView.available":false}},
  storage:{"lampbean.mode":"remote","lampbean.server":origin}} satisfies OpenOptions;
const book:Book={id:"local",title:"Paper harbor",format:"epub",authors:"Lin",kind:"reflow",lang:"en",hash:"hash",pages:8,added_at:5,
  percent:0,deleted_at:null,size:623,cover_url:"",folder_id:null,last_read_at:null};
const cloud:RemoteBook={id:"cloud",source_id:"stars",source_name:"Star archive",provider:"webdav",path:"/Moon.epub",
  title:"Moon atlas",format:"epub",size:623,doc_id:null};
const imported={...book,id:"moon",title:cloud.title,cloud_downloaded:true};
const fixtures={
  [api+"/plugins/reading-plan"]:{body:{enabled:false,revision:0,plan:null}},
  [api+"/status"]:{body:{mode:"server",registered:true}}, [api+"/collections"]:{body:[]},
  [api+"/folders"]:{body:[]}, [api+"/annotations"]:{body:[]},
  ["POST "+api+"/auth/login"]:(req:{body?:string|null}) => {
    const name=JSON.parse(req.body!).name;
    return {body:{token:name+"-token",user:{id:name,name,role:"member"}}};
  },
  ["POST "+api+"/auth/logout"]:{status:204}
};
async function signIn(app:App,name:string) {
  await app.waitFor("label:Username");
  await app.type("label:Username",name);
  await app.type("label:Password","fixture-password");
  await app.press("Sign in");
}

async function chooseFolder(app:App,title="Shelf root") {
  await app.press("id:download-folder"); await app.press("text:"+title);
}

test("download request IDs work with the crypto API exposed on HTTP LAN origins",()=>{
  expect(downloadRequestId({getRandomValues:bytes=>bytes.fill(255)})).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  expect(downloadRequestId({})).toBe(undefined);
  expect(downloadRequestId({getRandomValues:()=>{throw new Error("unavailable");}})).toBe(undefined);
});

test("cloud books choose a folder and remain readable after the source is removed",async()=>{
  let downloaded=false, sourceEnabled=true, attempts=0;
  const paths:string[]=[], requestIds:string[]=[];
  const app=await open("./App.tsx",{...options,network:{...fixtures,
    [api+"/docs"]:()=>({body:downloaded?[book,imported]:[book]}),
    [api+"/folders"]:{body:[{id:"reference",name:"Reference",parent_id:null}]},
    [api+"/remote/books"]:req=>{
      expect(req.headers.authorization).toBe("Bearer Lin-token");
      return {body:sourceEnabled?[{...cloud,doc_id:downloaded?imported.id:null}]:[]};
    },
    ["POST "+api+"/remote/books/cloud/download"]:req=>{
      expect(req.headers.authorization).toBe("Bearer Lin-token");
      attempts++;
      const {request_id,...destination}=JSON.parse(req.body!);
      requestIds.push(request_id);
      expect(destination).toEqual(attempts===3?{folder_id:"reference",redownload:true}:{folder_id:null,redownload:false});
      if (attempts===1) return {status:503,body:{message:"The source is unavailable."}};
      downloaded=true;
      return {body:imported,delay:300};
    },
    ["POST "+api+"/bridge"]:req=>{
      expect(req.headers.authorization).toBe("Bearer Lin-token");
      paths.push(JSON.parse(req.body!).path);
      return {body:{url:"/bridge/once-"+paths.length}};
    }
  }});
  await signIn(app,"Lin");
  await app.waitFor("id:cloud-status-remote:cloud");
  await app.waitFor("label:Download and open · Moon atlas · Cloud only");
  expect(app.shows("id:cloud-status-local")).toBe(false);
  expect(app.shows("label:Book details · Moon atlas")).toBe(false);
  await app.press("id:book-remote:cloud");
  await app.waitFor("id:download-folder-dialog");
  expect(app.accessibility("id:confirm-cloud-download")?.disabled).toBe(true);
  expect(attempts).toBe(0);
  await chooseFolder(app);
  await app.press("id:confirm-cloud-download");
  await app.waitFor("text:Could not download “Moon atlas”. The source is unavailable.");
  expect(paths).toEqual([]);
  await app.press("id:confirm-cloud-download");
  await app.waitUntil(()=>app.openedUrls().length===1);
  await app.waitFor("label:Read · Moon atlas · Downloaded to this library");
  expect(app.shows("id:book-remote:cloud")).toBe(false);
  expect(app.count("id:book-moon")).toBe(1);
  expect(attempts).toBe(2);

  await app.press("id:open-remote-shelves");
  await app.waitFor("id:redownload-cloud");
  expect(app.shows("label:Read · Moon atlas · Downloaded to this library")).toBe(true);
  await app.press("id:redownload-cloud");
  await app.waitFor("id:download-folder-dialog");
  expect(app.accessibility("id:confirm-cloud-download")?.disabled).toBe(true);
  await chooseFolder(app,"Reference");
  await app.press("id:confirm-cloud-download");
  await app.waitUntil(()=>app.openedUrls().length===2);
  await app.press("id:open-download-history");
  await app.waitUntil(()=>app.openedUrls().length===3);

  await app.press("id:nav-settings");
  await app.press("id:settings-mcp");
  await app.waitUntil(()=>app.openedUrls().length===4);
  await app.press("id:settings-manage");
  await app.press("id:remote-shelves-settings");
  await app.waitUntil(()=>app.openedUrls().length===5);
  await app.press("id:reading-plan-settings");
  await app.waitUntil(()=>app.openedUrls().length===6);
  sourceEnabled=false;
  await app.press("id:settings-connection");
  await app.press("label:Refresh library");
  await app.waitUntil(()=>app.requests().filter(req=>req.url===api+"/remote/books").length===2);
  await app.press("id:nav-shelf");
  await app.waitFor("id:cloud-status-moon");
  await app.press("id:book-moon");
  await app.waitUntil(()=>app.openedUrls().length===7);
  expect(paths).toEqual(["/reader?id=moon&lang=en","/reader?id=moon&lang=en","/settings#download-history","/settings#mcp","/settings#plugins","/settings#reading-plan","/reader?id=moon&lang=en"]);
  expect(attempts).toBe(3);
  expect(requestIds[0]).toMatch(/^[\da-f-]{36}$/);
  expect(requestIds[1]).toBe(requestIds[0]);
  expect(requestIds[2]===requestIds[0]).toBe(false);
});

test("remote-only metadata is not saved with the native offline bookshelf",async()=>{
  const cache=await open("./App.tsx",{...options,network:{...fixtures,[api+"/docs"]:{body:[book,imported]},[api+"/remote/books"]:{body:[cloud]}}});
  await signIn(cache,"Lin");
  await cache.waitFor("id:book-remote:cloud");
  await cache.waitUntil(()=>Object.values(cache.storage()).some(value=>value.includes('"cloud_downloaded":true')));
  const storage=cache.storage();
  expect(JSON.stringify(storage).includes(cloud.source_name)).toBe(false);
  const offline=await open("./App.tsx",{...options,storage});
  await offline.waitFor("Offline · Saved bookshelf");
  await offline.waitFor("id:book-local");
  expect(offline.shows("id:cloud-status-local")).toBe(false);
  expect(offline.shows("id:book-remote:cloud")).toBe(false);
  expect(offline.shows("id:cloud-status-moon")).toBe(true);
  await offline.press("id:nav-settings");
  expect(offline.accessibility("id:settings-mcp")?.disabled).toBe(true);
  await offline.press("id:settings-manage");
  await offline.waitFor("id:remote-shelves-settings");
  expect(offline.accessibility("id:reading-plan-settings")?.disabled).toBe(true);
  expect(offline.accessibility("id:remote-shelves-settings")?.disabled).toBe(true);
  expect(offline.requests().some(req=>req.url.endsWith("/bridge"))).toBe(false);
});

test("the phone list source view follows soft deletion and restore",async()=>{
  let visible=true;
  const app=await open("./App.tsx",{...options,platform:"ios",width:390,height:844,
    storage:{...options.storage,"lampbean.layout":"list"},network:{...fixtures,
    [api+"/docs"]:()=>({body:visible?[book,imported]:[book]}),
    [api+"/remote/books"]:()=>({body:[{...cloud,doc_id:visible?imported.id:null}]})
  }});
  await signIn(app,"Lin");
  await app.waitFor("id:cloud-status-moon");
  expect(app.shows("id:book-remote:cloud")).toBe(false);
  await app.press("id:open-remote-shelves");
  await app.waitFor("id:redownload-cloud");
  await app.type("id:shelf-search","Moon");
  await app.waitFor("label:Read · Moon atlas · Downloaded to this library");
  visible=false;
  await app.setLifecycle("background"); await app.setLifecycle("active");
  await app.waitFor("label:Download and open · Moon atlas · Cloud only");
  expect(app.shows("id:redownload-cloud")).toBe(false);
  visible=true;
  await app.setLifecycle("background"); await app.setLifecycle("active");
  await app.waitFor("id:redownload-cloud");
  await app.waitFor("label:Read · Moon atlas · Downloaded to this library");
});

test("a pending native download cannot appear or open after an account switch",async()=>{
  let expired=false;
  const second={...book,id:"other-book",title:"Forest trails"};
  const app=await open("./App.tsx",{...options,network:{...fixtures,
    [api+"/docs"]:req=>req.headers.authorization==="Bearer Lin-token"
      ? expired ? {status:401} : {body:[book]} : {body:[second]},
    [api+"/remote/books"]:req=>({body:req.headers.authorization==="Bearer Lin-token"?[cloud]:[]}),
    ["POST "+api+"/remote/books/cloud/download"]:{body:imported,delay:1800}
  }});
  await signIn(app,"Lin");
  await app.waitFor("id:book-remote:cloud");
  await app.press("id:book-remote:cloud");
  await chooseFolder(app);
  await app.press("id:confirm-cloud-download");
  await app.waitFor("label:Downloading…");
  expired=true;
  await app.setLifecycle("background"); await app.setLifecycle("active");
  await signIn(app,"Morgan");
  await app.waitFor("id:book-other-book");
  await app.wait(1900);
  expect(app.shows("id:book-remote:cloud")).toBe(false);
  expect(app.shows("id:book-moon")).toBe(false);
  expect(app.requests().some(req=>req.url.endsWith("/bridge"))).toBe(false);
  expect(JSON.stringify(app.storage()).includes("Moon atlas")).toBe(false);
});

test("MCP settings opens in an authenticated WebView and returns to Settings",async()=>{
  let destination="";
  const app=await open("./App.tsx",{...options,modules:{nsh:{"WebView.available":true}},network:{...fixtures,
    [api+"/docs"]:{body:[book]},[api+"/remote/books"]:{body:[]},
    ["POST "+api+"/bridge"]:req=>{
      expect(req.headers.authorization).toBe("Bearer Lin-token");
      destination=JSON.parse(req.body!).path;
      return {body:{url:"/bridge/mcp-session"}};
    }
  }});
  await signIn(app,"Lin");
  await app.waitFor("id:nav-settings");
  await app.press("id:nav-settings");
  await app.press("id:settings-mcp");
  await app.waitFor("label:Back to shelf");
  expect(destination).toBe("/settings#mcp");
  expect(app.openedUrls().length).toBe(0);
  await app.press("label:Back to shelf");
  await app.waitFor("id:settings-mcp");
});

test("Reading time shows the account plan and omits it on older servers",async()=>{
  for(const supported of [true,false]) {
    const app=await open("./App.tsx",{...options,network:{...fixtures,
      [api+"/docs"]:{body:[]},[api+"/remote/books"]:{body:[]},
      [api+"/stats/daily"]:{body:[]},[api+"/stats/books"]:{body:[]},
      [api+"/plugins/reading-plan"]:supported?{body:{enabled:true,revision:2,plan:{name:"Morning study",minutes:20,today_seconds:480}}}:{status:404},
    }});
    await signIn(app,"Lin");
    await app.waitFor("id:nav-stats");await app.press("id:nav-stats");
    await app.waitUntil(()=>app.requests().some(r=>r.url===api+"/plugins/reading-plan"));
    if(supported) {
      await app.waitFor("8 of 20 min read");expect(app.shows("Morning study")).toBe(true);
      await app.waitFor("id:stats-reading-plan");
    } else {
      await app.press("id:nav-settings");await app.press("id:settings-manage");
      await app.waitFor("id:remote-shelves-settings");expect(app.shows("id:reading-plan-settings")).toBe(false);
    }
  }
});

test("an enabled online catalog opens through the active library's bridge",async()=>{
  const paths:string[]=[];
  const app=await open("./App.tsx",{...options,network:{...fixtures,
    [api+"/docs"]:{body:[book]},
    [api+"/remote/books"]:{body:[]},
    [api+"/remote/sources"]:{body:[{id:"catalog",name:"Catalog",provider:"zlibrary",enabled:true}]},
    ["POST "+api+"/bridge"]:req=>{
      expect(req.headers.authorization).toBe("Bearer Lin-token");
      paths.push(JSON.parse(req.body!).path);
      return {body:{url:"/bridge/online-catalog"}};
    }
  }});
  await signIn(app,"Lin");
  await app.press("id:open-remote-shelves");
  await app.waitFor("id:find-books-online");
  await app.press("id:find-books-online");
  await app.waitUntil(()=>app.openedUrls().length===1);
  expect(paths).toEqual(["/?shelf=remote&online=zlibrary&lang=en"]);
  expect(app.openedUrls()).toEqual([origin+"/bridge/online-catalog"]);
});

test("desktop search and layout survive a compact window and a return to the wide sidebar",async()=>{
  const app=await open("./App.tsx",{...options,network:{...fixtures,
    [api+"/docs"]:{body:[book]}, [api+"/remote/books"]:{body:[]}
  }});
  await signIn(app,"Lin");
  await app.waitFor("id:shelf-search");
  await app.press("id:shelf-layout-list");
  await app.keyboard.press("mod+f");
  await app.type("id:shelf-search","unknown");
  await app.waitFor("No matches");
  await app.setViewport(820,700);
  expect(app.value("id:shelf-search")).toBe("unknown");
  await app.press("Clear");
  await app.setViewport(1180,760);
  await app.waitFor("id:book-local");
  expect(app.value("id:shelf-search")).toBe("");
  expect(app.storage()["lampbean.layout"]).toBe("list");
});
