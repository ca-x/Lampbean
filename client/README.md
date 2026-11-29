# Lampbean client

Lampbean is a Chinese and English ebook library for desktop, phones, tablets and browsers. The app follows the system language and appearance until you change them in Settings. Import your own files or choose **Import sample books** to read three complete original texts.

## Organize the shelf

- The style picker on the bookshelf changes the boards under the jackets. Choose light oak, dark walnut, matte steel, frosted glass or library green. The app remembers the material through restarts and switches between Grid and List.
- **Organize → Folders** creates nested folders, renames them and moves subtrees. The folder picker, breadcrumbs and up button navigate the tree. Each book has one folder. Deleting a folder returns its books and immediate subfolders to its parent.
- **Organize → Categories** creates and manages categories. Each book can have several. Combine a category with a folder or a title, author or format search. **Full text** searches inside documents.
- Hold a jacket or use **Organize → Select books**, then tap additional titles. **Move** files the selection into a folder or the shelf root. **Add category** adds the selection to an existing category. Both support up to 256 books per operation and return to the folder and filters you were using. A book's details also contains its individual filing and category actions.
- The list view keeps the same search, sorting and selection controls in a compact layout.

## Open a library

- **Native** opens a library in the platform's private app data directory on the first launch. The mixed Rust/TSX host starts the same reader API inside the app on a random loopback port. It exchanges the startup token once at `POST /api/v1/auth/local`. Local reading works without a network connection.
- **Server library** under Settings accepts an HTTP(S) origin and the account credentials for that server. The app remembers the server address. Its Bearer stays in process memory. Use **On this device** to return to the separate local library.
- **Web** opens the server's own origin and uses its HttpOnly session cookie. On an empty server the first account becomes the administrator. A local server's private startup link can also open the web shell.
- Web and native server mode save the signed-in owner's shelf metadata and folder tree in NSH Storage under that origin. If the server becomes unreachable, you can browse the saved shelf. The browser can reopen a previously cached reader. The native app needs a connection for a new server reader handoff, and can switch to its independent on-device library. Signing out or receiving an authorization error clears the saved shelf.
- Select a cover to read. Native readers, import and transfer pages receive a single-use cookie through `POST /api/v1/bridge`. The selected origin must match the returned handoff. The browser opens these pages directly under its current session. Returning to the shelf refreshes progress.
- Settings includes file-based font upload, OCR language and document selection, background task controls, device naming, sign-in session revocation, trash and account creation for administrators. OCR availability follows the installed engines and languages on the connected API host.

Phones keep bottom navigation in both orientations. On a short landscape phone, the shelf controls scroll with the books. Tablets use a sidebar in portrait and landscape and switch to the phone layout in split windows narrower than 600 logical points. Both keep touch targets at least 44 points. Desktop and mouse-driven browser windows switch layout at 640 and 1024 points. Covers use contain inside a 0.71 portrait frame. Grid titles have space for two lines. Desktop integrates the File, Edit and View menus, platform file-open events, and drag and drop. Use Cmd/Ctrl+O to import, Cmd/Ctrl+F to search, Cmd/Ctrl+1–5 for the five sections, and Cmd/Ctrl+R to refresh.

## Build

Use **NSH 0.7.2** and its matching platform components. Lampbean's app version is **0.1.0**. Run commands from the repository root with a Rust toolchain supporting edition 2024. The script accepts `NSH=/path/to/nsh` when the CLI is outside PATH.

```sh
nsh check client/web
nsh test client/web/App.test.tsx
nsh test client/web/Folders.test.tsx
nsh check client
nsh test client/App.test.tsx
client/scripts/package.sh web
cargo build --release --locked -p rd-api --bin rd-server
```

The pure TSX entry is `client/web/App.tsx`. The command regenerates `client/dist-web/` with the NSH runtime, content-addressed application code, icons, browser host and compressed variants. Regenerate it before compiling the server that embeds it. The browser host clears the standalone reader's offline owner when signing out. Generated output is ignored by Git.

### Linux

Install GTK 4 and WebKitGTK 6.0 with development metadata. The GTK runner loads the reader in WebKit. Build the native bundle, then launch its executable alongside its `nsh/` directory.

```sh
client/scripts/package.sh linux
client/.nsh/out/linux/Lampbean/Lampbean
```

The Linux archive is `dist/Lampbean-0.1.0-linux-x86_64.tar.gz` relative to this README. On x86_64 Arch Linux, the script also builds `dist/lampbean-0.1.0-1-x86_64.pkg.tar.zst` with makepkg. Install it using `sudo pacman -U client/dist/lampbean-0.1.0-1-x86_64.pkg.tar.zst` from the repository root. The package installs the desktop entry, icon and launcher.

### Android

Use JDK 17+, Android platform 36, Build Tools 36.0.0, NDK 27.2.12479018 and host libclang for bindgen. Set `ANDROID_HOME` to the SDK directory. Set `LIBCLANG_PATH` when the host libclang is outside the system search path.

```sh
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
rustup target add aarch64-linux-android x86_64-linux-android
nsh component add android
client/scripts/package.sh android
adb install -r client/dist/Lampbean-0.1.0-android-arm64-v8a-x86_64.apk
```

The default package contains both ABIs. For custom signing pass `--abi arm64-v8a,x86_64 --keystore FILE --key-alias ALIAS` and supply `NSH_KEYSTORE_PASSWORD` through the environment. NSH uses the Android debug key when no release key is supplied. The APK targets API 36, with API 26 as its minimum.

### iOS and Windows

On macOS with Xcode and the iOS SDK installed, install the `aarch64-apple-ios` target and run `client/scripts/package.sh ios` for the unsigned device app. Pass NSH's `--sign` and `--profile` options for a signed IPA. Use `ios-simulator` with the simulator target for the host architecture. On Windows, run `client/scripts/package.sh windows` with the MSVC toolchain. The embedded reader requires WebView2. The cross-build on Linux uses cargo-xwin and `x86_64-pc-windows-msvc`.

## Source layout

| Path | Responsibility |
| --- | --- |
| `App.tsx`, `ReaderSession.tsx` | Native entry, desktop commands, local binding and WebView session cleanup |
| `ext/lampbean-native/` | Long-lived Tokio runtime, local server bootstrap and file-open streaming |
| `web/App.tsx`, `web/browser-host.js` | Browser entry and same-origin reader sign-out |
| `web/src/` | Shared shelf, account, notes, statistics, transfer and settings screens, localization and typed API access |
| `web/src/generated-api.ts` | Types generated from the server's OpenAPI schema |
| `web/assets/`, `web/theme.json` | Product logo, section icons and semantic light/dark theme |
| `dist-web/`, `dist/` | Generated static site and local installable artifacts |
