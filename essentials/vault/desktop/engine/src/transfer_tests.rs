use serde_json::{Value, json};

use crate::session_tests::person;
use crate::store::Store;
use crate::vaults::VaultError;
use crate::vaults_tests::world;

fn login(title: &str) -> Value {
    json!({ "title": title, "kind": "login", "username": "ana", "password": "pw-1", "url": "https://bank.example", "notes": "n",
        "favorite": true, "tags": ["money"] })
}

#[test]
fn duplicate_adds_a_copy_titled_copy_in_the_same_vault() {
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Personal");
    let item = world.put(&vault, &key, login("Bank"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();

    let copy = vaults.duplicate(&mut session, &vault, &item).unwrap();
    assert_ne!(copy, item);
    let saved = world.server_item(&copy, &key);
    assert_eq!((saved["title"].as_str(), saved["password"].as_str(), saved["tags"].clone()), (Some("Bank copy"), Some("pw-1"), json!(["money"])));
    assert_eq!(world.fake.state().items[&copy].vault, vault);
    assert_eq!(world.server_item(&item, &key)["title"], "Bank");
}

#[test]
fn move_re_encrypts_into_the_target_vault_then_deletes_the_source() {
    let world = world();
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, work_key) = world.vault(&world.me, &[], "Work");
    let item = world.put(&personal, &personal_key, login("Bank"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &work).unwrap();

    let (moved, deleted) = vaults.move_to(&mut session, &personal, &item, &work).unwrap();
    assert_eq!(deleted, Ok(()));
    let state = world.fake.state().items[&moved].clone();
    assert_eq!((state.vault.as_str(), state.version), (work.as_str(), 1));
    assert_eq!(world.server_item(&moved, &work_key)["title"], "Bank");
    assert!(!world.fake.state().items.contains_key(&item));
    assert!(world.fake.state().deleted.contains_key(&item));
    let calls: Vec<String> = world.fake.state().calls.iter().filter(|c| *c == "saveItem" || *c == "deleteItem").cloned().collect();
    assert_eq!(calls, ["saveItem", "deleteItem"]);
    assert!(vaults.items(&mut session, &personal).is_empty());
    assert_eq!(vaults.items(&mut session, &work).len(), 1);
}

#[test]
fn copy_to_another_vault_keeps_the_original() {
    let world = world();
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, work_key) = world.vault(&world.me, &[], "Work");
    let item = world.put(&personal, &personal_key, login("Bank"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &work).unwrap();

    let copy = vaults.copy_to(&mut session, &personal, &item, &work).unwrap();
    assert_eq!(world.server_item(&copy, &work_key)["title"], "Bank");
    assert_eq!(world.server_item(&item, &personal_key)["title"], "Bank");
    assert_eq!(vaults.copy_to(&mut session, &personal, &item, &personal), Err(VaultError::Refused(crate::text::msg("alreadyInVault"))));
}

#[test]
fn a_failed_delete_after_moving_keeps_both_copies_and_reports_it() {
    let world = world();
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, _) = world.vault(&world.me, &[], "Work");
    let item = world.put(&personal, &personal_key, login("Bank"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &work).unwrap();
    world.reseal(&item, &personal_key, login("Bank changed elsewhere"));

    let (moved, deleted) = vaults.move_to(&mut session, &personal, &item, &work).unwrap();
    assert_eq!(deleted, Err(VaultError::Conflict));
    assert_eq!(world.fake.state().items[&moved].vault, work);
    assert_eq!(world.fake.state().items[&item].vault, personal);
}

#[test]
fn moving_refuses_a_view_only_or_rotating_vault_before_writing_anything() {
    let world = world();
    let owner = person("owner");
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (team, team_key) = world.vault(&owner, &[(&world.me, "viewer")], "Team");
    let (frozen, frozen_key) = world.vault(&world.me, &[], "Frozen");
    world.fake.state().vaults.get_mut(&frozen).unwrap().rotation_required = true;
    let mine = world.put(&personal, &personal_key, login("Bank"));
    let shared = world.put(&team, &team_key, login("Shared"));
    let paused = world.put(&frozen, &frozen_key, login("Paused"));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    for vault in [&personal, &team, &frozen] {
        vaults.load(&mut session, vault).unwrap();
    }
    vaults.confirm(&mut session, &team).unwrap();
    let before = world.fake.state().items.clone();

    let view_only = VaultError::Refused(crate::text::msg_with("vaultViewOnlyNamed", &[("vault", "Team")]));
    let rotating = VaultError::Refused(crate::text::msg_with("vaultRotatingNamed", &[("vault", "Frozen")]));
    assert_eq!(vaults.move_to(&mut session, &personal, &mine, &team), Err(view_only.clone()));
    assert_eq!(vaults.move_to(&mut session, &personal, &mine, &frozen), Err(rotating.clone()));
    assert_eq!(vaults.move_to(&mut session, &team, &shared, &personal), Err(view_only.clone()));
    assert_eq!(vaults.duplicate(&mut session, &team, &shared), Err(view_only));
    assert_eq!(vaults.duplicate(&mut session, &frozen, &paused), Err(rotating));
    assert_eq!(world.fake.state().items, before);

    let copied = vaults.copy_to(&mut session, &team, &shared, &personal).unwrap();
    assert_eq!(world.fake.state().items[&copied].vault, personal);
}

#[test]
fn an_unsupported_item_is_not_copied() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    let (work, _) = world.vault(&world.me, &[], "Work");
    let card = world.put(&personal, &key, json!({ "title": "Card", "kind": "card", "number": "4111" }));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &work).unwrap();
    assert!(matches!(vaults.move_to(&mut session, &personal, &card, &work), Err(VaultError::Refused(_))));
    assert!(matches!(vaults.duplicate(&mut session, &personal, &card), Err(VaultError::Refused(_))));
    assert_eq!(world.fake.state().items.len(), 1);
}
