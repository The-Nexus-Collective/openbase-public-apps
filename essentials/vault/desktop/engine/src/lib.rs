#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

mod crypto;
mod item;
mod sealing;
#[cfg(test)]
mod tests;

pub use crate::crypto::{
    CIPHERTEXT_FORMAT, Ciphertext, Error, GRANT_FORMAT, GrantContext, Identity, ItemContext, KeyGrant, LockedProfile, MAX_ITEM_BYTES, PROFILE_FORMAT,
    VaultKey, public_key_fingerprint,
};
pub use crate::item::{Contents, Field, Kind, Link, MAX_ITEM_TEXT, Section, parse_contents, read_contents};
pub use crate::sealing::{VAULT_COLORS, VAULT_ICONS, VaultAvatar, VaultLabel, default_avatar, name_context, read_label, seal, seal_label};
