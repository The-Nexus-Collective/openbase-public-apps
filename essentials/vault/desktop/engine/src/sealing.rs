use serde::Serialize;
use serde_json::Value;
use zeroize::Zeroizing;

use crate::crypto::{Ciphertext, Error, ItemContext, VaultKey};
use crate::item::{MAX_ITEM_TEXT, parse_json};

// Against the test platform a batch holds three, as `pageSize` does for apps, so a test crosses a
// batch with four items.
pub const MAX_BATCH: usize = if cfg!(feature = "e2e") { 3 } else { 90 };
pub const MAX_BATCH_CHARS: usize = 800_000;
pub const VAULT_COLORS: [&str; 10] = ["gray", "red", "orange", "amber", "green", "teal", "blue", "indigo", "violet", "pink"];
pub const VAULT_ICONS: [&str; 15] =
    ["lock", "briefcase", "building", "code", "globe", "home", "mail", "monitor", "plane", "star", "chart", "folder", "gift", "ship", "map"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VaultAvatar {
    pub color: String,
    pub icon: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VaultLabel {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub name: String,
    pub avatar: VaultAvatar,
}

pub fn name_context(key_id: &str, key_version: u64) -> ItemContext {
    ItemContext { vault_id: key_id.into(), item_id: "name".into(), key_version, revision: 1 }
}

pub fn seal(key: &VaultKey, value: &impl Serialize, context: &ItemContext) -> Result<Ciphertext, Error> {
    let plain = Zeroizing::new(serde_json::to_vec(value).map_err(|_| Error::Crypto)?);
    if plain.len() > MAX_ITEM_TEXT {
        return Err(Error::TextTooLarge);
    }
    key.encrypt(&plain, context)
}

pub fn default_avatar(key_id: &str) -> VaultAvatar {
    let h = key_id.chars().fold(0u32, |h, c| h.wrapping_mul(31).wrapping_add(u32::from(c.encode_utf16(&mut [0; 2])[0])));
    VaultAvatar {
        color: VAULT_COLORS[h as usize % VAULT_COLORS.len()].into(),
        icon: VAULT_ICONS[(h as usize / VAULT_COLORS.len()) % VAULT_ICONS.len()].into(),
    }
}

fn avatar(value: &Value) -> Option<VaultAvatar> {
    let color = value.get("color")?.as_str().filter(|c| VAULT_COLORS.contains(c))?;
    let icon = value.get("icon")?.as_str().filter(|i| VAULT_ICONS.contains(i))?;
    Some(VaultAvatar { color: color.into(), icon: icon.into() })
}

pub fn read_label(bytes: &[u8], key_id: &str) -> Option<VaultLabel> {
    match parse_json(bytes)? {
        Value::String(name) => Some(VaultLabel { description: None, name, avatar: default_avatar(key_id) }),
        value @ Value::Object(_) => Some(VaultLabel {
            description: value.get("description").and_then(Value::as_str).map(str::to_owned),
            name: value.get("name")?.as_str()?.into(),
            avatar: avatar(value.get("avatar")?)?,
        }),
        _ => None,
    }
}

pub fn seal_label(key: &VaultKey, label: &VaultLabel, context: &ItemContext) -> Result<Ciphertext, Error> {
    seal(key, label, context)
}
