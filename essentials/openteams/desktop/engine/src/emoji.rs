//! Slack's emoticons (`:)`) and shortcodes (`:tada:`) as the emoji they stand for. The composer
//! swaps one the moment it is typed, and a message goes out with them swapped, as in Slack. The
//! tables and rules are the web's (`shared/teams.ts`, `emojify`); change both together.

use crate::format::{byte_at, units};

const SMILE: &str = "🙂";
const WINK: &str = "😉";
const LAUGH: &str = "😄";
const SAD: &str = "😞";
const TONGUE: &str = "😛";
const TONGUE_WINK: &str = "😜";
const SURPRISED: &str = "😮";
const CONFUSED: &str = "😕";
const NEUTRAL: &str = "😐";
const KISS: &str = "😘";
const COOL: &str = "😎";
const ANGRY: &str = "😠";
const CRY: &str = "😢";
const HEART: &str = "❤️";

/// Slack's emoticons; a bare `8)` or `B)` is left alone, it is far more often a list item.
#[rustfmt::skip]
const EMOTICONS: &[(&str, &str)] = &[
    (":)", SMILE), (":-)", SMILE), ("(:", SMILE), ("(-:", SMILE),
    (";)", WINK), (";-)", WINK),
    (":D", LAUGH), (":-D", LAUGH),
    (":(", SAD), (":-(", SAD),
    (":'(", CRY), (":'-(", CRY),
    (":P", TONGUE), (":-P", TONGUE), (":p", TONGUE), (":-p", TONGUE),
    (";P", TONGUE_WINK), (";-P", TONGUE_WINK), (";p", TONGUE_WINK), (";-p", TONGUE_WINK),
    (":o", SURPRISED), (":-o", SURPRISED), (":O", SURPRISED), (":-O", SURPRISED),
    (":/", CONFUSED), (":-/", CONFUSED), (":\\", CONFUSED), (":-\\", CONFUSED),
    (":|", NEUTRAL), (":-|", NEUTRAL),
    (":*", KISS), (":-*", KISS),
    ("8-)", COOL), ("B-)", COOL),
    (">:(", ANGRY), (">:-(", ANGRY),
    ("<3", HEART), ("</3", "💔"),
];

/// Slack's names for the emoji people use most.
#[rustfmt::skip]
const SHORTCODES: &[(&str, &str)] = &[
    ("slightly_smiling_face", SMILE), ("wink", WINK), ("smile", LAUGH), ("disappointed", SAD), ("cry", CRY),
    ("stuck_out_tongue", TONGUE), ("stuck_out_tongue_winking_eye", TONGUE_WINK), ("open_mouth", SURPRISED),
    ("confused", CONFUSED), ("neutral_face", NEUTRAL), ("kissing_heart", KISS), ("sunglasses", COOL), ("angry", ANGRY),
    ("heart", HEART), ("broken_heart", "💔"), ("smiley", "😃"), ("grinning", "😀"), ("grin", "😁"), ("laughing", "😆"),
    ("sweat_smile", "😅"), ("joy", "😂"), ("rofl", "🤣"), ("blush", "😊"), ("innocent", "😇"), ("heart_eyes", "😍"),
    ("thinking_face", "🤔"), ("upside_down_face", "🙃"), ("relieved", "😌"), ("sob", "😭"), ("scream", "😱"),
    ("rage", "😡"), ("sleeping", "😴"), ("face_with_rolling_eyes", "🙄"), ("hugging_face", "🤗"), ("star_struck", "🤩"),
    ("partying_face", "🥳"), ("+1", "👍"), ("thumbsup", "👍"), ("-1", "👎"), ("thumbsdown", "👎"), ("ok_hand", "👌"),
    ("clap", "👏"), ("pray", "🙏"), ("raised_hands", "🙌"), ("muscle", "💪"), ("wave", "👋"), ("point_up", "☝️"),
    ("eyes", "👀"), ("tada", "🎉"), ("fire", "🔥"), ("rocket", "🚀"), ("sparkles", "✨"), ("star", "⭐"), ("100", "💯"),
    ("white_check_mark", "✅"), ("heavy_check_mark", "✔️"), ("x", "❌"), ("warning", "⚠️"), ("bulb", "💡"),
    ("coffee", "☕"), ("beers", "🍻"), ("birthday", "🎂"), ("gift", "🎁"), ("memo", "📝"), ("calendar", "📆"), ("zap", "⚡"),
];

/// An emoticon or shortcode just typed, and the emoji that takes its place (positions in UTF-16
/// code units).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Swap {
    pub start: u32,
    pub end: u32,
    pub emoji: String,
}

/// The swap for what the person just typed before `caret`: a shortcode as its closing `:` is
/// typed, an emoticon as the space or punctuation after it is. Code keeps what was written.
pub fn typed(text: &str, caret: u32) -> Option<Swap> {
    let before = &text[..byte_at(text, caret)];
    if in_code(before) {
        return None;
    }
    let last = before.chars().next_back()?;
    let head = &before[..before.len() - last.len_utf8()];
    if last == ':'
        && let Some(open) = head.rfind(':')
        && let Some(emoji) = shortcode(&head[open + 1..])
    {
        return Some(swap(before, open, before.len(), emoji));
    }
    if !closes(Some(last)) {
        return None;
    }
    let (face, emoji) = EMOTICONS
        .iter()
        .filter(|(face, _)| head.strip_suffix(face).is_some_and(|rest| opens(rest.chars().next_back())))
        .max_by_key(|(face, _)| face.len())?;
    Some(swap(before, head.len() - face.len(), head.len(), emoji))
}

/// The whole text with its emoticons and known shortcodes swapped, as `typed` would have, for
/// what was pasted or typed without a space after it.
pub fn emojify(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while !rest.is_empty() {
        let (plain, code) = split_code(rest);
        out.push_str(&emoticons(&shortcodes(&rest[..plain])));
        out.push_str(&rest[plain..code]);
        rest = &rest[code..];
    }
    out
}

fn swap(before: &str, start: usize, end: usize, emoji: &str) -> Swap {
    Swap { start: units(&before[..start]), end: units(&before[..end]), emoji: emoji.to_string() }
}

fn shortcode(name: &str) -> Option<&'static str> {
    if !is_name(name) {
        return None;
    }
    SHORTCODES.iter().find(|(n, _)| *n == name).map(|(_, emoji)| *emoji)
}

fn is_name(s: &str) -> bool {
    (1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_+-".contains(&b))
}

/// An emoticon counts only on its own: at the start, after a space or an opening bracket, never
/// inside a word or a web address.
fn opens(before: Option<char>) -> bool {
    before.is_none_or(|c| c.is_whitespace() || c == '(' || c == '[')
}

fn closes(after: Option<char>) -> bool {
    after.is_none_or(|c| c.is_whitespace() || ".,!?;:)]".contains(c))
}

/// Whether the end of `before` is inside a code block or inline code.
fn in_code(before: &str) -> bool {
    if before.matches("```").count() % 2 == 1 {
        return true;
    }
    let line = before.rsplit('\n').next().unwrap_or("");
    line.replace("```", "").matches('`').count() % 2 == 1
}

/// Where the first code in `text` starts and ends (``` blocks and inline `code`); both are the
/// end of `text` when there is none.
fn split_code(text: &str) -> (usize, usize) {
    for (i, _) in text.match_indices('`') {
        let after = &text[i..];
        if after.starts_with("```")
            && let Some(close) = after[3..].find("```")
        {
            return (i, i + 3 + close + 3);
        }
        if let Some(close) = after[1..].find(['`', '\n'])
            && after[1 + close..].starts_with('`')
        {
            return (i, i + 1 + close + 1);
        }
    }
    (text.len(), text.len())
}

fn shortcodes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(open) = rest.find(':') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        match after.find(':') {
            Some(close) if is_name(&after[..close]) => {
                out.push_str(shortcode(&after[..close]).unwrap_or(&rest[open..open + close + 2]));
                rest = &after[close + 1..];
            }
            _ => {
                out.push(':');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn emoticons(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut before = None;
    let mut at = 0;
    while let Some(c) = text[at..].chars().next() {
        let rest = &text[at..];
        let found = opens(before)
            .then(|| {
                EMOTICONS
                    .iter()
                    .filter(|(face, _)| rest.strip_prefix(face).is_some_and(|after| closes(after.chars().next())))
                    .max_by_key(|(face, _)| face.len())
            })
            .flatten();
        if let Some((face, emoji)) = found {
            out.push_str(emoji);
            at += face.len();
            before = face.chars().next_back();
        } else {
            out.push(c);
            at += c.len_utf8();
            before = Some(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn after_typing(text: &str) -> String {
        let caret = units(text);
        match typed(text, caret) {
            Some(s) => {
                let u: Vec<u16> = text.encode_utf16().collect();
                String::from_utf16_lossy(&u[..s.start as usize]) + &s.emoji + &String::from_utf16_lossy(&u[s.end as usize..])
            }
            None => text.to_string(),
        }
    }

    #[test]
    fn a_shortcode_turns_into_its_emoji_as_it_is_closed() {
        assert_eq!(after_typing("super :tada:"), "super 🎉");
        assert_eq!(after_typing(":+1:"), "👍");
        assert_eq!(after_typing("😀 :fire:"), "😀 🔥");
        assert_eq!(after_typing("super :tada"), "super :tada");
        assert_eq!(after_typing("um 12:30:"), "um 12:30:");
        assert_eq!(after_typing(":nicht_bekannt:"), ":nicht_bekannt:");
    }

    #[test]
    fn an_emoticon_turns_into_its_emoji_at_the_space_after_it() {
        assert_eq!(after_typing("danke :) "), "danke 🙂 ");
        assert_eq!(after_typing("danke :)"), "danke :)");
        assert_eq!(after_typing("ok ;-),"), "ok 😉,");
        assert_eq!(after_typing("(:D)"), "(😄)");
        assert_eq!(after_typing("ich </3 "), "ich 💔 ");
        assert_eq!(after_typing("C:/ "), "C:/ ");
        assert_eq!(after_typing("Punkt 8) "), "Punkt 8) ");
    }

    #[test]
    fn code_keeps_what_was_written() {
        assert_eq!(after_typing("`a :) "), "`a :) ");
        assert_eq!(after_typing("```\n:tada:"), "```\n:tada:");
        assert_eq!(after_typing("`x` :) "), "`x` 🙂 ");
    }

    #[test]
    fn a_sent_message_has_them_swapped_as_the_web_does() {
        assert_eq!(emojify("hi :) und :tada: :-)x"), "hi 🙂 und 🎉 :-)x");
        assert_eq!(emojify("Punkt 8) und 12:30 Uhr, C:/Daten, :-)x\n```\n:)\n```"), "Punkt 8) und 12:30 Uhr, C:/Daten, :-)x\n```\n:)\n```");
        assert_eq!(emojify("`:)` :) <3"), "`:)` 🙂 ❤️");
        assert_eq!(emojify("@[Anna Becker](person:u1) :wave:"), "@[Anna Becker](person:u1) 👋");
    }
}
