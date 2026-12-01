import { expect, open, test, type OpenOptions } from "nsh/test";
import { resolveShelfBackboard, serverOrigin } from "./model";

const origin="https://reader.example";
const path=origin+"/api/v1";
const owner={id:"a",name:"Lin",nickname:"Mira",role:"member",tz:"UTC"};
const options:OpenOptions={platform:"web",locale:"en",width:390,height:844,modules:{nsh:{"UrlScheme.url":origin+"/"}}};
const core={
  [path+"/status"]:{body:{mode:"server",registered:true}},[path+"/me"]:{body:owner},
  [path+"/docs"]:{body:[]},[path+"/folders"]:{body:[]},[path+"/collections"]:{body:[]}
};

test("wood backing restores old choices and keeps explicit choices independent of shelf material",()=>{
  expect(resolveShelfBackboard("on","walnut")).toBe("dark");
  expect(resolveShelfBackboard("1","oak")).toBe("light");
  expect(resolveShelfBackboard("light","walnut")).toBe("light");
  expect(resolveShelfBackboard("dark","oak")).toBe("dark");
  for(const value of ["0","off","unknown",null]) expect(resolveShelfBackboard(value,"walnut")).toBe("off");
});

test("camera payloads and manually entered servers must identify a single HTTP origin",()=>{
  expect(serverOrigin("https://Reader.example:443/")).toBe(origin);
  expect(serverOrigin("http://[::1]:8080")).toBe("http://[::1]:8080");
  for(const input of ["file:///tmp/code","reader.example","//reader.example","https://@reader.example",
    origin+"?token=x",origin+"#",origin+"/api/..",origin+"\\secret",origin+"/bridge/code","https://name:pw@reader.example"]) {
    expect(serverOrigin(input)).toBe(null);
  }
});

test("settings save the authenticated time zone, keep device preferences available offline, and gate admin tabs",async()=>{
  let saved="";
  const app=await open("../App.tsx",{...options,network:{...core,
    ["PATCH "+path+"/me"]:req=>{
      saved=JSON.parse(req.body!).tz;return {body:{...owner,tz:saved}};
    },[path+"/fonts"]:{body:[]}
  }});
  await app.waitFor("label:Personal profile · Mira");await app.press("id:nav-settings");
  expect(app.shows("id:settings-accounts")).toBe(false);
  await app.press("label:E-ink mode");await app.press("text:On");
  await app.waitUntil(()=>JSON.stringify(app.storage()).includes("lampbean.eink"));
  await app.press("id:reader-fonts");await app.waitFor("Upload font");
  await app.press("id:reading-time-zone");await app.type("label:Search cities or time zones","Shanghai");
  await app.press("text:Asia/Shanghai");await app.waitFor("Saved");expect(saved).toBe("Asia/Shanghai");
  await app.waitUntil(()=>JSON.stringify(app.storage()).includes("Asia/Shanghai"));
  const cached=await open("../App.tsx",{...options,storage:app.storage()});
  await cached.waitFor("Offline · Saved bookshelf");await cached.press("id:nav-settings");
  await cached.waitFor("text:On");await cached.waitFor("text:Asia/Shanghai");expect(cached.shows("Preferences")).toBe(true);
});

test("notes keep unknown colors and offer edits only to their author in a mixed response",async()=>{
  const own={id:"one",author_id:owner.id,doc_id:"book",type:"note",color:"violet",seq:8,
    note:"Tide times",quote:"At dawn",tags:[],locator_start:{v:1,kind:"fixed",page:0}};
  let note=own,body:Record<string,unknown>={};
  const app=await open("../App.tsx",{...options,network:{...core,
    [path+"/annotations"]:()=>({body:[note,{...own,id:"two",author_id:"another"},{...own,id:"three",author_id:undefined}]}),
    ["PATCH "+path+"/docs/book/annotations/one"]:req=>{
      body=JSON.parse(req.body!);note={...note,...body};return {body:note};
    }
  }});
  await app.waitFor("id:nav-notes");await app.press("id:nav-notes");await app.waitFor("Edit note");
  expect(app.count("label:Edit note")).toBe(1);
  await app.press("label:Edit note");await app.type("id:note-draft"," again");await app.press("label:Save");
  await app.waitFor("Saved");expect(body.base_seq).toBe(8);expect(Object.hasOwn(body,"color")).toBe(false);
  await app.press("label:Edit note");await app.press("label:Blue");await app.press("label:Save");
  await app.waitFor("Saved");expect(body.color).toBe("blue");
});
