# 灯豆阅读 · Lampbean

[English](README.en.md)

灯豆阅读是一款可以自托管的个人文档阅读器。用它打开自己的 PDF、EPUB 和漫画，在原文上划线，切换设备时继续阅读。桌面、手机和平板客户端都包含本地 Rust 服务，第一次启动即可建立自己的离线书库。要在几台设备上读同一本书，可以在「设置 → 书库连接」登录同一个服务端账号。浏览器可以直接打开服务器上的书架、笔记和阅读统计。

![摆着三本随附样书的中文浅橡木书架](docs/screenshots/shelf-desktop-zh.png)

## 开始阅读

从 [GitHub Releases](https://github.com/ca-x/Lampbean/releases/latest) 下载桌面端、Android APK、Apple 移动端构建和命令行包。自托管时可以直接运行官方镜像。

```sh
docker run -d --name lampbean -p 8080:8080 -v lampbean-data:/data ghcr.io/ca-x/lampbean:0.3.0
```

| 使用方式 | 第一次打开 |
| --- | --- |
| 桌面或移动客户端 | 启动灯豆阅读，选择「导入书籍」或「导入示例书」。本机书库保存在应用数据目录。 |
| 懒猫微服 | 用微服客户端打开 [灯豆阅读 LPK 安装包](https://github.com/lazycat-contrib/lampbean-lzcapp/releases/latest)。可在部署时设置管理员，也可在首次打开书库时按向导创建。 |
| 用浏览器打开本机书库 | 运行 `rd-local`，打开终端打印的一次性链接。程序默认只监听本机随机端口。 |
| 自托管多人书库 | 运行 `rd-server --data-dir ./library`，访问 `http://localhost:8080` 创建首个管理员。其他设备填写这台服务器的地址。 |
| Docker | 在本仓库运行 `docker compose up --build -d`。Compose 把数据库和原文件保存在命名卷中。 |

也可以直接加载打包好的镜像，然后创建数据卷并启动服务。

```sh
gzip -dc dist/docker/lampbean-0.3.0-linux-amd64.tar.gz | docker load
docker run -d --name lampbean -p 8080:8080 \
  -v lampbean-data:/data lampbean:0.3.0
```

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

- 在书架上点当前材质名即可换款式。浅橡木的细纹是默认款式。胡桃木颜色更深，哑光钢有一道折边，磨砂玻璃的薄边透出青绿色，馆藏绿漆有老式图书馆书架的圆卷边。应用会记住这台设备的选择。需要快速查找书名时可以切到列表。
- 用分类给一本书加上多个主题，例如「自然观察」和「待读」。文件夹用来安排存放位置，例如「旅行笔记 / 海边」。在浏览器书架上可将书封拖到分类或文件夹。触屏长按或键盘打开「整理」，可以批量添加分类、移入文件夹或移回书架根目录。删除文件夹后，里面的书和直接子文件夹都会回到上一级。
- 导入 PDF、EPUB、TXT、Markdown、FB2、图片和 CBZ。桌面或服务端安装相应转换器后还可导入 DjVu、MOBI 和 AZW3。原文件按 BLAKE3 去重，每个账号分别保存书籍、笔记和进度。
- PDF 保留原版式和可选文字层，支持缩放、双页、自动裁边、分栏、对比度和实验性文字重排。扫描页识别后也可选词。EPUB 可以修改字体、字号、段间距、行距、页边距、对齐和书写方向。
- 选中文字后划线或写想法，加入书签，从目录或搜索结果跳到原文。笔记时间轴按最后编辑日期归档，日期使用账号设置的阅读统计时区，可切换列表并以 Markdown 或 JSON 导出。阅读工具中的「保存以供离线阅读」会把内容保存到当前浏览器；EPUB 的书内样式与内嵌字形会随书保存。在同一账号重新联网后，待提交的修改会自动同步。浏览器的离线能力需要 HTTPS 或 localhost。
- 阅读正文默认收起工具栏。点击中间三分之一可呼出目录、进度和排版设置，顶部书签可以直接保存当前位置。用书架上的阅读状态可以筛选未读、在读、读到一半和读完的书。
- 手机使用底部导航；平板以侧栏和更宽的阅读区域利用屏幕空间，横屏可看双页。桌面支持键盘翻页、查找和拖入文件。界面语言可在设置中切换。
- 在「设置 → 字体管理」上传并预览字体。打开 EPUB 或 TXT 后轻点「Aa 阅读设置」即可选字，也可以从书中打开字体管理并返回原书。
- 在服务端的 `/transfer` 打开一张临时二维码。用另一台设备扫码、检查请求设备并授权后，发送端即可分块上传。独立模式在「传书」中主动开启十分钟接收，发送方通过本机的灯豆阅读校验配对证书。已登录同一服务端的设备也可扫描阅读工具中的书籍二维码继续阅读。

![同一书封下的五种层板局部，从左到右为浅橡木、胡桃木、哑光钢、磨砂玻璃和馆藏绿漆](docs/screenshots/shelf-finishes.png)

| 平板上的分类与文件夹 | 手机阅读 |
| --- | --- |
| ![平板尺寸的中文书架](docs/screenshots/shelf-tablet-zh.png) | ![手机尺寸的中文阅读页](docs/screenshots/reader-phone-zh.png) |

<details>
<summary>手机和平板上的原生书架（v0.3.0 build 3 正式签名 APK，Android 15 模拟器）</summary>

![同一 APK 在 Android 手机和平板模拟器中运行，手机使用底栏，平板使用侧栏](docs/screenshots/shelf-android.png)

两张图展示同一个本机书库。重新启动应用后，《A Lunar Almanac》的进度仍为 50%。轻点右上角的「示例读者」可打开个人资料。

[手机原图](docs/screenshots/android-phone-zh.png) · [平板原图](docs/screenshots/android-pad-zh.png)

</details>

| 桌面笔记时间轴 | 手机上连接书库 |
| --- | --- |
| ![深色模式的中文笔记时间轴，按笔记的更新日期汇集书摘与想法](docs/screenshots/notebook-desktop-zh.png) | ![手机设置中的书库二维码和已连接客户端](docs/screenshots/connection-phone-zh.png) |

![阅读中的章节目录](docs/screenshots/reader-contents.png)

<details>
<summary>查看独立登录页与书架上的章节目录</summary>

| 登录自托管书库 | 从书籍详情跳到某一章 |
| --- | --- |
| ![简体中文登录表单与三本随附样书](docs/screenshots/login-zh.png) | ![英文书籍详情，目录标出当前章节](docs/screenshots/book-contents-en.png) |

</details>

完整需求及各项实现进度见[阅读功能清单](docs/reading-features.md)。

## 数据和运行参数

默认数据库为 **SQLite 3**，通过 SeaORM 访问，使用 WAL 日志。FTS5 提供全文索引，事务保证书库配额、同步日志和幂等写入的一致性。服务端与本机使用同一套数据库结构。

| 参数 | 用途 |
| --- | --- |
| `--data-dir` / `LAMPBEAN_DATA_DIR` | 数据目录，含 `lampbean.sqlite3`、原文件 `blobs/`、解析结果 `parsed/` 和上传字体 `fonts/`。CLI 默认使用操作系统应用数据目录下的 `local` 或 `server`。 |
| `--listen` / `LAMPBEAN_LISTEN` | 服务端默认 `0.0.0.0:8080`，本机模式只接受回环地址。 |
| `--cache-mib` / `LAMPBEAN_CACHE_MIB` | 服务端渲染页的磁盘缓存预算，默认 256 MiB。 |
| `RUST_LOG` | 日志过滤级别，例如 `info`。 |

备份整个书库时先退出使用该目录的进程，再复制整个数据目录。书籍上传上限为 256 MiB，单个字体为 32 MiB。OCR、转换和原始文档的本机缓存需要额外磁盘空间。

阅读页内置 Mozilla PDF.js 和 Readium CSS，分别处理 PDF 页面与流式内容排版。可调五档字重和字距，支持连字、衬线、无衬线与圆体。安装包也附带 Helix Mono、霞鹜文楷和 Maple Mono CN，离线时同样可用。桌面或服务端安装 Poppler 后可生成页面图和精确文字框，安装 Tesseract 及相应语言模型后可处理扫描件并导出可搜索 PDF。Docker 配置包含英语、简体中文及日语模型。Calibre 的 `ebook-convert` 和 DjVuLibre 的 `ddjvu` 分别处理旧式电子书和 DjVu。手机独立模式可以导入和阅读原生支持的格式；需要外部 OCR 工具时可连接服务端。

## 构建与打包

需要稳定版 Rust、Node.js 22 或更新版本、npm、Python 3.12 或更新版本，以及 NSH 0.7.2。以下命令从仓库根目录运行。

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
| 容器 | `docker build -t lampbean:0.3.0 .` 从源码构建服务端；容器以 UID 10001 使用 `/data`。 |

按平台生成的文件位于 `dist/`。GitHub Actions 的 Package and release Lampbean 工作流在各平台打包，发布页附有 `SHA256SUMS`。iOS 提供 Apple Silicon 模拟器 ZIP 和供自行签名的真机 ZIP；配置发行证书和描述文件后还会生成 IPA。[打包工作流](.github/workflows/package.yml)

## 开发

`crates/rd-format` 解析文档、渲染页面和识别文字。`crates/rd-store` 管理 SQLite、账号、书库、笔记和同步。`crates/rd-api` 为 CLI 与原生宿主提供 HTTP 接口。`client/` 包含 NSH 桌面、手机和平板界面。`web/` 包含 React + Kumo 浏览器应用，以及浏览器和原生 WebView 共用的阅读、导入和传书页面。

```sh
python3 scripts/package.py web
cargo test --workspace --locked
cargo clippy --workspace --all-targets --all-features -- -D warnings
```

`/health` 可用于服务探活。管理员可访问 `/metrics` 查看渲染时间、缓存和 OCR 队列指标。API 描述位于 `/openapi.json`。[Apache License 2.0](LICENSE)
