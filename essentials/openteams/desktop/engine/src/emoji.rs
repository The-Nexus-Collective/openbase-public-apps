//! Slack's emoticons (`:)`) and shortcodes (`:tada:`) as the emoji they stand for. The composer
//! swaps one the moment it is typed, and a message goes out with them swapped, as in Slack. The
//! tables and rules are the web's (`shared/teams.ts`, `emojify`); change both together.

use std::sync::LazyLock;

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

/// Slack's names for emoji, the ones people use most first (`shared/emoji-names.json`, which
/// the web's server reads too). A test makes sure the file reads.
static SHORTCODES: LazyLock<Vec<(String, String)>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../../shared/emoji-names.json")).unwrap_or_default());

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

/// The emoji offered while a name is typed after `:`, as Slack offers them.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EmojiSearch {
    /// The typed `:name` (positions in UTF-16 code units), which a chosen emoji replaces.
    pub start: u32,
    pub end: u32,
    pub choices: Vec<EmojiChoice>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EmojiChoice {
    pub name: String,
    pub emoji: String,
    /// Where in `name` the typed letters are, to mark them; they run for `end - start - 1`.
    pub at: u32,
}

/// The most emoji offered at once.
const MOST_CHOICES: usize = 8;

/// What to offer for the name typed right before `caret`: from the second letter after a `:`
/// that stands on its own, as in Slack. Names that start with the letters come first, then
/// those with a word that does, then those that contain them; one name for each emoji.
pub fn search(text: &str, caret: u32) -> Option<EmojiSearch> {
    let before = &text[..byte_at(text, caret)];
    if in_code(before) {
        return None;
    }
    let open = before.rfind(':')?;
    let typed = &before[open + 1..];
    if typed.len() < 2 || !is_name(&typed.to_ascii_lowercase()) || !opens(before[..open].chars().next_back()) {
        return None;
    }
    let query = typed.to_ascii_lowercase();
    let rank = |name: &str| {
        let at = name.find(&query)?;
        let tier = if at == 0 {
            0
        } else if name.match_indices(&query).any(|(i, _)| matches!(name.as_bytes()[i - 1], b'_' | b'-')) {
            1
        } else {
            2
        };
        Some((tier, at))
    };
    let mut found: Vec<(u8, usize, &(String, String))> =
        SHORTCODES.iter().filter_map(|pair| rank(&pair.0).map(|(tier, at)| (tier, at, pair))).collect();
    found.sort_by_key(|(tier, _, _)| *tier);
    let mut choices: Vec<EmojiChoice> = Vec::new();
    for (_, at, (name, emoji)) in found {
        if choices.len() == MOST_CHOICES {
            break;
        }
        if choices.iter().all(|c| &c.emoji != emoji) {
            choices.push(EmojiChoice { name: name.clone(), emoji: emoji.clone(), at: at as u32 });
        }
    }
    if choices.is_empty() {
        return None;
    }
    Some(EmojiSearch { start: units(&before[..open]), end: units(before), choices })
}

fn swap(before: &str, start: usize, end: usize, emoji: &str) -> Swap {
    Swap { start: units(&before[..start]), end: units(&before[..end]), emoji: emoji.to_string() }
}

fn shortcode(name: &str) -> Option<&'static str> {
    if !is_name(name) {
        return None;
    }
    SHORTCODES.iter().find(|(n, _)| n == name).map(|(_, emoji)| emoji.as_str())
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

    fn names(text: &str) -> Vec<String> {
        search(text, units(text)).map(|s| s.choices.into_iter().map(|c| c.name).collect()).unwrap_or_default()
    }

    #[test]
    fn a_typed_name_offers_the_emoji_that_start_with_it_first() {
        let found = search("ok :thu", 7).unwrap();
        assert_eq!((found.start, found.end), (3, 7));
        assert_eq!(found.choices[0], EmojiChoice { name: "thumbsup".into(), emoji: "👍".into(), at: 0 });
        assert_eq!(names("ok :thu")[..3], ["thumbsup", "thumbsdown", "thunder_cloud_and_rain"]);
        let cake = names(":cake");
        assert_eq!(cake[0], "cake");
        assert!(cake.iter().position(|n| n == "birthday_cake").is_none_or(|i| i > 0));
        assert!(names(":Pizz").contains(&"pizza".to_string()));
        assert!(names(":+1").contains(&"+1".to_string()));
    }

    #[test]
    fn a_name_is_offered_once_for_each_emoji_and_at_most_eight() {
        let all = search(":sm", 3).unwrap().choices;
        assert!(all.len() <= MOST_CHOICES);
        let mut emoji: Vec<_> = all.iter().map(|c| c.emoji.clone()).collect();
        emoji.dedup();
        assert_eq!(emoji.len(), all.len());
        let thumbs = names(":thumbs");
        assert!(!thumbs.contains(&"+1".to_string()));
    }

    #[test]
    fn nothing_is_offered_for_one_letter_times_paths_or_code() {
        assert_eq!(search(":t", 2), None);
        assert_eq!(search("um 12:30", 8), None);
        assert_eq!(search("C:/Da", 5), None);
        assert_eq!(search("http://x:ab", 11), None);
        assert_eq!(search("`a :thu", 7), None);
        assert_eq!(search(":thu ", 5), None);
        assert_eq!(search(":qqqq", 5), None);
    }

    #[test]
    fn every_name_in_the_table_is_a_name_the_swap_takes() {
        assert!(SHORTCODES.len() > 1500);
        assert!(SHORTCODES.iter().all(|(name, emoji)| is_name(name) && !emoji.is_empty()));
        assert_eq!(after_typing("eine :pizza:"), "eine 🍕");
    }

    #[test]
    fn a_sent_message_has_them_swapped_as_the_web_does() {
        assert_eq!(emojify("hi :) und :tada: :-)x"), "hi 🙂 und 🎉 :-)x");
        assert_eq!(emojify("Punkt 8) und 12:30 Uhr, C:/Daten, :-)x\n```\n:)\n```"), "Punkt 8) und 12:30 Uhr, C:/Daten, :-)x\n```\n:)\n```");
        assert_eq!(emojify("`:)` :) <3"), "`:)` 🙂 ❤️");
        assert_eq!(emojify("@[Anna Becker](person:u1) :wave:"), "@[Anna Becker](person:u1) 👋");
    }
}
