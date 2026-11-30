# 用 MCP 连接灯豆书库

在灯豆账号菜单的「MCP 访问令牌」中创建令牌，把书库地址和密钥交给你选定的 MCP 客户端。该客户端可以读取这个账号的藏书、目录、搜索片段、笔记和阅读统计。每个客户端可以使用单独的密钥，随后在账号菜单撤销。

以 Codex 为例，在启动 Codex 的环境里将密钥存入 `LAMPBEAN_MCP_TOKEN`，并将以下配置中的域名替换为你的书库域名。远程部署使用 HTTPS，本机实例可以使用启动时显示的回环地址和端口。

```toml
[mcp_servers.lampbean]
url = "https://books.example.org/mcp"
bearer_token_env_var = "LAMPBEAN_MCP_TOKEN"
```

连接后可试试“找出我书库里提到潮汐的段落”，或“列出我在这本书里写的笔记”。书籍 ID 来自书库或搜索结果。页码和章节索引从 0 开始。

| 工具 | 用途 | 参数 |
| --- | --- | --- |
| `list_books` | 列出自己的藏书 | `offset?`, `limit?` |
| `get_book` | 获取书籍详情和阅读进度 | `book_id` |
| `get_contents` | 浏览章节目录 | `book_id`, `offset?`, `limit?` |
| `search_library` | 搜索全库或一本书，返回片段和原文位置 | `query`, `book_id?`, `offset?` |
| `list_notes` | 回看自己的笔记、划线和书签 | `book_id?`, `offset?`, `limit?` |
| `reading_stats` | 查看最近 31 个有记录的日期及其阅读秒数 | 无 |

## Connect an MCP client

Open **MCP access tokens** in the account menu and create a token. Configure a Streamable HTTP client with the library’s `/mcp` URL and the key in its `Authorization: Bearer` header. The Codex configuration above reads the secret from the environment. Use HTTPS for a remote library or the launcher’s loopback origin for a local library. The client receives private reading data from this account. Issue a separate key per client so you can revoke its access independently.

Try “Find the passages about tides in my library” or “Show me my notes for this book.” Use `list_books` to find book IDs, `get_book` for metadata and progress, `get_contents` for chapters, `search_library` for matching passages, `list_notes` for personal annotations, and `reading_stats` for the latest 31 recorded days and seconds read. Page and section indexes are zero-based.

## HTTP integration

An authenticated Lampbean session issues a key using `POST /api/v1/keys` with a JSON body such as `{"name":"Desktop assistant","scope":"mcp"}`. Capture the one-time `token` and its `id`. Use the issuing session to list key metadata at `GET /api/v1/keys` or revoke a key with `DELETE /api/v1/keys/{id}`.

The transport accepts one JSON-RPC 2.0 message per `POST /mcp`. Send `Content-Type: application/json` and `Accept: application/json, text/event-stream`. Initialize the client, then include the negotiated `MCP-Protocol-Version` header on subsequent requests. Supported versions are `2025-03-26`, `2025-06-18`, and `2025-11-25`. The server returns JSON responses, accepts notifications with HTTP 202, and operates without a session ID. Discover the input schemas using `tools/list` and invoke a named tool using `tools/call`. Follow `next_offset` in paginated results until it is null. [Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

The private-library workflows draw on WeChat Reading’s bookshelf, book details, notes, search and reading-data commands. All six Lampbean tools query the connected Lampbean instance. [Tencent/WeChatReading](https://github.com/Tencent/WeChatReading)
