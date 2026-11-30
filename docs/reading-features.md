# 灯豆阅读功能清单 · Lampbean feature inventory

[English](#english)

## 中文

本清单对应 v0.3.0。前两列说明实际使用场景和已有能力，最后一列保留完整产品清单中的后续需求。品牌沿用「灯豆阅读 / Lampbean」和仓库 Logo。

| 场景 | v0.3.0 | 后续需求 |
| --- | --- | --- |
| 阅读与定位 | 从书架打开书籍、返回书架。目录标出当前章节，支持键盘选择、章节跳转和回到跳转前的位置。工具栏显示页码或章节序号，可以拖动进度条。书签可添加、跳回及删除。 | 阅读页内生成 AI 大纲和结构概览。 |
| 点击与翻页 | 左、中、右三区覆盖整块阅读区域。中部任意位置切换工具栏。长按选词、拖选、滑动和多指输入与轻触分开处理。可横向分页或纵向滚动。快速连续翻页取消过渡动画。 | 自定义分区、敏感度、单击和双击绑定以及横向、纵向和斜向滑动动作。双指拖动导航、调亮度、下滑加书签。音量键翻页。覆盖式和跟随触点高度的仿真翻页、纸边回弹。 |
| 自动翻页与沉浸 | 初次打开正文默认收起工具栏。中央轻触或键盘可重新显示书签、目录与进度。阅读页适配横竖屏，宽屏 PDF 支持双页。流式内容可突出显示当前段落。 | 自动翻页的速度、横翻 / 滚屏切换、进度细线、选字暂停和完成后恢复。按行轻点导读。隐藏系统栏的全屏、双击或边缘手势、锁定屏幕方向。 |
| 纸张与排版 | 纸色、日间、夜间和跟随系统配色，另有高对比选项。流式书籍可即时调整字体、字号、五档字重、字距、行距、段距、边距、首行缩进和对齐。Readium CSS 与浏览器处理断行、连字和字距微调。可选紧凑、标准或大字号预设，使用随附的衬线、无衬线、圆体和其他开源字体，也可以使用书籍字体和上传字体。 | 独立低视力预设、保存自定义排版主题。独立的亮度和排版双入口、带阻尼的亮度、按时切换夜间模式，以及个性化纸张皮肤。 |
| 私人笔记与导出 | 原文长按或拖动选字，支持四色划线、批注、编辑和删除。带批注的文字有可打开的标记。按书或全库查找笔记、跳回原文、导出摘录。在时间轴按最后编辑日期回顾书摘与想法，也可切换列表。离线保存的书可以继续标注，联网后同步。 | 拖至页面右下角停留以延长跨页选区，更多线型、可拉开的贴纸便签、按章节聚合视图、书摘分享卡。 |
| 公开想法与共读 | 当前账号的读书笔记归自己所有。 | 公开范围、热门划线热度、同段落其他读者的想法、宽屏原文与想法并排。点赞、评论、关注、公开信息流、共读、排行榜与书友动态。 |
| 书架和整理 | 响应式封面网格、列表和五种搁板材质。封面显示进度，可筛选未读、在读、读至一半及读完，按最近阅读、添加时间或书名排序。支持搜索、自定义分类、嵌套文件夹和批量归类、移动。浏览器可批量移除书籍。 | 按更新与购买筛选、屏蔽网文、用角色表情区分阅读状态。封面数量随设备尺寸变化。 |
| 书库与格式 | 单机书库或同账号多端书库，可保存书籍供浏览器离线阅读。支持 EPUB、PDF、TXT、Markdown、图片和漫画等自有内容。PDF 提供缩放、裁边和实验性重排。MOBI / AZW3 需安装 Calibre。支持每日目标、按书统计、查看最近 7 天或 30 天的阅读时长。 | 单独的周报、年度报告、角色成长可视化。 |
| 发现、书城与商业 | 可以搜索自己的书库、查看图书资料，导入随附的三本原创样书。 | 多语言发现与公共书城、作者页、专题和活动、分类榜单、公版书库、网文频道、个性化 / 分类 / 热门推荐、评论与评分。详情试读、购买、会员、优惠券和促销，计时试读 3 至 5 分钟后赠书、入架及进度继承。 |
| 听书、查询与无障碍 | 阅读页具备字号、行距、高对比设置、键盘导航、语义化控件与减少动态效果支持。 | TTS 从当前位置开始播放，语速 / 音色、定时、后台和锁屏控制。句、段与逐词高亮并自动滚动，与个人划线分别显示。词典、翻译、百科查询。全平台读屏器与全部触控目标的专项验收。 |
| 账户、同步与设置 | 本机免登录，服务端有独立登录页、首位管理员向导、环境变量初始化、成员账号和邀请。书架、文件夹、分类、进度、笔记、书签归当前账号，多端可用。离线修改通过同步日志和幂等写入处理冲突。界面支持中英文。设置中可搜索时区、预览上传字体、用书库二维码连接其他设备并逐台断开客户端。 | 手机号、邮箱认证与第三方登录，更多隐私控制，排版主题及手势偏好同步。用户可见的离线缓存管理、通知设置和青少年模式。 |
| 品牌与交互品质 | 中文「灯豆阅读」、英文「Lampbean」，沿用原 Logo。手机用底部导航，平板保留侧栏。客户端侧栏用可点击的书库状态表示连接，完整地址在设置里。 | 品牌角色的启动、加载、错误及空书架表现，菜单入场与章节末动画，书签和便签贴纸，配套的主题命名。 |

## English

This inventory covers v0.3.0 and the rest of the requested feature set. The product uses the existing Lampbean logo and the Chinese name 灯豆阅读.

| Area | In v0.3.0 | Planned |
| --- | --- | --- |
| Reading and navigation | Open a book, return to the shelf, browse its keyboard-accessible contents, jump to a chapter and return to the previous position. The toolbar shows page or section counts, a position slider and a bookmark button. Revisit or delete bookmarks from the notebook. | An AI-generated outline inside the reader. |
| Taps and page turns | Tap the left or right third to turn, or anywhere in the middle third to show the controls. The reader distinguishes taps from selection, drags, swipes and multi-touch. Choose horizontal pagination or vertical scrolling. Rapid turns cancel their transition. | Configurable zone sizes, sensitivity, tap and double-tap bindings and horizontal, vertical or diagonal swipes. Two-finger navigation, brightness and bookmark gestures. Volume-key paging. Cover and curl effects, tilt based on touch position and edge rebound. |
| Automatic and immersive reading | The toolbar starts hidden. A middle tap or keyboard command brings back bookmarks, contents and progress. The reader adapts to rotation, supports PDF spreads on wide screens and can highlight the current paragraph in flowing text. | Timed paging with speed, horizontal and scrolling modes, a pace indicator and pause/resume during selection. Tap-to-advance line focus. Fullscreen system chrome controls, edge or double-tap shortcuts and orientation lock. |
| Type and paper | Paper, day, night and system themes, plus higher contrast. Readium CSS and the browser handle line breaks, kerning and ligatures. Compact, standard and large presets offer live control over typeface, size, five weights, letter and paragraph spacing, leading, margins, indent and alignment. Bundled serif, sans-serif and rounded faces, book fonts and uploaded fonts are available. | A dedicated low-vision preset, named custom presets, separate bottom brightness and type controls, damped brightness adjustment, scheduled night mode and more paper skins. |
| Personal notes | Select text by holding or dragging. Add, edit and remove four-color highlights and notes, and open a marked passage. Find notes in one book or across the library, jump to the text and export excerpts. Review notes in a list or by their last edit date on the timeline. Offline edits sync when the saved book reconnects. | Hold a selection at the page corner to extend it across pages. More line styles, pull-out note stickers, chapter-grouped review and shareable quote cards. |
| Public notes and community | Personal notes belong to the account that created them. | Visibility settings, popular highlights, other readers’ comments on a paragraph, and a side-by-side view. Reactions, replies, follows, public feeds, shared reading, rankings and activity. |
| Organizing books | A responsive cover grid, list view and five shelf finishes. Check progress on a cover and filter by unread, in progress, halfway or finished. Sort by recent reading, addition date or title. Search the shelf, add categories, nest folders, categorize or move several books together. The browser also supports bulk removal. | Filter by updates or purchases, hide web fiction and use character poses for reading states. Grid capacity varies with viewport size. |
| Formats and reading records | Standalone and shared libraries with browser offline copies. Import personal EPUBs, PDFs, text, Markdown, images and comics. PDF supports zoom, trimming and experimental reflow. MOBI and AZW3 use Calibre. Set a daily goal, view time by book or review the last 7 or 30 days. | Dedicated weekly and annual reports with visual growth milestones. |
| Discovery and store | Search a personal library, inspect book details and import three original sample books. | Multilingual discovery and store, author pages, collections, events, charts, genres, public-domain catalog and web-fiction categories. Personalized, genre and popular recommendations, reviews and ratings. Previews, purchases, memberships, coupons, promotions, a permanent copy after three to five minutes of trial reading, and progress carried to the shelf. |
| Audio, reference and accessibility | Adjustable text and contrast, keyboard navigation, semantic controls and reduced-motion support in the reader. | TTS from the current passage, voice and speed, sleep timer, background and lock-screen control. Paragraph, sentence and word tracking with auto-scroll and distinct highlighting. Dictionary, translation and reference lookup. Full screen-reader and touch-target testing across platforms. |
| Accounts, sync and settings | Local access without a login. The server has a dedicated sign-in page, first-admin wizard, optional environment provisioning, member accounts and invites. Books, folders, categories, notes, bookmarks and positions belong to the account. Offline edits use a replayable sync log with conflict handling. English and Simplified Chinese interfaces. Settings includes time zone search, uploaded font previews, library QR codes and per-client disconnection. | Phone, email and third-party authentication, additional privacy controls, syncing type and gesture presets, offline cache management, notifications and youth mode. |
| Brand and interaction | The existing logo and localized product name. Phones use bottom navigation and tablets have a sidebar. Select the sidebar connection status to find the full library address in Settings. | Branded launch, loading, error and empty-shelf states, menu and chapter-end motion, bookmark and note stickers and related theme names. |
