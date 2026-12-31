<h1><img src="logo.png" width="72" height="72" align="absmiddle" alt=""> Lampbean</h1>

[简体中文](README.md)

Lampbean is a self-hostable reader for your own PDFs, ebooks and comics. Highlight passages, annotate a scan, and pick up a book on another device. The desktop, phone and tablet apps include a Rust service and can open a local library on first launch. To share a library across devices, sign in to the same server under **Settings → Library connection**. You can also open the server in a browser to read, review notes and check your reading time.

![Desktop bookshelf with three imported books](docs/screenshots/shelf-desktop-en.png)

[View the bookshelf in dark mode](docs/screenshots/shelf-desktop-dark-en.png)

This guide covers v0.9.0, native app build 21. [Release notes](docs/releases/v0.9.0.md#lampbean-v090)

## Open a library

Download the desktop apps, Android APK, Apple mobile builds and command-line tools from [GitHub Releases](https://github.com/ca-x/Lampbean/releases/latest). To host a library, start the published container image.

```sh
docker run -d --name lampbean -p 8080:8080 -v lampbean-data:/data ghcr.io/ca-x/lampbean:0.9.0
```

| Edition | Getting started |
| --- | --- |
| Desktop or mobile app | Open Lampbean and choose **Import books** and select your files. The app stores the local library in its private data directory. |
| LazyCat | Open the [Lampbean LPK](https://github.com/lazycat-contrib/lampbean-lzcapp/releases/latest) in the LazyCat client. Set the administrator credentials during deployment or use the wizard when you first open the library. |
| Standalone browser | Run `rd-local` and open the one-time URL printed in the terminal. It listens on a random loopback port. |
| Multi-user server | Run `rd-server --data-dir ./library` and visit `http://localhost:8080` to create the first administrator. Enter the server address on other devices. |
| Docker | Run `docker compose up --build -d` in the repository. Compose keeps the library in a named volume. |

To start the packaged image directly, load the archive and mount a volume.

```sh
gzip -dc dist/docker/lampbean-0.9.0-linux-amd64.tar.gz | docker load
docker run -d --name lampbean -p 8080:8080 \
  -v lampbean-data:/data lampbean:0.9.0
```

### Offline narration and personal voices

1. Enable Reading assistant in the web app under Settings → Plugins. A local user or server admin can accept the license and install NeuTTS Mini 1. Installation downloads about 128 MB of SHA-256 verified models from ModelScope. Docker includes the native runtime, data and voices in `/opt/neutts` and notices in `/usr/share/licenses/neutts`; models persist in `/data`. Other supported hosts also download an approximately 11 MB runtime from the Aliyun PyPI mirror or PyPI. Python is not required.
2. In Reading assistant → Read aloud, choose NeuTTS and a voice, then test and save. Under Personal voices, import 2–20 seconds of clear Chinese or English speech or record six seconds over HTTPS or localhost. Supply an exact transcript. Only use your own voice or one you have explicit permission to use. The recording goes to the library host. It encrypts the voice encoding and transcript per account and discards the recording. Each account can keep 16 voices. Switch away from an active voice before deleting it.
3. Synthesis and extraction work without internet and never fall back to the cloud. Remote clients still need a connection to the library host. Uninstalling affects all users but keeps voices and settings. Supported hosts require compatible CPUs on Linux glibc x64/arm64, Windows x64 or Apple Silicon. Connect to a supported server from static musl builds and mobile devices.

The [NeuTTS Open License 1.1](https://github.com/neuphonic/neutts/blob/v2.0.1/LICENSE) governs the engine, models and generated audio. Individuals or organizations with annual revenue of US$1 million or more should check licensing with Neuphonic before commercial use.

### Set up the server

An empty library opens the setup wizard at `/setup`. After you create the administrator account, readers sign in on the dedicated `/login` page. Administrators can create member accounts and issue single-use invitation codes.

For an unattended deployment, set the administrator name and password before the first start. Put the initial password in a UTF-8 file readable only by the service account, then run the server.

```sh
LAMPBEAN_ADMIN_USERNAME=admin \
LAMPBEAN_ADMIN_PASSWORD_FILE="$PWD/admin-password" \
  rd-server --data-dir ./library
```

You can supply `LAMPBEAN_ADMIN_PASSWORD` directly or use the password file. Set exactly one password source. An existing library uses the accounts in its database, so changing the initial credentials does not reset a password. In Docker, mount the file read-only and set `LAMPBEAN_ADMIN_PASSWORD_FILE` to its path inside the container, such as `/run/secrets/lampbean-admin`.

Use HTTPS at the reverse proxy for a public deployment. Open **Settings → Connections** on the server, scan the library QR code on another device and sign in. When viewing the page on localhost, enter a LAN or public address your phone can reach first. The code contains only the library address.

The same page lists your connected clients and identifies this device. Disconnecting a client signs out its reading windows as well. Open **Profile** in the upper right to edit your display name, photo and server password. Native apps can switch back to the books and notes in their local library.

## Reading and transfer

- Select **Reading · count** to see unfinished books in the current view. Select it again to restore the list. Opening **Continue reading** keeps the card on the shelf. Use × to dismiss it.
- In the browser, press `/` to focus shelf search. If a title or author search returns one book, press `Enter` to open it. In the reader, press `I` to show or hide your position in immersive mode. Tap the position at the bottom or press `G` to preview other locations. With the text area focused, press `?` for shortcuts.
- A new shelf starts empty. Import your first book from your device. Use **Shelf layout** to switch between the grid and the list. In the grid, open **Shelf style** to choose light oak, dark walnut, matte steel, frosted glass or library green. The app remembers your choices on this device.
- Give a book several categories and keep it in one folder. Drop one cover on another, name the new folder and both books move into it. You can also select several books and move them together. Long-press on a touch screen or use **Organize** to choose a destination with the keyboard.
- Within a folder, drop books on the parent or shelf root to move them out. After moving the last book, choose whether to keep the empty folder. Lampbean checks for books and subfolders again before deleting it. New contents added by another device keep the folder in place. Deleting a folder explicitly in folder management moves its books and immediate subfolders up one level.
- Choose **Read later** in book details or add several books while organizing. Filter by reading state to see the list. It syncs across the web and native apps for your account, independently of progress, categories and folders. Web book details can also open a book in a new window.
- In browsers with folder selection, web import scans subfolders. Choose formats and an optional destination before confirming. An Apple Books `.epub` directory becomes one book with its non-hidden files. No conversion tools are needed for these directories, `.mdz`, `.md.zip`, `.markdown.zip` or `.fbz` and `.fb2.zip` archives containing one FB2 document.
- Combine format filters with folders, categories and reading state. Import PDF, EPUB, TXT, Markdown, HTML, FB2, CBZ, image ZIPs, JPG, PNG, GIF, WebP, BMP and TIFF. DjVu requires DjVuLibre; DRM-free MOBI, AZW, AZW3 and PRC require Calibre. BLAKE3 deduplicates originals while each account owns its books, notes and progress.
- In EPUB, TXT and other reflowable books, choose **Reading settings → Page layout → Focus**. Move by passage with ↑ / ↓, the mouse wheel or side taps. Press Space for passage actions, `1` to underline, `2` to take a note or `3` to separate sentences temporarily. If the reading assistant is configured, use **Ask** to send just this passage as book context. You can also preview changes before applying a saved layout.
- New TXT imports use standalone Chinese chapter headings to build a table of contents. Choose facing pages or three columns for reflowable books. A smaller window or larger text reduces the column count automatically.
- For Markdown with images, zip the document and image folders together, for example `notes.md` referencing `![Chart](images/chart.png)`. With multiple documents, include a root `index.md` or `README.md` as the entry point. Only images inside the ZIP are loaded, never host files or remote URLs. Use `.cbz` for comics.
- For standalone UTF-8 Markdown up to 1 MiB, choose **Edit Markdown** in the reading tools. The preview scrolls with the source. Ctrl / ⌘ + S saves a copy to the current shelf without replacing the book or notes. Unsaved drafts last only until you leave the reader.
- Combine facing PDF pages with continuous or paged reading and optionally keep the original page colors. Choose **Recognize this page** to compare with the scan and copy or save corrections as a page note without replacing the OCR index.
- PDF supports selectable text, zoom, facing pages, margin trimming, column reading, contrast and experimental text reflow. OCR makes scanned pages selectable. EPUB settings include typeface, size, paragraph and line spacing, margins, alignment and writing direction.
- Select text to highlight it or add a solid, dashed, double or wavy underline. Tap an underline or its margin marker to change its color or stroke, select the original passage, add a thought, or delete the mark. The notebook groups entries by their last edit date in your reading time zone. Switch to the list or export your notes as Markdown or JSON.
- Open **Markup tools** to draw rectangles, lines or arrows, place a sticky note, or strike through selected text. Shapes in an EPUB stay anchored to their paragraph when the type size changes. Export a PDF copy with standard annotations while keeping the original.
- Choose **Quote card** below a note to preview and download a PNG. Select a built-in illustration, a personal picture or a plain text card. Long passages continue on additional cards. In **Settings → General → Quote cards**, add personal pictures and choose a default for this account on this device. A different picture selected in the export window applies to that export. On Android, the app opens card export and picture settings in the system browser so you can save the PNG.
- **Save for offline reading** stores a copy in the current browser. Reflowable books such as TXT and EPUB download in batches. Once saved, chapters open from local storage first. EPUB books keep their publication styles and embedded fonts. **Manage offline copy** removes local book files without deleting progress or notes. Pending edits replay when that account reconnects. Browser offline support requires HTTPS or localhost.
- Tap the middle of the page to show contents, progress, typography and bookmarks. Tap either side to turn. A first-read hint explains the zones on a phone. Under **Reading settings → Tap zones**, set the left and right zones independently to 15%–40% of the screen or restore equal thirds.
- Open the position in the reader footer to preview a chapter or page before jumping. Travel back and forward after opening a contents entry, search result or note. Enable a reading reminder and timed page turns independently.
- Enable e-ink mode in Settings or the reader’s appearance panel for higher contrast and static controls on this device. Save your typography choices as the defaults for new books.
- Find selected text in the book. Offline search shows how much text was available on this device. Results include the chapter or page. Filter the reader notebook by bookmarks, highlights or notes.
- Install a UTF-8 TSV dictionary in **Settings → Plugins**. Put one word, a tab and its definition on each line. Each account can install one dictionary on this device, up to 4 MiB and 32,000 entries. Enable it and choose **Look up** in a text selection. Lookups and definitions stay on the device.
- Phones use bottom navigation. Tablets use a sidebar and can show facing pages in landscape. Desktop supports keyboard paging, find and drag-and-drop import. Change the interface language in Settings.
- Upload and preview typefaces in **Settings → Fonts**. Open **Aa reading settings** in an EPUB or TXT book to select its typeface. Font management can return directly to the book you were reading.
- Open `/transfer` on the sending computer. Scan the code on another signed-in device, review the request and grant temporary upload access. Files upload in resumable chunks. In standalone mode, a receiver can open a ten-minute LAN session. The sending Lampbean app verifies the paired certificate. A book’s **Open on another device** code opens it for the same account.

<details>
<summary>View a PNG exported directly from a notebook entry</summary>

<img src="docs/screenshots/quote-card.png" width="430" alt="A Chinese quote card with the book title, author, tidal illustration, original passage and personal reflection">

</details>

![The same book on light oak, dark walnut, matte steel, frosted glass and library green shelves, from left to right](docs/screenshots/shelf-finishes.png)

| Desktop reader | Phone reader |
| --- | --- |
| ![English EPUB in the desktop reader](docs/screenshots/reader-en.png) | ![Chinese EPUB at phone size](docs/screenshots/reader-phone-zh.png) |

<details>
<summary>Phone and tablet bookshelves in the browser</summary>

| Phone with bottom navigation | Tablet with sidebar |
| --- | --- |
| ![Phone shelf with a resume strip](docs/screenshots/shelf-phone-zh.png) | ![Tablet shelf with a sidebar](docs/screenshots/shelf-tablet-zh.png) |

[Archive: native Android 15 emulator screenshots (v0.3.0)](https://github.com/ca-x/Lampbean/blob/6725cce3d0841b6918d538efbcce39aa9ae31e01/docs/screenshots/shelf-android.png)

</details>

| Desktop notebook | Connecting a phone |
| --- | --- |
| ![Reading notes in the native desktop app](docs/screenshots/notebook-desktop-en.png) | ![Library QR code and the current client in phone settings](docs/screenshots/connection-phone-en.png) |

![Chapter navigation in the reader](docs/screenshots/reader-contents.png)

<details>
<summary>View the dedicated sign-in page and the chapter list from the shelf</summary>

| Sign in to a self-hosted library | Jump to a chapter from book details |
| --- | --- |
| ![Chinese sign-in screen](docs/screenshots/login-zh.png) | ![Book details showing the current chapter in English](docs/screenshots/book-contents-en.png) |

</details>

The development notes cover implemented features, remaining requests and measurements of startup, rendering and large-book imports. [Reading feature inventory](docs/reading-features.md#english) · [Performance measurements](docs/performance.md)

## Remote bookshelves

The OPDS plugin accepts OPDS 1.x Atom and OPDS 2.0 JSON catalog URLs. A private feed can use a username and password. Browse catalog navigation and download books with direct acquisition links.

Enable a provider under **Settings → Plugins** and connect a storage folder. WebDAV accepts a server address and credentials or a token. S3-compatible storage has fields for the bucket, region, optional endpoint and access keys. Each additional provider exposes its own settings in the same list.

Z-Library starts disabled. Enable it in **Settings → Plugins**, then sign in with your own account or enter `remix_userid` and `remix_userkey` from an existing session. Use **Remote shelves → Find books online** to search for EPUB and PDF editions and choose a destination folder. Edit the connection to sign in again when a session expires.

Use **Add shelf** or **Edit connection** to enter an HTTPS mirror you trust. Each Z-Library connection can use a different mirror. When you change mirrors, sign in again or import a session for the new mirror. **Test connection** checks the mirror and account session.

HTTP, HTTPS, SOCKS5 and SOCKS5H proxies apply to sign-in, search and file downloads for the connection. Standalone libraries connect from the device and self-hosted libraries connect from the server. Administrators can set a proxy for their connection or configure the server default with `LAMPBEAN_ZLIBRARY_PROXY`. When a server default proxy is configured, members can use built-in mirrors and HTTPS origins approved with `LAMPBEAN_ZLIBRARY_MIRRORS`. Separate the origins with commas and restart the server to apply the list. For container deployments, use a proxy address reachable from the container.

Open **Remote shelves** from the bookshelf to browse by source. A cloud marks a remote book. Choose the library root or a folder before downloading. Use **Download again** to fetch a fresh copy. Identical content keeps its book ID and notes. Changed content is imported as another edition. Moving a local copy to Trash makes its cloud item available to download, and restoring the copy marks it downloaded again. You can clear **Download history** independently.

OneDrive uses Microsoft device authorization. A self-hosting administrator can register an Entra app for the desired Microsoft account types, enable public client flows and grant delegated `Files.Read`. Set `LAMPBEAN_ONEDRIVE_CLIENT_ID` so readers can sign in with a short code. Readers with their own registration may enter its public client ID in the form. Lampbean requests `offline_access` to renew access. [Microsoft device authorization flow](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-device-code)

Connection credentials are encrypted with `remote-storage.key` in the data directory. Protect and include it when moving or backing up the library. Standalone installations can use a NAS on the local network. The self-hosted server defaults to public network endpoints. Set `LAMPBEAN_REMOTE_ALLOW_PRIVATE=1` to let the server’s administrator account connect to private storage.

## Storage and runtime

**SQLite 3** is the default database, accessed through SeaORM in WAL mode. FTS5 indexes text. Transactions protect quota updates, synchronization history and idempotent writes. Local and server libraries use the same schema.

| Option | Purpose |
| --- | --- |
| `--data-dir` / `LAMPBEAN_DATA_DIR` | Contains `lampbean.sqlite3`, originals in `blobs/`, derivatives in `parsed/` and uploaded fonts in `fonts/`. By default the CLI uses the OS application data directory and a `local` or `server` subdirectory. |
| `--listen` / `LAMPBEAN_LISTEN` | Defaults to `0.0.0.0:8080` on the server. Standalone mode accepts only a loopback address. |
| `--cache-mib` / `LAMPBEAN_CACHE_MIB` | Disk budget for rendered pages, default 256 MiB. |
| `LAMPBEAN_MAX_BOOK_MIB` | Per-book original upload limit, 512 MiB by default. Set a value from 1 to 2048. The importer supports PDF and EPUB originals over 256 MiB. |
| `LAMPBEAN_SQLITE_DURABILITY` | WAL commits use `full` by default. Set `normal` to reduce disk synchronization at commit time. A power loss or operating system crash can then lose recent commits. |
| `LAMPBEAN_SQLITE_MMAP_MIB` | SQLite read mapping limit, from 0 to 64 MiB. Defaults to 64 on 64-bit Linux and 0 elsewhere. |
| `RUST_LOG` | Logging filter, for example `info`. |

For a consistent file backup, stop the process using the library and copy the whole data directory. A font can be up to 32 MiB. Plain text, individual images and originals that require a converter retain a 256 MiB limit. Each expanded archive entry can be up to 64 MiB, with a 512 MiB total. Allow extra space for upload staging, parsing and OCR.

Open **Administration → System status** to check page-cache hits and total requests, queued and running OCR jobs, library disk usage, and page cache usage and limit. The page shows “No requests yet” until the cache receives a request. Library disk usage is cached for five minutes. Administrators can also read the same figures at `/api/v1/admin/metrics`.

The reader ships Mozilla PDF.js for PDFs and Readium CSS for flowing publications. Typography controls include five weights, letter spacing, ligatures, and serif, sans-serif and rounded faces. Helix Mono, LXGW WenKai and Maple Mono CN are also bundled for offline use. On desktop or server, installing Poppler enables raster exports and precise word boxes. Install Tesseract and language data to recognize scans or export searchable PDFs. The Docker configuration includes English, Simplified Chinese and Japanese models. Calibre’s `ebook-convert` and DjVuLibre’s `ddjvu` handle legacy ebooks and DjVu. Standalone mobile apps can read natively supported formats. Connect to a server for external OCR tools.

## Build and package

Use stable Rust, Node.js 22 or later, npm, Python 3.12 or later, and NSH 0.11.0. Run these commands from the repository root.

```sh
# The installer prints the directory containing the nsh executable.
python3 scripts/install-nsh.py .build/nsh
# Add that directory to PATH, or set NSH to the full path of the executable.
python3 scripts/package.py binary
python3 scripts/package.py linux --prepared
python3 scripts/package.py docker
```

| Target | Command and prerequisites |
| --- | --- |
| CLI and Web | `python3 scripts/package.py binary` embeds the React and Kumo browser app and its reading resources, then archives both `rd-local` and `rd-server`. |
| Linux, Windows and macOS desktop | Run `python3 scripts/package.py linux`, `windows` or `macos` on the corresponding system. Linux requires GTK4 and WebKitGTK 6.0. Windows uses WebView2 and macOS uses WebKit. |
| Android phones and tablets | `python3 scripts/package.py android` builds one APK with arm64-v8a and x86_64. The workflow uses JDK 21, Android SDK 36, Build Tools 36.0.0, NDK 27.2.12479018, Clang and both Rust Android targets. Configure a keystore for distribution signing. |
| iPhone and iPad | Run `python3 scripts/package.py ios-simulator` on macOS with Xcode. Use `ios` for an unsigned device app. To produce an installable signed IPA, set `LAMPBEAN_IOS_IDENTITY` and `LAMPBEAN_IOS_PROFILE` and use `ios`. |
| Docker | `docker build -t lampbean:0.9.0 .` builds the server from source. It runs as UID 10001 and stores its library under `/data`. |

Platform archives are written to `dist/`. The [binary workflow](.github/workflows/package.yml) builds on each operating system and publishes `SHA256SUMS` with the downloads. The macOS ARM64 CLI archive is included if ready at publication time; the desktop app is independent. For iOS, choose the Apple Silicon simulator ZIP or the device ZIP for self-signing. A distribution certificate and provisioning profile enable the signed IPA.

The separate [Docker workflow](.github/workflows/docker.yml) builds and smoke-tests the server, pushes to GHCR, and provides the offline image in its `release-docker` artifact. Pushing a `v*` tag starts both workflows. For manual publication, select `publish` on `main` in each workflow separately. The binary workflow accepts `reuse_run` to recover packages from an earlier run with identical sources and all required checks passed.

## Connect a reading assistant

Create an MCP key in **Settings → MCP** and connect a client such as Codex to your library’s `/mcp` endpoint. Search your books, browse chapters and progress, revisit notes, or check reading activity. [Connection guide](docs/mcp.md#connect-an-mcp-client)

## Development

`crates/rd-format` imports documents, renders pages and runs OCR. `crates/rd-store` owns SQLite, accounts, library records, notes and synchronization. `crates/rd-api` serves the CLI and native hosts. `client/` holds the NSH desktop, phone and tablet interfaces. Desktop uses nsh-ui controls and Kubai icons via nsh-icon. `web/` contains the React, Kumo and Kubai Icons browser application and the reading, import and transfer pages shared with native WebViews.

```sh
python3 scripts/package.py web
cargo test --workspace --locked
cargo clippy --workspace --all-targets --all-features -- -D warnings
```

Use `/health` for a liveness check. Administrators can scrape `/metrics` for render times, cache counters and OCR queue depth. The API description is available at `/openapi.json`. [Apache License 2.0](LICENSE)
