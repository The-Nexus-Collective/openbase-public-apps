use std::sync::Arc;

use openbase_desktop::ApiError;
use serde_json::{Value, json};

use crate::backend::{CreateVault, GrantAccess, NextGrant, RotateItem, SaveItem, VaultBackend};
use crate::crypto::{Ciphertext, GrantContext, Identity, ItemContext, KeyGrant, VaultKey, public_key_fingerprint};
use crate::device::{Access, Device, Scope};
use crate::fake::Fake;
use crate::item::parse_contents;
use crate::manage::{Member, PersonKey, Role, Rotation};
use crate::sealing::{VaultAvatar, VaultLabel, name_context, read_label};
use crate::session::{DEFAULT_IDLE, Session};
use crate::session_tests::{ManualClock, MemoryStore, PASSWORD, Person, person};
use crate::store::Store;
use crate::vaults::{Secret, VaultError, Vaults};

const KEY_CHANGED: &str = "memberKeyChanged";

struct Team {
    fake: Arc<Fake>,
    me: Person,
    bob: Person,
    carol: Person,
    clock: Arc<ManualClock>,
}

struct Client<'a> {
    id: String,
    session: Session,
    vaults: Vaults<&'a MemoryStore>,
}

fn team() -> Team {
    let fake = Arc::new(Fake::default());
    let (me, bob, carol) = (person("me"), person("bob"), person("carol"));
    for p in [&me, &bob, &carol] {
        fake.state().profiles.insert(p.profile.person_id.clone(), p.profile.clone());
    }
    Team { fake, me, bob, carol, clock: Arc::new(ManualClock::default()) }
}

fn label(name: &str) -> VaultLabel {
    VaultLabel { description: None, name: name.into(), avatar: VaultAvatar { color: "teal".into(), icon: "code".into() } }
}

fn login(title: &str, password: &str) -> crate::item::Contents {
    parse_contents(json!({ "title": title, "kind": "login", "username": "ana", "password": password, "url": "", "notes": "" })).unwrap()
}

impl Team {
    fn client<'a>(&self, who: &Person, trust: &'a MemoryStore) -> Client<'a> {
        let id = who.profile.person_id.clone();
        let session = Session::new(Identity::unlock(&who.profile, &id, PASSWORD).unwrap(), DEFAULT_IDLE, self.clock.clone()).unwrap();
        let scope = Scope { workspace: "w".into(), person: id.clone() };
        Client { id, session, vaults: Vaults::new(scope, self.fake.clone(), Store::memory(), Device::new(trust)) }
    }

    fn act(&self, who: &Client) {
        self.fake.state().me = who.id.clone();
    }

    fn shared(&self, owner: &mut Client, members: &[(&Person, Role)]) -> String {
        self.act(owner);
        let vault = owner.vaults.create_vault(&mut owner.session, &label("Team")).unwrap();
        for (p, role) in members {
            let key = owner.vaults.person_key(&mut owner.session, &p.profile.person_id).unwrap();
            owner.vaults.grant(&mut owner.session, &vault, &key, *role).unwrap();
        }
        vault
    }

    fn open(&self, client: &mut Client, vault: &str) {
        self.act(client);
        match client.vaults.load(&mut client.session, vault).unwrap() {
            Access::Opened => {}
            Access::NeedsVerification { .. } => assert_eq!(client.vaults.confirm(&mut client.session, vault), Ok(Access::Opened)),
            other => panic!("{other:?}"),
        }
    }

    fn fill(&self, owner: &mut Client, vault: &str, count: usize, notes: &str) -> Vec<String> {
        self.act(owner);
        (0..count)
            .map(|n| {
                let mut contents = login(&format!("Site {n:03}"), &format!("pw-{n}"));
                contents.notes = notes.into();
                owner.vaults.create(&mut owner.session, vault, contents).unwrap()
            })
            .collect()
    }

    fn rotate_all(&self, owner: &mut Client, vault: &str) -> Vec<Rotation> {
        self.act(owner);
        let keys = owner.vaults.rotation_keys(&mut owner.session, vault).unwrap();
        owner.vaults.start_rotation(&mut owner.session, vault, &keys).unwrap();
        let mut steps = Vec::new();
        loop {
            let step = owner.vaults.rotate(&mut owner.session, vault).unwrap();
            steps.push(step);
            if step == Rotation::Settled {
                return steps;
            }
        }
    }

    fn rotations(&self) -> Vec<usize> {
        self.fake.state().calls.iter().filter_map(|c| c.strip_prefix("rotateItems ")).map(|n| n.parse().unwrap()).collect()
    }

    fn grant_of(&self, vault: &str, who: &Person, key_version: u64) -> Option<KeyGrant> {
        let state = self.fake.state();
        let grant = state.grants.iter().find(|g| g.vault == vault && g.recipient == who.profile.person_id && g.key_version == key_version)?;
        Some(serde_json::from_str(&grant.wrapped_key).unwrap())
    }

    fn key_of(&self, vault: &str, who: &Person, key_version: u64) -> VaultKey {
        let key_id = self.fake.state().vaults[vault].key_id.clone();
        let context = GrantContext { vault_id: key_id, key_version, recipient_id: who.profile.person_id.clone() };
        who.identity.accept(&self.grant_of(vault, who, key_version).unwrap(), self.me.identity.public_key(), &context).unwrap()
    }
}

fn refused(key: &str) -> VaultError {
    VaultError::Refused(crate::text::msg(key))
}

fn server_label(team: &Team, vault: &str, key: &VaultKey) -> VaultLabel {
    let record = team.fake.state().vaults[vault].clone();
    let envelope: Ciphertext = serde_json::from_str(&record.encrypted_name).unwrap();
    read_label(&key.decrypt(&envelope, &name_context(&record.key_id, record.key_version)).unwrap(), &record.key_id).unwrap()
}

#[test]
fn creates_a_shared_vault_whose_name_and_picture_only_its_key_opens() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    team.act(&me);
    assert_eq!(me.vaults.create_vault(&mut me.session, &label("  ")), Err(refused("vaultNameNeeded")));
    let vault = me.vaults.create_vault(&mut me.session, &label(" Team ")).unwrap();

    let record = team.fake.state().vaults[&vault].clone();
    assert_eq!((record.kind.as_str(), record.owner.as_str(), record.key_version), ("shared", "me", 1));
    assert!(!record.encrypted_name.contains("Team"));
    assert_eq!(team.fake.state().grants.iter().map(|g| (g.recipient.as_str(), g.sender.as_str())).collect::<Vec<_>>(), [("me", "me")]);
    assert_eq!(server_label(&team, &vault, &team.key_of(&vault, &team.me, 1)), label("Team"));

    let settings = me.vaults.settings(&mut me.session, &vault).unwrap();
    assert_eq!((settings.label, settings.shared, settings.owner), (label("Team"), true, true));
    assert_eq!(settings.members, [Member { person: "me".into(), role: Role::Owner }]);
    assert_eq!(settings.rotation, Rotation::Settled);
    assert!(me.vaults.vaults(&mut me.session).iter().any(|v| v.id == vault && v.editable && v.name == "Team"));
}

#[test]
fn a_granted_member_opens_the_vault_and_their_key_stays_pinned() {
    let team = team();
    let (mine, bobs) = (MemoryStore::default(), MemoryStore::default());
    let mut me = team.client(&team.me, &mine);
    let vault = team.shared(&mut me, &[]);

    let key = me.vaults.person_key(&mut me.session, "bob").unwrap();
    assert_eq!(key.fingerprint, public_key_fingerprint(team.bob.identity.public_key()).unwrap());
    assert!(!key.verified);
    me.vaults.grant(&mut me.session, &vault, &key, Role::Editor).unwrap();
    assert!(me.vaults.person_key(&mut me.session, "bob").unwrap().verified);
    assert_eq!(me.vaults.grant(&mut me.session, &vault, &key, Role::Viewer), Err(refused("alreadyMember")));
    let carol = me.vaults.person_key(&mut me.session, "carol").unwrap();
    me.vaults.grant(&mut me.session, &vault, &carol, Role::Viewer).unwrap();
    let members = me.vaults.settings(&mut me.session, &vault).unwrap().members;
    assert_eq!(
        members.iter().map(|m| (m.person.as_str(), m.role)).collect::<Vec<_>>(),
        [("me", Role::Owner), ("bob", Role::Editor), ("carol", Role::Viewer)]
    );
    assert_eq!(server_label(&team, &vault, &team.key_of(&vault, &team.bob, 1)), label("Team"));

    let mut bob = team.client(&team.bob, &bobs);
    team.open(&mut bob, &vault);
    let item = bob.vaults.create(&mut bob.session, &vault, login("Made by Bob", "pw-bob")).unwrap();
    team.act(&me);
    me.vaults.load(&mut me.session, &vault).unwrap();
    assert_eq!(me.vaults.copy(&mut me.session, &vault, &item, Secret::Password).unwrap().as_str(), "pw-bob");

    let swapped = team.carol.profile.clone();
    team.fake.state().profiles.insert("bob".into(), swapped);
    assert_eq!(me.vaults.person_key(&mut me.session, "bob"), Err(refused(KEY_CHANGED)));
    let forged = PersonKey { public_key: team.carol.profile.public_key.clone(), ..key };
    me.vaults.revoke(&mut me.session, &vault, "bob").unwrap();
    team.rotate_all(&mut me, &vault);
    assert_eq!(me.vaults.grant(&mut me.session, &vault, &forged, Role::Editor), Err(refused(KEY_CHANGED)));
}

#[test]
fn the_rotation_refuses_a_member_whose_key_changed() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Editor), (&team.carol, Role::Viewer)]);
    me.vaults.revoke(&mut me.session, &vault, "carol").unwrap();
    let keys = me.vaults.rotation_keys(&mut me.session, &vault).unwrap();
    assert_eq!(keys.iter().map(|k| (k.person.as_str(), k.verified)).collect::<Vec<_>>(), [("me", true), ("bob", true)]);

    let swapped = team.carol.profile.clone();
    team.fake.state().profiles.insert("bob".into(), swapped);
    assert_eq!(me.vaults.rotation_keys(&mut me.session, &vault), Err(refused(KEY_CHANGED)));
    let forged: Vec<PersonKey> = keys
        .iter()
        .map(|k| if k.person == "bob" { PersonKey { public_key: team.carol.profile.public_key.clone(), ..k.clone() } } else { k.clone() })
        .collect();
    assert_eq!(me.vaults.start_rotation(&mut me.session, &vault, &forged), Err(refused(KEY_CHANGED)));
    assert_eq!(me.vaults.start_rotation(&mut me.session, &vault, &keys[..1]), Err(refused("membersChanged")));
    assert_eq!(team.fake.state().vaults[&vault].pending_key_version, None);
}

#[test]
fn only_the_owner_manages_and_a_viewer_cannot_write() {
    let team = team();
    let (mine, bobs, carols) = (MemoryStore::default(), MemoryStore::default(), MemoryStore::default());
    let mut me = team.client(&team.me, &mine);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Editor), (&team.carol, Role::Viewer)]);
    let version = team.fake.state().vaults[&vault].version;

    let mut bob = team.client(&team.bob, &bobs);
    team.open(&mut bob, &vault);
    let owner_only = refused("ownerOnly");
    assert_eq!(bob.vaults.revoke(&mut bob.session, &vault, "carol"), Err(owner_only.clone()));
    assert_eq!(bob.vaults.relabel(&mut bob.session, &vault, 0, &label("Mine now")), Err(owner_only.clone()));
    assert!(!bob.vaults.settings(&mut bob.session, &vault).unwrap().owner);
    assert_eq!(team.fake.revoke_access(&vault, version, "carol"), Err(ApiError::Forbidden));
    let name = team.fake.state().vaults[&vault].encrypted_name.clone();
    assert_eq!(team.fake.relabel_vault(&vault, version, &name), Err(ApiError::Forbidden));
    let grant = GrantAccess {
        vault: vault.clone(),
        expected_version: version,
        recipient: "bob".into(),
        role: "editor".into(),
        wrapped_key: serde_json::to_string(&team.grant_of(&vault, &team.bob, 1).unwrap()).unwrap(),
        key_version: 1,
    };
    assert_eq!(team.fake.grant_access(&grant), Err(ApiError::Forbidden));

    let mut carol = team.client(&team.carol, &carols);
    team.open(&mut carol, &vault);
    assert_eq!(carol.vaults.create(&mut carol.session, &vault, login("Nope", "pw")), Err(VaultError::ReadOnly));
    let payload = team.fake.state().vaults[&vault].encrypted_name.clone();
    let save = SaveItem {
        vault: vault.clone(),
        expected_version: version,
        key_id: "0b0c3d4e-0000-4000-8000-000000000000".into(),
        key_version: 1,
        payload,
        item: None,
        expected_item_version: None,
    };
    assert_eq!(team.fake.save_item(&save), Err(ApiError::Forbidden));
}

#[test]
fn the_personal_vault_is_never_shared_and_a_vault_holds_at_most_twenty_people() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    team.act(&me);
    let personal = {
        let key = VaultKey::create("5d7cf2a4-0000-4000-8000-000000000001", 1).unwrap();
        let name = crate::sealing::seal_label(&key, &label("Personal"), &name_context(key.vault_id(), 1)).unwrap();
        let context = GrantContext { vault_id: key.vault_id().into(), key_version: 1, recipient_id: "me".into() };
        let wrapped = team.me.identity.grant(&key, team.me.identity.public_key(), &context).unwrap();
        let create = CreateVault {
            kind: "personal".into(),
            key_id: key.vault_id().into(),
            encrypted_name: serde_json::to_string(&name).unwrap(),
            wrapped_key: serde_json::to_string(&wrapped).unwrap(),
        };
        let vault = team.fake.create_vault(&create).unwrap();
        assert!(matches!(team.fake.create_vault(&CreateVault { key_id: "other".into(), ..create }), Err(ApiError::Status(422, _))));
        vault.id
    };
    me.vaults.load(&mut me.session, &personal).unwrap();
    let bob = me.vaults.person_key(&mut me.session, "bob").unwrap();
    assert_eq!(me.vaults.grant(&mut me.session, &personal, &bob, Role::Viewer), Err(refused("personalNeverShared")));
    assert!(!me.vaults.settings(&mut me.session, &personal).unwrap().shared);

    let vault = team.shared(&mut me, &[]);
    for n in 0..20 {
        let id = format!("person-{n:02}");
        let profile = crate::crypto::LockedProfile { person_id: id.clone(), ..team.bob.profile.clone() };
        team.fake.state().profiles.insert(id.clone(), profile);
        let key = me.vaults.person_key(&mut me.session, &id).unwrap();
        let outcome = me.vaults.grant(&mut me.session, &vault, &key, Role::Viewer);
        if n < 19 {
            outcome.unwrap();
        } else {
            assert_eq!(outcome, Err(refused("memberLimit")));
        }
    }
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().members.len(), 20);
}

#[test]
fn revocation_freezes_writes_and_a_resumed_rotation_re_encrypts_every_item() {
    let team = team();
    let (mine, bobs) = (MemoryStore::default(), MemoryStore::default());
    let mut me = team.client(&team.me, &mine);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Editor), (&team.carol, Role::Viewer)]);
    let items = team.fill(&mut me, &vault, 100, "");
    let before: Vec<Value> = items.iter().map(|id| plain(&team, id, &team.key_of(&vault, &team.me, 1))).collect();

    me.vaults.revoke(&mut me.session, &vault, "carol").unwrap();
    assert!(team.fake.state().grants.iter().all(|g| g.recipient != "carol"));
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().rotation, Rotation::Required);
    assert!(!me.vaults.vaults(&mut me.session).iter().any(|v| v.id == vault && v.editable));
    let mut bob = team.client(&team.bob, &bobs);
    team.open(&mut bob, &vault);
    assert_eq!(bob.vaults.settings(&mut bob.session, &vault).unwrap().rotation, Rotation::Required);
    assert_eq!(bob.vaults.create(&mut bob.session, &vault, login("Frozen", "pw")), Err(VaultError::ReadOnly));
    let expected_version = team.fake.state().vaults[&vault].version;
    let payload = team.fake.state().items[&items[0]].payload.clone();
    let frozen = SaveItem {
        vault: vault.clone(),
        expected_version,
        key_id: "0b0c3d4e-0000-4000-8000-000000000000".into(),
        key_version: 1,
        payload,
        item: None,
        expected_item_version: None,
    };
    assert!(matches!(team.fake.save_item(&frozen), Err(ApiError::Status(409, _))));

    team.act(&me);
    let keys = me.vaults.rotation_keys(&mut me.session, &vault).unwrap();
    me.vaults.start_rotation(&mut me.session, &vault, &keys).unwrap();
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().rotation, Rotation::Pending { done: 0, total: 100 });
    assert_eq!(me.vaults.rotate(&mut me.session, &vault), Ok(Rotation::Pending { done: 90, total: 100 }));
    drop(me);

    let mut me = team.client(&team.me, &mine);
    team.open(&mut me, &vault);
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().rotation, Rotation::Pending { done: 90, total: 100 });
    assert_eq!(me.vaults.revoke(&mut me.session, &vault, "bob"), Err(refused("rotationFreezesMembers")));
    let version = team.fake.state().vaults[&vault].version;
    assert!(matches!(team.fake.revoke_access(&vault, version, "bob"), Err(ApiError::Status(409, _))));
    assert_eq!(me.vaults.rotate(&mut me.session, &vault), Ok(Rotation::Pending { done: 100, total: 100 }));
    assert_eq!(me.vaults.rotate(&mut me.session, &vault), Ok(Rotation::Settled));
    assert_eq!(team.rotations(), [90, 10]);

    let record = team.fake.state().vaults[&vault].clone();
    assert_eq!((record.key_version, record.pending_key_version, record.rotation_required), (2, None, false));
    let mut held: Vec<(String, u64)> =
        team.fake.state().grants.iter().filter(|g| g.vault == vault).map(|g| (g.recipient.clone(), g.key_version)).collect();
    held.sort();
    assert_eq!(held, [("bob".to_string(), 2), ("me".to_string(), 2)]);
    let next = team.key_of(&vault, &team.bob, 2);
    assert_eq!(server_label(&team, &vault, &next), label("Team"));
    let after: Vec<Value> = items.iter().map(|id| plain(&team, id, &next)).collect();
    assert_eq!(after, before);
    assert!(items.iter().all(|id| team.fake.state().items[id].version == 2));

    team.open(&mut bob, &vault);
    assert_eq!(bob.vaults.copy(&mut bob.session, &vault, &items[42], Secret::Password).unwrap().as_str(), "pw-42");
    bob.vaults.create(&mut bob.session, &vault, login("Writable again", "pw")).unwrap();
    assert_eq!(bob.session.vault(&record.key_id, 1).err(), Some(crate::crypto::Error::Locked));
}

fn plain(team: &Team, item: &str, key: &VaultKey) -> Value {
    let record = team.fake.state().items[item].clone();
    let envelope: Ciphertext = serde_json::from_str(&record.payload).unwrap();
    let context = ItemContext { vault_id: key.vault_id().into(), item_id: record.key_id, key_version: record.key_version, revision: record.version };
    serde_json::from_slice(&key.decrypt(&envelope, &context).unwrap()).unwrap()
}

#[test]
fn rotation_batches_stay_under_the_size_limit() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Viewer)]);
    team.fill(&mut me, &vault, 100, &"x".repeat(6_800));
    me.vaults.revoke(&mut me.session, &vault, "bob").unwrap();
    let steps = team.rotate_all(&mut me, &vault);
    let sizes = team.rotations();
    assert!(sizes[0] < 90 && sizes[0] > 70, "{sizes:?}");
    assert_eq!(sizes.iter().sum::<usize>(), 100);
    assert_eq!(steps.len(), sizes.len() + 1);
}

#[test]
fn a_stale_revision_is_refused_and_changes_nothing() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    let vault = team.shared(&mut me, &[]);
    team.fake.state().vaults.get_mut(&vault).unwrap().version += 1;
    let bob = me.vaults.person_key(&mut me.session, "bob").unwrap();
    assert_eq!(me.vaults.grant(&mut me.session, &vault, &bob, Role::Editor), Err(VaultError::Conflict));
    assert_eq!(team.fake.state().grants.len(), 1);
    me.vaults.grant(&mut me.session, &vault, &bob, Role::Editor).unwrap();

    let items = team.fill(&mut me, &vault, 2, "");
    me.vaults.revoke(&mut me.session, &vault, "bob").unwrap();
    let keys = me.vaults.rotation_keys(&mut me.session, &vault).unwrap();
    me.vaults.start_rotation(&mut me.session, &vault, &keys).unwrap();
    let before: Vec<_> = items.iter().map(|id| team.fake.state().items[id].clone()).collect();
    let rows: Vec<RotateItem> = before
        .iter()
        .enumerate()
        .map(|(n, item)| RotateItem { id: item.id.clone(), expected_item_version: item.version + n as u64, payload: item.payload.clone() })
        .collect();
    assert!(matches!(team.fake.rotate_items(&vault, 2, &rows), Err(ApiError::Status(409, _))));
    assert!(matches!(team.fake.rotate_items(&vault, 3, &rows[..1]), Err(ApiError::Status(409, _))));
    assert_eq!(items.iter().map(|id| team.fake.state().items[id].clone()).collect::<Vec<_>>(), before);
    let version = team.fake.state().vaults[&vault].version;
    assert!(matches!(team.fake.finish_rotation(&vault, version - 1, 2, &before[0].payload), Err(ApiError::Status(409, _))));
}

#[test]
fn the_server_refuses_a_rotation_that_skips_or_adds_people_or_items() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Editor), (&team.carol, Role::Viewer)]);
    let items = team.fill(&mut me, &vault, 3, "");
    me.vaults.revoke(&mut me.session, &vault, "carol").unwrap();
    let record = team.fake.state().vaults[&vault].clone();
    let next = VaultKey::create(&record.key_id, 2).unwrap();
    let grant = |who: &Person| {
        let context = GrantContext { vault_id: record.key_id.clone(), key_version: 2, recipient_id: who.profile.person_id.clone() };
        NextGrant {
            recipient: who.profile.person_id.clone(),
            wrapped_key: serde_json::to_string(&team.me.identity.grant(&next, who.identity.public_key(), &context).unwrap()).unwrap(),
        }
    };
    let invalid = |outcome: Result<(), ApiError>| assert!(matches!(outcome, Err(ApiError::Status(422, _))), "{outcome:?}");
    invalid(team.fake.start_rotation(&vault, record.version, 2, &[grant(&team.me)]));
    invalid(team.fake.start_rotation(&vault, record.version, 2, &[grant(&team.me), grant(&team.bob), grant(&team.carol)]));
    invalid(team.fake.start_rotation(&vault, record.version, 2, &[grant(&team.me), grant(&team.me)]));
    assert!(matches!(team.fake.start_rotation(&vault, record.version, 3, &[grant(&team.me), grant(&team.bob)]), Err(ApiError::Status(409, _))));
    team.fake.state().me = "bob".into();
    assert_eq!(team.fake.start_rotation(&vault, record.version, 2, &[grant(&team.me), grant(&team.bob)]), Err(ApiError::Forbidden));
    team.act(&me);
    team.fake.start_rotation(&vault, record.version, 2, &[grant(&team.me), grant(&team.bob)]).unwrap();
    assert!(matches!(team.fake.start_rotation(&vault, record.version + 1, 2, &[grant(&team.me), grant(&team.bob)]), Err(ApiError::Status(409, _))));

    me.vaults.load(&mut me.session, &vault).unwrap();
    let version = team.fake.state().vaults[&vault].version;
    invalid(team.fake.finish_rotation(&vault, version, 2, &record.encrypted_name));
    let first = team.fake.state().items[&items[0]].clone();
    let moved = RotateItem { id: first.id.clone(), expected_item_version: first.version, payload: first.payload.clone() };
    team.fake.rotate_items(&vault, 2, std::slice::from_ref(&moved)).unwrap();
    assert!(matches!(team.fake.rotate_items(&vault, 2, &[RotateItem { expected_item_version: 2, ..moved }]), Err(ApiError::Status(409, _))));
}

#[test]
fn a_rotation_can_be_aborted_only_before_an_item_moved() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Editor)]);
    team.fill(&mut me, &vault, 100, "");
    me.vaults.revoke(&mut me.session, &vault, "bob").unwrap();
    let keys = me.vaults.rotation_keys(&mut me.session, &vault).unwrap();
    me.vaults.start_rotation(&mut me.session, &vault, &keys).unwrap();
    let key_id = team.fake.state().vaults[&vault].key_id.clone();
    assert!(me.session.vault(&key_id, 2).is_ok());

    me.vaults.abort_rotation(&mut me.session, &vault).unwrap();
    let record = team.fake.state().vaults[&vault].clone();
    assert_eq!((record.pending_key_version, record.rotation_required), (None, true));
    assert!(team.fake.state().grants.iter().all(|g| g.key_version == 1));
    assert!(me.session.vault(&key_id, 2).is_err());
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().rotation, Rotation::Required);

    let keys = me.vaults.rotation_keys(&mut me.session, &vault).unwrap();
    me.vaults.start_rotation(&mut me.session, &vault, &keys).unwrap();
    me.vaults.rotate(&mut me.session, &vault).unwrap();
    assert_eq!(me.vaults.abort_rotation(&mut me.session, &vault), Err(refused("alreadyNewKey")));
    let version = team.fake.state().vaults[&vault].version;
    assert!(matches!(team.fake.abort_rotation(&vault, version), Err(ApiError::Status(422, _))));
    while me.vaults.rotate(&mut me.session, &vault).unwrap() != Rotation::Settled {}
}

#[test]
fn the_owner_changes_encrypted_details_together_but_not_while_frozen() {
    let team = team();
    let trust = MemoryStore::default();
    let mut me = team.client(&team.me, &trust);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Viewer)]);
    let before = me.vaults.settings(&mut me.session, &vault).unwrap().version;
    let renamed = VaultLabel {
        description: Some("Procedury 🗂\nOnly for this team".into()),
        name: "Ops".into(),
        avatar: VaultAvatar { color: "pink".into(), icon: "ship".into() },
    };
    me.vaults.relabel(&mut me.session, &vault, before, &renamed).unwrap();
    let loaded = me.vaults.settings(&mut me.session, &vault).unwrap();
    assert_eq!(loaded.label, renamed);
    assert_ne!(loaded.version, before);
    assert_eq!(me.vaults.vaults(&mut me.session).iter().find(|row| row.id == vault).unwrap().avatar, renamed.avatar);
    assert_eq!(server_label(&team, &vault, &team.key_of(&vault, &team.bob, 1)), renamed);
    assert!(!team.fake.state().vaults[&vault].encrypted_name.contains("Procedury"));
    assert_eq!(me.vaults.relabel(&mut me.session, &vault, before, &label("Stale")), Err(refused("vaultChanged")));
    let overlarge = VaultLabel { description: Some("🗂".repeat(900)), ..renamed.clone() };
    assert_eq!(me.vaults.relabel(&mut me.session, &vault, loaded.version, &overlarge), Err(refused("vaultDetailsTooLarge")));
    let mut reopened = team.client(&team.me, &trust);
    team.open(&mut reopened, &vault);
    assert_eq!(reopened.vaults.settings(&mut reopened.session, &vault).unwrap().label, renamed);

    me.vaults.revoke(&mut me.session, &vault, "bob").unwrap();
    assert_eq!(me.vaults.relabel(&mut me.session, &vault, loaded.version, &label("Later")), Err(refused("rotateFirst")));
    team.rotate_all(&mut me, &vault);
    assert_eq!(server_label(&team, &vault, &team.key_of(&vault, &team.me, 2)), renamed);
    let version = me.vaults.settings(&mut me.session, &vault).unwrap().version;
    let cleared = VaultLabel { description: Some("  \n".into()), ..renamed };
    me.vaults.relabel(&mut me.session, &vault, version, &cleared).unwrap();
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().label.description, None);
}

#[test]
fn only_the_owner_changes_a_role_with_no_new_key_and_never_while_frozen() {
    let team = team();
    let (mine, bobs) = (MemoryStore::default(), MemoryStore::default());
    let mut me = team.client(&team.me, &mine);
    let vault = team.shared(&mut me, &[(&team.bob, Role::Editor), (&team.carol, Role::Viewer)]);
    let frozen = refused("rotationFreezesMembers");

    let mut bob = team.client(&team.bob, &bobs);
    team.open(&mut bob, &vault);
    assert_eq!(bob.vaults.change_role(&mut bob.session, &vault, "carol", Role::Editor), Err(refused("ownerOnly")));
    let version = team.fake.state().vaults[&vault].version;
    assert_eq!(team.fake.change_role(&vault, version, "carol", "editor"), Err(ApiError::Forbidden));

    team.act(&me);
    assert_eq!(me.vaults.change_role(&mut me.session, &vault, "me", Role::Viewer), Err(refused("notMember")));
    assert_eq!(me.vaults.change_role(&mut me.session, &vault, "bob", Role::Owner), Err(refused("oneOwner")));
    for (person, expected) in [("me", 422), ("nobody", 422)] {
        assert!(matches!(team.fake.change_role(&vault, version, person, "viewer"), Err(ApiError::Status(code, _)) if code == expected));
    }
    assert!(matches!(team.fake.change_role(&vault, version - 1, "bob", "viewer"), Err(ApiError::Status(409, _))));
    assert_eq!(team.fake.state().vaults[&vault].version, version);

    let grants = team.fake.state().grants.clone();
    me.vaults.change_role(&mut me.session, &vault, "bob", Role::Viewer).unwrap();
    let members = me.vaults.settings(&mut me.session, &vault).unwrap().members;
    assert_eq!(
        members.iter().map(|m| (m.person.as_str(), m.role)).collect::<Vec<_>>(),
        [("me", Role::Owner), ("carol", Role::Viewer), ("bob", Role::Viewer)]
    );
    let key_version = team.fake.state().vaults[&vault].key_version;
    assert_eq!(key_version, 1);
    assert_eq!(team.fake.state().grants, grants);

    team.open(&mut bob, &vault);
    assert_eq!(bob.vaults.create(&mut bob.session, &vault, login("Downgraded", "pw")), Err(VaultError::ReadOnly));
    let payload = team.fake.state().vaults[&vault].encrypted_name.clone();
    let expected_version = team.fake.state().vaults[&vault].version;
    let save = SaveItem {
        vault: vault.clone(),
        expected_version,
        key_id: "0b0c3d4e-0000-4000-8000-000000000001".into(),
        key_version: 1,
        payload,
        item: None,
        expected_item_version: None,
    };
    assert_eq!(team.fake.save_item(&save), Err(ApiError::Forbidden));

    team.act(&me);
    me.vaults.change_role(&mut me.session, &vault, "bob", Role::Editor).unwrap();
    me.vaults.revoke(&mut me.session, &vault, "carol").unwrap();
    assert_eq!(me.vaults.change_role(&mut me.session, &vault, "bob", Role::Viewer), Err(frozen.clone()));
    assert_eq!(me.vaults.revoke(&mut me.session, &vault, "bob"), Err(frozen.clone()));
    let version = team.fake.state().vaults[&vault].version;
    assert!(matches!(team.fake.change_role(&vault, version, "bob", "viewer"), Err(ApiError::Status(409, _))));
    assert!(matches!(team.fake.revoke_access(&vault, version, "bob"), Err(ApiError::Status(409, _))));

    team.rotate_all(&mut me, &vault);
    me.vaults.change_role(&mut me.session, &vault, "bob", Role::Viewer).unwrap();
    me.vaults.revoke(&mut me.session, &vault, "bob").unwrap();
    assert_eq!(me.vaults.settings(&mut me.session, &vault).unwrap().rotation, Rotation::Required);
}
