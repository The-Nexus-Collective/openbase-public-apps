use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use blake2::Blake2bMac;
use blake2::digest::Mac;
use blake2::digest::consts::U32;
use sha1::{Digest, Sha1};
use zeroize::Zeroizing;

use crate::alerts::{
    self, BREACHED, DUPLICATES, EXPIRED, EXPIRING, PASSKEY, REUSED, SHARED_AFTER_REMOVAL, TWO_FACTOR, UNSECURED, WEAK, WEAK_BESIDE_PASSKEY,
};
use crate::crypto::random;
use crate::item::{Contents, Kind};
use crate::strength::{self, FAIR};

pub const RANGE_URL: &str = "https://api.pwnedpasswords.com/range/";
pub const WORKERS: usize = 4;

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct WatchRow {
    pub workspace: String,
    pub vault: String,
    pub vault_name: String,
    pub id: String,
    pub title: String,
    pub detail: String,
    pub count: u64,
    pub group: u32,
    pub issue: String,
    pub website: String,
    pub link: String,
    pub date: String,
    pub editable: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct WatchtowerView {
    pub breach_check: bool,
    pub checking: u32,
    pub unchecked: u32,
    pub weak: Vec<WatchRow>,
    pub reused: Vec<WatchRow>,
    pub breached: Vec<WatchRow>,
    pub unsecured: Vec<WatchRow>,
    pub passkey_available: Vec<WatchRow>,
    pub shared_after_removal: Vec<WatchRow>,
    pub weak_beside_passkey: Vec<WatchRow>,
    pub two_factor_available: Vec<WatchRow>,
    pub expired: Vec<WatchRow>,
    pub expiring: Vec<WatchRow>,
    pub duplicates: Vec<WatchRow>,
    pub ignored: Vec<WatchRow>,
}

pub trait Ranges: Send + Sync {
    fn range(&self, prefix: &str) -> Option<String>;
}

pub struct Pwned {
    agent: ureq::Agent,
}

impl Pwned {
    pub fn new() -> Pwned {
        Pwned {
            agent: openbase_desktop::agent().user_agent("Vault").timeout_connect(Duration::from_secs(10)).timeout(Duration::from_secs(30)).build(),
        }
    }
}

impl Ranges for Pwned {
    fn range(&self, prefix: &str) -> Option<String> {
        self.agent.get(&format!("{RANGE_URL}{prefix}")).set("Add-Padding", "true").call().ok()?.into_string().ok()
    }
}

pub type Done = Arc<dyn Fn(String, Option<String>) + Send + Sync>;

#[derive(Default)]
struct Queue {
    prefixes: Vec<String>,
    workers: usize,
}

fn queue(queue: &Mutex<Queue>) -> MutexGuard<'_, Queue> {
    queue.lock().unwrap_or_else(PoisonError::into_inner)
}

fn work(waiting: &Mutex<Queue>, ranges: &dyn Ranges, done: &Done) {
    loop {
        let prefix = {
            let mut waiting = queue(waiting);
            match waiting.prefixes.pop() {
                Some(prefix) => prefix,
                None => {
                    waiting.workers -= 1;
                    return;
                }
            }
        };
        let body = ranges.range(&prefix);
        done(prefix, body);
    }
}

enum Range {
    Pending,
    Failed,
    Ready(HashMap<String, u64>),
}

fn parse(body: &str) -> HashMap<String, u64> {
    body.lines()
        .filter_map(|line| {
            let (suffix, count) = line.split_once(':')?;
            Some((suffix.trim().to_ascii_uppercase(), count.trim().parse().ok()?))
        })
        .collect()
}

pub struct Assessed {
    row: WatchRow,
    weak: bool,
    unsecured: bool,
    passkey: bool,
    available: bool,
    exposed: bool,
    two_factor: Option<String>,
    expiry: Option<alerts::Expiry>,
    duplicate: Option<[u8; 32]>,
    ignored: Vec<String>,
    reuse: Option<[u8; 32]>,
    hash: Option<Zeroizing<String>>,
}

#[cfg(test)]
impl Assessed {
    pub fn reuse_digest(&self) -> Option<[u8; 32]> {
        self.reuse
    }
}

pub struct Watchtower {
    key: Zeroizing<[u8; 32]>,
    pub enabled: bool,
    ranges: HashMap<String, Range>,
    waiting: Arc<Mutex<Queue>>,
    source: Arc<dyn Ranges>,
    done: Done,
}

fn hex_upper(bytes: &[u8]) -> Zeroizing<String> {
    let mut out = Zeroizing::new(String::with_capacity(bytes.len() * 2));
    for b in bytes {
        out.push(char::from(b"0123456789ABCDEF"[usize::from(b >> 4)]));
        out.push(char::from(b"0123456789ABCDEF"[usize::from(b & 15)]));
    }
    out
}

fn order(row: &WatchRow) -> (String, String, String, String) {
    (row.title.to_lowercase(), row.workspace.clone(), row.vault.clone(), row.id.clone())
}

impl Watchtower {
    pub fn new(source: Arc<dyn Ranges>, done: Done) -> Watchtower {
        Watchtower {
            key: Zeroizing::new(random().unwrap_or_default()),
            enabled: false,
            ranges: HashMap::new(),
            waiting: Arc::default(),
            source,
            done,
        }
    }

    fn reuse(&self, password: &str) -> Option<[u8; 32]> {
        let mut mac = <Blake2bMac<U32> as Mac>::new_from_slice(self.key.as_ref()).ok()?;
        mac.update(password.as_bytes());
        Some(mac.finalize().into_bytes().into())
    }

    pub fn assess(&self, row: WatchRow, contents: &Contents, exposed: bool, today: i64) -> Option<Assessed> {
        let login = contents.kind == Kind::Login;
        let password = if login { contents.password.as_str() } else { "" };
        let has = !password.is_empty();
        let hash = has.then(|| {
            let mut digest = Sha1::digest(password.as_bytes());
            let hex = hex_upper(&digest);
            digest.iter_mut().for_each(|b| *b = 0);
            hex
        });
        let passkey = login && contents.passkey.is_some();
        let assessed = Assessed {
            row,
            weak: has && strength::score(password) < FAIR,
            unsecured: login && alerts::unsecured(contents),
            passkey,
            available: has && !passkey && alerts::offers_passkeys(contents),
            exposed: passkey && exposed,
            two_factor: alerts::two_factor_available(contents),
            expiry: alerts::expiry(contents, today),
            duplicate: alerts::duplicate_key(contents).and_then(|key| self.reuse(&key)),
            ignored: contents.ignored_alerts.clone(),
            reuse: if has { self.reuse(password) } else { None },
            hash,
        };
        (assessed.weak
            || assessed.unsecured
            || assessed.available
            || assessed.exposed
            || assessed.two_factor.is_some()
            || assessed.expiry.is_some()
            || assessed.duplicate.is_some()
            || assessed.hash.is_some())
        .then_some(assessed)
    }

    pub fn retry(&mut self) {
        self.ranges.retain(|_, range| !matches!(range, Range::Failed));
    }

    pub fn clear(&mut self) {
        self.ranges.clear();
        queue(&self.waiting).prefixes.clear();
    }

    pub fn received(&mut self, prefix: String, body: Option<String>) {
        if let Some(range @ Range::Pending) = self.ranges.get_mut(&prefix) {
            *range = body.as_deref().map_or(Range::Failed, |body| Range::Ready(parse(body)));
        }
    }

    fn look_up(&self, prefixes: BTreeSet<String>) {
        let spawn = {
            let mut waiting = queue(&self.waiting);
            waiting.prefixes.extend(prefixes);
            let spawn = WORKERS.saturating_sub(waiting.workers).min(waiting.prefixes.len());
            waiting.workers += spawn;
            spawn
        };
        for _ in 0..spawn {
            let (waiting, source, done) = (Arc::clone(&self.waiting), Arc::clone(&self.source), Arc::clone(&self.done));
            let started = std::thread::Builder::new().name("vault-watchtower".into()).spawn(move || work(&waiting, source.as_ref(), &done));
            if started.is_err() {
                queue(&self.waiting).workers -= 1;
            }
        }
    }

    fn breached(&self, hash: &str, wanted: &mut BTreeSet<String>, view: &mut WatchtowerView) -> Option<u64> {
        let (prefix, suffix) = hash.split_at(5);
        match self.ranges.get(prefix) {
            None if wanted.contains(prefix) => view.checking += 1,
            None => {
                wanted.insert(prefix.to_string());
                view.checking += 1;
            }
            Some(Range::Pending) => view.checking += 1,
            Some(Range::Failed) => view.unchecked += 1,
            Some(Range::Ready(counts)) => return counts.get(suffix).copied().filter(|&count| count > 0),
        }
        None
    }

    fn found(&self, a: &Assessed, view: &mut WatchtowerView, wanted: &mut BTreeSet<String>) {
        let row = |issue: &str| WatchRow { issue: issue.into(), ..a.row.clone() };
        let ignores = |issue: &str| a.ignored.iter().any(|ignored| ignored == issue);
        let mut put = |rows: fn(&mut WatchtowerView) -> &mut Vec<WatchRow>, row: WatchRow| {
            if ignores(&row.issue) {
                view.ignored.push(row);
            } else {
                rows(view).push(row);
            }
        };
        if a.weak {
            put(|v| &mut v.weak, row(WEAK));
        }
        if a.unsecured {
            put(|v| &mut v.unsecured, row(UNSECURED));
        }
        if a.available {
            put(|v| &mut v.passkey_available, row(PASSKEY));
        }
        if a.exposed {
            put(|v| &mut v.shared_after_removal, row(SHARED_AFTER_REMOVAL));
        }
        if a.weak && a.passkey {
            put(|v| &mut v.weak_beside_passkey, row(WEAK_BESIDE_PASSKEY));
        }
        if let Some(link) = &a.two_factor {
            put(|v| &mut v.two_factor_available, WatchRow { link: link.clone(), ..row(TWO_FACTOR) });
        }
        if let Some(expiry) = &a.expiry {
            let rows: fn(&mut WatchtowerView) -> &mut Vec<WatchRow> = if expiry.expired { |v| &mut v.expired } else { |v| &mut v.expiring };
            put(rows, WatchRow { date: expiry.date.clone(), ..row(if expiry.expired { EXPIRED } else { EXPIRING }) });
        }
        if self.enabled
            && let Some(hash) = &a.hash
            && let Some(count) = self.breached(hash, wanted, view)
        {
            let row = WatchRow { count, ..row(BREACHED) };
            if ignores(BREACHED) {
                view.ignored.push(row);
            } else {
                view.breached.push(row);
            }
        }
    }

    pub fn view(&mut self, assessed: Vec<Assessed>) -> WatchtowerView {
        let mut view = WatchtowerView { breach_check: self.enabled, ..WatchtowerView::default() };
        let mut wanted = BTreeSet::new();
        for a in &assessed {
            self.found(a, &mut view, &mut wanted);
        }
        for prefix in &wanted {
            self.ranges.insert(prefix.clone(), Range::Pending);
        }
        if !wanted.is_empty() {
            self.look_up(wanted);
        }
        view.reused = grouped(&assessed, REUSED, |a| a.reuse, &mut view.ignored);
        view.duplicates = grouped(&assessed, DUPLICATES, |a| a.duplicate, &mut view.ignored);
        for rows in [
            &mut view.weak,
            &mut view.breached,
            &mut view.unsecured,
            &mut view.passkey_available,
            &mut view.shared_after_removal,
            &mut view.weak_beside_passkey,
            &mut view.two_factor_available,
            &mut view.ignored,
        ] {
            rows.sort_by_cached_key(order);
        }
        for rows in [&mut view.expired, &mut view.expiring] {
            rows.sort_by_cached_key(|row| (row.date.clone(), order(row)));
        }
        view
    }
}

fn grouped(assessed: &[Assessed], issue: &str, digest: fn(&Assessed) -> Option<[u8; 32]>, ignored: &mut Vec<WatchRow>) -> Vec<WatchRow> {
    let mut counts: HashMap<[u8; 32], u64> = HashMap::new();
    for found in assessed.iter().filter_map(digest) {
        *counts.entry(found).or_default() += 1;
    }
    let mut shown = Vec::new();
    for a in assessed {
        let Some(found) = digest(a) else { continue };
        let Some(count) = counts.get(&found).copied().filter(|&count| count > 1) else { continue };
        let row = WatchRow { count, issue: issue.into(), ..a.row.clone() };
        if a.ignored.iter().any(|ignored| ignored == issue) {
            ignored.push(row);
        } else {
            shown.push((found, row));
        }
    }
    shown.sort_by_cached_key(|(_, row)| order(row));
    let mut groups: HashMap<[u8; 32], u32> = HashMap::new();
    let mut rows: Vec<WatchRow> = shown
        .into_iter()
        .map(|(found, row)| {
            let next = u32::try_from(groups.len()).unwrap_or(u32::MAX);
            WatchRow { group: *groups.entry(found).or_insert(next), ..row }
        })
        .collect();
    rows.sort_by_key(|row| row.group);
    rows
}
