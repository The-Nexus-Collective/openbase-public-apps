use super::cache::SnippetEntry;

/// Normalizes a cue or dictation for snippet comparison: ignores case and punctuation
/// while collapsing whitespace.
pub fn normalize_cue(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = true;
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
            in_space = false;
        } else if !in_space {
            out.push(' ');
            in_space = true;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

/// Expands `text` when the whole dictation equals a snippet's cue (ignoring case and punctuation).
pub fn expand_snippet(text: &str, snippets: &[SnippetEntry]) -> Option<String> {
    let normalized = normalize_cue(text);
    if normalized.is_empty() {
        return None;
    }
    snippets
        .iter()
        .find(|snippet| {
            let cue = normalize_cue(&snippet.cue);
            !cue.is_empty() && cue == normalized
        })
        .map(|snippet| snippet.text.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snippet(cue: &str, text: &str) -> SnippetEntry {
        SnippetEntry {
            cue: cue.to_string(),
            text: text.to_string(),
        }
    }

    #[test]
    fn expands_whole_dictation_ignoring_case_and_punctuation() {
        let snippets = vec![
            snippet("my email", "anna@acme.example"),
            snippet("Åpningstider", "Mon–Fri 08:00–16:00"),
            snippet("cal-link", "https://cal.example/anna"),
        ];

        assert_eq!(
            expand_snippet("My email.", &snippets).as_deref(),
            Some("anna@acme.example")
        );
        assert_eq!(
            expand_snippet("  MY, EMAIL?! ", &snippets).as_deref(),
            Some("anna@acme.example")
        );
        assert_eq!(
            expand_snippet("åpningstider!", &snippets).as_deref(),
            Some("Mon–Fri 08:00–16:00")
        );
        assert_eq!(
            expand_snippet("Cal link.", &snippets).as_deref(),
            Some("https://cal.example/anna")
        );
    }

    #[test]
    fn does_not_expand_partial_sentence_or_empty_cue() {
        let snippets = vec![
            snippet("my email", "anna@acme.example"),
            snippet("...", "never"),
        ];

        assert_eq!(expand_snippet("Send it to my email.", &snippets), None);
        assert_eq!(expand_snippet("", &snippets), None);
        assert_eq!(expand_snippet("!!!", &snippets), None);
    }
}
