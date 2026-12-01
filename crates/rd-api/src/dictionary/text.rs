use anyhow::{Result, ensure};
use html5ever::{parse_document, tendril::TendrilSink};
use markup5ever_rcdom::{Handle, NodeData, RcDom};

pub(super) fn clean(text: &str) -> String {
    text.chars()
        .filter(|&c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
        .collect()
}

pub(super) fn from_markup(markup: &str) -> Result<String> {
    let dom = parse_document(RcDom::default(), Default::default()).one(markup);
    let mut text = String::new();
    walk(&dom.document, &mut text, 0)?;
    Ok(text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

fn walk(node: &Handle, text: &mut String, depth: usize) -> Result<()> {
    ensure!(depth <= 128, "dictionary markup nesting limit exceeded");
    let mut block = false;
    match &node.data {
        NodeData::Document => {}
        NodeData::Text { contents } => {
            for c in contents.borrow().chars() {
                if c.is_whitespace() {
                    if !text.is_empty() && !text.ends_with([' ', '\n']) {
                        text.push(' ');
                    }
                } else if !c.is_control() {
                    text.push(c);
                }
            }
            return Ok(());
        }
        NodeData::Element { name, .. } => {
            let tag = name.local.as_ref();
            if name.ns.as_ref() != "http://www.w3.org/1999/xhtml"
                || matches!(
                    tag,
                    "head"
                        | "script"
                        | "style"
                        | "template"
                        | "noscript"
                        | "iframe"
                        | "object"
                        | "audio"
                        | "video"
                        | "textarea"
                        | "title"
                )
            {
                return Ok(());
            }
            block = matches!(
                tag,
                "br" | "p"
                    | "div"
                    | "tr"
                    | "ol"
                    | "ul"
                    | "li"
                    | "dd"
                    | "dt"
                    | "blockquote"
                    | "pre"
                    | "h1"
                    | "h2"
                    | "h3"
                    | "h4"
                    | "h5"
                    | "h6"
                    | "def"
                    | "ex"
            );
            if block {
                line_break(text);
            }
        }
        _ => return Ok(()),
    }
    for child in node.children.borrow().iter() {
        walk(child, text, depth + 1)?;
    }
    if block {
        line_break(text);
    }
    Ok(())
}

fn line_break(text: &mut String) {
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
}
