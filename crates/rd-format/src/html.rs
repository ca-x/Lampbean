use std::collections::HashMap;

use html5ever::{parse_document, tendril::TendrilSink};
use markup5ever_rcdom::{Handle, NodeData, RcDom};
use percent_encoding::percent_decode_str;

use crate::{FormatError, PageMeta, Result, archive::resolve};

pub(super) enum Asset {
    Image(String, PageMeta),
    Style(String),
    Font(String),
}

#[derive(Default)]
pub(super) struct Links {
    pub assets: HashMap<String, Asset>,
    pub sections: HashMap<String, u32>,
}

fn id(value: &str) -> Option<String> {
    (!value.is_empty()
        && value.len() <= 256
        && value
            .chars()
            .all(|c| c.is_alphanumeric() || "-_.:".contains(c)))
    .then(|| format!("rd-{value}"))
}

impl Links {
    fn anchor(&self, base: &str, href: &str) -> Option<String> {
        let target = resolve(base, href)?;
        let fragment = href
            .split_once('#')
            .and_then(|(_, s)| id(&percent_decode_str(s).decode_utf8().ok()?));
        if target == base
            && let Some(f) = &fragment
        {
            return Some(format!("#{f}"));
        }
        let index = self.sections.get(&target)?;
        Some(match fragment {
            Some(f) => format!("{index}#{f}"),
            None => index.to_string(),
        })
    }
}

#[derive(Default)]
pub(super) struct Section {
    pub html: String,
    pub text: String,
    pub heading: Option<String>,
    pub images: Vec<String>,
    pub(super) syntax_budget: usize,
}

pub(super) fn escape_into(s: &str, dst: &mut String) {
    for c in s.chars() {
        match c {
            '&' => dst.push_str("&amp;"),
            '<' => dst.push_str("&lt;"),
            '>' => dst.push_str("&gt;"),
            '"' => dst.push_str("&quot;"),
            _ => dst.push(c),
        }
    }
}

pub(super) fn attr(dst: &mut String, name: &str, value: &str) {
    dst.push(' ');
    dst.push_str(name);
    dst.push_str("=\"");
    escape_into(value, dst);
    dst.push('"');
}

pub(super) fn compact(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(super) fn sanitize(markup: &str, base: &str, links: &Links) -> Result<Section> {
    let dom = parse_document(RcDom::default(), Default::default()).one(markup);
    sanitize_dom(dom, base, links)
}

/// A Markdown archive has no asset manifest. Inspect the parsed markup rather
/// than decoding every image in the ZIP, including unrelated or broken files.
pub(super) fn sanitize_bundle(
    markup: &str,
    base: &str,
    links: &mut Links,
    mut image: impl FnMut(&str) -> Result<Option<Asset>>,
) -> Result<Section> {
    let dom = parse_document(RcDom::default(), Default::default()).one(markup);
    let mut nodes = vec![dom.document.clone()];
    while let Some(node) = nodes.pop() {
        nodes.extend(node.children.borrow().iter().cloned());
        if let NodeData::Element { name, attrs, .. } = &node.data
            && name.local.as_ref() == "img"
            && let Some(path) = attrs
                .borrow()
                .iter()
                .find(|a| a.name.local.as_ref() == "src")
                .and_then(|a| resolve(base, &a.value))
            && !links.assets.contains_key(&path)
            && let Some(asset) = image(&path)?
        {
            links.assets.insert(path, asset);
        }
    }
    sanitize_dom(dom, base, links)
}

fn sanitize_dom(dom: RcDom, base: &str, links: &Links) -> Result<Section> {
    let mut out = Section {
        syntax_budget: 128 * 1024,
        ..Section::default()
    };
    out.html.push_str("<article class=\"rd-book\">");
    walk(&dom.document, base, links, &mut out, 0, None)?;
    out.html.push_str("</article>");
    out.text = compact(&out.text);
    Ok(out)
}

fn walk(
    node: &Handle,
    base: &str,
    links: &Links,
    out: &mut Section,
    depth: usize,
    parent_pre: Option<&str>,
) -> Result<()> {
    if depth > 160 {
        return Err(FormatError::Limit("HTML nesting"));
    }
    match &node.data {
        NodeData::Document => {}
        NodeData::Text { contents } => {
            let text = contents.borrow();
            escape_into(&text, &mut out.html);
            out.text.push_str(&text);
            return Ok(());
        }
        NodeData::Element { name, attrs, .. } => {
            let tag = name.local.as_ref();
            let attrs = attrs.borrow();
            let get = |key: &str| {
                attrs
                    .iter()
                    .find(|a| a.name.local.as_ref() == key)
                    .map(|a| a.value.as_ref())
            };
            if name.ns.as_ref() == "http://www.w3.org/2000/svg" {
                // Many EPUB cover wrappers contain an SVG image referencing the actual bitmap.
                if tag == "image"
                    && let Some(path) = get("href").and_then(|h| resolve(base, h))
                    && let Some(Asset::Image(file, _)) = links.assets.get(&path)
                {
                    out.html.push_str("<img");
                    attr(&mut out.html, "src", &format!("../resources/{file}"));
                    out.html.push('>');
                    out.images.push(file.clone());
                }
                if !matches!(tag, "svg" | "g" | "a") {
                    return Ok(());
                }
            } else if name.ns.as_ref() != "http://www.w3.org/1999/xhtml" {
                return Ok(());
            }
            if matches!(
                tag,
                "script"
                    | "style"
                    | "title"
                    | "iframe"
                    | "frame"
                    | "frameset"
                    | "object"
                    | "embed"
                    | "form"
                    | "input"
                    | "button"
                    | "textarea"
                    | "template"
                    | "noscript"
                    | "noembed"
                    | "noframes"
                    | "audio"
                    | "video"
                    | "canvas"
                    | "xmp"
                    | "plaintext"
            ) {
                return Ok(());
            }
            if tag == "link" {
                if get("rel").is_some_and(|r| {
                    r.split_ascii_whitespace()
                        .any(|v| v.eq_ignore_ascii_case("stylesheet"))
                }) && let Some(target) = get("href").and_then(|h| resolve(base, h))
                    && let Some(Asset::Style(file)) = links.assets.get(&target)
                {
                    out.html.push_str("<link rel=\"stylesheet\"");
                    attr(&mut out.html, "href", &format!("../resources/{file}"));
                    out.html.push('>');
                }
                return Ok(());
            }
            if tag == "img" {
                if let Some(target) = get("src").and_then(|h| resolve(base, h))
                    && let Some(Asset::Image(file, _)) = links.assets.get(&target)
                {
                    out.html.push_str("<img");
                    attr(&mut out.html, "src", &format!("../resources/{file}"));
                    for dim in ["width", "height"] {
                        if let Some(n) = get(dim)
                            .and_then(|v| v.parse::<u16>().ok())
                            .filter(|n| (1..=4096).contains(n))
                        {
                            attr(&mut out.html, dim, &n.to_string());
                        }
                    }
                    if let Some(alt) = get("alt") {
                        attr(&mut out.html, "alt", alt);
                    }
                    out.html.push('>');
                    out.images.push(file.clone());
                }
                return Ok(());
            }
            let block = matches!(
                tag,
                "p" | "div"
                    | "section"
                    | "article"
                    | "aside"
                    | "header"
                    | "footer"
                    | "blockquote"
                    | "pre"
                    | "h1"
                    | "h2"
                    | "h3"
                    | "h4"
                    | "h5"
                    | "h6"
                    | "ul"
                    | "ol"
                    | "li"
                    | "br"
                    | "hr"
                    | "figure"
                    | "figcaption"
                    | "table"
                    | "tr"
                    | "td"
                    | "th"
                    | "dl"
                    | "dt"
                    | "dd"
                    | "main"
            );
            let allowed = block
                || matches!(
                    tag,
                    "a" | "span"
                        | "strong"
                        | "b"
                        | "i"
                        | "em"
                        | "u"
                        | "s"
                        | "del"
                        | "ins"
                        | "small"
                        | "sub"
                        | "sup"
                        | "code"
                        | "kbd"
                        | "samp"
                        | "ruby"
                        | "rt"
                        | "rp"
                        | "rb"
                        | "bdi"
                        | "bdo"
                        | "abbr"
                        | "cite"
                        | "q"
                        | "time"
                        | "thead"
                        | "tbody"
                        | "tfoot"
                        | "caption"
                        | "mark"
                        | "wbr"
                );
            // A body often supplies the reading direction or font class of an entire chapter.
            let tag = if tag == "body" || tag == "html" {
                "div"
            } else if allowed {
                tag
            } else {
                ""
            };
            if !tag.is_empty() {
                out.html.push('<');
                out.html.push_str(tag);
                if let Some(v) = get("lang").or_else(|| get("xml:lang")) {
                    attr(&mut out.html, "lang", v);
                }
                if let Some(v) = get("dir").filter(|v| matches!(*v, "ltr" | "rtl" | "auto")) {
                    attr(&mut out.html, "dir", v);
                }
                if let Some(v) = get("id").and_then(id) {
                    attr(&mut out.html, "id", &v);
                }
                if let Some(v) = get("class") {
                    let classes = v
                        .split_ascii_whitespace()
                        .filter(|c| {
                            c.len() <= 100
                                && c.chars()
                                    .all(|x| x.is_alphanumeric() || x == '-' || x == '_')
                        })
                        .take(32)
                        .collect::<Vec<_>>()
                        .join(" ");
                    if !classes.is_empty() {
                        attr(&mut out.html, "class", &classes);
                    }
                }
                if tag == "a"
                    && let Some(href) = get("href").and_then(|s| links.anchor(base, s))
                {
                    attr(&mut out.html, "href", &href);
                }
                if matches!(tag, "td" | "th") {
                    for key in ["rowspan", "colspan"] {
                        if let Some(v) = get(key)
                            .and_then(|v| v.parse::<u16>().ok())
                            .filter(|n| (1..=256).contains(n))
                        {
                            attr(&mut out.html, key, &v.to_string());
                        }
                    }
                }
                out.html.push('>');
            }
            if block {
                out.text.push('\n');
            }
            let start = out.text.len();
            let children = node.children.borrow();
            let language = if tag == "pre" || (tag == "code" && parent_pre.is_some()) {
                get("data-code-language")
                    .or_else(|| get("class").and_then(language_class))
                    .or(parent_pre)
                    .filter(|name| !name.is_empty())
            } else {
                None
            };
            if !language.is_some_and(|name| highlight(&children, name, out)) {
                // Only a single code wrapper inherits the block language. Walk it
                // normally so publisher classes, anchors and whitespace survive.
                let child_pre = (tag == "pre" && single_code_wrapper(&children))
                    .then_some(language.unwrap_or_default());
                for child in children.iter() {
                    walk(child, base, links, out, depth + 1, child_pre)?;
                }
            }
            if out.heading.is_none() && matches!(tag, "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
                let label = compact(&out.text[start..]);
                if !label.is_empty() {
                    out.heading = Some(label);
                }
            }
            if block {
                out.text.push('\n');
            }
            if !tag.is_empty() && !matches!(tag, "br" | "hr" | "wbr") {
                out.html.push_str("</");
                out.html.push_str(tag);
                out.html.push('>');
            }
            return Ok(());
        }
        _ => return Ok(()),
    }
    for child in node.children.borrow().iter() {
        walk(child, base, links, out, depth + 1, None)?;
    }
    Ok(())
}

fn language_class(classes: &str) -> Option<&str> {
    classes.split_ascii_whitespace().find_map(|class| {
        class
            .strip_prefix("language-")
            .or_else(|| class.strip_prefix("lang-"))
    })
}

fn single_code_wrapper(children: &[Handle]) -> bool {
    let mut elements = children.iter().filter(|node| {
        !matches!(&node.data, NodeData::Text {contents} if contents.borrow().trim().is_empty())
    });
    matches!(elements.next().map(|node| &node.data), Some(NodeData::Element {name, ..}) if name.local.as_ref() == "code")
        && elements.next().is_none()
}

// Never replace publisher token spans, links or callouts.
fn highlight(children: &[Handle], language: &str, out: &mut Section) -> bool {
    let mut text = String::new();
    for child in children {
        let NodeData::Text { contents } = &child.data else {
            return false;
        };
        let contents = contents.borrow();
        if text.len() + contents.len() > out.syntax_budget.min(crate::code::MAX_BLOCK) {
            return false;
        }
        text.push_str(&contents);
    }
    out.syntax_budget -= text.len();
    let Some(html) = crate::code::highlight(language, &text) else {
        return false;
    };
    out.html.push_str(&html);
    out.text.push_str(&text);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn highlighted_code_keeps_the_publishers_wrapper_whitespace_and_anchor() {
        let section = sanitize(
            r##"<pre class="language-rust">
  <code id="sample" class="listing language-rust">let x = 1;</code>
</pre><a href="#sample">Example</a>"##,
            "chapter.xhtml",
            &Links::default(),
        )
        .unwrap();
        assert!(
            section
                .html
                .contains("  <code id=\"rd-sample\" class=\"listing language-rust\">")
        );
        assert!(section.html.contains("rd-code-number"));
        assert!(section.html.contains("</code>\n</pre>"));
        assert!(section.html.contains("href=\"#rd-sample\""));
        assert_eq!(section.text, "let x = 1; Example");
    }

    #[test]
    fn publisher_callouts_and_inline_code_keep_their_structure() {
        let section = sanitize(
            r##"<pre data-code-language="rust"><code><span class="k">let</span> x = 1; <a href="#note">1</a></code></pre><p id="note"><code class="language-rust">let y = 2;</code></p>"##,
            "chapter.xhtml",
            &Links::default(),
        ).unwrap();
        assert!(
            section
                .html
                .contains("<span class=\"k\">let</span> x = 1; <a href=\"#rd-note\">")
        );
        assert!(!section.html.contains("rd-code-"));
    }
}
