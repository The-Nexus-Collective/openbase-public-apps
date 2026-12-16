use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use vault_engine::{
    Access, Actions, Contents, DEFAULT_IDLE, Device, DeviceStore, Error, Http, Identity, MAX_BATCH, MonotonicClock, Report, Role, Rotation, Scope,
    Secret, Server, Session, Slot, Store, VaultAvatar, VaultBackend, VaultError, VaultLabel, VaultRecord, Vaults, default_targets, parse_contents,
    parse_onepux, public_key_fingerprint,
};
use zeroize::Zeroizing;

#[derive(Deserialize)]
struct Person {
    persona: String,
    id: String,
}

#[derive(Deserialize)]
struct Login {
    title: String,
    username: String,
    password: String,
}

#[derive(Deserialize)]
struct Seeded {
    id: String,
    name: String,
    items: BTreeMap<String, Login>,
}

/// The people a test signs in as, and the vaults it seeded: a personal vault of `me`, and a
/// vault `owner` shares with `me` as an editor.
#[derive(Deserialize)]
struct Seed {
    password: String,
    me: Person,
    owner: Person,
    personal: Option<Seeded>,
    shared: Option<Seeded>,
}

#[derive(Serialize)]
struct Made {
    id: String,
    name: String,
    items: BTreeMap<String, (String, String)>,
}

#[derive(Default)]
struct Memory(Mutex<BTreeMap<(String, String, Slot), Vec<u8>>>);

fn key(scope: &Scope, slot: Slot) -> (String, String, Slot) {
    (scope.workspace.clone(), scope.person.clone(), slot)
}

impl DeviceStore for Memory {
    fn read(&self, scope: &Scope, slot: Slot) -> Result<Option<Zeroizing<Vec<u8>>>, Error> {
        Ok(self.0.lock().unwrap().get(&key(scope, slot)).cloned().map(Zeroizing::new))
    }

    fn write(&self, scope: &Scope, slot: Slot, bytes: &[u8]) -> Result<(), Error> {
        self.0.lock().unwrap().insert(key(scope, slot), bytes.to_vec());
        Ok(())
    }

    fn delete(&self, scope: &Scope, slot: Slot) -> Result<(), Error> {
        self.0.lock().unwrap().remove(&key(scope, slot));
        Ok(())
    }

    fn delete_workspace(&self, workspace: &str) -> Result<(), Error> {
        self.0.lock().unwrap().retain(|(w, _, _), _| w != workspace);
        Ok(())
    }
}

struct World {
    seed: Seed,
    backend: Arc<Server<Http>>,
    owner: Http,
}

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set"))
}

fn world() -> World {
    let url = env("OPENBASE_TEST_URL");
    let tokens: BTreeMap<String, String> = serde_json::from_str(&env("OPENBASE_TEST_TOKENS")).unwrap();
    let seed: Seed = serde_json::from_slice(&std::fs::read(env("VAULT_E2E_SEED")).unwrap()).unwrap();
    let backend = Arc::new(Server::with(Http::new(&url, &tokens[&seed.me.persona])));
    let owner = Http::new(&url, &tokens[&seed.owner.persona]);
    World { seed, backend, owner }
}

impl World {
    fn personal(&self) -> &Seeded {
        self.seed.personal.as_ref().expect("the test seeds a personal vault")
    }

    fn shared(&self) -> &Seeded {
        self.seed.shared.as_ref().expect("the test seeds a shared vault")
    }

    fn unlock(&self) -> Session {
        let profile = self.backend.get_profile().unwrap().unwrap();
        let identity = Identity::unlock(&profile, &self.seed.me.id, self.seed.password.as_bytes()).unwrap();
        Session::new(identity, DEFAULT_IDLE, Arc::new(MonotonicClock::default())).unwrap()
    }

    fn engine(&self) -> (Session, Vaults<Memory>) {
        let scope = Scope { workspace: "e2e".into(), person: self.seed.me.id.clone() };
        (self.unlock(), Vaults::new(scope, self.backend.clone(), Store::memory(), Device::new(Memory::default())))
    }

    fn open(&self) -> (Session, Vaults<Memory>) {
        let (mut session, mut vaults) = self.engine();
        let report = vaults.sync(&mut session).unwrap();
        if let Some(personal) = &self.seed.personal {
            assert_eq!(outcome(&report, &personal.id), &Ok(Access::Opened));
        }
        let shared = &self.shared().id;
        let fingerprint = public_key_fingerprint(&self.backend.get_public_key(&self.seed.owner.id).unwrap()).unwrap();
        assert_eq!(outcome(&report, shared), &Ok(Access::NeedsVerification { owner: self.seed.owner.id.clone(), fingerprint }));
        assert!(vaults.items(&mut session, shared).is_empty());
        assert_eq!(vaults.confirm(&mut session, shared), Ok(Access::Opened));
        (session, vaults)
    }

    fn owner_writes(&self, name: &str, input: Value) {
        let listed: Vec<VaultRecord> = serde_json::from_value(self.owner.read("listVaults", &json!({})).unwrap()).unwrap();
        let version = listed.iter().find(|v| v.id == self.shared().id).unwrap().version;
        let mut input = input;
        input["vault"] = json!(self.shared().id);
        input["expectedVersion"] = json!(version);
        self.owner.action(name, &input).unwrap();
    }
}

fn outcome<'a>(report: &'a Report, vault: &str) -> &'a Result<Access, VaultError> {
    &report.iter().find(|(id, _)| id == vault).unwrap().1
}

fn login(title: &str, username: &str, password: &str) -> Contents {
    parse_contents(json!({ "title": title, "kind": "login", "username": username, "password": password, "url": "", "notes": "" })).unwrap()
}

fn password(vaults: &mut Vaults<Memory>, session: &mut Session, vault: &str, item: &str) -> String {
    vaults.copy(session, vault, item, Secret::Password).unwrap().to_string()
}

fn check(vaults: &mut Vaults<Memory>, session: &mut Session, seeded: &Seeded) {
    let view = vaults.vaults(session).into_iter().find(|v| v.id == seeded.id).unwrap();
    assert_eq!(view.name, seeded.name);
    let listed = vaults.items(session, &seeded.id);
    assert_eq!(listed.len(), seeded.items.len());
    for item in listed {
        let login = &seeded.items[&item.item];
        assert_eq!((item.title.as_str(), item.detail.as_str()), (login.title.as_str(), login.username.as_str()));
        assert_eq!(password(vaults, session, &seeded.id, &item.item), login.password);
    }
}

fn write_out(out: &impl Serialize) {
    std::fs::write(env("VAULT_E2E_OUT"), serde_json::to_vec(out).unwrap()).unwrap();
}

#[test]
fn opens_a_shared_vault_after_verifying_its_owner_and_reads_every_page() {
    let world = world();
    let shared = world.shared();
    let first = world.backend.list_items(&shared.id, None, None).unwrap();
    let rest = world.backend.list_items(&shared.id, first.next.as_deref(), None).unwrap();
    assert!(first.next.is_some());
    assert_eq!((first.items.len() + rest.items.len(), rest.next), (shared.items.len(), None));

    let (mut session, mut vaults) = world.open();
    check(&mut vaults, &mut session, world.personal());
    check(&mut vaults, &mut session, shared);
}

#[test]
fn saves_edits_and_deletes_items_another_mac_reads() {
    let world = world();
    let (seeded, shared) = (world.shared(), world.shared().id.as_str());
    let edited = seeded.items.keys().next().unwrap();
    let (mut session, mut vaults) = world.open();
    let created = vaults.create(&mut session, shared, login("Made on the Mac", "mac", "created-secret")).unwrap();
    assert_eq!(vaults.edit(&mut session, shared, edited, |c| c.password = "edited-secret".into()), Ok(edited.clone()));

    let (mut other_session, mut other) = world.open();
    assert_eq!(other.items(&mut other_session, shared).len(), seeded.items.len() + 1);
    assert_eq!(password(&mut other, &mut other_session, shared, &created), "created-secret");
    assert_eq!(password(&mut other, &mut other_session, shared, edited), "edited-secret");

    vaults.delete(&mut session, shared, &created).unwrap();
    assert_eq!(other.load(&mut other_session, shared), Ok(Access::Opened));
    assert_eq!(other.items(&mut other_session, shared).len(), seeded.items.len());
}

#[test]
fn refuses_an_edit_against_a_stale_vault_and_saves_it_after_a_reload() {
    let world = world();
    let shared = world.shared().id.as_str();
    let mut ids = world.shared().items.keys();
    let (gone, stale) = (ids.next().unwrap().as_str(), ids.next().unwrap().as_str());
    let (mut session, mut vaults) = world.open();

    world.owner_writes("deleteItem", json!({ "item": gone, "expectedItemVersion": 1 }));
    assert_eq!(vaults.edit(&mut session, shared, stale, |c| c.username = "stale".into()), Err(VaultError::Conflict));
    assert!(vaults.items(&mut session, shared).iter().all(|i| i.item != gone));
    vaults.edit(&mut session, shared, stale, |c| c.username = "after reload".into()).unwrap();
    assert_eq!(vaults.items(&mut session, shared).iter().find(|i| i.item == stale).unwrap().detail, "after reload");
}

#[test]
fn restores_deleted_items_and_older_versions() {
    let world = world();
    let (seed, shared) = (&world.seed, world.shared().id.as_str());
    let mut ids = world.shared().items.keys();
    let (gone, edited) = (ids.next().unwrap().as_str(), ids.next().unwrap().as_str());
    world.owner_writes("deleteItem", json!({ "item": gone, "expectedItemVersion": 1 }));
    let (mut session, mut vaults) = world.open();
    let created = vaults.create(&mut session, shared, login("Made on the Mac", "mac", "created-secret")).unwrap();
    vaults.edit(&mut session, shared, edited, |c| c.password = "edited-secret".into()).unwrap();
    vaults.delete(&mut session, shared, &created).unwrap();

    let removed = vaults.deleted(&mut session, shared).unwrap();
    let by_owner = removed.iter().find(|r| r.record.id == gone).unwrap();
    assert_eq!(
        (by_owner.peek.title.as_str(), by_owner.deleted_by.as_deref()),
        (world.shared().items[gone].title.as_str(), Some(seed.owner.id.as_str()))
    );
    let mine = removed.iter().find(|r| r.record.id == created).unwrap();
    assert_eq!(mine.peek.title, "Made on the Mac");
    assert_eq!(vaults.restore(&mut session, shared, &mine.record), Ok(created.clone()));
    assert!(vaults.deleted(&mut session, shared).unwrap().iter().all(|r| r.record.id != created));
    let (mut fresh_session, mut fresh) = world.open();
    assert_eq!(password(&mut fresh, &mut fresh_session, shared, &created), "created-secret");

    let versions = vaults.versions(&mut session, shared, edited).unwrap();
    let authors: Vec<(u64, Option<&str>)> = versions.iter().map(|v| (v.record.version, v.record.actor.as_deref())).collect();
    assert_eq!(authors, [(2, Some(seed.me.id.as_str())), (1, Some(seed.owner.id.as_str()))]);
    let original = &world.shared().items[edited].password;
    assert_eq!(&versions[1].peek.as_ref().unwrap().contents.as_ref().unwrap().password, original);
    assert_eq!(vaults.restore_version(&mut session, shared, edited, &versions[1].record), Ok(edited.to_string()));
    assert_eq!(&password(&mut vaults, &mut session, shared, edited), original);
    assert_eq!(vaults.versions(&mut session, shared, edited).unwrap().len(), 3);
}

#[test]
fn loses_a_revoked_vault_on_every_mac() {
    let world = world();
    let (seed, shared, personal) = (&world.seed, world.shared(), world.personal().id.as_str());
    let (mut session, mut vaults) = world.open();
    let (mut other_session, mut other) = world.open();

    world.owner_writes("revokeAccess", json!({ "recipient": seed.me.id }));
    let report = vaults.sync(&mut session).unwrap();
    assert_eq!(outcome(&report, &shared.id), &Err(VaultError::NoAccess(shared.name.clone())));
    assert_eq!(outcome(&report, personal), &Ok(Access::Opened));
    assert_eq!(vaults.vaults(&mut session).iter().map(|v| v.id.as_str()).collect::<Vec<_>>(), [personal]);
    let cached = vaults.cached(&mut session).unwrap();
    assert_eq!(cached.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(), [personal]);
    assert_eq!(other.load(&mut other_session, &shared.id), Err(VaultError::NoAccess(shared.name.clone())));
    assert!(other.vaults(&mut other_session).iter().all(|v| v.id != shared.id));
    assert!(other.cached(&mut other_session).unwrap().iter().all(|(id, _)| *id != shared.id));
}

fn made(vaults: &mut Vaults<Memory>, session: &mut Session, name: &str, members: &[(&str, Role)], count: usize) -> Made {
    let label = VaultLabel { description: None, name: name.into(), avatar: VaultAvatar { color: "violet".into(), icon: "ship".into() } };
    let id = vaults.create_vault(session, &label).unwrap();
    for (person, role) in members {
        let key = vaults.person_key(session, person).unwrap();
        vaults.grant(session, &id, &key, *role).unwrap();
    }
    let items = (0..count)
        .map(|n| {
            let (title, secret) = (format!("{name} {n}"), format!("{name}-secret-{n}"));
            let item = vaults.create(session, &id, login(&title, "mac", &secret)).unwrap();
            (item, (title, secret))
        })
        .collect();
    Made { id, name: name.into(), items }
}

#[test]
fn the_mac_creates_and_shares_a_vault_the_web_opens() {
    let world = world();
    let seed = &world.seed;
    let (mut session, mut vaults) = world.engine();
    vaults.sync(&mut session).unwrap();
    let owner = world.backend.get_public_key(&seed.owner.id).unwrap();
    let key = vaults.person_key(&mut session, &seed.owner.id).unwrap();
    assert_eq!((key.public_key.as_str(), key.verified), (owner.as_str(), false));

    let granted = made(&mut vaults, &mut session, "Mac granted", &[(&seed.owner.id, Role::Editor)], 1);
    vaults.change_role(&mut session, &granted.id, &seed.owner.id, Role::Viewer).unwrap();
    write_out(&granted);
}

#[test]
fn the_mac_rotates_a_vault_after_a_revoke_and_the_web_opens_it() {
    let world = world();
    let seed = &world.seed;
    let (mut session, mut vaults) = world.engine();
    vaults.sync(&mut session).unwrap();
    let rotated = made(&mut vaults, &mut session, "Mac rotated", &[(&seed.owner.id, Role::Editor)], MAX_BATCH + 1);
    let members = |vaults: &mut Vaults<Memory>, session: &mut Session| {
        vaults.settings(session, &rotated.id).unwrap().members.into_iter().map(|m| (m.person, m.role)).collect::<Vec<_>>()
    };

    vaults.revoke(&mut session, &rotated.id, &seed.owner.id).unwrap();
    assert!(world.owner.read("listItems", &json!({ "vault": rotated.id })).is_err());
    assert_eq!(vaults.settings(&mut session, &rotated.id).unwrap().rotation, Rotation::Required);
    let keys = vaults.rotation_keys(&mut session, &rotated.id).unwrap();
    assert!(keys.iter().all(|k| k.verified));
    vaults.start_rotation(&mut session, &rotated.id, &keys).unwrap();
    let pending = Rotation::Pending { done: MAX_BATCH, total: MAX_BATCH + 1 };
    assert_eq!(vaults.rotate(&mut session, &rotated.id), Ok(pending));

    let (mut resumed, mut again) = world.engine();
    again.sync(&mut resumed).unwrap();
    assert_eq!(again.settings(&mut resumed, &rotated.id).unwrap().rotation, pending);
    while again.rotate(&mut resumed, &rotated.id).unwrap() != Rotation::Settled {}
    let record = world.backend.list_vaults().unwrap().into_iter().find(|v| v.id == rotated.id).unwrap();
    assert_eq!((record.key_version, record.pending_key_version, record.rotation_required), (2, None, false));
    for (item, (_, secret)) in &rotated.items {
        assert_eq!(again.copy(&mut resumed, &rotated.id, item, Secret::Password).unwrap().as_str(), secret);
    }
    let back = again.person_key(&mut resumed, &seed.owner.id).unwrap();
    again.grant(&mut resumed, &rotated.id, &back, Role::Viewer).unwrap();
    assert_eq!(members(&mut again, &mut resumed), [(seed.me.id.clone(), Role::Owner), (seed.owner.id.clone(), Role::Viewer)]);
    write_out(&rotated);
}

#[test]
fn the_mac_imports_a_1password_export_the_web_reads() {
    use base64::Engine;
    let world = world();
    let (mut session, mut vaults) = world.engine();
    vaults.sync(&mut session).unwrap();
    let vectors: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../vectors/onepux.json")).unwrap()).unwrap();
    let archive = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(vectors["archive"].as_str().unwrap()).unwrap();
    let parsed = parse_onepux(&archive, false).unwrap();
    assert_eq!(default_targets(&parsed[..1], &vaults.import_targets(&mut session)), [None]);
    let mut import = vaults.import_into(&mut session, None, &parsed[0]).unwrap();
    while vaults.import_batch(&mut session, &mut import).unwrap() {}
    assert_eq!((import.imported, import.already), (parsed[0].items.len(), 0));
    let again = vaults.import_into(&mut session, Some(&import.vault), &parsed[0]).unwrap();
    assert_eq!((again.total, again.already), (0, parsed[0].items.len()));
    write_out(&json!({ "id": import.vault, "name": parsed[0].name }));
}
