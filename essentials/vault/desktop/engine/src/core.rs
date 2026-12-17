use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use openbase_desktop::signin::SignInError;
use openbase_desktop::{ApiError, AppClient, Desktop};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

use crate::admin::{self, Act, Admin, Context};
use crate::alerts;
use crate::backend::{Actions, SLUG, Server, VaultBackend};
use crate::bridge::{
    AccountView, BulkAction, ChoiceRow, Config, CredentialIdentity, DeletedRow, Draft, EditConflict, EditorView, ExportFormat, Field, FieldDraft,
    FieldView, HistoryView, IdentitySet, ImportView, ItemKind, ItemRef, ItemScope, ItemSort, ItemView, LinkDraft, LinkView, Listener, LockState,
    ManageView, OldPassword, OneTimeCode, PasskeyView, PasswordDue, PasswordHistoryView, Phase, PictureView, QuickItem, QuickRow, QuickView,
    ScreenView, SectionDraft, SectionView, SshAgentItem, SshAgentKey, SshAgentKeys, TrashView, UnsyncedPasskey, VaultRow, VaultStatus, VersionRow,
    WorkspaceView,
};
use crate::browser::{BrowserIdentity, BrowserPerson, BrowserUnlockTarget};
use crate::bulk::{Bulk, BulkAct};
use crate::cli_edit::{self, WriteRequest};
use crate::crypto::{Error, Identity, LockedProfile, public_key_fingerprint};
use crate::device::{Access, Device, DeviceStore, Scope, SecurityKeyCredential};
use crate::export::{ExportItem, ExportVault, csv_exportable, export_csv, export_onepux};
use crate::field_kinds;
use crate::history::{self, Removed, Slot, Version};
use crate::importer::{ImportAct, Importer};
use crate::item::{Contents, Field as ItemField, Kind, Link, Section};
use crate::item_types::{self, Meta};
use crate::listing::{self, Showing};
use crate::local::Local;
use crate::matching;
use crate::outbox::Outbox;
use crate::passkeys::{self, Unsynced};
use crate::search;
use crate::secret_ref::{self, SecretRefError};
use crate::session::{self, Clock, DEFAULT_IDLE, DEFAULT_REQUIRE, Due, MonotonicClock, Session};
use crate::ssh::SshKey;
use crate::ssh_config;
use crate::store::Store;
use crate::text::{api_code, msg, msg_with, render};
use crate::totp::{self, Totp};
use crate::vaults::{Creation, Entry, Listed, Report, Secret, SyncSnapshot, VaultError, VaultView, Vaults, fetch_snapshot};
use crate::watchtower::{Assessed, Pwned, Ranges, WatchRow, Watchtower, WatchtowerView};

#[cfg(feature = "walkthrough")]
#[path = "walkthrough.rs"]
pub(crate) mod walkthrough;

pub(crate) const CANCELLED: i32 = -128;
const QUICK_ROWS: usize = 100;
const RECENT_ROWS: usize = 10;
const OPENED_ROWS: usize = 500;
const SYNC_INTERVAL: Duration = Duration::from_secs(60);
const WORKSPACE_RETRY_INTERVAL: Duration = Duration::from_secs(15);

pub enum Command {
    Listen(Box<dyn Listener>),
    SignIn,
    SignOut,
    Wake,
    Refresh,
    Workspace(String),
    RetryWorkspace(String),
    Unlock(Zeroizing<String>),
    QuickUnlock,
    UnlockRequest {
        workspace: String,
        password: Option<Zeroizing<String>>,
        completion: Box<dyn crate::bridge::RequestUnlockCompletion>,
    },
    EnrollSecurityKey {
        workspace: String,
        generation: u64,
        credential: SecurityKeyCredential,
        prf: Zeroizing<Vec<u8>>,
    },
    UnlockSecurityKey {
        workspace: String,
        generation: u64,
        id: Vec<u8>,
        prf: Zeroizing<Vec<u8>>,
        completion: Option<Box<dyn crate::bridge::RequestUnlockCompletion>>,
    },
    RemoveSecurityKey {
        workspace: String,
        generation: u64,
    },
    SetQuickUnlock {
        workspace: String,
        generation: u64,
        enabled: bool,
        completion: Option<Box<dyn crate::bridge::QuickUnlockCompletion>>,
    },
    SetMacPassword(bool),
    RequirePassword(u64),
    Lock,
    SelectVault(String),
    SelectScope(ItemScope),
    Sort(ItemSort),
    Favorite(String, String, bool),
    Archive(String, String, bool),
    IgnoreAlerts(String, String, String, Vec<String>, bool),
    DeletePasskey(String, String),
    UploadOutbox,
    #[cfg(feature = "walkthrough")]
    WalkthroughPasskey,
    #[cfg(feature = "walkthrough")]
    WalkthroughPersonal,
    SaveUnsynced(String, String),
    DiscardUnsynced(String),
    Search(String),
    OpenItem(String, String),
    OpenLink(String, String),
    Window(WindowAct),
    Reveal(Field, bool),
    Copy(Option<String>, String, String, Field),
    Confirm(String),
    Touch,
    Edit(Option<(String, String)>),
    NewItem(String),
    ChooseItemVault(String),
    Save(Draft),
    ReplaceConflict {
        vault: String,
        item: String,
        revision: u64,
    },
    CancelEdit,
    Delete(Option<String>, String, String),
    Duplicate(Option<String>, String, String),
    Transfer(String, String, String, bool),
    Bulk(BulkAct),
    Retag(BulkAction),
    Quick(Option<String>),
    QuickSelect(String, String, String),
    BreachCheck(bool),
    Idle(Duration),
    Prefill(Box<Draft>),
    Manage(Act),
    Import(ImportAct),
    Recover(Recover),
}

pub enum Recover {
    ShowDeleted,
    HideDeleted,
    RestoreDeleted(String, String),
    DeleteSharedVault(String, u64, bool),
    RestoreSharedVault(String, u64),
    OpenHistory(String, String),
    CloseHistory,
    RestoreVersion(u64),
    CopyVersion(u64),
    OpenPasswords(String, String, Field),
    RevealOld(u32, bool),
    CopyOld(u32),
}

pub enum WindowAct {
    Open(String, String, String),
    Close(String, String, String),
    Reveal(String, String, String, Field, bool),
}

struct ItemWindow {
    tenant: String,
    vault: String,
    item: String,
    shown: Vec<Field>,
}

pub enum WorkspaceJob {
    Bulk,
    Import,
    Manage,
    RetireVault(String, u64),
}

pub enum WorkspaceCheck {
    Profile(bool),
    Startup { scope: Scope, client: Arc<AppClient>, backend: Arc<dyn VaultBackend>, binding: Option<String>, has_profile: bool },
}

pub struct BrowserCandidate {
    target: BrowserUnlockTarget,
    client: Arc<AppClient>,
    backend: Arc<dyn VaultBackend>,
    loaded: bool,
}

impl BrowserCandidate {
    fn verified(&self) -> bool {
        let person = &self.target.person;
        if !self.loaded && self.client.me().ok().as_ref() != Some(&person.person_id) {
            return false;
        }
        profile(self.backend.as_ref()).is_ok_and(|p| p.person_id == person.person_id && p.public_key == person.public_key)
    }

    fn verified_targets(candidates: Vec<Self>, valid: impl Fn() -> bool) -> Vec<Self> {
        let mut found = Vec::new();
        let mut seen = BTreeSet::new();
        for candidate in candidates {
            if !valid() || !seen.insert(candidate.target.workspace.clone()) {
                return Vec::new();
            }
            if candidate.verified() {
                found.push(candidate);
            }
        }
        if valid() { found } else { Vec::new() }
    }
}

pub enum Input {
    Cmd(Command),
    LockBarrier(u64),
    ContinueJob(String, WorkspaceJob),
    InitialSync(String, u64, Result<SyncSnapshot, ApiError>),
    WorkspaceChecked(String, u64, Result<WorkspaceCheck, String>),
    SignedIn(Result<(), String>),
    Locale(String, Option<String>),
    Range(String, Option<String>),
    BrowserTargets(Vec<BrowserPerson>, Sender<Vec<BrowserUnlockTarget>>),
    BrowserChecked(Vec<BrowserCandidate>, u64, Sender<Vec<BrowserUnlockTarget>>),
    BrowserApproved(BrowserUnlockTarget, u64, Sender<Vec<BrowserIdentity>>),
    BrowserUnlock(BrowserUnlockTarget, u64, Option<Zeroizing<String>>, Box<dyn crate::bridge::BrowserUnlockAttempt>),
    Browser(Vec<BrowserPerson>, Sender<Vec<BrowserIdentity>>),
    SshKeys(Option<String>, Sender<SshAgentKeys>),
    SecretRef(String, Sender<Result<Zeroizing<String>, SecretRefError>>),
    SecretRefFor(String, String, Field, Sender<Option<String>>),
    Items(Option<String>, Option<String>, Sender<Result<Zeroizing<String>, SecretRefError>>),
    CliWrite(Zeroizing<String>, Sender<Result<Zeroizing<String>, SecretRefError>>),
    Export(Zeroizing<String>, ExportFormat, Sender<Result<Exported, String>>),
    Quit,
}

pub struct Views {
    pub account: AccountView,
    pub screen: ScreenView,
    pub quick: QuickView,
    pub watchtower: WatchtowerView,
    pub manage: Option<ManageView>,
    pub importing: Option<ImportView>,
    pub trash: Option<TrashView>,
    pub history: Option<HistoryView>,
    pub windows: Vec<QuickItem>,
    pub notice: Option<String>,
    pub identities: Vec<IdentitySet>,
    pub access_generation: u64,
    lock_pending: bool,
}

impl Default for Views {
    fn default() -> Views {
        Views {
            account: AccountView {
                phase: Phase::Starting,
                person: None,
                workspaces: Vec::new(),
                unlocked_workspaces: Vec::new(),
                current: None,
                locale: None,
            },
            screen: screen(LockState::Loading),
            quick: QuickView::default(),
            watchtower: WatchtowerView::default(),
            manage: None,
            importing: None,
            trash: None,
            history: None,
            windows: Vec::new(),
            notice: None,
            identities: Vec::new(),
            access_generation: 0,
            lock_pending: false,
        }
    }
}

#[derive(Default)]
pub struct Shared {
    views: Mutex<Views>,
}

impl Shared {
    pub fn views(&self) -> MutexGuard<'_, Views> {
        self.views.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn request_lock(&self) -> u64 {
        let mut views = self.views();
        let access_generation = views.access_generation.wrapping_add(1);
        let mut account = views.account.clone();
        account.unlocked_workspaces.clear();
        // Clear all published data immediately, without waiting for the actor.
        // Preserve the locked screen, including its non-secret unlock options.
        let screen = match views.screen.state {
            LockState::Unlocked | LockState::Unlocking => {
                let mut locked = screen(LockState::Locked);
                locked.touch_id = views.screen.touch_id;
                locked.quick_unlock = views.screen.quick_unlock;
                locked.mac_password = views.screen.mac_password;
                locked.password_due = views.screen.password_due;
                locked
            }
            _ => views.screen.clone(),
        };
        *views = Views { account, screen, access_generation, lock_pending: true, ..Views::default() };
        access_generation
    }

    pub fn access_token(&self) -> Option<u64> {
        let views = self.views();
        (!views.lock_pending).then_some(views.access_generation)
    }
}

fn screen(state: LockState) -> ScreenView {
    ScreenView {
        state,
        own_fingerprint: None,
        touch_id: false,
        quick_unlock: false,
        mac_password: false,
        password_due: None,
        security_key: None,
        security_key_due: None,
        security_key_enrollable: false,
        problem: None,
        syncing: false,
        vaults: Vec::new(),
        selected: None,
        scope: None,
        all_count: 0,
        favorite_count: 0,
        passkey_count: 0,
        archive_count: 0,
        tags: Vec::new(),
        categories: Vec::new(),
        adds_to: None,
        query: String::new(),
        items: Vec::new(),
        recent: Vec::new(),
        item: None,
        editor: None,
        unsynced: Vec::new(),
        bulk: None,
    }
}

pub struct Exported {
    pub bytes: Zeroizing<Vec<u8>>,
    pub items: u32,
    pub left_out: u32,
}

pub(crate) fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn item_kind(kind: Kind) -> ItemKind {
    match kind {
        Kind::Login => ItemKind::Login,
        Kind::Note => ItemKind::Note,
    }
}

pub(crate) fn blank() -> Contents {
    Contents {
        title: String::new(),
        kind: Kind::Login,
        username: String::new(),
        password: String::new(),
        url: String::new(),
        notes: String::new(),
        favorite: false,
        item_type: String::new(),
        urls: Vec::new(),
        totp: String::new(),
        tags: Vec::new(),
        sections: Vec::new(),
        passkey: None,
        archived: false,
        ignored_alerts: Vec::new(),
        extra: Map::new(),
    }
}

pub(crate) fn draft(contents: &Contents) -> Draft {
    let metas = item_types::metas(contents);
    Draft {
        title: contents.title.clone(),
        kind: item_kind(contents.kind),
        item_type: contents.item_type.clone(),
        username: contents.username.clone(),
        password: contents.password.clone(),
        url: contents.url.clone(),
        url_fill: matching::fill_rule(contents.extra.get(matching::URL_FILL)).into(),
        urls: contents
            .urls
            .iter()
            .zip(0u32..)
            .map(|(link, i)| LinkDraft {
                label: link.label.clone(),
                url: link.url.clone(),
                origin: Some(i),
                fill: matching::fill_rule(link.extra.get(matching::LINK_FILL)).into(),
            })
            .collect(),
        totp: contents.totp.clone(),
        sections: contents
            .sections
            .iter()
            .zip(&metas)
            .zip(0u32..)
            .map(|((section, row), s)| SectionDraft {
                title: section.title.clone(),
                fields: section
                    .fields
                    .iter()
                    .zip(row)
                    .zip(0u32..)
                    .map(|((f, meta), i)| FieldDraft {
                        label: f.label.clone(),
                        value: item_types::shown_value(&contents.item_type, meta, &f.value),
                        concealed: f.concealed,
                        origin: Some(i),
                        kind: meta.kind.clone(),
                        id: meta.id.clone(),
                        expiry_alert: f.extra.get(alerts::EXPIRY_ALERT) == Some(&Value::Bool(true)),
                    })
                    .collect(),
                origin: Some(s),
            })
            .collect(),
        notes: contents.notes.clone(),
        tags: contents.tags.clone(),
        favorite: contents.favorite,
    }
}

pub(crate) fn apply(draft: Draft, contents: &mut Contents) {
    contents.title = draft.title.trim().into();
    contents.kind = match draft.kind {
        _ if contents.passkey.is_some() => Kind::Login,
        ItemKind::Login => Kind::Login,
        ItemKind::Note => Kind::Note,
    };
    contents.item_type = draft.item_type;
    contents.username = draft.username;
    contents.password = draft.password;
    contents.url = draft.url;
    matching::set_fill_rule(&mut contents.extra, matching::URL_FILL, &draft.url_fill);
    contents.totp = draft.totp;
    contents.notes = draft.notes;
    contents.tags = draft.tags.into_iter().map(|tag| tag.trim().to_string()).filter(|tag| !tag.is_empty()).collect();
    contents.favorite = draft.favorite;
    let mut links: Vec<Option<Link>> = std::mem::take(&mut contents.urls).into_iter().map(Some).collect();
    contents.urls = draft
        .urls
        .into_iter()
        .filter(|link| !link.url.trim().is_empty())
        .map(|link| {
            let mut extra = link.origin.and_then(|i| links.get_mut(i as usize)).and_then(Option::take).map_or_else(Map::new, |old| old.extra);
            matching::set_fill_rule(&mut extra, matching::LINK_FILL, &link.fill);
            Link { label: link.label.trim().into(), url: link.url, extra }
        })
        .collect();
    contents.sections = sections(std::mem::take(&mut contents.sections), draft.sections);
}

fn sections(before: Vec<Section>, edited: Vec<SectionDraft>) -> Vec<Section> {
    let mut before: Vec<Option<Section>> = before.into_iter().map(Some).collect();
    edited
        .into_iter()
        .filter_map(|edited| {
            let old = edited.origin.and_then(|i| before.get_mut(i as usize)).and_then(Option::take);
            let (extra, mut old_fields) = old.map_or_else(|| (Map::new(), Vec::new()), |s| (s.extra, s.fields.into_iter().map(Some).collect()));
            let fields: Vec<ItemField> = edited
                .fields
                .into_iter()
                .filter(|f| !(f.label.trim().is_empty() && f.value.is_empty()))
                .map(|f| {
                    let mut extra =
                        f.origin.and_then(|i| old_fields.get_mut(i as usize)).and_then(Option::take).map_or_else(Map::new, |old| old.extra);
                    for (key, value) in [("kind", &f.kind), ("id", &f.id)] {
                        if value.is_empty() {
                            extra.shift_remove(key);
                        } else {
                            extra.insert(key.into(), Value::String(value.clone()));
                        }
                    }
                    if f.expiry_alert && matches!(f.kind.as_str(), "date" | "expiry") {
                        extra.insert(alerts::EXPIRY_ALERT.into(), Value::Bool(true));
                    } else {
                        extra.shift_remove(alerts::EXPIRY_ALERT);
                    }
                    ItemField { label: f.label.trim().into(), value: field_kinds::stored(&f.kind, &f.value), concealed: f.concealed, extra }
                })
                .collect();
            (!fields.is_empty()).then(|| Section { title: edited.title.trim().into(), fields, extra })
        })
        .collect()
}

fn read_only(supported: bool, vault: Option<&VaultView>) -> Option<String> {
    match vault {
        _ if !supported => Some(msg("itemTypeReadOnly")),
        Some(vault) if vault.editable => None,
        Some(vault) if vault.rotating => Some(msg("vaultRotatingReadOnly")),
        _ => Some(msg("vaultViewOnly")),
    }
}

pub(crate) fn item_view(listed: Listed, contents: Option<&Contents>, shown: &[Field], vault: Option<&VaultView>) -> ItemView {
    let read_only = read_only(contents.is_some(), vault);
    let mut view = ItemView {
        vault: listed.vault,
        id: listed.item,
        title: listed.title,
        supported: contents.is_some(),
        kind: ItemKind::Login,
        item_type: String::new(),
        category: listed.category.clone(),
        category_label: item_types::label(&listed.category),
        symbol: item_types::symbol(&listed.category),
        username: None,
        has_password: false,
        password: None,
        has_totp: false,
        one_time: None,
        passkey: None,
        links: Vec::new(),
        sections: Vec::new(),
        primary: None,
        wifi: None,
        notes: String::new(),
        tags: Vec::new(),
        favorite: false,
        archived: false,
        editable: listed.editable && read_only.is_none(),
        read_only,
        created: listed.created,
        modified: listed.modified,
    };
    let Some(c) = contents else { return view };
    view.kind = item_kind(c.kind);
    view.item_type = c.item_type.clone();
    view.username = Some(c.username.clone()).filter(|u| !u.is_empty());
    view.has_password = !c.password.is_empty();
    view.password = Some(c.password.clone()).filter(|p| !p.is_empty() && shown.contains(&Field::Password));
    view.has_totp = !c.totp.is_empty();
    view.passkey = c.passkey.as_ref().map(|p| PasskeyView { site: p.rp_id.clone(), user_name: p.user_name.clone(), created: p.created });
    let website = Some(LinkView { label: msg("editor.website"), url: c.url.clone() });
    view.links =
        website
            .into_iter()
            .chain(c.urls.iter().map(|link| LinkView {
                label: if link.label.is_empty() { msg("editor.website") } else { link.label.clone() },
                url: link.url.clone(),
            }))
            .filter(|link| !link.url.is_empty())
            .collect();
    let metas = item_types::metas(c);
    let templated = item_types::has_template(&c.item_type);
    view.sections = c
        .sections
        .iter()
        .zip(&metas)
        .enumerate()
        .map(|(s, (section, row))| SectionView {
            index: s as u32,
            title: if section.title.is_empty() && !templated { msg("item.details") } else { section.title.clone() },
            fields: section
                .fields
                .iter()
                .zip(row)
                .enumerate()
                .filter(|(_, (field, _))| !field.value.is_empty())
                .map(|(f, (field, meta))| field_view(&c.item_type, s, f, field, meta, shown))
                .collect(),
        })
        .filter(|section| !section.fields.is_empty())
        .collect();
    view.primary = item_types::primary(c, &metas).map(|(s, f)| Field::Concealed { section: s as u32, field: f as u32 });
    view.wifi = item_types::wifi(c, &metas);
    view.notes = c.notes.clone();
    view.tags = c.tags.clone();
    view.favorite = c.favorite;
    view.archived = c.archived;
    view
}

pub(crate) fn sign_in_choices(items: &[Listed], editing: Option<&str>) -> Vec<ChoiceRow> {
    let mut rows: Vec<ChoiceRow> = items
        .iter()
        .filter(|row| row.category == "Login" && Some(row.item.as_str()) != editing)
        .map(|row| ChoiceRow { id: row.item.clone(), title: row.title.clone() })
        .collect();
    rows.sort_by_key(|row| row.title.to_lowercase());
    rows
}

pub(crate) fn link_sign_ins(view: &mut ItemView, items: &[Listed]) {
    for field in view.sections.iter_mut().flat_map(|section| section.fields.iter_mut()) {
        if field.kind == "signIn" {
            field.linked = field.value.as_ref().and_then(|id| items.iter().find(|row| &row.item == id)).map(|row| row.title.clone());
        }
    }
}

fn field_view(item_type: &str, s: usize, f: usize, field: &ItemField, meta: &Meta, shown: &[Field]) -> FieldView {
    FieldView {
        index: f as u32,
        id: meta.id.clone(),
        label: item_types::display_field_label(item_type, &meta.id, &field.label),
        concealed: field.concealed,
        value: (!field.concealed || shown.contains(&Field::Concealed { section: s as u32, field: f as u32 }))
            .then(|| item_types::shown_value(item_type, meta, &field.value)),
        kind: meta.kind.clone(),
        brand: (meta.kind == "cardNumber").then(|| field_kinds::card_brand(&field.value)).flatten().map(String::from),
        one_time: None,
        linked: None,
    }
}

pub(crate) fn codes(contents: &Contents) -> Vec<(Option<(u32, u32)>, Totp)> {
    let metas = item_types::metas(contents);
    let fields = contents.sections.iter().zip(&metas).zip(0u32..).flat_map(|((section, row), s)| {
        section
            .fields
            .iter()
            .zip(row)
            .zip(0u32..)
            .filter(|((_, meta), _)| meta.kind == "otp")
            .filter_map(move |((field, _), f)| totp::parse(&field.value).map(|t| (Some((s, f)), t)))
    });
    totp::parse(&contents.totp).map(|t| (None, t)).into_iter().chain(fields).collect()
}

pub(crate) fn stamp_codes(item: &mut ItemView, totp: &[(Option<(u32, u32)>, Totp)]) {
    let code = |key: Option<(u32, u32)>| {
        totp.iter()
            .find(|(at, _)| *at == key)
            .and_then(|(_, t)| t.code(now()).map(|(code, remaining)| OneTimeCode { code, remaining, period: t.period }))
    };
    item.one_time = code(None);
    for section in &mut item.sections {
        for field in &mut section.fields {
            if field.kind == "otp" {
                field.one_time = code(Some((section.index, field.index)));
            }
        }
    }
}

fn quick_row(listed: Listed, workspace: &WorkspaceView, names: &BTreeMap<String, String>) -> QuickRow {
    QuickRow {
        workspace: workspace.id.clone(),
        workspace_name: workspace.name.clone(),
        vault_name: names.get(&listed.vault).cloned().unwrap_or_default(),
        vault: listed.vault,
        id: listed.item,
        title: listed.title,
        detail: listed.detail,
        website: listed.website,
        symbol: item_types::symbol(&listed.category),
        category: listed.category,
    }
}

pub(crate) fn remember<T: PartialEq>(recent: &mut Vec<T>, used: T) {
    remember_up_to(recent, used, RECENT_ROWS);
}

pub(crate) fn remember_up_to<T: PartialEq>(recent: &mut Vec<T>, used: T, limit: usize) {
    recent.retain(|r| *r != used);
    recent.insert(0, used);
    recent.truncate(limit);
}

pub fn keychain_message(code: i32) -> String {
    match code {
        -25293 => msg("touchIdNotRecognized"),
        -25308 => msg("keychainMacLocked"),
        -34018 => msg("keychainNotSigned"),
        status => msg_with("keychainRefusedStatus", &[("status", &status.to_string())]),
    }
}

pub fn crypto_message(e: Error) -> String {
    match e {
        Error::Keychain(code) => keychain_message(code),
        Error::Inconsistent => msg("serverKeysMismatch"),
        e => e.to_string(),
    }
}

pub fn message(e: &VaultError) -> String {
    match e {
        VaultError::Crypto(e) => crypto_message(*e),
        e => e.to_string(),
    }
}

fn account_locale(desktop: &Desktop, tenant: &str) -> Option<Option<String>> {
    #[derive(serde::Deserialize)]
    struct Out {
        locale: Option<String>,
    }
    let token = desktop.token(tenant).ok()?;
    let agent = openbase_desktop::agent().timeout(Duration::from_secs(20)).build();
    let res = agent.get(&format!("{}/api/me/locale", desktop.api().origin())).set("authorization", &format!("Bearer {token}")).call().ok()?;
    Some(res.into_json::<Out>().ok()?.locale)
}

fn sign_in_code(e: &SignInError) -> String {
    match e {
        SignInError::NoWorkspace => msg("signInNoWorkspace"),
        SignInError::TimedOut => msg("signInTimedOut"),
        SignInError::Browser(_) => msg("signInNoBrowser"),
        SignInError::Failed(_) => msg("signInFailed"),
    }
}

fn unavailable(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden | ApiError::NotFound => msg("vaultNotInstalled"),
        e => api_code(e),
    }
}

fn profile(backend: &dyn VaultBackend) -> Result<LockedProfile, String> {
    backend.get_profile().map_err(|e| api_code(&e))?.ok_or_else(|| msg("setUpInBrowser"))
}

struct Client(Arc<AppClient>);

impl Actions for Client {
    fn read(&self, name: &str, input: &Value) -> Result<Value, ApiError> {
        self.0.read(name, input)
    }

    fn action(&self, name: &str, input: &Value) -> Result<Value, ApiError> {
        self.0.action(name, input, None)
    }
}

struct Trash {
    rows: Vec<(String, Removed)>,
    vaults: Vec<crate::bridge::VaultRecoveryRow>,
    loading: bool,
}

struct ItemHistory {
    vault: String,
    item: String,
    versions: Vec<Version>,
    passwords: Option<OldPasswords>,
}

struct OldPasswords {
    slot: Slot,
    label: String,
    shown: BTreeSet<u32>,
}

impl ItemHistory {
    fn old_passwords(&self, slot: &Slot) -> Vec<(String, String)> {
        let values: Vec<(String, String)> = self
            .versions
            .iter()
            .filter_map(|v| Some((v.record.at.clone(), history::slot_value(v.peek.as_ref()?.contents.as_ref()?, slot))))
            .collect();
        history::old_passwords(&values)
    }
}

fn changed_password(newer: &Version, older: Option<&Version>) -> bool {
    let password = |v: &Version| v.peek.as_ref().and_then(|p| p.contents.as_ref()).map(|c| c.password.clone());
    older.is_some_and(|older| password(older) != password(newer))
}

struct Space {
    scope: Scope,
    name: String,
    client: Arc<AppClient>,
    backend: Arc<dyn VaultBackend>,
    vaults: Vaults<Local>,
    session: Option<Session>,
    state: LockState,
    quick: bool,
    mac_password: bool,
    due: Option<PasswordDue>,
    problem: Option<String>,
    syncing: bool,
    outcomes: BTreeMap<String, Result<Access, VaultError>>,
    owners: BTreeMap<String, String>,
    selected: Option<String>,
    collection: Option<ItemScope>,
    query: String,
    item: Option<ItemView>,
    shown: Vec<Field>,
    totp: Vec<(Option<(u32, u32)>, Totp)>,
    editor: Option<EditorView>,
    creation_attempts: BTreeMap<String, String>,
    admin: Admin,
    importer: Importer,
    bulk: Bulk,
    trash: Option<Trash>,
    history: Option<ItemHistory>,
    outbox: Option<Outbox>,
    unsynced: Vec<Unsynced>,
}

impl Space {
    fn export(&mut self, password: &str, format: ExportFormat) -> Result<Exported, String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        if session.locked() {
            return Err(crypto_message(Error::Locked));
        }
        let kept = self.vaults.store.profiles().ok().and_then(|all| all.into_iter().find(|p| p.scope == self.scope)).map(|p| p.profile);
        let profile = match kept {
            Some(profile) => profile,
            None => profile(self.backend.as_ref())?,
        };
        let wrong = || msg("wrongMasterPassword");
        let identity = Identity::unlock(&profile, &self.scope.person, password.as_bytes()).map_err(|_| wrong())?;
        if identity.public_key() != session.identity().map_err(crypto_message)?.public_key() {
            return Err(wrong());
        }
        drop(identity);
        session.touch().map_err(crypto_message)?;
        let mut left_out = 0u32;
        let mut vaults: Vec<ExportVault> = self
            .vaults
            .open
            .iter()
            .map(|(id, opened)| ExportVault {
                id,
                name: &opened.name,
                personal: opened.held.vault.kind == "personal",
                items: opened
                    .entries
                    .iter()
                    .filter_map(|(item, entry)| match entry {
                        Entry::Item(record, contents) => {
                            Some(ExportItem { id: item, contents, created: record.created_at.as_deref(), updated: record.updated_at.as_deref() })
                        }
                        Entry::Unsupported(..) | Entry::Damaged(_) => {
                            left_out += 1;
                            None
                        }
                    })
                    .collect(),
            })
            .collect();
        vaults.sort_by(|a, b| b.personal.cmp(&a.personal).then_with(|| a.name.cmp(b.name)));
        let all = vaults.iter().flat_map(|v| &v.items);
        let (bytes, items) = match format {
            ExportFormat::OnePux => (export_onepux(&self.name, &vaults, now()), all.count()),
            ExportFormat::Csv => (export_csv(&vaults), all.filter(|i| csv_exportable(i.contents)).count()),
        };
        Ok(Exported { bytes, items: u32::try_from(items).unwrap_or(u32::MAX), left_out })
    }

    fn ssh_keys(&mut self, config: Option<&str>) -> SshAgentKeys {
        let entries = match config.map(ssh_config::parse).transpose() {
            Ok(entries) => entries,
            Err(problem) => return SshAgentKeys { items: Vec::new(), problem: Some(problem) },
        };
        let Some(session) = self.session.as_mut() else { return SshAgentKeys::default() };
        let me = &self.scope.person;
        let personal: Vec<String> =
            self.vaults.open.iter().filter(|(_, o)| passkeys::personal(&o.held.vault, me)).map(|(id, _)| id.clone()).collect();
        let names: BTreeMap<String, String> = self.vaults.vaults(session).into_iter().map(|v| (v.id, v.name)).collect();
        let mut keys: Vec<SshAgentItem> = self
            .vaults
            .logins(session)
            .into_iter()
            .filter(|(listed, contents)| contents.item_type == item_types::SSH_KEY && (entries.is_some() || personal.contains(&listed.vault)))
            .filter_map(|(listed, contents)| {
                let private_key = item_types::value(contents, "private_key")?;
                SshKey::parse(private_key, None).ok()?;
                Some(SshAgentItem {
                    vault: listed.vault,
                    item: listed.item,
                    key: SshAgentKey { private_key: private_key.into(), comment: listed.title.clone() },
                    title: listed.title,
                })
            })
            .collect();
        keys.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()).then_with(|| a.item.cmp(&b.item)));
        let items = match entries {
            Some(entries) => ssh_config::order(&entries, (&self.scope.workspace, &self.name), keys, |k| ssh_config::Candidate {
                item: k.item.clone(),
                title: k.title.clone(),
                vault: k.vault.clone(),
                vault_name: names.get(&k.vault).cloned().unwrap_or_default(),
            }),
            None => keys,
        };
        SshAgentKeys { items, problem: None }
    }

    fn resolve_secret(&mut self, reference: &str) -> Result<Zeroizing<String>, SecretRefError> {
        let session = self.session.as_mut().ok_or(SecretRefError::Locked)?;
        if session.locked() {
            return Err(SecretRefError::Locked);
        }
        let views = self.vaults.vaults(session);
        let logins = self.vaults.logins(session);
        secret_ref::resolve(reference, &secret_ref::gather(&views, &logins), now())
    }

    fn items(&mut self, item: Option<&str>, vault: Option<&str>) -> Result<Zeroizing<String>, SecretRefError> {
        let session = self.session.as_mut().ok_or(SecretRefError::Locked)?;
        if session.locked() {
            return Err(SecretRefError::Locked);
        }
        let views = self.vaults.vaults(session);
        let logins = self.vaults.logins(session);
        let vaults = secret_ref::gather(&views, &logins);
        match item {
            Some(item) => secret_ref::item(&vaults, item, vault, now()),
            None => secret_ref::items(&vaults, vault).map(|all| Zeroizing::new(all.to_string())),
        }
    }

    fn cli_write(&mut self, request: &str) -> Result<Zeroizing<String>, SecretRefError> {
        let request: WriteRequest =
            serde_json::from_str(request).map_err(|_| SecretRefError::Invalid { message: "Vault did not understand that request".into() })?;
        let mut assignments = Vec::new();
        if let Some(url) = &request.url {
            assignments.push(cli_edit::assignment("url", url));
        }
        for text in &request.assignments {
            assignments.push(cli_edit::parse_assignment(text)?);
        }
        if let Some(spec) = &request.generate {
            if assignments.iter().any(cli_edit::sets_password) {
                return Err(SecretRefError::Invalid { message: "set the password or generate one, not both".into() });
            }
            assignments.push(cli_edit::assignment("password", &cli_edit::generated(spec)?));
        }
        let session = self.session.as_mut().ok_or(SecretRefError::Locked)?;
        if session.locked() {
            return Err(SecretRefError::Locked);
        }
        if request.op == "create_vault" {
            let name = request.name.as_deref().unwrap_or_default();
            if name.trim().is_empty() {
                return Err(SecretRefError::Invalid { message: "a vault needs a name".into() });
            }
            let id = self.vaults.create_named(session, name).map_err(|e| cli_edit::failed(&e))?;
            self.shown.clear();
            return Ok(Zeroizing::new(json!({ "id": id, "name": name.trim() }).to_string()));
        }
        let creating = request.op == "create";
        let (vault, item, title) = {
            let views = self.vaults.vaults(session);
            let logins = self.vaults.logins(session);
            let vaults = secret_ref::gather(&views, &logins);
            if creating {
                let wanted = request.vault.as_deref().ok_or_else(|| SecretRefError::Invalid { message: "name the vault to create in".into() })?;
                (secret_ref::vault_id(&vaults, wanted)?, String::new(), String::new())
            } else {
                let wanted = request.item.as_deref().ok_or_else(|| SecretRefError::Invalid { message: "name the item".into() })?;
                secret_ref::locate(&vaults, wanted, request.vault.as_deref())?
            }
        };
        if request.op == "delete" {
            self.vaults.delete(session, &vault, &item).map_err(|e| cli_edit::failed(&e))?;
            self.shown.clear();
            let deleted = json!({ "id": item, "title": title, "vault": vault });
            return Ok(Zeroizing::new(deleted.to_string()));
        }
        let mut contents = if creating {
            let category = request.category.as_deref().unwrap_or(item_types::LOGIN);
            cli_edit::category(category)?
        } else {
            self.vaults.contents(&vault, &item).map_err(|e| cli_edit::failed(&e))?
        };
        if let Some(title) = &request.title {
            contents.title = title.trim().to_string();
        }
        if let Some(tags) = &request.tags {
            contents.tags = tags.iter().map(|tag| tag.trim().to_string()).filter(|tag| !tag.is_empty()).collect();
        }
        if let Some(favorite) = request.favorite {
            contents.favorite = favorite;
        }
        cli_edit::apply(&mut contents, &assignments)?;
        if contents.title.trim().is_empty() {
            return Err(SecretRefError::Invalid { message: "an item needs a title".into() });
        }
        let saved = if creating {
            self.vaults.create(session, &vault, contents)
        } else {
            self.vaults.edit(session, &vault, &item, move |old| *old = contents)
        }
        .map_err(|e| cli_edit::failed(&e))?;
        self.shown.clear();
        let views = self.vaults.vaults(session);
        let logins = self.vaults.logins(session);
        secret_ref::item(&secret_ref::gather(&views, &logins), &saved, Some(&vault), now())
    }

    fn secret_reference(&mut self, vault: &str, item: &str, field: Field) -> Option<String> {
        let session = self.session.as_mut()?;
        let views = self.vaults.vaults(session);
        let logins = self.vaults.logins(session);
        secret_ref::reference(&secret_ref::gather(&views, &logins), vault, item, field)
    }

    fn owner(&self, id: &str) -> String {
        self.owners.get(id).cloned().unwrap_or_else(|| id.to_string())
    }

    fn status(&self, outcome: &Result<Access, VaultError>) -> VaultStatus {
        match outcome {
            Ok(Access::Opened) => VaultStatus::Open,
            Ok(Access::NeedsVerification { owner, fingerprint }) => {
                VaultStatus::NeedsVerification { owner: self.owner(owner), fingerprint: fingerprint.clone() }
            }
            Ok(Access::KeyChanged { owner, pinned, current }) => {
                VaultStatus::KeyChanged { owner: self.owner(owner), pinned: pinned.clone(), current: current.clone() }
            }
            Err(e) => VaultStatus::Failed { message: message(e) },
        }
    }

    fn row(&self, id: &str, outcome: &Result<Access, VaultError>) -> VaultRow {
        let name = match outcome {
            Ok(Access::NeedsVerification { owner, .. } | Access::KeyChanged { owner, .. }) => msg_with("sharedBy", &[("owner", &self.owner(owner))]),
            _ => msg("vaultNotOpened"),
        };
        VaultRow {
            id: id.into(),
            name,
            picture: None,
            can_relabel: false,
            can_delete: false,
            version: 0,
            status: self.status(outcome),
            editable: false,
            rotating: false,
        }
    }

    fn record(&mut self, report: Report) {
        self.outcomes = report.into_iter().filter(|(_, outcome)| !matches!(outcome, Ok(Access::Opened) | Err(VaultError::NoAccess(_)))).collect();
        let unknown: Vec<String> = self
            .outcomes
            .values()
            .filter_map(|outcome| match outcome {
                Ok(Access::NeedsVerification { owner, .. } | Access::KeyChanged { owner, .. }) => Some(owner.clone()),
                _ => None,
            })
            .filter(|owner| !self.owners.contains_key(owner))
            .collect();
        self.learn(unknown);
    }

    fn learn(&mut self, people: Vec<String>) {
        let unknown: Vec<String> =
            people.into_iter().filter(|p| *p != self.scope.person && !self.owners.contains_key(p)).collect::<BTreeSet<_>>().into_iter().collect();
        if unknown.is_empty() {
            return;
        }
        if let Ok(people) = self.client.people(&unknown, None, u32::try_from(unknown.len()).unwrap_or(u32::MAX)) {
            self.owners.extend(people.into_iter().filter(|p| !p.name.is_empty()).map(|p| (p.id, p.name)));
        }
    }

    fn who(&self, person: Option<&str>) -> String {
        match person {
            Some(p) if p == self.scope.person => msg("you"),
            Some(p) => self.owners.get(p).cloned().unwrap_or_else(|| msg("someoneElse")),
            None => msg("someone"),
        }
    }

    fn show_deleted(&mut self) -> Result<(), String> {
        self.item = None;
        self.totp.clear();
        self.shown.clear();
        let Some(session) = self.session.as_mut() else { return Ok(()) };
        let mut rows = Vec::new();
        let mut problem = None;
        for vault in self.vaults.vaults(session) {
            match self.vaults.deleted(session, &vault.id) {
                Ok(removed) => rows.extend(removed.into_iter().map(|r| (vault.id.clone(), r))),
                Err(e) => problem = Some(message(&e)),
            }
        }
        rows.sort_by(|a, b| b.1.deleted_at.cmp(&a.1.deleted_at));
        let vaults = match self.vaults.vault_recovery(session) {
            Ok(vaults) => vaults,
            Err(error) => {
                problem = Some(message(&error));
                Vec::new()
            }
        };
        self.learn(rows.iter().filter_map(|(_, r)| r.deleted_by.clone()).collect());
        self.trash = Some(Trash { rows, vaults, loading: false });
        problem.map_or(Ok(()), Err)
    }

    fn restore_deleted(&mut self, vault: &str, item: &str) -> Result<String, String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let removed = self
            .trash
            .as_ref()
            .and_then(|trash| trash.rows.iter().find(|(v, r)| v == vault && r.record.id == item))
            .map(|(_, r)| r.clone())
            .ok_or_else(|| msg("notInRecentlyDeleted"))?;
        match self.vaults.restore(session, vault, &removed.record) {
            Ok(_) => {
                if let Some(trash) = self.trash.as_mut() {
                    trash.rows.retain(|(v, r)| v != vault || r.record.id != item);
                }
                Ok(removed.peek.title)
            }
            Err(e) => {
                let _ = self.show_deleted();
                Err(message(&e))
            }
        }
    }

    fn trash_view(&mut self) -> Option<TrashView> {
        let session = self.session.as_mut()?;
        let views = self.vaults.vaults(session);
        let trash = self.trash.as_ref()?;
        let rows = trash
            .rows
            .iter()
            .map(|(vault, r)| {
                let view = views.iter().find(|v| &v.id == vault);
                let detail = r.peek.contents.as_ref().map(|c| if c.username.is_empty() { c.url.clone() } else { c.username.clone() });
                DeletedRow {
                    vault: vault.clone(),
                    vault_name: view.map(|v| v.name.clone()).unwrap_or_default(),
                    id: r.record.id.clone(),
                    title: r.peek.title.clone(),
                    detail: detail.unwrap_or_default(),
                    deleted_at: r.deleted_at.clone(),
                    deleted_by: self.who(r.deleted_by.as_deref()),
                    restorable: view.is_some_and(|v| v.editable),
                }
            })
            .collect();
        Some(TrashView { rows, vaults: trash.vaults.clone(), loading: trash.loading })
    }

    fn open_history(&mut self, vault: String, item: String) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let versions = self.vaults.versions(session, &vault, &item).map_err(|e| message(&e))?;
        self.learn(versions.iter().filter_map(|v| v.record.actor.clone()).collect());
        self.history = Some(ItemHistory { vault, item, versions, passwords: None });
        Ok(())
    }

    fn open_passwords(&mut self, vault: String, item: String, field: Field) -> Result<(), String> {
        self.open_history(vault, item)?;
        let history = self.history.as_mut().ok_or_else(|| msg("historyClosed"))?;
        let current = history.versions.first().and_then(|v| v.peek.as_ref()?.contents.as_ref()).ok_or_else(|| msg("versionNotOpened"))?;
        let slot = history::slot(current, field).ok_or_else(|| msg("versionNotOpened"))?;
        let label = match &slot {
            Slot::Password => String::new(),
            Slot::Named { label, .. } => label.clone(),
        };
        history.passwords = Some(OldPasswords { slot, label, shown: BTreeSet::new() });
        Ok(())
    }

    fn reveal_old(&mut self, index: u32, shown: bool) {
        if let Some(passwords) = self.history.as_mut().and_then(|h| h.passwords.as_mut()) {
            if shown {
                passwords.shown.insert(index);
            } else {
                passwords.shown.remove(&index);
            }
        }
    }

    fn old_password(&self, index: u32) -> Result<Zeroizing<String>, String> {
        let history = self.history.as_ref().ok_or_else(|| msg("historyClosed"))?;
        let passwords = history.passwords.as_ref().ok_or_else(|| msg("historyClosed"))?;
        history
            .old_passwords(&passwords.slot)
            .into_iter()
            .nth(index as usize)
            .map(|(_, value)| Zeroizing::new(value))
            .ok_or_else(|| msg("versionNotListed"))
    }

    fn restore_version(&mut self, version: u64) -> Result<(), String> {
        let history = self.history.as_ref().ok_or_else(|| msg("historyClosed"))?;
        let (vault, item) = (history.vault.clone(), history.item.clone());
        let record =
            history.versions.iter().find(|v| v.record.version == version).map(|v| v.record.clone()).ok_or_else(|| msg("versionNotListed"))?;
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let restored = self.vaults.restore_version(session, &vault, &item, &record).map_err(|e| message(&e));
        self.reopen();
        let reopened = self.open_history(vault, item);
        restored.and(reopened)
    }

    fn version_password(&self, version: u64) -> Result<Zeroizing<String>, String> {
        let contents = self
            .history
            .as_ref()
            .and_then(|h| h.versions.iter().find(|v| v.record.version == version))
            .and_then(|v| v.peek.as_ref()?.contents.as_ref())
            .ok_or_else(|| msg("versionNotOpened"))?;
        if contents.password.is_empty() {
            return Err(msg("versionNoPassword"));
        }
        Ok(Zeroizing::new(contents.password.clone()))
    }

    fn history_view(&mut self) -> Option<HistoryView> {
        let session = self.session.as_mut()?;
        let views = self.vaults.vaults(session);
        let history = self.history.as_ref()?;
        let readable: Vec<&Version> = history.versions.iter().filter(|v| v.peek.is_some()).collect();
        let versions = readable
            .iter()
            .enumerate()
            .filter_map(|(n, v)| {
                let peek = v.peek.as_ref()?;
                let contents = peek.contents.as_ref();
                Some(VersionRow {
                    version: v.record.version,
                    at: v.record.at.clone(),
                    author: self.who(v.record.actor.as_deref()),
                    current: history.versions.first().is_some_and(|first| first.record.version == v.record.version),
                    title: peek.title.clone(),
                    username: contents.map(|c| c.username.clone()).unwrap_or_default(),
                    website: contents.map(|c| c.url.clone()).unwrap_or_default(),
                    has_password: contents.is_some_and(|c| !c.password.is_empty()),
                    password_changed: changed_password(v, readable.get(n + 1).copied()),
                    notes: contents.map(|c| c.notes.clone()).unwrap_or_default(),
                })
            })
            .collect();
        Some(HistoryView {
            vault: history.vault.clone(),
            item: history.item.clone(),
            title: history.versions.first().and_then(|v| v.peek.as_ref()).map(|p| p.title.clone()).unwrap_or_default(),
            versions,
            unreadable: u32::try_from(history.versions.len() - readable.len()).unwrap_or(u32::MAX),
            editable: views.iter().any(|v| v.id == history.vault && v.editable),
            passwords: history.passwords.as_ref().map(|p| PasswordHistoryView {
                label: p.label.clone(),
                entries: history
                    .old_passwords(&p.slot)
                    .into_iter()
                    .zip(0u32..)
                    .map(|((replaced, value), index)| OldPassword { index, replaced, value: p.shown.contains(&index).then_some(value) })
                    .collect(),
            }),
        })
    }

    fn unlock(&mut self, password: &str, binding: Option<&str>, idle: Duration, clock: Arc<dyn Clock>) -> Result<Session, String> {
        let profile = profile(self.backend.as_ref())?;
        let identity = Identity::unlock(&profile, &self.scope.person, password.as_bytes()).map_err(|e| match e {
            Error::Crypto => msg("wrongMasterPassword"),
            e => crypto_message(e),
        })?;
        self.vaults.device.check_sign_in(&self.scope, binding).map_err(crypto_message)?;
        let mut session = Session::new(identity, idle, Arc::clone(&clock)).map_err(crypto_message)?;
        if let Some(binding) = binding.filter(|_| self.vaults.device.quick_unlock_enabled(&self.scope).unwrap_or(false)) {
            let _ = self.vaults.device.enable_quick_unlock(&self.scope, &mut session, &profile, binding);
        }
        self.refresh_unlock(clock.as_ref());
        let _ = self.vaults.store.keep_profile(&self.scope, &self.name, &profile);
        Ok(session)
    }

    fn refresh_unlock(&mut self, clock: &dyn Clock) {
        let device = &self.vaults.device;
        self.quick = device.quick_unlock_enabled(&self.scope).unwrap_or(false);
        self.mac_password = device.mac_password(&self.scope).unwrap_or(false);
        self.due = device.due(&self.scope, clock).unwrap_or(Some(Due::Expired)).map(|due| match due {
            Due::Restarted => PasswordDue::Restarted,
            Due::Expired => PasswordDue::Expired,
        });
    }

    fn quick_unlock(&mut self, binding: Option<&str>, idle: Duration, clock: Arc<dyn Clock>) -> Result<Session, Option<String>> {
        let binding = binding.ok_or_else(|| Some(api_code(&ApiError::Unauthorized)))?;
        let profile = profile(self.backend.as_ref()).map_err(Some)?;
        let outcome = self.vaults.device.quick_unlock(&self.scope, &profile, binding, idle, Arc::clone(&clock));
        self.refresh_unlock(clock.as_ref());
        let session = outcome.map_err(|e| match e {
            Error::Keychain(CANCELLED) => None,
            e => Some(crypto_message(e)),
        })?;
        let _ = self.vaults.store.keep_profile(&self.scope, &self.name, &profile);
        Ok(session)
    }

    fn set_quick_unlock(&mut self, enabled: bool, binding: Option<&str>, clock: &dyn Clock) -> Result<(), String> {
        let changed = self.change_unlock(enabled, None, binding);
        self.refresh_unlock(clock);
        changed
    }

    fn set_mac_password(&mut self, on: bool, binding: Option<&str>, clock: &dyn Clock) -> Result<(), String> {
        let changed = self.change_unlock(true, Some(on), binding);
        self.refresh_unlock(clock);
        changed
    }

    fn change_unlock(&mut self, enabled: bool, mac_password: Option<bool>, binding: Option<&str>) -> Result<(), String> {
        if !enabled {
            return self.vaults.device.forget_unlock(&self.scope).map_err(crypto_message);
        }
        let binding = binding.ok_or_else(|| api_code(&ApiError::Unauthorized))?;
        let profile = profile(self.backend.as_ref())?;
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let device = &self.vaults.device;
        match mac_password {
            Some(on) => device.set_mac_password(&self.scope, session, &profile, binding, on),
            None => device.enable_quick_unlock(&self.scope, session, &profile, binding),
        }
        .map_err(crypto_message)
    }

    fn cached(&mut self) {
        let Some(session) = self.session.as_mut() else { return };
        match self.vaults.cached(session) {
            Ok(report) => self.record(report),
            Err(e) => self.problem = Some(message(&e)),
        }
    }

    fn sync(&mut self) -> Result<(), String> {
        let Some(session) = self.session.as_mut() else { return Ok(()) };
        let report = self.vaults.sync(session).map_err(|e| message(&e))?;
        self.record(report);
        self.reopen();
        Ok(())
    }

    fn touch(&mut self) {
        if let Some(session) = self.session.as_mut() {
            let _ = session.touch();
        }
    }

    fn open_item(&mut self, vault: String, item: String) {
        self.item = None;
        self.totp.clear();
        let Some(session) = self.session.as_mut() else { return };
        let Some((listed, contents)) = self.vaults.item(session, &vault, &item) else { return };
        let access = self.vaults.vaults(session).into_iter().find(|v| v.id == vault);
        self.totp = contents.as_ref().map(codes).unwrap_or_default();
        let mut view = item_view(listed, contents.as_ref(), &self.shown, access.as_ref());
        link_sign_ins(&mut view, &self.vaults.items(session, &vault));
        self.item = Some(view);
    }

    fn reopen(&mut self) {
        if let Some(item) = self.item.take() {
            self.open_item(item.vault, item.id);
        }
    }

    fn copy(&mut self, vault: &str, item: &str, field: Field) -> Result<Zeroizing<String>, String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let (secret, empty) = match field {
            Field::Username => (Secret::Username, msg("noUsername")),
            Field::Password => (Secret::Password, msg("noPassword")),
            Field::Totp => (Secret::Totp, msg("noOneTimePassword")),
            Field::Concealed { section, field } => (Secret::Field { section: section as usize, field: field as usize }, msg("emptyField")),
        };
        let value = self.vaults.copy(session, vault, item, secret).map_err(|e| message(&e))?;
        if value.is_empty() {
            return Err(empty);
        }
        let otp = match field {
            Field::Concealed { section, field } => self.vaults.field_kind(vault, item, section as usize, field as usize) == "otp",
            _ => field == Field::Totp,
        };
        if !otp {
            return Ok(value);
        }
        let code = totp::parse(&value).and_then(|t| t.code(now())).ok_or_else(|| msg("otpSecretUnsupported"))?;
        Ok(Zeroizing::new(code.0))
    }

    fn vault_rows(&mut self) -> Vec<VaultRow> {
        let Some(session) = self.session.as_mut() else { return Vec::new() };
        let mut rows: Vec<VaultRow> = self
            .vaults
            .vaults(session)
            .into_iter()
            .map(|v| VaultRow {
                id: v.id,
                name: v.name,
                picture: Some(PictureView { color: v.avatar.color, icon: v.avatar.icon }),
                can_relabel: v.owner && !v.rotating,
                can_delete: v.owner && v.shared && !v.rotating,
                version: v.version,
                status: VaultStatus::Open,
                editable: v.editable,
                rotating: v.rotating,
            })
            .collect();
        rows.sort_by_key(|row| row.name.to_lowercase());
        rows
    }

    fn adds_to(&self, rows: &[VaultRow]) -> Option<String> {
        match &self.collection {
            Some(_) => rows.iter().find(|row| row.editable).map(|row| row.id.clone()),
            None => self.selected.clone().filter(|selected| rows.iter().any(|row| &row.id == selected && row.editable)),
        }
    }

    fn edit(&mut self, target: Option<(String, String)>) {
        self.edit_with(target, blank());
    }

    fn edit_with(&mut self, target: Option<(String, String)>, template: Contents) {
        let (vault, item, contents) = match target {
            Some((vault, item)) => match self.session.as_mut().and_then(|session| self.vaults.item(session, &vault, &item)) {
                Some((listed, Some(contents))) if listed.editable => (vault, Some(item), contents),
                _ => return,
            },
            None => {
                let rows = self.vault_rows();
                match self.adds_to(&rows) {
                    Some(vault) => {
                        // A collection does not identify a destination when several vaults are writable.
                        let vault = if self.collection.is_some() && rows.iter().filter(|row| row.editable).take(2).count() > 1 {
                            String::new()
                        } else {
                            vault
                        };
                        (vault, None, template)
                    }
                    None => return,
                }
            }
        };
        let sign_in = self.session.as_mut().map(|session| sign_in_choices(&self.vaults.items(session, &vault), item.as_deref())).unwrap_or_default();
        let base_revision = item.as_ref().and_then(|id| self.vaults.edit_revision(&vault, id));
        self.creation_attempts.clear();
        self.editor = Some(EditorView { vault, item, draft: draft(&contents), sign_in, base_revision, conflict: None, saving: false, problem: None });
    }

    fn choose_item_vault(&mut self, vault: String) {
        let Some(editor) = self.editor.as_mut().filter(|editor| editor.item.is_none() && !editor.saving) else { return };
        let Some(session) = self.session.as_mut() else { return };
        match self.vaults.writable(&vault) {
            Ok(()) => {
                editor.sign_in = sign_in_choices(&self.vaults.items(session, &vault), None);
                editor.vault = vault;
                editor.problem = None;
            }
            Err(error) => {
                // Never fall back to the previous vault if a selection is no longer available.
                editor.vault.clear();
                editor.sign_in.clear();
                editor.problem = Some(message(&error));
            }
        }
    }

    fn save(&mut self, draft: Draft, confirmed_revision: Option<u64>) {
        let Some(mut editor) = self.editor.clone() else { return };
        let Some(session) = self.session.as_mut() else { return };
        let result = if draft.title.trim().is_empty() {
            Err(VaultError::Refused(msg("itemTitleNeeded")))
        } else {
            match &editor.item {
                Some(item) => {
                    let revision = confirmed_revision.or(editor.base_revision);
                    match self.vaults.edit_revision(&editor.vault, item) {
                        Some(current) if Some(current) == revision => {
                            self.vaults.edit(session, &editor.vault, item, |contents| apply(draft, contents))
                        }
                        Some(_) => Err(VaultError::Conflict),
                        None => Err(VaultError::NotFound),
                    }
                }
                None if editor.vault.is_empty() => Err(VaultError::Refused(msg("editor.chooseVault"))),
                None => {
                    let mut contents = blank();
                    apply(draft, &mut contents);
                    match self.vaults.create_from_editor(session, &editor.vault, &mut self.creation_attempts, contents) {
                        Ok(Creation::Saved(id)) => Ok(id),
                        Ok(Creation::Changed(id)) => {
                            // If the draft changed after the timeout, review the
                            // existing item instead of losing edits or adding a copy.
                            editor.item = Some(id);
                            Err(VaultError::Conflict)
                        }
                        Err(error) => Err(error),
                    }
                }
            }
        };
        match result {
            Ok(id) => {
                self.editor = None;
                self.creation_attempts.clear();
                self.shown.clear();
                self.open_item(editor.vault, id);
            }
            Err(error) => {
                let latest = if error == VaultError::Conflict {
                    editor.item.as_ref().and_then(|item| {
                        let revision = self.vaults.edit_revision(&editor.vault, item)?;
                        let (listed, contents) = self.vaults.item(session, &editor.vault, item)?;
                        if !listed.editable {
                            return None;
                        }
                        Some(EditConflict { revision, current: self::draft(&contents?) })
                    })
                } else {
                    None
                };
                if let Some(current) = self.editor.as_mut() {
                    current.saving = false;
                    if let Some(latest) = latest {
                        current.item = editor.item;
                        current.conflict = Some(latest);
                        current.problem = None;
                    } else {
                        current.problem = Some(message(&error));
                    }
                }
                self.reopen();
            }
        }
    }

    fn favorite(&mut self, vault: &str, item: &str, favorite: bool) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let saved = self.vaults.edit(session, vault, item, |contents| contents.favorite = favorite).map_err(|e| message(&e));
        self.reopen();
        saved.map(|_| ())
    }

    fn ignore_alerts(&mut self, vault: &str, item: &str, alerts: &[String], ignore: bool) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let saved = self
            .vaults
            .edit(session, vault, item, |contents| {
                let ignored = &mut contents.ignored_alerts;
                if ignore {
                    ignored.extend(alerts.iter().filter(|alert| !alert.is_empty()).cloned());
                } else {
                    ignored.retain(|alert| !alerts.contains(alert));
                }
                ignored.sort();
                ignored.dedup();
            })
            .map_err(|e| message(&e));
        self.reopen();
        saved.map(|_| ())
    }

    fn archive(&mut self, vault: &str, item: &str, archived: bool) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let saved = self.vaults.edit(session, vault, item, |contents| contents.archived = archived).map_err(|e| message(&e));
        if saved.is_ok() && self.item.as_ref().is_some_and(|open| open.vault == vault && open.id == item) {
            self.item = None;
            self.totp.clear();
        }
        self.reopen();
        saved.map(|_| ())
    }

    fn delete_passkey(&mut self, vault: &str, item: &str) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let saved = self.vaults.edit(session, vault, item, |contents| contents.passkey = None).map_err(|e| message(&e));
        self.reopen();
        saved.map(|_| ())
    }

    fn delete(&mut self, vault: &str, item: &str) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let deleted = self.vaults.delete(session, vault, item).map_err(|e| message(&e));
        if deleted.is_ok() {
            self.editor = None;
            self.item = None;
            self.totp.clear();
        }
        self.reopen();
        deleted
    }

    fn show_added(&mut self, vault: String, id: String) {
        if self.collection.is_none() {
            self.selected = Some(vault.clone());
        }
        self.editor = None;
        self.shown.clear();
        self.open_item(vault, id);
    }

    fn duplicate(&mut self, vault: &str, item: &str) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        match self.vaults.duplicate(session, vault, item) {
            Ok(id) => {
                self.show_added(vault.into(), id);
                Ok(())
            }
            Err(e) => {
                self.reopen();
                Err(message(&e))
            }
        }
    }

    fn transfer(&mut self, from: &str, item: &str, to: &str, keep: bool) -> Result<String, String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let names: BTreeMap<String, String> = self.vaults.vaults(session).into_iter().map(|v| (v.id, v.name)).collect();
        let name = |id: &str| names.get(id).cloned().unwrap_or_default();
        let outcome = if keep {
            self.vaults.copy_to(session, from, item, to).map(|id| (id, msg_with("copiedTo", &[("vault", &name(to))])))
        } else {
            self.vaults.move_to(session, from, item, to).map(|(id, deleted)| {
                let text = match deleted {
                    Ok(()) => msg_with("movedTo", &[("vault", &name(to))]),
                    Err(e) => msg_with("copiedNotRemoved", &[("to", &name(to)), ("from", &name(from)), ("reason", &message(&e))]),
                };
                (id, text)
            })
        };
        match outcome {
            Ok((id, text)) => {
                self.show_added(to.into(), id);
                Ok(text)
            }
            Err(e) => {
                self.reopen();
                Err(message(&e))
            }
        }
    }

    fn quick(&mut self, query: &str, workspace: &WorkspaceView) -> Vec<QuickRow> {
        let Some(session) = self.session.as_mut() else { return Vec::new() };
        let names: BTreeMap<String, String> = self.vaults.vaults(session).into_iter().map(|v| (v.id, v.name)).collect();
        self.vaults.search(session, query.trim()).into_iter().map(|l| quick_row(l, workspace, &names)).collect()
    }

    fn quick_recent(&mut self, vault: &str, item: &str, workspace: &WorkspaceView) -> Option<QuickRow> {
        let session = self.session.as_mut()?;
        let (listed, contents) = self.vaults.item(session, vault, item)?;
        contents.as_ref().filter(|c| !c.archived)?;
        let names: BTreeMap<String, String> = self.vaults.vaults(session).into_iter().map(|v| (v.id, v.name)).collect();
        Some(quick_row(listed, workspace, &names))
    }

    fn window_item(&mut self, vault: &str, item: &str, shown: &[Field]) -> Option<ItemView> {
        let session = self.session.as_mut()?;
        if session.locked() {
            return None;
        }
        let (listed, contents) = self.vaults.item(session, vault, item)?;
        let access = self.vaults.vaults(session).into_iter().find(|v| v.id == vault);
        let mut view = item_view(listed, contents.as_ref(), shown, access.as_ref());
        link_sign_ins(&mut view, &self.vaults.items(session, vault));
        stamp_codes(&mut view, &contents.as_ref().map(codes).unwrap_or_default());
        Some(view)
    }

    fn open_link(&mut self, vault: String, item: String) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        if self.vaults.item(session, &vault, &item).is_none() {
            return Err(msg("linkNotFound"));
        }
        self.selected = Some(vault.clone());
        self.collection = None;
        self.trash = None;
        self.shown.clear();
        self.open_item(vault, item);
        Ok(())
    }

    fn quick_item(&mut self, vault: &str, item: &str) -> Option<ItemView> {
        let session = self.session.as_mut()?;
        let (listed, contents) = self.vaults.item(session, vault, item)?;
        let access = self.vaults.vaults(session).into_iter().find(|v| v.id == vault);
        Some(item_view(listed, contents.as_ref(), &[], access.as_ref()))
    }

    fn identities(&mut self) -> Option<IdentitySet> {
        let session = self.session.as_mut()?;
        if session.locked() {
            return None;
        }
        let logins = self.vaults.logins(session);
        let found = matching::identities(&self.scope.workspace, logins.iter().map(|(l, c)| (l.vault.as_str(), l.item.as_str(), *c)));
        let mut passkeys = passkeys::identities(&self.scope.workspace, logins.iter().map(|(l, c)| (l.vault.as_str(), l.item.as_str(), *c)));
        for pending in self.unsynced.iter().filter_map(|u| u.identity.clone()) {
            if !passkeys.iter().any(|p| p.credential_id == pending.credential_id) {
                passkeys.push(pending);
            }
        }
        Some(IdentitySet {
            workspace: self.scope.workspace.clone(),
            identities: found
                .into_iter()
                .map(|i| CredentialIdentity {
                    host: i.host,
                    username: i.username,
                    record: i.record,
                    has_password: i.has_password,
                    has_one_time_code: i.has_one_time_code,
                })
                .collect(),
            passkeys,
        })
    }

    fn assess(&mut self, watch: &Watchtower, tenant: &str, today: i64, out: &mut Vec<Assessed>) {
        let Some(session) = self.session.as_mut() else { return };
        let names: BTreeMap<String, String> = self.vaults.vaults(session).into_iter().map(|v| (v.id, v.name)).collect();
        let exposed = self.vaults.exposed();
        out.extend(self.vaults.logins(session).into_iter().filter_map(|(listed, contents)| {
            let shared = exposed.contains(&(listed.vault.clone(), listed.item.clone()));
            let row = WatchRow {
                workspace: tenant.into(),
                vault_name: names.get(&listed.vault).cloned().unwrap_or_default(),
                vault: listed.vault,
                id: listed.item,
                title: listed.title,
                detail: listed.detail,
                website: listed.website,
                editable: listed.editable,
                ..WatchRow::default()
            };
            watch.assess(row, contents, shared, today)
        }));
    }

    fn confirm(&mut self, vault: &str) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        match self.vaults.confirm(session, vault) {
            Ok(Access::Opened) => {
                self.outcomes.remove(vault);
                self.selected = Some(vault.into());
                Ok(())
            }
            outcome => {
                self.outcomes.insert(vault.into(), outcome);
                Ok(())
            }
        }
    }

    fn manage(&mut self, act: Act) -> admin::Outcome {
        let Some(session) = self.session.as_mut() else {
            self.admin.stop();
            return admin::Outcome::default();
        };
        let mut cx = Context { vaults: &mut self.vaults, session, client: &self.client, names: &mut self.owners };
        let outcome = self.admin.run(act, &mut cx);
        if let Some(created) = &outcome.created {
            self.selected = Some(created.clone());
            self.item = None;
        }
        self.reopen();
        outcome
    }

    fn manage_view(&mut self) -> Option<ManageView> {
        let session = self.session.as_mut()?;
        self.admin.view(&mut Context { vaults: &mut self.vaults, session, client: &self.client, names: &mut self.owners })
    }

    fn import(&mut self, act: ImportAct) -> bool {
        let Some(session) = self.session.as_mut() else {
            self.importer.stop();
            return false;
        };
        let again = self.importer.run(act, &mut self.vaults, session);
        self.reopen();
        again
    }

    fn bulk(&mut self, act: BulkAct) -> bool {
        let Some(session) = self.session.as_mut() else {
            self.bulk.stop();
            return false;
        };
        let was_archived = self.item.as_ref().map(|item| item.archived);
        let again = self.bulk.run(act, &mut self.vaults, session);
        self.reopen();
        if self.item.as_ref().is_some_and(|item| Some(item.archived) != was_archived) {
            self.item = None;
            self.totp.clear();
        }
        again
    }

    fn import_view(&mut self) -> Option<ImportView> {
        let session = self.session.as_mut()?;
        self.importer.with_targets(&mut self.vaults, session)
    }

    fn lock(&mut self) {
        self.admin.stop();
        self.importer.stop();
        self.bulk.stop();
        self.trash = None;
        self.history = None;
        if let Some(mut session) = self.session.take() {
            session.lock();
        }
        self.vaults.lock();
        self.query.clear();
        self.outcomes.clear();
        self.item = None;
        self.shown.clear();
        self.totp.clear();
        self.editor = None;
        self.creation_attempts.clear();
        self.syncing = false;
        self.unsynced.clear();
        if matches!(self.state, LockState::Unlocked | LockState::Unlocking) {
            self.state = LockState::Locked;
        }
    }

    fn forget(&mut self) {
        self.lock();
        let _ = self.vaults.device.forget_unlock(&self.scope);
        let _ = self.vaults.store.sign_out(&self.scope);
        if let Some(outbox) = &self.outbox {
            outbox.clear(&self.scope);
        }
    }

    fn upload_outbox(&mut self) -> (bool, Option<String>) {
        let (Some(outbox), Some(session)) = (self.outbox.as_ref(), self.session.as_mut()) else { return (false, None) };
        if session.locked() {
            return (false, None);
        }
        let (uploaded, left) = passkeys::sync_outbox(outbox, &mut self.vaults, session, true);
        let changed = !uploaded.is_empty() || left.len() != self.unsynced.len();
        self.unsynced = left;
        let notice = uploaded
            .first()
            .map(|name| if uploaded.len() == 1 && !name.is_empty() { msg_with("passkeySavedTo", &[("vault", name)]) } else { msg("passkeysSynced") });
        if !uploaded.is_empty() {
            self.reopen();
        }
        (changed, notice)
    }

    fn save_unsynced(&mut self, id: &str, vault: &str) -> Result<(), String> {
        let (Some(outbox), Some(session)) = (self.outbox.as_ref(), self.session.as_mut()) else { return Err(crypto_message(Error::Locked)) };
        let saved = passkeys::save_elsewhere(outbox, &mut self.vaults, session, id, vault).map_err(|e| message(&e));
        let _ = self.upload_outbox();
        saved
    }

    fn discard_unsynced(&mut self, id: &str) {
        if let Some(outbox) = &self.outbox {
            let _ = outbox.remove(id);
        }
        let _ = self.upload_outbox();
    }

    fn tagged(&self, action: &BulkAction) -> Vec<ItemRef> {
        self.vaults.tagged(action)
    }

    fn view(&mut self, touch_id: bool, sort: ItemSort, opened: &[ItemRef], locale: Option<&str>) -> ScreenView {
        let mut view = screen(self.state.clone());
        view.touch_id = touch_id;
        view.quick_unlock = self.quick;
        view.mac_password = self.mac_password;
        view.password_due = self.due.filter(|_| self.quick);
        view.problem = self.problem.clone();
        view.syncing = self.syncing;
        view.query = self.query.clone();
        if self.session.is_none() {
            return view;
        }
        let collator = listing::title_collator(locale);
        let mut rows = self.vault_rows();
        rows.sort_by(|a, b| listing::compare_titles(collator.as_ref(), &a.name, &b.name).then_with(|| a.id.cmp(&b.id)));
        if !self.selected.as_ref().is_some_and(|selected| rows.iter().any(|row| &row.id == selected) || self.outcomes.contains_key(selected)) {
            self.selected = rows.first().map(|row| row.id.clone());
        }
        view.adds_to = self.adds_to(&rows);
        let names: BTreeMap<String, String> = rows.iter().map(|row| (row.id.clone(), row.name.clone())).collect();
        let query = search::parse(&self.query, &search::local_keywords());
        let showing = match &self.collection {
            _ if !query.is_empty() => Showing::Search(query, self.collection == Some(ItemScope::Archive)),
            Some(scope) => Showing::Scope(scope),
            None => Showing::Vault(self.selected.as_deref()),
        };
        if let Some(session) = self.session.as_mut() {
            if view.state == LockState::Unlocked {
                view.own_fingerprint = session.identity().ok().and_then(|identity| public_key_fingerprint(identity.public_key()).ok());
            }
            let entries = self.vaults.entries(session);
            let live = || entries.iter().filter_map(|(_, contents)| *contents).filter(|c| !c.archived);
            view.tags = crate::tags::tree(live());
            view.categories = item_types::categories(live());
            view.all_count = entries.iter().filter(|(_, contents)| !contents.is_some_and(|c| c.archived)).count().try_into().unwrap_or(u32::MAX);
            view.favorite_count = listing::favorites(live());
            view.passkey_count = listing::passkeys(live());
            view.archive_count = listing::archived(entries.iter().filter_map(|(_, contents)| *contents));
            view.recent = listing::recent(entries.clone(), &names, opened, RECENT_ROWS);
            view.items = listing::list(entries, &names, &showing, sort, opened, collator.as_ref());
        }
        // Pin only the sidebar's presentation, not the current selection or
        // the default destination for newly created items.
        if let Some(first) = rows.iter().position(|row| {
            self.vaults.open.get(&row.id).is_some_and(|opened| {
                let vault = &opened.held.vault;
                vault.kind == "personal" && vault.owner == self.scope.person
            })
        }) {
            rows[..=first].rotate_right(1);
        }
        rows.extend(self.outcomes.iter().map(|(id, outcome)| self.row(id, outcome)));
        view.vaults = rows;
        view.scope = self.collection.clone();
        view.selected = if self.collection.is_some() { None } else { self.selected.clone() };
        view.item = self.item.clone().map(|mut item| {
            stamp_codes(&mut item, &self.totp);
            item
        });
        view.editor = self.editor.clone();
        view.bulk = self.bulk.view();
        view.unsynced = self
            .unsynced
            .iter()
            .map(|u| UnsyncedPasskey {
                id: u.id.clone(),
                site: u.site.clone(),
                user_name: u.user_name.clone(),
                vault: u.vault.clone(),
                problem: u.problem.clone(),
            })
            .collect();
        view
    }
}

struct Core {
    shared: Arc<Shared>,
    inbox: Sender<Input>,
    listener: Option<Box<dyn Listener>>,
    config: Config,
    desktop: Arc<Desktop>,
    store: Option<PathBuf>,
    clock: Arc<dyn Clock>,
    idle: Duration,
    require: Option<Duration>,
    phase: Phase,
    current: Option<String>,
    unavailable: Option<String>,
    workspace_check: Option<(String, u64)>,
    workspace_check_serial: u64,
    workspace_retry_at: Duration,
    spaces: BTreeMap<String, Space>,
    quick: Option<String>,
    quick_selected: Option<(String, String, String)>,
    pending_revocations: BTreeSet<String>,
    next_sync: Duration,
    initial_sync: BTreeMap<String, (u64, bool)>,
    next_initial_sync: u64,
    windows: Vec<ItemWindow>,
    recent: Vec<(String, String, String)>,
    opened: Vec<(String, String, String)>,
    notify: bool,
    watch: Watchtower,
    watchtower: WatchtowerView,
    sort: ItemSort,
    locale: Option<String>,
}

pub fn spawn(config: Config, inbox: Sender<Input>, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("vault-engine".into()).spawn(move || {
        let mut core = Core::new(config, inbox, shared);
        core.boot();
        core.publish();
        core.run(&rx);
    });
}

fn recent_path(store: &std::path::Path) -> PathBuf {
    store.with_extension("recent.json")
}

fn opened_path(store: &std::path::Path) -> PathBuf {
    store.with_extension("opened.json")
}

pub(crate) fn load_recent(path: &std::path::Path) -> Vec<(String, String, String)> {
    load_list(path, RECENT_ROWS)
}

pub(crate) fn load_list(path: &std::path::Path, limit: usize) -> Vec<(String, String, String)> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    let mut recent: Vec<(String, String, String)> = serde_json::from_str(&text).unwrap_or_default();
    recent.truncate(limit);
    recent
}

pub(crate) fn save_recent(path: &std::path::Path, recent: &[(String, String, String)]) -> std::io::Result<()> {
    let text = serde_json::to_string(recent).map_err(std::io::Error::other)?;
    let partial = path.with_extension("recent.json.partial");
    std::fs::write(&partial, text)?;
    std::fs::rename(&partial, path)
}

fn store_path(data_dir: &str, origin: &str) -> Option<PathBuf> {
    if data_dir.is_empty() {
        return None;
    }
    let host: String = origin
        .split("://")
        .nth(1)
        .unwrap_or(origin)
        .split('/')
        .next()
        .unwrap_or_default()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' { c } else { '_' })
        .collect();
    Some(PathBuf::from(data_dir).join(format!("vault-{host}.sqlite")))
}

pub(crate) fn forget_device_workspaces(data_dir: &Path, device: &Device<impl DeviceStore>) -> bool {
    let mut complete = true;
    for path in crate::autofill::stores(data_dir) {
        if !path.symlink_metadata().is_ok_and(|info| info.is_file()) {
            complete = false;
            continue;
        }
        let Ok(mut store) = Store::open(&path) else {
            complete = false;
            continue;
        };
        match store.scopes() {
            Ok(scopes) => {
                let outbox = Outbox::beside(&path);
                for scope in scopes {
                    complete &= device.forget_unlock(&scope).is_ok();
                    outbox.clear(&scope);
                }
            }
            Err(_) => complete = false,
        }
        complete &= store.sign_out_all().is_ok();
    }
    complete
}

pub(crate) fn forget_revoked_workspace(path: &Path, device: &Device<impl DeviceStore>, workspace: &str) -> bool {
    let keys_removed = device.remove_workspace(workspace).is_ok();
    let data_removed = Store::open(path).is_ok_and(|mut store| {
        if let Ok(scopes) = store.scopes() {
            let outbox = Outbox::beside(path);
            for scope in scopes.into_iter().filter(|scope| scope.workspace == workspace) {
                outbox.clear(&scope);
            }
        }
        store.remove_workspace(workspace).is_ok()
    });
    keys_removed && data_removed
}

impl Core {
    fn new(config: Config, inbox: Sender<Input>, shared: Arc<Shared>) -> Core {
        let desktop = config.origin.as_deref().map_or_else(Desktop::load, Desktop::for_origin);
        Core::with(config, desktop, Arc::new(Pwned::new()), inbox, shared)
    }

    fn with(config: Config, desktop: Arc<Desktop>, ranges: Arc<dyn Ranges>, inbox: Sender<Input>, shared: Arc<Shared>) -> Core {
        let store = store_path(&config.data_dir, desktop.api().origin());
        let recent = store.as_deref().map(|path| load_recent(&recent_path(path))).unwrap_or_default();
        let opened = store.as_deref().map(|path| load_list(&opened_path(path), OPENED_ROWS)).unwrap_or_default();
        let answers = inbox.clone();
        let done = Arc::new(move |prefix, body| {
            let _ = answers.send(Input::Range(prefix, body));
        });
        Core {
            shared,
            inbox,
            listener: None,
            config,
            desktop,
            store,
            clock: Arc::new(MonotonicClock::default()),
            idle: DEFAULT_IDLE,
            require: DEFAULT_REQUIRE,
            phase: Phase::Starting,
            current: None,
            unavailable: None,
            workspace_check: None,
            workspace_check_serial: 0,
            workspace_retry_at: Duration::ZERO,
            spaces: BTreeMap::new(),
            quick: None,
            quick_selected: None,
            pending_revocations: BTreeSet::new(),
            next_sync: Duration::ZERO,
            initial_sync: BTreeMap::new(),
            next_initial_sync: 0,
            windows: Vec::new(),
            recent,
            opened,
            notify: false,
            watch: Watchtower::new(ranges, done),
            watchtower: WatchtowerView::default(),
            sort: ItemSort::default(),
            locale: None,
        }
    }

    fn run(&mut self, rx: &Receiver<Input>) {
        loop {
            match rx.recv_timeout(Duration::from_secs(1)) {
                Ok(Input::Quit) | Err(RecvTimeoutError::Disconnected) => break,
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
            }
            if self.shared.access_token().is_some() {
                self.tick();
                self.publish();
            }
        }
        for space in self.spaces.values_mut() {
            space.lock();
        }
    }

    fn boot(&mut self) {
        if self.desktop.signed_in() {
            self.signed_in();
        } else {
            self.phase = Phase::SignedOut;
        }
    }

    fn signed_in(&mut self) {
        self.phase = Phase::Ready;
        self.refresh_memberships();
        if let Some(workspace) = self.desktop.last_workspace() {
            self.show(&workspace.tenant_id);
        }
    }

    fn binding(&self, tenant: &str) -> Option<String> {
        self.desktop.token(tenant).ok()?;
        self.desktop.sign_in_id(tenant)
    }

    fn show(&mut self, tenant: &str) {
        if self.desktop.workspace(tenant).is_none() {
            return;
        }
        let changed = self.current.as_deref() != Some(tenant);
        self.desktop.set_last_workspace(tenant);
        self.current = Some(tenant.into());
        if changed {
            self.unavailable = None;
            self.workspace_check = None;
            if let Some(space) = self.spaces.get_mut(tenant) {
                space.query.clear();
            }
        }
        self.fetch_locale();
        self.retry_workspace(tenant);
    }

    fn retry_workspace(&mut self, tenant: &str) {
        if self.phase != Phase::Ready || self.current.as_deref() != Some(tenant) || self.workspace_check.is_some() {
            return;
        }
        let desktop = Arc::clone(&self.desktop);
        if desktop.workspace(tenant).is_none() {
            return;
        }
        let backend = match self.spaces.get(tenant) {
            Some(space) if space.state == LockState::NoProfile => Some(Arc::clone(&space.backend)),
            Some(_) => return,
            None => None,
        };
        let workspace = tenant.to_string();
        self.workspace_retry_at = self.clock.now() + WORKSPACE_RETRY_INTERVAL;
        self.workspace_check_serial += 1;
        let serial = self.workspace_check_serial;
        self.workspace_check = Some((workspace.clone(), serial));
        let inbox = self.inbox.clone();
        let worker = std::thread::Builder::new().name("vault-workspace-check".into()).spawn(move || {
            let result = if let Some(backend) = backend {
                backend.get_profile().map(|value| WorkspaceCheck::Profile(value.is_some())).map_err(|e| unavailable(&e))
            } else {
                Self::check_startup(desktop, &workspace)
            };
            let _ = inbox.send(Input::WorkspaceChecked(workspace, serial, result));
        });
        if worker.is_err() {
            self.workspace_check = None;
            self.unavailable = Some(msg("workspace.unavailable"));
        }
    }

    fn check_startup(desktop: Arc<Desktop>, tenant: &str) -> Result<WorkspaceCheck, String> {
        let client = Arc::new(AppClient::new(Arc::clone(&desktop), tenant, SLUG));
        let person = client.me().map_err(|e| unavailable(&e))?;
        let scope = Scope { workspace: tenant.into(), person };
        let backend: Arc<dyn VaultBackend> = Arc::new(Server::with(Client(Arc::clone(&client))));
        let has_profile = backend.get_profile().map_err(|e| unavailable(&e))?.is_some();
        let binding = desktop.token(tenant).ok().and_then(|_| desktop.sign_in_id(tenant));
        Ok(WorkspaceCheck::Startup { scope, client, backend, binding, has_profile })
    }

    fn workspace_checked(&mut self, tenant: &str, serial: u64, result: Result<WorkspaceCheck, String>) {
        if !self.workspace_check.as_ref().is_some_and(|(workspace, request)| workspace == tenant && *request == serial) {
            return;
        }
        self.workspace_check = None;
        if self.phase != Phase::Ready || self.current.as_deref() != Some(tenant) {
            return;
        }
        let Some(workspace) = self.desktop.workspace(tenant) else { return };
        match result {
            Ok(WorkspaceCheck::Profile(has_profile)) => {
                if let Some(space) = self.spaces.get_mut(tenant).filter(|space| space.state == LockState::NoProfile) {
                    self.unavailable = None;
                    if has_profile {
                        space.state = LockState::Locked;
                        space.refresh_unlock(self.clock.as_ref());
                    }
                }
            }
            Ok(WorkspaceCheck::Startup { scope, client, backend, binding, has_profile }) => {
                if !self.spaces.contains_key(tenant) {
                    match self.open_space(&workspace.name, scope, client, backend, binding, has_profile) {
                        Ok(space) => {
                            self.spaces.insert(tenant.into(), space);
                            self.unavailable = None;
                        }
                        Err(reason) => self.unavailable = Some(reason),
                    }
                }
            }
            Err(reason) => self.unavailable = Some(reason),
        }
    }

    fn open_space(
        &self,
        name: &str,
        scope: Scope,
        client: Arc<AppClient>,
        backend: Arc<dyn VaultBackend>,
        binding: Option<String>,
        has_profile: bool,
    ) -> Result<Space, String> {
        let store = match &self.store {
            Some(path) => Store::open(path).map_err(|e| message(&e.into()))?,
            None => Store::memory(),
        };
        let local = Local::new(
            self.config.access_group.as_deref(),
            &render("touchIdUnlockReason", "unlock your vaults in {workspace}", &[("workspace", name)]),
        );
        let mut vaults = Vaults::new(scope.clone(), Arc::clone(&backend), store, Device::new(local));
        vaults.device.require = self.require;
        vaults.device.check_sign_in(&scope, binding.as_deref()).map_err(crypto_message)?;
        let state = if has_profile { LockState::Locked } else { LockState::NoProfile };
        let mut space = Space {
            scope,
            name: name.into(),
            client,
            backend,
            vaults,
            session: None,
            state,
            quick: false,
            mac_password: false,
            due: None,
            problem: None,
            syncing: false,
            outcomes: BTreeMap::new(),
            owners: BTreeMap::new(),
            selected: None,
            collection: None,
            query: String::new(),
            item: None,
            shown: Vec::new(),
            totp: Vec::new(),
            editor: None,
            creation_attempts: BTreeMap::new(),
            admin: Admin::default(),
            importer: Importer::default(),
            bulk: Bulk::default(),
            trash: None,
            history: None,
            outbox: self.store.as_deref().map(Outbox::beside),
            unsynced: Vec::new(),
        };
        space.refresh_unlock(self.clock.as_ref());
        Ok(space)
    }

    fn ignore_alerts(&mut self, workspace: &str, vault: &str, item: &str, alerts: &[String], ignore: bool) {
        if let Some(Err(e)) = self.spaces.get_mut(workspace).map(|space| space.ignore_alerts(vault, item, alerts, ignore)) {
            self.say(e);
        }
    }

    fn space(&mut self) -> Option<&mut Space> {
        self.spaces.get_mut(self.current.as_deref()?)
    }

    fn handle(&mut self, input: Input) {
        if let Input::LockBarrier(generation) = input {
            if self.shared.views().access_generation == generation {
                self.command(Command::Lock);
                self.recheck(false);
                {
                    let mut views = self.shared.views();
                    if views.access_generation == generation {
                        views.lock_pending = false;
                    }
                }
                self.notify = true;
                self.publish();
            }
            return;
        }
        if self.shared.access_token().is_none() {
            match input {
                Input::Cmd(Command::Listen(listener)) => self.command(Command::Listen(listener)),
                Input::BrowserUnlock(_, _, _, completion) => completion.completed(false),
                Input::Cmd(Command::UnlockRequest { completion, .. }) => completion.completed(false),
                Input::Cmd(Command::SetQuickUnlock { completion: Some(completion), .. }) => completion.completed(false),
                // An account sign-in result is not a Vault unlock. Keep it
                // until the barrier is handled instead of losing it.
                Input::SignedIn(_) => {
                    let _ = self.inbox.send(input);
                }
                _ => {}
            }
            return;
        }
        match input {
            Input::Cmd(command) => {
                // A snapshot taken before a write or an access change may not
                // overwrite the newer workspace state. Read-only navigation,
                // integration traffic and activity can proceed without a restart.
                if !matches!(
                    command,
                    Command::Listen(_)
                        | Command::Workspace(_)
                        | Command::Refresh
                        | Command::Unlock(_)
                        | Command::QuickUnlock
                        | Command::UnlockRequest { .. }
                        | Command::SelectVault(_)
                        | Command::SelectScope(_)
                        | Command::Sort(_)
                        | Command::Search(_)
                        | Command::OpenItem(..)
                        | Command::OpenLink(..)
                        | Command::Window(_)
                        | Command::Reveal(..)
                        | Command::Copy(..)
                        | Command::Touch
                        | Command::Edit(_)
                        | Command::NewItem(_)
                        | Command::ChooseItemVault(_)
                        | Command::CancelEdit
                        | Command::Quick(_)
                        | Command::QuickSelect(..)
                        | Command::Prefill(_)
                        | Command::BreachCheck(_)
                ) {
                    for (_, stale) in self.initial_sync.values_mut() {
                        *stale = true;
                    }
                }
                let recheck = matches!(
                    command,
                    Command::Lock
                        | Command::Save(_)
                        | Command::ReplaceConflict { .. }
                        | Command::Delete(..)
                        | Command::Archive(..)
                        | Command::IgnoreAlerts(..)
                        | Command::Duplicate(..)
                        | Command::Transfer(..)
                        | Command::Recover(Recover::RestoreDeleted(..) | Recover::RestoreVersion(_))
                        | Command::Confirm(_)
                        | Command::SignOut
                        | Command::Wake
                        | Command::Refresh
                        | Command::BreachCheck(_)
                );
                self.command(command);
                if recheck {
                    self.recheck(true);
                }
            }
            Input::ContinueJob(tenant, job) => {
                if let Some((_, stale)) = self.initial_sync.get_mut(&tenant) {
                    *stale = true;
                }
                match job {
                    WorkspaceJob::Bulk => self.bulk_in(&tenant, BulkAct::Step),
                    WorkspaceJob::Import => self.import_in(&tenant, ImportAct::Step),
                    WorkspaceJob::Manage => self.manage_in(&tenant, Act::Step),
                    WorkspaceJob::RetireVault(vault, version) => self.retire_vault_in(&tenant, vault, version, true),
                }
            }
            Input::InitialSync(tenant, request, result) => self.initial_sync_ready(&tenant, request, result),
            Input::WorkspaceChecked(tenant, serial, result) => self.workspace_checked(&tenant, serial, result),
            Input::Range(prefix, body) => {
                self.watch.received(prefix, body);
                self.recheck(false);
            }
            Input::SignedIn(Ok(())) => self.signed_in(),
            Input::Locale(tenant, locale) => {
                if self.current.as_deref() == Some(tenant.as_str()) {
                    self.locale = locale;
                }
            }
            Input::SignedIn(Err(e)) => {
                self.phase = Phase::SignedOut;
                self.say(e);
            }
            Input::BrowserTargets(people, reply) => {
                // Profile reads can stall. Keep locks, other sessions and browser
                // requests responsive even if a workspace server is unavailable.
                let Some(generation) = self.shared.access_token() else { return };
                let candidates = self.browser_candidates(&people);
                let shared = Arc::clone(&self.shared);
                let inbox = self.inbox.clone();
                let started = std::time::Instant::now();
                let _ = std::thread::Builder::new().name("vault-browser-target".into()).spawn(move || {
                    let current = || shared.access_token() == Some(generation) && started.elapsed() < Duration::from_secs(10);
                    let verified = BrowserCandidate::verified_targets(candidates, current);
                    let _ = inbox.send(Input::BrowserChecked(verified, generation, reply));
                });
            }
            Input::BrowserChecked(candidates, generation, reply) => {
                if self.shared.access_token() == Some(generation) {
                    let targets: Option<Vec<_>> = candidates.into_iter().map(|candidate| self.prepare_browser_target(candidate)).collect();
                    let _ = reply.send(targets.unwrap_or_default());
                }
            }
            Input::BrowserApproved(target, generation, reply) => {
                if self.browser_target_current(&target, generation) {
                    let _ = reply.send(self.browser_identities(&[target.person]));
                }
            }
            Input::BrowserUnlock(target, generation, password, completion) => {
                let unlocked = self.unlock_browser(&target, generation, password.as_deref().map(String::as_str), || completion.valid());
                completion.completed(unlocked && self.shared.access_token() == Some(generation));
            }
            Input::Browser(people, reply) => {
                let _ = reply.send(self.browser_identities(&people));
            }
            Input::SshKeys(config, reply) => {
                let _ = reply.send(self.space().map(|space| space.ssh_keys(config.as_deref())).unwrap_or_default());
            }
            Input::SecretRef(reference, reply) => {
                let _ = reply.send(self.space().ok_or(SecretRefError::Locked).and_then(|space| space.resolve_secret(&reference)));
            }
            Input::SecretRefFor(vault, item, field, reply) => {
                let _ = reply.send(self.space().and_then(|space| space.secret_reference(&vault, &item, field)));
            }
            Input::Items(item, vault, reply) => {
                let _ = reply.send(self.space().ok_or(SecretRefError::Locked).and_then(|space| space.items(item.as_deref(), vault.as_deref())));
            }
            Input::CliWrite(request, reply) => {
                let answer = self.space().ok_or(SecretRefError::Locked).and_then(|space| space.cli_write(&request));
                if answer.is_ok() {
                    self.publish();
                }
                let _ = reply.send(answer);
            }
            Input::Export(password, format, reply) => {
                let space = self.current.as_ref().and_then(|tenant| self.spaces.get_mut(tenant));
                let _ = reply.send(space.ok_or_else(|| crypto_message(Error::Locked)).and_then(|space| space.export(&password, format)));
            }
            Input::Quit | Input::LockBarrier(_) => {}
        }
    }

    fn say(&mut self, text: String) {
        self.shared.views().notice = Some(text);
        self.notify = true;
    }

    fn lock_workspaces(&mut self) {
        self.initial_sync.clear();
        self.workspace_check = None;
        for space in self.spaces.values_mut() {
            space.lock();
            space.refresh_unlock(self.clock.as_ref());
        }
    }

    fn show_quick(&mut self, query: Option<String>) {
        if query.is_some() {
            for space in self.spaces.values_mut() {
                space.touch();
            }
        } else {
            self.quick_selected = None;
        }
        self.quick = query;
    }

    fn prefill(&mut self, draft: Draft) {
        if let Some(space) = self.space()
            && space.editor.is_none()
        {
            space.edit(None);
            if let Some(editor) = space.editor.as_mut() {
                editor.draft = draft;
            }
        }
    }

    fn command(&mut self, command: Command) {
        match command {
            Command::Listen(listener) => {
                self.listener = Some(listener);
                self.notify = true;
            }
            Command::SignIn => self.sign_in(),
            Command::SignOut => {
                self.forget_all();
                self.desktop.sign_out();
            }
            Command::Wake => self.wake(),
            Command::Refresh => {
                if let Some(tenant) = self.current.clone() {
                    self.refresh_space(&tenant, true);
                }
            }
            Command::Workspace(tenant) => self.show(&tenant),
            Command::RetryWorkspace(tenant) => self.retry_workspace(&tenant),
            Command::Unlock(password) => {
                self.unlock(&password);
            }
            Command::QuickUnlock => {
                self.quick_unlock();
            }
            Command::UnlockRequest { workspace, password, completion } => {
                let unlocked = self.current.as_deref() == Some(workspace.as_str())
                    && match password {
                        Some(password) => self.unlock(&password),
                        None => self.quick_unlock(),
                    };
                completion.completed(unlocked && self.shared.access_token().is_some());
            }
            Command::EnrollSecurityKey { workspace, generation, credential, prf } => {
                self.enroll_security_key(&workspace, generation, credential, &prf)
            }
            Command::UnlockSecurityKey { workspace, generation, id, prf, completion } => {
                self.request_security_key_unlock(&workspace, generation, &id, &prf, completion)
            }
            Command::RemoveSecurityKey { workspace, generation } => self.remove_security_key(&workspace, generation),
            Command::SetQuickUnlock { workspace, generation, enabled, completion } => {
                let saved = self.change_quick_unlock(&workspace, generation, enabled);
                if let Some(completion) = completion {
                    self.publish();
                    completion.completed(saved && self.shared.access_token() == Some(generation));
                }
            }
            Command::SetMacPassword(on) => {
                let binding = self.current.clone().and_then(|tenant| self.binding(&tenant));
                let clock = Arc::clone(&self.clock);
                if let Some(Err(e)) = self.space().map(|space| space.set_mac_password(on, binding.as_deref(), clock.as_ref())) {
                    self.say(e);
                }
            }
            Command::RequirePassword(seconds) => self.set_require(session::require(seconds)),
            Command::Lock => self.lock_workspaces(),
            Command::SelectVault(vault) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.selected = Some(vault);
                    space.collection = None;
                    space.query.clear();
                    space.trash = None;
                    space.item = None;
                    space.totp.clear();
                    space.shown.clear();
                }
            }
            Command::SelectScope(scope) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.collection = Some(scope);
                    space.query.clear();
                    space.trash = None;
                    space.item = None;
                    space.totp.clear();
                    space.shown.clear();
                }
            }
            Command::Sort(sort) => self.sort = sort,
            Command::Favorite(vault, item, favorite) => {
                if let Some(Err(e)) = self.space().map(|space| space.favorite(&vault, &item, favorite)) {
                    self.say(e);
                }
            }
            Command::UploadOutbox => self.upload_outbox(),
            #[cfg(feature = "walkthrough")]
            Command::WalkthroughPasskey => self.walkthrough_passkey(),
            #[cfg(feature = "walkthrough")]
            Command::WalkthroughPersonal => self.walkthrough_personal(),
            Command::SaveUnsynced(id, vault) => self.save_unsynced(&id, &vault),
            Command::DiscardUnsynced(id) => self.discard_unsynced(&id),
            Command::IgnoreAlerts(workspace, vault, item, alerts, ignore) => self.ignore_alerts(&workspace, &vault, &item, &alerts, ignore),
            Command::Archive(vault, item, archived) => match self.space().map(|space| space.archive(&vault, &item, archived)) {
                Some(Err(e)) => self.say(e),
                Some(Ok(())) => self.offer_current(),
                None => {}
            },
            Command::DeletePasskey(vault, item) => match self.space().map(|space| space.delete_passkey(&vault, &item)) {
                Some(Ok(())) => {
                    if let Some(tenant) = self.current.clone() {
                        self.credentials_changed(&tenant);
                    }
                }
                Some(Err(e)) => self.say(e),
                None => {}
            },
            Command::Search(query) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.query = query;
                }
            }
            Command::OpenItem(vault, item) => self.open_item(vault, item),
            Command::OpenLink(vault, item) => self.open_link(vault, item),
            Command::Window(act) => self.window(act),
            Command::Reveal(field, shown) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.shown.retain(|f| *f != field);
                    if shown {
                        space.shown.push(field);
                    }
                    space.reopen();
                }
            }
            Command::Copy(workspace, vault, item, field) => self.copy(workspace, vault, item, field),
            Command::Confirm(vault) => {
                if let Some(Err(e)) = self.space().map(|space| space.confirm(&vault)) {
                    self.say(e);
                }
            }
            Command::Touch => {
                if let Some(space) = self.space() {
                    space.touch();
                }
            }
            Command::Edit(target) => {
                if let Some(space) = self.space() {
                    space.edit(target);
                }
            }
            Command::NewItem(name) => {
                if let Some(space) = self.space()
                    && let Some(template) = item_types::template(&name)
                {
                    space.edit_with(None, template);
                }
            }
            Command::ChooseItemVault(vault) => {
                if let Some(space) = self.space() {
                    space.choose_item_vault(vault);
                }
            }
            Command::Save(draft) => self.save(draft, None),
            Command::ReplaceConflict { vault, item, revision } => {
                let editor = self.space().and_then(|space| space.editor.as_ref());
                if let Some(editor) = editor.filter(|editor| {
                    editor.vault == vault && editor.item.as_ref() == Some(&item) && editor.conflict.as_ref().is_some_and(|c| c.revision == revision)
                }) {
                    let draft = editor.draft.clone();
                    self.save(draft, Some(revision));
                }
            }
            Command::CancelEdit => {
                if let Some(space) = self.space() {
                    space.editor = None;
                    space.creation_attempts.clear();
                }
            }
            Command::Delete(workspace, vault, item) => match self.space_for(workspace.clone()).map(|space| space.delete(&vault, &item)) {
                Some(Err(e)) => self.say(e),
                Some(Ok(())) => {
                    if let Some(tenant) = workspace.or_else(|| self.current.clone()) {
                        self.offer_identities(&tenant);
                    }
                }
                None => {}
            },
            Command::Duplicate(workspace, vault, item) => self.duplicate(workspace, &vault, &item),
            Command::Transfer(from, item, to, keep) => self.transfer(&from, &item, &to, keep),
            Command::Bulk(act) => self.bulk(act),
            Command::Retag(action) => {
                let items = self.space().map(|space| space.tagged(&action)).unwrap_or_default();
                self.bulk(BulkAct::Start(items, action));
            }
            Command::Manage(act) => self.manage(act),
            Command::Import(act) => self.import(act),
            Command::Recover(act) => self.recover(act),
            Command::Quick(query) => self.show_quick(query),
            Command::QuickSelect(workspace, vault, item) => self.quick_selected = Some((workspace, vault, item)),
            Command::BreachCheck(enabled) => self.watch.enabled = enabled,
            Command::Idle(idle) => self.set_idle(idle),
            Command::Prefill(draft) => self.prefill(*draft),
        }
    }

    fn recover(&mut self, act: Recover) {
        match act {
            Recover::ShowDeleted => self.show_deleted(),
            Recover::HideDeleted => {
                if let Some(space) = self.space() {
                    space.trash = None;
                }
            }
            Recover::RestoreDeleted(vault, item) => match self.space().map(|space| space.restore_deleted(&vault, &item)) {
                Some(Ok(title)) => {
                    self.say(msg_with("restoredItem", &[("title", &title)]));
                    self.offer_current();
                }
                Some(Err(e)) => self.say(e),
                None => {}
            },
            Recover::DeleteSharedVault(vault, version, pending) => {
                if let Some(tenant) = self.current.clone() {
                    self.retire_vault_in(&tenant, vault, version, pending);
                }
            }
            Recover::RestoreSharedVault(vault, version) => {
                let outcome = self.space().and_then(|space| {
                    let session = space.session.as_mut()?;
                    Some(space.vaults.recover_shared_vault(session, &vault, version).map_err(|e| message(&e)))
                });
                if let Some(result) = outcome {
                    self.show_deleted();
                    match result {
                        Ok(()) => {
                            self.say(msg("sharedVaultRestored"));
                            self.offer_current();
                        }
                        Err(e) => self.say(e),
                    }
                }
            }
            Recover::OpenHistory(vault, item) => {
                if let Some(Err(e)) = self.space().map(|space| space.open_history(vault, item)) {
                    self.say(e);
                }
            }
            Recover::CloseHistory => {
                if let Some(space) = self.space() {
                    space.history = None;
                }
            }
            Recover::RestoreVersion(version) => match self.space().map(|space| space.restore_version(version)) {
                Some(Ok(())) => {
                    self.say(msg("restoredVersion"));
                    self.offer_current();
                }
                Some(Err(e)) => self.say(e),
                None => {}
            },
            Recover::OpenPasswords(vault, item, field) => {
                if let Some(Err(e)) = self.space().map(|space| space.open_passwords(vault, item, field)) {
                    self.say(e);
                }
            }
            Recover::RevealOld(index, shown) => {
                if let Some(space) = self.space() {
                    space.reveal_old(index, shown);
                }
            }
            Recover::CopyOld(index) => match self.space().map(|space| space.old_password(index)) {
                Some(Ok(value)) => {
                    if let (Some(listener), Some(generation)) = (&self.listener, self.shared.access_token()) {
                        listener.clipboard(value.to_string(), generation);
                    }
                }
                Some(Err(e)) => self.say(e),
                None => {}
            },
            Recover::CopyVersion(version) => match self.space().map(|space| space.version_password(version)) {
                Some(Ok(value)) => {
                    if let (Some(listener), Some(generation)) = (&self.listener, self.shared.access_token()) {
                        listener.clipboard(value.to_string(), generation);
                    }
                }
                Some(Err(e)) => self.say(e),
                None => {}
            },
        }
    }

    fn retire_vault_in(&mut self, tenant: &str, vault: String, version: u64, pending: bool) {
        let foreground = self.current.as_deref() == Some(tenant);
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        let Some(session) = space.session.as_mut() else { return };
        let outcome = space.vaults.retire_shared_vault(session, &vault, version, pending).map_err(|e| message(&e));
        if outcome.is_ok() {
            space.admin = Admin::default();
            space.reopen();
        } else if !pending {
            // A lost response can follow a committed server-side
            // preparation. Refresh before showing the old vault again.
            let _ = space.sync();
        }
        let no_longer_open = !space.vaults.open.contains_key(&vault);
        if !pending || outcome.is_err() {
            self.offer_identities(tenant);
        }
        match outcome {
            Ok(outcome) if outcome.state == crate::backend::DeletionState::Preparing => {
                // Yield to lock/workspace events between batches. If the
                // session closes, Recently Deleted can resume the same job.
                self.continue_job(tenant, WorkspaceJob::RetireVault(vault, outcome.version));
            }
            Ok(_) if foreground => {
                self.show_deleted();
                self.say(msg("sharedVaultDeleted"));
            }
            Err(e) if foreground => {
                if pending || no_longer_open {
                    self.show_deleted();
                }
                self.say(e);
            }
            _ => {}
        }
    }

    fn show_deleted(&mut self) {
        let Some(space) = self.space() else { return };
        space.touch();
        space.trash = Some(Trash { rows: Vec::new(), vaults: Vec::new(), loading: true });
        self.publish();
        if let Some(Err(e)) = self.space().map(Space::show_deleted) {
            self.say(e);
        }
    }

    fn duplicate(&mut self, workspace: Option<String>, vault: &str, item: &str) {
        match self.space_for(workspace.clone()).map(|space| space.duplicate(vault, item)) {
            Some(Err(e)) => self.say(e),
            Some(Ok(())) => {
                if let Some(tenant) = workspace.or_else(|| self.current.clone()) {
                    self.offer_identities(&tenant);
                }
            }
            None => {}
        }
    }

    fn transfer(&mut self, from: &str, item: &str, to: &str, keep: bool) {
        if let Some(text) = self.space().map(|space| space.transfer(from, item, to, keep).unwrap_or_else(|e| e)) {
            self.say(text);
            self.offer_current();
        }
    }

    fn bulk(&mut self, act: BulkAct) {
        if let Some(tenant) = self.current.clone() {
            self.bulk_in(&tenant, act);
        }
    }

    fn bulk_in(&mut self, tenant: &str, act: BulkAct) {
        let step = matches!(act, BulkAct::Step);
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        if step && !space.bulk.running() {
            return;
        }
        if space.bulk(act) {
            self.continue_job(tenant, WorkspaceJob::Bulk);
        } else if step {
            self.offer_identities(tenant);
            self.recheck(true);
        }
    }

    fn continue_job(&self, tenant: &str, job: WorkspaceJob) {
        let _ = self.inbox.send(Input::ContinueJob(tenant.into(), job));
    }

    fn upload_outbox(&mut self) {
        let mut current_notice = None;
        let changed: Vec<String> = self
            .spaces
            .iter_mut()
            .filter_map(|(tenant, space)| {
                let (changed, notice) = space.upload_outbox();
                if self.current.as_deref() == Some(tenant.as_str()) {
                    current_notice = notice;
                }
                changed.then(|| tenant.clone())
            })
            .collect();
        if let Some(notice) = current_notice {
            self.say(notice);
        }
        if !changed.is_empty() {
            self.recheck(false);
        }
        for tenant in changed {
            self.offer_identities(&tenant);
        }
    }

    fn save_unsynced(&mut self, id: &str, vault: &str) {
        match self.space().map(|space| space.save_unsynced(id, vault)) {
            Some(Ok(())) => {
                self.say(msg("passkeySaved"));
                self.offer_current();
            }
            Some(Err(e)) => self.say(e),
            None => {}
        }
    }

    fn discard_unsynced(&mut self, id: &str) {
        if let Some(space) = self.space() {
            space.discard_unsynced(id);
        }
        self.offer_current();
    }

    fn offer_current(&mut self) {
        if let Some(tenant) = self.current.clone() {
            self.offer_identities(&tenant);
        }
    }

    fn set_require(&mut self, require: Option<Duration>) {
        self.require = require;
        let tenants: Vec<String> = self.spaces.keys().cloned().collect();
        for tenant in tenants {
            let binding = self.binding(&tenant);
            let Some(space) = self.spaces.get_mut(&tenant) else { continue };
            space.vaults.device.require = require;
            if let (Some(session), Some(binding), true) = (space.session.as_mut(), binding.as_deref(), space.quick)
                && !session.locked()
            {
                let _ = profile(space.backend.as_ref())
                    .and_then(|profile| space.vaults.device.enable_quick_unlock(&space.scope, session, &profile, binding).map_err(crypto_message));
            }
            space.refresh_unlock(self.clock.as_ref());
        }
    }

    fn set_idle(&mut self, idle: Duration) {
        if let Err(e) = Session::check_idle(idle) {
            self.say(crypto_message(e));
            return;
        }
        self.idle = idle;
        for space in self.spaces.values_mut() {
            if let Some(session) = space.session.as_mut() {
                let _ = session.set_idle(idle);
            }
        }
    }

    fn recheck(&mut self, retry: bool) {
        if !self.spaces.values().any(|space| space.session.is_some()) {
            self.watch.clear();
        }
        if retry {
            self.watch.retry();
        }
        let mut assessed = Vec::new();
        let today = alerts::today();
        for (tenant, space) in &mut self.spaces {
            space.assess(&self.watch, tenant, today, &mut assessed);
        }
        self.watchtower = self.watch.view(assessed);
    }

    fn manage(&mut self, act: Act) {
        if let Some(tenant) = self.current.clone() {
            self.manage_in(&tenant, act);
        }
    }

    fn credentials_changed(&mut self, tenant: &str) {
        self.offer_identities(tenant);
        self.recheck(true);
    }

    fn manage_in(&mut self, tenant: &str, act: Act) {
        let affects_access = matches!(act, Act::Member { .. } | Act::Start | Act::Resume | Act::Step | Act::Abort);
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        if matches!(act, Act::Step) && !space.admin.running() {
            return;
        }
        let outcome = space.manage(act);
        if outcome.again {
            self.continue_job(tenant, WorkspaceJob::Manage);
        } else if affects_access {
            self.credentials_changed(tenant);
        }
        if let Some(problem) = outcome.problem {
            self.say(problem);
        }
    }

    fn import(&mut self, act: ImportAct) {
        if let Some(tenant) = self.current.clone() {
            self.import_in(&tenant, act);
        }
    }

    fn import_in(&mut self, tenant: &str, act: ImportAct) {
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        let was_running = space.importer.running();
        if matches!(act, ImportAct::Step) && !was_running {
            return;
        }
        if space.import(act) {
            self.continue_job(tenant, WorkspaceJob::Import);
        } else if was_running {
            // Refresh even after an interrupted import: an earlier batch may
            // already have committed items. Publish both views for its tenant.
            self.credentials_changed(tenant);
        }
    }

    fn copy(&mut self, workspace: Option<String>, vault: String, item: String, field: Field) {
        match self.space_for(workspace.clone()).map(|space| space.copy(&vault, &item, field)) {
            Some(Ok(value)) => {
                if let Some(tenant) = workspace.or_else(|| self.current.clone()) {
                    remember(&mut self.recent, (tenant, vault, item));
                    self.keep_recent();
                }
                if let (Some(listener), Some(generation)) = (&self.listener, self.shared.access_token()) {
                    listener.clipboard(value.to_string(), generation);
                }
            }
            Some(Err(e)) => self.say(e),
            None => {}
        }
    }

    fn open_link(&mut self, vault: String, item: String) {
        if let Some(Err(e)) = self.space().map(|space| {
            space.touch();
            space.open_link(vault, item)
        }) {
            self.say(e);
        }
    }

    fn window(&mut self, act: WindowAct) {
        match act {
            WindowAct::Open(tenant, vault, item) => {
                if !self.windows.iter().any(|w| w.tenant == tenant && w.vault == vault && w.item == item) {
                    self.windows.push(ItemWindow { tenant, vault, item, shown: Vec::new() });
                }
            }
            WindowAct::Close(tenant, vault, item) => self.windows.retain(|w| w.tenant != tenant || w.vault != vault || w.item != item),
            WindowAct::Reveal(tenant, vault, item, field, shown) => {
                if let Some(window) = self.windows.iter_mut().find(|w| w.tenant == tenant && w.vault == vault && w.item == item) {
                    window.shown.retain(|f| *f != field);
                    if shown {
                        window.shown.push(field);
                    }
                    if let Some(space) = self.spaces.get_mut(&tenant) {
                        space.touch();
                    }
                }
            }
        }
    }

    fn window_views(&mut self) -> Vec<QuickItem> {
        let mut views = Vec::new();
        let mut open = Vec::new();
        for window in std::mem::take(&mut self.windows) {
            if let Some(item) = self.spaces.get_mut(&window.tenant).and_then(|space| space.window_item(&window.vault, &window.item, &window.shown)) {
                views.push(QuickItem { workspace: window.tenant.clone(), item });
                open.push(window);
            }
        }
        self.windows = open;
        views
    }

    fn space_for(&mut self, workspace: Option<String>) -> Option<&mut Space> {
        match workspace {
            Some(tenant) => self.spaces.get_mut(&tenant),
            None => self.space(),
        }
    }

    fn save(&mut self, draft: Draft, confirmed_revision: Option<u64>) {
        let Some(editor) = self.space().and_then(|space| space.editor.as_mut()) else { return };
        if editor.saving || (editor.conflict.is_some() && confirmed_revision.is_none()) {
            return;
        }
        editor.saving = true;
        editor.problem = None;
        editor.draft = draft.clone();
        self.publish();
        if let Some(space) = self.space() {
            space.save(draft, confirmed_revision);
        }
        if let Some(tenant) = self.current.clone() {
            self.offer_identities(&tenant);
        }
    }

    fn offer_identities(&mut self, tenant: &str) {
        let Some(set) = self.spaces.get_mut(tenant).and_then(Space::identities) else { return };
        let mut views = self.shared.views();
        if views.lock_pending {
            return;
        }
        views.identities.retain(|set| set.workspace != tenant);
        views.identities.push(set);
        drop(views);
        self.notify = true;
    }

    fn quick_view(&mut self) -> QuickView {
        let Some(query) = self.quick.clone() else { return QuickView::default() };
        let mut view = QuickView { query, ..QuickView::default() };
        if self.phase != Phase::Ready {
            return view;
        }
        let workspaces: Vec<WorkspaceView> = self.desktop.workspaces().into_iter().map(|w| WorkspaceView { id: w.tenant_id, name: w.name }).collect();
        for workspace in &workspaces {
            match self.spaces.get_mut(&workspace.id).filter(|space| space.session.is_some()) {
                Some(space) => view.items.extend(space.quick(&view.query, workspace)),
                None => view.locked.push(workspace.clone()),
            }
        }
        let query = search::parse(&view.query, &search::local_keywords());
        let collator = listing::title_collator(self.locale.as_deref());
        view.items.sort_by(|a, b| {
            search::titled(&b.title, &query)
                .cmp(&search::titled(&a.title, &query))
                .then_with(|| listing::compare_titles(collator.as_ref(), &a.title, &b.title))
        });
        view.items.truncate(QUICK_ROWS);
        if view.query.trim().is_empty() {
            for (tenant, vault, item) in &self.recent {
                let Some(workspace) = workspaces.iter().find(|w| &w.id == tenant) else { continue };
                if let Some(row) = self.spaces.get_mut(tenant).and_then(|space| space.quick_recent(vault, item, workspace)) {
                    view.recent.push(row);
                }
            }
        }
        if let Some((tenant, vault, item)) = &self.quick_selected {
            view.selected =
                self.spaces.get_mut(tenant).and_then(|space| space.quick_item(vault, item)).map(|item| QuickItem { workspace: tenant.clone(), item });
        }
        view
    }

    fn sign_in(&mut self) {
        if self.phase == Phase::SigningIn {
            return;
        }
        self.phase = Phase::SigningIn;
        let (desktop, inbox) = (Arc::clone(&self.desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("vault-sign-in".into()).spawn(move || {
            let _ = inbox.send(Input::SignedIn(desktop.sign_in().map_err(|e| sign_in_code(&e))));
        });
    }

    fn keep_recent(&self) {
        if let Some(path) = &self.store {
            let _ = save_recent(&recent_path(path), &self.recent);
        }
    }

    fn open_item(&mut self, vault: String, item: String) {
        let Some(space) = self.space() else { return };
        space.touch();
        if space.item.as_ref().is_none_or(|open| open.vault != vault || open.id != item) {
            space.shown.clear();
        }
        space.open_item(vault.clone(), item.clone());
        let opened = space.item.is_some();
        if let Some(tenant) = self.current.clone().filter(|_| opened) {
            remember_up_to(&mut self.opened, (tenant, vault, item), OPENED_ROWS);
            self.keep_opened();
        }
    }

    fn keep_opened(&self) {
        if let Some(path) = &self.store {
            let _ = save_recent(&opened_path(path), &self.opened);
        }
    }

    fn forget_all(&mut self) {
        if self.store.is_some() {
            for space in self.spaces.values_mut() {
                space.lock();
            }
            let device = Device::new(Local::new(self.config.access_group.as_deref(), ""));
            if !forget_device_workspaces(Path::new(&self.config.data_dir), &device) {
                for space in self.spaces.values_mut() {
                    space.forget();
                }
                self.say(msg("signOutLocalCleanupFailed"));
            }
        } else {
            for space in self.spaces.values_mut() {
                space.forget();
            }
        }
        self.spaces.clear();
        self.workspace_check = None;
        self.pending_revocations.clear();
        self.recent.clear();
        self.opened.clear();
        if let Some(path) = &self.store {
            let _ = std::fs::remove_file(recent_path(path));
            let _ = std::fs::remove_file(opened_path(path));
        }
        self.quick_selected = None;
        self.current = None;
        self.unavailable = None;
        self.locale = None;
        self.phase = Phase::SignedOut;
    }

    fn refresh_memberships(&mut self) {
        let Ok(current) = self.desktop.refresh_workspaces() else { return };
        let member: BTreeSet<_> = current.into_iter().map(|workspace| workspace.tenant_id).collect();
        let mut known = self.spaces.keys().cloned().collect::<BTreeSet<_>>();
        if let Some(path) = self.store.as_deref()
            && let Ok(scopes) = Store::open_read_only(path).and_then(|store| store.scopes())
        {
            known.extend(scopes.into_iter().map(|scope| scope.workspace));
        }
        self.pending_revocations.extend(known.difference(&member).cloned());
        self.pending_revocations.retain(|workspace| !member.contains(workspace));
        let revoked: Vec<_> = self.pending_revocations.iter().cloned().collect();
        if revoked.is_empty() {
            return;
        }
        let device = Device::new(Local::new(self.config.access_group.as_deref(), ""));
        for workspace in &revoked {
            self.drop_revoked_workspace(workspace);
            if self.store.as_deref().is_none_or(|path| forget_revoked_workspace(path, &device, workspace)) {
                self.pending_revocations.remove(workspace);
            }
        }
        self.keep_recent();
        self.keep_opened();
        if !self.pending_revocations.is_empty() {
            self.say(msg("workspaceCleanupFailed"));
        }
    }

    fn drop_revoked_workspace(&mut self, workspace: &str) {
        if let Some(mut space) = self.spaces.remove(workspace) {
            space.lock();
        }
        self.recent.retain(|(tenant, ..)| tenant != workspace);
        self.opened.retain(|(tenant, ..)| tenant != workspace);
        self.windows.retain(|window| window.tenant != workspace);
        self.shared.views().identities.retain(|set| set.workspace != workspace);
        if self.quick_selected.as_ref().is_some_and(|(tenant, ..)| tenant == workspace) {
            self.quick_selected = None;
        }
        if self.current.as_deref() == Some(workspace) {
            self.current = None;
            self.unavailable = None;
            self.locale = None;
        }
    }

    fn fetch_locale(&self) {
        let Some(tenant) = self.current.clone() else { return };
        let (desktop, inbox) = (Arc::clone(&self.desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("vault-locale".into()).spawn(move || {
            if let Some(locale) = account_locale(&desktop, &tenant) {
                let _ = inbox.send(Input::Locale(tenant, locale));
            }
        });
    }

    fn wake(&mut self) {
        let clock = Arc::clone(&self.clock);
        for space in self.spaces.values_mut().filter(|space| space.session.is_none()) {
            space.refresh_unlock(clock.as_ref());
        }
        self.desktop.reload();
        match (self.phase, self.desktop.signed_in()) {
            (Phase::Ready, false) => self.forget_all(),
            (Phase::SignedOut, true) => self.signed_in(),
            (Phase::Ready, true) => {
                self.refresh_memberships();
                if self.current.is_none() {
                    if let Some(workspace) = self.desktop.last_workspace() {
                        self.show(&workspace.tenant_id);
                    }
                } else if let Some(tenant) = self.current.clone() {
                    self.fetch_locale();
                    self.retry_workspace(&tenant);
                }
            }
            _ => {}
        }
        self.refresh_unlocked();
    }

    fn begin(&mut self) -> Option<(String, Option<String>)> {
        let tenant = self.current.clone()?;
        let binding = self.binding(&tenant);
        let space = self.spaces.get_mut(&tenant)?;
        if space.session.is_some() || space.state != LockState::Locked {
            return None;
        }
        space.state = LockState::Unlocking;
        space.problem = None;
        self.publish();
        Some((tenant, binding))
    }

    fn browser_workspace(&self, person: &BrowserPerson) -> Option<String> {
        // A legacy request has neither server nor slug. Only one candidate on
        // each side can use that format, and the person and key must still match.
        if person.origin.is_empty() && person.workspace.is_empty() {
            let mut workspaces = self.desktop.workspaces();
            return if workspaces.len() == 1 { workspaces.pop().map(|w| w.tenant_id) } else { None };
        }
        if person.origin != self.desktop.api().origin() || person.workspace.is_empty() {
            return None;
        }
        let mut matches = self.desktop.workspaces().into_iter().filter(|w| w.slug == person.workspace);
        let id = matches.next()?.tenant_id;
        matches.next().is_none().then_some(id)
    }

    fn browser_identities(&mut self, people: &[BrowserPerson]) -> Vec<BrowserIdentity> {
        let mut found = Vec::new();
        for person in people {
            let Some(id) = self.browser_workspace(person) else { continue };
            if self.desktop.sign_in_id(&id).is_none() {
                continue;
            }
            let session = self.spaces.get_mut(&id).and_then(|s| s.session.as_mut());
            found.extend(crate::browser::identities(session.into_iter(), std::slice::from_ref(person)));
        }
        found
    }

    fn browser_candidates(&self, people: &[BrowserPerson]) -> Vec<BrowserCandidate> {
        if self.phase != Phase::Ready {
            return Vec::new();
        }
        people
            .iter()
            .filter_map(|person| {
                let id = self.browser_workspace(person)?;
                let binding = self.desktop.sign_in_id(&id)?;
                let workspace = self.desktop.workspace(&id)?;
                let loaded = self.spaces.get(&id);
                let (client, backend) = if let Some(space) = loaded {
                    if space.state != LockState::Locked || space.session.is_some() || space.scope.person != person.person_id {
                        return None;
                    }
                    (Arc::clone(&space.client), Arc::clone(&space.backend))
                } else {
                    let client = Arc::new(AppClient::new(Arc::clone(&self.desktop), &id, SLUG));
                    let backend: Arc<dyn VaultBackend> = Arc::new(Server::with(Client(Arc::clone(&client))));
                    (client, backend)
                };
                let target = BrowserUnlockTarget { workspace: id, name: workspace.name, person: person.clone(), binding, quick: false };
                Some(BrowserCandidate { target, client, backend, loaded: loaded.is_some() })
            })
            .collect()
    }

    fn prepare_browser_target(&mut self, candidate: BrowserCandidate) -> Option<BrowserUnlockTarget> {
        let BrowserCandidate { mut target, client, backend, loaded } = candidate;
        let id = &target.workspace;
        if self.phase != Phase::Ready
            || self.browser_workspace(&target.person).as_ref() != Some(id)
            || self.desktop.sign_in_id(id).as_ref() != Some(&target.binding)
        {
            return None;
        }
        if !self.spaces.contains_key(id) {
            if loaded {
                return None;
            }
            let scope = Scope { workspace: id.clone(), person: target.person.person_id.clone() };
            let space = self.open_space(&target.name, scope, client, backend, Some(target.binding.clone()), true).ok()?;
            self.spaces.insert(id.clone(), space);
        }
        let space = self.spaces.get_mut(id)?;
        if space.state != LockState::Locked || space.session.is_some() || space.scope.person != target.person.person_id {
            return None;
        }
        space.refresh_unlock(self.clock.as_ref());
        target.quick = self.config.access_group.is_some() && space.quick && space.due.is_none();
        Some(target)
    }

    fn browser_target_current(&self, target: &BrowserUnlockTarget, generation: u64) -> bool {
        self.phase == Phase::Ready
            && self.shared.access_token() == Some(generation)
            && self.browser_workspace(&target.person).as_ref() == Some(&target.workspace)
            && self.desktop.sign_in_id(&target.workspace).as_ref() == Some(&target.binding)
    }

    fn unlock_browser(&mut self, target: &BrowserUnlockTarget, generation: u64, password: Option<&str>, valid: impl Fn() -> bool) -> bool {
        let id = &target.workspace;
        let person = &target.person;
        if !valid() || !self.browser_target_current(target, generation) || password.is_none() && !target.quick {
            return false;
        }
        let Some(space) = self.spaces.get_mut(id) else { return false };
        if space.scope.person != person.person_id || space.state != LockState::Locked || space.session.is_some() {
            return false;
        }
        let binding = Some(target.binding.as_str());
        let clock = Arc::clone(&self.clock);
        let session = match password {
            Some(password) => space.unlock(password, binding, self.idle, clock).ok(),
            None => space.quick_unlock(binding, self.idle, clock).ok(),
        };
        let Some(mut session) = session else { return false };
        if !valid()
            || !self.browser_target_current(target, generation)
            || !session.identity().is_ok_and(|i| i.person_id() == person.person_id && i.public_key() == person.public_key)
        {
            return false;
        }
        self.opened(id, session);
        true
    }

    fn unlock(&mut self, password: &str) -> bool {
        let Some((tenant, binding)) = self.begin() else { return false };
        let clock = Arc::clone(&self.clock);
        let Some(space) = self.spaces.get_mut(&tenant) else { return false };
        match space.unlock(password, binding.as_deref(), self.idle, clock) {
            Ok(session) => {
                self.opened(&tenant, session);
                true
            }
            Err(problem) => {
                space.state = LockState::Locked;
                space.problem = Some(problem);
                false
            }
        }
    }

    fn quick_unlock(&mut self) -> bool {
        let Some((tenant, binding)) = self.begin() else { return false };
        let clock = Arc::clone(&self.clock);
        let Some(space) = self.spaces.get_mut(&tenant) else { return false };
        match space.quick_unlock(binding.as_deref(), self.idle, clock) {
            Ok(session) => {
                self.opened(&tenant, session);
                true
            }
            Err(problem) => {
                space.state = LockState::Locked;
                space.problem = problem;
                false
            }
        }
    }

    fn enroll_security_key(&mut self, workspace: &str, generation: u64, credential: SecurityKeyCredential, prf: &[u8]) {
        let setup = self.with_security_key_action(workspace, generation, |space, binding| {
            let profile = profile(space.backend.as_ref())?;
            let session = space.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
            space.vaults.device.store_security_key(&space.scope, session, &profile, binding, (credential, prf)).map_err(crypto_message)
        });
        match setup {
            Some(Ok(())) => self.say(msg("securityKey.saved")),
            Some(Err(problem)) => self.say(problem),
            None => {}
        }
    }

    fn remove_security_key(&mut self, workspace: &str, generation: u64) {
        let removed = self.with_security_key_action(workspace, generation, |space, _| {
            space.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?.identity().map_err(crypto_message)?;
            space.vaults.device.remove_security_key(&space.scope).map_err(crypto_message)
        });
        match removed {
            Some(Ok(())) => self.say(msg("securityKey.removed")),
            Some(Err(problem)) => self.say(problem),
            None => {}
        }
    }

    fn request_security_key_unlock(
        &mut self,
        workspace: &str,
        generation: u64,
        id: &[u8],
        prf: &[u8],
        completion: Option<Box<dyn crate::bridge::RequestUnlockCompletion>>,
    ) {
        let unlocked = self.security_key_unlock(workspace, generation, id, prf);
        if let Some(completion) = completion {
            completion.completed(unlocked && self.shared.access_token() == Some(generation));
        }
    }

    fn change_quick_unlock(&mut self, workspace: &str, generation: u64, enabled: bool) -> bool {
        if self.current.as_deref() != Some(workspace) || self.shared.access_token() != Some(generation) {
            return false;
        }
        let binding = if enabled { self.binding(workspace) } else { None };
        let Some(space) = self.spaces.get_mut(workspace) else { return false };
        if self.shared.access_token() != Some(generation)
            || (enabled && (space.state != LockState::Unlocked || space.session.as_mut().is_none_or(|session| session.locked())))
        {
            return false;
        }
        match space.set_quick_unlock(enabled, binding.as_deref(), self.clock.as_ref()) {
            Ok(()) => space.quick == enabled,
            Err(error) => {
                self.say(error);
                false
            }
        }
    }

    fn with_security_key_action<T>(&mut self, workspace: &str, generation: u64, action: impl FnOnce(&mut Space, &str) -> T) -> Option<T> {
        if self.current.as_deref() != Some(workspace) || self.shared.access_token() != Some(generation) {
            return None;
        }
        let binding = self.binding(workspace)?;
        if self.shared.access_token() != Some(generation) {
            return None;
        }
        let space = self.spaces.get_mut(workspace)?;
        Some(action(space, &binding))
    }

    fn security_key_unlock(&mut self, workspace: &str, generation: u64, id: &[u8], prf: &[u8]) -> bool {
        if self.current.as_deref() != Some(workspace) || self.shared.access_token() != Some(generation) {
            return false;
        }
        let Some((tenant, binding)) = self.begin() else { return false };
        let clock = Arc::clone(&self.clock);
        let Some(space) = self.spaces.get_mut(&tenant) else { return false };
        let outcome = binding.ok_or_else(|| crypto_message(Error::NeedsPassword)).and_then(|binding| {
            let profile = profile(space.backend.as_ref())?;
            space.vaults.device.unlock_with_security_key(&space.scope, &profile, &binding, (id, prf), self.idle, clock).map_err(crypto_message)
        });
        if self.shared.access_token() != Some(generation) {
            space.state = LockState::Locked;
            return false;
        }
        match outcome {
            Ok(session) => {
                self.opened(&tenant, session);
                true
            }
            Err(problem) => {
                space.state = LockState::Locked;
                space.problem = Some(problem);
                false
            }
        }
    }

    fn refresh_space(&mut self, tenant: &str, explicit: bool) -> bool {
        if self.initial_sync.contains_key(tenant) {
            return false;
        }
        let Some(space) = self.spaces.get_mut(tenant) else { return false };
        if space.session.as_mut().is_none_or(|session| session.locked()) || space.editor.is_some() {
            return false;
        }
        if explicit {
            space.syncing = true;
            self.publish();
        }
        let Some(space) = self.spaces.get_mut(tenant) else { return false };
        let result = space.sync();
        space.syncing = false;
        match result {
            Ok(()) => {
                self.offer_identities(tenant);
                true
            }
            Err(reason) => {
                if explicit {
                    self.say(msg_with("syncFailedLocalCopy", &[("reason", &reason)]));
                }
                false
            }
        }
    }

    fn refresh_unlocked(&mut self) {
        if self.phase != Phase::Ready {
            return;
        }
        self.next_sync = self.clock.now() + SYNC_INTERVAL;
        let tenants: Vec<_> = self.spaces.iter().filter(|(_, space)| space.session.is_some()).map(|(tenant, _)| tenant.clone()).collect();
        let mut refreshed = false;
        for tenant in tenants {
            refreshed |= self.refresh_space(&tenant, false);
        }
        if refreshed {
            self.recheck(false);
        }
    }

    fn open_cached(&mut self, tenant: &str, session: Session) {
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        self.next_sync = self.clock.now() + SYNC_INTERVAL;
        space.session = Some(session);
        space.state = LockState::Unlocked;
        space.cached();
        space.syncing = true;
        self.recheck(true);
        self.publish();
    }

    fn opened(&mut self, tenant: &str, session: Session) {
        self.open_cached(tenant, session);
        self.begin_initial_sync(tenant);
    }

    fn begin_initial_sync(&mut self, tenant: &str) {
        let Some(space) = self.spaces.get(tenant) else { return };
        let backend = Arc::clone(&space.backend);
        let inbox = self.inbox.clone();
        let name = tenant.to_string();
        self.next_initial_sync += 1;
        let request = self.next_initial_sync;
        self.initial_sync.insert(name.clone(), (request, false));
        if std::thread::Builder::new()
            .name("vault-first-sync".into())
            .spawn(move || {
                let result = fetch_snapshot(backend.as_ref());
                let _ = inbox.send(Input::InitialSync(name, request, result));
            })
            .is_err()
        {
            self.initial_sync.remove(tenant);
            if let Some(space) = self.spaces.get_mut(tenant) {
                space.syncing = false;
            }
        }
    }

    fn initial_sync_ready(&mut self, tenant: &str, request: u64, result: Result<SyncSnapshot, ApiError>) {
        let Some(&(current, stale)) = self.initial_sync.get(tenant) else { return };
        if current != request {
            return;
        }
        self.initial_sync.remove(tenant);
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        let Some(session) = space.session.as_mut().filter(|_| space.syncing) else { return };
        if session.locked() {
            return;
        }
        if stale {
            self.begin_initial_sync(tenant);
            return;
        }
        let synced = result.map_err(VaultError::Api).and_then(|snapshot| space.vaults.apply_snapshot(session, snapshot)).map_err(|e| message(&e));
        let synced = synced.map(|report| {
            space.record(report);
            space.reopen();
        });
        self.finish_open(tenant, synced);
    }

    fn finish_open(&mut self, tenant: &str, synced: Result<(), String>) {
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        space.syncing = false;
        let (_, notice) = space.upload_outbox();
        space.vaults.learn_bases();
        self.recheck(false);
        match synced {
            Ok(()) => {
                if self.current.as_deref() == Some(tenant)
                    && let Some(notice) = notice
                {
                    self.say(notice);
                }
                self.offer_identities(tenant);
            }
            Err(e) => self.say(msg_with("syncFailedLocalCopy", &[("reason", &e)])),
        }
    }

    fn tick(&mut self) {
        let mut locked = false;
        for space in self.spaces.values_mut() {
            if space.session.as_mut().is_some_and(Session::locked) {
                space.lock();
                space.refresh_unlock(self.clock.as_ref());
                locked = true;
            }
        }
        if locked {
            self.recheck(false);
        }
        if self.clock.now() >= self.workspace_retry_at
            && let Some(tenant) = self.current.clone()
        {
            self.retry_workspace(&tenant);
        }
        if self.clock.now() >= self.next_sync && self.spaces.values().any(|space| space.session.is_some()) {
            self.refresh_unlocked();
        }
    }

    fn account(&mut self) -> AccountView {
        let ready = self.phase == Phase::Ready;
        let unlocked_workspaces = if ready {
            self.spaces
                .iter_mut()
                .filter(|(_, space)| space.state == LockState::Unlocked)
                .filter_map(|(id, space)| space.session.as_mut().is_some_and(|session| !session.locked()).then(|| id.clone()))
                .collect()
        } else {
            Vec::new()
        };
        AccountView {
            phase: self.phase,
            person: ready.then(|| self.desktop.person().display().to_string()),
            workspaces: if ready {
                self.desktop.workspaces().into_iter().map(|w| WorkspaceView { id: w.tenant_id, name: w.name }).collect()
            } else {
                Vec::new()
            },
            unlocked_workspaces,
            current: self.current.clone(),
            locale: self.locale.clone().filter(|_| ready),
        }
    }

    fn screen(&mut self) -> ScreenView {
        let touch_id = self.config.access_group.is_some();
        if let Some(reason) = &self.unavailable {
            let mut view = screen(LockState::Unavailable { reason: reason.clone() });
            view.syncing = self.workspace_check.is_some();
            return view;
        }
        let sort = self.sort;
        let tenant = self.current.clone().unwrap_or_default();
        let opened: Vec<ItemRef> =
            self.opened.iter().filter(|(t, ..)| *t == tenant).map(|(_, vault, id)| ItemRef { vault: vault.clone(), id: id.clone() }).collect();
        let checking = self.workspace_check.is_some();
        let locale = self.locale.clone();
        let clock = Arc::clone(&self.clock);
        let binding = self.desktop.sign_in_id(&tenant);
        let mut view = match self.space() {
            Some(space) => {
                let mut view = space.view(touch_id, sort, &opened, locale.as_deref());
                if let Some(binding) = binding
                    && let Ok(Some((key, due))) = space.vaults.device.security_key(&space.scope, &binding, clock.as_ref())
                {
                    view.security_key = Some(key);
                    view.security_key_due = due.map(|due| match due {
                        Due::Restarted => PasswordDue::Restarted,
                        Due::Expired => PasswordDue::Expired,
                    });
                }
                view.security_key_enrollable = space.session.as_ref().is_some_and(Session::used_password);
                view
            }
            None => screen(LockState::Loading),
        };
        view.syncing |= checking;
        view
    }

    fn publish(&mut self) {
        if self.shared.access_token().is_none() {
            return;
        }
        let account = self.account();
        let screen = self.screen();
        let quick = self.quick_view();
        let manage = self.space().and_then(Space::manage_view);
        let importing = self.space().and_then(Space::import_view);
        let trash = self.space().and_then(Space::trash_view);
        let history = self.space().and_then(Space::history_view);
        let windows = self.window_views();
        let changed = {
            let mut views = self.shared.views();
            if views.lock_pending {
                return;
            }
            let changed = views.account != account
                || views.screen != screen
                || views.quick != quick
                || views.watchtower != self.watchtower
                || views.manage != manage
                || views.importing != importing
                || views.trash != trash
                || views.history != history
                || views.windows != windows;
            views.account = account;
            views.screen = screen;
            views.quick = quick;
            views.watchtower = self.watchtower.clone();
            views.manage = manage;
            views.importing = importing;
            views.trash = trash;
            views.history = history;
            views.windows = windows;
            changed
        };
        if (changed || self.notify)
            && let Some(listener) = &self.listener
        {
            self.notify = false;
            listener.changed();
        }
    }
}
