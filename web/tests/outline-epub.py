"""A nested EPUB outline with two destinations in the same spine item."""
import sys
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

with ZipFile(sys.argv[1], "w", ZIP_DEFLATED) as book:
    book.writestr("mimetype", "application/epub+zip", ZIP_STORED)
    book.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    book.writestr("book.opf", """<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">coast</dc:identifier><dc:title>Along the Coast</dc:title><dc:language>en</dc:language></metadata>
      <manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
      <spine><itemref idref="chapter"/></spine></package>""")
    book.writestr("nav.xhtml", """<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
      <nav epub:type="toc"><ol><li><a href="chapter.xhtml">The headland</a>
      <ol><li><a href="chapter.xhtml#harbour">The harbour</a></li></ol></li></ol></nav></body></html>""")
    passage = "<p>We followed the old coast path to the water. The wind carried the sound of boats across the bay.</p>" * 30
    book.writestr("chapter.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>The headland</h1>' + passage + '<h2 id="harbour">The harbour</h2>' + passage + "</body></html>")
