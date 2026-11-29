use cssparser::{Parser, ParserInput, Token};

use crate::Result;

// Rebuild only typography rules. Browser-fetching values are generated from the font manifest.
pub(super) fn stylesheet(
    css: &str,
    mut font_url: impl FnMut(&str) -> Result<Option<String>>,
) -> Result<String> {
    let mut input = ParserInput::new(css);
    let mut parser = Parser::new(&mut input);
    let mut start = parser.position();
    let mut out = String::new();
    loop {
        let before = parser.position();
        let Ok(token) = parser.next_including_whitespace_and_comments() else {
            break;
        };
        match token {
            Token::Semicolon => start = parser.position(),
            Token::CurlyBracketBlock => {
                let selector = parser.slice(start..before).trim();
                let font = selector.eq_ignore_ascii_case("@font-face");
                let result = parser.parse_nested_block::<_, _, ()>(|p| {
                    let pos = p.position();
                    while p.next_including_whitespace_and_comments().is_ok() {}
                    Ok(declarations(p.slice_from(pos), font, &mut font_url))
                });
                if let Ok(decls) = result {
                    let decls = decls?;
                    if decls.is_empty() {
                        start = parser.position();
                        continue;
                    }
                    if font {
                        out.push_str("@font-face");
                    } else if selector.len() <= 512
                        && selector.split(',').all(|s| {
                            !s.trim().is_empty()
                                && s.chars()
                                    .all(|c| c.is_ascii_alphanumeric() || " ._->".contains(c))
                        })
                    {
                        let scoped = selector
                            .split(',')
                            .map(|s| match s.trim() {
                                "body" | "html" => ".rd-book".into(),
                                s => format!(".rd-book {s}"),
                            })
                            .collect::<Vec<_>>()
                            .join(",");
                        out.push_str(&scoped);
                    } else {
                        start = parser.position();
                        continue;
                    }
                    out.push('{');
                    out.push_str(&decls);
                    out.push('}');
                }
                start = parser.position();
            }
            _ => {}
        }
    }
    Ok(out)
}

fn declarations(
    raw: &str,
    font: bool,
    font_url: &mut impl FnMut(&str) -> Result<Option<String>>,
) -> Result<String> {
    let mut out = String::new();
    for declaration in raw.split(';') {
        let Some((name, value)) = declaration.split_once(':') else {
            continue;
        };
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim();
        if font && name == "src" {
            let mut fonts = Vec::new();
            for item in value.split(',') {
                let mut input = ParserInput::new(item);
                if let Ok(href) = Parser::new(&mut input).expect_url()
                    && let Some(file) = font_url(&href)?
                {
                    fonts.push(format!("url(\"{file}\")"));
                }
            }
            if !fonts.is_empty() {
                out.push_str("src:");
                out.push_str(&fonts.join(","));
                out.push(';');
            }
        } else if matches!(
            name.as_str(),
            "font-family"
                | "font-style"
                | "font-weight"
                | "font-variant"
                | "text-align"
                | "text-indent"
                | "text-decoration"
                | "writing-mode"
                | "direction"
                | "ruby-position"
                | "white-space"
                | "line-height"
                | "letter-spacing"
        ) && !value.is_empty()
            && value.len() <= 256
            && value
                .chars()
                .all(|c| c.is_alphanumeric() || " -_.,%\"'".contains(c))
        {
            out.push_str(&name);
            out.push(':');
            out.push_str(value);
            out.push(';');
        }
    }
    Ok(out)
}
