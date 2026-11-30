use std::{
    ffi::OsStr,
    fs::{self, File},
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use crate::{
    FormatError, Layout, MAX_BOOK, MIB, PageMeta, Publication, Result, Source, TextBlock, invalid,
    read_limited, render_page, write_asset, xml,
};

fn run(program: &'static str, args: &[&OsStr], dir: &Path, seconds: u64) -> Result<()> {
    let mut cmd = Command::new(program);
    let stderr = dir.join("tool.log");
    cmd.args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(File::create(&stderr)?)
        .env("TMPDIR", dir)
        .env("TMP", dir)
        .env("TEMP", dir)
        .env("OMP_THREAD_LIMIT", "1");
    if program == "ebook-convert" {
        cmd.env("CALIBRE_CONFIG_DIRECTORY", dir.join("config"))
            .env("CALIBRE_TEMP_DIR", dir);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
        // SAFETY: setrlimit is async-signal-safe and both pointers refer to initialized stack locals.
        unsafe {
            cmd.pre_exec(|| {
                let size = libc::rlimit {
                    rlim_cur: MAX_BOOK as libc::rlim_t,
                    rlim_max: MAX_BOOK as libc::rlim_t,
                };
                if libc::setrlimit(libc::RLIMIT_FSIZE, &size) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            FormatError::Unavailable(program)
        } else {
            e.into()
        }
    })?;
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if start.elapsed() > Duration::from_secs(seconds) {
            #[cfg(unix)]
            {
                // SAFETY: this child leads the newly allocated process group; it has not been reaped.
                unsafe {
                    libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
                }
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err(FormatError::Tool(format!("{program} timed out")));
        }
        thread::sleep(Duration::from_millis(20));
    };
    if !status.success() {
        let mut details = Vec::new();
        File::open(stderr)?.take(4096).read_to_end(&mut details)?;
        return Err(FormatError::Tool(format!(
            "{program} exited with {status}: {}",
            String::from_utf8_lossy(&details).trim()
        )));
    }
    Ok(())
}

fn scratch(output: &Path) -> Result<tempfile::TempDir> {
    Ok(tempfile::tempdir_in(output.canonicalize()?)?)
}

pub(super) fn render_pdf(
    original: &Path,
    output: &Path,
    n: u32,
    long_edge: u32,
) -> Result<Vec<u8>> {
    let dir = scratch(output)?;
    let page = (n + 1).to_string();
    let edge = long_edge.to_string();
    let original = original.canonicalize()?;
    run(
        "pdftocairo",
        &[
            "-png".as_ref(),
            "-singlefile".as_ref(),
            "-cropbox".as_ref(),
            "-f".as_ref(),
            page.as_ref(),
            "-l".as_ref(),
            page.as_ref(),
            "-scale-to".as_ref(),
            edge.as_ref(),
            original.as_os_str(),
            "page".as_ref(),
        ],
        dir.path(),
        60,
    )?;
    read_limited(&dir.path().join("page.png"), 96 * MIB)
}

pub(super) fn enrich_pdf(original: &Path, output: &Path, book: &mut Publication) -> Result<()> {
    let dir = scratch(output)?;
    let original = original.canonicalize()?;
    let mut text_bytes = 0;
    for (batch, pages) in book.page_meta.chunks(32).enumerate() {
        let start = batch * 32;
        let first = (start + 1).to_string();
        let last = (start + pages.len()).to_string();
        let result = run(
            "pdftotext",
            &[
                "-bbox".as_ref(),
                "-cropbox".as_ref(),
                "-enc".as_ref(),
                "UTF-8".as_ref(),
                "-f".as_ref(),
                first.as_ref(),
                "-l".as_ref(),
                last.as_ref(),
                original.as_os_str(),
                "bbox.html".as_ref(),
            ],
            dir.path(),
            40,
        );
        if result.is_err() {
            break;
        }
        let file = dir.path().join("bbox.html");
        let Ok(bytes) = read_limited(&file, 32 * MIB) else {
            continue;
        };
        let Ok(s) = std::str::from_utf8(&bytes) else {
            continue;
        };
        let Ok(words) = bbox(s, pages) else { continue };
        for (offset, blocks) in words.into_iter().enumerate() {
            if blocks.is_empty() {
                continue;
            }
            let n = start + offset;
            if book.parts[n].is_empty() {
                book.parts[n] = blocks
                    .iter()
                    .map(|b| b.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                text_bytes += book.parts[n].len();
                if text_bytes > 64 * MIB as usize {
                    return Err(FormatError::Limit("PDF search text"));
                }
            }
            write_asset(
                &output.join(format!("native/{n}.json")),
                &serde_json::to_vec(&blocks)?,
            )?;
        }
    }
    if let Ok(bytes) = render_pdf(&original, output, 0, 384) {
        write_asset(&output.join("cover.png"), &bytes)?;
        book.cover = Some("cover.png".into());
    }
    Ok(())
}

fn rect(x: f32, y: f32, xx: f32, yy: f32, w: f32, h: f32) -> Option<[f32; 4]> {
    let mut v = [x / w, y / h, xx / w, yy / h];
    if !v.iter().all(|v| v.is_finite()) {
        return None;
    }
    for e in &mut v {
        *e = e.clamp(0., 1.);
    }
    (v[0] < v[2] && v[1] < v[3]).then_some(v)
}

fn bbox(markup: &str, meta: &[PageMeta]) -> Result<Vec<Vec<TextBlock>>> {
    let doc = xml(markup)?;
    let mut pages = Vec::new();
    let number = |n: roxmltree::Node<'_, '_>, k: &str| n.attribute(k)?.parse::<f32>().ok();
    for p in doc.descendants().filter(|n| n.has_tag_name("page")) {
        let page = meta
            .get(pages.len())
            .ok_or_else(|| invalid("extra Poppler page"))?;
        let (mut w, mut h) = number(p, "width")
            .zip(number(p, "height"))
            .ok_or_else(|| invalid("missing Poppler page size"))?;
        // Poppler reports the unrotated crop box, but word coordinates already follow display rotation.
        if matches!(page.rotation, 90 | 270) {
            std::mem::swap(&mut w, &mut h);
        }
        let words = p
            .descendants()
            .filter(|n| n.has_tag_name("word"))
            .filter_map(|n| {
                let rect = rect(
                    number(n, "xMin")?,
                    number(n, "yMin")?,
                    number(n, "xMax")?,
                    number(n, "yMax")?,
                    w,
                    h,
                )?;
                Some(TextBlock {
                    text: n.text()?.into(),
                    rect,
                    confidence: None,
                })
            })
            .collect();
        pages.push(words);
    }
    if pages.len() != meta.len() {
        return Err(invalid("incomplete Poppler text layer"));
    }
    Ok(pages)
}

pub(super) fn convert_pdf(original: &Path, output: &Path) -> Result<()> {
    let dir = scratch(output)?;
    fs::copy(original, dir.path().join("book.djvu"))?;
    run(
        "ddjvu",
        &[
            "-format=pdf".as_ref(),
            "book.djvu".as_ref(),
            "book.pdf".as_ref(),
        ],
        dir.path(),
        180,
    )?;
    save_conversion(dir.path(), output, "pdf")
}

pub(super) fn convert_epub(original: &Path, output: &Path, ext: &str) -> Result<()> {
    let dir = scratch(output)?;
    let src = format!("book.{ext}");
    fs::copy(original, dir.path().join(&src))?;
    run(
        "ebook-convert",
        &[src.as_ref(), "book.epub".as_ref()],
        dir.path(),
        180,
    )?;
    save_conversion(dir.path(), output, "epub")
}

fn save_conversion(dir: &Path, output: &Path, ext: &str) -> Result<()> {
    let file = dir.join(format!("book.{ext}"));
    if file.metadata()?.len() > MAX_BOOK {
        return Err(FormatError::Limit("converted book size"));
    }
    fs::rename(file, output.join(format!("converted.{ext}")))?;
    Ok(())
}

fn language(hint: &str) -> Result<String> {
    let hint = hint.trim();
    if hint.is_empty() {
        return Ok("eng".into());
    }
    if hint.len() > 96 {
        return Err(invalid("invalid OCR language"));
    }
    hint.split('+')
        .map(|code| {
            let mapped = match code.to_ascii_lowercase().as_str() {
                "en" | "en-us" | "en-gb" => "eng",
                "zh" | "zh-cn" | "zh-hans" => "chi_sim",
                "zh-tw" | "zh-hant" | "zh-hk" => "chi_tra",
                "ja" => "jpn",
                "ko" => "kor",
                "fr" => "fra",
                "de" => "deu",
                "es" => "spa",
                "ru" => "rus",
                "ar" => "ara",
                "it" => "ita",
                "pt" => "por",
                _ if !code.is_empty()
                    && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') =>
                {
                    code
                }
                _ => return Err(invalid("invalid OCR language")),
            };
            Ok(mapped)
        })
        .collect::<Result<Vec<_>>>()
        .map(|v| v.join("+"))
}

fn ocr_image(original: &Path, output: &Path, layout: &Layout, n: u32) -> Result<Vec<u8>> {
    let scale = match layout.source {
        Source::OriginalPdf | Source::ConvertedPdf => 3.,
        _ => 1.,
    };
    render_page(original, output, layout, n, scale)
}

pub(super) fn ocr(original: &Path, output: &Path, n: u32, lang: &str) -> Result<Vec<TextBlock>> {
    let lang = language(lang)?;
    let layout = Layout::open(output)?;
    let dir = scratch(output)?;
    let png = ocr_image(original, output, &layout, n)?;
    let (w, h) =
        image::ImageReader::with_format(std::io::Cursor::new(&png), image::ImageFormat::Png)
            .into_dimensions()
            .map_err(invalid)?;
    fs::write(dir.path().join("page.png"), png)?;
    run(
        "tesseract",
        &[
            "page.png".as_ref(),
            "result".as_ref(),
            "-l".as_ref(),
            lang.as_ref(),
            "tsv".as_ref(),
        ],
        dir.path(),
        120,
    )?;
    let tsv = read_limited(&dir.path().join("result.tsv"), 16 * MIB)?;
    let words = tsv_words(std::str::from_utf8(&tsv).map_err(invalid)?, w, h)?;
    write_asset(
        &output.join(format!("ocr/{n}.json")),
        &serde_json::to_vec(&words)?,
    )?;
    Ok(words)
}

fn tsv_words(tsv: &str, w: u32, h: u32) -> Result<Vec<TextBlock>> {
    let mut lines = tsv.lines();
    if !lines
        .next()
        .is_some_and(|s| s.starts_with("level\tpage_num\t"))
    {
        return Err(invalid("missing Tesseract TSV header"));
    }
    Ok(lines
        .filter_map(|line| {
            let mut columns = line.splitn(12, '\t');
            if columns.next()? != "5" {
                return None;
            }
            let x = columns.nth(5)?.parse::<f32>().ok()?;
            let y = columns.next()?.parse::<f32>().ok()?;
            let width = columns.next()?.parse::<f32>().ok()?;
            let height = columns.next()?.parse::<f32>().ok()?;
            let confidence = columns.next()?.parse::<f32>().ok()?;
            let text = columns.next()?.trim();
            if text.is_empty() || !confidence.is_finite() || confidence < 0. {
                return None;
            }
            Some(TextBlock {
                text: text.into(),
                rect: rect(x, y, x + width, y + height, w as f32, h as f32)?,
                confidence: Some((confidence / 100.).clamp(0., 1.)),
            })
        })
        .collect())
}

pub(super) fn searchable_pdf(original: &Path, output: &Path, lang: &str) -> Result<Vec<u8>> {
    let lang = language(lang)?;
    let layout = Layout::open(output)?;
    layout.fixed(0)?;
    let dir = scratch(output)?;
    let mut list = File::create(dir.path().join("pages.txt"))?;
    let mut total = 0u64;
    for n in 0..layout.pages {
        let png = ocr_image(original, output, &layout, n)?;
        total += png.len() as u64;
        if total > 512 * MIB {
            return Err(FormatError::Limit("OCR export staging size"));
        }
        let name = format!("page-{n}.png");
        fs::write(dir.path().join(&name), png)?;
        writeln!(list, "{name}")?;
    }
    drop(list);
    let seconds = (u64::from(layout.pages) * 30).clamp(120, 1800);
    let dpi = if matches!(layout.source, Source::OriginalPdf | Source::ConvertedPdf) {
        "216"
    } else {
        "300"
    };
    run(
        "tesseract",
        &[
            "pages.txt".as_ref(),
            "searchable".as_ref(),
            "-l".as_ref(),
            lang.as_ref(),
            "--dpi".as_ref(),
            dpi.as_ref(),
            "pdf".as_ref(),
        ],
        dir.path(),
        seconds,
    )?;
    let bytes = read_limited(&dir.path().join("searchable.pdf"), MAX_BOOK)?;
    let doc = lopdf::Document::load_mem_with_options(
        &bytes,
        lopdf::LoadOptions::with_max_decompressed_size(16 * MIB as usize),
    )
    .map_err(invalid)?;
    if doc.page_iter().count() != layout.pages as usize {
        return Err(invalid("incomplete searchable PDF"));
    }
    Ok(bytes)
}
