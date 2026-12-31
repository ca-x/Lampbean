use std::{
    fs,
    io::{Cursor, Write},
    path::{Path, PathBuf},
};

use image::{DynamicImage, ImageFormat};
use rd_format::{inspect, page_text, render, section};
use tempfile::TempDir;
use zip::{ZipWriter, write::SimpleFileOptions};

fn archive(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for &(name, bytes) in entries {
        writer
            .start_file(name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

fn paths(bytes: &[u8]) -> (TempDir, PathBuf, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let blob = temp.path().join("a9f007");
    fs::write(&blob, bytes).unwrap();
    let output = temp.path().join("parsed");
    (temp, blob, output)
}

fn png(w: u32, h: u32) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    DynamicImage::new_rgb8(w, h)
        .write_to(&mut bytes, ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}

const CONTAINER: &[u8] = br#"<container><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#;
const PACKAGE: &[u8] = br#"<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>
<dc:title>Walking Home</dc:title><dc:creator>A. Roe</dc:creator><dc:creator>B. Lee</dc:creator><dc:language>en</dc:language></metadata>
<manifest><item id="a" href="text/first.xhtml" media-type="application/xhtml+xml"/>
<item id="b" href="text/second.xhtml" media-type="application/xhtml+xml"/>
<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>
<item id="pic" href="art/My%20Cover.png" properties="cover-image" media-type="image/png"/></manifest>
<spine><itemref idref="b"/><itemref idref="a"/></spine></package>"#;

#[test]
fn offline_batches_stop_at_count_and_byte_limits_without_skipping_sections() {
    let text = (0..258)
        .map(|n| format!("Notes from day {n}"))
        .collect::<Vec<_>>()
        .join("\x0c");
    let (_temp, blob, output) = paths(text.as_bytes());
    assert_eq!(inspect("notes.txt", &blob, &output).unwrap().pages, 258);
    let batch = |start| rd_format::section_batch(&output, start).unwrap();
    let first = batch(0);
    assert_eq!(first.len(), 256);
    assert_eq!(first[255], section(&output, 255).unwrap());
    assert_eq!(batch(256).len(), 2);
    assert!(rd_format::section_batch(&output, 258).is_err());
    fs::write(output.join("sections/256.html"), vec![b'a'; 1_048_577]).unwrap();
    assert_eq!(batch(255).len(), 1);
    assert!(batch(256).is_empty());
    assert_eq!(section(&output, 256).unwrap().len(), 1_048_577);
    assert_eq!(batch(257), [section(&output, 257).unwrap()]);
}

#[test]
fn epub_uses_spine_nested_nav_and_relocatable_safe_resources() {
    let bytes = archive(&[
        ("META-INF/container.xml", CONTAINER), ("OPS/book.opf", PACKAGE),
        ("OPS/nav.xhtml", br##"<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/second.xhtml">Start</a><ol><li><a href="text/first.xhtml#thing">Inside</a></li></ol></li></ol></nav></body></html>"##),
        ("OPS/text/first.xhtml", b"<html><body><p id='thing'>Second section</p></body></html>"),
        ("OPS/text/second.xhtml", b"<html><head><title>Ignore title</title></head><body><script>invisible()</script><h1>Opening</h1><p>Begin <em>here</em>.</p><img src='../art/My%20Cover.png' onload='no()'/><a href='first.xhtml#thing'>next</a><img src='https://example.com/remote'/></body></html>"),
        ("OPS/art/My Cover.png", &png(12, 16)),
    ]);
    let (temp, blob, output) = paths(&bytes);
    let book = inspect("renamed.zip", &blob, &output).unwrap();
    assert_eq!(
        (&*book.format, &*book.kind, book.pages),
        ("epub", "reflow", 2)
    );
    assert_eq!((&*book.title, &*book.lang), ("Walking Home", "en"));
    assert!(book.authors.contains("A. Roe") && book.authors.contains("B. Lee"));
    assert_eq!(
        book.toc
            .iter()
            .map(|t| (t.title.as_str(), t.index, t.level))
            .collect::<Vec<_>>(),
        [("Start", 0, 1), ("Inside", 1, 2)]
    );
    assert!(book.parts[0].contains("Begin here."));
    assert!(!book.parts[0].contains("invisible") && !book.parts[0].contains("Ignore title"));
    assert!(book.parts[1].contains("Second section"));
    assert!(output.join(book.cover.unwrap()).is_file());
    let moved = temp.path().join("hash");
    fs::rename(output, &moved).unwrap();
    let html = section(&moved, 0).unwrap();
    assert!(
        html.contains("../resources/") && html.contains("<em>here</em>"),
        "{html}"
    );
    assert!(!html.contains("onload") && !html.contains("script") && !html.contains("https://"));
    let asset = html
        .split("../resources/")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    assert!(image::open(moved.join("resources").join(asset)).is_ok());
    assert!(section(&moved, 2).is_err());
    assert_eq!(fs::read(blob).unwrap(), bytes);
}

#[test]
fn text_and_markdown_escape_content_and_index_visible_words() {
    let (_temp, blob, output) = paths("段落一\n\n<iframe>文字</iframe>\n".as_bytes());
    let text = inspect("手记.TXT", &blob, &output).unwrap();
    assert_eq!(
        (&*text.format, &*text.title, text.pages),
        ("txt", "手记", 1)
    );
    assert!(section(&output, 0).unwrap().contains("&lt;iframe&gt;"));
    let (_temp, blob, output) =
        paths(b"# Title\n\nA **bold** thought.\n<script>discard</script>\n");
    let md = inspect("notes.md", &blob, &output).unwrap();
    assert!(md.parts[0].contains("A bold thought."));
    assert!(!md.parts[0].contains("discard"));
    assert!(
        section(&output, 0)
            .unwrap()
            .contains("<strong>bold</strong>")
    );
}

#[test]
fn fixed_images_and_naturally_sorted_cbz_render_without_tools() {
    let small = png(12, 10);
    let large = png(30, 10);
    let (_temp, blob, output) = paths(&small);
    let book = inspect("scan.dat", &blob, &output).unwrap();
    assert_eq!(
        (book.format.as_str(), book.pages, book.parts.len()),
        ("png", 1, 1)
    );
    assert_eq!(
        image::load_from_memory(&render(&blob, &output, 0, 2.0).unwrap())
            .unwrap()
            .width(),
        24
    );
    assert!(page_text(&output, 0).unwrap().is_empty());
    assert!(render(&blob, &output, 1, 1.0).is_err());
    assert!(render(&blob, &output, 0, f32::NAN).is_err());
    let (_temp, blob, output) = paths(&archive(&[
        ("p10.png", &large),
        ("p2.png", &small),
        ("notes.txt", b"skip"),
    ]));
    let cbz = inspect("comic.cbz", &blob, &output).unwrap();
    assert_eq!((cbz.kind.as_str(), cbz.pages), ("fixed", 2));
    assert_eq!(
        image::load_from_memory(&render(&blob, &output, 0, 1.0).unwrap())
            .unwrap()
            .width(),
        12
    );
    assert_eq!(
        image::load_from_memory(&render(&blob, &output, 1, 1.0).unwrap())
            .unwrap()
            .width(),
        30
    );
    assert!(section(&output, 0).is_err());
}

#[test]
fn rejects_invalid_archives_and_never_extracts_paths_from_them() {
    for entry in [
        "../outside",
        "/absolute",
        "OPS\\outside",
        "OPS/../../outside",
    ] {
        let (temp, blob, output) = paths(&archive(&[(entry, b"x"), ("ok.png", &png(1, 1))]));
        assert!(inspect("bad.cbz", &blob, &output).is_err(), "{entry}");
        assert!(!temp.path().join("outside").exists());
    }
}

fn make_pdf(path: &Path) {
    use lopdf::{
        Document, Object, Stream,
        content::{Content, Operation},
        dictionary,
    };
    let mut doc = Document::with_version("1.5");
    let pages = doc.new_object_id();
    let font =
        doc.add_object(dictionary! {"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica"});
    let mut kids = Vec::new();
    for words in ["First lamp", "Second page"] {
        let data = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 24.into()]),
                Operation::new("Td", vec![20.into(), 80.into()]),
                Operation::new("Tj", vec![Object::string_literal(words)]),
                Operation::new("ET", vec![]),
            ],
        }
        .encode()
        .unwrap();
        let content = doc.add_object(Stream::new(dictionary! {}, data));
        kids.push(Object::Reference(doc.add_object(
            dictionary! {"Type"=>"Page","Parent"=>pages,"Contents"=>content},
        )));
    }
    let first = doc.new_object_id();
    let outlines =
        doc.add_object(dictionary! {"Type"=>"Outlines","First"=>first,"Last"=>first,"Count"=>1});
    doc.objects.insert(first,dictionary!{"Title"=>Object::string_literal("Second"),"Parent"=>outlines,"Dest"=>vec![kids[1].clone(),"Fit".into()]}.into());
    doc.objects.insert(pages,dictionary!{"Type"=>"Pages","Kids"=>kids,"Count"=>2,"MediaBox"=>vec![0.into(),0.into(),220.into(),120.into()],
        "Resources"=>dictionary!{"Font"=>dictionary!{"F1"=>font}}}.into());
    let root=doc.add_object(dictionary!{"Type"=>"Catalog","Pages"=>pages,"Outlines"=>outlines,"Lang"=>Object::string_literal("en")});
    let info=doc.add_object(dictionary!{"Title"=>lopdf::text_string("夜灯"),"Author"=>Object::string_literal("J. Smith")});
    doc.trailer.set("Root", root);
    doc.trailer.set("Info", info);
    doc.save(path).unwrap();
}

#[test]
fn pdf_index_metadata_geometry_and_outline_are_native() {
    let (_temp, blob, output) = paths(b"");
    make_pdf(&blob);
    let book = inspect("scan.txt", &blob, &output).unwrap();
    assert_eq!(
        (
            book.format.as_str(),
            book.title.as_str(),
            book.authors.as_str(),
            book.lang.as_str(),
            book.pages
        ),
        ("pdf", "夜灯", "J. Smith", "en", 2)
    );
    assert!(
        book.parts[0].contains("First lamp") && book.parts[1].contains("Second page"),
        "{:?}",
        book.parts
    );
    assert_eq!(
        (book.page_meta[0].width, book.page_meta[0].height),
        (220.0, 120.0)
    );
    assert_eq!(
        (
            book.toc[0].title.as_str(),
            book.toc[0].index,
            book.toc[0].level
        ),
        ("Second", 1, 1)
    );
    assert!(page_text(&output, 2).is_err());
    #[cfg(not(feature = "local-tools"))]
    assert!(render(&blob, &output, 0, 1.0).is_err());
}

#[test]
fn utf16_and_markdown_headings_keep_text_in_reading_order() {
    let text = "前页\x0c后页";
    let bytes: Vec<u8> = [0xff, 0xfe]
        .into_iter()
        .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
        .collect();
    let (_temp, blob, out) = paths(&bytes);
    let p = inspect("notes.txt", &blob, &out).unwrap();
    assert_eq!(p.parts, ["前页", "后页"]);
    let (_temp, blob, out) =
        paths(b"# One\n\nHello\n\n## Two\n\n| X | Y |\n|---|---|\n| 1 | 2 |\n");
    let p = inspect("notes.markdown", &blob, &out).unwrap();
    assert_eq!(
        (p.title.as_str(), p.format.as_str(), p.pages),
        ("One", "md", 2)
    );
    assert_eq!(
        (p.toc[1].title.as_str(), p.toc[1].index, p.toc[1].level),
        ("Two", 1, 2)
    );
    assert!(section(&out, 1).unwrap().contains("<table>"));
    assert!(render(&blob, &out, 0, 1.).is_err());
}

#[test]
fn fb2_and_zipped_fb2_import_sections_links_binary_cover_and_authors() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let xml = format!(
        r##"<FictionBook xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>Сказка</book-title>
    <author><first-name>Анна</first-name><last-name>Лу</last-name></author><lang>ru</lang><coverpage><image l:href="#pic"/></coverpage></title-info></description>
    <body><section id="letter"><title><p>Letter</p></title><p>Open <emphasis>slowly</emphasis>.</p><image l:href="#pic"/>
    <section><title><p>Appendix</p></title><p><a l:href="#letter">return</a></p></section></section></body>
    <binary id="pic" content-type="image/png">{}</binary></FictionBook>"##,
        STANDARD.encode(png(3, 4))
    );
    for (name, bytes) in [
        ("story.fb2", xml.as_bytes().to_vec()),
        ("story.FBZ", archive(&[("books/book.fb2", xml.as_bytes())])),
        (
            "story.fb2.zip",
            archive(&[("books/book.fb2", xml.as_bytes())]),
        ),
    ] {
        let (_temp, blob, out) = paths(&bytes);
        let p = inspect(name, &blob, &out).unwrap();
        assert_eq!(
            (
                p.title.as_str(),
                p.authors.as_str(),
                p.lang.as_str(),
                p.format.as_str(),
                p.pages
            ),
            ("Сказка", "Анна Лу", "ru", "fb2", 2)
        );
        assert!(p.parts[0].contains("Open slowly.") && !p.parts[0].contains("Appendix"));
        assert_eq!(p.toc[1].level, 2);
        assert!(section(&out, 0).unwrap().contains("../resources/"));
        assert!(section(&out, 1).unwrap().contains("href=\"0#rd-letter\""));
        assert_eq!(image::open(out.join(p.cover.unwrap())).unwrap().width(), 3);
    }
}

#[test]
fn epub2_ncx_cover_css_and_links_resolve_within_the_archive() {
    let opf=br#"<package><metadata><title>Archive</title><meta name="cover" content="art"/></metadata><manifest>
        <item id="c" href="s/ch.xhtml" media-type="application/xhtml+xml"/><item id="ncx" href="nav/toc.ncx" media-type="application/x-dtbncx+xml"/>
        <item id="art" href="cover.svg" media-type="image/svg+xml"/><item id="css" href="style/book.css" media-type="text/css"/>
        <item id="font" href="font/reader.ttf" media-type="font/ttf"/></manifest><spine toc="ncx"><itemref idref="c"/></spine></package>"#;
    let chapter = r##"<html lang="ja"><head><link rel="stylesheet" href="../style/book.css"/></head><body dir="rtl">
        <h2 id="start" class="opening">Start</h2><p><ruby>字<rt>じ</rt></ruby><a href="#start">back</a></p>
        <iframe srcdoc="bad">invisible</iframe><a href="%2f%2fremote.invalid">offsite</a><img src="%2e%2e/%2e%2e/%2e%2e/file" /></body></html>"##;
    let ncx=br##"<ncx><navMap><navPoint><navLabel><text>Top</text></navLabel><content src="../s/ch.xhtml"/>
        <navPoint><navLabel><text>Nested</text></navLabel><content src="../s/ch.xhtml#start"/></navPoint></navPoint></navMap></ncx>"##;
    let css=br#"@import "https://remote.invalid"; @font-face {font-family:Reader;src:url('../font/reader.ttf') format('truetype');}
        .opening {writing-mode:vertical-rl;font-family:Reader;background-image:url(https://remote.invalid);}
        @media screen { body { background: red } }"#;
    let svg=br##"<svg xmlns="http://www.w3.org/2000/svg" width="16" height="20"><rect width="16" height="20" fill="#225566"/></svg>"##;
    let ttf = minimal_ttf();
    let bytes = archive(&[
        ("META-INF/container.xml", CONTAINER),
        ("OPS/book.opf", opf),
        ("OPS/s/ch.xhtml", chapter.as_bytes()),
        ("OPS/nav/toc.ncx", ncx),
        ("OPS/style/book.css", css),
        ("OPS/font/reader.ttf", &ttf),
        ("OPS/cover.svg", svg),
    ]);
    let (_temp, blob, out) = paths(&bytes);
    let p = inspect("archive.epub", &blob, &out).unwrap();
    assert_eq!(
        p.toc
            .iter()
            .map(|v| (v.title.as_str(), v.level))
            .collect::<Vec<_>>(),
        [("Top", 1), ("Nested", 2)]
    );
    let html = section(&out, 0).unwrap();
    assert!(
        html.contains("href=\"#rd-start\"")
            && html.contains("dir=\"rtl\"")
            && html.contains("<ruby>"),
        "{html}"
    );
    assert!(!html.contains("remote.invalid") && !html.contains("iframe"));
    let file = html
        .split("../resources/")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    let css = fs::read_to_string(out.join("resources").join(file)).unwrap();
    assert!(
        css.contains(".rd-book .opening")
            && css.contains("writing-mode:vertical-rl")
            && css.contains("@font-face"),
        "{css}"
    );
    assert!(
        !css.contains("remote.invalid") && !css.contains("@media") && !css.contains("background")
    );
    let font = css
        .split("url(\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    assert_eq!(fs::read(out.join("resources").join(font)).unwrap(), ttf);
    assert_eq!(image::open(out.join(p.cover.unwrap())).unwrap().width(), 16);
}

// The three mandatory SFNT metric tables with a single glyph; sufficient for a parser fixture.
fn minimal_ttf() -> Vec<u8> {
    let mut bytes = vec![0u8; 184];
    bytes[..4].copy_from_slice(&0x10000u32.to_be_bytes());
    bytes[4..6].copy_from_slice(&3u16.to_be_bytes());
    for (i, (tag, offset, length)) in [
        (b"head", 60u32, 54u32),
        (b"hhea", 116, 36),
        (b"maxp", 152, 32),
    ]
    .into_iter()
    .enumerate()
    {
        let p = 12 + i * 16;
        bytes[p..p + 4].copy_from_slice(tag);
        bytes[p + 8..p + 12].copy_from_slice(&offset.to_be_bytes());
        bytes[p + 12..p + 16].copy_from_slice(&length.to_be_bytes());
    }
    bytes[78..80].copy_from_slice(&1000u16.to_be_bytes());
    bytes[152..156].copy_from_slice(&0x10000u32.to_be_bytes());
    bytes[156..158].copy_from_slice(&1u16.to_be_bytes());
    bytes
}

#[test]
fn fixed_layout_epub_image_wrapper_renders_in_process() {
    let opf=br#"<package><metadata><title>Album</title><meta property="rendition:layout">pre-paginated</meta></metadata><manifest>
        <item id="s" href="wrap.xhtml" media-type="application/xhtml+xml"/><item id="p" href="p.png" media-type="image/png"/></manifest><spine><itemref idref="s"/></spine></package>"#;
    let chapter=br#"<html><body><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="p.png"/></svg></body></html>"#;
    let (_temp, blob, out) = paths(&archive(&[
        ("META-INF/container.xml", CONTAINER),
        ("OPS/book.opf", opf),
        ("OPS/wrap.xhtml", chapter),
        ("OPS/p.png", &png(11, 20)),
    ]));
    let p = inspect("album.epub", &blob, &out).unwrap();
    assert_eq!((p.kind.as_str(), p.pages), ("fixed", 1));
    assert_eq!(
        image::load_from_memory(&render(&blob, &out, 0, 2.).unwrap())
            .unwrap()
            .height(),
        40
    );
}

#[test]
fn archive_limits_broken_spine_and_encrypted_epub_are_reported() {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    writer.start_file("overexpanded.txt", options).unwrap();
    writer.write_all(&vec![b'x'; 2 * 1024 * 1024]).unwrap();
    let (_temp, blob, out) = paths(&writer.finish().unwrap().into_inner());
    assert!(matches!(
        inspect("large.epub", &blob, &out),
        Err(rd_format::FormatError::Limit(_))
    ));
    let (_temp, blob, out) = paths(&archive(&[
        ("META-INF/container.xml", CONTAINER),
        ("OPS/book.opf", PACKAGE),
    ]));
    assert!(inspect("broken.epub", &blob, &out).is_err());
    let enc=br#"<encryption><EncryptedData><EncryptionMethod Algorithm="urn:protected"/><CipherData><CipherReference URI="OPS/text/first.xhtml"/></CipherData></EncryptedData></encryption>"#;
    let (_temp, blob, out) = paths(&archive(&[
        ("META-INF/container.xml", CONTAINER),
        ("META-INF/encryption.xml", enc),
        ("OPS/book.opf", PACKAGE),
        ("OPS/text/first.xhtml", b"<p>first</p>"),
        ("OPS/text/second.xhtml", b"<p>second</p>"),
    ]));
    assert!(matches!(
        inspect("protected.epub", &blob, &out),
        Err(rd_format::FormatError::Unsupported(_))
    ));
}

#[test]
fn pdf_import_works_with_an_empty_program_path() {
    const FLAG: &str = "RD_FORMAT_NO_EXECUTABLES_TEST";
    if std::env::var_os(FLAG).is_none() {
        let dir = tempfile::tempdir().unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "pdf_import_works_with_an_empty_program_path"])
            .env(FLAG, "1")
            .env("PATH", dir.path())
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let (_temp, blob, out) = paths(b"");
    make_pdf(&blob);
    let p = inspect("book.pdf", &blob, &out).unwrap();
    assert_eq!(p.pages, 2);
    assert!(p.parts[1].contains("Second page"));
    assert!(page_text(&out, 0).unwrap().is_empty());
    assert!(matches!(
        render(&blob, &out, 0, 1.),
        Err(rd_format::FormatError::Unavailable(_))
    ));
}

#[test]
#[cfg(feature = "local-tools")]
#[ignore = "requires pdftocairo and pdftotext"]
fn poppler_rotated_crop_box_matches_real_ink_in_png() {
    use lopdf::Object;
    let (_temp, blob, out) = paths(b"");
    make_pdf(&blob);
    let mut doc = lopdf::Document::load(&blob).unwrap();
    let first = doc.get_pages()[&1];
    let page = doc.get_object_mut(first).unwrap().as_dict_mut().unwrap();
    page.set(
        "CropBox",
        vec![Object::from(10), 0.into(), 210.into(), 110.into()],
    );
    page.set("Rotate", 90);
    doc.save(&blob).unwrap();
    let p = inspect("book.pdf", &blob, &out).unwrap();
    assert_eq!(
        (
            p.page_meta[0].width,
            p.page_meta[0].height,
            p.page_meta[0].rotation
        ),
        (110., 200., 90)
    );
    let img = image::load_from_memory(&render(&blob, &out, 0, 2.).unwrap())
        .unwrap()
        .into_luma8();
    assert_eq!(img.dimensions(), (220, 400));
    let words = page_text(&out, 0).unwrap();
    let word = words
        .iter()
        .find(|b| b.text == "First")
        .unwrap_or_else(|| panic!("missing first word in {words:?}"));
    let [x, y, xx, yy] = word.rect;
    assert!(word.confidence.is_none() && xx > x && yy > y);
    let ink = ((y * 400.) as u32..(yy * 400.) as u32).any(|row| {
        ((x * 220.) as u32..(xx * 220.) as u32).any(|col| img.get_pixel(col, row)[0] < 64)
    });
    assert!(ink, "word rectangle contains no ink: {:?}", word.rect);
    assert!(output_cover_is_decodable(&out, &p));
}

#[cfg(feature = "local-tools")]
fn output_cover_is_decodable(out: &Path, book: &rd_format::Publication) -> bool {
    book.cover
        .as_ref()
        .is_some_and(|file| image::open(out.join(file)).is_ok())
}

#[test]
#[cfg(feature = "local-tools")]
#[ignore = "requires Poppler and Tesseract with eng data"]
fn real_ocr_persists_and_searchable_pdf_preserves_page_order() {
    let (_temp, blob, out) = paths(b"");
    make_pdf(&blob);
    let original = fs::read(&blob).unwrap();
    inspect("scans.pdf", &blob, &out).unwrap();
    // Build a true raster-only book from the test pages, with no pre-existing searchable text.
    let first = render(&blob, &out, 0, 3.).unwrap();
    let second = render(&blob, &out, 1, 3.).unwrap();
    let (_images, comic, scans) = paths(&archive(&[("2.png", &second), ("1.png", &first)]));
    let p = inspect("pages.cbz", &comic, &scans).unwrap();
    assert!(p.parts.iter().all(String::is_empty));
    let words = rd_format::ocr(&comic, &scans, 0, "en").unwrap();
    assert!(words.iter().any(|w| w.text == "First"), "{words:?}");
    assert!(
        words
            .iter()
            .all(|w| w.confidence.is_some_and(|c| (0.0..=1.0).contains(&c))
                && w.rect.iter().all(|v| (0.0..=1.0).contains(v)))
    );
    assert_eq!(words, page_text(&scans, 0).unwrap());
    assert!(rd_format::ocr(&comic, &scans, 0, "../model").is_err());
    assert_eq!(words, page_text(&scans, 0).unwrap());
    let exported = rd_format::searchable_pdf(&comic, &scans, "eng").unwrap();
    let exported = lopdf::Document::load_mem(&exported).unwrap();
    assert_eq!(exported.get_pages().len(), 2);
    assert!(exported.extract_text(&[1]).unwrap().contains("First"));
    assert!(exported.extract_text(&[2]).unwrap().contains("Second"));
    assert_eq!(fs::read(&blob).unwrap(), original);
}

#[test]
#[cfg(feature = "local-tools")]
#[ignore = "requires Calibre ebook-convert"]
fn calibre_converts_personal_mobi_and_azw3_from_extensionless_blobs() {
    let temp = tempfile::tempdir().unwrap();
    let html = temp.path().join("source.html");
    fs::write(
        &html,
        "<html><body><h1>Notebook</h1><p>Seabirds circle the pier.</p><h1>Headland</h1><p>Another shore.</p></body></html>",
    )
    .unwrap();
    for ext in ["mobi", "azw3"] {
        let input = temp.path().join(format!("book.{ext}"));
        let mut generator = std::process::Command::new("ebook-convert");
        generator.args([&html, &input]).args([
            "--title",
            "Coastal walks",
            "--authors",
            "Ada Fields",
            "--chapter",
            "//h:h1",
            "--level1-toc",
            "//h:h1",
        ]);
        if ext == "mobi" {
            generator.arg("--mobi-toc-at-start");
        }
        let created = generator
            .env("CALIBRE_CONFIG_DIRECTORY", temp.path().join("config"))
            .env("CALIBRE_TEMP_DIR", temp.path())
            .output()
            .unwrap();
        assert!(
            created.status.success(),
            "{}",
            String::from_utf8_lossy(&created.stderr)
        );
        let bytes = fs::read(input).unwrap();
        let (_dir, blob, out) = paths(&bytes);
        let p = inspect(&format!("personal copy.{ext}"), &blob, &out).unwrap();
        assert_eq!(
            (
                p.format.as_str(),
                p.title.as_str(),
                p.authors.as_str(),
                p.kind.as_str()
            ),
            (ext, "Coastal walks", "Ada Fields", "reflow")
        );
        let index = p
            .parts
            .iter()
            .position(|s| s.contains("Seabirds circle the pier"))
            .unwrap();
        assert!(
            section(&out, index as u32)
                .unwrap()
                .contains("Seabirds circle the pier")
        );
        assert!(out.join("converted.epub").is_file());
        assert_eq!(fs::read(blob).unwrap(), bytes);
    }
}

#[test]
#[cfg(feature = "local-tools")]
#[ignore = "requires DjVuLibre c44, ddjvu and Poppler"]
fn djvu_conversion_renders_the_derived_pdf_and_preserves_original() {
    let temp = tempfile::tempdir().unwrap();
    let mut ppm = b"P6\n64 96\n255\n".to_vec();
    for y in 0..96u8 {
        for x in 0..64u8 {
            ppm.extend_from_slice(&[x * 3, 0, y * 2]);
        }
    }
    fs::write(temp.path().join("scan.ppm"), ppm).unwrap();
    let status = std::process::Command::new("c44")
        .current_dir(temp.path())
        .args(["-dpi", "72", "scan.ppm", "scan.djvu"])
        .status()
        .unwrap();
    assert!(status.success());
    let bytes = fs::read(temp.path().join("scan.djvu")).unwrap();
    let (_dir, blob, out) = paths(&bytes);
    let p = inspect("djvu with space.djv", &blob, &out).unwrap();
    assert_eq!(
        (p.format.as_str(), p.kind.as_str(), p.pages),
        ("djvu", "fixed", 1)
    );
    assert!(out.join("converted.pdf").is_file());
    let img = image::load_from_memory(&render(&blob, &out, 0, 1.).unwrap())
        .unwrap()
        .into_rgb8();
    assert!(img.height() > img.width());
    assert!(img.pixels().any(|pixel| pixel[0] > 60 && pixel[1] < 50));
    assert_eq!(fs::read(blob).unwrap(), bytes);
}

#[test]
fn auto_crop_and_columns_follow_page_ink_without_changing_coordinates() {
    let mut scan = image::GrayImage::from_pixel(400, 520, image::Luma([255]));
    scan.put_pixel(2, 1, image::Luma([0]));
    // A full-width title and nine lines of two-column text, surrounded by white margins.
    for (y, left, right) in [(40, 50, 350)]
        .into_iter()
        .chain((0..9).flat_map(|i| [(110 + i * 32, 45, 178), (110 + i * 32, 226, 355)]))
    {
        for row in y..y + 6 {
            for x in left..right {
                scan.put_pixel(x, row, image::Luma([25]));
            }
        }
    }
    let mut bytes = Cursor::new(Vec::new());
    DynamicImage::ImageLuma8(scan)
        .write_to(&mut bytes, ImageFormat::Png)
        .unwrap();
    let png = bytes.into_inner();
    let layout = rd_format::PageLayout::from_png(&png).unwrap();
    let [x, y, xx, yy] = layout.crop;
    assert!(
        (0.07..0.12).contains(&x)
            && (0.04..0.08).contains(&y)
            && (0.88..0.93).contains(&xx)
            && (0.70..0.76).contains(&yy),
        "{layout:?}"
    );
    assert_eq!(layout.columns.len(), 2, "{layout:?}");
    assert!((0.46..0.54).contains(&layout.columns[0][2]));
    assert!(layout.columns[0][1] > 0.18 && layout.columns[1][0] >= layout.columns[0][2]);
    let (_temp, blob, out) = paths(&png);
    inspect("columns.png", &blob, &out).unwrap();
    assert_eq!(rd_format::page_layout(&blob, &out, 0).unwrap(), layout);
    assert_eq!(rd_format::page_layout(&blob, &out, 0).unwrap(), layout);
    assert!(rd_format::page_layout(&blob, &out, 1).is_err());
    assert_eq!(
        image::load_from_memory(&render(&blob, &out, 0, 1.).unwrap())
            .unwrap()
            .width(),
        400
    );
}

#[test]
fn layout_keeps_blank_transparent_and_full_bleed_pages_whole() {
    for img in [
        DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            60,
            100,
            image::Rgba([0, 0, 0, 0]),
        )),
        DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            60,
            100,
            image::Rgb([22, 64, 83]),
        )),
        DynamicImage::ImageLuma8(image::GrayImage::from_pixel(60, 100, image::Luma([255]))),
    ] {
        let mut bytes = Cursor::new(Vec::new());
        img.write_to(&mut bytes, ImageFormat::Png).unwrap();
        let layout = rd_format::PageLayout::from_png(bytes.get_ref()).unwrap();
        assert_eq!(layout.crop, [0., 0., 1., 1.]);
        assert!(layout.columns.is_empty());
    }
    assert!(rd_format::PageLayout::from_png(b"wrong").is_err());
}

#[test]
fn single_column_lines_and_a_centered_illustration_do_not_suggest_a_split() {
    let mut scan = image::GrayImage::from_pixel(240, 320, image::Luma([255]));
    for i in 0..8 {
        for y in 60 + i * 22..67 + i * 22 {
            for x in 20..200 - (i % 3) * 15 {
                scan.put_pixel(x, y, image::Luma([0]));
            }
        }
    }
    for y in 248..275 {
        for x in 74..165 {
            scan.put_pixel(x, y, image::Luma([100]));
        }
    }
    let mut bytes = Cursor::new(Vec::new());
    DynamicImage::ImageLuma8(scan)
        .write_to(&mut bytes, ImageFormat::Png)
        .unwrap();
    let layout = rd_format::PageLayout::from_png(bytes.get_ref()).unwrap();
    assert!(layout.crop[1] < 60. / 320. && layout.crop[3] > 275. / 320.);
    assert!(layout.columns.is_empty());
}

#[test]
fn collection_faces_keep_shared_tables_and_independent_metrics() {
    let single = minimal_ttf();
    // Two SFNT directories share the head and maxp tables; their hhea tables are distinct.
    let mut ttc = vec![0u8; 324];
    ttc[0..4].copy_from_slice(b"ttcf");
    ttc[4..8].copy_from_slice(&0x10000u32.to_be_bytes());
    ttc[8..12].copy_from_slice(&2u32.to_be_bytes());
    ttc[12..16].copy_from_slice(&20u32.to_be_bytes());
    ttc[16..20].copy_from_slice(&80u32.to_be_bytes());
    for (face, start) in [20, 80].into_iter().enumerate() {
        ttc[start..start + 60].copy_from_slice(&single[..60]);
        for (i, offset) in [140, 196 + 36 * face, 268].into_iter().enumerate() {
            let p = start + 12 + i * 16 + 8;
            ttc[p..p + 4].copy_from_slice(&(offset as u32).to_be_bytes());
        }
        let ascender = [700i16, 870][face];
        let hhea = 196 + 36 * face;
        ttc[hhea..hhea + 36].copy_from_slice(&single[116..152]);
        ttc[hhea + 4..hhea + 6].copy_from_slice(&ascender.to_be_bytes());
    }
    ttc[140..194].copy_from_slice(&single[60..114]);
    ttc[268..300].copy_from_slice(&single[152..184]);
    for (i, ascent) in [700, 870].into_iter().enumerate() {
        let data = rd_format::ttc_face(&ttc, i as u32).unwrap();
        let face = ttf_parser::Face::parse(&data, 0).unwrap();
        assert_eq!(face.ascender(), ascent);
        assert!(ttf_parser::fonts_in_collection(&data).is_none());
        assert_eq!(
            data.as_chunks::<4>()
                .0
                .iter()
                .fold(0u32, |a, v| a.wrapping_add(u32::from_be_bytes(*v))),
            0xb1b0_afba
        );
    }
    assert!(rd_format::ttc_face(&ttc, 2).is_err());
    assert!(rd_format::ttc_face(&single, 0).is_err());
    assert!(rd_format::ttc_face(&ttc[..150], 0).is_err());
}

#[test]
fn standalone_html_uses_sanitized_reflow_and_only_local_fragments() {
    let source = br##"<html><head><link rel="stylesheet" href="/style.css"><style>p{color:red}</style></head>
      <body onload="fixture()"><h1>Station</h1><p id="arrival">Next stop</p><a href="#arrival">Return</a>
      <img src="../../outside.png"><img src="https://example.test/picture"><a href="https://example.test/">Site</a>
      <script>fixture()</script><iframe src="file:///etc/test"></iframe><p style="background:url(fixture)">Home</p></body></html>"##;
    for name in ["station.html", "station.HTM", "station.xhtml"] {
        let (_dir, blob, out) = paths(source);
        let book = inspect(name, &blob, &out).unwrap();
        assert_eq!(
            (&*book.format, &*book.kind, &*book.title),
            ("html", "reflow", "Station")
        );
        let safe = section(&out, 0).unwrap();
        assert!(safe.contains("href=\"#rd-arrival\"") && safe.contains("Next stop"));
        for rejected in [
            "<script",
            "<style",
            "<link",
            "<iframe",
            "onload",
            "fixture",
            "style=",
            "example.test",
            "outside.png",
            "file://",
        ] {
            assert!(!safe.contains(rejected), "{rejected} in {safe}");
        }
    }
}

#[test]
fn markdown_zip_resolves_bundled_images_only_and_preserves_tasks() {
    let data = archive(&[("notes/readme.markdown", b"# Notes\n\n- [x] done\n- [ ] pending\n\n![chart](../pics/a%20b.png) ![outside](../../pics/a%20b.png) ![](file:///tmp/a.png) ![](https://example.org/a.png)"), ("pics/a b.png", &png(20, 30))]);
    let (_temp, blob, out) = paths(&data);
    let md = inspect("notes.zip", &blob, &out).unwrap();
    assert_eq!(md.format, "md.zip");
    let html = section(&out, 0).unwrap();
    assert_eq!(html.matches("<img").count(), 1);
    assert!(html.contains("../resources/") && html.contains("chart"));
    assert!(html.contains("☑ done") && html.contains("☐ pending"));
    let (_temp, blob, out) = paths(&data);
    assert_eq!(inspect("comic.cbz", &blob, &out).unwrap().format, "cbz");
    let (_temp, blob, out) = paths(&data);
    assert_eq!(inspect("Notes.MDZ", &blob, &out).unwrap().format, "md.zip");
    assert!(section(&out, 0).unwrap().contains("../resources/"));
}

#[test]
fn missing_bundle_entry_does_not_import_the_cover_as_a_comic() {
    let data = archive(&[
        ("cover.png", &png(40, 60)),
        ("first.md", b"one"),
        ("second.md", b"two"),
    ]);
    for name in ["notes.mdz", "novel.fbz"] {
        let (_temp, blob, out) = paths(&data);
        assert!(inspect(name, &blob, &out).is_err());
    }
}

#[test]
fn text_chapters_keep_preface_and_do_not_promote_sentences() {
    let (_temp, blob, out) =
        paths("序言\r\n第一章 初见\n第一章里说了很多。\n第２回：再见\n尾声".as_bytes());
    let txt = inspect("故事.text", &blob, &out).unwrap();
    assert_eq!(txt.title, "故事");
    assert_eq!(txt.toc.len(), 2);
    assert_eq!(txt.toc[0].index, 1);
    assert!(txt.parts[1].contains("第一章里"));
    assert!(txt.parts[2].contains("尾声"));
}

#[test]
fn markdown_bundle_uses_root_entry_and_only_decodes_referenced_images() {
    let data = archive(&[
        (
            "index.md",
            br#"# Book

<img src="photo.png" width="120" height="90000" onload="alert()">"#,
        ),
        ("other.md", b"# Other"),
        ("photo.png", &png(30, 50)),
        ("unused.png", b"broken"),
    ]);
    let (_temp, blob, out) = paths(&data);
    let book = inspect("notes.zip", &blob, &out).unwrap();
    assert_eq!(book.title, "Book");
    let html = section(&out, 0).unwrap();
    assert!(html.contains(r#"width="120""#));
    assert!(!html.contains("onload") && !html.contains("90000"));
}
