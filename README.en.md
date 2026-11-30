# Lampbean

[简体中文](README.md)

Lampbean is a self-hostable reader for your own PDFs, ebooks and comics. Highlight passages, annotate a scan, and pick up a book on another device. The desktop, phone and tablet apps include a Rust service and can open a local library on first launch. To share a library across devices, sign in to the same server under **Settings → Library connection**. You can also open the server in a browser to read, review notes and check your reading time.

![Desktop bookshelf with the three included sample books](docs/screenshots/shelf-desktop-en.png)

## Open a library

Download the desktop apps, Android APK, Apple mobile builds and command-line tools from [GitHub Releases](https://github.com/ca-x/Lampbean/releases/latest). To host a library, start the published container image.

```sh
docker run -d --name lampbean -p 8080:8080 -v lampbean-data:/data ghcr.io/ca-x/lampbean:0.3.0
```

| Edition | Getting started |
| --- | --- |
| Desktop or mobile app | Open Lampbean and choose **Import books** or **Import sample books**. The app stores the local library in its private data directory. |
| LazyCat | Open the [Lampbean LPK](https://github.com/lazycat-contrib/lampbean-lzcapp/releases/latest) in the LazyCat client. Set the administrator credentials during deployment or use the wizard when you first open the library. |
| Standalone browser | Run `rd-local` and open the one-time URL printed in the terminal. It listens on a random loopback port. |
| Multi-user server | Run `rd-server --data-dir ./library` and visit `http://localhost:8080` to create the first administrator. Enter the server address on other devices. |
| Docker | Run `docker compose up --build -d` in the repository. Compose keeps the library in a named volume. |

To start the packaged image directly, load the archive and mount a volume.

```sh
gzip -dc dist/docker/lampbean-0.3.0-linux-amd64.tar.gz | docker load
docker run -d --name lampbean -p 8080:8080 \
  -v lampbean-data:/data lampbean:0.3.0
```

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

- Select the current finish on the bookshelf to change its style. Light oak is the default. Dark walnut has a deeper grain, matte steel has a folded lip, frosted glass has a thin green edge, and Library green recalls an enamelled library shelf. The app remembers the finish on this device. Switch to the list view to scan titles.
- Give a book several categories, such as “Natural history” and “To read.” Use folders for its location, such as “Travel journals / Coast.” Drag a cover to a category or folder on the browser shelf. On a touch screen, long-press a cover. Open **Organize** to select several books with a keyboard. Add a category, move them to a folder, or return them to the shelf root. Deleting a folder returns its books and immediate subfolders to the parent.
- Import PDF, EPUB, TXT, Markdown, FB2, images and CBZ archives. Desktop and server installations can also use converters for DjVu, MOBI and AZW3. BLAKE3 deduplicates originals while each account owns its books, notes and progress.
- PDF supports selectable text, zoom, facing pages, margin trimming, column reading, contrast and experimental text reflow. OCR makes scanned pages selectable. EPUB settings include typeface, size, paragraph and line spacing, margins, alignment and writing direction.
- Highlight a selection, write a note, add a bookmark or jump to a search result. The notebook timeline groups entries by the date they were last edited in your reading time zone. Switch to a list or export notes as Markdown or JSON. **Save for offline reading** stores a copy in the current browser. EPUB books keep their publication styles and embedded fonts. Pending edits replay when that account reconnects. Browser offline support requires HTTPS or localhost.
- Reading controls are hidden when you first open a book. Tap the middle third to show the contents, position slider and reading settings. The bookmark in the top bar saves your place. On the shelf, filter by unread, in progress, halfway through or finished.
- Phones use bottom navigation. Tablets use a sidebar and can show facing pages in landscape. Desktop supports keyboard paging, find and drag-and-drop import. Change the interface language in Settings.
- Upload and preview typefaces in **Settings → Fonts**. Open **Aa reading settings** in an EPUB or TXT book to select its typeface. Font management can return directly to the book you were reading.
- Open `/transfer` on the sending computer. Scan the code on another signed-in device, review the request and grant temporary upload access. Files upload in resumable chunks. In standalone mode, a receiver can open a ten-minute LAN session. The sending Lampbean app verifies the paired certificate. A book’s **Open on another device** code opens it for the same account.

![The same book on light oak, dark walnut, matte steel, frosted glass and library green shelves, from left to right](docs/screenshots/shelf-finishes.png)

| Tablet with a category index and folders | Phone reader |
| --- | --- |
| ![Chinese bookshelf at tablet size](docs/screenshots/shelf-tablet-zh.png) | ![Chinese EPUB at phone size](docs/screenshots/reader-phone-zh.png) |

<details>
<summary>Native phone and tablet bookshelves on Android 15 emulators (signed v0.3.0 APK, build 3)</summary>

![The same APK running in Android phone and tablet emulators, with bottom navigation on the phone and a sidebar on the tablet](docs/screenshots/shelf-android.png)

Both screenshots show the same on-device library. After a cold start, *A Lunar Almanac* still shows 50% progress. Tap the demo reader’s avatar in the upper right to open their profile.

[Full-size phone screenshot](docs/screenshots/android-phone-zh.png) · [Full-size tablet screenshot](docs/screenshots/android-pad-zh.png)

</details>

| Desktop notebook timeline | Connecting a phone |
| --- | --- |
| ![Reading notes grouped by date in the desktop timeline](docs/screenshots/notebook-desktop-en.png) | ![Library QR code and the current client in phone settings](docs/screenshots/connection-phone-en.png) |

![Chapter navigation in the reader](docs/screenshots/reader-contents.png)

<details>
<summary>View the dedicated sign-in page and the chapter list from the shelf</summary>

| Sign in to a self-hosted library | Jump to a chapter from book details |
| --- | --- |
| ![Chinese sign-in form with the three original sample books](docs/screenshots/login-zh.png) | ![Book details showing the current chapter in English](docs/screenshots/book-contents-en.png) |

</details>

The [reading feature inventory](docs/reading-features.md#english) tracks the full feature request and the scope of this release.

## Storage and runtime

**SQLite 3** is the default database, accessed through SeaORM in WAL mode. FTS5 indexes text. Transactions protect quota updates, synchronization history and idempotent writes. Local and server libraries use the same schema.

| Option | Purpose |
| --- | --- |
| `--data-dir` / `LAMPBEAN_DATA_DIR` | Contains `lampbean.sqlite3`, originals in `blobs/`, derivatives in `parsed/` and uploaded fonts in `fonts/`. By default the CLI uses the OS application data directory and a `local` or `server` subdirectory. |
| `--listen` / `LAMPBEAN_LISTEN` | Defaults to `0.0.0.0:8080` on the server. Standalone mode accepts only a loopback address. |
| `--cache-mib` / `LAMPBEAN_CACHE_MIB` | Disk budget for rendered pages, default 256 MiB. |
| `RUST_LOG` | Logging filter, for example `info`. |

For a consistent file backup, stop the process using the library and copy the whole data directory. A book may be up to 256 MiB and a font up to 32 MiB. Allow extra space for conversion, OCR and local copies.

The reader ships Mozilla PDF.js for PDFs and Readium CSS for flowing publications. Typography controls include five weights, letter spacing, ligatures, and serif, sans-serif and rounded faces. Helix Mono, LXGW WenKai and Maple Mono CN are also bundled for offline use. On desktop or server, installing Poppler enables raster exports and precise word boxes. Install Tesseract and language data to recognize scans or export searchable PDFs. The Docker configuration includes English, Simplified Chinese and Japanese models. Calibre’s `ebook-convert` and DjVuLibre’s `ddjvu` handle legacy ebooks and DjVu. Standalone mobile apps can read natively supported formats. Connect to a server for external OCR tools.

## Build and package

Use stable Rust, Node.js 22 or later, npm, Python 3.12 or later, and NSH 0.7.2. Run these commands from the repository root.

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
| Docker | `docker build -t lampbean:0.3.0 .` builds the server from source. It runs as UID 10001 and stores its library under `/data`. |

Platform archives are written to `dist/`. The Package and release Lampbean workflow builds on the respective operating systems and publishes a `SHA256SUMS` file with the downloads. For iOS, choose the Apple Silicon simulator ZIP or the device ZIP for self-signing. A distribution certificate and provisioning profile enable the signed IPA. [Packaging workflow](.github/workflows/package.yml)

## Development

`crates/rd-format` imports documents, renders pages and runs OCR. `crates/rd-store` owns SQLite, accounts, library records, notes and synchronization. `crates/rd-api` serves the CLI and native hosts. `client/` holds the NSH desktop, phone and tablet interfaces. `web/` contains the React and Kumo browser application and the reading, import and transfer pages shared with native WebViews.

```sh
python3 scripts/package.py web
cargo test --workspace --locked
cargo clippy --workspace --all-targets --all-features -- -D warnings
```

Use `/health` for a liveness check. Administrators can scrape `/metrics` for render times, cache counters and OCR queue depth. The API description is available at `/openapi.json`. [Apache License 2.0](LICENSE)
