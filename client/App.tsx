import process from "process";
import { cleanup, effect, keymap, mount, Picker, platform, Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Application, Menu, Window, type MenuItem } from "nsh/desktop";
import { LibraryHost } from "lampbean-native";
import { Camera, Share } from "nsh-extra";
import { Shell } from "./web/src/Shell";
import { Desktop } from "./web/src/DesktopKit";
import { desktopKit } from "./Desktop";
import * as s from "./web/src/service";
import { uploadProgress } from "./web/src/uploads";
import { sections, type Connection, type NativeLibrary, type Section } from "./web/src/model";
import { tr } from "./web/src/strings";
import { finishReaderSignOut, ReaderSession, signOutReader } from "./ReaderSession";

const host: NativeLibrary = {
  async open() {
    if (!process.dataDir) throw new Error(tr("missingStorage"));
    return JSON.parse(await LibraryHost.open(process.dataDir)) as Connection;
  },
  async importPath(path, conn) {
    const name=path.split(/[\\/]/).pop() || path;
    try { return await LibraryHost.importFile(path,conn.origin,conn.token,(phase,percent)=>uploadProgress(conn,name,phase,percent)); }
    catch (e) {
      const limit=/BOOK_LIMIT=(\d+)/.exec(e instanceof Error?e.message:String(e));
      if (limit) throw new Error(tr("bookLimit",{limit:Number(limit[1])/1048576}));
      throw e;
    }
  },
  async shareCard(path, title) { await Share.show({files:[path],title}); },
  cameraAvailable: () => Camera.available(),
  async scanOrigin(camera) {
    const image = camera
      ? await Camera.takePhoto({maxDimension:2048})
      : (await Picker.pickImages({maxDimension:2048, format:"compatible"}))[0];
    if (!image) return null;
    if (image.file.size > 12 * 1024 * 1024) throw new Error(tr("qrUnreadable"));
    const payload = await LibraryHost.readQr(new Uint8Array(await image.file.arrayBuffer()));
    if (!payload) throw new Error(tr("qrUnreadable"));
    return payload;
  },
  beforePage: finishReaderSignOut
};

const groups = ["file", "edit", "view"] as const;
type MenuGroup = typeof groups[number];

function showSection(section: Section) {
  if (s.destination()) s.closePage();
  s.go(section);
}

function menuItems(): Record<MenuGroup, MenuItem[]> {
  const signedIn = !!s.connection();
  const disabled = !signedIn || s.working() || s.offline();
  return {
    file: [
      {label: tr("importBooks"), shortcut: "mod+o", disabled, onSelect: () => void s.importFiles()},
      {label: tr("openTransfer"), disabled, onSelect: () => s.smallPage("transfer")}
    ],
    edit: [
      {role: "undo"}, {role: "redo"}, {type: "separator"},
      {role: "cut"}, {role: "copy"}, {role: "paste"}, {role: "selectAll"}
    ],
    view: [
      ...sections.map((section, i) => ({
        label: tr(section), shortcut: "mod+" + (i + 1), disabled: !signedIn,
        onSelect: () => showSection(section)
      })),
      {type: "separator"},
      {label: tr("search"), shortcut: "mod+f", disabled: !signedIn, onSelect: () => {
        if (s.destination()) s.closePage();
        s.findBook();
      }},
      {label: tr("sync"), shortcut: "mod+r", disabled: !signedIn || s.working(), onSelect: () => void s.refresh()},
      {label: tr("returnLibrary"), shortcut: "escape", disabled: !s.destination(), onSelect: s.closePage}
    ]
  };
}

function MenuBar() {
  const anchors: Partial<Record<MenuGroup, ViewRef>> = {};
  async function open(group: MenuGroup) {
    const anchor = await anchors[group]?.measure();
    const at = anchor && {x: anchor.pagePosition.x, y: anchor.pagePosition.y + anchor.bounds.size.height};
    await Menu.popup(menuItems()[group], at ?? undefined);
  }
  keymap.bind("f10", () => void open("file"));
  effect(() => {
    // Window model v2 attaches the application menu to the hidden app host
    // on GTK and Windows. Bind the enabled commands on the visible window.
    const active: Record<string, () => void> = {};
    for (const group of Object.values(menuItems())) {
      for (const item of group) {
        if ("shortcut" in item && item.shortcut && item.onSelect && !item.disabled)
          active[item.shortcut] = item.onSelect;
      }
    }
    return keymap.bind(active, {when: "always"});
  });
  return <View role="menubar" class="flex-row items-center bg-sidebar border-b border-border px-1">
    <Each of={groups}>{group => <View ref={node => { anchors[group()] = node; }}>
      <Button role="menuitem" testID={"menu-" + group()} accessibilityLabel={tr(group())} onPress={() => void open(group())}
        class="justify-center rounded px-3 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        style={{minHeight: 28}}>
        <Text class="text-sm text-sidebar-foreground">{tr(group())}</Text>
      </Button>
    </View>}</Each>
  </View>;
}

function DesktopCommands() {
  if (platform.os === "macos") {
    effect(() => {
      const items = menuItems();
      Menu.setApplicationMenu([
        {label: tr("appName"), submenu: [{role: "about"}, {role: "quit"}]},
        ...groups.map(group => ({label: tr(group), submenu: items[group]}))
      ]);
    });
    cleanup(() => Menu.setApplicationMenu(null));
  }
  cleanup(Application.on("openFiles", e => { void s.importPaths(e.paths); }));
  return <View class="flex-1 bg-background">
    <If when={platform.os === "linux" || platform.os === "windows"}><MenuBar/></If>
    <Desktop.Provider value={(platform.os==="macos" || platform.os==="linux" || platform.os==="windows")?desktopKit:null}>
      <Shell nativeHost={host} clearReader={signOutReader}/>
    </Desktop.Provider>
    <ReaderSession/>
  </View>;
}

mount(() => <Window id="main" title={tr("appName")}>{DesktopCommands}</Window>);
