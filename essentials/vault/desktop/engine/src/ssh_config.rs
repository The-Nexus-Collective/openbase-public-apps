use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    #[serde(rename = "ssh-keys", default)]
    ssh_keys: Vec<Entry>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Entry {
    item: Option<String>,
    vault: Option<String>,
    account: Option<String>,
}

pub(crate) struct Candidate {
    pub item: String,
    pub title: String,
    pub vault: String,
    pub vault_name: String,
}

pub(crate) fn parse(text: &str) -> Result<Vec<Entry>, String> {
    let file: File = toml::from_str(text).map_err(|e| e.to_string())?;
    if let Some(at) = file.ssh_keys.iter().position(|e| e.item.is_none() && e.vault.is_none() && e.account.is_none()) {
        return Err(format!("ssh-keys entry {} names no item, vault or account", at + 1));
    }
    Ok(file.ssh_keys)
}

fn same(wanted: &Option<String>, id: &str, name: &str) -> bool {
    wanted.as_deref().is_none_or(|w| {
        let w = w.trim();
        w.eq_ignore_ascii_case(id) || w.to_lowercase() == name.trim().to_lowercase()
    })
}

pub(crate) fn order<T>(entries: &[Entry], workspace: (&str, &str), all: Vec<T>, candidate: impl Fn(&T) -> Candidate) -> Vec<T> {
    let mut slots: Vec<Option<T>> = all.into_iter().map(Some).collect();
    let mut chosen = Vec::new();
    for entry in entries {
        if !same(&entry.account, workspace.0, workspace.1) {
            continue;
        }
        for slot in &mut slots {
            let hit = slot.as_ref().is_some_and(|t| {
                let c = candidate(t);
                same(&entry.vault, &c.vault, &c.vault_name) && same(&entry.item, &c.item, &c.title)
            });
            if hit && let Some(t) = slot.take() {
                chosen.push(t);
            }
        }
    }
    chosen
}
