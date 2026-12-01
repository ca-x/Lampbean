"""Build a two-chapter EPUB using the real WOFF2 faces already shipped by the app."""

import sys
from base64 import b64decode
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


fonts = Path(__file__).resolve().parents[1] / "app" / "type" / "fonts"
package = """<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">paper</dc:identifier>
    <dc:title>Letters in the margin</dc:title><dc:language>en</dc:language></metadata>
  <manifest>
    <item id="leaves" href="leaves.xhtml" media-type="application/xhtml+xml"/>
    <item id="shore" href="shore.xhtml" media-type="application/xhtml+xml"/>
    <item id="type" href="type.css" media-type="text/css"/>
    <item id="regular" href="regular.woff2" media-type="font/woff2"/>
    <item id="italic" href="italic.woff2" media-type="font/woff2"/>
    <item id="callout" href="callout.png" media-type="image/png"/>
  </manifest><spine><itemref idref="leaves"/><itemref idref="shore"/></spine></package>"""
with ZipFile(sys.argv[1], "w", ZIP_DEFLATED) as book:
    book.writestr("mimetype", "application/epub+zip", ZIP_STORED)
    book.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    book.writestr("book.opf", package)
    book.writestr("callout.png", b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4ioAAAAASUVORK5CYII="))
    rules = []
    for face, style in [("Regular", "normal"), ("Italic", "italic")]:
        name = face.lower() + ".woff2"
        book.write(fonts / f"HelixMono-{face}.woff2", name)
        rules.append(f'@font-face {{ font-family: FieldPress; font-style: {style}; src: url("{name}"); }}')
    book.writestr("type.css", "\n".join(rules) + "\np, em { font-family: FieldPress; }")
    code = ('<pre><code><span class="kd">fn</span> <span class="nf">find</span>() {\n    let code = "' + "long_identifier_" * 24
            + '";\n    // 中文注释 </code><a class="co" href="#explanation"><img alt="1" src="callout.png"/></a><code>\n}</code></pre>'
            + '<p id="explanation">The listing has one callout.</p>')
    for chapter in ["Leaves", "Shore"]:
        plain = '<pre id="plain-listing"><code class="language-rust">let level = 42; // reading level</code></pre>' if chapter == "Shore" else ""
        book.writestr(chapter.lower() + ".xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><link href="type.css" rel="stylesheet"/></head><body><h1>{chapter}</h1><p>Wind turns the leaves. <em>Along the shore.</em></p><p lang="zh-CN">一盏灯，一页书。</p>{code}{plain}</body></html>')
