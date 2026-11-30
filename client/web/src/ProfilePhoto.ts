import { Picker, type WebViewRef } from "nsh";
import type { Connection } from "./model";
import * as s from "./service";
import { tr } from "./strings";

export const profilePath = "/settings#account";

// Android's WebChromeClient does not implement the HTML file chooser.
// Arm one native pick only from the top document's actual photo button.
export function installPhotoPicker(origin:string) {
  return `(() => {
    if (window !== window.top || location.href !== ${JSON.stringify(origin+profilePath)} || window.lampbeanNativeAvatar) return;
    let lastClick = null;
    document.addEventListener("click", event => {
      lastClick = event.isTrusted && event.target instanceof Element && event.target.closest("button[data-lampbean-avatar-picker]")
        ? performance.now() : null;
    }, true);
    Object.defineProperty(window, "consumeLampbeanAvatarClick", {value:() => {
      const allowed = lastClick !== null && performance.now() - lastClick < 1500 && navigator.userActivation.isActive;
      lastClick = null;
      return allowed;
    }});
    Object.defineProperty(window, "lampbeanNativeAvatar", {value:true});
  })()`;
}

async function profileOwner(view:WebViewRef,origin:string,requireClick:boolean) {
  const result=await view.evaluate(`(async () => {
    if (window !== window.top || location.href !== ${JSON.stringify(origin+profilePath)}) return null;
    if (${requireClick} && !window.consumeLampbeanAvatarClick?.()) return null;
    const response = await fetch("/api/v1/me", {credentials:"same-origin", cache:"no-store", redirect:"error"});
    return response.ok ? (await response.json()).id : null;
  })()`,{timeout:5000});
  return result.value;
}

export async function pickProfilePhoto(view:WebViewRef,conn:Connection,stillOpen:()=>boolean) {
  const current=()=>stillOpen() && s.connection()===conn && !s.offline();
  if (!current() || await profileOwner(view,conn.origin,true)!==conn.user.id || !current()) return;
  const [image]=await Picker.pickImages({maxDimension:256,quality:0.9,format:"compatible"});
  if (!image || !current()) return;
  const file=image.file;
  if (!file.size || file.size>2*1024*1024 || !["image/png","image/jpeg","image/webp"].includes(file.type)) {
    throw new Error(tr("avatarImage"));
  }
  if (await profileOwner(view,conn.origin,false)!==conn.user.id || !current()) return;
  await s.request("/me/avatar",{method:"PUT",body:file,headers:{"Content-Type":file.type}},conn);
  if (current()) view.reload();
}
