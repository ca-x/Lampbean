import { expect, open, test } from "nsh/test";

test("a returning native server reader signs in and can use the desktop menu",async()=>{
  const origin="https://lampbean.test";
  const user={id:"1",name:"Lin",role:"member"};
  const app=await open("./App.tsx",{platform:"linux",locale:"en",width:1080,height:700,
    storage:{"lampbean.mode":"remote","lampbean.server":origin},network:{
      [origin+"/api/v1/status"]:{body:{mode:"server",registered:true}},
      ["POST "+origin+"/api/v1/auth/login"]:{body:{token:"opaque",user}},
      [origin+"/api/v1/docs"]:(req)=>({status:req.headers.authorization==="Bearer opaque"?200:401,body:[]}),
      [origin+"/api/v1/collections"]:{body:[]},[origin+"/api/v1/folders"]:{body:[]},
      [origin+"/api/v1/annotations"]:{body:[]},
      [origin+"/api/v1/uploads/limits"]:{status:404},
      ["POST "+origin+"/api/v1/docs?name=Desk.txt"]:{status:201,body:{}}
    }});
  await app.waitFor("label:Username");await app.type("label:Username","Lin");await app.type("label:Password","fixture-password");
  await app.press("Sign in");await app.waitFor("Your shelf is ready");
  await app.waitFor("label:Server library · Open library connection settings");
  expect(app.shows("text:"+origin)).toBe(false);
  await app.press("id:sidebar-connection");
  await app.waitFor("text:"+origin);
  expect(app.shows("id:library-connection")).toBe(true);
  await app.keyboard.press("mod+2");await app.waitFor("No notes yet");
  await app.press("id:menu-view");await app.chooseMenuItem("Transfer");await app.waitFor("Send books to this library");
  await app.keyboard.press("mod+5");await app.waitFor("Preferences");
  await app.keyboard.press("mod+f");await app.waitFor("Your shelf is ready");
  app.onPick(()=>[{name:"Desk.txt",type:"text/plain",data:new TextEncoder().encode("Lampbean desktop file")}]);
  await app.keyboard.press("mod+o");await app.waitFor("Imported 1");
  expect(app.requests().some(r=>r.url.endsWith("/docs?name=Desk.txt") && r.headers.authorization==="Bearer opaque")).toBe(true);
  expect(app.shows("id:side-navigation")).toBe(true);
});

for (const platform of ["android","ios"] as const) {
  test(platform+" opens the exact note and picture preferences with fresh owner-bound tickets",async()=>{
    const origin="https://cards.test", base=origin+"/api/v1", user={id:"owner",name:"Lin",role:"member"};
    const paths:string[]=[], note={id:"海&山",doc_id:"book",type:"note",note:"Blue hour",quote:"The shore",color:"blue",tags:[],author_id:"owner",locator_start:{v:1,kind:"reflow",section:1}};
    const app=await open("./App.tsx",{platform,locale:"zh-CN",modules:{nsh:{"WebView.available":true}},
      storage:{"lampbean.mode":"remote","lampbean.server":origin},network:{
        [base+"/status"]:{body:{mode:"server",registered:true}},["POST "+base+"/auth/login"]:{body:{token:"session",user}},
        [base+"/docs"]:{body:[]},[base+"/collections"]:{body:[]},[base+"/folders"]:{body:[]},[base+"/annotations"]:{body:[note]},
        ["POST "+base+"/bridge"]:req=>{expect(req.headers.authorization).toBe("Bearer session");paths.push(JSON.parse(req.body!).path);return {body:{url:"/bridge/once-"+paths.length}};}
      }});
    await app.waitFor("label:用户名");await app.type("label:用户名","Lin");await app.type("label:密码","fixture-password");await app.press("登录");
    await app.waitFor("id:nav-notes");await app.press("id:nav-notes");
    await app.waitFor("id:export-note-card-"+note.id);await app.press("id:export-note-card-"+note.id);
    await app.waitUntil(()=>paths.length===1);
    if (platform==="ios") {await app.waitFor("id:card-browser");await app.press("id:close-card-page");}
    await app.press("id:nav-settings");await app.waitFor("id:note-card-preferences");await app.press("id:note-card-preferences");
    await app.waitUntil(()=>paths.length===2);
    expect(paths).toEqual(["/notes?card=%E6%B5%B7%26%E5%B1%B1&lang=zh-CN","/settings#note-cards"]);
    if (platform==="android") {await app.waitUntil(()=>app.openedUrls().length===2);expect(app.openedUrls()).toEqual([origin+"/bridge/once-1",origin+"/bridge/once-2"]);}
    else {await app.waitFor("id:card-browser");expect(app.openedUrls()).toEqual([]);}
  });
}
