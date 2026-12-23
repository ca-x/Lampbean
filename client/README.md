<h1><img src="../logo.png" width="72" height="72" align="absmiddle" alt=""> 灯豆阅读 · Lampbean clients</h1>

Lampbean has two interfaces for the same Rust library API. Installed desktop, phone and tablet apps use **Native Shell (NSH)** with Rust and TSX in this directory. Desktop uses `nsh-longbridge` and `nsh-icon` (Lucide set) via `Desktop.tsx`. The **public browser app uses React 19, Cloudflare Kumo and Kubai Icons** in the repository's `web/app/` directory. Open a library in either interface to import and read your own files. Settings offers Chinese and English, and light, dark and system appearance.

## Organize the shelf

- The style picker on the bookshelf changes the boards under the jackets. Choose light oak, dark walnut, matte steel, frosted glass or library green. Use the view icons to switch between Shelves, Covers and List. Covers displays the jackets without shelf boards. Both cover views offer one to four rows per group, with Previous group and Next group controls. Continuous scrolling is the default. The app remembers the material and grouping on this device through restarts and layout changes.
- **Organize → Folders** creates nested folders, renames them and moves subtrees. The folder picker, breadcrumbs and up button navigate the tree. Each book has one folder. Deleting a folder returns its books and immediate subfolders to its parent.
- **Organize → Categories** creates and manages categories. Each book can have several. Combine a category with a folder or a title, author or format search. **Full text** searches inside documents.
- Hold a jacket or use **Organize → Select books**, then tap additional titles. **Move** files the selection into a folder or the shelf root. **Add category** adds the selection to an existing category. Both support up to 256 books per operation and return to the folder and filters you were using. A book's details also contains its individual filing and category actions.
- The list view keeps the same search, sorting and selection controls in a compact layout.

## Open a library

- **Native** opens a library in the platform's private app data directory on the first launch. The mixed Rust/TSX host starts the same reader API inside the app on a random loopback port. It exchanges the startup token once at `POST /api/v1/auth/local`. Local reading works without a network connection.
- **Server library** under Settings accepts an HTTP(S) origin and the account credentials for that server. The app remembers the server address. Its Bearer stays in process memory. Use **On this device** to return to the separate local library.
- **Web** opens the React app on the server's origin and uses its HttpOnly session cookie. On an empty server the first account becomes the administrator. A local server's private startup link also opens the browser app. The connection row opens Settings, where you can view the active address.
- In native server mode, NSH Storage keeps the signed-in owner's shelf metadata and folder tree under the selected origin. If the server becomes unreachable, you can browse the saved shelf. The native app needs a connection for a new server reader handoff and can switch to its independent on-device library. Signing out or receiving an authorization error clears the saved shelf. The browser uses its own owner-scoped storage and can reopen a cached book.
- Select a cover to read. Native readers, import and transfer pages receive a single-use cookie through `POST /api/v1/bridge`. The selected origin must match the returned handoff. The browser opens these pages directly under its current session. Returning to the shelf refreshes progress.
- Settings includes file-based font upload, OCR language and document selection, background task controls, device naming, sign-in session revocation, trash and account creation for administrators. OCR availability follows the installed engines and languages on the connected API host.

Native phones keep bottom navigation in both orientations. On a short landscape phone, the shelf controls scroll with the books. Tablets use a sidebar in portrait and landscape and switch to the phone layout in split windows narrower than 600 logical points. Both keep touch targets at least 44 points. Native desktop windows switch layout at 640 and 1024 points. Covers keep their original proportions and rest on the shelf. Grid titles have space for two lines. Desktop integrates the File, Edit and View menus, platform file-open events and drag and drop. Use Cmd/Ctrl+O to import, Cmd/Ctrl+F to search, Cmd/Ctrl+1–5 for the five sections, and Cmd/Ctrl+R to refresh.

## Build

Run commands from the repository root. The native app uses **NSH 0.10.1** and its matching platform components. Lampbean's app version is **0.8.2**, build **18**. Use Node 22 and a Rust toolchain supporting edition 2024. Set `NSH=/path/to/nsh` when the CLI is outside PATH.

Build the hosted browser UI, reader and NSH companion assets before building the server on a fresh checkout.

```sh
python3 scripts/package.py web
cargo build --release --locked -p rd-api --bin rd-server
```

The npm build in `web/` produces the public React app in `web/assets/app/`. The NSH tooling also packages `client/web/App.tsx` into `client/dist-web/` for native development and compatibility tests. Both directories are generated. To check the native TSX app and rebuild its NSH browser test bundle, run the following.

```sh
nsh check client/web
nsh test client/web/App.test.tsx
nsh test client/web/Folders.test.tsx
nsh check client
nsh test client/App.test.tsx
client/scripts/package.sh web
```

### Linux

Install GTK 4 and WebKitGTK 6.0 with development metadata. The GTK runner loads the reader in WebKit. Build the native bundle, then launch its executable alongside its `nsh/` directory.

```sh
client/scripts/package.sh linux
client/.nsh/out/linux/Lampbean/Lampbean
```

The Linux archive is `dist/Lampbean-0.8.2-linux-x86_64.tar.gz` relative to this README. On x86_64 Arch Linux, the script also builds `dist/lampbean-0.8.2-1-x86_64.pkg.tar.zst` with makepkg. Install it using `sudo pacman -U client/dist/lampbean-0.8.2-1-x86_64.pkg.tar.zst` from the repository root. The package installs the desktop entry, icon and launcher.

### Android

Use JDK 17+, Android platform 36, Build Tools 36.0.0, NDK 27.2.12479018 and host libclang for bindgen. Set `ANDROID_HOME` to the SDK directory. Set `LIBCLANG_PATH` when the host libclang is outside the system search path.

```sh
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
rustup target add aarch64-linux-android x86_64-linux-android
nsh component add android
client/scripts/package.sh android
adb install -r client/dist/Lampbean-0.8.2-android-arm64-v8a-x86_64.apk
```

The default package contains both ABIs. For custom signing pass `--abi arm64-v8a,x86_64 --keystore FILE --key-alias ALIAS` and supply `NSH_KEYSTORE_PASSWORD` through the environment. NSH uses the Android debug key when no release key is supplied. The APK targets API 36, with API 26 as its minimum.

### iOS and Windows

On macOS with Xcode and the iOS SDK installed, install the `aarch64-apple-ios` target and run `client/scripts/package.sh ios` for the unsigned device app. Pass NSH's `--sign` and `--profile` options for a signed IPA. Use `ios-simulator` with the simulator target for the host architecture. On Windows, run `client/scripts/package.sh windows` with the MSVC toolchain. The embedded reader requires WebView2. The cross-build on Linux uses cargo-xwin and `x86_64-pc-windows-msvc`.

## Source layout

| Path | Responsibility |
| --- | --- |
| `App.tsx`, `ReaderSession.tsx` | Native entry, desktop commands, local binding and WebView session cleanup |
| `ext/lampbean-native/` | Long-lived Tokio runtime, local server bootstrap and file-open streaming |
| `../web/app/` | Hosted React and Kumo app, shelf, access flows, notebook, statistics, settings and administration |
| `../web/assets/app/` | Generated public browser application embedded by the Rust service |
| `web/App.tsx`, `web/browser-host.js` | NSH browser test entry and same-origin reader sign-out |
| `web/src/` | Native NSH screens shared with the TSX test entry, localization and typed API access |
| `web/src/generated-api.ts` | Types generated from the server's OpenAPI schema |
| `web/assets/`, `web/theme.json` | Product logo, section icons and semantic light/dark theme |
| `dist-web/`, `dist/` | Generated NSH site and local installable artifacts |
