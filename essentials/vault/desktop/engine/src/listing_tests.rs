use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::bridge::{ItemRef, ItemScope, ItemSort, SortBy, TagRow};
use crate::item::{Contents, parse_contents};
use crate::listing::{Showing, favorites, list, recent};
use crate::search::parse;
use crate::session::Session;
use crate::session_tests::{MemoryStore, person};
use crate::store::Store;
use crate::tags::tree as tags;
use crate::vaults::Vaults;
use crate::vaults_tests::{World, world};

fn item(title: &str, favorite: bool, tags: &[&str]) -> Value {
    json!({ "title": title, "kind": "login", "username": "", "password": "pw", "url": "", "notes": "", "favorite": favorite, "tags": tags })
}

struct Seeded {
    world: World,
    personal: String,
    work: String,
    ids: BTreeMap<String, String>,
}

fn seeded() -> Seeded {
    let world = world();
    let (personal, personal_key) = world.vault(&world.me, &[], "Personal");
    let (work, work_key) = world.vault(&world.me, &[], "Work");
    let mut ids = BTreeMap::new();
    for (vault, key, contents) in [
        (&personal, &personal_key, item("Bank", true, &["money", "Home"])),
        (&personal, &personal_key, item("Wi-Fi", false, &["home "])),
        (&work, &work_key, item("Cloud", true, &["work", "money", "money"])),
        (&work, &work_key, item("Archive", false, &[])),
    ] {
        let title = contents["title"].as_str().unwrap_or_default().to_string();
        ids.insert(title, world.put(vault, key, contents));
    }
    Seeded { world, personal, work, ids }
}

fn opened(seeded: &Seeded) -> (Session, Vaults<&MemoryStore>) {
    let mut session = seeded.world.session();
    let mut vaults = seeded.world.vaults(Store::memory());
    vaults.load(&mut session, &seeded.personal).unwrap();
    vaults.load(&mut session, &seeded.work).unwrap();
    (session, vaults)
}

fn names(seeded: &Seeded) -> BTreeMap<String, String> {
    BTreeMap::from([(seeded.personal.clone(), "Personal".into()), (seeded.work.clone(), "Work".into())])
}

fn shown(seeded: &Seeded, showing: &Showing, sort: ItemSort) -> Vec<(String, String)> {
    let (mut session, mut vaults) = opened(seeded);
    list(vaults.entries(&mut session), &names(seeded), showing, sort, &[], None).into_iter().map(|row| (row.title, row.vault_name)).collect()
}

fn titles(seeded: &Seeded, showing: &Showing, sort: ItemSort) -> Vec<String> {
    shown(seeded, showing, sort).into_iter().map(|(title, _)| title).collect()
}

fn pairs(rows: &[(&str, &str)]) -> Vec<(String, String)> {
    rows.iter().map(|(a, b)| ((*a).into(), (*b).into())).collect()
}

#[test]
fn all_items_lists_every_open_vault_and_names_each_row_s_vault() {
    let seeded = seeded();
    assert_eq!(
        shown(&seeded, &Showing::Scope(&ItemScope::All), ItemSort::default()),
        pairs(&[("Archive", "Work"), ("Bank", "Personal"), ("Cloud", "Work"), ("Wi-Fi", "Personal")])
    );
}

#[test]
fn a_selected_vault_lists_only_its_own_items() {
    let seeded = seeded();
    assert_eq!(titles(&seeded, &Showing::Vault(Some(&seeded.personal)), ItemSort::default()), ["Bank", "Wi-Fi"]);
    assert!(titles(&seeded, &Showing::Vault(None), ItemSort::default()).is_empty());
}

#[test]
fn favorites_list_favorite_items_across_vaults() {
    let seeded = seeded();
    assert_eq!(shown(&seeded, &Showing::Scope(&ItemScope::Favorites), ItemSort::default()), pairs(&[("Bank", "Personal"), ("Cloud", "Work")]));
}

#[test]
fn a_tag_lists_its_items_across_vaults_ignoring_surrounding_spaces() {
    let seeded = seeded();
    let money = ItemScope::Tag { name: "money".into() };
    assert_eq!(titles(&seeded, &Showing::Scope(&money), ItemSort::default()), ["Bank", "Cloud"]);
    let home = ItemScope::Tag { name: "home".into() };
    assert_eq!(titles(&seeded, &Showing::Scope(&home), ItemSort::default()), ["Bank", "Wi-Fi"]);
    let shouted = ItemScope::Tag { name: "HOME".into() };
    assert_eq!(titles(&seeded, &Showing::Scope(&shouted), ItemSort::default()), ["Bank", "Wi-Fi"]);
}

#[test]
fn tags_are_counted_once_per_item_and_grouped_without_regard_to_case() {
    let seeded = seeded();
    let (mut session, mut vaults) = opened(&seeded);
    let entries = vaults.entries(&mut session);
    let row = |name: &str, count: u32| TagRow { name: name.into(), label: name.into(), parent: String::new(), count };
    assert_eq!(tags(entries.iter().filter_map(|(_, contents)| *contents)), [row("Home", 2), row("money", 2), row("work", 1)]);
    assert_eq!(favorites(entries.iter().filter_map(|(_, contents)| *contents)), 2);
}

#[test]
fn a_merged_tag_shows_its_most_common_spelling_and_lowercases_unicode() {
    let contents: Vec<Contents> = [&["home"][..], &["Home"], &["home", "HOME"], &["ŻÓŁW"], &["żółw"], &["żółw"]]
        .into_iter()
        .filter_map(|tags| parse_contents(item("x", false, tags)))
        .collect();
    let row = |name: &str, count: u32| TagRow { name: name.into(), label: name.into(), parent: String::new(), count };
    assert_eq!(tags(&contents), [row("home", 3), row("żółw", 3)]);
}

#[test]
fn search_spans_every_vault() {
    let seeded = seeded();
    assert_eq!(shown(&seeded, &Showing::Search(parse("a", &[]), false), ItemSort::default()), pairs(&[("Archive", "Work"), ("Bank", "Personal")]));
}

#[test]
fn items_sort_by_title_modified_or_created_in_either_direction_with_undated_items_last() {
    let seeded = seeded();
    {
        let mut state = seeded.world.fake.state();
        for (title, created, modified) in [
            ("Bank", "2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z"),
            ("Cloud", "2026-02-01T00:00:00.000Z", "2026-02-15T00:00:00.000Z"),
            ("Wi-Fi", "2026-01-15T00:00:00.000Z", "2026-04-01T00:00:00.000Z"),
        ] {
            let record = state.items.get_mut(&seeded.ids[title]).unwrap();
            record.created_at = Some(created.into());
            record.updated_at = Some(modified.into());
        }
    }
    let all = Showing::Scope(&ItemScope::All);
    let sorted = |by, ascending| titles(&seeded, &all, ItemSort { by, ascending });
    assert_eq!(sorted(SortBy::Title, true), ["Archive", "Bank", "Cloud", "Wi-Fi"]);
    assert_eq!(sorted(SortBy::Title, false), ["Wi-Fi", "Cloud", "Bank", "Archive"]);
    assert_eq!(sorted(SortBy::Created, true), ["Bank", "Wi-Fi", "Cloud", "Archive"]);
    assert_eq!(sorted(SortBy::Created, false), ["Cloud", "Wi-Fi", "Bank", "Archive"]);
    assert_eq!(sorted(SortBy::Modified, true), ["Cloud", "Bank", "Wi-Fi", "Archive"]);
    assert_eq!(sorted(SortBy::Modified, false), ["Wi-Fi", "Bank", "Cloud", "Archive"]);
}

#[test]
fn rows_say_what_can_be_copied_opened_and_changed() {
    let world = world();
    let owner = person("owner");
    let (shared, key) = world.vault(&owner, &[(&world.me, "viewer")], "Shared");
    world.put(
        &shared,
        &key,
        json!({ "title": "Site", "kind": "login", "username": "", "password": "pw", "url": "", "notes": "", "totp": "JBSWY3DPEHPK3PXP",
            "urls": [{ "label": "Admin", "url": "https://admin.example.com" }] }),
    );
    let (mine, my_key) = world.vault(&world.me, &[], "Mine");
    world.put(&mine, &my_key, json!({ "title": "Note", "kind": "note", "username": "", "password": "", "url": "", "notes": "hi" }));
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &shared).unwrap();
    vaults.confirm(&mut session, &shared).unwrap();
    vaults.load(&mut session, &mine).unwrap();
    let rows = list(vaults.entries(&mut session), &BTreeMap::new(), &Showing::Scope(&ItemScope::All), ItemSort::default(), &[], None);
    let flags: Vec<_> = rows.iter().map(|r| (r.title.as_str(), r.has_username, r.has_password, r.has_totp, r.website.as_str(), r.editable)).collect();
    assert_eq!(flags, [("Note", false, false, false, "", true), ("Site", false, true, true, "https://admin.example.com", false)]);
}

#[test]
fn recently_opened_items_come_first_newest_first_and_never_from_the_archive() {
    let seeded = seeded();
    let (mut session, mut vaults) = opened(&seeded);
    let at = |title: &str, vault: &str| ItemRef { vault: vault.into(), id: seeded.ids[title].clone() };
    let used = [at("Cloud", &seeded.work), at("Bank", &seeded.personal), ItemRef { vault: seeded.work.clone(), id: "gone".into() }];
    let sort = |ascending| ItemSort { by: SortBy::Recent, ascending };
    let order = |vaults: &mut Vaults<&MemoryStore>, session: &mut Session, sort| -> Vec<String> {
        list(vaults.entries(session), &names(&seeded), &Showing::Scope(&ItemScope::All), sort, &used, None).into_iter().map(|row| row.title).collect()
    };
    assert_eq!(order(&mut vaults, &mut session, sort(false)), ["Cloud", "Bank", "Archive", "Wi-Fi"]);
    assert_eq!(order(&mut vaults, &mut session, sort(true)), ["Bank", "Cloud", "Archive", "Wi-Fi"]);
    let first: Vec<String> = recent(vaults.entries(&mut session), &names(&seeded), &used, 1).into_iter().map(|row| row.title).collect();
    assert_eq!(first, ["Cloud"]);
    vaults.edit(&mut session, &seeded.work, &seeded.ids["Cloud"], |c| c.archived = true).unwrap();
    let left: Vec<String> = recent(vaults.entries(&mut session), &names(&seeded), &used, 10).into_iter().map(|row| row.title).collect();
    assert_eq!(left, ["Bank"]);
}

#[test]
fn a_parent_tag_lists_the_items_of_its_nested_tags() {
    let world = world();
    let (personal, key) = world.vault(&world.me, &[], "Personal");
    for (title, tags) in [("Code", &["Work/Code"][..]), ("Desk", &["work"]), ("Shop", &["Workshop"]), ("Infra", &["work/infra/ci"])] {
        world.put(&personal, &key, item(title, false, tags));
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &personal).unwrap();
    let titles = |vaults: &mut Vaults<&MemoryStore>, session: &mut Session, name: &str| -> Vec<String> {
        let scope = ItemScope::Tag { name: name.into() };
        list(vaults.entries(session), &BTreeMap::new(), &Showing::Scope(&scope), ItemSort::default(), &[], None)
            .into_iter()
            .map(|row| row.title)
            .collect()
    };
    assert_eq!(titles(&mut vaults, &mut session, "Work"), ["Code", "Desk", "Infra"]);
    assert_eq!(titles(&mut vaults, &mut session, "work/INFRA"), ["Infra"]);
    let query = parse("=tag:work/code", &[]);
    let found: Vec<String> = list(vaults.entries(&mut session), &BTreeMap::new(), &Showing::Search(query, false), ItemSort::default(), &[], None)
        .into_iter()
        .map(|row| row.title)
        .collect();
    assert_eq!(found, ["Code"]);
}

#[test]
fn title_order_uses_the_active_language_in_search_and_in_lists() {
    let collator = |locale| crate::listing::title_collator(Some(locale)).unwrap();
    let labels = ["Zebra", "Łódź", "Lemon", "Äpfel"];
    let world = world();
    let (vault, key) = world.vault(&world.me, &[], "Workspace");
    for title in labels {
        let mut contents = item(title, false, &[]);
        contents["notes"] = json!("shared synthetic query");
        world.put(&vault, &key, contents);
    }
    let mut session = world.session();
    let mut vaults = world.vaults(Store::memory());
    vaults.load(&mut session, &vault).unwrap();
    let expected = ["Äpfel", "Lemon", "Łódź", "Zebra"];
    for (locale, showing) in [("pl-PL", Showing::Scope(&ItemScope::All)), ("de-DE", Showing::Search(parse("synthetic", &[]), false))] {
        let locale = collator(locale);
        let rows = list(vaults.entries(&mut session), &BTreeMap::new(), &showing, ItemSort::default(), &[], Some(&locale));
        assert_eq!(rows.iter().map(|row| row.title.as_str()).collect::<Vec<_>>(), expected);
    }
    let mut norwegian = ["Ås", "Øya", "Zebra", "Ære"];
    let locale = collator("nb-NO");
    norwegian.sort_by(|a, b| crate::listing::compare_titles(Some(&locale), a, b));
    assert_eq!(norwegian, ["Zebra", "Ære", "Øya", "Ås"]);
}
