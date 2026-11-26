use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;

use crate::alerts::{self, SOON_DAYS, date, days, parse_day};
use crate::item::parse_contents;
use crate::watchtower::{Ranges, WatchRow, Watchtower, WatchtowerView};

#[derive(Deserialize)]
struct Case {
    name: String,
    contents: Value,
    issues: Vec<String>,
    link: String,
    expires: String,
    ignored: Vec<String>,
}

#[derive(Deserialize)]
struct Duplicates {
    name: String,
    items: Vec<Value>,
    groups: Vec<Vec<usize>>,
    ignored: Vec<usize>,
}

#[derive(Deserialize)]
struct Table {
    format: String,
    today: String,
    #[serde(rename = "soonDays")]
    soon_days: i64,
    items: Vec<Case>,
    duplicates: Vec<Duplicates>,
}

struct Offline;

impl Ranges for Offline {
    fn range(&self, _: &str) -> Option<String> {
        None
    }
}

fn table() -> Table {
    serde_json::from_str(include_str!("../../vectors/watchtower.json")).unwrap()
}

fn tower() -> Watchtower {
    Watchtower::new(Arc::new(Offline), Arc::new(|_, _| {}))
}

fn row(id: usize) -> WatchRow {
    WatchRow { workspace: "w".into(), vault: "v".into(), id: id.to_string(), title: id.to_string(), ..WatchRow::default() }
}

fn shown(view: &WatchtowerView) -> Vec<&WatchRow> {
    [
        &view.weak,
        &view.reused,
        &view.breached,
        &view.unsecured,
        &view.passkey_available,
        &view.shared_after_removal,
        &view.weak_beside_passkey,
        &view.two_factor_available,
        &view.expired,
        &view.expiring,
        &view.duplicates,
    ]
    .into_iter()
    .flatten()
    .collect()
}

#[test]
fn every_item_raises_the_alerts_of_the_shared_table() {
    let table = table();
    assert_eq!((table.format.as_str(), table.soon_days), ("vault-watchtower-v1", SOON_DAYS));
    let today = parse_day(&table.today).unwrap();
    for case in &table.items {
        let contents = parse_contents(case.contents.clone()).unwrap_or_else(|| panic!("{} does not parse", case.name));
        let mut tower = tower();
        let assessed: Vec<_> = tower.assess(row(0), &contents, false, today).into_iter().collect();
        let view = tower.view(assessed);
        let mut issues: Vec<&str> = shown(&view).iter().map(|r| r.issue.as_str()).collect();
        issues.sort_unstable();
        assert_eq!(issues, case.issues, "{}", case.name);
        let link = view.two_factor_available.first().map(|r| r.link.as_str()).unwrap_or_default();
        assert_eq!(link, case.link, "{}", case.name);
        let expires = view.expired.iter().chain(&view.expiring).next().map(|r| r.date.as_str()).unwrap_or_default();
        assert_eq!(expires, case.expires, "{}", case.name);
        let ignored: Vec<&str> = view.ignored.iter().map(|r| r.issue.as_str()).collect();
        assert_eq!(ignored, case.ignored, "{}", case.name);
    }
}

#[test]
fn logins_for_the_same_site_and_username_are_duplicates() {
    let table = table();
    let today = parse_day(&table.today).unwrap();
    for case in &table.duplicates {
        let mut tower = tower();
        let assessed = case
            .items
            .iter()
            .enumerate()
            .filter_map(|(i, value)| tower.assess(row(i), &parse_contents(value.clone()).unwrap(), false, today))
            .collect();
        let view = tower.view(assessed);
        let members = |rows: &[WatchRow], issue: &str| {
            let mut ids: Vec<usize> = rows.iter().filter(|r| r.issue == issue).map(|r| r.id.parse().unwrap()).collect();
            ids.sort_unstable();
            ids
        };
        let mut grouped: Vec<Vec<usize>> = Vec::new();
        for group in 0..view.duplicates.iter().map(|r| r.group + 1).max().unwrap_or_default() {
            let rows: Vec<WatchRow> = view.duplicates.iter().filter(|r| r.group == group).cloned().collect();
            let size = u64::try_from(case.groups[grouped.len()].len()).unwrap();
            assert!(rows.iter().all(|r| r.count == size), "{}", case.name);
            grouped.push(members(&rows, "duplicates"));
        }
        let expected: Vec<Vec<usize>> =
            case.groups.iter().map(|group| group.iter().copied().filter(|i| !case.ignored.contains(i)).collect()).collect();
        assert_eq!(grouped, expected, "{}", case.name);
        assert_eq!(members(&view.ignored, "duplicates"), case.ignored, "{}", case.name);
    }
}

#[test]
fn days_and_dates_round_trip_across_month_year_and_leap_boundaries() {
    assert_eq!(days(1970, 1, 1), 0);
    for text in ["1999-12-31", "2000-02-29", "2024-02-29", "2026-11-26", "2100-03-01"] {
        assert_eq!(date(parse_day(text).unwrap()), text);
    }
    assert_eq!(parse_day("2026-02-29"), None);
    assert_eq!(days(2027, 1, 1) - days(2026, 12, 31), 1);
}

#[test]
fn the_bundled_lists_name_their_sources_and_licences() {
    let list: Value = serde_json::from_str(include_str!("../../../src/watchtower-sites.json")).unwrap();
    assert!(list["passkeys"]["source"].as_str().unwrap().contains("passkeys.2fa.directory"));
    assert!(list["passkeys"]["license"].as_str().unwrap().starts_with("CC BY 4.0"));
    assert!(list["twoFactor"]["source"].as_str().unwrap().contains("2fa.directory"));
    assert!(list["twoFactor"]["license"].as_str().unwrap().starts_with("MIT"));
    assert!(list["twoFactor"]["notice"].as_str().unwrap().contains("Permission is hereby granted"));
    let domains: Vec<&str> = list["passkeys"]["domains"].as_array().unwrap().iter().map(|d| d.as_str().unwrap()).collect();
    assert!(domains.len() > 100 && domains.windows(2).all(|pair| pair[0] < pair[1]));
    let sites = list["twoFactor"]["sites"].as_object().unwrap();
    assert!(sites.len() > 500);
    let well_formed = |domain: &str| domain == domain.to_lowercase() && !domain.contains('/') && domain.contains('.');
    assert!(domains.iter().all(|domain| well_formed(domain)));
    for (domain, setup) in sites {
        assert!(well_formed(domain), "{domain}");
        assert!(setup.as_str().is_some_and(|url| url.is_empty() || url.starts_with("https://")), "{domain}");
    }
}

#[test]
fn hosts_match_a_listed_domain_or_any_parent_but_never_a_top_level_domain() {
    let find = |host: &str| alerts::listed(host, |candidate| ["example.com", "com"].contains(&candidate).then(|| candidate.to_string()));
    assert_eq!(find("example.com").as_deref(), Some("example.com"));
    assert_eq!(find("a.b.example.com").as_deref(), Some("example.com"));
    assert_eq!(find("example.org"), None);
}
