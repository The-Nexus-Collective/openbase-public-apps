use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};

use crate::backend::{GrantRecord, ItemRecord, VaultRecord};
use crate::bridge::{Field, FieldDraft, ItemKind, LinkDraft, SectionDraft};
use crate::core::{apply, blank, draft, item_view};
use crate::crypto::{Ciphertext, Error, GrantContext, Identity, ItemContext, VaultKey, random_uuid};
use crate::device::{Access, Device, DeviceStore, Scope, Slot};
use crate::fake::Fake;
use crate::item::{MAX_ITEM_TEXT, parse_contents};
use crate::sealing::{VaultAvatar, VaultLabel, name_context, seal};
use crate::session::{DEFAULT_IDLE, Session};
use crate::session_tests::{ManualClock, MemoryStore, PASSWORD, Person, person};
use crate::store::Store;
use crate::vaults::{Creation, Secret, VaultError, Vaults};

pub(crate) struct World {
    pub(crate) fake: Arc<Fake>,
    pub(crate) me: Person,
    pub(crate) clock: Arc<ManualClock>,
    pub(crate) trust: MemoryStore,
}

pub(crate) fn scope() -> Scope {
    Scope { workspace: "w".into(), person: "me".into() }
}

pub(crate) fn world() -> World {
    let me = person("me");
    let fake = Arc::new(Fake::default());
    fake.state().me = "me".into();
    fake.state().profiles.insert("me".into(), me.profile.clone());
    World { fake, me, clock: Arc::new(ManualClock::default()), trust: MemoryStore::default() }
}

impl World {
    pub(crate) fn session(&self) -> Session {
        Session::new(Identity::unlock(&self.me.profile, "me", PASSWORD).unwrap(), DEFAULT_IDLE, self.clock.clone()).unwrap()
    }

    pub(crate) fn vaults(&self, store: Store) -> Vaults<&MemoryStore> {
        Vaults::new(scope(), self.fake.clone(), store, Device::new(&self.trust))
    }

    pub(crate) fn vault(&self, owner: &Person, members: &[(&Person, &str)], name: &str) -> (String, VaultKey) {
        let key_id = random_uuid().unwrap();
        let key = VaultKey::create(&key_id, 1).unwrap();
        let label = VaultLabel { description: None, name: name.into(), avatar: VaultAvatar { color: "blue".into(), icon: "lock".into() } };
        let encrypted_name = serde_json::to_string(&seal(&key, &label, &name_context(&key_id, 1)).unwrap()).unwrap();
        let mut state = self.fake.state();
        let id = state.id("vault");
        let owner_id = owner.profile.person_id.clone();
        let role = |role: &str| Some(members.iter().filter(|(_, r)| *r == role).map(|(p, _)| p.profile.person_id.clone()).collect());
        state.vaults.insert(
            id.clone(),
            VaultRecord {
                id: id.clone(),
                version: 1,
                owner: owner_id.clone(),
                kind: "shared".into(),
                key_id: key_id.clone(),
                encrypted_name,
                key_version: 1,
                pending_key_version: None,
                rotation_required: false,
                editors: role("editor"),
                viewers: role("viewer"),
            },
        );
        for recipient in std::iter::once(owner).chain(members.iter().map(|(p, _)| *p)) {
            let recipient_id = recipient.profile.person_id.clone();
            let context = GrantContext { vault_id: key_id.clone(), key_version: 1, recipient_id: recipient_id.clone() };
            let wrapped = owner.identity.grant(&key, recipient.identity.public_key(), &context).unwrap();
            state.grants.push(GrantRecord {
                vault: id.clone(),
                recipient: recipient_id,
                sender: owner_id.clone(),
                wrapped_key: serde_json::to_string(&wrapped).unwrap(),
                key_version: 1,
            });
        }
        state.profiles.insert(owner_id, owner.profile.clone());
        (id, key)
    }

    pub(crate) fn put(&self, vault: &str, key: &VaultKey, contents: Value) -> String {
        let key_id = random_uuid().unwrap();
        let payload = sealed(key, &key_id, 1, &contents);
        let mut state = self.fake.state();
        let id = state.id("item");
        state.items.insert(
            id.clone(),
            ItemRecord { id: id.clone(), version: 1, vault: vault.into(), key_id, key_version: 1, payload, created_at: None, updated_at: None },
        );
        id
    }

    pub(crate) fn reseal(&self, item: &str, key: &VaultKey, contents: Value) {
        let mut state = self.fake.state();
        let mut record = state.items[item].clone();
        record.version += 1;
        record.payload = sealed(key, &record.key_id, record.version, &contents);
        state.vaults.get_mut(&record.vault).unwrap().version += 1;
        state.items.insert(item.into(), record);
    }

    pub(crate) fn server_item(&self, item: &str, key: &VaultKey) -> Value {
        let record = self.fake.state().items[item].clone();
        let envelope: Ciphertext = serde_json::from_str(&record.payload).unwrap();
        let context =
            ItemContext { vault_id: key.vault_id().into(), item_id: record.key_id, key_version: record.key_version, revision: record.version };
        serde_json::from_slice(&key.decrypt(&envelope, &context).unwrap()).unwrap()
    }

    fn saves(&self) -> usize {
        self.fake.state().calls.iter().filter(|c| *c == "saveItem").count()
    }
}

fn sealed(key: &VaultKey, item_key: &str, revision: u64, contents: &Value) -> String {
    let context = ItemContext { vault_id: key.vault_id().into(), item_id: item_key.into(), key_version: key.key_version(), revision };
    serde_json::to_string(&seal(key, contents, &context).unwrap()).unwrap()
}

fn login(title: &str, username: &str, password: &str) -> Value {
    json!({ "title": title, "kind": "login", "username": username, "password": password, "url": "https://example.com", "notes": "" })
}

fn titles(vaults: &mut Vaults<&MemoryStore>, session: &mut Session, vault: &str) -> Vec<String> {
    vaults.items(session, vault).into_iter().map(|item| item.title).collect()
}

#[test]
fn lists_every_page_and_names_the_vault() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    for n in 0..205 {
        world.put(&vault, &key, login(&format!("Site {n:03}"), "ana", "pw"));
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    assert_eq!(vaults.load(&mut session, &vault).unwrap(), Access::Opened);
    let shown = titles(&mut vaults, &mut session, &vault);
    assert_eq!(shown.len(), 205);
    assert_eq!(shown[204], "Site 204");
    let first_page_end = world.fake.state().items.keys().nth(199).unwrap().clone();
    let calls: Vec<String> = world.fake.state().calls.iter().filter(|c| c.starts_with("listItems")).cloned().collect();
    assert_eq!(calls, [format!("listItems {vault} -"), format!("listItems {vault} {first_page_end}")]);
    let views = vaults.vaults(&mut session);
    assert_eq!((views[0].name.as_str(), views[0].editable), ("Personal", true));
}

#[test]
fn the_cache_holds_only_ciphertext_and_opens_without_the_server() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vault.sqlite");
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Name-0b6c");
    world.put(&vault, &key, login("Title-7f3a", "user-91c2", "pw-5d8e"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::open(&path).unwrap());
    vaults.load(&mut session, &vault).unwrap();
    vaults.create(&mut session, &vault, parse_contents(login("Title-c41d", "user-3e7a", "pw-44f0")).unwrap()).unwrap();
    drop(vaults);

    let mut bytes = Vec::new();
    for file in std::fs::read_dir(dir.path()).unwrap() {
        bytes.extend(std::fs::read(file.unwrap().path()).unwrap());
    }
    assert!(bytes.windows(vault.len()).any(|w| w == vault.as_bytes()));
    for secret in ["Name-0b6c", "Title-7f3a", "user-91c2", "pw-5d8e", "Title-c41d", "user-3e7a", "pw-44f0"] {
        assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()), "{secret} is in the cache");
    }

    let offline = World { fake: Arc::new(Fake::default()), ..world };
    let mut session = offline.session();
    let mut vaults = offline.vaults(Store::open(&path).unwrap());
    let report = vaults.cached(&mut session).unwrap();
    assert_eq!(report, [(vault.clone(), Ok(Access::Opened))]);
    assert_eq!(titles(&mut vaults, &mut session, &vault), ["Title-7f3a", "Title-c41d"]);
    assert!(offline.fake.state().calls.is_empty());
}

#[test]
fn an_older_or_forked_revision_is_refused_and_marks_outlive_deletion() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Bank", "ana", "pw-1"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let first = world.fake.state().items[&item].clone();
    vaults.edit(&mut session, &vault, &item, |c| c.password = "pw-2".into()).unwrap();
    let second = world.fake.state().items[&item].clone();
    assert_eq!(second.version, 2);

    world.fake.state().items.insert(item.clone(), first.clone());
    assert_eq!(vaults.load(&mut session, &vault), Err(VaultError::Older));
    assert_eq!(VaultError::Older.to_string(), crate::text::msg("itemOlder"));

    let forked = ItemRecord { payload: sealed(&key, &second.key_id, 2, &login("Bank", "ana", "pw-evil")), ..second.clone() };
    world.fake.state().items.insert(item.clone(), forked);
    assert_eq!(vaults.load(&mut session, &vault), Err(VaultError::RevisionConflict));

    world.fake.state().items.insert(item.clone(), second.clone());
    vaults.load(&mut session, &vault).unwrap();
    world.fake.state().items.remove(&item);
    vaults.load(&mut session, &vault).unwrap();
    assert!(vaults.items(&mut session, &vault).is_empty());
    assert_eq!(vaults.store.revision(&scope(), key.vault_id(), &second.key_id).unwrap().map(|(r, _)| r), Some(2));
    world.fake.state().items.insert(item.clone(), first);
    assert_eq!(vaults.load(&mut session, &vault), Err(VaultError::Older));
}

#[test]
fn lost_access_forgets_the_vault_but_keeps_its_key_version_and_revision_marks() {
    let world = world();
    let named = [
        ("Alpha", world.vault(&world.me, &[], "Alpha")),
        ("Beta", world.vault(&world.me, &[], "Beta")),
        ("Gamma", world.vault(&world.me, &[], "Gamma")),
    ];
    let items: Vec<String> = named.iter().map(|(_, (vault, key))| world.put(vault, key, login("Item", "ana", "pw-1"))).collect();
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    let mut first = Vec::new();
    for ((_, (vault, _)), item) in named.iter().zip(&items) {
        vaults.load(&mut session, vault).unwrap();
        first.push(world.fake.state().items[item].clone());
        vaults.edit(&mut session, vault, item, |c| c.password = "pw-2".into()).unwrap();
    }
    let [(_, (alpha, _)), (_, (beta, _)), (_, (gamma, _))] = &named;
    let records: Vec<VaultRecord> = named.iter().map(|(_, (vault, _))| world.fake.state().vaults[vault].clone()).collect();
    let grants = world.fake.state().grants.clone();

    world.fake.state().grants.retain(|g| g.vault != *alpha);
    assert_eq!(vaults.load(&mut session, alpha), Err(VaultError::NoAccess("Alpha".into())));
    world.fake.state().vaults.remove(beta);
    assert_eq!(vaults.load(&mut session, beta), Err(VaultError::NoAccess("Beta".into())));
    world.fake.state().vaults.remove(gamma);
    let report = vaults.sync(&mut session).unwrap();
    assert!(report.contains(&(gamma.clone(), Err(VaultError::NoAccess("Gamma".into())))));
    assert_eq!(VaultError::NoAccess("Gamma".into()).to_string(), crate::text::msg_with("noAccessTo", &[("vault", "Gamma")]));

    for ((_, (vault, key)), old) in named.iter().zip(&first) {
        assert_eq!(vaults.store.vault(&scope(), vault).unwrap(), None);
        assert!(vaults.store.items(&scope(), vault).unwrap().is_empty());
        assert!(vaults.items(&mut session, vault).is_empty());
        assert_eq!(session.vault(key.vault_id(), 1).err(), Some(Error::Locked));
        assert_eq!(world.trust.version(&scope(), key.vault_id()), Some(1));
        assert_eq!(vaults.store.revision(&scope(), key.vault_id(), &old.key_id).unwrap().map(|(r, _)| r), Some(2));
    }
    assert!(vaults.cached(&mut session).unwrap().is_empty());

    {
        let mut state = world.fake.state();
        for record in &records {
            state.vaults.insert(record.id.clone(), record.clone());
        }
        state.grants = grants;
        for old in &first {
            state.items.insert(old.id.clone(), old.clone());
        }
    }
    for (_, (vault, _)) in &named {
        assert_eq!(vaults.load(&mut session, vault), Err(VaultError::Older));
    }
}

#[test]
fn signing_out_drops_the_cache_and_removing_the_workspace_drops_everything() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Bank", "ana", "pw"));
    let elsewhere = Scope { workspace: "other".into(), person: "me".into() };
    let store = Store::memory();
    store.mark(&elsewhere, "k", "i", 1, "d").unwrap();
    let mut session = world.session();
    let mut vaults = world.vaults(store);
    vaults.load(&mut session, &vault).unwrap();
    let key_id = world.fake.state().items[&item].key_id.clone();
    (&world.trust).write(&scope(), Slot::UnlockKey, b"unlock").unwrap();

    vaults.sign_out(&mut session).unwrap();
    assert!(session.locked());
    assert_eq!((&world.trust).read(&scope(), Slot::UnlockKey).unwrap(), None);
    assert_eq!(world.trust.version(&scope(), key.vault_id()), Some(1));
    assert_eq!(vaults.store.vault(&scope(), &vault).unwrap(), None);
    assert!(vaults.store.items(&scope(), &vault).unwrap().is_empty());
    assert!(vaults.store.revision(&scope(), key.vault_id(), &key_id).unwrap().is_some());

    let mut session = world.session();
    vaults.load(&mut session, &vault).unwrap();
    vaults.remove_workspace(&mut session).unwrap();
    assert!(session.locked());
    assert_eq!(world.trust.version(&scope(), key.vault_id()), None);
    assert_eq!(vaults.store.vault(&scope(), &vault).unwrap(), None);
    assert!(vaults.store.items(&scope(), &vault).unwrap().is_empty());
    assert_eq!(vaults.store.revision(&scope(), key.vault_id(), &key_id).unwrap(), None);
    assert!(vaults.store.revision(&elsewhere, "k", "i").unwrap().is_some());
}

#[test]
fn syncing_an_open_session_refreshes_remote_changes_before_the_next_edit() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Mine", "ana", "old fixture"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.sync(&mut session).unwrap();

    world.reseal(&item, &key, login("Theirs", "ana", "new fixture"));
    vaults.sync(&mut session).unwrap();
    assert_eq!(titles(&mut vaults, &mut session, &vault), ["Theirs"]);
    vaults.edit(&mut session, &vault, &item, |contents| contents.title = "Renamed".into()).unwrap();
    assert_eq!(world.server_item(&item, &key)["password"], "new fixture");
    assert_eq!(world.server_item(&item, &key)["title"], "Renamed");
}

#[test]
fn a_conflict_reloads_the_vault() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Mine", "ana", "pw"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    world.reseal(&item, &key, login("Theirs", "ana", "pw"));
    assert_eq!(vaults.edit(&mut session, &vault, &item, |c| c.title = "Lost".into()), Err(VaultError::Conflict));
    assert_eq!(titles(&mut vaults, &mut session, &vault), ["Theirs"]);
    vaults.edit(&mut session, &vault, &item, |c| c.title = "Merged".into()).unwrap();
    assert_eq!(world.fake.state().items[&item].version, 3);
    assert_eq!(world.server_item(&item, &key)["title"], "Merged");
}

#[test]
fn a_pending_rotation_makes_the_vault_read_only() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Bank", "ana", "pw"));
    let next = VaultKey::create(key.vault_id(), 2).unwrap();
    {
        let mut state = world.fake.state();
        state.vaults.get_mut(&vault).unwrap().pending_key_version = Some(2);
        let context = GrantContext { vault_id: key.vault_id().into(), key_version: 2, recipient_id: "me".into() };
        let wrapped = world.me.identity.grant(&next, world.me.identity.public_key(), &context).unwrap();
        state.grants.push(GrantRecord {
            vault: vault.clone(),
            recipient: "me".into(),
            sender: "me".into(),
            wrapped_key: serde_json::to_string(&wrapped).unwrap(),
            key_version: 2,
        });
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    assert!(!vaults.items(&mut session, &vault)[0].editable);
    let access = vaults.vaults(&mut session).pop();
    let (listed, contents) = vaults.item(&mut session, &vault, &item).unwrap();
    let view = item_view(listed, contents.as_ref(), &[], access.as_ref());
    assert!(!view.editable && view.read_only.unwrap().contains("vaultRotatingReadOnly"));
    assert_eq!(vaults.edit(&mut session, &vault, &item, |c| c.title = "x".into()), Err(VaultError::ReadOnly));
    assert_eq!(vaults.create(&mut session, &vault, parse_contents(login("New", "", "")).unwrap()), Err(VaultError::ReadOnly));
    assert_eq!(vaults.delete(&mut session, &vault, &item), Err(VaultError::ReadOnly));
    assert_eq!(world.saves(), 0);
}

#[test]
fn saves_new_and_edited_items_with_the_next_revision_and_keeps_unknown_fields() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let mut known = login("Old", "ana", "pw");
    known["custom"] = json!({ "a": 1 });
    known["urls"] = json!([{ "label": "home", "url": "https://a.example", "icon": "x" }]);
    let edited = world.put(&vault, &key, known);
    let card = world.put(&vault, &key, json!({ "title": "Card", "kind": "card", "number": "4111" }));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();

    let created = vaults.create(&mut session, &vault, parse_contents(login("New", "bo", "pw-new")).unwrap()).unwrap();
    assert_eq!(world.fake.state().items[&created].version, 1);
    assert_eq!(world.server_item(&created, &key)["password"], "pw-new");

    vaults.edit(&mut session, &vault, &edited, |c| c.title = "Renamed".into()).unwrap();
    assert_eq!(world.fake.state().items[&edited].version, 2);
    let saved = world.server_item(&edited, &key);
    assert_eq!(saved["title"], "Renamed");
    assert_eq!(saved["custom"], json!({ "a": 1 }));
    assert_eq!(saved["urls"][0]["icon"], "x");

    let before = world.fake.state().items[&card].clone();
    let listed = vaults.items(&mut session, &vault).into_iter().find(|i| i.item == card).unwrap();
    assert_eq!((listed.title.as_str(), listed.editable), ("Card", false));
    assert_eq!(vaults.edit(&mut session, &vault, &card, |c| c.title = "x".into()), Err(VaultError::ReadOnly));
    assert_eq!(world.fake.state().items[&card], before);

    vaults.delete(&mut session, &vault, &created).unwrap();
    assert!(!world.fake.state().items.contains_key(&created));
    assert_eq!(titles(&mut vaults, &mut session, &vault), ["Renamed", "Card"]);
}

#[test]
fn retrying_a_new_item_after_its_reply_is_lost_opens_the_one_saved_item() {
    let world = world();
    let (vault, _) = world.vault(&world.me, &[], "Personal");
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let original = parse_contents(login("Synthetic login", "demo", "test-value")).unwrap();
    let mut attempts = Default::default();
    world.fake.state().lose_next_save_reply = true;

    assert!(matches!(
        vaults.create_from_editor(&mut session, &vault, &mut attempts, original.clone()),
        Err(VaultError::Api(openbase_desktop::ApiError::Network(_)))
    ));
    let id = world.fake.state().items.keys().next().unwrap().clone();
    assert!(matches!(
        vaults.create_from_editor(&mut session, &vault, &mut attempts, original.clone()),
        Ok(Creation::Saved(found)) if found == id
    ));

    let mut revised = original.clone();
    revised.title = "My revised synthetic login".into();
    assert!(matches!(
        vaults.create_from_editor(&mut session, &vault, &mut attempts, revised),
        Ok(Creation::Changed(found)) if found == id
    ));
    assert_eq!(titles(&mut vaults, &mut session, &vault), ["Synthetic login"]);
    assert_eq!(world.saves(), 1);
    assert_eq!(world.fake.state().items[&id].version, 1);

    // An intentionally opened second editor is a separate creation, even with the same title.
    let mut second = Default::default();
    assert!(matches!(
        vaults.create_from_editor(&mut session, &vault, &mut second, original),
        Ok(Creation::Saved(found)) if found != id
    ));
    assert_eq!(world.fake.state().items.len(), 2);
}

#[test]
fn text_over_the_limit_is_refused_before_sealing() {
    let world = world();
    let (vault, _) = world.vault(&world.me, &[], "Personal");
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let mut contents = parse_contents(login("Long", "", "")).unwrap();
    contents.notes = "x".repeat(MAX_ITEM_TEXT);
    assert_eq!(vaults.create(&mut session, &vault, contents), Err(VaultError::Crypto(Error::TextTooLarge)));
    assert_eq!(world.saves(), 0);
}

#[test]
fn search_finds_titles_without_secrets_and_copy_gives_one_value() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let bank = world.put(&vault, &key, login("My Bank", "ana@bank.example", "pw-a1b2"));
    world.put(&vault, &key, login("Mail", "ana", "pw-c3d4"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();

    let found = vaults.search(&mut session, "BANK");
    assert_eq!(found.len(), 1);
    assert_eq!((found[0].item.as_str(), found[0].title.as_str(), found[0].detail.as_str()), (bank.as_str(), "My Bank", "ana@bank.example"));
    assert!(!format!("{found:?}").contains("pw-"));
    assert!(vaults.search(&mut session, "pw-a1b2").is_empty());
    assert_eq!(vaults.copy(&mut session, &vault, &bank, Secret::Password).unwrap().as_str(), "pw-a1b2");

    world.clock.advance(DEFAULT_IDLE + Duration::from_secs(1));
    assert!(vaults.search(&mut session, "bank").is_empty());
    assert_eq!(vaults.copy(&mut session, &vault, &bank, Secret::Password), Err(VaultError::Crypto(Error::Locked)));
}

#[test]
fn a_vault_from_an_unverified_owner_opens_after_confirming() {
    let world = world();
    let owner = person("owner");
    let (vault, key) = world.vault(&owner, &[(&world.me, "viewer")], "Team");
    world.put(&vault, &key, login("Shared", "team", "pw"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    assert!(matches!(vaults.load(&mut session, &vault).unwrap(), Access::NeedsVerification { .. }));
    assert!(vaults.items(&mut session, &vault).is_empty());
    assert_eq!(vaults.confirm(&mut session, &vault).unwrap(), Access::Opened);
    let items = vaults.items(&mut session, &vault);
    assert_eq!((items[0].title.as_str(), items[0].editable), ("Shared", false));
}

#[test]
fn a_draft_edits_known_fields_and_keeps_everything_else() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let mut known = login("Server", "root", "pw-old");
    known["custom"] = json!({ "a": 1 });
    known["urls"] = json!([{ "label": "admin", "url": "https://admin.example", "icon": "x" }]);
    known["sections"] = json!([{ "title": "", "fields": [
        { "label": "PIN", "value": "1234", "concealed": true, "kind": "pin" },
        { "label": "Host", "value": "db.example", "concealed": false },
        { "label": "Empty", "value": "", "concealed": false }
    ], "extra": true }]);
    let item = world.put(&vault, &key, known);
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();

    let (_, contents) = vaults.item(&mut session, &vault, &item).unwrap();
    let mut edited = draft(&contents.unwrap());
    edited.title = "  Server 2 ".into();
    edited.password = "pw-new".into();
    edited.urls[0].url = "https://admin2.example".into();
    edited.sections[0].fields[0].value = "9876".into();
    edited.tags = vec![" ops ".into(), String::new()];
    vaults.edit(&mut session, &vault, &item, |c| apply(edited, c)).unwrap();

    let saved = world.server_item(&item, &key);
    assert_eq!((saved["title"].as_str(), saved["password"].as_str()), (Some("Server 2"), Some("pw-new")));
    assert_eq!(saved["custom"], json!({ "a": 1 }));
    assert_eq!(saved["urls"][0], json!({ "label": "admin", "url": "https://admin2.example", "icon": "x" }));
    assert_eq!(saved["sections"][0]["fields"][0], json!({ "label": "PIN", "value": "9876", "concealed": true, "kind": "pin" }));
    assert_eq!(saved["sections"][0]["extra"], true);
    assert_eq!(saved["tags"], json!(["ops"]));

    let mut note = blank();
    let mut fresh = draft(&note);
    fresh.title = "Wi-Fi".into();
    fresh.kind = ItemKind::Note;
    fresh.notes = "guest / hunter2".into();
    apply(fresh, &mut note);
    let created = vaults.create(&mut session, &vault, note).unwrap();
    assert_eq!(
        world.server_item(&created, &key),
        json!({
            "title": "Wi-Fi", "kind": "note", "username": "", "password": "", "url": "", "notes": "guest / hunter2", "favorite": false,
            "type": "", "urls": [], "totp": "", "tags": [], "sections": []
        })
    );
}

#[test]
fn a_draft_adds_moves_renames_and_removes_fields_and_sections() {
    let mut contents = blank();
    let mut start = draft(&contents);
    start.sections = vec![SectionDraft {
        title: "Card".into(),
        fields: vec![
            FieldDraft {
                label: "PIN".into(),
                value: "1234".into(),
                concealed: true,
                origin: None,
                kind: String::new(),
                id: String::new(),
                expiry_alert: false,
            },
            FieldDraft {
                label: "Bank".into(),
                value: "Example".into(),
                concealed: false,
                origin: None,
                kind: String::new(),
                id: String::new(),
                expiry_alert: false,
            },
        ],
        origin: None,
    }];
    apply(start, &mut contents);
    contents.sections[0].fields[0].extra.insert("kind".into(), json!("pin"));
    contents.sections[0].extra.insert("collapsed".into(), json!(true));

    let mut edited = draft(&contents);
    edited.sections[0].fields.swap(0, 1);
    edited.sections[0].fields[1].label = " Card PIN ".into();
    edited.sections[0].fields[0].concealed = true;
    edited.sections[0].fields.push(FieldDraft {
        label: "Expiry".into(),
        value: "12/29".into(),
        concealed: false,
        origin: None,
        kind: String::new(),
        id: String::new(),
        expiry_alert: false,
    });
    edited.sections[0].fields.push(FieldDraft {
        label: " ".into(),
        value: String::new(),
        concealed: false,
        origin: None,
        kind: String::new(),
        id: String::new(),
        expiry_alert: false,
    });
    edited.sections.insert(
        0,
        SectionDraft {
            title: " Server ".into(),
            fields: vec![FieldDraft {
                label: "Host".into(),
                value: "db.example".into(),
                concealed: false,
                origin: None,
                kind: String::new(),
                id: String::new(),
                expiry_alert: false,
            }],
            origin: None,
        },
    );
    edited.sections.push(SectionDraft { title: "Empty".into(), fields: Vec::new(), origin: None });
    apply(edited, &mut contents);

    let saved = serde_json::to_value(&contents).unwrap();
    assert_eq!(
        saved["sections"],
        json!([
            { "title": "Server", "fields": [{ "label": "Host", "value": "db.example", "concealed": false }] },
            { "title": "Card", "collapsed": true, "fields": [
                { "label": "Bank", "value": "Example", "concealed": true },
                { "label": "Card PIN", "value": "1234", "concealed": true, "kind": "pin" },
                { "label": "Expiry", "value": "12/29", "concealed": false }
            ] }
        ])
    );

    let mut emptied = draft(&contents);
    emptied.sections.remove(1);
    emptied.sections[0].fields.clear();
    apply(emptied, &mut contents);
    assert!(contents.sections.is_empty());
}

#[test]
fn a_draft_adds_and_removes_websites_and_keeps_what_it_does_not_know_on_the_ones_it_keeps() {
    let mut contents = parse_contents(json!({
        "title": "Bank", "kind": "login", "username": "ana", "password": "pw", "url": "https://bank.example", "notes": "",
        "urls": [{ "label": "Old", "url": "https://old.example", "mode": "exact" }, { "label": "App", "url": "https://app.example", "mode": "host" }]
    }))
    .unwrap();
    let mut edited = draft(&contents);
    assert_eq!(edited.urls.iter().map(|l| l.origin).collect::<Vec<_>>(), [Some(0), Some(1)]);
    edited.urls.remove(0);
    edited.urls.push(LinkDraft { label: " Sign in ".into(), url: "https://login.example".into(), origin: None, fill: String::new() });
    edited.urls.push(LinkDraft { label: "Blank".into(), url: "  ".into(), origin: None, fill: String::new() });
    apply(edited, &mut contents);
    assert_eq!(
        serde_json::to_value(&contents).unwrap()["urls"],
        json!([{ "label": "App", "url": "https://app.example", "mode": "host" }, { "label": "Sign in", "url": "https://login.example" }])
    );
}

#[test]
fn a_custom_field_keeps_the_type_it_was_added_with() {
    let mut contents = blank();
    let mut edited = draft(&contents);
    let field = |label: &str, value: &str, concealed: bool, kind: &str| FieldDraft {
        label: label.into(),
        value: value.into(),
        concealed,
        origin: None,
        kind: kind.into(),
        id: String::new(),
        expiry_alert: false,
    };
    edited.sections = vec![SectionDraft {
        title: String::new(),
        fields: vec![
            field("password", "hunter2", true, "password"),
            field("website", "https://a.example", false, "url"),
            field("email", "a@b.example", false, "email"),
            field("phone", "+47 123", false, "phone"),
            field("date", "2026-11-26", false, "date"),
            field("one-time password", "otpauth://totp/A?secret=JBSWY3DPEHPK3PXP", true, "otp"),
        ],
        origin: None,
    }];
    apply(edited, &mut contents);
    let kinds: Vec<String> = draft(&contents).sections[0].fields.iter().map(|f| f.kind.clone()).collect();
    assert_eq!(kinds, ["password", "url", "email", "phone", "date", "otp"]);
    assert_eq!(crate::core::codes(&contents).len(), 1);
}

#[test]
fn the_item_view_carries_the_server_timestamps() {
    let record: ItemRecord = serde_json::from_value(json!({
        "id": "i", "version": 2, "vault": "v", "keyId": "k", "keyVersion": 1, "payload": "p",
        "createdAt": "2026-11-01T09:00:00.000Z", "updatedAt": "2026-11-20T17:30:00.000Z", "createdBy": "someone"
    }))
    .unwrap();
    assert_eq!(record.created_at.as_deref(), Some("2026-11-01T09:00:00.000Z"));
    assert_eq!(record.updated_at.as_deref(), Some("2026-11-20T17:30:00.000Z"));

    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Bank", "ana", "pw"));
    let bare = world.put(&vault, &key, login("Shop", "ana", "pw"));
    {
        let mut state = world.fake.state();
        let stored = state.items.get_mut(&item).unwrap();
        stored.created_at = record.created_at.clone();
        stored.updated_at = record.updated_at.clone();
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let access = vaults.vaults(&mut session).pop();
    let (listed, contents) = vaults.item(&mut session, &vault, &item).unwrap();
    let view = item_view(listed, contents.as_ref(), &[], access.as_ref());
    assert_eq!((view.created.as_deref(), view.modified.as_deref()), (Some("2026-11-01T09:00:00.000Z"), Some("2026-11-20T17:30:00.000Z")));
    let (listed, contents) = vaults.item(&mut session, &vault, &bare).unwrap();
    let view = item_view(listed, contents.as_ref(), &[], access.as_ref());
    assert_eq!((view.created, view.modified), (None, None));
}

#[test]
fn the_item_view_holds_concealed_values_back_until_shown() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let mut known = login("Server", "root", "pw-secret");
    known["totp"] = json!("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    known["sections"] = json!([{ "title": "", "fields": [
        { "label": "PIN", "value": "1234", "concealed": true },
        { "label": "Empty", "value": "", "concealed": false },
        { "label": "Host", "value": "db.example", "concealed": false }
    ] }]);
    let item = world.put(&vault, &key, known);
    let card = world.put(&vault, &key, json!({ "title": "Card", "kind": "card", "number": "4111" }));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let access = vaults.vaults(&mut session).pop();

    let (listed, contents) = vaults.item(&mut session, &vault, &item).unwrap();
    let hidden = item_view(listed.clone(), contents.as_ref(), &[], access.as_ref());
    assert!(!format!("{hidden:?}").contains("pw-secret") && !format!("{hidden:?}").contains("1234") && !format!("{hidden:?}").contains("GEZD"));
    assert!(hidden.has_password && hidden.has_totp && hidden.editable && hidden.read_only.is_none());
    assert_eq!(hidden.links[0].url, "https://example.com");
    assert_eq!(hidden.links[0].label, crate::text::msg("editor.website"));
    assert_eq!(hidden.sections[0].title, crate::text::msg("item.details"));
    assert_eq!(hidden.sections[0].fields[1].label, "Host");
    let fields: Vec<_> = hidden.sections[0].fields.iter().map(|f| (f.index, f.value.as_deref())).collect();
    assert_eq!(fields, [(0, None), (2, Some("db.example"))]);
    assert_eq!(vaults.copy(&mut session, &vault, &item, Secret::Field { section: 0, field: 0 }).unwrap().as_str(), "1234");

    let shown = item_view(listed, contents.as_ref(), &[Field::Password, Field::Concealed { section: 0, field: 0 }], access.as_ref());
    assert_eq!(shown.password.as_deref(), Some("pw-secret"));
    assert_eq!(shown.sections[0].fields[0].value.as_deref(), Some("1234"));

    let (listed, contents) = vaults.item(&mut session, &vault, &card).unwrap();
    let unknown = item_view(listed, contents.as_ref(), &[], access.as_ref());
    assert!(!unknown.supported && !unknown.editable && unknown.read_only.is_some());
}
