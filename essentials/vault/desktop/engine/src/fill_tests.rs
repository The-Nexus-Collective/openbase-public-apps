use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::autofill::{AutoFill, FillError, FillUnlock};
use crate::backend::Server;
use crate::crypto::{Error, LockedProfile, VaultKey};
use crate::device::{Device, DeviceStore, Scope, Slot};
use crate::fill::{Browse, Credential, Failure, Offline, Unlock, Want, fill, unlock};
use crate::matching::{ServiceKind, record, service};
use crate::session_tests::{MemoryStore, PASSWORD, person};
use crate::store::{CachedProfile, Store};
use crate::totp;
use crate::vaults::Vaults;
use crate::vaults_tests::{World, scope, world};

const SECRET: &str = "JBSWY3DPEHPK3PXP";
pub(crate) const NOW: u64 = 1_700_000_000;

pub(crate) struct Strict<'a>(&'a MemoryStore);

impl DeviceStore for Strict<'_> {
    fn read(&self, scope: &Scope, slot: Slot) -> Result<Option<Zeroizing<Vec<u8>>>, Error> {
        (&self.0).read(scope, slot)
    }

    fn write(&self, _: &Scope, _: Slot, _: &[u8]) -> Result<(), Error> {
        panic!("the extension wrote to the keychain")
    }

    fn delete(&self, _: &Scope, _: Slot) -> Result<(), Error> {
        panic!("the extension deleted from the keychain")
    }

    fn delete_workspace(&self, _: &str) -> Result<(), Error> {
        panic!("the extension deleted from the keychain")
    }
}

fn login(title: &str, username: &str, password: &str, url: &str) -> Value {
    json!({ "title": title, "kind": "login", "username": username, "password": password, "url": url, "notes": "", "totp": SECRET })
}

pub(crate) struct Mac {
    pub(crate) world: World,
    pub(crate) dir: tempfile::TempDir,
    pub(crate) trust: &'static MemoryStore,
    pub(crate) app: Vaults<&'static MemoryStore>,
    pub(crate) vault: String,
    pub(crate) key: VaultKey,
    pub(crate) bank: String,
    pub(crate) mail: String,
}

pub(crate) fn path(dir: &Path) -> PathBuf {
    dir.join("vault-example.com.sqlite")
}

pub(crate) fn mac() -> Mac {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let bank = world.put(&vault, &key, login("Bank", "ana", "bank-pw", "https://www.bank.com/login"));
    let mail = world.put(&vault, &key, login("Mail", "ana@mail.com", "mail-pw", "https://mail.example.com"));
    world.put(&vault, &key, json!({ "title": "Note", "kind": "note", "username": "", "password": "", "url": "https://bank.com", "notes": "x" }));
    let dir = tempfile::tempdir().unwrap();
    let trust: &'static MemoryStore = Box::leak(Box::default());
    let mut app = Vaults::new(scope(), world.fake.clone(), Store::open(&path(dir.path())).unwrap(), Device::new(trust));
    let mut session = world.session();
    app.sync(&mut session).unwrap();
    app.store.keep_profile(&scope(), "Acme", &world.me.profile).unwrap();
    Mac { world, dir, trust, app, vault, key, bank, mail }
}

impl Mac {
    pub(crate) fn cached(&self) -> CachedProfile {
        Store::open_read_only(&path(self.dir.path())).unwrap().profiles().unwrap().remove(0)
    }

    pub(crate) fn extension(&self) -> Vaults<Strict<'static>> {
        Vaults::new(
            scope(),
            Arc::new(Server::with(Offline)),
            Store::open_read_only(&path(self.dir.path())).unwrap(),
            Device::read_only(Strict(self.trust)),
        )
    }

    fn fill(&self, how: &Unlock, item: &str, want: Want) -> Result<Credential, Failure> {
        let mut vaults = self.extension();
        let mut session = unlock(&vaults.device, &self.cached(), how, self.world.clock.clone())?;
        let filled = fill(&mut vaults, &mut session, &self.vault, item, want, NOW);
        assert!(session.holds_nothing());
        assert!(vaults.open.is_empty());
        filled
    }
}

pub(crate) fn password() -> Unlock {
    Unlock::Password(Zeroizing::new(String::from_utf8(PASSWORD.to_vec()).unwrap()))
}

fn pair(credential: Credential) -> (String, String) {
    match credential {
        Credential::Password { username, password } => (username.to_string(), password.to_string()),
        Credential::Code(code) => ("code".into(), code.to_string()),
    }
}

#[test]
fn the_app_caches_the_profile_it_unlocked_and_sign_out_removes_it() {
    let mut mac = mac();
    assert_eq!(mac.cached(), CachedProfile { scope: scope(), name: "Acme".into(), profile: mac.world.me.profile.clone() });
    mac.app.store.sign_out(&scope()).unwrap();
    assert!(Store::open_read_only(&path(mac.dir.path())).unwrap().profiles().unwrap().is_empty());
}

#[test]
fn signing_out_clears_all_cached_workspaces_on_the_device() {
    let mac = mac();
    let extra = Scope { workspace: "not-opened-this-run".into(), person: "other-member".into() };
    let other_path = mac.dir.path().join("vault-other.example.sqlite");
    let other = Store::open(&other_path).unwrap();
    other.keep_profile(&extra, "Other", &mac.world.me.profile).unwrap();
    mac.trust.write(&scope(), Slot::Identity, b"fixture-one").unwrap();
    mac.trust.write(&extra, Slot::Identity, b"fixture-two").unwrap();

    assert!(crate::core::forget_device_workspaces(mac.dir.path(), &Device::new(mac.trust)));
    assert!(Store::open_read_only(&path(mac.dir.path())).unwrap().profiles().unwrap().is_empty());
    assert!(Store::open_read_only(&other_path).unwrap().profiles().unwrap().is_empty());
    assert!(mac.trust.read(&scope(), Slot::Identity).unwrap().is_none());
    assert!(mac.trust.read(&extra, Slot::Identity).unwrap().is_none());
}

#[test]
fn revoked_workspace_cleanup_preserves_the_other_cached_workspace() {
    let mac = mac();
    let local_path = path(mac.dir.path());
    let revoked = Scope { workspace: "workspace-removed".into(), person: "other-member".into() };
    mac.app.store.keep_profile(&revoked, "Removed", &mac.world.me.profile).unwrap();
    mac.trust.write(&scope(), Slot::UnlockKey, b"fixture-retained").unwrap();
    mac.trust.write(&revoked, Slot::UnlockKey, b"fixture-removed").unwrap();

    assert!(crate::core::forget_revoked_workspace(&local_path, &Device::new(mac.trust), &revoked.workspace));
    let profiles = Store::open_read_only(&local_path).unwrap().profiles().unwrap();
    assert_eq!(profiles.into_iter().map(|profile| profile.scope).collect::<Vec<_>>(), vec![scope()]);
    assert!(mac.trust.read(&revoked, Slot::UnlockKey).unwrap().is_none());
    assert!(mac.trust.read(&scope(), Slot::UnlockKey).unwrap().is_some());
}

#[test]
fn a_password_fill_decrypts_one_item_and_leaves_nothing_unlocked() {
    let mac = mac();
    assert_eq!(pair(mac.fill(&password(), &mac.bank, Want::Password).unwrap()), ("ana".into(), "bank-pw".into()));
    let code = totp::parse(SECRET).unwrap().code(NOW).unwrap().0;
    assert_eq!(pair(mac.fill(&password(), &mac.mail, Want::Code).unwrap()), ("code".into(), code));
}

#[test]
fn a_wrong_password_or_missing_touch_id_does_not_unlock() {
    let mac = mac();
    let wrong = Unlock::Password(Zeroizing::new("not the password".into()));
    assert_eq!(mac.fill(&wrong, &mac.bank, Want::Password).err(), Some(Failure::WrongPassword));
    assert_eq!(mac.fill(&Unlock::TouchId, &mac.bank, Want::Password).err(), Some(Failure::NeedsPassword));
}

#[test]
fn touch_id_uses_the_apps_sign_in_binding_and_profile_stamp() {
    let mac = mac();
    let mut session = mac.world.session();
    Device::new(mac.trust).enable_quick_unlock(&scope(), &mut session, &mac.world.me.profile, "sign-in-1").unwrap();
    assert_eq!(pair(mac.fill(&Unlock::TouchId, &mac.bank, Want::Password).unwrap()), ("ana".into(), "bank-pw".into()));

    let other = person("me");
    mac.app.store.keep_profile(&scope(), "Acme", &LockedProfile { salt: other.profile.salt.clone(), ..mac.world.me.profile.clone() }).unwrap();
    let refused = Some(Failure::Refused(crate::core::crypto_message(Error::ProfileMismatch)));
    assert_eq!(mac.fill(&Unlock::TouchId, &mac.bank, Want::Password).err(), refused);
    assert_eq!(mac.fill(&password(), &mac.bank, Want::Password).err(), refused);
    assert!(Device::new(mac.trust).quick_unlock_enabled(&scope()).unwrap());
}

#[test]
fn a_cached_item_older_than_one_seen_is_refused() {
    let mut mac = mac();
    let old = mac.app.store.item(&scope(), &mac.vault, &mac.bank).unwrap().unwrap();
    mac.world.reseal(&mac.bank, &mac.key, login("Bank", "ana", "new-pw", "https://www.bank.com/login"));
    mac.app.sync(&mut mac.world.session()).unwrap();
    assert_eq!(pair(mac.fill(&password(), &mac.bank, Want::Password).unwrap()).1, "new-pw");
    let held = mac.app.store.vault(&scope(), &mac.vault).unwrap().unwrap();
    let mut items = mac.app.store.items(&scope(), &mac.vault).unwrap();
    items.retain(|item| item.id != mac.bank);
    items.push(old);
    mac.app.store.keep(&scope(), &held, &items).unwrap();
    let older = Failure::Refused(crate::text::msg("itemOlder"));
    assert_eq!(mac.fill(&password(), &mac.bank, Want::Password).err(), Some(older));
}

#[test]
fn a_vault_whose_owner_is_not_verified_gets_no_fills() {
    let mac = mac();
    let owner = person("owner");
    let (shared, key) = mac.world.vault(&owner, &[(&mac.world.me, "viewer")], "Team");
    let item = mac.world.put(&shared, &key, login("Team", "ana", "team-pw", "https://team.com"));
    let mut app = Vaults::new(scope(), mac.world.fake.clone(), Store::open(&path(mac.dir.path())).unwrap(), Device::new(mac.trust));
    app.sync(&mut mac.world.session()).unwrap();
    let mut vaults = mac.extension();
    let mut session = unlock(&vaults.device, &mac.cached(), &password(), mac.world.clock.clone()).unwrap();
    let refused = fill(&mut vaults, &mut session, &shared, &item, Want::Password, NOW).err();
    assert_eq!(refused, Some(Failure::Refused(crate::text::msg("checkSharerFirst"))));
}

#[test]
fn the_picker_lists_matching_logins_first_and_drops_everything_after_a_fill() {
    let mac = mac();
    let vaults = mac.extension();
    let session = unlock(&vaults.device, &mac.cached(), &password(), mac.world.clock.clone()).unwrap();
    let mut browse = Browse::open("w", vaults, session).unwrap();
    let pages = [service(ServiceKind::Url, "https://bank.com/sign-in").unwrap()];
    let rows: Vec<(String, bool)> = browse.rows(&pages, "").into_iter().map(|r| (r.title, r.matched)).collect();
    assert_eq!(rows, [("Bank".into(), true), ("Mail".into(), false)]);
    let found: Vec<String> = browse.rows(&pages, "MAIL").into_iter().map(|r| r.host).collect();
    assert_eq!(found, ["mail.example.com"]);
    let taken = browse.take(&record("w", &mac.vault, &mac.bank), Want::Password, NOW).unwrap();
    assert_eq!(pair(taken), ("ana".into(), "bank-pw".into()));
    assert!(browse.holds_nothing());
    assert!(browse.rows(&pages, "").is_empty());
}

#[test]
fn the_autofill_object_finds_accounts_and_fills_by_record() {
    let mac = mac();
    let autofill = AutoFill::new(mac.dir.path().to_string_lossy().into(), None, 0);
    let accounts = autofill.accounts();
    assert_eq!(accounts.len(), 1);
    assert_eq!((accounts[0].workspace.as_str(), accounts[0].name.as_str(), accounts[0].touch_id), ("w", "Acme", false));
    let how = || FillUnlock::Password { password: String::from_utf8(PASSWORD.to_vec()).unwrap() };
    let filled = autofill.password(record("w", &mac.vault, &mac.bank), how()).unwrap();
    assert_eq!((filled.username.as_str(), filled.password.as_str()), ("ana", "bank-pw"));
    assert!(matches!(autofill.password(record("x", &mac.vault, &mac.bank), how()), Err(FillError::Refused { .. })));
    assert_eq!(autofill.password(record("w", &mac.vault, &mac.bank), FillUnlock::TouchId).err(), Some(FillError::NeedsPassword));
    let picker = autofill.browse("w".into(), how()).unwrap();
    assert_eq!(picker.rows(Vec::new(), String::new()).len(), 2);
    let code = picker.one_time_code(record("w", &mac.vault, &mac.mail)).unwrap();
    assert_eq!(code, totp::parse(SECRET).unwrap().code(crate::core::now()).unwrap().0);
    assert!(picker.rows(Vec::new(), String::new()).is_empty());
}
