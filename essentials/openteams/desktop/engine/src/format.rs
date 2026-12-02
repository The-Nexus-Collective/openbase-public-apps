//! The composer's formatting: what a button or shortcut does to the text and the selection. Both
//! programs call it, so they write the same Markdown the web writes. Positions are UTF-16 code
//! units, as the text views of both systems count them.

use crate::model::{self, Piece};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Format {
    Bold,
    Italic,
    Strike,
    Code,
    Link,
    CodeBlock,
    Quote,
    Bullet,
    Numbered,
}

/// The text after a formatting step, with the selection to show.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Edit {
    pub text: String,
    pub start: u32,
    pub end: u32,
}

/// How the composer draws a stretch of its text, so the person sees the formatting instead of
/// the Markdown that carries it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MarkKind {
    Bold,
    Italic,
    Strike,
    Code,
    CodeBlock,
    Link,
    /// A mention as `@[Name](person:id)` shows as @Name.
    Mention,
    /// A line's list or quote sign and a code block's fences: shown, but quieter.
    Sign,
    /// The characters that only carry the formatting (`**`, `_`, `[`): not shown.
    Hidden,
    /// A link's `(address)`: not shown, unless the caret is in the link, where it is edited.
    Address,
}

/// A stretch of the composer's text, in UTF-16 code units.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Mark {
    pub kind: MarkKind,
    pub start: u32,
    pub end: u32,
}

/// Where the composer draws formatting, read the way a sent message is read, so the composer
/// shows what the message will look like.
pub fn marks(text: &str) -> Vec<Mark> {
    let mut out = Vec::new();
    let mut add = |kind: MarkKind, a: usize, b: usize| {
        if a < b {
            out.push(Mark { kind, start: units(&text[..a]), end: units(&text[..b]) });
        }
    };
    for p in model::placed(text) {
        let (at, inner) = (p.at, p.inner);
        let kind = match p.piece {
            Piece::Bold(_) => MarkKind::Bold,
            Piece::Italic(_) => MarkKind::Italic,
            Piece::Strike(_) => MarkKind::Strike,
            Piece::Code(_) => MarkKind::Code,
            Piece::CodeBlock(_) => MarkKind::CodeBlock,
            Piece::Quote | Piece::Bullet => {
                add(MarkKind::Sign, at.start, at.end);
                continue;
            }
            Piece::Mention { .. } => {
                add(MarkKind::Mention, at.start, at.start + 1);
                add(MarkKind::Hidden, at.start + 1, inner.start);
                add(MarkKind::Mention, inner.start, inner.end);
                add(MarkKind::Hidden, inner.end, at.end);
                continue;
            }
            Piece::Link { .. } if at != inner => {
                add(MarkKind::Hidden, at.start, inner.start);
                add(MarkKind::Link, inner.start, inner.end);
                add(MarkKind::Address, inner.end, at.end);
                continue;
            }
            Piece::Link { .. } => MarkKind::Link,
            Piece::Text(_) | Piece::Everyone(_) | Piece::Break => continue,
        };
        let edge = if kind == MarkKind::CodeBlock { MarkKind::Sign } else { MarkKind::Hidden };
        add(edge, at.start, inner.start);
        add(kind, inner.start, inner.end);
        add(edge, inner.end, at.end);
    }
    out
}

/// Applies `format` to the selection `start..end`. Inline marks wrap the selection, or unwrap it
/// when it is wrapped already; with only a caret at the end of a run of that mark, the caret
/// steps out of it, so the next letters are plain again. Line formats prefix every line the
/// selection touches, or take the prefix away when all of them have it.
pub fn apply(text: &str, start: u32, end: u32, format: Format) -> Edit {
    let (a, b) = {
        let (x, y) = (byte_at(text, start), byte_at(text, end));
        (x.min(y), x.max(y))
    };
    if a == b
        && let Some(after) = run_end(text, a, format)
    {
        let at = units(&text[..after]);
        return Edit { text: text.to_string(), start: at, end: at };
    }
    let (text, a, b) = match format {
        Format::Bold => wrap(text, a, b, "**", "**"),
        Format::Italic => wrap(text, a, b, "_", "_"),
        Format::Strike => wrap(text, a, b, "~~", "~~"),
        Format::Code => wrap(text, a, b, "`", "`"),
        Format::Link => link(text, a, b),
        Format::CodeBlock => code_block(text, a, b),
        Format::Quote => lines(text, a, b, |_| "> ".into()),
        Format::Bullet => lines(text, a, b, |_| "- ".into()),
        Format::Numbered => lines(text, a, b, |i| format!("{}. ", i + 1)),
    };
    Edit { start: units(&text[..a]), end: units(&text[..b]), text }
}

/// The end of the run of `format` whose text ends at `at`, past its closing mark.
fn run_end(text: &str, at: usize, format: Format) -> Option<usize> {
    model::placed(text)
        .into_iter()
        .find(|p| {
            p.inner.end == at
                && p.at.end > at
                && matches!(
                    (&p.piece, format),
                    (Piece::Bold(_), Format::Bold)
                        | (Piece::Italic(_), Format::Italic)
                        | (Piece::Strike(_), Format::Strike)
                        | (Piece::Code(_), Format::Code)
                )
        })
        .map(|p| p.at.end)
}

pub(crate) fn units(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// The byte position of a UTF-16 position, never inside a character.
pub(crate) fn byte_at(text: &str, at: u32) -> usize {
    let mut count = 0u32;
    for (i, c) in text.char_indices() {
        if count >= at {
            return i;
        }
        count += c.len_utf16() as u32;
    }
    text.len()
}

fn wrap(text: &str, a: usize, b: usize, open: &str, close: &str) -> (String, usize, usize) {
    let selected = &text[a..b];
    if selected.len() >= open.len() + close.len() && selected.starts_with(open) && selected.ends_with(close) {
        let inner = &selected[open.len()..selected.len() - close.len()];
        return (format!("{}{inner}{}", &text[..a], &text[b..]), a, a + inner.len());
    }
    if text[..a].ends_with(open) && text[b..].starts_with(close) {
        let out = format!("{}{selected}{}", &text[..a - open.len()], &text[b + close.len()..]);
        return (out, a - open.len(), b - open.len());
    }
    (format!("{}{open}{selected}{close}{}", &text[..a], &text[b..]), a + open.len(), b + open.len())
}

/// `[label](address)`: a selected address becomes its own label; otherwise the address is
/// selected, ready to be typed over.
fn link(text: &str, a: usize, b: usize) -> (String, usize, usize) {
    let selected = &text[a..b];
    let is_url = (selected.starts_with("https://") || selected.starts_with("http://")) && !selected.contains(char::is_whitespace);
    if is_url {
        let out = format!("{}[{selected}]({selected}){}", &text[..a], &text[b..]);
        return (out, a + 1, a + 1 + selected.len());
    }
    let address = "https://";
    let out = format!("{}[{selected}]({address}){}", &text[..a], &text[b..]);
    let at = a + 1 + selected.len() + 2;
    (out, at, at + address.len())
}

fn code_block(text: &str, a: usize, b: usize) -> (String, usize, usize) {
    let before = if a == 0 || text[..a].ends_with('\n') { "" } else { "\n" };
    let after = if b == text.len() || text[b..].starts_with('\n') { "" } else { "\n" };
    let selected = &text[a..b];
    let out = format!("{}{before}```\n{selected}\n```{after}{}", &text[..a], &text[b..]);
    let inner = a + before.len() + 4;
    (out, inner, inner + selected.len())
}

fn lines(text: &str, a: usize, b: usize, marker: impl Fn(usize) -> String) -> (String, usize, usize) {
    let start = text[..a].rfind('\n').map_or(0, |i| i + 1);
    let end = text[b..].find('\n').map_or(text.len(), |i| b + i);
    let block = &text[start..end];
    let rows: Vec<&str> = block.split('\n').collect();
    let has = |row: &str, i: usize| row.starts_with(&marker(i));
    let all = rows.iter().enumerate().filter(|(_, r)| !r.is_empty()).all(|(i, r)| has(r, i)) && rows.iter().any(|r| !r.is_empty());
    let changed: Vec<String> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            if all {
                r.strip_prefix(&marker(i)).unwrap_or(r).to_string()
            } else if r.is_empty() && rows.len() > 1 {
                String::new()
            } else {
                format!("{}{r}", marker(i))
            }
        })
        .collect();
    let block = changed.join("\n");
    let out = format!("{}{block}{}", &text[..start], &text[end..]);
    let caret = start + block.len();
    if a == b { (out, caret, caret) } else { (out, start, caret) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str, sel: (u32, u32), f: Format) -> (String, String) {
        let e = apply(text, sel.0, sel.1, f);
        let units: Vec<u16> = e.text.encode_utf16().collect();
        (e.text.clone(), String::from_utf16_lossy(&units[e.start as usize..e.end as usize]))
    }

    #[test]
    fn inline_marks_wrap_and_unwrap_the_selection() {
        assert_eq!(run("sehr gut", (5, 8), Format::Bold), ("sehr **gut**".into(), "gut".into()));
        assert_eq!(run("sehr **gut**", (7, 10), Format::Bold), ("sehr gut".into(), "gut".into()));
        assert_eq!(run("sehr **gut**", (5, 12), Format::Bold), ("sehr gut".into(), "gut".into()));
        assert_eq!(run("a", (1, 1), Format::Italic), ("a__".into(), "".into()));
        assert_eq!(apply("a", 1, 1, Format::Italic).start, 2);
        assert_eq!(run("alt", (0, 3), Format::Strike), ("~~alt~~".into(), "alt".into()));
        assert_eq!(run("x", (0, 1), Format::Code), ("`x`".into(), "x".into()));
    }

    #[test]
    fn the_mark_again_at_the_end_of_its_run_steps_out_of_it() {
        let e = apply("**morgen**", 8, 8, Format::Bold);
        assert_eq!((e.text.as_str(), e.start, e.end), ("**morgen**", 10, 10));
        assert_eq!(apply("**morgen**", 5, 5, Format::Bold).text, "**mor****gen**");
        assert_eq!(apply("**morgen**", 8, 8, Format::Italic).text, "**morgen__**");
    }

    fn shown(text: &str) -> Vec<(MarkKind, String)> {
        let units: Vec<u16> = text.encode_utf16().collect();
        marks(text).into_iter().map(|m| (m.kind, String::from_utf16_lossy(&units[m.start as usize..m.end as usize]))).collect()
    }

    #[test]
    fn marks_hide_the_markdown_and_keep_what_it_formats() {
        use MarkKind::*;
        let h = |s: &str| (Hidden, s.to_string());
        assert_eq!(
            shown("😀 **fett** _schräg_ ~~alt~~ `x`"),
            vec![
                h("**"),
                (Bold, "fett".into()),
                h("**"),
                h("_"),
                (Italic, "schräg".into()),
                h("_"),
                h("~~"),
                (Strike, "alt".into()),
                h("~~"),
                h("`"),
                (Code, "x".into()),
                h("`"),
            ]
        );
        assert_eq!(
            shown("Hi @[Mia](person:p1), [Plan](https://x.example) https://a.example"),
            vec![
                (Mention, "@".into()),
                h("["),
                (Mention, "Mia".into()),
                h("](person:p1)"),
                h("["),
                (Link, "Plan".into()),
                (Address, "](https://x.example)".into()),
                (Link, "https://a.example".into()),
            ]
        );
        assert_eq!(
            shown("> Zitat\n- Punkt\n```\nlet a = 1;\n```"),
            vec![(Sign, "> ".into()), (Sign, "- ".into()), (Sign, "```\n".into()), (CodeBlock, "let a = 1;".into()), (Sign, "\n```".into())]
        );
        assert_eq!(shown("snake_case **"), vec![]);
    }

    #[test]
    fn positions_count_utf16_units() {
        assert_eq!(run("😀 ok", (3, 5), Format::Bold), ("😀 **ok**".into(), "ok".into()));
    }

    #[test]
    fn links_select_what_is_still_to_type() {
        assert_eq!(run("Plan", (0, 4), Format::Link), ("[Plan](https://)".into(), "https://".into()));
        assert_eq!(run("https://a.example", (0, 17), Format::Link), ("[https://a.example](https://a.example)".into(), "https://a.example".into()));
    }

    #[test]
    fn line_formats_prefix_every_line_and_take_it_away_again() {
        assert_eq!(run("eins\nzwei", (2, 7), Format::Bullet).0, "- eins\n- zwei");
        assert_eq!(run("- eins\n- zwei", (3, 9), Format::Bullet).0, "eins\nzwei");
        assert_eq!(run("eins\nzwei", (0, 9), Format::Numbered).0, "1. eins\n2. zwei");
        assert_eq!(run("vorher\nZitat", (8, 8), Format::Quote).0, "vorher\n> Zitat");
        assert_eq!(run("", (0, 0), Format::Quote).0, "> ");
    }

    #[test]
    fn a_code_block_stands_on_lines_of_its_own() {
        assert_eq!(run("siehe let a = 1", (6, 15), Format::CodeBlock), ("siehe \n```\nlet a = 1\n```".into(), "let a = 1".into()));
        assert_eq!(run("", (0, 0), Format::CodeBlock).0, "```\n\n```");
    }
}
