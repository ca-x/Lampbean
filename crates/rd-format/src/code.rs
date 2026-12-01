use std::sync::LazyLock;

use syntect::parsing::{ParseState, Scope, ScopeStack, SyntaxSet};

use crate::html::escape_into;

pub(super) const MAX_BLOCK: usize = 24 * 1024;
const MAX_LINE: usize = 1536;
const MAX_OUTPUT: usize = 192 * 1024;

static SYNTAXES: LazyLock<SyntaxSet> = LazyLock::new(SyntaxSet::load_defaults_newlines);
static TOKENS: LazyLock<Vec<(Scope, &str)>> = LazyLock::new(|| {
    [
        ("comment", "rd-code-comment"),
        ("string", "rd-code-string"),
        ("constant.numeric", "rd-code-number"),
        ("constant.language", "rd-code-keyword"),
        ("keyword", "rd-code-keyword"),
        ("storage.type", "rd-code-type"),
        ("storage.modifier", "rd-code-keyword"),
        ("entity.name.type", "rd-code-type"),
        ("support.type", "rd-code-type"),
        ("entity.name.function", "rd-code-name"),
        ("variable.other.member", "rd-code-name"),
        ("entity.other.attribute-name", "rd-code-name"),
    ]
    .into_iter()
    .map(|(scope, class)| (Scope::new(scope).expect("static syntax scope"), class))
    .collect()
});

pub(super) fn highlight(language: &str, code: &str) -> Option<String> {
    if language.is_empty()
        || language.len() > 32
        || code.is_empty()
        || code.len() > MAX_BLOCK
        || code.split_inclusive('\n').any(|line| line.len() > MAX_LINE)
    {
        return None;
    }
    // Technical EPUBs use both "sh" and "shell" for the same listings.
    let token = if language.eq_ignore_ascii_case("shell") {
        "sh"
    } else {
        language
    };
    let syntax = SYNTAXES.find_syntax_by_token(token)?;
    let mut parser = ParseState::new(syntax);
    let mut stack = ScopeStack::new();
    let mut html = String::with_capacity(code.len());
    let mut has_color = false;
    for line in code.split_inclusive('\n') {
        let ops = parser.parse_line(line, &SYNTAXES).ok()?;
        let mut start = 0;
        for (end, op) in ops {
            let part = line.get(start..end)?;
            has_color |= append(&mut html, &stack, part);
            stack.apply(&op).ok()?;
            start = end;
        }
        has_color |= append(&mut html, &stack, line.get(start..)?);
        if html.len() > MAX_OUTPUT {
            return None;
        }
    }
    has_color.then_some(html)
}

fn append(html: &mut String, stack: &ScopeStack, text: &str) -> bool {
    if text.is_empty() {
        return false;
    }
    let class = stack.as_slice().iter().rev().find_map(|scope| {
        TOKENS
            .iter()
            .find(|(prefix, _)| prefix.is_prefix_of(*scope))
            .map(|(_, class)| *class)
    });
    if let Some(class) = class {
        html.push_str("<span class=\"");
        html.push_str(class);
        html.push_str("\">");
    }
    escape_into(text, html);
    if class.is_some() {
        html.push_str("</span>");
    }
    class.is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_code_receives_semantic_classes_and_escapes_markup() {
        let html = highlight(
            "rust",
            "let 中文 = 3;\nlet text = \"<text & text>\"; // note\n",
        )
        .unwrap();
        assert!(html.contains("rd-code-keyword"));
        assert!(html.contains("rd-code-number"));
        assert!(html.contains("rd-code-string"));
        assert!(html.contains("rd-code-comment"));
        assert!(html.contains("&lt;text &amp; text&gt;"));
        assert!(html.contains("中文"));
        assert_eq!(
            highlight("shell", "# comment\necho \"hello\""),
            highlight("sh", "# comment\necho \"hello\"")
        );
        assert!(highlight("sh", "# comment\n").is_some());
        assert!(highlight("lampbean-unknown", "let n = 1;").is_none());
        assert!(highlight("rust", &"a".repeat(MAX_LINE + 1)).is_none());
    }
}
