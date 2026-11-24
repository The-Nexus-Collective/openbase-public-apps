use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender};

use openbase_desktop::{AppClient, Desktop, Person, Workspace};
use serde_json::Map;
use sha1::{Digest, Sha1};

use super::{Core, Input, Shared, Space, blank, crypto_message, message};
use crate::admin::Admin;
use crate::backend::{SLUG, VaultBackend};
use crate::bridge::{Config, LockState, Phase};
use crate::crypto::Identity;
use crate::device::{Device, Scope};
use crate::fake::Fake;
use crate::importer::Importer;
use crate::item::{Contents, Field, Kind, Link, Section};
use crate::local::Local;
use crate::session::Session;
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
    let person = Person { name: Some(NAME.into()), email: "walker@example.com".into() };
    let workspace = Workspace { tenant_id: TENANT.into(), slug: TENANT.into(), name: WORKSPACE.into() };
    let desktop = Desktop::offline(ORIGIN, person, vec![workspace]);
    let config = Config { data_dir, access_group: None, origin: Some(ORIGIN.into()) };
    let mut core = Core::with(config, desktop, Arc::new(Breaches), inbox, shared);
    core.phase = Phase::Ready;
    core.current = Some(TENANT.into());
    match space(&core) {
        Ok((space, session)) => {
            core.spaces.insert(TENANT.into(), space);
            core.opened(TENANT, session);
        }
        Err(reason) => core.unavailable = Some(reason),
    }
    core
}

fn space(core: &Core) -> Result<(Space, Session), String> {
    let scope = Scope { workspace: TENANT.into(), person: PERSON.into() };
    let (profile, identity) = Identity::create(PERSON, PASSWORD.as_bytes()).map_err(crypto_message)?;
    let fake = Arc::new(Fake::default());
    {
        let mut state = fake.state();
        state.me = PERSON.into();
        state.profiles.insert(PERSON.into(), profile);
    }
    let backend: Arc<dyn VaultBackend> = fake;
    let store = match &core.store {
        Some(path) => Store::open(path).map_err(|e| message(&e.into()))?,
        None => Store::memory(),
    };
    let mut vaults = Vaults::new(scope.clone(), Arc::clone(&backend), store, Device::new(Local::new(None, "")));
    let mut session = Session::new(identity, core.idle, Arc::clone(&core.clock)).map_err(crypto_message)?;
    seed(&mut vaults, &mut session).map_err(|e| message(&e))?;
    let space = Space {
        scope,
        name: WORKSPACE.into(),
        client: Arc::new(AppClient::new(Arc::clone(&core.desktop), TENANT, SLUG)),
        backend,
        vaults,
        session: None,
        state: LockState::Locked,
        quick: false,
        problem: None,
        syncing: false,
        outcomes: BTreeMap::new(),
        owners: BTreeMap::from([(PERSON.to_string(), NAME.to_string())]),
        selected: None,
        query: String::new(),
        item: None,
        shown: Vec::new(),
        totp: None,
        editor: None,
        admin: Admin::default(),
        importer: Importer::default(),
        trash: None,
        history: None,
    };
    Ok((space, session))
}

fn login(title: &str, username: &str, password: &str, url: &str) -> Contents {
    Contents { title: title.into(), username: username.into(), password: password.into(), url: url.into(), ..blank() }
}

fn note(title: &str, notes: &str) -> Contents {
    Contents { title: title.into(), kind: Kind::Note, notes: notes.into(), ..blank() }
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
            ..login("GitHub", "walker", "kV7pQ2xM9wL4zN8rT3yB6cF1", "https://github.com/login")
        },
    )?;
    vaults.create(session, &personal, login("Bank", "walker@example.com", BREACHED, "https://bank.example.com"))?;
    vaults.create(session, &personal, login("Email", "walker@example.com", REUSED, "https://mail.example.com"))?;
    vaults.create(session, &personal, login("Home Router", "admin", "admin", "http://192.168.1.1"))?;
    vaults.create(
        session,
        &personal,
        Contents {
            sections: vec![section("Network", &[("Name", "Walker Home", false), ("Password", "q8Lr-Wd2t-Zp6v", true)])],
            ..note("Wi-Fi", "The guest network has no password.")
        },
    )?;
    vaults.create(session, &personal, note("Passport", "Number P1234567, renew in 2031."))?;
    vaults.create(session, &work, login("Intranet", "walker", REUSED, "http://intranet.example.com"))?;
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
            ],
            ..login("Cloud Console", "walker", "Rm4#tY8!vQ2@pL6$", "https://signin.example.com")
        },
    )?;
    let tracker = vaults.create(session, &work, login("Issue Tracker", "walker", "first-Pass-2024", "https://tracker.example.com"))?;
    vaults.edit(session, &work, &tracker, |c| c.password = "second-Pass-2025!".into())?;
    vaults.edit(session, &work, &tracker, |c| {
        c.password = "Nq7-Hb3-Xs9-Vd2".into();
        c.notes = "Rotated after the audit.".into();
    })?;
    let gone = vaults.create(session, &work, login("Old Build Server", "ci", "Jt5$Wm8#Kp2&", "https://build.example.com"))?;
    vaults.delete(session, &work, &gone)?;
    vaults.create(session, &family, login("Streaming", "family@example.com", "1234", "https://stream.example.com"))?;
    vaults.create(session, &family, note("Recipes", "Grandma's pierogi: flour, water, potatoes, cheese."))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::mpsc::channel;
    use std::time::Duration;

    use super::start;
    use crate::bridge::LockState;
    use crate::core::{Command, Input, Recover, Shared};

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
        assert_eq!(views.trash.as_ref().map(|t| t.rows.iter().map(|r| r.title.clone()).collect::<Vec<_>>()), Some(vec!["Old Build Server".into()]));
    }
}
