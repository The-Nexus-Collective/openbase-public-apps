use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WordEntry {
    pub word: String,
    #[serde(default)]
    pub sounds_like: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetEntry {
    pub cue: String,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationPrefs {
    #[serde(default)]
    pub cleanup: bool,
    #[serde(default)]
    pub style: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionData {
    #[serde(default)]
    pub words: Vec<WordEntry>,
    #[serde(default)]
    pub snippets: Vec<SnippetEntry>,
    #[serde(default)]
    pub prefs: DictationPrefs,
    #[serde(default)]
    pub locale: Option<String>,
}

/// Identifies a cached session per account, workspace and installed app slug.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct CacheKey {
    pub account: String,
    pub workspace: String,
    pub slug: String,
}

impl CacheKey {
    /// Derives a privacy-preserving account key from API origin and trimmed,
    /// lower-cased email without putting personal data in filenames.
    pub fn account_hash(origin: &str, email: &str) -> String {
        let normalized_email = email.trim().to_lowercase();
        let mut hasher = Sha256::new();
        hasher.update(origin.as_bytes());
        hasher.update(b"\0");
        hasher.update(normalized_email.as_bytes());
        hex(&hasher.finalize())
    }

    fn file_name(&self) -> String {
        let mut hasher = Sha256::new();
        hasher.update(self.account.as_bytes());
        hasher.update(b"\0");
        hasher.update(self.workspace.as_bytes());
        hasher.update(b"\0");
        hasher.update(self.slug.as_bytes());
        format!("{}.json", hex(&hasher.finalize()))
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Default, Serialize, Deserialize)]
struct DiskIndex {
    /// `(account, workspace) -> last known slug` so offline startup can locate cached words/prefs.
    last_slug: BTreeMap<String, String>,
}

impl DiskIndex {
    fn key(account: &str, workspace: &str) -> String {
        format!("{account}:{workspace}")
    }
}

pub struct SessionCache {
    dir: PathBuf,
    entries: HashMap<CacheKey, SessionData>,
    last_slug: HashMap<(String, String), String>,
}

impl SessionCache {
    pub fn new(dir: PathBuf) -> Self {
        let mut cache = Self {
            dir,
            entries: HashMap::new(),
            last_slug: HashMap::new(),
        };
        cache.load_index();
        cache
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("index.json")
    }

    fn entry_path(&self, key: &CacheKey) -> PathBuf {
        self.dir.join(key.file_name())
    }

    fn load_index(&mut self) {
        let Ok(raw) = fs::read_to_string(self.index_path()) else {
            return;
        };
        let Ok(index) = serde_json::from_str::<DiskIndex>(&raw) else {
            return;
        };
        for (compound, slug) in index.last_slug {
            if let Some((account, workspace)) = compound.split_once(':') {
                self.last_slug
                    .insert((account.to_string(), workspace.to_string()), slug);
            }
        }
    }

    fn save_index(&self) {
        let index = DiskIndex {
            last_slug: self
                .last_slug
                .iter()
                .map(|((a, w), s)| (DiskIndex::key(a, w), s.clone()))
                .collect(),
        };
        if let Ok(bytes) = serde_json::to_vec(&index) {
            let _ = write_private(&self.index_path(), &bytes);
        }
    }

    pub fn last_slug(&self, account: &str, workspace: &str) -> Option<String> {
        self.last_slug
            .get(&(account.to_string(), workspace.to_string()))
            .cloned()
    }

    /// Returns an already-loaded session from memory without touching disk.
    pub fn get_in_memory(&self, key: &CacheKey) -> Option<SessionData> {
        self.entries.get(key).cloned()
    }

    pub fn get(&mut self, key: &CacheKey) -> Option<SessionData> {
        if let Some(data) = self.entries.get(key) {
            return Some(data.clone());
        }
        let raw = fs::read_to_string(self.entry_path(key)).ok()?;
        let data: SessionData = serde_json::from_str(&raw).ok()?;
        self.entries.insert(key.clone(), data.clone());
        Some(data)
    }

    pub fn put(&mut self, key: CacheKey, data: SessionData) {
        self.last_slug
            .insert((key.account.clone(), key.workspace.clone()), key.slug.clone());
        if let Ok(bytes) = serde_json::to_vec(&data) {
            let _ = write_private(&self.entry_path(&key), &bytes);
        }
        self.entries.insert(key, data);
        self.save_index();
    }

    /// Drops every cached entry for `(account, workspace)` in memory and on disk.
    pub fn drop_workspace(&mut self, account: &str, workspace: &str) {
        let to_remove: Vec<CacheKey> = self
            .entries
            .keys()
            .filter(|k| k.account == account && k.workspace == workspace)
            .cloned()
            .collect();
        for key in to_remove {
            self.entries.remove(&key);
            let _ = fs::remove_file(self.entry_path(&key));
        }
        if let Some(slug) = self
            .last_slug
            .remove(&(account.to_string(), workspace.to_string()))
        {
            let key = CacheKey {
                account: account.to_string(),
                workspace: workspace.to_string(),
                slug,
            };
            let _ = fs::remove_file(self.entry_path(&key));
        }
        self.save_index();
    }

    /// Drops all cached data from memory and disk (used at sign-out or account change).
    pub fn clear_all(&mut self) {
        self.entries.clear();
        self.last_slug.clear();
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let mut file = opts.open(&tmp)?;
        std::io::Write::write_all(&mut file, bytes)?;
        file.sync_all()?;
    }
    fs::rename(tmp, path)
}

/// Combines OpenBase session words with local settings' custom words, preserving order
/// without case-insensitive duplicates.
pub fn merge_custom_words(session_words: &[WordEntry], local_words: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(session_words.len() + local_words.len());
    for word in session_words
        .iter()
        .map(|w| w.word.as_str())
        .chain(local_words.iter().map(String::as_str))
    {
        let trimmed = word.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_lowercase()) {
            out.push(trimmed.to_string());
        }
    }
    out
}

/// Replaces explicit `soundsLike` hints with their target `word`, matching whole
/// whitespace-delimited phrases case-insensitively while preserving surrounding punctuation.
pub fn apply_sounds_like(text: &str, words: &[WordEntry]) -> String {
    let rules: Vec<(Vec<String>, &str)> = words
        .iter()
        .filter_map(|entry| {
            let word = entry.word.trim();
            let cue = entry.sounds_like.as_deref()?.trim();
            if word.is_empty() || cue.is_empty() {
                return None;
            }
            let tokens: Vec<String> = cue
                .split_whitespace()
                .map(normalize_token)
                .filter(|t| !t.is_empty())
                .collect();
            if tokens.is_empty() {
                return None;
            }
            Some((tokens, word))
        })
        .collect();

    if rules.is_empty() || text.trim().is_empty() {
        return text.to_string();
    }

    let tokens: Vec<&str> = text.split_whitespace().collect();
    let norm_tokens: Vec<String> = tokens.iter().map(|t| normalize_token(t)).collect();
    let mut out = Vec::with_capacity(tokens.len());
    let mut i = 0;

    while i < tokens.len() {
        let mut matched: Option<(usize, &str)> = None;
        for (pattern, replacement) in &rules {
            let n = pattern.len();
            if i + n > tokens.len() {
                continue;
            }
            // Don't bridge across punctuation in the middle of a multi-word phrase.
            if n > 1 && tokens[i..i + n - 1].iter().any(|t| !split_punct(t).2.is_empty()) {
                continue;
            }
            if &norm_tokens[i..i + n] == pattern.as_slice()
                && matched.is_none_or(|(best_n, _)| n > best_n)
            {
                matched = Some((n, *replacement));
            }
        }

        if let Some((n, replacement)) = matched {
            let (prefix, _, _) = split_punct(tokens[i]);
            let (_, _, suffix) = split_punct(tokens[i + n - 1]);
            out.push(format!("{prefix}{replacement}{suffix}"));
            i += n;
        } else {
            out.push(tokens[i].to_string());
            i += 1;
        }
    }

    out.join(" ")
}

fn normalize_token(token: &str) -> String {
    let (_, core, _) = split_punct(token);
    core.to_lowercase()
}

fn split_punct(word: &str) -> (&str, &str, &str) {
    let start = word
        .char_indices()
        .find(|(_, c)| c.is_alphanumeric())
        .map(|(idx, _)| idx)
        .unwrap_or(word.len());
    let end = word
        .char_indices()
        .rev()
        .find(|(_, c)| c.is_alphanumeric())
        .map(|(idx, c)| idx + c.len_utf8())
        .unwrap_or(start);
    if start >= end {
        (word, "", "")
    } else {
        (&word[..start], &word[start..end], &word[end..])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn sample_session(word: &str, cleanup: bool) -> SessionData {
        SessionData {
            words: vec![WordEntry {
                word: word.to_string(),
                sounds_like: Some("open base".to_string()),
            }],
            snippets: vec![SnippetEntry {
                cue: "my email".to_string(),
                text: "anna@example.com".to_string(),
            }],
            prefs: DictationPrefs {
                cleanup,
                style: "tidy".to_string(),
            },
            locale: Some("de".to_string()),
        }
    }

    #[test]
    fn cache_persists_per_account_workspace_and_slug_and_drops_on_sign_out() {
        let dir = TempDir::new().unwrap();
        let cache_dir = dir.path().join("openbase-cache");
        let mut cache = SessionCache::new(cache_dir.clone());

        let k1 = CacheKey {
            account: CacheKey::account_hash("https://app.openbase.one", "acc-1"),
            workspace: "ws-1".to_string(),
            slug: "dictation".to_string(),
        };
        let k2 = CacheKey {
            account: CacheKey::account_hash("https://app.openbase.one", "acc-1"),
            workspace: "ws-2".to_string(),
            slug: "dictation-2".to_string(),
        };

        cache.put(k1.clone(), sample_session("OpenBase", true));
        cache.put(k2.clone(), sample_session("Acme", false));

        // Reload from disk in a fresh instance
        let mut reloaded = SessionCache::new(cache_dir.clone());
        assert_eq!(
            reloaded.last_slug(&k2.account, "ws-2").as_deref(),
            Some("dictation-2")
        );
        assert_eq!(reloaded.get(&k1).unwrap().words[0].word, "OpenBase");
        assert_eq!(reloaded.get(&k2).unwrap().words[0].word, "Acme");

        // Drop a single workspace (access ended)
        reloaded.drop_workspace(&k1.account, "ws-1");
        assert!(reloaded.get(&k1).is_none());
        assert!(reloaded.get(&k2).is_some());

        // Sign-out clears everything in memory and on disk
        reloaded.clear_all();
        assert!(reloaded.get(&k2).is_none());
        assert!(!cache_dir.exists());
    }

    #[test]
    fn merges_custom_words_and_applies_sounds_like() {
        let words = vec![
            WordEntry {
                word: "OpenBase".to_string(),
                sounds_like: Some("open base".to_string()),
            },
            WordEntry {
                word: "Kubectl".to_string(),
                sounds_like: Some("cube control".to_string()),
            },
        ];
        let merged = merge_custom_words(&words, &["openbase".to_string(), "Tauri".to_string()]);
        assert_eq!(merged, vec!["OpenBase", "Kubectl", "Tauri"]);

        assert_eq!(
            apply_sounds_like("We use Open Base, and cube control.", &words),
            "We use OpenBase, and Kubectl."
        );
    }

    #[test]
    fn account_hash_normalizes_email_case_and_whitespace() {
        let a = CacheKey::account_hash("https://app.openbase.one", "  Anna@Acme.TEST \n");
        let b = CacheKey::account_hash("https://app.openbase.one", "anna@acme.test");
        let other_email = CacheKey::account_hash("https://app.openbase.one", "ben@acme.test");
        let other_origin = CacheKey::account_hash("https://eu.openbase.one", "anna@acme.test");

        assert_eq!(a, b);
        assert_ne!(a, other_email);
        assert_ne!(a, other_origin);
    }
}
