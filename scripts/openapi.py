#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["openapi-spec-validator>=0.7,<1"]
# ///
"""Generate the NSH endpoint types from web/openapi.json.

python3 scripts/openapi.py writes the generated module. Pass --check to detect
drift without writing. Use uv run scripts/openapi.py --strict --check for
full OpenAPI 3.1 schema validation in an isolated environment.
"""

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / "web/openapi.json"
GENERATED = ROOT / "client/web/src/generated-api.ts"
METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "trace"}


def pointer(doc, reference):
    if not reference.startswith("#/"):
        raise ValueError(f"expected a local reference, got {reference}")
    value = doc
    for key in reference[2:].split("/"):
        value = value[key.replace("~1", "/").replace("~0", "~")]
    return value


def resolve(doc, node):
    return pointer(doc, node["$ref"]) if "$ref" in node else node


def check_references(doc, value):
    if isinstance(value, dict):
        if "$ref" in value:
            pointer(doc, value["$ref"])
        for child in value.values():
            check_references(doc, child)
    elif isinstance(value, list):
        for child in value:
            check_references(doc, child)


def operations(doc):
    ids = set()
    for path, item in doc["paths"].items():
        for method, op in item.items():
            if method not in METHODS:
                continue
            name = op["operationId"]
            if name in ids or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", name):
                raise ValueError(f"duplicate or invalid operationId {name}")
            ids.add(name)
            params = [resolve(doc, p) for p in item.get("parameters", []) + op.get("parameters", [])]
            keys = {(p["in"], p["name"]) for p in params}
            if len(keys) != len(params):
                raise ValueError(f"duplicate parameter on {name}")
            expected = set(re.findall(r"{([^}]+)}", path))
            actual = {p["name"] for p in params if p["in"] == "path" and p.get("required")}
            if expected != actual or not op.get("responses"):
                raise ValueError(f"missing path parameter or response on {name}")
            no_content = op["responses"].get("204")
            if no_content and resolve(doc, no_content).get("content"):
                raise ValueError(f"204 response on {name} must have an empty body")
            for requirement in op.get("security", doc.get("security", [])):
                if requirement.keys() - doc["components"]["securitySchemes"].keys():
                    raise ValueError(f"unknown credential scheme on {name}")
            yield path, method, name, op, params


def quoted(value):
    return json.dumps(value, ensure_ascii=False)


def key(value):
    return value if re.fullmatch(r"[A-Za-z_$][\w$]*", value) else quoted(value)


def union(types):
    return " | ".join(dict.fromkeys(types)) or "never"


def record(fields, depth):
    if not fields:
        return "Record<string, never>"
    indent = "  " * (depth + 1)
    return "{\n" + "".join(f"{indent}{field};\n" for field in fields) + "  " * depth + "}"


def ts(schema, depth=0):
    if schema is True:
        return "unknown"
    if schema is False:
        return "never"
    if "$ref" in schema:
        return f'Schemas[{quoted(schema["$ref"].split("/")[-1])}]'
    if "const" in schema:
        return quoted(schema["const"])
    if "enum" in schema:
        return union(map(quoted, schema["enum"]))
    for keyword in ("oneOf", "anyOf", "allOf"):
        if keyword in schema:
            types = [ts(s, depth) for s in schema[keyword]]
            return " & ".join(f"({t})" for t in types) if keyword == "allOf" else union(types)
    kind = schema.get("type")
    if isinstance(kind, list):
        return union(ts({**schema, "type": t}, depth) for t in kind)
    if kind == "object":
        required = schema.get("required", [])
        fields = [f"{key(k)}{'' if k in required else '?'}: {ts(v, depth + 1)}"
                  for k, v in schema.get("properties", {}).items()]
        extra = schema.get("additionalProperties")
        if isinstance(extra, dict) or extra is True or (extra is None and not fields):
            fields.append(f"[key: string]: {ts(extra if isinstance(extra, dict) else {})}")
        return record(fields, depth)
    if kind == "array":
        item = ts(schema.get("items", {}), depth)
        count = schema.get("maxItems")
        if count is not None and count == schema.get("minItems") and count <= 16:
            return "[" + ", ".join([item] * count) + "]"
        return f"Array<{item}>"
    if schema.get("format") == "binary":
        return "Uint8Array"
    return {None: "unknown", "integer": "number", "number": "number", "string": "string",
            "boolean": "boolean", "null": "null"}[kind]


def media_type(content, depth):
    return union(ts(media.get("schema", {}), depth) for media in content.values()) if content else "void"


def generate(doc, ops):
    lines = ["// Generated from web/openapi.json by scripts/openapi.py.", "", "export interface Schemas {"]
    for name, schema in doc["components"]["schemas"].items():
        lines.append(f"  {key(name)}: {ts(schema, 1)};")
    lines += ["}", "", "export interface Operations {"]
    paths = {}
    for path, method, name, op, params in ops:
        paths.setdefault(path, []).append((method, name))
        lines.append(f"  {name}: {{")
        for location in ("path", "query", "header", "cookie"):
            group = [p for p in params if p["in"] == location]
            if group:
                optional = "" if any(p.get("required") for p in group) else "?"
                fields = [f"{key(p['name'])}{'' if p.get('required') else '?'}: {ts(p['schema'], 3)}" for p in group]
                lines.append(f"    {location}{optional}: {record(fields, 2)};")
        if "requestBody" in op:
            body = resolve(doc, op["requestBody"])
            lines.append(f"    body{'' if body.get('required') else '?'}: {media_type(body['content'], 2)};")
        if "x-websocket-message" in op:
            lines.append(f"    message: {ts(op['x-websocket-message'], 2)};")
        fields = [f"{quoted(code)}: {media_type(resolve(doc, response).get('content'), 3)}"
                  for code, response in op["responses"].items()]
        lines.extend([f"    responses: {record(fields, 2)};", "  };"])
    lines += ["}", "", "export interface Paths {"]
    for path, entries in paths.items():
        fields = [f"{method}: Operations[{quoted(name)}]" for method, name in entries]
        lines.append(f"  {quoted(path)}: {record(fields, 1)};")
    lines += ["}", "", "export type EndpointPath = keyof Paths;", "",
              "/** Each security alternative lists the credentials required together. */",
              "export const endpoints = {"]
    for path, method, name, op, _ in ops:
        servers = op.get("servers", doc["paths"][path].get("servers", doc["servers"]))
        security = [list(requirement) for requirement in op.get("security", doc.get("security", []))]
        fields = {"method": method.upper(), "path": path, "servers": [s["url"] for s in servers],
                  "security": security}
        if "x-required-role" in op:
            fields["role"] = op["x-required-role"]
        if "x-mode" in op:
            fields["mode"] = op["x-mode"]
        lines.append(f"  /** {op['summary']} */")
        lines.append(f"  {name}: {{ " + ", ".join(f"{k}: {quoted(v)}" for k, v in fields.items()) + " },")
    return "\n".join(lines + ["} as const;", ""])


def unique_keys(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise ValueError(f"duplicate JSON key: {name}")
        result[name] = value
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify generated output without writing")
    parser.add_argument("--strict", action="store_true", help="also run the standards validator")
    args = parser.parse_args()
    doc = json.loads(CONTRACT.read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
    if not doc["openapi"].startswith("3.1."):
        parser.error("expected OpenAPI 3.1")
    check_references(doc, doc)
    if args.strict:
        try:
            from openapi_spec_validator import validate
        except ImportError:
            parser.error("install openapi-spec-validator or use uv run scripts/openapi.py --strict")
        validate(doc)
    ops = list(operations(doc))
    result = generate(doc, ops)
    if args.check:
        if not GENERATED.is_file() or GENERATED.read_text(encoding="utf-8") != result:
            parser.exit(1, "generated-api.ts is stale. Run python3 scripts/openapi.py.\n")
    else:
        GENERATED.write_text(result, encoding="utf-8")
    print(f"OpenAPI {doc['openapi']}, {len(doc['paths'])} paths, {len(ops)} operations")


if __name__ == "__main__":
    main()
