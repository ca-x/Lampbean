<h1><img src="logo.png" width="72" height="72" align="absmiddle" alt=""> 灯豆阅读 · Lampbean</h1>

[English](README.en.md)

灯豆阅读是一款可以自托管的个人文档阅读器。用它打开自己的 PDF、EPUB 和漫画，在原文上划线，切换设备时继续阅读。桌面、手机和平板客户端都包含本地 Rust 服务，第一次启动即可建立自己的离线书库。要在几台设备上读同一本书，可以在「设置 → 书库连接」登录同一个服务端账号。浏览器可以直接打开服务器上的书架、笔记和阅读统计。

![Linux 原生桌面版书架](docs/screenshots/shelf-desktop-zh.png)

[查看深色模式书架](docs/screenshots/shelf-desktop-dark-zh.png)

本版为 v0.9.0，原生应用构建号为 21。[发行说明](docs/releases/v0.9.0.md)

## 开始阅读

从 [GitHub Releases](https://github.com/ca-x/Lampbean/releases/latest) 下载桌面端、Android APK、Apple 移动端构建和命令行包。自托管时可以直接运行官方镜像。

```sh
docker run -d --name lampbean -p 8080:8080 -v lampbean-data:/data ghcr.io/ca-x/lampbean:0.9.0
```

| 使用方式 | 第一次打开 |
| --- | --- |
| 桌面或移动客户端 | 新书架从空架开始。选择「导入书籍」并选取自己的文件。本机书库保存在应用数据目录。 |
| 懒猫微服 | 用微服客户端打开 [灯豆阅读 LPK 安装包](https://github.com/lazycat-contrib/lampbean-lzcapp/releases/latest)。可在部署时设置管理员，也可在首次打开书库时按向导创建。 |
| 用浏览器打开本机书库 | 运行 `rd-local`，打开终端打印的一次性链接。程序默认只监听本机随机端口。 |
| 自托管多人书库 | 运行 `rd-server --data-dir ./library`，访问 `http://localhost:8080` 创建首个管理员。其他设备填写这台服务器的地址。 |
| Docker | 在本仓库运行 `docker compose up --build -d`。Compose 把数据库和原文件保存在命名卷中。 |

也可以直接加载打包好的镜像，然后创建数据卷并启动服务。

```sh
gzip -dc dist/docker/lampbean-0.9.0-linux-amd64.tar.gz | docker load
docker run -d --name lampbean -p 8080:8080 \
  -v lampbean-data:/data lampbean:0.9.0
```

### 离线朗读和个人音色

1. 在网页「设置 → 插件」启用阅读助手。本机用户或服务端管理员确认许可后，点击安装 NeuTTS Mini 1。首次安装从 ModelScope 下载约 128 MB 的模型并校验 SHA-256。Docker 已在 `/opt/neutts` 预装原生运行时、数据和预置音色，许可证位于 `/usr/share/licenses/neutts`，模型随 `/data` 持久化。其他支持的平台还会从阿里云 PyPI 镜像或 PyPI 下载约 11 MB 的运行时，不需要 Python。
2. 在「阅读助手 → 书籍朗读」选择 NeuTTS，选择音色，测试并保存。也可以在「个人音色」导入 2–20 秒的中英文单人录音，或通过 HTTPS / localhost 录制 6 秒；填写准确原文并确认授权后提取。仅限本人或取得明确授权的声音。录音发送至书库设备，按账号加密保存音色编码和原文，不保存原始录音。每个账号最多 16 个音色。删除前先切换正在使用的音色。
3. 安装后合成和提取均不需要互联网，不回退到云端。远程用户仍需连接书库设备。卸载影响所有用户，但保留个人音色和设置。支持符合 CPU 要求的 Linux glibc x64/arm64、Windows x64 和 Apple Silicon；静态 musl 包和移动端请连接支持的书库服务器。

引擎、模型及生成音频适用 [NeuTTS Open License 1.1](https://github.com/neuphonic/neutts/blob/v2.0.1/LICENSE)。个人或组织年收入达到 100 万美元时，商用前请向 Neuphonic 确认授权。

### 初始化服务端

空书库第一次打开时会进入 `/setup` 设置向导。创建管理员后，其他人通过独立的 `/login` 页面登录。管理员可以创建成员账号或发放一次性邀请码。

自动部署也可以在第一次启动前指定管理员。将初始密码写入只有服务进程可读的 UTF-8 文件，然后运行以下命令。

```sh
LAMPBEAN_ADMIN_USERNAME=admin \
LAMPBEAN_ADMIN_PASSWORD_FILE="$PWD/admin-password" \
  rd-server --data-dir ./library
```

密码也可通过 `LAMPBEAN_ADMIN_PASSWORD` 传入，两种密码来源任选其一。已初始化的书库使用数据库里的账号，修改初始化变量不会重置密码。用容器部署时，可将密码文件只读挂载到 `/run/secrets/lampbean-admin`，将该容器内路径传给 `LAMPBEAN_ADMIN_PASSWORD_FILE`。

公网部署时由反向代理提供 HTTPS。在服务端网页打开「设置 → 连接与设备」，用另一台设备扫描书库二维码，再登录自己的账号。如果网页是从 localhost 打开的，请先填入手机能访问的局域网或公网地址。二维码只编码书库地址。

同一页面会列出本账号的客户端，并标出当前设备。断开一台客户端后，它和附属阅读窗口需要重新登录。右上角的「个人资料」可以修改昵称、头像和服务端密码。独立客户端切回本机书库后，可以继续阅读原有的书籍和笔记。

## 书架和阅读

- 点「正在读 · 数量」只看当前范围内读过但没读完的书，再点一次恢复。打开「继续阅读」不会关闭这张卡片；不需要时点卡片上的 ×。
- 在浏览器书架上按 `/` 聚焦搜索。按书名或作者搜索时，只有一个结果就能按 `Enter` 开书。阅读时按 `I` 在沉浸模式显示或隐藏位置，点底部位置或按 `G` 浏览其他位置。正文获得焦点时按 `?` 查看快捷键。
- 书架布局和材质各有一个入口。用「书架布局」切换网格或列表。在浏览器的网格视图打开「书架样式」选择浅橡木、胡桃木、哑光钢、磨砂玻璃或馆藏绿漆，原生客户端的对应菜单叫「书架款式」。应用会记住此设备的选择。
- 一本书可属于多个分类，并保存在一个文件夹。把书封拖到另一本书上，为新文件夹命名后两本书就会一起归档。也可以先选多本书，再把它们移入同一个目标。触屏支持长按，键盘可从「整理」选择目标。
- 在文件夹中，把书拖到上一级或书架根目录可将它移出。移走最后一本书时可以保留或删除空夹。删除前会再次检查书和子文件夹，若其他设备已放入新内容，文件夹会保留。主动从文件夹管理中删除文件夹，会将其书籍和直接子文件夹移回上一级。
- 在书籍详情点「加入待读」，或在整理时批量加入。把阅读状态切到「待读」即可查看清单。待读随账号在网页和原生客户端之间同步，不会改动进度、分类或文件夹。网页书籍详情还支持在新窗口打开。
- 在支持选择文件夹的浏览器中，网页导入会扫描子文件夹。确认前可按格式选择书籍、指定书架文件夹。Apple Books 导出的 `.epub` 文件夹会打包为一本书，包含其中的非隐藏文件。`.mdz`、`.md.zip`、`.markdown.zip` 和含单个 FB2 文档的 `.fbz`、`.fb2.zip` 都无需另装转换工具。
- 按格式筛选书架，可叠加文件夹、分类和阅读状态。导入支持 PDF、EPUB、TXT、Markdown、HTML、FB2、CBZ、图片 ZIP 及 JPG、PNG、GIF、WebP、BMP、TIFF。DjVu 需要 DjVuLibre，无 DRM 的 MOBI、AZW、AZW3、PRC 需要 Calibre。原文件按 BLAKE3 去重，每个账号分别保存书籍、笔记和进度。
- 在 EPUB、TXT 等流式书籍中打开「阅读设置 → 页面布局 → 专注」。按 ↑ / ↓、滚动鼠标滚轮或轻点屏幕两侧逐段阅读。空格显示段落工具；`1` 划线，`2` 写笔记，`3` 临时将当前段落按句分行。启用并配置阅读助手后，可在段落工具中点「提问」，只将当前段落作为原文上下文。应用排版方案前可以查看各项变更。
- 新导入的 TXT 按「第一章 初见」「第２回：再见」等独立标题生成目录。流式图书可在阅读设置中开启双页或超宽屏三栏，窗口变窄或字号增大时自动减栏。
- Markdown 带图片时，把文稿和图片目录一起压成 `.zip`，如 `notes.md` 引用 `![图](images/chart.png)`。包内有多篇文稿时，在根目录放 `index.md` 或 `README.md` 作为入口。只加载包内图片，不读取主机文件或远程网址。漫画请用 `.cbz`。
- 单独的 UTF-8 Markdown 文件（不超过 1 MiB）在阅读工具中可用「双栏编辑 Markdown」。预览跟随源码滚动；按 Ctrl / ⌘ + S 另存到当前书架，原书和笔记不变。未保存的草稿只保留到离开阅读页。
- PDF 可将双页与滚动或逐页翻阅组合，并可保留页面原色。打开「识别本页文字」可对照扫描页、校对文字，复制或保存为本页笔记。手动校对不覆盖 OCR 索引。
- PDF 保留原版式和可选文字层，支持缩放、双页、自动裁边、分栏、对比度和实验性文字重排。扫描页识别后也可选词。EPUB 可以修改字体、字号、段间距、行距、页边距、对齐和书写方向。
- 选中文字后可高亮、划实线、虚线、双线或波浪线。点按划线或旁边的标记点，可以改颜色和笔触、选中原文、写想法或删除。笔记时间轴按账号时区及最后编辑日期归档，也可切换列表并导出 Markdown 或 JSON。
- 打开阅读工具中的标注工具，可以画矩形、线段、箭头，放置便签，或给选中的文字加删除线。EPUB 图形锚定段落，调整字号后仍可回到相应位置。PDF 可导出带标准批注的副本，原文件保留。
- 在笔记下点「书摘卡片」即可预览并下载 PNG。可用内置插画、个人图片或纯文字，长摘录可逐张保存。在「设置 → 通用 → 书摘卡片」添加个人配图并选择当前账号在这台设备上的默认配图。导出窗口里另选图片只用于本次。Android 客户端会用系统浏览器打开卡片与配图设置，方便保存 PNG。
- 阅读工具中的「保存以供离线阅读」会把书籍保存到当前浏览器。TXT、EPUB 等书籍分批保存，完成后优先从本机翻章。EPUB 的样式与内嵌字体会随书保存。通过「管理离线副本」可移除本机文件，保留进度和笔记。同一账号重新联网后，待提交的修改会自动同步。浏览器离线阅读需要 HTTPS 或 localhost。
- 正文默认收起工具栏。轻触中部可呼出目录、进度、排版和书签，轻触两侧可前后翻页。手机首次阅读会提示操作。在「阅读设置 → 轻点区域」可分别设置左右热区为屏宽的 15% 至 40%，也可恢复三等分。
- 点页脚的当前位置可以先预览章节或页码再跳转。在目录、搜索结果和笔记之间跳转后可以后退或前进。阅读提醒与定时翻页可分别启用。
- 在设置或阅读外观中启用本机墨水屏模式，可增强对比度并关闭动画。阅读外观支持为新书保存排版默认值。
- 选中文本可以搜本书。离线搜索会显示本机可检索的范围，结果保留章节或页码。阅读器笔记可筛选书签、划线或想法。
- 在「设置 → 插件」安装 UTF-8 TSV 词典，每行一个词条和释义，用制表符分隔。每个账号在此设备可安装一份，最多 4 MiB、32000 个词条。启用后选词点「查词」，查询和释义都留在设备上。
- 手机使用底部导航；平板以侧栏和更宽的阅读区域利用屏幕空间，横屏可看双页。桌面支持键盘翻页、查找和拖入文件。界面语言可在设置中切换。
- 在「设置 → 字体管理」上传并预览字体。打开 EPUB 或 TXT 后轻点「Aa 阅读设置」即可选字，也可以从书中打开字体管理并返回原书。
- 在服务端的 `/transfer` 打开一张临时二维码。用另一台设备扫码、检查请求设备并授权后，发送端即可分块上传。独立模式在「传书」中主动开启十分钟接收，发送方通过本机的灯豆阅读校验配对证书。已登录同一服务端的设备也可扫描阅读工具中的书籍二维码继续阅读。

<details>
<summary>查看一张从笔记页导出的 PNG 书摘卡片</summary>

<img src="docs/screenshots/quote-card.png" width="430" alt="中文书摘卡片，含书名、作者、潮汐配图、摘录和个人想法">

</details>

![同一书封下的五种层板局部，从左到右为浅橡木、胡桃木、哑光钢、磨砂玻璃和馆藏绿漆](docs/screenshots/shelf-finishes.png)

| 桌面阅读 | 手机阅读 |
| --- | --- |
| ![英文书籍的桌面阅读页](docs/screenshots/reader-en.png) | ![手机尺寸的中文阅读页](docs/screenshots/reader-phone-zh.png) |

<details>
<summary>手机与平板浏览器中的书架</summary>

| 手机底部导航 | 平板侧栏 |
| --- | --- |
| ![手机上的书架与续读提示](docs/screenshots/shelf-phone-zh.png) | ![平板上的书架与侧栏](docs/screenshots/shelf-tablet-zh.png) |

[历史截图：Android 15 模拟器中的原生书架（v0.3.0）](https://github.com/ca-x/Lampbean/blob/6725cce3d0841b6918d538efbcce39aa9ae31e01/docs/screenshots/shelf-android.png)

</details>

| 桌面版笔记 | 手机上连接书库 |
| --- | --- |
| ![原生桌面版书摘与笔记](docs/screenshots/notebook-desktop-zh.png) | ![手机设置中的书库二维码和已连接客户端](docs/screenshots/connection-phone-zh.png) |

![阅读中的章节目录](docs/screenshots/reader-contents.png)

桌面浏览器中，将鼠标移到左边缘或目录上，便能看到居中的浮动按钮。拖动目录右边线可调节宽度。[查看长目录的滚动条和浮动按钮](docs/screenshots/reader-outline-zh.png)

<details>
<summary>查看独立登录页与书架上的章节目录</summary>

| 登录自托管书库 | 从书籍详情跳到某一章 |
| --- | --- |
| ![简体中文登录页](docs/screenshots/login-zh.png) | ![英文书籍详情，目录标出当前章节](docs/screenshots/book-contents-en.png) |

</details>

开发版的功能清单及启动、翻页和大书实测数据见[阅读功能清单](docs/reading-features.md)和[性能测量](docs/performance.md)。

## 远程书架

在「设置 → 插件」启用存储服务并连接目录。WebDAV 支持服务器地址和账号、密码或令牌；S3 兼容服务可填写存储桶、区域、端点及访问密钥。其他已集成的渠道会在同一页列出各自的配置项。

OPDS 插件可连接 OPDS 1.x Atom 或 OPDS 2.0 JSON 目录。填写目录地址，私有目录可填写账号密码。从目录及其子目录下载提供直接获取链接的电子书。

Z-Library 书源默认关闭。在「设置 → 插件」启用并连接自己的账号，可用邮箱和密码登录，也可导入已有会话的 `remix_userid` 和 `remix_userkey`。连接后在「远程书架 → 在线找书」搜索 EPUB 或 PDF，选好文件夹后下载并阅读。会话过期时编辑连接即可重新登录。

在「添加书架」或「编辑连接」填写你信任的 HTTPS 镜像地址，每条 Z-Library 连接可以使用不同的地址。更换镜像时需重新登录或导入会话，「测试连接」会验证镜像和账号会话。

插件支持 HTTP、HTTPS、SOCKS5 和 SOCKS5H 代理，登录、搜索和文件下载共用该连接的代理。独立书库由设备发出请求，自托管书库由服务端发出请求。管理员可以在界面设置当前连接的代理，或用 `LAMPBEAN_ZLIBRARY_PROXY` 设置服务器默认代理。启用服务器默认代理时，普通成员可选内置镜像及管理员通过 `LAMPBEAN_ZLIBRARY_MIRRORS` 批准的地址。多个 HTTPS 地址用逗号分隔，重启后生效。容器部署时，代理地址须能从容器访问。

从书架打开「远程书架」即可按来源浏览。云朵表示这本书仍在远端。下载时选择书架根目录或文件夹，下载完成后可阅读、批注或重新下载。同一内容沿用原书 ID 和笔记，内容变更时保留原来的版本。本地副本移入回收站后云端对象恢复为可下载，恢复副本会重新显示已下载。「下载记录」可以单独清空。

OneDrive 支持 Microsoft 设备代码登录。自托管管理员可在 Entra 注册支持目标 Microsoft 账号类型的应用，启用公共客户端流并授予委托权限 `Files.Read`。设置 `LAMPBEAN_ONEDRIVE_CLIENT_ID` 后，读者在插件中获取一次性代码、前往 Microsoft 登录即可。使用自己的注册时也可在表单中填写公共客户端 ID。灯豆阅读请求 `offline_access` 以便续期。[Microsoft 设备代码流](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-device-code)

连接凭据使用数据目录里的 `remote-storage.key` 加密。迁移或备份书库时请一并保护和复制该密钥。独立模式支持连接局域网 NAS。自托管服务端默认连接公网，如管理员需要访问自己的局域网存储，可显式设置 `LAMPBEAN_REMOTE_ALLOW_PRIVATE=1`，内网连接仅向管理员账号开放。

## 数据和运行参数

默认数据库为 **SQLite 3**，通过 SeaORM 访问，使用 WAL 日志。FTS5 提供全文索引，事务保证书库配额、同步日志和幂等写入的一致性。服务端与本机使用同一套数据库结构。

| 参数 | 用途 |
| --- | --- |
| `--data-dir` / `LAMPBEAN_DATA_DIR` | 数据目录，含 `lampbean.sqlite3`、原文件 `blobs/`、解析结果 `parsed/` 和上传字体 `fonts/`。CLI 默认使用操作系统应用数据目录下的 `local` 或 `server`。 |
| `--listen` / `LAMPBEAN_LISTEN` | 服务端默认 `0.0.0.0:8080`，本机模式只接受回环地址。 |
| `--cache-mib` / `LAMPBEAN_CACHE_MIB` | 服务端渲染页的磁盘缓存预算，默认 256 MiB。 |
| `LAMPBEAN_MAX_BOOK_MIB` | 单本原文件的上传上限，默认 512 MiB，允许 1 至 2048。PDF 和 EPUB 支持超过 256 MiB 的原文件。 |
| `LAMPBEAN_SQLITE_DURABILITY` | WAL 写入默认采用 `full`。可选 `normal` 减少提交时的磁盘同步，突然断电或系统崩溃可能丢失最近的提交。 |
| `LAMPBEAN_SQLITE_MMAP_MIB` | SQLite 读取映射上限，范围 0 至 64 MiB。64 位 Linux 默认 64，其他平台默认 0。 |
| `RUST_LOG` | 日志过滤级别，例如 `info`。 |

备份整个书库时先退出使用该目录的进程，再复制整个数据目录。单个字体上限为 32 MiB。普通文本、单张图片和依赖格式转换的原文件仍受 256 MiB 限制。归档条目展开后每项最多 64 MiB，展开总量最多 512 MiB。给上传暂存、解析和 OCR 预留磁盘空间。

管理员可在「管理 → 运行状态」查看页面缓存命中数和请求总数、OCR 等待及运行任务数、书库目录占用、页面缓存用量与上限。没有页面请求时会显示「暂无请求」。书库占用读数缓存五分钟。管理员使用同一鉴权也可读取 `/api/v1/admin/metrics`。

阅读页内置 Mozilla PDF.js 和 Readium CSS，分别处理 PDF 页面与流式内容排版。可调五档字重和字距，支持连字、衬线、无衬线与圆体。安装包也附带 Helix Mono、霞鹜文楷和 Maple Mono CN，离线时同样可用。桌面或服务端安装 Poppler 后可生成页面图和精确文字框，安装 Tesseract 及相应语言模型后可处理扫描件并导出可搜索 PDF。Docker 配置包含英语、简体中文及日语模型。Calibre 的 `ebook-convert` 和 DjVuLibre 的 `ddjvu` 分别处理旧式电子书和 DjVu。手机独立模式可以导入和阅读原生支持的格式；需要外部 OCR 工具时可连接服务端。

## 构建与打包

需要稳定版 Rust、Node.js 22 或更新版本、npm、Python 3.12 或更新版本，以及 NSH 0.11.0。以下命令从仓库根目录运行。

```sh
# 安装 CLI，脚本输出包含 nsh 的目录
python3 scripts/install-nsh.py .build/nsh
# 把输出目录加入 PATH，或将 NSH 设为 nsh 可执行文件的完整路径
python3 scripts/package.py binary
python3 scripts/package.py linux --prepared
python3 scripts/package.py docker
```

| 目标 | 命令或环境 |
| --- | --- |
| CLI / Web | `python3 scripts/package.py binary` 构建并嵌入 React + Kumo 浏览器界面与阅读资源，输出包含 `rd-local` 和 `rd-server` 的归档。 |
| Linux / Windows / macOS 桌面 | 在相应系统运行 `python3 scripts/package.py linux`、`windows` 或 `macos`。Linux 需要 GTK4 和 WebKitGTK 6.0；Windows 与 macOS 分别使用系统 WebView2 和 WebKit。 |
| Android 手机和平板 | `python3 scripts/package.py android` 生成包含 arm64-v8a 与 x86_64 的 APK。工作流使用 JDK 21、Android SDK 36、Build Tools 36.0.0、NDK 27.2.12479018、Clang 和对应的两个 Rust Android 目标。分发签名通过 keystore 配置。 |
| iPhone 和 iPad | 在 macOS 与 Xcode 上运行 `python3 scripts/package.py ios-simulator`。未签名的真机应用使用 `ios`。构建可安装的签名 IPA 时设置 `LAMPBEAN_IOS_IDENTITY` 与 `LAMPBEAN_IOS_PROFILE`。 |
| 容器 | `docker build -t lampbean:0.9.0 .` 从源码构建服务端；容器以 UID 10001 使用 `/data`。 |

按平台生成的文件位于 `dist/`。[二进制工作流](.github/workflows/package.yml) 在各平台打包，发布页附有 `SHA256SUMS`。macOS ARM64 命令行包在发布时已就绪才会附带，不影响桌面版。iOS 提供 Apple Silicon 模拟器 ZIP 和供自行签名的真机 ZIP；配置发行证书和描述文件后还会生成 IPA。

[Docker 工作流](.github/workflows/docker.yml) 独立构建、启动并检查服务，发布到 GHCR，离线镜像包在该工作流的 `release-docker` 产物中。推送 `v*` 标签会触发两个工作流；手动发布时分别在 `main` 选择 `publish`。二进制工作流可填写 `reuse_run`，复用同一源码、必选测试与打包都已通过的旧运行。

## 连接 AI 阅读助手

在「设置 → MCP」创建访问令牌，通过书库的 `/mcp` 地址连接 Codex 等客户端。可以搜索藏书、查看目录和阅读进度、回顾笔记或查询阅读统计。 [连接指南](docs/mcp.md)

## 开发

`crates/rd-format` 解析文档、渲染页面和识别文字。`crates/rd-store` 管理 SQLite、账号、书库、笔记和同步。`crates/rd-api` 为 CLI 与原生宿主提供 HTTP 接口。`client/` 包含 NSH 桌面、手机和平板界面。桌面端使用 nsh-ui 控件和 nsh-icon 的 Kubai 图标。`web/` 包含 React + Kumo + Kubai Icons 浏览器应用，以及浏览器和原生 WebView 共用的阅读、导入和传书页面。

```sh
python3 scripts/package.py web
cargo test --workspace --locked
cargo clippy --workspace --all-targets --all-features -- -D warnings
```

`/health` 可用于服务探活。管理员可访问 `/metrics` 查看渲染时间、缓存和 OCR 队列指标。API 描述位于 `/openapi.json`。[Apache License 2.0](LICENSE)
