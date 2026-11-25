use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use blake2::Blake2bMac;
use blake2::digest::Mac;
use blake2::digest::consts::U32;
use serde::Deserialize;
use sha1::{Digest, Sha1};
use zeroize::Zeroizing;

use crate::crypto::random;
use crate::item::{Contents, Kind};
use crate::matching;
use crate::strength::{self, FAIR};

pub const RANGE_URL: &str = "https://api.pwnedpasswords.com/range/";
pub const WORKERS: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WatchRow {
    pub workspace: String,
    pub vault: String,
    pub vault_name: String,
    pub id: String,
    pub title: String,
    pub detail: String,
    pub count: u64,
    pub group: u32,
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
}

#[derive(Deserialize)]
struct PasskeySites {
    domains: Vec<String>,
}

static PASSKEY_SITES: LazyLock<BTreeSet<String>> = LazyLock::new(|| {
    serde_json::from_str::<PasskeySites>(include_str!("passkey_sites.json"))
        .map(|list| list.domains.iter().map(|domain| registrable(domain)).collect())
        .unwrap_or_default()
});

fn registrable(host: &str) -> String {
    psl::domain(host.as_bytes())
        .filter(|domain| domain.suffix().is_known())
        .and_then(|domain| std::str::from_utf8(domain.as_bytes()).ok())
        .unwrap_or(host)
        .to_string()
}

pub fn offers_passkeys(contents: &Contents) -> bool {
    matching::sites(contents).iter().any(|site| PASSKEY_SITES.contains(&registrable(matching::host(site))))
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

fn unsecured(contents: &Contents) -> bool {
    std::iter::once(&contents.url).chain(contents.urls.iter().map(|link| &link.url)).any(|url| url.trim().to_ascii_lowercase().starts_with("http://"))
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

    pub fn assess(&self, row: WatchRow, contents: &Contents, exposed: bool) -> Option<Assessed> {
        if contents.kind != Kind::Login {
            return None;
        }
        let password = contents.password.as_str();
        let has = !password.is_empty();
        let hash = has.then(|| {
            let mut digest = Sha1::digest(password.as_bytes());
            let hex = hex_upper(&digest);
            digest.iter_mut().for_each(|b| *b = 0);
            hex
        });
        let passkey = contents.passkey.is_some();
        let assessed = Assessed {
            row,
            weak: has && strength::score(password) < FAIR,
            unsecured: unsecured(contents),
            passkey,
            available: has && !passkey && offers_passkeys(contents),
            exposed: passkey && exposed,
            reuse: if has { self.reuse(password) } else { None },
            hash,
        };
        (assessed.weak || assessed.unsecured || assessed.available || assessed.exposed || assessed.hash.is_some()).then_some(assessed)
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

    pub fn view(&mut self, assessed: Vec<Assessed>) -> WatchtowerView {
        let mut view = WatchtowerView { breach_check: self.enabled, ..WatchtowerView::default() };
        let mut shared: HashMap<[u8; 32], u64> = HashMap::new();
        for digest in assessed.iter().filter_map(|a| a.reuse) {
            *shared.entry(digest).or_default() += 1;
        }
        let mut wanted = BTreeSet::new();
        let mut reused = Vec::new();
        for a in &assessed {
            if a.weak {
                view.weak.push(a.row.clone());
            }
            if a.unsecured {
                view.unsecured.push(a.row.clone());
            }
            if a.available {
                view.passkey_available.push(a.row.clone());
            }
            if a.exposed {
                view.shared_after_removal.push(a.row.clone());
            }
            if a.weak && a.passkey {
                view.weak_beside_passkey.push(a.row.clone());
            }
            if let Some(digest) = a.reuse
                && let Some(count) = shared.get(&digest).copied().filter(|&count| count > 1)
            {
                reused.push((digest, WatchRow { count, ..a.row.clone() }));
            }
            if self.enabled
                && let Some(hash) = &a.hash
                && let Some(count) = self.breached(hash, &mut wanted, &mut view)
            {
                view.breached.push(WatchRow { count, ..a.row.clone() });
            }
        }
        for prefix in &wanted {
            self.ranges.insert(prefix.clone(), Range::Pending);
        }
        if !wanted.is_empty() {
            self.look_up(wanted);
        }
        for rows in [
            &mut view.weak,
            &mut view.breached,
            &mut view.unsecured,
            &mut view.passkey_available,
            &mut view.shared_after_removal,
            &mut view.weak_beside_passkey,
        ] {
            rows.sort_by_cached_key(order);
        }
        reused.sort_by_cached_key(|(_, row)| order(row));
        let mut groups: HashMap<[u8; 32], u32> = HashMap::new();
        for (digest, mut row) in reused {
            let next = u32::try_from(groups.len()).unwrap_or(u32::MAX);
            row.group = *groups.entry(digest).or_insert(next);
            view.reused.push(row);
        }
        view.reused.sort_by_key(|row| row.group);
        view
    }
}
