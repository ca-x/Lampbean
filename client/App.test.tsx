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
