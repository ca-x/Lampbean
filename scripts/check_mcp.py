#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.30.0", "httpx>=0.27,<1"]
# ///
"""Exercise a local rd-server with the official MCP Python SDK and two temporary accounts."""

import argparse
import asyncio
import json
import os
import re
import secrets
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.shared.exceptions import McpError

TOOLS = {"list_books", "get_book", "get_contents", "search_library", "list_notes", "reading_stats"}
PROTOCOLS = ("2025-03-26", "2025-06-18", "2025-11-25")
ACCEPT = "application/json, text/event-stream"


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def rpc(method, params=None, request_id=1):
    return {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}


async def check(origin):
    async with httpx.AsyncClient(base_url=origin, trust_env=False) as api:
        async def post(path, body, token=None):
            response = await api.post("/api/v1" + path, json=body, headers=bearer(token) if token else {})
            response.raise_for_status()
            return response.json()

        owner = (await post("/auth/register", {"name":"reader", "password":secrets.token_urlsafe(24)}))["token"]
        password = secrets.token_urlsafe(24)
        await post("/users", {"name":"other", "password":password}, owner)
        other = (await post("/auth/login", {"name":"other", "password":password}))["token"]
        api.cookies.clear()
        mcp_key = await post("/keys", {"name":"SDK client", "scope":"mcp"}, owner)
        read_key = await post("/keys", {"name":"Read client", "scope":"read"}, owner)
        assert mcp_key["scope"] == "mcp"
        listed = await api.get("/api/v1/keys", headers=bearer(owner))
        assert listed.is_success and all("token" not in item for item in listed.json())

        async def upload(token, title, content):
            response = await api.post("/api/v1/docs", params={"name":title + ".txt"},
                                      headers={**bearer(token), "Content-Type":"application/octet-stream"},
                                      content=content.encode())
            response.raise_for_status()
            return response.json()

        book = await upload(owner, "Herbarium", "Field journal\n\nHornbeam leaf in the orchard.")
        await upload(owner, "Orchard", "Orchard journal\n\nPears and moss.")
        other_book = await upload(other, "Private atlas", "Private atlas\n\nHornbeam in the hidden atlas.")
        loc = {"v":1,"kind":"reflow","section":0,"para":0,"offset":0}
        note = {"id":"mcp-note","type":"note","note":"Compare the leaves","quote":"Hornbeam",
                "locator_start":loc,"locator_end":loc}
        await post("/docs/" + book["id"] + "/annotations", note, owner)
        await post("/docs/" + other_book["id"] + "/annotations", {**note,"note":"Private observation"}, other)

        async def message(body, token=mcp_key["token"], **headers):
            return await api.post("/mcp", headers={"Accept":ACCEPT, **bearer(token), **headers}, json=body)

        for version in PROTOCOLS:
            init = rpc("initialize", {"protocolVersion":version, "capabilities":{},
                                      "clientInfo":{"name":"lampbean-test","version":"1"}})
            assert (await message(init)).json()["result"]["protocolVersion"] == version
        for token in (owner, read_key["token"]):
            assert (await message(rpc("ping"), token)).status_code == 401
        cookie_reply = await api.post("/mcp", headers={"Accept":ACCEPT, "Cookie":"lampbean_session=" + owner},
                                      json=rpc("ping"))
        assert cookie_reply.status_code == 401
        assert (await api.get("/api/v1/docs",headers=bearer(mcp_key["token"]))).status_code in (401,403)
        assert (await message(rpc("ping"), **{"MCP-Protocol-Version":"1900-01-01"})).status_code == 400
        assert (await message(rpc("ping"), Accept="application/json")).status_code == 406
        assert (await message(rpc("ping"), Origin="https://unrelated.example")).status_code == 403
        initialized = await message({"jsonrpc":"2.0","method":"notifications/initialized"})
        assert initialized.status_code == 202 and not initialized.content

        async with httpx.AsyncClient(headers=bearer(mcp_key["token"]), trust_env=False) as transport:
            async with streamable_http_client(origin + "/mcp", http_client=transport) as (receive, send, session_id):
                async with ClientSession(receive, send) as session:
                    welcome = await session.initialize()
                    assert welcome.protocolVersion in PROTOCOLS and session_id() is None
                    await session.send_ping()
                    catalog = (await session.list_tools()).tools
                    assert {tool.name for tool in catalog} == TOOLS
                    assert all(tool.inputSchema["type"] == "object" for tool in catalog)

                    async def tool(name, arguments=None):
                        result = await session.call_tool(name, arguments or {})
                        assert not result.isError, f"{name} failed"
                        assert result.content and result.content[0].type == "text"
                        data = json.loads(result.content[0].text)
                        if result.structuredContent is not None:
                            assert result.structuredContent == data
                        assert other_book["id"] not in result.content[0].text
                        assert "Private observation" not in result.content[0].text
                        return data

                    first = await tool("list_books", {"limit":1})
                    assert len(first["items"]) == 1 and first["next_offset"] == 1
                    second = await tool("list_books", {"limit":1,"offset":first["next_offset"]})
                    assert len(second["items"]) == 1 and second["items"] != first["items"]
                    assert second.get("next_offset") is None
                    assert (await tool("get_book",{"book_id":book["id"]}))["book"]["id"] == book["id"]
                    assert "items" in await tool("get_contents",{"book_id":book["id"]})
                    assert (await tool("search_library",{"query":"Hornbeam","book_id":book["id"]}))["items"]
                    assert (await tool("search_library",{"query":"Hornbeam"}))["items"]
                    notes = await tool("list_notes",{"book_id":book["id"]})
                    assert len(notes["items"]) == 1 and notes["items"][0]["note"] == note["note"]
                    assert notes["items"][0]["locator"]["section"] == 0
                    assert "items" in await tool("reading_stats")
                    for name, arguments in [("get_book",{"book_id":other_book["id"]}),
                                            ("get_book",{}), ("list_books",{"limit":-1})]:
                        try:
                            denied = await session.call_tool(name, arguments)
                        except McpError:
                            continue
                        assert denied.isError, f"{name} unexpectedly succeeded"

        unknown = await message(rpc("absent/method"))
        assert unknown.json()["error"]["code"] == -32601
        invalid = await message(rpc("tools/call", {"name":"list_books","arguments":{"limit":0}}))
        assert invalid.json()["error"]["code"] == -32602
        revoked = await api.delete("/api/v1/keys/" + mcp_key["id"], headers=bearer(owner))
        assert revoked.status_code == 204
        assert (await message(rpc("tools/list"))).status_code == 401


async def main(binary):
    with TemporaryDirectory(prefix="lampbean-mcp-") as data:
        process = await asyncio.create_subprocess_exec(
            str(binary.resolve()), "--data-dir", data, "--listen", "127.0.0.1:0",
            env={k:v for k,v in os.environ.items() if not k.startswith("LAMPBEAN_ADMIN_")},
            stdout=asyncio.subprocess.PIPE,
        )
        try:
            line = await asyncio.wait_for(process.stdout.readline(), 30)
            address = re.search(rb"http://127\.0\.0\.1:\d+", line)
            if not address:
                raise RuntimeError("rd-server did not provide a loopback URL")
            await asyncio.wait_for(check(address.group().decode()), 90)
        finally:
            if process.returncode is None:
                process.terminate()
            await process.wait()
    print("Official MCP SDK exercised six tools, account isolation, pagination, versions and key revocation.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, nargs="?", default=Path("target/debug/rd-server"))
    asyncio.run(main(parser.parse_args().binary))
