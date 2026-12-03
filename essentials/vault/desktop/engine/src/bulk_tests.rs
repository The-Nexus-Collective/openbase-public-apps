use serde_json::{Value, json};

use crate::bridge::{BulkAction, BulkFailure, ItemRef};
use crate::bulk::{Bulk, BulkAct};
use crate::session::Session;
use crate::session_tests::{MemoryStore, person};
use crate::store::Store;
use crate::text::msg_with;
use crate::vaults::Vaults;
use crate::vaults_tests::world;

fn login(title: &str, tags: &[&str], favorite: bool) -> Value {
    json!({ "title": title, "kind": "login", "username": "ana", "password": "pw-1", "url": "https://bank.example", "notes": "",
        "favorite": favorite, "tags": tags })
}

fn at(vault: &str, id: &str) -> ItemRef {
    ItemRef { vault: vault.into(), id: id.into() }
}

fn run(bulk: &mut Bulk, vaults: &mut Vaults<&MemoryStore>, session: &mut Session, items: Vec<ItemRef>, action: BulkAction) {
    bulk.run(BulkAct::Close, vaults, session);
    let mut again = bulk.run(BulkAct::Start(items, action), vaults, session);
    while again {
        again = bulk.run(BulkAct::Step, vaults, session);
    }
}

#[test]
fn moving_several_items_reports_progress_one_item_per_step_and_skips_items_already_there() {
    let world = world();
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, work_key) = world.vault(&world.me, &[], "Work");
    let bank = world.put(&personal, &personal_key, login("Bank", &[], false));
    let mail = world.put(&personal, &personal_key, login("Mail", &[], false));
    let there = world.put(&work, &work_key, login("Wiki", &[], false));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &work).unwrap();
    let mut bulk = Bulk::default();

    let items = vec![at(&personal, &bank), at(&personal, &mail), at(&work, &there), at(&personal, &bank)];
    assert!(bulk.run(BulkAct::Start(items, BulkAction::Move { to: work.clone() }), &mut vaults, &mut session));
    let view = bulk.view().unwrap();
    assert_eq!((view.total, view.done, view.running), (3, 0, true));
    assert!(bulk.run(BulkAct::Step, &mut vaults, &mut session));
    assert_eq!(bulk.view().unwrap().done, 1);
    assert!(!bulk.run(BulkAct::Start(vec![at(&work, &there)], BulkAction::Delete), &mut vaults, &mut session));
    assert!(bulk.run(BulkAct::Step, &mut vaults, &mut session));
    assert!(!bulk.run(BulkAct::Step, &mut vaults, &mut session));

    let view = bulk.view().unwrap();
    assert_eq!((view.total, view.done, view.changed, view.running), (3, 3, 2, false));
    assert!(view.failures.is_empty());
    assert!(vaults.items(&mut session, &personal).is_empty());
    let mut titles: Vec<String> = vaults.items(&mut session, &work).into_iter().map(|l| l.title).collect();
    titles.sort();
    assert_eq!(titles, ["Bank", "Mail", "Wiki"]);
    assert_eq!(world.server_item(&there, &work_key)["title"], "Wiki");

    let first = view.id;
    assert!(!bulk.run(BulkAct::Close, &mut vaults, &mut session));
    assert!(bulk.view().is_none());
    run(&mut bulk, &mut vaults, &mut session, vec![at(&work, &there)], BulkAction::Favorite { favorite: true });
    assert_ne!(bulk.view().unwrap().id, first);
}

#[test]
fn a_mixed_selection_changes_what_it_may_and_reports_the_rest_by_title() {
    let world = world();
    let owner = person("owner");
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (team, team_key) = world.vault(&owner, &[(&world.me, "viewer")], "Team");
    let (frozen, frozen_key) = world.vault(&world.me, &[], "Frozen");
    world.fake.state().vaults.get_mut(&frozen).unwrap().rotation_required = true;
    let mine = world.put(&personal, &personal_key, login("Bank", &[], false));
    let shared = world.put(&team, &team_key, login("Shared", &[], false));
    let paused = world.put(&frozen, &frozen_key, login("Paused", &[], false));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    for vault in [&personal, &team, &frozen] {
        vaults.load(&mut session, vault).unwrap();
    }
    vaults.confirm(&mut session, &team).unwrap();
    let mut bulk = Bulk::default();
    let items = || vec![at(&personal, &mine), at(&team, &shared), at(&frozen, &paused)];

    run(&mut bulk, &mut vaults, &mut session, items(), BulkAction::Delete);
    let view = bulk.view().unwrap();
    assert_eq!((view.done, view.changed), (3, 1));
    assert_eq!(
        view.failures,
        [
            BulkFailure { title: "Shared".into(), reason: msg_with("vaultViewOnlyNamed", &[("vault", "Team")]) },
            BulkFailure { title: "Paused".into(), reason: msg_with("vaultRotatingNamed", &[("vault", "Frozen")]) },
        ]
    );
    assert!(world.fake.state().deleted.contains_key(&mine));
    assert!(world.fake.state().items.contains_key(&shared));
    assert!(world.fake.state().items.contains_key(&paused));

    bulk.run(BulkAct::Close, &mut vaults, &mut session);
    let (work, _) = world.vault(&world.me, &[], "Work");
    vaults.load(&mut session, &work).unwrap();
    run(&mut bulk, &mut vaults, &mut session, vec![at(&team, &shared), at(&frozen, &paused)], BulkAction::Copy { to: work.clone() });
    let view = bulk.view().unwrap();
    assert_eq!((view.changed, view.failures.len()), (2, 0));
    let mut titles: Vec<String> = vaults.items(&mut session, &work).into_iter().map(|l| l.title).collect();
    titles.sort();
    assert_eq!(titles, ["Paused", "Shared"]);
}

#[test]
fn archiving_and_restoring_a_selection_preserves_items_and_leaves_viewers_unchanged() {
    let world = world();
    let owner = person("owner");
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, work_key) = world.vault(&world.me, &[], "Work");
    let (team, team_key) = world.vault(&owner, &[(&world.me, "viewer")], "Read only");
    let first = world.put(&personal, &personal_key, login("First", &["tag"], true));
    let second = world.put(&work, &work_key, login("Second", &[], false));
    let viewer = world.put(&team, &team_key, login("Shared", &[], false));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    for id in [&personal, &work, &team] {
        vaults.load(&mut session, id).unwrap();
    }
    vaults.confirm(&mut session, &team).unwrap();

    let mut bulk = Bulk::default();
    let items = || vec![at(&personal, &first), at(&work, &second), at(&team, &viewer), at(&work, &second)];
    for archived in [true, false] {
        run(&mut bulk, &mut vaults, &mut session, items(), BulkAction::Archive { archived });
        let result = bulk.view().unwrap();
        assert_eq!((result.total, result.done, result.changed, result.failures.len()), (3, 3, 2, 1));
        assert_eq!(result.failures[0].title, "Shared");
        assert_eq!(world.server_item(&first, &personal_key)["archived"].as_bool().unwrap_or(false), archived);
        assert_eq!(world.server_item(&second, &work_key)["archived"].as_bool().unwrap_or(false), archived);
        assert_eq!(world.server_item(&first, &personal_key)["tags"], json!(["tag"]));
        assert!(world.fake.state().deleted.is_empty());
        assert_eq!(world.fake.state().items[&viewer].version, 1);

        run(&mut bulk, &mut vaults, &mut session, items(), BulkAction::Archive { archived });
        assert_eq!(bulk.view().unwrap().changed, 0);
    }
    assert_eq!(world.fake.state().items[&first].version, 3);
    assert_eq!(world.fake.state().items[&second].version, 3);
}

#[test]
fn copying_into_the_same_vault_duplicates() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    let bank = world.put(&personal, &key, login("Bank", &["money"], false));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let mut bulk = Bulk::default();

    run(&mut bulk, &mut vaults, &mut session, vec![at(&personal, &bank)], BulkAction::Copy { to: personal.clone() });
    let mut titles: Vec<String> = vaults.items(&mut session, &personal).into_iter().map(|l| l.title).collect();
    titles.sort();
    assert_eq!(titles, ["Bank", "Bank copy"]);
}

#[test]
fn favorites_and_tags_change_only_the_items_that_need_it() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    let bank = world.put(&personal, &key, login("Bank", &["Money"], true));
    let mail = world.put(&personal, &key, login("Mail", &[], false));
    let card = world.put(&personal, &key, json!({ "title": "Card", "kind": "card", "number": "4111" }));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let mut bulk = Bulk::default();
    let both = || vec![at(&personal, &bank), at(&personal, &mail)];
    let saves = || world.fake.state().calls.iter().filter(|c| *c == "saveItem").count();

    let before = saves();
    run(&mut bulk, &mut vaults, &mut session, both(), BulkAction::Favorite { favorite: true });
    assert_eq!((bulk.view().unwrap().changed, saves() - before), (1, 1));
    assert_eq!(world.server_item(&mail, &key)["favorite"], true);

    run(&mut bulk, &mut vaults, &mut session, both(), BulkAction::AddTag { tag: " money ".into() });
    assert_eq!(bulk.view().unwrap().changed, 1);
    assert_eq!(world.server_item(&bank, &key)["tags"], json!(["Money"]));
    assert_eq!(world.server_item(&mail, &key)["tags"], json!(["money"]));

    run(&mut bulk, &mut vaults, &mut session, both(), BulkAction::RemoveTag { tag: "MONEY".into() });
    assert_eq!(bulk.view().unwrap().changed, 2);
    assert_eq!(world.server_item(&bank, &key)["tags"], json!([]));
    assert_eq!(world.server_item(&mail, &key)["tags"], json!([]));

    run(&mut bulk, &mut vaults, &mut session, vec![at(&personal, &card)], BulkAction::AddTag { tag: "x".into() });
    let view = bulk.view().unwrap();
    assert_eq!((view.changed, view.failures.len()), (0, 1));
    assert_eq!(view.failures[0].title, "Card");

    assert!(!bulk.run(BulkAct::Start(both(), BulkAction::AddTag { tag: "  ".into() }), &mut vaults, &mut session));
    assert!(!bulk.run(BulkAct::Start(Vec::new(), BulkAction::Delete), &mut vaults, &mut session));
}

#[test]
fn a_move_whose_delete_fails_counts_as_a_failure_naming_both_vaults() {
    let world = world();
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, _) = world.vault(&world.me, &[], "Work");
    let bank = world.put(&personal, &personal_key, login("Bank", &[], false));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &work).unwrap();
    world.reseal(&bank, &personal_key, login("Bank changed elsewhere", &[], false));
    let mut bulk = Bulk::default();

    run(&mut bulk, &mut vaults, &mut session, vec![at(&personal, &bank)], BulkAction::Move { to: work.clone() });
    let view = bulk.view().unwrap();
    assert_eq!(view.changed, 0);
    assert_eq!(view.failures.len(), 1);
    assert!(view.failures[0].reason.contains("copiedNotRemoved"));
    assert_eq!(vaults.items(&mut session, &work).len(), 1);
}

#[test]
fn stopping_drops_the_rest_of_the_batch() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    let bank = world.put(&personal, &key, login("Bank", &[], false));
    let mail = world.put(&personal, &key, login("Mail", &[], false));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let mut bulk = Bulk::default();

    assert!(bulk.run(BulkAct::Start(vec![at(&personal, &bank), at(&personal, &mail)], BulkAction::Delete), &mut vaults, &mut session));
    assert!(bulk.run(BulkAct::Step, &mut vaults, &mut session));
    assert!(!bulk.run(BulkAct::Close, &mut vaults, &mut session));
    assert!(bulk.running());
    bulk.stop();
    assert!(!bulk.running());
    assert!(bulk.view().is_none());
    assert!(!bulk.run(BulkAct::Step, &mut vaults, &mut session));
    assert!(world.fake.state().items.contains_key(&mail));
}
