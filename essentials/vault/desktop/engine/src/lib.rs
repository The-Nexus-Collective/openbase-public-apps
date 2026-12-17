#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

mod admin;
mod alerts;
#[cfg(test)]
mod alerts_tests;
#[cfg(test)]
mod archive_tests;
mod autofill;
mod backend;
mod bitwarden;
mod bridge;
mod browser;
#[cfg(test)]
mod browser_tests;
mod bulk;
#[cfg(test)]
mod bulk_tests;
mod cli_edit;
#[cfg(test)]
mod cli_edit_tests;
mod core;
mod crypto;
mod csv;
mod csv_import;
mod device;
mod export;
#[cfg(test)]
mod export_tests;
mod exposure;
#[cfg(test)]
mod exposure_tests;
#[cfg(any(test, feature = "walkthrough"))]
mod fake;
mod field_kinds;
#[cfg(test)]
mod field_kinds_tests;
mod fill;
#[cfg(test)]
mod fill_tests;
mod generator;
#[cfg(test)]
mod generator_tests;
mod history;
#[cfg(test)]
mod history_tests;
#[cfg(feature = "e2e")]
mod http;
mod icons;
#[cfg(test)]
mod icons_tests;
mod import;
#[cfg(test)]
mod import_tests;
mod importer;
#[cfg(test)]
mod importer_tests;
mod item;
mod item_types;
#[cfg(test)]
mod item_types_tests;
#[cfg(target_os = "macos")]
mod keychain;
mod listing;
#[cfg(test)]
mod listing_tests;
mod local;
mod manage;
#[cfg(test)]
mod manage_tests;
mod matching;
#[cfg(test)]
mod matching_tests;
mod onepux;
mod outbox;
#[cfg(test)]
mod outbox_tests;
#[cfg(test)]
mod passkey_tests;
mod passkeys;
#[cfg(test)]
mod quick_tests;
mod sealing;
mod search;
#[cfg(test)]
mod search_tests;
mod secret_ref;
#[cfg(test)]
mod secret_ref_tests;
mod session;
#[cfg(test)]
mod session_tests;
#[cfg(test)]
mod sign_in_tests;
mod ssh;
mod ssh_config;
#[cfg(test)]
mod ssh_config_tests;
#[cfg(test)]
mod ssh_tests;
mod store;
mod strength;
mod tags;
#[cfg(test)]
mod tags_tests;
#[cfg(test)]
mod tests;
mod text;
mod totp;
#[cfg(test)]
mod totp_tests;
#[cfg(test)]
mod transfer_tests;
#[cfg(test)]
mod unlock_tests;
mod vaults;
#[cfg(test)]
mod vaults_tests;
mod watchtower;
#[cfg(test)]
mod watchtower_tests;
mod webauthn;
#[cfg(test)]
mod webauthn_tests;

uniffi::setup_scaffolding!();

pub use crate::backend::{
    Actions, CreateVault, DeletedRecord, DeletionState, GrantAccess, GrantRecord, ImportRow, ItemRecord, ItemsPage, NextGrant, RecoverableVault,
    RecoverableVaults, RestoreItem, RotateItem, SaveItem, Server, SharedVaultDeletion, VaultBackend, VaultGrants, VaultRecord, VersionRecord,
    Written,
};
pub use crate::browser::{BrowserIdentity, BrowserPerson, BrowserUnlockTarget};
pub use crate::crypto::{
    CIPHERTEXT_FORMAT, Ciphertext, Error, GRANT_FORMAT, GrantContext, Identity, ItemContext, KeyGrant, LockedProfile, MAX_ITEM_BYTES, PROFILE_FORMAT,
    VaultKey, public_key_fingerprint,
};
pub use crate::device::{Access, Device, DeviceStore, Grant, Scope, Slot, VaultAccess};
pub use crate::export::{ExportItem, ExportVault, csv_exportable, export_csv, export_onepux};
pub use crate::history::{Peek, Removed, Version};
#[cfg(feature = "e2e")]
pub use crate::http::Http;
pub use crate::import::{Import, Target, default_targets};
pub use crate::importer::parse_file;
pub use crate::item::{Contents, Field, Kind, Link, MAX_ITEM_TEXT, Section, parse_contents, read_contents};
#[cfg(target_os = "macos")]
pub use crate::keychain::Keychain;
pub use crate::manage::{MAX_MEMBERS, Member, PersonKey, Role, Rotation, Settings};
pub use crate::onepux::{ImportError, MAX_EXPORT_BYTES, ParsedItem, ParsedVault, Skipped, parse_onepux};
pub use crate::sealing::{
    MAX_BATCH, MAX_BATCH_CHARS, VAULT_COLORS, VAULT_ICONS, VaultAvatar, VaultLabel, default_avatar, name_context, read_label, seal, seal_label,
};
pub use crate::secret_ref::SecretRefError;
pub use crate::session::{Clock, DEFAULT_IDLE, MonotonicClock, Session};
pub use crate::store::{CachedProfile, Store};
pub use crate::vaults::{Listed, Report, Secret, VaultError, VaultView, Vaults};
