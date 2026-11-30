# 启动、阅读与大书实测 · Performance measurements

2026-11-30，Linux x86_64、i5-13500H、NVMe、Chromium。基线取自 v0.3.0 或随后的截图提交 `6725cce`。下表按场景比较开发版和基线，读取的都是独立测试书库。浏览器启动对照固定了 Rust 后端与书库，只替换前端启动和缓存实现。时间为本机样本。

| 实验 / Workload | 基线 / Before | 开发版 / After |
| --- | ---: | ---: |
| 浏览器冷开，24 本 EPUB，首本书名可见，p50 | 1,683 ms | 1,258 ms |
| 同一浏览器安装完离线资源后重开，首本书名可见，p50 | 960 ms | 233 ms |
| 同一书架，从首次导航到可完整离线，p50 | 15.37 s | 14.70 s |
| 本机新进程启动至 `/health`，预置 20,000 张页图，p50 | 60.00 ms | 19.46 ms |
| 300 页 PDF，同页 12 个并发请求，实际渲染次数 | 3 | 1 |
| 三个导入在内容锁上等待 800 ms，读取已有页图 | 809 ms | 2.2 ms |
| 12 本长正文 EPUB，每次读齐 12 张封面，热读 p50 | 26.30 ms | 4.76 ms |
| 上述 12 张封面每批 HTTP 正文 | 461,916 B | 158,736 B |
| 1,020 页 PDF，打开至首屏的原件响应字节 | 8,533,440 B | 989,920 B |

浏览器测试使用 1280×800 视口，每个请求增加 50 ms，下行共享 10 Mbps。前后各做五对冷开、热开，计时到书名可见后的第二次绘制。渲染缓存启动前后各新建 11 个进程，保留操作系统文件缓存。封面测试并发数为 6，每版取 9 个进程的结果。旧 EPUB 的缩略图在首次访问时生成，12 本全部首次补图的 p50 为 53.64 ms。1,020 页 PDF 的环回首屏时间为 898 → 907 ms，此例主要节省传输量。

## 大文件 / Large books

| 文件 | 大小 | 首屏书籍响应体 | 导入与阅读 |
| --- | ---: | ---: | --- |
| Atlas PDF，86 个有图页面 | 270,577,626 B | 11,841,498 B | 浏览器选择文件，发送 130 块，第 3 块响应中断后续传；第 82 页按需读出。 |
| Atlas EPUB，86 章各有独立插图 | 270,702,600 B | 3,147,302 B | 浏览器拖放导入并切章。原生文件上传在分块和完成请求响应丢失后分别恢复，落盘 SHA-256 与原件相同。 |

PDF 使用同源 Range，EPUB 在阅读时加载当前章和视口附近的插图。大文件读数为独立浏览器会话中的一次样本。书的页树、字体和插图会改变实际请求量和内存峰值。管理员可在「管理 → 运行状态」查看缓存与 OCR 队列，或在 `/metrics` 查看请求延迟、许可等待和 SQLite BUSY 计数。HTTP 延迟直方图计到响应头就绪，下载耗时从浏览器或代理测量。

## 正确性回归 / Regression checks

工作区 Rust 测试覆盖同页合并、取消与重试、缓存淘汰、上传偏移和重复完成。浏览器用真实服务及 SQLite 检查 1,103 本书的滚动和搜索、断网冷启动、账号切换、目录分页和 PDF 工具栏。测试导入的 EPUB 夹具仅用于测试。移动布局在 Chromium 触摸模式及 NSH 输入引擎验证。

```sh
python3 scripts/package.py web
cargo test --locked --workspace
cargo build --locked -p rd-api --bins
export CHROME_BIN="$(command -v google-chrome-stable)"
node web/tests/browser.mjs target/debug
node web/tests/reader-interactions.mjs target/debug/rd-local
node web/tests/offline-cache.mjs target/debug/rd-server
```
