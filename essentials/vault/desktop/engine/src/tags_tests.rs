use serde_json::{Value, json};

use crate::bridge::{BulkAction, BulkFailure};
use crate::bulk::{Bulk, BulkAct};
use crate::session::Session;
use crate::session_tests::{MemoryStore, person};
use crate::store::Store;
use crate::text::msg_with;
use crate::vaults::Vaults;
use crate::vaults_tests::world;

fn login(title: &str, tags: &[&str], notes: &str) -> Value {
    json!({ "title": title, "kind": "login", "username": "ana", "password": "pw-1", "url": "", "notes": notes, "tags": tags })
}

fn run(bulk: &mut Bulk, vaults: &mut Vaults<&MemoryStore>, session: &mut Session, action: BulkAction) -> u32 {
    bulk.run(BulkAct::Close, vaults, session);
    let items = vaults.tagged(&action);
    let mut again = bulk.run(BulkAct::Start(items, action), vaults, session);
    let mut steps = 0;
    while again {
        again = bulk.run(BulkAct::Step, vaults, session);
        steps += 1;
    }
    steps
}

fn updates(world: &crate::vaults_tests::World) -> Vec<String> {
    world.fake.state().calls.iter().filter(|call| call.starts_with("updateItems")).cloned().collect()
}

#[test]
fn renaming_a_tag_rewrites_it_and_its_nested_tags_in_atomic_batches_across_vaults() {
    let world = world();
    let editor = person("owner");
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (team, team_key) = world.vault(&editor, &[(&world.me, "editor")], "Team");
    let mut ids = Vec::new();
    for n in 0..95 {
        ids.push(world.put(&personal, &personal_key, login(&format!("Item {n}"), &[if n % 2 == 0 { "Work/Code" } else { "work" }, "dev"], "")));
    }
    let shop = world.put(&personal, &personal_key, login("Workshop", &["Workshop"], ""));
    let shared = world.put(&team, &team_key, login("Wiki", &["WORK"], ""));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &team).unwrap();
    vaults.confirm(&mut session, &team).unwrap();
    let mut bulk = Bulk::default();

    run(&mut bulk, &mut vaults, &mut session, BulkAction::RenameTag { from: "work".into(), to: "Job".into() });
    let view = bulk.view().unwrap();
    assert_eq!((view.total, view.done, view.changed, view.running), (96, 96, 96, false));
    assert!(view.failures.is_empty());
    assert_eq!(updates(&world), ["updateItems 90", "updateItems 5", "updateItems 1"]);
    assert_eq!(world.server_item(&ids[0], &personal_key)["tags"], json!(["Job/Code", "dev"]));
    assert_eq!(world.server_item(&ids[1], &personal_key)["tags"], json!(["Job", "dev"]));
    assert_eq!(world.server_item(&shared, &team_key)["tags"], json!(["Job"]));
    assert_eq!(world.server_item(&shop, &personal_key)["tags"], json!(["Workshop"]));
    assert_eq!(world.fake.state().items[&ids[0]].version, 2);
    assert!(vaults.tagged(&BulkAction::DeleteTag { tag: "work".into() }).is_empty());

    let mut fresh = world.vaults(Store::memory());
    fresh.load(&mut session, &personal).unwrap();
    assert_eq!(fresh.tagged(&BulkAction::DeleteTag { tag: "job".into() }).len(), 95);
}

#[test]
fn deleting_a_tag_skips_items_the_person_cannot_edit_and_names_them() {
    let world = world();
    let owner = person("owner");
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (team, team_key) = world.vault(&owner, &[(&world.me, "viewer")], "Team");
    let mine = world.put(&personal, &personal_key, login("Bank", &["Work/Money", "dev"], ""));
    let shared = world.put(&team, &team_key, login("Shared", &["work"], ""));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    vaults.load(&mut session, &team).unwrap();
    vaults.confirm(&mut session, &team).unwrap();
    let mut bulk = Bulk::default();

    run(&mut bulk, &mut vaults, &mut session, BulkAction::DeleteTag { tag: "Work".into() });
    let view = bulk.view().unwrap();
    assert_eq!((view.done, view.changed), (2, 1));
    assert_eq!(view.failures, [BulkFailure { title: "Shared".into(), reason: msg_with("vaultViewOnlyNamed", &[("vault", "Team")]) }]);
    assert_eq!(world.server_item(&mine, &personal_key)["tags"], json!(["dev"]));
    assert_eq!(world.server_item(&shared, &team_key)["tags"], json!(["work"]));
}

#[test]
fn an_interrupted_rename_is_finished_by_running_it_again() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    for n in 0..95 {
        world.put(&personal, &key, login(&format!("Item {n}"), &["old"], ""));
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let mut bulk = Bulk::default();
    let action = BulkAction::RenameTag { from: "old".into(), to: "new".into() };

    let items = vaults.tagged(&action);
    assert!(bulk.run(BulkAct::Start(items, action.clone()), &mut vaults, &mut session));
    assert!(bulk.run(BulkAct::Step, &mut vaults, &mut session));
    bulk.stop();
    assert_eq!(vaults.tagged(&action).len(), 5);

    run(&mut bulk, &mut vaults, &mut session, action.clone());
    assert_eq!(bulk.view().unwrap().changed, 5);
    assert_eq!(updates(&world), ["updateItems 90", "updateItems 5"]);
    assert!(vaults.tagged(&action).is_empty());
}

#[test]
fn a_vault_changed_elsewhere_is_reloaded_and_the_batch_written_again() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    let bank = world.put(&personal, &key, login("Bank", &["money"], ""));
    let mail = world.put(&personal, &key, login("Mail", &["money"], ""));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    world.reseal(&mail, &key, login("Mail", &["money", "home"], "edited elsewhere"));
    let mut bulk = Bulk::default();

    run(&mut bulk, &mut vaults, &mut session, BulkAction::RenameTag { from: "money".into(), to: "Finance".into() });
    let view = bulk.view().unwrap();
    assert_eq!((view.changed, view.failures.len()), (2, 0));
    assert_eq!(updates(&world), ["updateItems 2", "updateItems 2"]);
    assert_eq!(world.server_item(&bank, &key)["tags"], json!(["Finance"]));
    assert_eq!(world.server_item(&mail, &key)["tags"], json!(["Finance", "home"]));
    assert_eq!(world.server_item(&mail, &key)["notes"], "edited elsewhere");
}

#[test]
fn large_items_split_a_batch_by_characters() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    let notes: String = (0..190).map(|_| crate::crypto::random_uuid().unwrap()).collect();
    for n in 0..90 {
        world.put(&personal, &key, login(&format!("Item {n}"), &["big"], &notes));
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let mut bulk = Bulk::default();

    run(&mut bulk, &mut vaults, &mut session, BulkAction::DeleteTag { tag: "big".into() });
    let sizes: Vec<usize> = updates(&world).iter().map(|call| call.trim_start_matches("updateItems ").parse().unwrap()).collect();
    assert_eq!(sizes.len(), 2);
    assert!(sizes[0] < 90);
    assert_eq!(sizes.iter().sum::<usize>(), 90);
    assert_eq!(bulk.view().unwrap().changed, 90);
}

#[test]
fn a_rename_needs_both_names() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    world.put(&personal, &key, login("Bank", &["money"], ""));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let mut bulk = Bulk::default();
    for action in [BulkAction::RenameTag { from: "money".into(), to: " / ".into() }, BulkAction::RenameTag { from: " ".into(), to: "x".into() }] {
        let items = vaults.tagged(&action);
        assert!(!bulk.run(BulkAct::Start(items, action), &mut vaults, &mut session));
    }
}
