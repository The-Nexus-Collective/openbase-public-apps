use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use openbase_desktop::{AppClient, Desktop, Person, Workspace};
use serde_json::Map;
use sha1::{Digest, Sha1};

use super::{Core, Input, Shared, Space, blank, crypto_message, message, now};
use crate::admin::Admin;
use crate::alerts;
use crate::backend::{SLUG, VaultBackend};
use crate::bridge::{Config, LockState, Phase};
use crate::bulk::Bulk;
use crate::crypto::{Identity, random};
use crate::device::{Device, Scope};
use crate::fake::Fake;
use crate::fill::Failure;
use crate::importer::Importer;
use crate::item::{Contents, Field, Kind, Link, Passkey, Section};
use crate::local::Local;
use crate::manage::{Role, Rotation};
use crate::outbox::Outbox;
use crate::passkeys::{self, Create};
use crate::session::{Clock, MonotonicClock, Session};
use crate::store::Store;
use crate::vaults::{VaultError, Vaults};
use crate::watchtower::Ranges;

const ORIGIN: &str = "http://127.0.0.1:9";
const TENANT: &str = "walkthrough";
const WORKSPACE: &str = "Walkthrough";
const PERSON: &str = "walker";
const NAME: &str = "Walker";
const PASSWORD: &str = "walkthrough-master";
const BREACHED: &str = "password123";
const REUSED: &str = "Correct-Horse-7-Battery";
const PASSKEY_SITE: &str = "passkeys.example.com";
const FORMER: &str = "former";

static AGE: AtomicU64 = AtomicU64::new(0);
static RESTARTS: AtomicU64 = AtomicU64::new(0);

pub(crate) fn age(days: u64) {
    AGE.fetch_add(days.saturating_mul(24 * 60 * 60), Ordering::SeqCst);
}

pub(crate) fn restart() {
    RESTARTS.fetch_add(1, Ordering::SeqCst);
}

#[derive(Default)]
struct Walk(MonotonicClock);

impl Clock for Walk {
    fn now(&self) -> Duration {
        self.0.now()
    }

    fn epoch(&self) -> u64 {
        self.0.epoch().saturating_add(AGE.load(Ordering::SeqCst))
    }

    fn boot(&self) -> String {
        format!("{}-{}", self.0.boot(), RESTARTS.load(Ordering::SeqCst))
    }
}

struct Breaches;

impl Ranges for Breaches {
    fn range(&self, prefix: &str) -> Option<String> {
        let hash: String = Sha1::digest(BREACHED.as_bytes()).iter().map(|b| format!("{b:02X}")).collect();
        let (head, tail) = hash.split_at(5);
        Some(if prefix == head { format!("{tail}:2254650") } else { String::new() })
    }
}

pub(crate) fn spawn(data_dir: String, inbox: Sender<Input>, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("vault-engine".into()).spawn(move || {
        let mut core = start(data_dir, inbox, shared);
        core.publish();
        core.run(&rx);
    });
}

fn start(data_dir: String, inbox: Sender<Input>, shared: Arc<Shared>) -> Core {
    start_with_backend(data_dir, inbox, shared).0
}

fn start_with_backend(data_dir: String, inbox: Sender<Input>, shared: Arc<Shared>) -> (Core, Option<Arc<Fake>>) {
    let person = Person { name: Some(NAME.into()), email: "walker@example.com".into() };
    let workspace = Workspace { tenant_id: TENANT.into(), slug: TENANT.into(), name: WORKSPACE.into() };
    let desktop = Desktop::offline(ORIGIN, person, vec![workspace]);
    let config = Config { data_dir, access_group: None, origin: Some(ORIGIN.into()) };
    let mut core = Core::with(config, desktop, Arc::new(Breaches), inbox, shared);
    core.clock = Arc::new(Walk::default());
    core.phase = Phase::Ready;
    core.current = Some(TENANT.into());
    let backend = match space(&core, TENANT, WORKSPACE) {
        Ok((space, session, backend)) => {
            core.spaces.insert(TENANT.into(), space);
            core.open_cached(TENANT, session);
            let synced = core.spaces.get_mut(TENANT).map_or_else(|| Err(crate::text::msg("workspace.unavailable")), Space::sync);
            core.finish_open(TENANT, synced);
            Some(backend)
        }
        Err(reason) => {
            core.unavailable = Some(reason);
            None
        }
    };
    (core, backend)
}

fn space(core: &Core, tenant: &str, name: &str) -> Result<(Space, Session, Arc<Fake>), String> {
    let scope = Scope { workspace: tenant.into(), person: PERSON.into() };
    let (profile, identity) = Identity::create(PERSON, PASSWORD.as_bytes()).map_err(crypto_message)?;
    let (former, _) = Identity::create(FORMER, PASSWORD.as_bytes()).map_err(crypto_message)?;
    let fake = Arc::new(Fake::default());
    {
        let mut state = fake.state();
        state.me = PERSON.into();
        state.profiles.insert(PERSON.into(), profile);
        state.profiles.insert(FORMER.into(), former);
    }
    let backend: Arc<dyn VaultBackend> = fake.clone();
    let store = match &core.store {
        Some(path) => Store::open(path).map_err(|e| message(&e.into()))?,
        None => Store::memory(),
    };
    let mut vaults = Vaults::new(scope.clone(), Arc::clone(&backend), store, Device::new(Local::new(None, "")));
    let mut session = Session::new(identity, core.idle, Arc::clone(&core.clock)).map_err(crypto_message)?;
    seed(&mut vaults, &mut session).map_err(|e| message(&e))?;
    let space = Space {
        scope,
        name: name.into(),
        client: Arc::new(AppClient::new(Arc::clone(&core.desktop), tenant, SLUG)),
        backend,
        vaults,
        session: None,
        state: LockState::Locked,
        quick: false,
        mac_password: false,
        due: None,
        problem: None,
        syncing: false,
        outcomes: BTreeMap::new(),
        owners: BTreeMap::from([(PERSON.to_string(), NAME.to_string())]),
        selected: None,
        collection: None,
        query: String::new(),
        item: None,
        shown: Vec::new(),
        totp: Vec::new(),
        editor: None,
        creation_attempts: BTreeMap::new(),
        admin: Admin::default(),
        importer: Importer::default(),
        bulk: Bulk::default(),
        trash: None,
        history: None,
        outbox: core.store.as_deref().map(Outbox::beside),
        unsynced: Vec::new(),
    };
    Ok((space, session, fake))
}

fn login(title: &str, username: &str, password: &str, url: &str) -> Contents {
    Contents { title: title.into(), username: username.into(), password: password.into(), url: url.into(), ..blank() }
}

fn note(title: &str, notes: &str) -> Contents {
    Contents { title: title.into(), kind: Kind::Note, notes: notes.into(), ..blank() }
}

fn dated(label: &str, value: &str) -> Field {
    let mut extra = Map::new();
    extra.insert("kind".into(), "date".into());
    extra.insert(alerts::EXPIRY_ALERT.into(), true.into());
    Field { label: label.into(), value: value.into(), concealed: false, extra }
}

fn section(title: &str, fields: &[(&str, &str, bool)]) -> Section {
    Section {
        title: title.into(),
        fields: fields
            .iter()
            .map(|(label, value, concealed)| Field { label: (*label).into(), value: (*value).into(), concealed: *concealed, extra: Map::new() })
            .collect(),
        extra: Map::new(),
    }
}

fn passkey(rp_id: &str, user_name: &str) -> Result<Passkey, VaultError> {
    Ok(Passkey {
        v: 1,
        rp_id: rp_id.into(),
        credential_id: URL_SAFE_NO_PAD.encode(random::<16>()?),
        user_handle: URL_SAFE_NO_PAD.encode(random::<32>()?),
        user_name: user_name.into(),
        user_display_name: NAME.into(),
        algorithm: -7,
        private_key: URL_SAFE_NO_PAD.encode(random::<138>()?),
        created: 1_764_000_000_000,
        extra: Map::new(),
    })
}

fn seed(vaults: &mut Vaults<Local>, session: &mut Session) -> Result<(), VaultError> {
    let personal = vaults.create_named(session, "Personal")?;
    let work = vaults.create_named(session, "Work")?;
    let family = vaults.create_named(session, "Family")?;
    vaults.create(
        session,
        &personal,
        Contents {
            totp: "otpauth://totp/GitHub:walker?secret=JBSWY3DPEHPK3PXP&issuer=GitHub".into(),
            tags: vec!["code".into(), "work".into()],
            favorite: true,
            notes: "Recovery codes are in the safe.".into(),
            passkey: Some(passkey("github.com", "walker")?),
            ..login("GitHub", "walker", "github1", "https://github.com/login")
        },
    )?;
    let key = vaults.person_key(session, FORMER)?;
    vaults.grant(session, &personal, &key, Role::Viewer)?;
    vaults.revoke(session, &personal, FORMER)?;
    let keys = vaults.rotation_keys(session, &personal)?;
    vaults.start_rotation(session, &personal, &keys)?;
    while vaults.rotate(session, &personal)? != Rotation::Settled {}
    let bank = vaults.create(session, &personal, login("Bank", "walker@example.com", BREACHED, "https://bank.example.com"))?;
    vaults.create(session, &personal, login("Email", "walker@example.com", REUSED, "https://mail.example.com"))?;
    vaults.create(session, &personal, login("Home Router", "admin", "admin", "http://192.168.1.1"))?;
    vaults.create(
        session,
        &personal,
        Contents {
            sections: vec![section(
                "Details",
                &[
                    ("network name", "Walker Home", false),
                    ("wireless security", "WPA2 Personal", false),
                    ("wireless network password", "q8Lr-Wd2t-Zp6v", true),
                ],
            )],
            item_type: "Wireless Router".into(),
            ..note("Wi-Fi", "The guest network has no password.")
        },
    )?;
    let today = alerts::today();
    let expires = alerts::date(today + 20);
    vaults.create(
        session,
        &personal,
        Contents {
            item_type: "Passport".into(),
            sections: vec![section("", &[("expiry date", &expires, false)])],
            ..note("Passport", "Number P1234567, renew it soon.")
        },
    )?;
    vaults.create(
        session,
        &personal,
        Contents {
            sections: vec![section(
                "Details",
                &[
                    ("bank name", "Northwind", false),
                    ("name on account", "Walker", false),
                    ("IBAN", "DE89370400440532013000", false),
                    ("PIN", "4711", true),
                ],
            )],
            item_type: "Bank Account".into(),
            ..note("Household Account", "")
        },
    )?;
    vaults.create(session, &work, Contents { tags: vec!["Work".into()], ..login("Intranet", "walker", REUSED, "http://intranet.example.com") })?;
    vaults.create(
        session,
        &work,
        Contents {
            urls: vec![Link { label: "Console".into(), url: "https://console.example.com".into(), extra: Map::new() }],
            sections: vec![
                section(
                    "Access keys",
                    &[("Access key ID", "AKIAWALKTHROUGH0001", false), ("Secret access key", "wJalrXUtnFEMI-K7MDENG-bPxRfiCY", true)],
                ),
                section("", &[("Account", "123456789012", false)]),
                Section { fields: vec![dated("Key expires", &alerts::date(today - 10))], ..section("", &[]) },
            ],
            tags: vec!["work".into(), "cloud".into()],
            ..login("Cloud Console", "walker", "Rm4#tY8!vQ2@pL6$", "https://signin.aws.amazon.com")
        },
    )?;
    let tracker = vaults.create(session, &work, login("Issue Tracker", "walker", "first-Pass-2024", "https://intranet.example.com/tracker"))?;
    vaults.edit(session, &work, &tracker, |c| c.password = "second-Pass-2025!".into())?;
    vaults.edit(session, &work, &tracker, |c| {
        c.password = "Nq7-Hb3-Xs9-Vd2".into();
        c.notes = "Rotated after the audit.".into();
    })?;
    let gone = vaults.create(session, &work, login("Old Build Server", "ci", "Jt5$Wm8#Kp2&", "https://build.example.com"))?;
    vaults.delete(session, &work, &gone)?;
    vaults.create(
        session,
        &family,
        Contents { favorite: true, tags: vec!["family".into()], ..login("Streaming", "family@example.com", "1234", "https://stream.example.com") },
    )?;
    vaults.create(session, &family, note("Recipes", "Grandma's pierogi: flour, water, potatoes, cheese."))?;
    vaults.create(
        session,
        &family,
        Contents {
            favorite: true,
            tags: vec!["family".into()],
            archived: true,
            ..login("Old Forum", "walker", "letmein", "https://forum.example.com")
        },
    )?;
    vaults.edit(session, &personal, &bank, |c| c.favorite = true)?;
    Ok(())
}

impl Core {
    pub(super) fn walkthrough_passkey(&mut self) {
        let Some(space) = self.spaces.get_mut(TENANT) else { return };
        let (Some(outbox), Some(session)) = (space.outbox.clone(), space.session.as_mut()) else { return };
        let Some(personal) = space.vaults.vaults(session).into_iter().find(|v| v.name == "Personal").map(|v| v.id) else { return };
        let request = Create {
            vault: personal,
            login: None,
            rp_id: PASSKEY_SITE.into(),
            user_name: PERSON.into(),
            user_handle: b"walker-handle".to_vec(),
            client_data_hash: vec![7; 32],
            algorithms: vec![-7],
        };
        match passkeys::create(&mut space.vaults, session, &outbox, &request, now()) {
            Ok(_) => space.unsynced = passkeys::sync_outbox(&outbox, &mut space.vaults, session, false).1,
            Err(Failure::Refused(problem)) => self.say(problem),
            Err(_) => self.say("The walkthrough could not create a passkey".into()),
        }
    }

    pub(super) fn walkthrough_personal(&mut self) {
        let Some(space) = self.spaces.get_mut(TENANT) else { return };
        let Some(session) = space.session.as_mut() else { return };
        if let Err(e) = space.vaults.create_personal(session, "Private") {
            self.say(message(&e));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::mpsc::channel;
    use std::time::Duration;

    use super::start;
    use crate::bridge::{BulkAction, ItemRef, ItemScope, ItemSort, LockState, SortBy};
    use crate::bulk::BulkAct;
    use crate::core::{Command, Input, Recover, Shared};

    #[test]
    fn personal_vault_is_pinned_by_kind_through_rename_refresh_and_reopen() {
        use super::{PASSWORD, PERSON, TENANT, start_with_backend};
        use crate::backend::VaultBackend;
        use crate::crypto::Identity;
        use crate::device::Device;
        use crate::local::Local;
        use crate::sealing::{VaultAvatar, VaultLabel};
        use crate::session::Session;
        use crate::store::Store;
        use crate::vaults::Vaults;

        let dir = tempfile::tempdir().unwrap();
        let (tx, _) = channel();
        let shared = Arc::new(Shared::default());
        let (mut core, backend) = start_with_backend(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let backend = backend.unwrap();
        let display = |core: &mut super::Core| {
            core.publish();
            shared.views().screen.vaults.iter().map(|v| v.name.clone()).collect::<Vec<_>>()
        };
        let before = display(&mut core);
        assert!(before.contains(&"Work".to_owned()));
        let target_before = shared.views().screen.adds_to.clone();
        let (personal, alphabetic) = {
            let space = core.spaces.get_mut(TENANT).unwrap();
            let session = space.session.as_mut().unwrap();
            // The decoy name would be first alphabetically; it is not the personal vault.
            let alphabetic = space.vaults.create_named(session, "A Shared Personal").unwrap();
            let personal = space.vaults.create_personal(session, "Z My Vault").unwrap();
            (personal, alphabetic)
        };
        let mut other_vaults = vec!["A Shared Personal".to_owned()];
        other_vaults.extend(before);
        let expected = |name: &str| std::iter::once(name.to_owned()).chain(other_vaults.clone()).collect::<Vec<_>>();
        assert_eq!(display(&mut core), expected("Z My Vault"));
        assert_eq!(shared.views().screen.vaults[0].id, personal);
        assert_eq!(shared.views().screen.vaults[1].id, alphabetic);
        assert_eq!(shared.views().screen.adds_to, target_before);

        {
            let space = core.spaces.get_mut(TENANT).unwrap();
            let session = space.session.as_mut().unwrap();
            let version = space.vaults.settings(session, &personal).unwrap().version;
            let rename =
                VaultLabel { name: "Zulu Renamed 🗝".into(), description: None, avatar: VaultAvatar { color: "blue".into(), icon: "lock".into() } };
            space.vaults.relabel(session, &personal, version, &rename).unwrap();
            space.sync().unwrap();
        }
        assert_eq!(display(&mut core), expected("Zulu Renamed 🗝"));

        // Recreate the vault engine and unlock anew from the persisted cache,
        // rather than relying on any previous sidebar view or live network.
        let profile = backend.state().profiles[PERSON].clone();
        let path = core.store.clone().unwrap();
        let identity = Identity::unlock(&profile, PERSON, PASSWORD.as_bytes()).unwrap();
        let mut session = Session::new(identity, core.idle, Arc::clone(&core.clock)).unwrap();
        let space = core.spaces.get_mut(TENANT).unwrap();
        let backend: Arc<dyn VaultBackend> = backend;
        space.vaults = Vaults::new(space.scope.clone(), backend, Store::open(&path).unwrap(), Device::new(Local::new(None, "")));
        space.vaults.cached(&mut session).unwrap();
        space.session = Some(session);
        space.selected = None;
        assert_eq!(display(&mut core), expected("Zulu Renamed 🗝"));
        assert_eq!(shared.views().screen.selected.as_deref(), Some(alphabetic.as_str()));
    }

    #[test]
    fn the_screen_shows_its_own_public_fingerprint_only_while_unlocked() {
        use super::{PERSON, start_with_backend};
        use crate::crypto::public_key_fingerprint;

        let dir = tempfile::tempdir().unwrap();
        let (tx, _) = channel();
        let shared = Arc::new(Shared::default());
        let (mut core, fake) = start_with_backend(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let backend = fake.unwrap();
        let expected = public_key_fingerprint(&backend.state().profiles[PERSON].public_key).unwrap();
        core.publish();
        assert_eq!(shared.views().screen.own_fingerprint.as_deref(), Some(expected.as_str()));

        let generation = shared.request_lock();
        assert!(shared.views().screen.own_fingerprint.is_none());
        core.handle(Input::LockBarrier(generation));
        core.publish();
        assert!(shared.views().screen.own_fingerprint.is_none());
    }

    #[test]
    fn opens_seeded_vaults_with_every_watchtower_issue_and_a_deleted_item() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.handle(Input::Cmd(Command::BreachCheck(true)));
        while core.watchtower.checking > 0 {
            core.handle(rx.recv_timeout(Duration::from_secs(10)).unwrap());
        }
        core.handle(Input::Cmd(Command::Recover(Recover::ShowDeleted)));
        core.publish();
        let views = shared.views();
        assert_eq!(views.screen.state, LockState::Unlocked);
        assert_eq!(views.screen.vaults.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(), ["Family", "Personal", "Work"]);
        let titles = |rows: &[crate::watchtower::WatchRow]| rows.iter().map(|r| r.title.clone()).collect::<Vec<_>>();
        assert_eq!(titles(&views.watchtower.breached), ["Bank"]);
        assert_eq!(titles(&views.watchtower.reused).len(), 2);
        assert!(titles(&views.watchtower.weak).contains(&"Home Router".to_string()));
        assert_eq!(titles(&views.watchtower.unsecured).len(), 2);
        assert_eq!(titles(&views.watchtower.passkey_available), ["Cloud Console"]);
        assert_eq!(titles(&views.watchtower.shared_after_removal), ["GitHub"]);
        assert_eq!(titles(&views.watchtower.weak_beside_passkey), ["GitHub"]);
        assert_eq!(titles(&views.watchtower.two_factor_available), ["Cloud Console"]);
        assert_eq!(titles(&views.watchtower.expiring), ["Passport"]);
        assert_eq!(titles(&views.watchtower.expired), ["Cloud Console"]);
        assert_eq!(titles(&views.watchtower.duplicates), ["Intranet", "Issue Tracker"]);
        assert!(views.watchtower.ignored.is_empty());
        assert_eq!(views.trash.as_ref().map(|t| t.rows.iter().map(|r| r.title.clone()).collect::<Vec<_>>()), Some(vec!["Old Build Server".into()]));
    }

    #[test]
    fn walkthrough_ignores_one_alert_of_an_item_and_restores_it() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.publish();
        let router = shared.views().watchtower.weak.iter().find(|r| r.title == "Home Router").cloned().unwrap();
        let mut ignore = |ignore: bool| {
            core.handle(Input::Cmd(Command::IgnoreAlerts(
                router.workspace.clone(),
                router.vault.clone(),
                router.id.clone(),
                vec!["weak".into()],
                ignore,
            )));
            core.publish();
            let watch = shared.views().watchtower.clone();
            let mine = |rows: &[crate::watchtower::WatchRow]| rows.iter().filter(|r| r.id == router.id).map(|r| r.issue.clone()).collect::<Vec<_>>();
            (mine(&watch.weak), mine(&watch.unsecured), mine(&watch.ignored))
        };
        assert_eq!(ignore(true), (vec![], vec!["unsecured".to_string()], vec!["weak".to_string()]));
        assert_eq!(ignore(false), (vec!["weak".to_string()], vec!["unsecured".to_string()], vec![]));
    }

    #[test]
    fn walkthrough_archives_and_restores_an_item_and_leaves_archived_ones_out_of_search_filling_and_watchtower() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.handle(Input::Cmd(Command::BreachCheck(true)));
        while core.watchtower.checking > 0 {
            core.handle(rx.recv_timeout(Duration::from_secs(10)).unwrap());
        }
        core.handle(Input::Cmd(Command::Quick(Some("forum".into()))));
        core.publish();
        {
            let views = shared.views();
            let watch = &views.watchtower;
            let watched = [&watch.breached, &watch.reused, &watch.weak, &watch.unsecured, &watch.passkey_available];
            assert!(watched.iter().all(|rows| rows.iter().all(|r| r.title != "Old Forum")));
            assert!(views.quick.items.is_empty());
            assert!(views.identities.iter().flat_map(|set| &set.identities).all(|i| i.host != "forum.example.com"));
        }
        core.handle(Input::Cmd(Command::Quick(None)));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let titles = |screen: &crate::bridge::ScreenView| screen.items.iter().map(|r| r.title.clone()).collect::<Vec<_>>();

        let all = send(Command::SelectScope(ItemScope::All));
        assert!(!titles(&all).contains(&"Old Forum".to_string()));
        assert_eq!((all.all_count, all.favorite_count, all.archive_count), (12, 3, 1));
        assert!(titles(&send(Command::Search("forum".into()))).is_empty());
        send(Command::Search(String::new()));

        let archive = send(Command::SelectScope(ItemScope::Archive));
        assert_eq!(titles(&archive), ["Old Forum"]);
        assert_eq!(titles(&send(Command::Search("forum".into()))), ["Old Forum"]);
        send(Command::Search(String::new()));
        let forum = archive.items[0].clone();
        assert!(send(Command::OpenItem(forum.vault.clone(), forum.id.clone())).item.unwrap().archived);

        let restored = send(Command::Archive(forum.vault.clone(), forum.id.clone(), false));
        assert_eq!((restored.item.is_none(), restored.items.len(), restored.archive_count, restored.all_count), (true, 0, 0, 13));
        let all = send(Command::SelectScope(ItemScope::All));
        assert!(titles(&all).contains(&"Old Forum".to_string()));
        assert!(!send(Command::OpenItem(forum.vault.clone(), forum.id.clone())).item.unwrap().archived);

        let offered = || {
            let views = shared.views();
            let weak = views.watchtower.weak.iter().any(|r| r.title == "Old Forum");
            let filled = views.identities.iter().flat_map(|set| &set.identities).any(|i| i.host == "forum.example.com");
            (weak, filled)
        };
        assert_eq!(offered(), (true, true));
        let archived = send(Command::Archive(forum.vault.clone(), forum.id.clone(), true));
        assert_eq!(offered(), (false, false));
        assert_eq!((archived.item.is_none(), archived.archive_count, archived.all_count), (true, 1, 12));
        assert!(!titles(&archived).contains(&"Old Forum".to_string()));
    }

    #[test]
    fn walkthrough_password_history_lists_replaced_passwords_concealed_until_revealed() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.handle(Input::Cmd(Command::SelectScope(ItemScope::All)));
        core.publish();
        let tracker = shared.views().screen.items.iter().find(|r| r.title == "Issue Tracker").cloned().unwrap();
        let mut send = |command| {
            core.handle(Input::Cmd(Command::Recover(command)));
            core.publish();
            shared.views().history.clone().and_then(|h| h.passwords)
        };
        let opened = send(Recover::OpenPasswords(tracker.vault.clone(), tracker.id.clone(), crate::bridge::Field::Password)).unwrap();
        assert_eq!(opened.label, "");
        assert_eq!(opened.entries.len(), 2);
        assert!(opened.entries.iter().all(|e| e.value.is_none() && !e.replaced.is_empty()));
        let revealed = send(Recover::RevealOld(1, true)).unwrap();
        assert_eq!(revealed.entries.iter().map(|e| e.value.clone()).collect::<Vec<_>>(), [None, Some("first-Pass-2024".into())]);
        let hidden = send(Recover::RevealOld(1, false)).unwrap();
        assert!(hidden.entries.iter().all(|e| e.value.is_none()));
        assert!(send(Recover::CloseHistory).is_none());
    }

    #[test]
    fn walkthrough_sidebar_lists_all_items_favorites_and_tags_in_every_sort_order() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let titles = |screen: &crate::bridge::ScreenView| screen.items.iter().map(|r| r.title.clone()).collect::<Vec<_>>();

        let all = send(Command::SelectScope(ItemScope::All));
        assert_eq!(all.selected, None);
        assert_eq!(all.items.len(), 12);
        assert_eq!(all.items.iter().map(|r| r.vault_name.as_str()).collect::<std::collections::BTreeSet<_>>().len(), 3);
        assert_eq!(all.adds_to.as_deref(), all.vaults.first().map(|v| v.id.as_str()));
        let tags: Vec<(String, u32)> = all.tags.iter().map(|t| (t.name.clone(), t.count)).collect();
        assert_eq!(tags, [("cloud".into(), 1), ("code".into(), 1), ("family".into(), 1), ("work".into(), 3)]);

        let favorites = send(Command::SelectScope(ItemScope::Favorites));
        assert_eq!(titles(&favorites), ["Bank", "GitHub", "Streaming"]);
        let work = send(Command::SelectScope(ItemScope::Tag { name: "work".into() }));
        assert_eq!(titles(&work), ["Cloud Console", "GitHub", "Intranet"]);

        send(Command::SelectScope(ItemScope::All));
        for (by, ascending, first) in [
            (SortBy::Title, false, "Wi-Fi"),
            (SortBy::Created, true, "GitHub"),
            (SortBy::Created, false, "Recipes"),
            (SortBy::Modified, true, "GitHub"),
            (SortBy::Modified, false, "Bank"),
            (SortBy::Title, true, "Bank"),
        ] {
            let sorted = send(Command::Sort(ItemSort { by, ascending }));
            assert_eq!(sorted.items.first().map(|r| r.title.as_str()), Some(first), "{by:?} ascending {ascending}");
        }

        let bank = all.items.iter().find(|r| r.title == "Bank").unwrap().clone();
        send(Command::Favorite(bank.vault.clone(), bank.id.clone(), false));
        let favorites = send(Command::SelectScope(ItemScope::Favorites));
        assert_eq!(titles(&favorites), ["GitHub", "Streaming"]);

        let vault = send(Command::SelectVault(bank.vault.clone()));
        assert_eq!((vault.scope, vault.selected.as_deref(), vault.adds_to.as_deref()), (None, Some(bank.vault.as_str()), Some(bank.vault.as_str())));
    }

    #[test]
    fn walkthrough_categories_list_each_seeded_type_and_a_new_password_item_is_saved_as_a_password() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let all = send(Command::SelectScope(ItemScope::All));
        let rows: Vec<(String, String, u32)> = all.categories.iter().map(|c| (c.name.clone(), c.label.clone(), c.count)).collect();
        assert_eq!(
            rows,
            [
                ("Login".into(), "Login".into(), 8),
                ("Secure Note".into(), "Secure Note".into(), 1),
                ("Wireless Router".into(), "Wi-Fi".into(), 1),
                ("Bank Account".into(), "Bank Account".into(), 1),
                ("Passport".into(), "Passport".into(), 1),
            ]
        );
        let wifi = send(Command::SelectScope(ItemScope::Category { name: "Wireless Router".into() }));
        assert_eq!(wifi.items.iter().map(|r| (r.title.as_str(), r.symbol.as_str())).collect::<Vec<_>>(), [("Wi-Fi", "wifi")]);

        let editing = send(Command::NewItem("Password".into()));
        let editor = editing.editor.unwrap();
        assert!(editor.vault.is_empty());
        let target = all.vaults.iter().find(|row| row.name == "Personal").unwrap().id.clone();
        let other = all.vaults.iter().find(|row| row.name == "Work").unwrap().id.clone();
        let mut draft = editor.draft;
        assert_eq!(draft.item_type, "Password");
        draft.title = "Office Door".into();
        draft.password = "Vx8-Qm4-Lt7".into();
        let no_destination = send(Command::Save(draft.clone()));
        assert!(no_destination.items.iter().all(|row| row.title != "Office Door"));
        assert_eq!(no_destination.editor.unwrap().problem, Some(crate::text::msg("editor.chooseVault")));
        assert_eq!(send(Command::ChooseItemVault(other.clone())).editor.unwrap().draft, draft);
        let stale_choice = send(Command::ChooseItemVault("unavailable".into())).editor.unwrap();
        assert!(stale_choice.vault.is_empty());
        assert_eq!(stale_choice.draft, draft);
        assert!(send(Command::Save(draft.clone())).items.iter().all(|row| row.title != "Office Door"));
        assert_eq!(send(Command::ChooseItemVault(target.clone())).editor.unwrap().vault, target);
        let saved = send(Command::Save(draft));
        let item = saved.item.unwrap();
        assert_eq!(item.vault, target);
        assert_eq!((item.title.as_str(), item.category.as_str(), item.symbol.as_str()), ("Office Door", "Password", "key.horizontal"));
        let passwords = send(Command::SelectScope(ItemScope::Category { name: "Password".into() }));
        assert_eq!(passwords.items.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["Office Door"]);
        send(Command::SelectVault(other.clone()));
        let from_named_vault = send(Command::Edit(None)).editor.unwrap();
        assert_eq!(from_named_vault.vault, other);
    }

    #[test]
    fn walkthrough_recovers_a_timed_out_create_and_reviews_any_draft_changes() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let (mut core, backend) = super::start_with_backend(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let backend = backend.unwrap();
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };

        let all = send(Command::SelectScope(ItemScope::All));
        let vault = all.vaults.iter().find(|row| row.name == "Personal").unwrap().id.clone();
        let initial_count = backend.state().items.len();
        send(Command::SelectVault(vault.clone()));

        let mut draft = send(Command::Edit(None)).editor.unwrap().draft;
        draft.title = "Synthetic retry".into();
        backend.state().lose_next_save_reply = true;
        assert!(send(Command::Save(draft.clone())).editor.unwrap().problem.is_some());
        let recovered = send(Command::Save(draft));
        assert!(recovered.editor.is_none());
        assert_eq!(recovered.item.unwrap().title, "Synthetic retry");
        assert_eq!(backend.state().items.len(), initial_count + 1);

        let mut draft = send(Command::Edit(None)).editor.unwrap().draft;
        draft.title = "Synthetic original".into();
        backend.state().lose_next_save_reply = true;
        assert!(send(Command::Save(draft.clone())).editor.unwrap().problem.is_some());
        draft.title = "Synthetic revision".into();
        let review = send(Command::Save(draft)).editor.unwrap();
        let conflict = review.conflict.unwrap();
        assert_eq!(conflict.current.title, "Synthetic original");
        let item = review.item.unwrap();
        let saved = send(Command::ReplaceConflict { vault, item: item.clone(), revision: conflict.revision });
        assert!(saved.editor.is_none());
        let opened = saved.item.unwrap();
        assert_eq!((opened.id.as_str(), opened.title.as_str()), (item.as_str(), "Synthetic revision"));
        assert_eq!(backend.state().items.len(), initial_count + 2);
    }

    #[test]
    fn walkthrough_requires_an_explicit_version_choice_for_concurrent_edits() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };

        let all = send(Command::SelectScope(ItemScope::All));
        let row = all.items.iter().find(|r| r.title == "Bank").unwrap();
        let (vault, item) = (row.vault.clone(), row.id.clone());
        send(Command::OpenItem(vault.clone(), item.clone()));
        let mut draft = send(Command::Edit(Some((vault.clone(), item.clone())))).editor.unwrap().draft;
        draft.title = "My bank draft".into();

        // Another ordinary item action commits after the editor opens.
        send(Command::Favorite(vault.clone(), item.clone(), false));
        let editing = send(Command::Save(draft.clone())).editor.unwrap();
        let current = editing.conflict.unwrap();
        assert_eq!(editing.draft, draft);
        assert_eq!(current.current.title, "Bank");
        assert!(!current.current.favorite);
        assert_eq!(send(Command::Save(draft.clone())).item.unwrap().title, "Bank");

        // A choice refers only to the reviewed revision, not a later edit.
        send(Command::Favorite(vault.clone(), item.clone(), true));
        let replace = |revision| Command::ReplaceConflict { vault: vault.clone(), item: item.clone(), revision };
        let latest = send(replace(current.revision));
        assert_eq!(latest.item.unwrap().title, "Bank");
        let latest = latest.editor.unwrap().conflict.unwrap();
        assert!(latest.revision > current.revision);
        assert!(latest.current.favorite);
        let saved = send(replace(latest.revision));
        assert!(saved.editor.is_none());
        assert_eq!(saved.item.unwrap().title, "My bank draft");

        // Keeping the current version simply closes the editor and does not write.
        let mut draft = send(Command::Edit(Some((vault.clone(), item.clone())))).editor.unwrap().draft;
        draft.title = "Discard this draft".into();
        send(Command::Favorite(vault.clone(), item.clone(), false));
        assert!(send(Command::Save(draft)).editor.unwrap().conflict.is_some());
        let kept = send(Command::CancelEdit);
        assert!(kept.editor.is_none());
        assert_eq!(kept.item.unwrap().title, "My bank draft");
    }

    #[test]
    fn walkthrough_shows_the_github_passkey_filters_by_it_and_deletes_it_through_a_normal_save() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            let views = shared.views();
            (views.screen.clone(), views.history.clone())
        };
        let titles = |screen: &crate::bridge::ScreenView| screen.items.iter().map(|r| r.title.clone()).collect::<Vec<_>>();

        let passkeys = send(Command::SelectScope(ItemScope::Passkeys)).0;
        assert_eq!((titles(&passkeys), passkeys.passkey_count), (vec!["GitHub".to_string()], 1));
        let github = passkeys.items[0].clone();
        assert!(github.has_passkey);
        let all = send(Command::SelectScope(ItemScope::All)).0;
        assert_eq!(all.items.iter().filter(|r| r.has_passkey).count(), 1);
        send(Command::SelectScope(ItemScope::Passkeys));

        let opened = send(Command::OpenItem(github.vault.clone(), github.id.clone())).0.item.unwrap();
        let shown = opened.passkey.unwrap();
        assert_eq!((shown.site.as_str(), shown.user_name.as_str(), shown.created), ("github.com", "walker", 1_764_000_000_000));

        assert!(shared.views().watchtower.weak_beside_passkey.iter().any(|row| row.id == github.id));
        assert!(shared.views().identities.iter().flat_map(|set| &set.passkeys).any(|key| key.rp_id == "github.com"));
        let deleted = send(Command::DeletePasskey(github.vault.clone(), github.id.clone())).0;
        assert!(!shared.views().watchtower.weak_beside_passkey.iter().any(|row| row.id == github.id));
        assert!(!shared.views().identities.iter().flat_map(|set| &set.passkeys).any(|key| key.rp_id == "github.com"));
        let item = deleted.item.unwrap();
        assert_eq!((item.passkey, item.title.as_str(), item.username.as_deref(), item.has_totp), (None, "GitHub", Some("walker"), true));
        assert_eq!((deleted.passkey_count, deleted.items.len(), deleted.scope), (0, 0, Some(ItemScope::Passkeys)));

        let history = send(Command::Recover(Recover::OpenHistory(github.vault.clone(), github.id.clone()))).1.unwrap();
        assert_eq!(history.versions.len(), 2);
    }

    #[test]
    fn a_passkey_made_in_autofill_shows_as_not_synced_until_the_app_uploads_it_and_registers_it_with_autofill() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let made = send(Command::WalkthroughPasskey);
        assert_eq!(
            made.unsynced.iter().map(|u| (u.site.as_str(), u.user_name.as_str(), u.vault.as_str(), u.problem.clone())).collect::<Vec<_>>(),
            [("passkeys.example.com", "walker", "Personal", None)]
        );
        assert_eq!(made.passkey_count, 1);
        let uploaded = send(Command::UploadOutbox);
        assert!(uploaded.unsynced.is_empty());
        assert_eq!(uploaded.passkey_count, 2);
        let listed = send(Command::SelectScope(ItemScope::Passkeys));
        assert_eq!(listed.items.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["GitHub", "passkeys.example.com"]);
        let sets = shared.views().identities.clone();
        let passkeys: Vec<&str> = sets.iter().flat_map(|set| set.passkeys.iter().map(|p| p.rp_id.as_str())).collect();
        assert!(passkeys.contains(&"passkeys.example.com"));
        assert!(sets.iter().all(|set| set.passkeys.iter().all(|p| !p.record.contains("outbox-"))));
    }

    #[test]
    fn quick_access_lists_title_matches_first() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.handle(Input::Cmd(Command::Quick(Some("a".into()))));
        core.publish();
        let titles: Vec<String> = shared.views().quick.items.iter().map(|r| r.title.clone()).collect();
        assert_eq!(
            titles,
            [
                "Bank",
                "Email",
                "Household Account",
                "Intranet",
                "Issue Tracker",
                "Passport",
                "Streaming",
                "Cloud Console",
                "GitHub",
                "Home Router",
                "Recipes",
                "Wi-Fi"
            ]
        );
    }

    #[test]
    fn walkthrough_searches_every_field_then_duplicates_and_moves_an_item() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let titles = |screen: &crate::bridge::ScreenView| screen.items.iter().map(|r| r.title.clone()).collect::<Vec<_>>();

        assert_eq!(titles(&send(Command::Search("family@example".into()))), ["Streaming"]);
        assert_eq!(titles(&send(Command::Search("cloud".into()))), ["Cloud Console"]);
        assert_eq!(titles(&send(Command::Search("AKIAWALKTHROUGH".into()))), ["Cloud Console"]);
        assert!(titles(&send(Command::Search("q8Lr-Wd2t".into()))).is_empty());
        let all = send(Command::Search(String::new()));
        let vault = |name: &str| all.vaults.iter().find(|v| v.name == name).unwrap().id.clone();
        let (personal, work) = (vault("Personal"), vault("Work"));

        let github = send(Command::SelectVault(personal.clone())).items.into_iter().find(|r| r.title == "GitHub").unwrap();
        let wrong_workspace = send(Command::Duplicate(Some("different-workspace".into()), personal.clone(), github.id.clone()));
        assert!(!titles(&wrong_workspace).contains(&"GitHub copy".to_string()));
        let duplicated = send(Command::Duplicate(Some(super::TENANT.into()), personal.clone(), github.id.clone()));
        let copy = duplicated.item.clone().unwrap();
        assert_eq!((copy.title.as_str(), copy.vault.as_str()), ("GitHub copy", personal.as_str()));
        assert!(titles(&duplicated).contains(&"GitHub copy".to_string()));

        let moved = send(Command::Transfer(personal.clone(), copy.id.clone(), work.clone(), false));
        let item = moved.item.unwrap();
        assert_eq!((item.title.as_str(), item.vault.as_str(), moved.selected.as_deref()), ("GitHub copy", work.as_str(), Some(work.as_str())));
        assert_eq!(shared.views().notice, Some(crate::text::msg_with("movedTo", &[("vault", "Work")])));
        assert!(!titles(&send(Command::SelectVault(personal))).contains(&"GitHub copy".to_string()));
    }

    #[test]
    fn walkthrough_archives_and_restores_the_same_selection_between_scopes() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let send = |core: &mut super::Core, command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let all = send(&mut core, Command::SelectScope(ItemScope::All));
        let picked: Vec<ItemRef> =
            all.items.iter().filter(|row| row.editable).take(2).map(|row| ItemRef { vault: row.vault.clone(), id: row.id.clone() }).collect();
        assert_eq!(picked.len(), 2);

        let selected = |screen: &crate::bridge::ScreenView| {
            screen.items.iter().filter(|row| picked.iter().any(|item| item.vault == row.vault && item.id == row.id)).count()
        };
        for archived in [true, false] {
            let from = if archived { ItemScope::All } else { ItemScope::Archive };
            let to = if archived { ItemScope::Archive } else { ItemScope::All };
            assert_eq!(selected(&send(&mut core, Command::SelectScope(from))), 2);
            let start = send(&mut core, Command::Bulk(BulkAct::Start(picked.clone(), BulkAction::Archive { archived })));
            assert!(start.bulk.unwrap().running);
            let workspace = core.current.clone().unwrap();
            while core.spaces[&workspace].bulk.running() {
                core.handle(rx.recv_timeout(Duration::from_secs(10)).unwrap());
            }
            core.publish();
            let done = shared.views().screen.clone();
            assert_eq!(selected(&done), 0);
            let result = done.bulk.unwrap();
            assert_eq!((result.done, result.changed, result.failures.len()), (2, 2, 0));
            assert_eq!(selected(&send(&mut core, Command::SelectScope(to))), 2);
        }
    }

    #[test]
    fn bulk_changes_continue_in_their_workspace_when_the_selection_changes() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.publish();
        let vaults = shared.views().screen.vaults.clone();
        let personal = vaults.iter().find(|v| v.name == "Personal").unwrap().id.clone();
        core.handle(Input::Cmd(Command::SelectVault(personal)));
        core.publish();
        let picked: Vec<ItemRef> = shared.views().screen.items.iter().take(2).map(|r| ItemRef { vault: r.vault.clone(), id: r.id.clone() }).collect();
        assert_eq!(picked.len(), 2);

        core.handle(Input::Cmd(Command::Bulk(BulkAct::Start(picked.clone(), BulkAction::AddTag { tag: "walked".into() }))));
        core.publish();
        let started = shared.views().screen.bulk.clone().unwrap();
        assert_eq!((started.total, started.done, started.running), (2, 0, true));
        let owner = core.current.replace("other-workspace".into()).unwrap();
        while core.spaces[&owner].bulk.running() {
            core.handle(rx.recv_timeout(Duration::from_secs(10)).unwrap());
        }
        core.current = Some(owner);
        core.publish();
        let screen = shared.views().screen.clone();
        let done = screen.bulk.clone().unwrap();
        assert_eq!((done.done, done.changed, done.failures.len()), (2, 2, 0));
        let tagged = screen.items.iter().filter(|r| picked.iter().any(|p| p.id == r.id) && r.tags.contains(&"walked".to_string())).count();
        assert_eq!(tagged, 2);

        core.handle(Input::Cmd(Command::Bulk(BulkAct::Close)));
        core.publish();
        assert_eq!(shared.views().screen.bulk, None);
    }

    #[test]
    fn walkthrough_filters_search_renames_and_deletes_a_tag_and_remembers_opened_items() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let titles = |screen: &crate::bridge::ScreenView| screen.items.iter().map(|r| r.title.clone()).collect::<Vec<_>>();
        let run = |core: &mut super::Core, command| {
            core.handle(Input::Cmd(command));
            core.publish();
            while shared.views().screen.bulk.as_ref().is_some_and(|b| b.running) {
                core.handle(rx.recv_timeout(Duration::from_secs(10)).unwrap());
                core.publish();
            }
            shared.views().screen.clone()
        };

        assert_eq!(titles(&run(&mut core, Command::Search("=tag:work =favorite".into()))), ["GitHub"]);
        assert_eq!(titles(&run(&mut core, Command::Search("=vault:fam \"family@example\"".into()))), ["Streaming"]);
        let all = run(&mut core, Command::Search(String::new()));
        assert!(all.recent.is_empty());

        let renamed = run(&mut core, Command::Retag(BulkAction::RenameTag { from: "work".into(), to: "Office/Work".into() }));
        assert_eq!(renamed.bulk.as_ref().map(|b| (b.changed, b.failures.len())), Some((3, 0)));
        let rows: Vec<(String, String, u32)> = renamed.tags.iter().map(|t| (t.name.clone(), t.parent.clone(), t.count)).collect();
        assert!(rows.contains(&("Office".into(), String::new(), 3)) && rows.contains(&("Office/Work".into(), "Office".into(), 3)));
        assert_eq!(titles(&run(&mut core, Command::SelectScope(ItemScope::Tag { name: "office".into() }))), ["Cloud Console", "GitHub", "Intranet"]);
        run(&mut core, Command::Bulk(BulkAct::Close));

        let deleted = run(&mut core, Command::Retag(BulkAction::DeleteTag { tag: "Office".into() }));
        assert_eq!(deleted.bulk.as_ref().map(|b| b.changed), Some(3));
        assert!(!deleted.tags.iter().any(|t| t.name.starts_with("Office")));
        run(&mut core, Command::Bulk(BulkAct::Close));

        let listed = run(&mut core, Command::SelectScope(ItemScope::All));
        let open = |title: &str| listed.items.iter().find(|r| r.title == title).map(|r| Command::OpenItem(r.vault.clone(), r.id.clone())).unwrap();
        run(&mut core, open("Bank"));
        let opened = run(&mut core, open("Streaming"));
        assert_eq!(opened.recent.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["Streaming", "Bank"]);
        let sorted = run(&mut core, Command::Sort(ItemSort { by: SortBy::Recent, ascending: false }));
        assert_eq!(titles(&sorted)[..2], ["Streaming", "Bank"]);
    }

    #[test]
    fn walkthrough_filters_see_the_copies_and_tags_the_earlier_steps_made() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let mut send = |command| {
            core.handle(Input::Cmd(command));
            core.publish();
            shared.views().screen.clone()
        };
        let titles = |screen: &crate::bridge::ScreenView| screen.items.iter().map(|r| r.title.clone()).collect::<Vec<_>>();
        let all = send(Command::SelectScope(ItemScope::All));
        let vault = |name: &str| all.vaults.iter().find(|v| v.name == name).unwrap().id.clone();
        let (personal, work, family) = (vault("Personal"), vault("Work"), vault("Family"));
        let find = |title: &str| all.items.iter().find(|r| r.title == title).unwrap().clone();
        assert_eq!(titles(&send(Command::Search("=tag:work =favorite".into()))), ["GitHub"]);

        let tracker = find("Issue Tracker");
        let mut editor = send(Command::Edit(Some((tracker.vault.clone(), tracker.id.clone())))).editor.unwrap();
        editor.draft.tags.extend(["tracker".to_string(), "Work".to_string()]);
        send(Command::Save(editor.draft));
        let github = find("GitHub");
        let copy = send(Command::Duplicate(None, personal.clone(), github.id.clone())).item.unwrap();
        let moved = send(Command::Transfer(personal, copy.id, work.clone(), false)).item.unwrap();
        send(Command::Transfer(work, moved.id, family, true));

        assert_eq!(titles(&send(Command::Search("=tag:work =favorite".into()))), ["GitHub", "GitHub copy", "GitHub copy"]);
        assert_eq!(titles(&send(Command::Search("=vault:fam \"family@example\"".into()))), ["Streaming"]);
        let screen = send(Command::Search(String::new()));
        assert_eq!(screen.tags.iter().find(|t| t.name == "work").map(|t| t.count), Some(6));
    }

    #[test]
    fn walkthrough_exports_behind_the_master_password_and_imports_bitwarden_and_csv_into_new_vaults() {
        use std::sync::mpsc::Sender;

        use zeroize::Zeroizing;

        use crate::bridge::ExportFormat;
        use crate::core::Exported;
        use crate::importer::ImportAct;
        use crate::onepux::parse_onepux;

        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let export = |core: &mut super::Core, password: &str, format| {
            let (reply, answer): (Sender<Result<Exported, String>>, _) = channel();
            core.handle(Input::Export(Zeroizing::new(password.into()), format, reply));
            answer.try_recv().unwrap()
        };
        assert_eq!(export(&mut core, "wrong-password", ExportFormat::OnePux).err(), Some(crate::text::msg("wrongMasterPassword")));
        let pux = export(&mut core, super::PASSWORD, ExportFormat::OnePux).unwrap();
        let vaults = parse_onepux(&pux.bytes, true).unwrap();
        assert_eq!(vaults.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(), ["Family", "Personal", "Work"]);
        assert_eq!(vaults.iter().map(|v| v.items.len()).sum::<usize>(), pux.items as usize);
        assert!(vaults.iter().flat_map(|v| &v.items).any(|i| i.contents.title == "Old Forum" && i.contents.archived));
        let csv = export(&mut core, super::PASSWORD, ExportFormat::Csv).unwrap();
        assert!(csv.bytes.starts_with(b"\"Title\",\"Url\""));
        assert!(csv.items > 0 && csv.items < pux.items);

        let import = |core: &mut super::Core, bytes: &[u8], target: Option<String>| {
            core.handle(Input::Cmd(Command::Import(ImportAct::File(Zeroizing::new(bytes.to_vec()), false))));
            core.handle(Input::Cmd(Command::Import(ImportAct::Target(0, target))));
            core.handle(Input::Cmd(Command::Import(ImportAct::Start)));
            let owner = core.current.replace("other-workspace".into());
            while let Ok(input) = rx.try_recv() {
                core.handle(input);
            }
            core.current = owner;
            core.publish();
            let report = shared.views().importing.clone().unwrap();
            core.handle(Input::Cmd(Command::Import(ImportAct::Close)));
            core.publish();
            report
        };
        let bitwarden = br#"{"encrypted":false,"folders":[{"id":"f","name":"Imported"}],"items":[{"id":"1","type":1,"name":"Forge","folderId":"f","login":{"username":"dev","password":"Fake-Pass-1"}},{"id":"2","type":2,"name":"Recipe","notes":"flour"}]}"#;
        let report = import(&mut core, bitwarden, None);
        assert_eq!((report.reports[0].name.as_str(), report.reports[0].imported, report.problem.clone()), ("Bitwarden", 2, None));
        let screen = shared.views().screen.clone();
        assert_eq!(screen.vaults.len(), 4);
        let apple = b"Title,URL,Username,Password,Notes,OTPAuth\nShop,https://shop.example.com,ana,abc,,\n";
        let report = import(&mut core, apple, None);
        assert_eq!((report.reports[0].name.as_str(), report.reports[0].imported), ("Apple Passwords", 1));
        {
            let views = shared.views();
            assert!(views.watchtower.weak.iter().any(|row| row.title == "Shop"));
            assert!(views.identities.iter().flat_map(|set| &set.identities).any(|row| row.host == "shop.example.com"));
        }
        let apple_vault = shared.views().screen.vaults.iter().find(|v| v.name == "Apple Passwords").unwrap().id.clone();
        let again = import(&mut core, apple, Some(apple_vault));
        assert_eq!((again.reports[0].imported, again.reports[0].already), (0, 1));
        core.handle(Input::Cmd(Command::Import(ImportAct::File(Zeroizing::new(b"Name,Colour\nA,blue\n".to_vec()), false))));
        core.publish();
        assert_eq!(shared.views().importing.clone().unwrap().problem, Some(crate::text::msg("importUnknownCsv")));
    }

    #[test]
    fn walkthrough_ssh_agent_offers_the_parsed_ssh_keys_of_the_personal_vault_in_title_order() {
        use crate::item::{Contents, Field, Section};
        use crate::ssh::{SshKey, SshKeyKind};

        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let keys = |core: &mut super::Core| {
            let (reply, answer) = channel();
            core.handle(Input::SshKeys(None, reply));
            answer.try_recv().unwrap().items
        };
        let generated = || SshKey::generate(SshKeyKind::Ed25519).unwrap().view().unwrap().private_key;
        let ssh = |title: &str, private_key: &str, archived: bool| Contents {
            title: title.into(),
            item_type: "SSH Key".into(),
            archived,
            sections: vec![Section {
                title: String::new(),
                fields: vec![Field { label: "Private key".into(), value: private_key.into(), concealed: true, extra: serde_json::Map::new() }],
                extra: serde_json::Map::new(),
            }],
            ..super::note("", "")
        };
        assert!(keys(&mut core).is_empty());
        core.handle(Input::Cmd(Command::WalkthroughPersonal));
        let space = core.spaces.get_mut(super::TENANT).unwrap();
        let session = space.session.as_mut().unwrap();
        let mut vault = |name: &str| space.vaults.vaults(session).into_iter().find(|v| v.name == name).unwrap().id;
        let (personal, work) = (vault("Private"), vault("Work"));
        let zeta = generated();
        let alpha = generated();
        for (vault, contents) in [
            (&personal, ssh("zeta", &zeta, false)),
            (&personal, ssh("Alpha", &alpha, false)),
            (&personal, ssh("Broken", "not a key", false)),
            (&personal, ssh("Archived", &generated(), true)),
            (&work, ssh("Shared", &generated(), false)),
            (&personal, Contents { item_type: String::new(), ..ssh("Plain Note", &generated(), false) }),
        ] {
            space.vaults.create(session, vault, contents).unwrap();
        }
        let offered = keys(&mut core);
        assert_eq!(
            offered.iter().map(|k| (k.title.as_str(), k.key.comment.as_str(), k.vault == personal)).collect::<Vec<_>>(),
            [("Alpha", "Alpha", true), ("zeta", "zeta", true)]
        );
        assert_eq!((offered[0].key.private_key.as_str(), offered[1].key.private_key.as_str()), (alpha.as_str(), zeta.as_str()));
        core.handle(Input::Cmd(Command::Lock));
        assert!(keys(&mut core).is_empty());
    }

    #[test]
    fn the_settings_sheet_cannot_close_or_change_vault_during_a_rotation() {
        use super::{FORMER, TENANT};
        use crate::admin::Act;
        use crate::bridge::RotationView;
        use crate::manage::Role;

        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let space = core.spaces.get_mut(TENANT).unwrap();
        let session = space.session.as_mut().unwrap();
        let rows = space.vaults.vaults(session);
        let work = rows.iter().find(|row| row.name == "Work").unwrap().id.clone();
        let family = rows.iter().find(|row| row.name == "Family").unwrap().id.clone();
        space
            .vaults
            .create(
                session,
                &work,
                crate::item::Contents {
                    passkey: Some(super::passkey("portal.example.com", "fixture").unwrap()),
                    ..super::login("Work Portal", "fixture", "fixture password", "https://portal.example.com")
                },
            )
            .unwrap();
        shared.views().identities.clear();
        core.handle(Input::Cmd(Command::Manage(Act::Open(Some(work.clone())))));
        core.handle(Input::Cmd(Command::Manage(Act::Check(FORMER.into()))));
        core.publish();
        let before_grant = shared.views().manage.as_ref().unwrap().clone();
        let add = |fingerprint| {
            Command::Manage(Act::Member {
                vault: work.clone(),
                expected_version: before_grant.version,
                change: crate::admin::MemberChange::Add { person: FORMER.into(), fingerprint, role: Role::Viewer },
            })
        };
        core.handle(Input::Cmd(add("different-fingerprint".into())));
        core.publish();
        assert!(!shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER));
        core.handle(Input::Cmd(add(before_grant.candidate.unwrap().fingerprint)));
        core.publish();
        assert!(shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER && row.role == crate::bridge::MemberRole::Viewer));
        let current = shared.views().manage.as_ref().unwrap().version;
        let remove = |vault, expected_version| {
            Command::Manage(Act::Member { vault, expected_version, change: crate::admin::MemberChange::Remove(FORMER.into()) })
        };
        core.handle(Input::Cmd(remove(work.clone(), current - 1)));
        core.publish();
        assert!(shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER));
        core.handle(Input::Cmd(remove("other-vault".into(), current)));
        core.publish();
        assert!(shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER));

        let role = crate::admin::MemberChange::Role(FORMER.into(), Role::Editor);
        core.handle(Input::Cmd(Command::Manage(Act::Member { vault: work.clone(), expected_version: current, change: role })));
        core.publish();
        assert!(shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER && row.role == crate::bridge::MemberRole::Editor));
        let updated = shared.views().manage.as_ref().unwrap().version;
        assert!(updated > current);
        core.handle(Input::Cmd(remove(work.clone(), current)));
        core.publish();
        assert!(shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER));
        core.handle(Input::Cmd(remove(work.clone(), updated)));
        core.publish();
        assert!(!shared.views().manage.as_ref().unwrap().members.iter().any(|row| row.id == FORMER));
        {
            let views = shared.views();
            assert!(views.watchtower.shared_after_removal.iter().any(|row| row.vault == work));
            assert!(views.identities.iter().any(|set| set.workspace == TENANT));
        }

        for act in [Act::Prepare, Act::Start] {
            core.handle(Input::Cmd(Command::Manage(act)));
        }
        core.publish();
        assert!(matches!(shared.views().manage.as_ref().unwrap().rotation, RotationView::Pending { running: true, .. }));

        for act in [Act::Open(None), Act::Open(Some(family))] {
            core.handle(Input::Cmd(Command::Manage(act)));
            core.publish();
            let views = shared.views();
            let view = views.manage.as_ref().unwrap();
            assert_eq!(view.vault, work);
            assert!(matches!(view.rotation, RotationView::Pending { running: true, .. }));
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        loop {
            let input = rx.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now())).unwrap();
            core.handle(input);
            core.publish();
            if shared.views().manage.as_ref().unwrap().rotation == RotationView::Settled {
                break;
            }
        }
        assert!(shared.views().screen.vaults.iter().any(|row| row.id == work && row.editable));
        core.handle(Input::Cmd(Command::Manage(Act::Open(None))));
        core.publish();
        assert!(shared.views().manage.is_none());
    }

    #[test]
    fn workspace_setup_recovers_on_a_later_automatic_check_without_unlocking() {
        use super::{PERSON, TENANT, start_with_backend};
        use crate::session_tests::ManualClock;

        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let (mut core, fake) = start_with_backend(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let fake = fake.unwrap();
        let profile = fake.state().profiles.remove(PERSON).unwrap();
        let clock = Arc::new(ManualClock::default());
        core.clock = clock.clone();
        let space = core.spaces.get_mut(TENANT).unwrap();
        space.lock();
        space.state = LockState::NoProfile;
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::NoProfile);
        let finish = |core: &mut super::Core| {
            loop {
                let input = rx.recv_timeout(Duration::from_secs(3)).unwrap();
                let finished = matches!(&input, Input::WorkspaceChecked(..));
                core.handle(input);
                if finished {
                    break;
                }
            }
            core.publish();
        };

        core.handle(Input::Cmd(Command::RetryWorkspace(TENANT.into())));
        core.publish();
        assert!(shared.views().screen.syncing);
        finish(&mut core);
        assert_eq!(shared.views().screen.state, LockState::NoProfile);

        fake.state().profiles.insert(PERSON.into(), profile);
        core.tick();
        assert!(core.workspace_check.is_none());
        clock.advance(super::super::WORKSPACE_RETRY_INTERVAL);
        core.tick();
        finish(&mut core);
        assert_eq!(shared.views().screen.state, LockState::Locked);
        assert!(shared.views().account.unlocked_workspaces.is_empty());
    }

    #[test]
    fn recovery_ignores_outdated_replies_and_restores_the_locked_screen_after_startup_succeeds() {
        use super::TENANT;
        use crate::core::WorkspaceCheck;

        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let space = core.spaces.remove(TENANT).unwrap();
        core.workspace_check = Some((TENANT.into(), 2));
        core.handle(Input::WorkspaceChecked(TENANT.into(), 2, Err("offline fixture".into())));
        core.publish();
        assert!(matches!(shared.views().screen.state, LockState::Unavailable { .. }));

        core.workspace_check = Some((TENANT.into(), 3));
        core.handle(Input::WorkspaceChecked(TENANT.into(), 2, Err("outdated reply".into())));
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Unavailable { reason: "offline fixture".into() });
        let result = WorkspaceCheck::Startup {
            scope: space.scope.clone(),
            client: Arc::clone(&space.client),
            backend: Arc::clone(&space.backend),
            binding: None,
            has_profile: true,
        };
        core.handle(Input::WorkspaceChecked(TENANT.into(), 3, Ok(result)));
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Locked);
        assert!(shared.views().account.unlocked_workspaces.is_empty());
    }

    #[test]
    fn lock_revokes_the_published_view_before_the_actor_can_process_the_barrier() {
        use super::TENANT;

        let dir = tempfile::tempdir().unwrap();
        let (tx, _) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let current = shared.access_token().unwrap();
        assert_eq!(shared.views().screen.state, LockState::Unlocked);
        assert!(!shared.views().screen.items.is_empty());

        let generation = shared.request_lock();
        assert_ne!(generation, current);
        {
            let views = shared.views();
            assert_eq!(views.screen.state, LockState::Locked);
            assert!(views.account.unlocked_workspaces.is_empty());
            assert!(views.screen.items.is_empty() && views.windows.is_empty() && views.identities.is_empty());
        }
        assert!(core.spaces.get(TENANT).unwrap().session.is_some());
        assert_eq!(shared.access_token(), None);
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Locked);

        let (reply, result) = channel();
        core.handle(Input::Browser(Vec::new(), reply));
        assert!(result.try_recv().is_err());
        core.handle(Input::LockBarrier(generation));
        assert_eq!(shared.access_token(), Some(generation));
        assert_eq!(shared.views().screen.state, LockState::Locked);
        assert!(core.spaces.get(TENANT).unwrap().session.is_none());
    }

    #[test]
    fn first_sync_serves_browser_and_cached_ssh_while_the_server_read_is_waiting() {
        use super::{PERSON, TENANT, start_with_backend};
        use crate::browser::BrowserPerson;
        use crate::item::{Contents, Field, Section};
        use crate::ssh::{SshKey, SshKeyKind};

        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        let (mut core, fake) = start_with_backend(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let fake = fake.unwrap();
        core.handle(Input::Cmd(Command::WalkthroughPersonal));
        let space = core.spaces.get_mut(TENANT).unwrap();
        let mut session = space.session.take().unwrap();
        let personal = space.vaults.vaults(&mut session).into_iter().find(|row| row.name == "Private").unwrap().id;
        let key = SshKey::generate(SshKeyKind::Ed25519).unwrap().view().unwrap();
        let item = Contents {
            title: "Cached SSH fixture".into(),
            item_type: "SSH Key".into(),
            sections: vec![Section {
                title: String::new(),
                fields: vec![Field { label: "Private key".into(), value: key.private_key, concealed: true, extra: serde_json::Map::new() }],
                extra: serde_json::Map::new(),
            }],
            ..super::note("", "")
        };
        space.vaults.create(&mut session, &personal, item).unwrap();
        let public_key = session.identity().unwrap().public_key().to_string();
        let (ready, waiting) = channel();
        let (release, held) = channel();
        let server = std::thread::spawn(move || {
            let _guard = fake.state();
            ready.send(()).unwrap();
            held.recv_timeout(Duration::from_secs(8)).is_ok()
        });
        waiting.recv_timeout(Duration::from_secs(3)).unwrap();
        core.opened(TENANT, session);
        assert!(shared.views().screen.syncing);
        let (browser_reply, browser) = channel();
        core.handle(Input::Browser(
            vec![BrowserPerson { workspace: TENANT.into(), origin: super::ORIGIN.into(), person_id: PERSON.into(), public_key }],
            browser_reply,
        ));
        assert_eq!(browser.try_recv().unwrap().len(), 1);
        let (ssh_reply, ssh) = channel();
        core.handle(Input::SshKeys(None, ssh_reply));
        assert_eq!(ssh.try_recv().unwrap().items.first().unwrap().title, "Cached SSH fixture");

        core.handle(Input::Cmd(Command::Lock));
        release.send(()).unwrap();
        assert!(server.join().unwrap());
        loop {
            let input = rx.recv_timeout(Duration::from_secs(3)).unwrap();
            let finished = matches!(input, Input::InitialSync(..));
            core.handle(input);
            if finished {
                break;
            }
        }
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Locked);
        assert!(!shared.views().screen.syncing);
        assert!(shared.views().account.unlocked_workspaces.is_empty());
    }

    fn browser_targets(core: &mut super::Core, people: &[crate::browser::BrowserPerson]) -> Vec<crate::browser::BrowserUnlockTarget> {
        let candidates = crate::core::BrowserCandidate::verified_targets(core.browser_candidates(people), || true);
        candidates.into_iter().map(|candidate| core.prepare_browser_target(candidate).unwrap()).collect()
    }

    #[test]
    fn walkthrough_browser_a_pending_profile_check_cannot_survive_a_lock() {
        let dir = tempfile::tempdir().unwrap();
        let (mut core, _, second) = browser_fixture(&dir);
        let (inbox, messages) = channel();
        core.inbox = inbox;
        let (reply, result) = channel();
        core.handle(Input::BrowserTargets(vec![second], reply));
        let checked = messages.recv_timeout(Duration::from_secs(3)).unwrap();
        let generation = core.shared.request_lock();
        core.handle(Input::LockBarrier(generation));
        core.handle(checked);
        assert!(result.try_recv().is_err());
        assert!(core.shared.views().account.unlocked_workspaces.is_empty());
    }

    #[test]
    fn walkthrough_browser_legacy_single_workspace_keeps_identity_checks() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::new(Shared::default()));
        let session = core.spaces.get_mut(super::TENANT).unwrap().session.as_mut().unwrap();
        let mut request = crate::browser::BrowserPerson {
            workspace: String::new(),
            origin: String::new(),
            person_id: super::PERSON.into(),
            public_key: session.identity().unwrap().public_key().into(),
        };
        assert_eq!(core.browser_identities(std::slice::from_ref(&request)).len(), 1);
        request.public_key = "wrong".into();
        assert!(core.browser_identities(std::slice::from_ref(&request)).is_empty());
        core.handle(Input::Cmd(Command::Lock));
        assert!(browser_targets(&mut core, &[request]).is_empty());
    }

    fn browser_fixture(dir: &tempfile::TempDir) -> (super::Core, crate::browser::BrowserPerson, crate::browser::BrowserPerson) {
        use super::{Desktop, NAME, ORIGIN, PERSON, Person, TENANT, WORKSPACE, Workspace, space};
        use crate::browser::BrowserPerson;

        let (tx, _rx) = channel();
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::new(Shared::default()));
        let other = "another-workspace";
        let person = Person { name: Some(NAME.into()), email: "walker@example.com".into() };
        let row = |id: &str, name: &str| Workspace { tenant_id: id.into(), slug: id.into(), name: name.into() };
        core.desktop = Desktop::offline(ORIGIN, person, vec![row(TENANT, WORKSPACE), row(other, "Another workspace")]);
        let (locked, mut session, _) = space(&core, other, "Another workspace").unwrap();
        core.spaces.insert(other.into(), locked);
        core.publish();
        let asked =
            |slug: &str, key: &str| BrowserPerson { workspace: slug.into(), origin: ORIGIN.into(), person_id: PERSON.into(), public_key: key.into() };
        let active = core.spaces.get_mut(TENANT).unwrap().session.as_mut().unwrap();
        let first = asked(TENANT, active.identity().unwrap().public_key());
        let second = asked(other, session.identity().unwrap().public_key());
        (core, first, second)
    }

    #[test]
    fn walkthrough_browser_opens_only_the_matching_locked_workspace_without_switching() {
        let dir = tempfile::tempdir().unwrap();
        let (mut core, first, second) = browser_fixture(&dir);
        let generation = core.shared.access_token().unwrap();
        let partial = core.browser_identities(&[first, second.clone()]);
        assert_eq!(partial.len(), 1);
        assert_eq!(partial[0].workspace, super::TENANT);
        let targets = browser_targets(&mut core, std::slice::from_ref(&second));
        let [target] = targets.as_slice() else { panic!("expected exactly one match") };
        assert_eq!(target.workspace, second.workspace);
        assert!(!core.unlock_browser(target, generation, None, || true));
        assert!(!core.unlock_browser(target, generation, Some("wrong"), || true));
        assert!(core.browser_identities(std::slice::from_ref(&second)).is_empty());
        assert!(core.unlock_browser(target, generation, Some(super::PASSWORD), || true));
        assert_eq!(core.current.as_deref(), Some(super::TENANT));
        assert_eq!(core.browser_identities(&[second])[0].workspace, target.workspace);
        assert!(!core.unlock_browser(target, generation, Some(super::PASSWORD), || true));
    }

    #[test]
    fn walkthrough_browser_same_person_and_key_still_requires_the_selected_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let (mut core, first, mut second) = browser_fixture(&dir);
        core.handle(Input::Cmd(Command::Lock));
        let generation = core.shared.access_token().unwrap();
        let shared = Arc::clone(&core.spaces[&first.workspace].backend);
        core.spaces.get_mut(&second.workspace).unwrap().backend = shared;
        second.public_key.clone_from(&first.public_key);
        let people = [first, second];
        let (tx, rx) = channel();
        core.inbox = tx;
        let (reply, result) = channel();
        core.handle(Input::BrowserTargets(people.to_vec(), reply));
        core.handle(rx.recv_timeout(Duration::from_secs(3)).unwrap());
        let targets = result.try_recv().unwrap();
        assert_eq!(targets.len(), 2);
        assert!(core.browser_identities(&people).is_empty());
        let selected = &targets[1];
        assert!(core.unlock_browser(selected, generation, Some(super::PASSWORD), || true));
        assert_eq!(core.current.as_ref(), Some(&people[0].workspace));
        assert_eq!(core.shared.views().account.unlocked_workspaces, [people[1].workspace.clone()]);
        let (reply, result) = channel();
        core.handle(Input::BrowserApproved(selected.clone(), generation, reply));
        let found = result.try_recv().unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].workspace, people[1].workspace);
    }

    #[test]
    fn walkthrough_browser_cancellation_during_authentication_does_not_open_a_session() {
        let dir = tempfile::tempdir().unwrap();
        let (mut core, first, second) = browser_fixture(&dir);
        let generation = core.shared.access_token().unwrap();
        let targets = browser_targets(&mut core, std::slice::from_ref(&second));
        let cancelled = std::cell::Cell::new(false);
        assert!(!core.unlock_browser(&targets[0], generation, Some(super::PASSWORD), || !cancelled.replace(true)));
        assert!(core.browser_identities(&[second]).is_empty());
        assert_eq!(core.browser_identities(&[first]).len(), 1);
    }

    #[test]
    fn walkthrough_browser_changed_key_or_sign_in_cannot_reuse_a_choice() {
        let dir = tempfile::tempdir().unwrap();
        let (mut core, first, second) = browser_fixture(&dir);
        let generation = core.shared.access_token().unwrap();
        let mut target = browser_targets(&mut core, std::slice::from_ref(&second)).pop().unwrap();
        let changed = Arc::clone(&core.spaces[&first.workspace].backend);
        core.spaces.get_mut(&second.workspace).unwrap().backend = changed;
        assert!(!core.unlock_browser(&target, generation, Some(super::PASSWORD), || true));
        target.binding = "different-sign-in".into();
        assert!(!core.browser_target_current(&target, generation));
        assert_eq!(core.shared.views().account.unlocked_workspaces, [first.workspace]);
    }

    #[test]
    fn walkthrough_browser_rejects_mismatches_ambiguity_and_a_stale_request() {
        use crate::browser::BrowserPerson;
        let dir = tempfile::tempdir().unwrap();
        let (mut core, first, second) = browser_fixture(&dir);
        let generation = core.shared.access_token().unwrap();
        for wrong in [
            BrowserPerson { origin: "https://other.invalid".into(), ..first.clone() },
            BrowserPerson { workspace: second.workspace.clone(), ..first.clone() },
            BrowserPerson { person_id: "other".into(), ..second.clone() },
            BrowserPerson { public_key: "other".into(), ..second.clone() },
            BrowserPerson { workspace: String::new(), origin: String::new(), ..first.clone() },
        ] {
            assert!(core.browser_identities(std::slice::from_ref(&wrong)).is_empty());
            assert!(browser_targets(&mut core, &[wrong]).is_empty());
        }
        let targets = browser_targets(&mut core, std::slice::from_ref(&second));
        let [target] = targets.as_slice() else { panic!("expected exactly one match") };
        core.handle(Input::Cmd(Command::Lock));
        assert!(browser_targets(&mut core, &[first.clone(), first.clone()]).is_empty());
        assert_eq!(browser_targets(&mut core, &[first, second]).len(), 2);
        core.shared.request_lock();
        assert!(!core.unlock_browser(target, generation, Some(super::PASSWORD), || true));
    }

    #[test]
    fn navigation_keeps_integration_availability_independent_of_the_selected_screen() {
        use super::{Desktop, NAME, ORIGIN, Person, TENANT, WORKSPACE, Workspace, space};

        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let other = "another-workspace";
        let person = Person { name: Some(NAME.into()), email: "walker@example.com".into() };
        let row = |id: &str, name: &str| Workspace { tenant_id: id.into(), slug: id.into(), name: name.into() };
        core.desktop = Desktop::offline(ORIGIN, person, vec![row(TENANT, WORKSPACE), row(other, "Another workspace")]);
        let (locked, _, _) = space(&core, other, "Another workspace").unwrap();
        core.spaces.insert(other.into(), locked);
        core.publish();
        assert_eq!(shared.views().account.unlocked_workspaces, [TENANT]);
        core.handle(Input::Cmd(Command::Search("synthetic previous query".into())));
        core.publish();
        assert_eq!(shared.views().screen.query, "synthetic previous query");

        core.handle(Input::Cmd(Command::Workspace(other.into())));
        core.publish();
        {
            let views = shared.views();
            assert_eq!(views.account.current.as_deref(), Some(other));
            assert!(views.screen.query.is_empty());
            assert_eq!(views.screen.state, LockState::Locked);
            assert_eq!(views.account.unlocked_workspaces, [TENANT]);
        }

        core.handle(Input::Cmd(Command::Workspace(TENANT.into())));
        core.publish();
        {
            let views = shared.views();
            assert_eq!(views.account.current.as_deref(), Some(TENANT));
            assert!(views.screen.query.is_empty());
            assert_eq!(views.screen.state, LockState::Unlocked);
            assert_eq!(views.account.unlocked_workspaces, [TENANT]);
        }

        core.handle(Input::Cmd(Command::Workspace(other.into())));
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Locked);
        assert_eq!(shared.views().account.unlocked_workspaces, [TENANT]);

        core.handle(Input::Cmd(Command::Lock));
        core.publish();
        assert!(shared.views().account.unlocked_workspaces.is_empty());
        core.handle(Input::Cmd(Command::Workspace(TENANT.into())));
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Locked);
    }

    #[test]
    fn walkthrough_quick_unlock_requires_the_approved_workspace_and_live_session() {
        use super::TENANT;
        use crate::bridge::QuickUnlockCompletion;

        struct Completion(std::sync::mpsc::Sender<bool>);
        impl QuickUnlockCompletion for Completion {
            fn completed(&self, saved: bool) {
                self.0.send(saved).unwrap();
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let change = |core: &mut super::Core, workspace: &str, generation, enabled| {
            let (sent, received) = channel();
            core.handle(Input::Cmd(Command::SetQuickUnlock {
                workspace: workspace.into(),
                generation,
                enabled,
                completion: Some(Box::new(Completion(sent))),
            }));
            received.try_recv().unwrap()
        };
        let original = shared.access_token().unwrap();
        assert!(!change(&mut core, "another", original, true));
        assert!(!shared.views().screen.quick_unlock);
        assert!(change(&mut core, TENANT, original, true));
        assert!(shared.views().screen.quick_unlock);

        let next = shared.request_lock();
        assert!(!change(&mut core, TENANT, original, false));
        core.handle(Input::LockBarrier(next));
        assert!(!change(&mut core, TENANT, original, false));
        assert!(shared.views().screen.quick_unlock);
        assert!(change(&mut core, TENANT, next, false));
        assert!(!change(&mut core, TENANT, next, true));
        assert!(!shared.views().screen.quick_unlock);

        assert!(core.unlock(super::PASSWORD));
        assert!(!change(&mut core, TENANT, original, true));
        assert!(change(&mut core, TENANT, next, true));
        assert!(shared.views().screen.quick_unlock);
    }

    #[test]
    fn walkthrough_request_unlock_reports_its_own_success_in_the_requested_workspace() {
        use crate::bridge::{LockState, RequestUnlockCompletion};
        use zeroize::Zeroizing;

        struct Completion(std::sync::mpsc::Sender<bool>);
        impl RequestUnlockCompletion for Completion {
            fn completed(&self, unlocked: bool) {
                self.0.send(unlocked).unwrap();
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        core.handle(Input::Cmd(Command::Lock));
        core.publish();
        assert_eq!(shared.views().screen.state, LockState::Locked);
        let (sent, received) = channel();
        core.handle(Input::Cmd(Command::UnlockRequest {
            workspace: super::TENANT.into(),
            password: Some(Zeroizing::new(super::PASSWORD.into())),
            completion: Box::new(Completion(sent)),
        }));
        assert_eq!(received.try_recv(), Ok(true));
        assert_eq!(shared.views().screen.state, LockState::Unlocked);
    }

    #[test]
    fn walkthrough_secret_references_resolve_unarchived_items_only_while_unlocked() {
        use crate::bridge::Field as Target;
        use crate::item::Contents;
        use crate::secret_ref::SecretRefError;

        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = channel();
        let shared = Arc::new(Shared::default());
        let mut core = start(dir.path().to_string_lossy().into_owned(), tx, Arc::clone(&shared));
        let read = |core: &mut super::Core, reference: &str| {
            let (reply, answer) = channel();
            core.handle(Input::SecretRef(reference.into(), reply));
            answer.try_recv().unwrap().map(|v| v.to_string())
        };
        let built = |core: &mut super::Core, vault: &str, item: &str, field: Target| {
            let (reply, answer) = channel();
            core.handle(Input::SecretRefFor(vault.into(), item.into(), field, reply));
            answer.try_recv().unwrap()
        };
        let space = core.spaces.get_mut(super::TENANT).unwrap();
        let session = space.session.as_mut().unwrap();
        let work = space.vaults.vaults(session).into_iter().find(|v| v.name == "Work").unwrap().id;
        let item = |title: &str, password: &str, archived: bool| Contents {
            title: title.into(),
            password: password.into(),
            archived,
            ..super::note("", "")
        };
        let live = space.vaults.create(session, &work, item("Ref Live", "Live-Pass", false)).unwrap();
        space.vaults.create(session, &work, item("Ref Archived", "Old-Pass", true)).unwrap();
        assert_eq!(read(&mut core, "obv://work/ref live/password").unwrap(), "Live-Pass");
        assert!(matches!(read(&mut core, "obv://Work/Ref Archived/password"), Err(SecretRefError::NotFound { .. })));
        let reference = built(&mut core, &work, &live, Target::Password).unwrap();
        assert_eq!(reference, "obv://Work/Ref Live/password");
        assert_eq!(read(&mut core, &reference).unwrap(), "Live-Pass");
        core.handle(Input::Cmd(Command::Lock));
        assert_eq!(read(&mut core, &reference), Err(SecretRefError::Locked));
    }
}
