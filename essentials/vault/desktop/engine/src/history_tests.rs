use serde_json::json;

use crate::backend::{DeletedRecord, VersionRecord};
use crate::bridge::Field;
use crate::crypto::{Ciphertext, ItemContext, VaultKey};
use crate::history;
use crate::item::{Contents, parse_contents};
use crate::session::Session;
use crate::session_tests::{MemoryStore, person};
use crate::store::Store;
use crate::vaults::{Secret, VaultError, Vaults};
use crate::vaults_tests::{World, world};

fn login(password: &str) -> Contents {
    parse_contents(json!({ "title": "Bank", "kind": "login", "username": "ana", "password": password, "url": "", "notes": "", "pin": "kept" }))
        .unwrap()
}

fn password(vaults: &mut Vaults<&MemoryStore>, session: &mut Session, vault: &str, item: &str) -> String {
    vaults.copy(session, vault, item, Secret::Password).unwrap().to_string()
}

fn opened(world: &World, item: &str, key: &VaultKey) -> serde_json::Value {
    let record = world.fake.state().items[item].clone();
    let envelope: Ciphertext = serde_json::from_str(&record.payload).unwrap();
    let context = ItemContext { vault_id: key.vault_id().into(), item_id: record.key_id, key_version: record.key_version, revision: record.version };
    serde_json::from_slice(&key.decrypt(&envelope, &context).unwrap()).unwrap()
}

fn calls(world: &World, name: &str) -> usize {
    world.fake.state().calls.iter().filter(|c| *c == name).count()
}

#[test]
fn a_deleted_item_comes_back_sealed_for_its_next_revision() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let item = vaults.create(&mut session, &vault, login("pw-1")).unwrap();
    vaults.edit(&mut session, &vault, &item, |c| c.password = "pw-2".into()).unwrap();
    vaults.delete(&mut session, &vault, &item).unwrap();
    assert!(vaults.items(&mut session, &vault).is_empty());

    let removed = vaults.deleted(&mut session, &vault).unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!((removed[0].record.id.as_str(), removed[0].record.version), (item.as_str(), 3));
    assert_eq!(removed[0].peek.title, "Bank");
    assert_eq!(removed[0].peek.contents.as_ref().unwrap().password, "pw-2");
    assert_eq!(removed[0].deleted_by.as_deref(), Some("me"));

    assert_eq!(vaults.restore(&mut session, &vault, &removed[0].record), Ok(item.clone()));
    assert_eq!(world.fake.state().items[&item].version, 5);
    assert_eq!(opened(&world, &item, &key)["pin"], "kept");
    assert_eq!(password(&mut vaults, &mut session, &vault, &item), "pw-2");
    assert!(vaults.deleted(&mut session, &vault).unwrap().is_empty());
    assert_eq!(vaults.restore(&mut session, &vault, &removed[0].record), Err(VaultError::Conflict));

    let mut again = world.vaults(Store::memory());
    again.load(&mut session, &vault).unwrap();
    assert_eq!(password(&mut again, &mut session, &vault, &item), "pw-2");
}

#[test]
fn a_deleted_copy_older_than_one_this_mac_saw_is_not_offered() {
    let world = world();
    let (vault, _) = world.vault(&world.me, &[], "Personal");
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let item = vaults.create(&mut session, &vault, login("pw-1")).unwrap();
    let first = world.fake.state().items[&item].clone();
    vaults.edit(&mut session, &vault, &item, |c| c.password = "pw-2".into()).unwrap();
    let replayed =
        DeletedRecord { item: crate::backend::ItemRecord { version: 2, ..first }, deleted_at: "2026-11-24T11:00:00.000Z".into(), deleted_by: None };
    world.fake.state().deleted.insert("replayed".into(), replayed);
    assert!(vaults.deleted(&mut session, &vault).unwrap().is_empty());
}

#[test]
fn versions_open_newest_first_and_an_old_one_is_restored_as_a_new_revision() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let item = vaults.create(&mut session, &vault, login("pw-1")).unwrap();
    vaults.edit(&mut session, &vault, &item, |c| c.password = "pw-2".into()).unwrap();
    vaults.edit(&mut session, &vault, &item, |c| c.password = "pw-3".into()).unwrap();

    let versions = vaults.versions(&mut session, &vault, &item).unwrap();
    let seen: Vec<(u64, String)> =
        versions.iter().map(|v| (v.record.version, v.peek.as_ref().unwrap().contents.as_ref().unwrap().password.clone())).collect();
    assert_eq!(seen, [(3, "pw-3".into()), (2, "pw-2".into()), (1, "pw-1".into())]);
    assert_eq!(versions[0].record.actor.as_deref(), Some("me"));

    let oldest = versions[2].record.clone();
    assert_eq!(vaults.restore_version(&mut session, &vault, &item, &oldest), Ok(item.clone()));
    assert_eq!(world.fake.state().items[&item].version, 4);
    assert_eq!(opened(&world, &item, &key)["password"], "pw-1");
    assert_eq!(password(&mut vaults, &mut session, &vault, &item), "pw-1");
    assert_eq!(vaults.versions(&mut session, &vault, &item).unwrap().len(), 4);

    let forged = VersionRecord { key_id: "another".into(), ..oldest.clone() };
    assert!(vaults.restore_version(&mut session, &vault, &item, &forged).is_err());
    assert_eq!(world.fake.state().items[&item].version, 4);
}

#[test]
fn a_version_under_a_retired_key_or_damaged_does_not_open() {
    let world = world();
    let (vault, _) = world.vault(&world.me, &[], "Personal");
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let item = vaults.create(&mut session, &vault, login("pw-1")).unwrap();
    vaults.edit(&mut session, &vault, &item, |c| c.password = "pw-2".into()).unwrap();
    {
        let mut state = world.fake.state();
        let versions = state.versions.get_mut(&item).unwrap();
        versions[0].key_version = 7;
        versions[1].payload = versions[0].payload.clone();
    }
    let versions = vaults.versions(&mut session, &vault, &item).unwrap();
    assert_eq!(versions.len(), 2);
    assert!(versions.iter().all(|v| v.peek.is_none()));
    let retired = versions[1].record.clone();
    assert!(vaults.restore_version(&mut session, &vault, &item, &retired).is_err());
    assert_eq!(world.fake.state().items[&item].version, 2);
}

#[test]
fn a_viewer_sees_versions_but_no_deleted_items_and_restores_nothing() {
    let world = world();
    let owner = person("owner");
    let (vault, key) = world.vault(&owner, &[(&world.me, "viewer")], "Team");
    let item = world.put(&vault, &key, json!({ "title": "Bank", "kind": "login", "username": "ana", "password": "pw", "url": "", "notes": "" }));
    let record = world.fake.state().items[&item].clone();
    world.fake.state().versions.insert(
        item.clone(),
        vec![VersionRecord {
            version: 1,
            at: "2026-11-24T10:00:00.000Z".into(),
            actor: Some("owner".into()),
            key_id: record.key_id.clone(),
            key_version: 1,
            payload: record.payload.clone(),
        }],
    );
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    vaults.confirm(&mut session, &vault).unwrap();

    assert!(vaults.deleted(&mut session, &vault).unwrap().is_empty());
    assert_eq!(calls(&world, "listDeletedItems"), 0);
    let versions = vaults.versions(&mut session, &vault, &item).unwrap();
    assert_eq!(versions[0].peek.as_ref().unwrap().title, "Bank");
    assert_eq!(vaults.restore_version(&mut session, &vault, &item, &versions[0].record), Err(VaultError::ReadOnly));
    assert_eq!(vaults.restore(&mut session, &vault, &record), Err(VaultError::ReadOnly));
    assert_eq!(calls(&world, "saveItem") + calls(&world, "restoreItem"), 0);
}

#[test]
fn old_passwords_list_each_replaced_value_newest_first_with_the_time_it_was_replaced() {
    let values = |rows: &[(&str, &str)]| rows.iter().map(|(at, v)| (at.to_string(), v.to_string())).collect::<Vec<_>>();
    let newest_first = values(&[("t5", "pw-3"), ("t4", "pw-3"), ("t3", "pw-2"), ("t2", ""), ("t1", "pw-1")]);
    assert_eq!(history::old_passwords(&newest_first), values(&[("t4", "pw-2"), ("t2", "pw-1")]));
    assert!(history::old_passwords(&values(&[("t1", "pw-1")])).is_empty());
    assert!(history::old_passwords(&[]).is_empty());
}

#[test]
fn a_field_slot_follows_its_field_across_versions_by_id_or_by_section_and_label() {
    let older = parse_contents(json!({
        "title": "Server", "kind": "note", "username": "", "password": "main-1", "url": "", "notes": "",
        "sections": [
            { "title": "Admin", "fields": [{ "label": "Root", "value": "root-1", "concealed": true, "kind": "password" }] },
            { "title": "", "fields": [{ "label": "Key", "value": "key-1", "concealed": true, "id": "k" }] }
        ]
    }))
    .unwrap();
    let newer = parse_contents(json!({
        "title": "Server", "kind": "note", "username": "", "password": "main-2", "url": "", "notes": "",
        "sections": [
            { "title": "", "fields": [{ "label": "Renamed key", "value": "key-2", "concealed": true, "id": "k" }] },
            { "title": "Admin", "fields": [{ "label": "Note", "value": "x", "concealed": false }, { "label": "Root", "value": "root-2", "concealed": true, "kind": "password" }] }
        ]
    }))
    .unwrap();

    let root = history::slot(&newer, Field::Concealed { section: 1, field: 1 }).unwrap();
    assert_eq!((history::slot_value(&newer, &root), history::slot_value(&older, &root)), ("root-2".into(), "root-1".into()));
    let key = history::slot(&newer, Field::Concealed { section: 0, field: 0 }).unwrap();
    assert_eq!((history::slot_value(&newer, &key), history::slot_value(&older, &key)), ("key-2".into(), "key-1".into()));
    let main = history::slot(&newer, Field::Password).unwrap();
    assert_eq!(history::slot_value(&older, &main), "main-1");
    assert!(history::slot(&newer, Field::Concealed { section: 4, field: 0 }).is_none());
    assert!(history::slot(&newer, Field::Username).is_none());
}
