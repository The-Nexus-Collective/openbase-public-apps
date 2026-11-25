use std::collections::BTreeSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Map, Value};
use sha1::{Digest, Sha1};

use crate::core::blank;
use crate::item::{Contents, Kind, Link, Passkey};
use crate::strength::{MIN_PASSWORD, score};
use crate::watchtower::{Assessed, Ranges, WORKERS, WatchRow, Watchtower, WatchtowerView};

#[derive(Deserialize)]
struct Case {
    password: String,
    score: u8,
}

#[derive(Deserialize)]
struct Table {
    format: String,
    #[serde(rename = "minLength")]
    min_length: usize,
    cases: Vec<Case>,
}

#[test]
fn strength_matches_the_shared_table() {
    let table: Table = serde_json::from_str(include_str!("../../vectors/strength.json")).unwrap();
    assert_eq!((table.format.as_str(), table.min_length), ("vault-strength-v2", MIN_PASSWORD));
    assert_eq!(table.cases.iter().map(|c| c.score).collect::<BTreeSet<_>>(), BTreeSet::from([0, 1, 2, 3]));
    for case in &table.cases {
        assert_eq!(score(&case.password), case.score, "{:?}", case.password);
    }
}

type Answer = Box<dyn Fn(&str) -> Option<String> + Send + Sync>;

struct Fake {
    asked: Mutex<Vec<String>>,
    answer: Answer,
}

impl Ranges for Fake {
    fn range(&self, prefix: &str) -> Option<String> {
        self.asked.lock().unwrap().push(prefix.into());
        (self.answer)(prefix)
    }
}

type Answers = Receiver<(String, Option<String>)>;

fn tower(answer: Answer) -> (Watchtower, Arc<Fake>, Answers) {
    let fake = Arc::new(Fake { asked: Mutex::default(), answer });
    let (tx, rx): (Sender<(String, Option<String>)>, _) = channel();
    let mut tower = Watchtower::new(fake.clone(), Arc::new(move |prefix, body| tx.send((prefix, body)).unwrap()));
    tower.enabled = true;
    (tower, fake, rx)
}

fn sha(password: &str) -> String {
    Sha1::digest(password.as_bytes()).iter().map(|b| format!("{b:02X}")).collect()
}

fn login(password: &str, url: &str) -> Contents {
    Contents { password: password.into(), url: url.into(), ..blank() }
}

fn row(id: &str) -> WatchRow {
    WatchRow {
        workspace: "w".into(),
        vault: "v".into(),
        vault_name: "Vault".into(),
        id: id.into(),
        title: id.into(),
        detail: String::new(),
        count: 0,
        group: 0,
    }
}

fn check(tower: &mut Watchtower, logins: &[(&str, Contents)]) -> WatchtowerView {
    let assessed: Vec<Assessed> = logins.iter().filter_map(|(id, contents)| tower.assess(row(id), contents, false)).collect();
    tower.view(assessed)
}

fn settle(tower: &mut Watchtower, answers: &Answers, count: usize) {
    for _ in 0..count {
        let (prefix, body) = answers.recv_timeout(Duration::from_secs(10)).unwrap();
        tower.received(prefix, body);
    }
}

fn ids(rows: &[WatchRow]) -> Vec<(&str, u64)> {
    rows.iter().map(|r| (r.id.as_str(), r.count)).collect()
}

const STRONG: &str = "kV7pQ2xM9wL4zN8rT3yB6cF1";

#[test]
fn sends_only_the_first_five_hex_characters_of_the_hash() {
    let (mut tower, fake, answers) = tower(Box::new(|_| Some(String::new())));
    let view = check(&mut tower, &[("a", login("password", ""))]);
    assert_eq!(view.checking, 1);
    settle(&mut tower, &answers, 1);
    assert_eq!(sha("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
    assert_eq!(*fake.asked.lock().unwrap(), ["5BAA6"]);
    let view = check(&mut tower, &[("a", login("password", ""))]);
    assert_eq!((view.checking, view.unchecked, view.breached.len()), (0, 0, 0));
}

#[test]
fn padding_lines_with_count_zero_are_not_breaches() {
    let (mut tower, _, answers) = tower(Box::new(|prefix| {
        let mut lines = vec!["0000000000000000000000000000000000A:0".to_string()];
        for password in ["password", STRONG] {
            let hash = sha(password);
            let (head, tail) = hash.split_at(5);
            let count = if password == STRONG { 0 } else { 9_545_824 };
            if head == prefix {
                lines.push(format!("{tail}:{count}"));
            }
        }
        Some(lines.join("\r\n"))
    }));
    let logins = [("leaked", login("password", "")), ("padded", login(STRONG, ""))];
    check(&mut tower, &logins);
    settle(&mut tower, &answers, 2);
    let view = check(&mut tower, &logins);
    assert_eq!(ids(&view.breached), [("leaked", 9_545_824)]);
    assert_eq!((view.checking, view.unchecked), (0, 0));
}

#[test]
fn asks_once_per_prefix_and_keeps_answers_until_cleared() {
    let (mut tower, fake, answers) = tower(Box::new(|_| Some(String::new())));
    let logins = [("a", login("password", "")), ("b", login("password", "")), ("c", login(STRONG, ""))];
    let first = check(&mut tower, &logins);
    assert_eq!(first.checking, 3);
    let again = check(&mut tower, &logins);
    assert_eq!(again.checking, 3);
    settle(&mut tower, &answers, 2);
    check(&mut tower, &logins);
    tower.retry();
    check(&mut tower, &logins);
    let mut asked = fake.asked.lock().unwrap().clone();
    asked.sort();
    assert_eq!(
        asked,
        [sha("password")[..5].to_string(), sha(STRONG)[..5].to_string()].into_iter().collect::<BTreeSet<_>>().into_iter().collect::<Vec<_>>()
    );
    tower.clear();
    check(&mut tower, &logins);
    settle(&mut tower, &answers, 2);
    assert_eq!(fake.asked.lock().unwrap().len(), 4);
}

#[test]
fn offline_leaves_logins_not_checked_and_retries_later() {
    let (mut tower, fake, answers) = tower(Box::new(|_| None));
    let logins = [("a", login("password", ""))];
    check(&mut tower, &logins);
    settle(&mut tower, &answers, 1);
    let view = check(&mut tower, &logins);
    assert_eq!((view.checking, view.unchecked, view.breached.len()), (0, 1, 0));
    assert_eq!(fake.asked.lock().unwrap().len(), 1);
    tower.retry();
    let view = check(&mut tower, &logins);
    assert_eq!(view.checking, 1);
    settle(&mut tower, &answers, 1);
    assert_eq!(fake.asked.lock().unwrap().len(), 2);
}

#[test]
fn breach_check_off_sends_nothing() {
    let (mut tower, fake, answers) = tower(Box::new(|_| Some(String::new())));
    tower.enabled = false;
    let view = check(&mut tower, &[("a", login("password", ""))]);
    assert_eq!((view.breach_check, view.checking, view.unchecked), (false, 0, 0));
    assert!(answers.try_recv().is_err());
    assert!(fake.asked.lock().unwrap().is_empty());
}

#[test]
fn finds_weak_reused_and_unsecured_logins() {
    let (mut tower, _, _) = tower(Box::new(|_| None));
    tower.enabled = false;
    let mut note = login("password", "http://example.com");
    note.kind = Kind::Note;
    let mut linked = login(STRONG, "https://example.com");
    linked.urls.push(Link { label: String::new(), url: " HTTP://intranet.example".into(), extra: Default::default() });
    let logins = [
        ("weak", login("password", "")),
        ("short", login("Ab1!xyz", "")),
        ("common", login("password123!", "")),
        ("random", login("Gh7%tR2!wQ8z", "")),
        ("first", login("correct horse battery staple", "https://a.example")),
        ("second", login("correct horse battery staple", "")),
        ("third", login("Tr0ub4dor&3-xkcd!", "")),
        ("fourth", login("Tr0ub4dor&3-xkcd!", "")),
        ("plain", login(STRONG, "http://example.com")),
        ("linked", linked),
        ("empty", login("", "")),
        ("note", note),
    ];
    let view = check(&mut tower, &logins);
    assert_eq!(ids(&view.weak), [("common", 0), ("short", 0), ("weak", 0)]);
    assert_eq!(ids(&view.reused), [("first", 2), ("second", 2), ("fourth", 2), ("third", 2), ("linked", 2), ("plain", 2)]);
    assert_eq!(view.reused.iter().map(|r| r.group).collect::<Vec<_>>(), [0, 0, 1, 1, 2, 2]);
    assert_eq!(ids(&view.unsecured), [("linked", 0), ("plain", 0)]);
    assert!(view.breached.is_empty());
}

#[test]
fn reuse_digests_are_keyed_per_watchtower() {
    let (first, _, _) = tower(Box::new(|_| None));
    let (second, _, _) = tower(Box::new(|_| None));
    let digest = |tower: &Watchtower| tower.assess(row("a"), &login(STRONG, ""), false).and_then(|a| a.reuse_digest());
    assert!(digest(&first).is_some());
    assert_ne!(digest(&first), digest(&second));
}

#[test]
fn looks_up_at_most_a_few_prefixes_at_once() {
    let active = Arc::new(AtomicUsize::new(0));
    let most = Arc::new(AtomicUsize::new(0));
    let (started_tx, started) = channel::<()>();
    let (release, gate) = channel::<()>();
    let gate = Mutex::new(gate);
    let started_tx = Mutex::new(started_tx);
    let (a, m) = (Arc::clone(&active), Arc::clone(&most));
    let (mut tower, fake, answers) = tower(Box::new(move |_| {
        let now = a.fetch_add(1, Ordering::SeqCst) + 1;
        m.fetch_max(now, Ordering::SeqCst);
        started_tx.lock().unwrap().send(()).unwrap();
        gate.lock().unwrap().recv().unwrap();
        a.fetch_sub(1, Ordering::SeqCst);
        Some(String::new())
    }));
    let passwords: Vec<String> = (0..12).map(|i| format!("{STRONG}{i}")).collect();
    let prefixes: BTreeSet<String> = passwords.iter().map(|p| sha(p)[..5].to_string()).collect();
    let logins: Vec<(&str, Contents)> = passwords.iter().map(|p| (p.as_str(), login(p, ""))).collect();
    check(&mut tower, &logins);
    for _ in 0..WORKERS {
        started.recv_timeout(Duration::from_secs(10)).unwrap();
    }
    for _ in 0..prefixes.len() {
        release.send(()).unwrap();
    }
    settle(&mut tower, &answers, prefixes.len());
    assert!(most.load(Ordering::SeqCst) <= WORKERS);
    assert_eq!(fake.asked.lock().unwrap().len(), prefixes.len());
}

fn passkey(contents: Contents) -> Contents {
    Contents {
        passkey: Some(Passkey {
            v: 1,
            rp_id: "github.com".into(),
            credential_id: "Y3JlZA".into(),
            user_handle: "aGFuZGxl".into(),
            user_name: "ana".into(),
            user_display_name: "Ana".into(),
            algorithm: -7,
            private_key: "a2V5".into(),
            created: 1_764_000_000_000,
            extra: Map::new(),
        }),
        ..contents
    }
}

#[test]
fn the_bundled_passkey_list_is_sorted_lowercase_and_names_its_source() {
    let list: Value = serde_json::from_str(include_str!("passkey_sites.json")).unwrap();
    assert!(list["source"].as_str().unwrap().contains("passkeys.2fa.directory"));
    assert!(list["license"].as_str().unwrap().starts_with("CC BY 4.0"));
    let domains: Vec<&str> = list["domains"].as_array().unwrap().iter().map(|d| d.as_str().unwrap()).collect();
    assert!(domains.len() > 100);
    assert!(domains.windows(2).all(|pair| pair[0] < pair[1]));
    assert!(domains.iter().all(|d| *d == d.to_lowercase() && !d.contains('/') && d.contains('.')));
    assert!(domains.contains(&"github.com"));
}

#[test]
fn suggests_a_passkey_for_logins_with_a_password_at_a_listed_site() {
    let (mut tower, _, _) = tower(Box::new(|_| None));
    tower.enabled = false;
    let mut linked = login(STRONG, "https://intranet.example");
    linked.urls.push(Link { label: String::new(), url: "https://signin.aws.amazon.com/console".into(), extra: Default::default() });
    let mut note = login(STRONG, "https://github.com");
    note.kind = Kind::Note;
    let logins = [
        ("github", login(STRONG, "https://github.com/login")),
        ("bare", login(&format!("{STRONG}1"), "GitHub.com")),
        ("mail", login(&format!("{STRONG}2"), "https://accounts.google.com")),
        ("linked", linked),
        ("elsewhere", login(&format!("{STRONG}3"), "https://example.com")),
        ("no password", login("", "https://github.com")),
        ("has one", passkey(login(&format!("{STRONG}4"), "https://github.com"))),
        ("note", note),
    ];
    let view = check(&mut tower, &logins);
    assert_eq!(ids(&view.passkey_available), [("bare", 0), ("github", 0), ("linked", 0), ("mail", 0)]);
    assert!(view.shared_after_removal.is_empty() && view.weak_beside_passkey.is_empty());
}

#[test]
fn flags_passkeys_a_removed_member_could_use_and_weak_passwords_beside_passkeys() {
    let (mut tower, _, _) = tower(Box::new(|_| None));
    tower.enabled = false;
    let logins = [
        ("weak", passkey(login("password", "https://github.com"))),
        ("only", passkey(login("", "https://github.com"))),
        ("strong", passkey(login(STRONG, "https://github.com"))),
        ("plain", login("password1", "https://example.com")),
    ];
    let assessed: Vec<Assessed> = logins.iter().filter_map(|(id, contents)| tower.assess(row(id), contents, *id != "strong")).collect();
    let view = tower.view(assessed);
    assert_eq!(ids(&view.shared_after_removal), [("only", 0), ("weak", 0)]);
    assert_eq!(ids(&view.weak_beside_passkey), [("weak", 0)]);
    assert_eq!(ids(&view.weak), [("plain", 0), ("weak", 0)]);
    assert!(view.passkey_available.is_empty());
}
