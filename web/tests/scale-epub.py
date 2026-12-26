"""A long flat chapter and a second chapter sharing the same ornament."""
from base64 import b64decode
import sys
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

with ZipFile(sys.argv[1], 'w', ZIP_DEFLATED) as book:
    book.writestr('mimetype', 'application/epub+zip', ZIP_STORED)
    book.writestr('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    book.writestr('book.opf', '''<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">coast</dc:identifier><dc:title>海岸观察手记</dc:title><dc:language>zh</dc:language></metadata>
      <manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
      <item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>
      <item id="dot" href="dot.png" media-type="image/png"/></manifest>
      <spine><itemref idref="a"/><itemref idref="b"/></spine></package>''')
    book.writestr('dot.png', b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
    ornaments = '<img src="dot.png" alt="."/>' * 24
    text = ''.join(f'<p>{n}. At dawn the tide turned, carrying the fishing boats out to sea.</p>' for n in range(8000))
    for name, body in [('a', text), ('b', '<blockquote><p>A sheltered bay.</p></blockquote>')]:
        book.writestr(name+'.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body>'+ornaments+body+'</body></html>')
