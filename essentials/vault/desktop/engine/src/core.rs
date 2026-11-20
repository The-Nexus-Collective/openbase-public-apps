use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openbase_desktop::{ApiError, AppClient, Desktop};
use serde_json::Value;
use zeroize::Zeroizing;

use crate::backend::{Actions, SLUG, Server, VaultBackend};
use crate::bridge::{AccountView, Config, Field, ItemRow, ItemView, Listener, LockState, Phase, ScreenView, VaultRow, VaultStatus, WorkspaceView};
use crate::crypto::{Error, Identity, LockedProfile};
use crate::device::{Access, Device, Scope};
use crate::local::Local;
use crate::session::{Clock, DEFAULT_IDLE, MonotonicClock, Session};
use crate::store::Store;
use crate::vaults::{Report, Secret, VaultError, Vaults};

const CANCELLED: i32 = -128;

pub enum Command {
    Listen(Box<dyn Listener>),
    SignIn,
    SignOut,
    Wake,
    Workspace(String),
    Unlock(Zeroizing<String>),
    QuickUnlock,
    SetQuickUnlock(bool),
    Lock,
    SelectVault(String),
    Search(String),
    OpenItem(String, String),
    Reveal(bool),
    Copy(String, String, Field),
    Confirm(String),
}

pub enum Input {
    Cmd(Command),
    SignedIn(Result<(), String>),
    Quit,
}

pub struct Views {
    pub account: AccountView,
    pub screen: ScreenView,
    pub notice: Option<String>,
}

impl Default for Views {
    fn default() -> Views {
        Views {
            account: AccountView { phase: Phase::Starting, person: None, workspaces: Vec::new(), current: None },
            screen: screen(LockState::Loading),
            notice: None,
        }
    }
}

#[derive(Default)]
pub struct Shared {
    views: Mutex<Views>,
}

impl Shared {
    pub fn views(&self) -> MutexGuard<'_, Views> {
        self.views.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn screen(state: LockState) -> ScreenView {
    ScreenView {
        state,
        touch_id: false,
        quick_unlock: false,
        problem: None,
        syncing: false,
        vaults: Vec::new(),
        selected: None,
        query: String::new(),
        items: Vec::new(),
        item: None,
    }
}

pub fn keychain_message(code: i32) -> String {
    match code {
        -25293 => "Touch ID did not recognize you".into(),
        -25308 => "The keychain can't be used while this Mac is locked".into(),
        -34018 => "This copy of Vault is not signed for the keychain".into(),
        code => format!("The keychain refused the request ({code})"),
    }
}

pub fn crypto_message(e: Error) -> String {
    match e {
        Error::Keychain(code) => keychain_message(code),
        Error::Inconsistent => "The server sent vault keys that don't match what this Mac saw before, so Vault refused them".into(),
        e => e.to_string(),
    }
}

pub fn message(e: &VaultError) -> String {
    match e {
        VaultError::Crypto(e) => crypto_message(*e),
        e => e.to_string(),
    }
}

fn unavailable(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden | ApiError::NotFound => "Vault is not installed in this workspace".into(),
        e => e.to_string(),
    }
}

fn profile(backend: &dyn VaultBackend) -> Result<LockedProfile, String> {
    backend.get_profile().map_err(|e| e.to_string())?.ok_or_else(|| "Set up Vault in the browser first".into())
}

struct Client(Arc<AppClient>);

impl Actions for Client {
    fn read(&self, name: &str, input: &Value) -> Result<Value, ApiError> {
        self.0.read(name, input)
    }

    fn action(&self, name: &str, input: &Value) -> Result<Value, ApiError> {
        self.0.action(name, input, None)
    }
}

struct Space {
    scope: Scope,
    client: Arc<AppClient>,
    backend: Arc<dyn VaultBackend>,
    vaults: Vaults<Local>,
    session: Option<Session>,
    state: LockState,
    quick: bool,
    problem: Option<String>,
    syncing: bool,
    outcomes: BTreeMap<String, Result<Access, VaultError>>,
    owners: BTreeMap<String, String>,
    selected: Option<String>,
    query: String,
    item: Option<ItemView>,
}

impl Space {
    fn owner(&self, id: &str) -> String {
        self.owners.get(id).cloned().unwrap_or_else(|| id.to_string())
    }

    fn status(&self, outcome: &Result<Access, VaultError>) -> VaultStatus {
        match outcome {
            Ok(Access::Opened) => VaultStatus::Open,
            Ok(Access::NeedsVerification { owner, fingerprint }) => {
                VaultStatus::NeedsVerification { owner: self.owner(owner), fingerprint: fingerprint.clone() }
            }
            Ok(Access::KeyChanged { owner, pinned, current }) => {
                VaultStatus::KeyChanged { owner: self.owner(owner), pinned: pinned.clone(), current: current.clone() }
            }
            Err(e) => VaultStatus::Failed { message: message(e) },
        }
    }

    fn row(&self, id: &str, outcome: &Result<Access, VaultError>) -> VaultRow {
        let name = match outcome {
            Ok(Access::NeedsVerification { owner, .. } | Access::KeyChanged { owner, .. }) => format!("Shared by {}", self.owner(owner)),
            _ => "Vault that could not be opened".into(),
        };
        VaultRow { id: id.into(), name, status: self.status(outcome) }
    }

    fn record(&mut self, report: Report) {
        self.outcomes = report.into_iter().filter(|(_, outcome)| !matches!(outcome, Ok(Access::Opened) | Err(VaultError::NoAccess(_)))).collect();
        let unknown: Vec<String> = self
            .outcomes
            .values()
            .filter_map(|outcome| match outcome {
                Ok(Access::NeedsVerification { owner, .. } | Access::KeyChanged { owner, .. }) => Some(owner.clone()),
                _ => None,
            })
            .filter(|owner| !self.owners.contains_key(owner))
            .collect();
        if unknown.is_empty() {
            return;
        }
        if let Ok(people) = self.client.people(&unknown, None, u32::try_from(unknown.len()).unwrap_or(u32::MAX)) {
            self.owners.extend(people.into_iter().filter(|p| !p.name.is_empty()).map(|p| (p.id, p.name)));
        }
    }

    fn unlock(&mut self, password: &str, binding: Option<&str>, clock: Arc<dyn Clock>) -> Result<Session, String> {
        let profile = profile(self.backend.as_ref())?;
        let identity = Identity::unlock(&profile, &self.scope.person, password.as_bytes()).map_err(|e| match e {
            Error::Crypto => "That master password is not right".to_string(),
            e => crypto_message(e),
        })?;
        self.vaults.device.check_sign_in(&self.scope, binding).map_err(crypto_message)?;
        self.quick = self.vaults.device.quick_unlock_enabled(&self.scope).unwrap_or(false);
        Session::new(identity, DEFAULT_IDLE, clock).map_err(crypto_message)
    }

    fn quick_unlock(&mut self, binding: Option<&str>, clock: Arc<dyn Clock>) -> Result<Session, Option<String>> {
        let binding = binding.ok_or_else(|| Some(ApiError::Unauthorized.to_string()))?;
        let profile = profile(self.backend.as_ref()).map_err(Some)?;
        let outcome = self.vaults.device.quick_unlock(&self.scope, &profile, binding, DEFAULT_IDLE, clock);
        self.quick = self.vaults.device.quick_unlock_enabled(&self.scope).unwrap_or(false);
        outcome.map_err(|e| match e {
            Error::Keychain(CANCELLED) => None,
            e => Some(crypto_message(e)),
        })
    }

    fn set_quick_unlock(&mut self, enabled: bool, binding: Option<&str>) -> Result<(), String> {
        if !enabled {
            self.vaults.device.forget_unlock(&self.scope).map_err(crypto_message)?;
            self.quick = false;
            return Ok(());
        }
        let binding = binding.ok_or_else(|| ApiError::Unauthorized.to_string())?;
        let profile = profile(self.backend.as_ref())?;
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        self.vaults.device.enable_quick_unlock(&self.scope, session, &profile, binding).map_err(crypto_message)?;
        self.quick = true;
        Ok(())
    }

    fn cached(&mut self) {
        let Some(session) = self.session.as_mut() else { return };
        match self.vaults.cached(session) {
            Ok(report) => self.record(report),
            Err(e) => self.problem = Some(message(&e)),
        }
    }

    fn sync(&mut self) -> Result<(), String> {
        let Some(session) = self.session.as_mut() else { return Ok(()) };
        let report = self.vaults.sync(session).map_err(|e| message(&e))?;
        self.record(report);
        if let Some(item) = self.item.take() {
            self.open_item(item.vault, item.id, item.password.is_some());
        }
        Ok(())
    }

    fn touch(&mut self) {
        if let Some(session) = self.session.as_mut() {
            let _ = session.touch();
        }
    }

    fn open_item(&mut self, vault: String, item: String, reveal: bool) {
        self.item = None;
        let Some(session) = self.session.as_mut() else { return };
        let Some(listed) = self.vaults.items(session, &vault).into_iter().find(|listed| listed.item == item) else { return };
        let username = self.vaults.copy(session, &vault, &item, Secret::Username).ok().filter(|u| !u.is_empty());
        let password = self.vaults.copy(session, &vault, &item, Secret::Password).ok().filter(|p| !p.is_empty());
        self.item = Some(ItemView {
            vault,
            id: item,
            title: listed.title,
            username: username.map(|u| u.to_string()),
            has_password: password.is_some(),
            password: password.filter(|_| reveal).map(|p| p.to_string()),
        });
    }

    fn copy(&mut self, vault: &str, item: &str, field: Field) -> Result<Zeroizing<String>, String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        let secret = match field {
            Field::Username => Secret::Username,
            Field::Password => Secret::Password,
        };
        self.vaults.copy(session, vault, item, secret).map_err(|e| message(&e))
    }

    fn confirm(&mut self, vault: &str) -> Result<(), String> {
        let session = self.session.as_mut().ok_or_else(|| crypto_message(Error::Locked))?;
        match self.vaults.confirm(session, vault) {
            Ok(Access::Opened) => {
                self.outcomes.remove(vault);
                self.selected = Some(vault.into());
                Ok(())
            }
            outcome => {
                self.outcomes.insert(vault.into(), outcome);
                Ok(())
            }
        }
    }

    fn lock(&mut self) {
        if let Some(mut session) = self.session.take() {
            session.lock();
        }
        self.vaults.lock();
        self.outcomes.clear();
        self.item = None;
        self.syncing = false;
        if matches!(self.state, LockState::Unlocked | LockState::Unlocking) {
            self.state = LockState::Locked;
        }
    }

    fn forget(&mut self) {
        self.lock();
        let _ = self.vaults.device.forget_unlock(&self.scope);
        let _ = self.vaults.store.sign_out(&self.scope);
    }

    fn view(&mut self, touch_id: bool) -> ScreenView {
        let mut view = screen(self.state.clone());
        view.touch_id = touch_id;
        view.quick_unlock = self.quick;
        view.problem = self.problem.clone();
        view.syncing = self.syncing;
        view.query = self.query.clone();
        let Some(session) = self.session.as_mut() else { return view };
        let mut rows: Vec<VaultRow> =
            self.vaults.vaults(session).into_iter().map(|v| VaultRow { id: v.id, name: v.name, status: VaultStatus::Open }).collect();
        rows.sort_by_key(|row| row.name.to_lowercase());
        if !self.selected.as_ref().is_some_and(|selected| rows.iter().any(|row| &row.id == selected) || self.outcomes.contains_key(selected)) {
            self.selected = rows.first().map(|row| row.id.clone());
        }
        let mut items = match (&self.selected, self.query.trim()) {
            (_, query) if !query.is_empty() => self.vaults.search(session, query),
            (Some(vault), _) => self.vaults.items(session, vault),
            (None, _) => Vec::new(),
        };
        items.sort_by_key(|listed| listed.title.to_lowercase());
        rows.extend(self.outcomes.iter().map(|(id, outcome)| self.row(id, outcome)));
        view.vaults = rows;
        view.selected = self.selected.clone();
        view.items = items.into_iter().map(|l| ItemRow { vault: l.vault, id: l.item, title: l.title, detail: l.detail }).collect();
        view.item = self.item.clone();
        view
    }
}

struct Core {
    shared: Arc<Shared>,
    inbox: Sender<Input>,
    listener: Option<Box<dyn Listener>>,
    config: Config,
    desktop: Arc<Desktop>,
    store: Option<PathBuf>,
    clock: Arc<dyn Clock>,
    phase: Phase,
    current: Option<String>,
    unavailable: Option<String>,
    spaces: BTreeMap<String, Space>,
    notify: bool,
}

pub fn spawn(config: Config, inbox: Sender<Input>, rx: Receiver<Input>, shared: Arc<Shared>) {
    let _ = std::thread::Builder::new().name("vault-engine".into()).spawn(move || {
        let mut core = Core::new(config, inbox, shared);
        core.boot();
        core.publish();
        core.run(&rx);
    });
}

fn store_path(data_dir: &str, origin: &str) -> Option<PathBuf> {
    if data_dir.is_empty() {
        return None;
    }
    let host: String = origin
        .split("://")
        .nth(1)
        .unwrap_or(origin)
        .split('/')
        .next()
        .unwrap_or_default()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' { c } else { '_' })
        .collect();
    Some(PathBuf::from(data_dir).join(format!("vault-{host}.sqlite")))
}

impl Core {
    fn new(config: Config, inbox: Sender<Input>, shared: Arc<Shared>) -> Core {
        let desktop = config.origin.as_deref().map_or_else(Desktop::load, Desktop::for_origin);
        let store = store_path(&config.data_dir, desktop.api().origin());
        Core {
            shared,
            inbox,
            listener: None,
            config,
            desktop,
            store,
            clock: Arc::new(MonotonicClock::default()),
            phase: Phase::Starting,
            current: None,
            unavailable: None,
            spaces: BTreeMap::new(),
            notify: false,
        }
    }

    fn run(&mut self, rx: &Receiver<Input>) {
        loop {
            match rx.recv_timeout(Duration::from_secs(1)) {
                Ok(Input::Quit) | Err(RecvTimeoutError::Disconnected) => break,
                Ok(input) => self.handle(input),
                Err(RecvTimeoutError::Timeout) => {}
            }
            self.tick();
            self.publish();
        }
        for space in self.spaces.values_mut() {
            space.lock();
        }
    }

    fn boot(&mut self) {
        if self.desktop.signed_in() {
            self.signed_in();
        } else {
            self.phase = Phase::SignedOut;
        }
    }

    fn signed_in(&mut self) {
        self.phase = Phase::Ready;
        if let Some(workspace) = self.desktop.last_workspace() {
            self.show(&workspace.tenant_id);
        }
    }

    fn binding(&self, tenant: &str) -> Option<String> {
        self.desktop.token(tenant).ok()?;
        self.desktop.sign_in_id(tenant)
    }

    fn show(&mut self, tenant: &str) {
        let Some(workspace) = self.desktop.workspace(tenant) else { return };
        self.desktop.set_last_workspace(tenant);
        self.current = Some(tenant.into());
        self.unavailable = None;
        if self.spaces.contains_key(tenant) {
            return;
        }
        self.publish();
        match self.start(tenant, &workspace.name) {
            Ok(space) => {
                self.spaces.insert(tenant.into(), space);
            }
            Err(reason) => self.unavailable = Some(reason),
        }
    }

    fn start(&self, tenant: &str, name: &str) -> Result<Space, String> {
        let client = Arc::new(AppClient::new(Arc::clone(&self.desktop), tenant, SLUG));
        let person = client.me().map_err(|e| unavailable(&e))?;
        let scope = Scope { workspace: tenant.into(), person };
        let backend: Arc<dyn VaultBackend> = Arc::new(Server::with(Client(Arc::clone(&client))));
        let store = match &self.store {
            Some(path) => Store::open(path).map_err(|e| message(&e.into()))?,
            None => Store::memory(),
        };
        let local = Local::new(self.config.access_group.as_deref(), &format!("unlock your vaults in {name}"));
        let vaults = Vaults::new(scope.clone(), Arc::clone(&backend), store, Device::new(local));
        vaults.device.check_sign_in(&scope, self.binding(tenant).as_deref()).map_err(crypto_message)?;
        let state = match backend.get_profile() {
            Ok(Some(_)) => LockState::Locked,
            Ok(None) => LockState::NoProfile,
            Err(e) => return Err(unavailable(&e)),
        };
        let quick = vaults.device.quick_unlock_enabled(&scope).unwrap_or(false);
        Ok(Space {
            scope,
            client,
            backend,
            vaults,
            session: None,
            state,
            quick,
            problem: None,
            syncing: false,
            outcomes: BTreeMap::new(),
            owners: BTreeMap::new(),
            selected: None,
            query: String::new(),
            item: None,
        })
    }

    fn space(&mut self) -> Option<&mut Space> {
        self.spaces.get_mut(self.current.as_deref()?)
    }

    fn handle(&mut self, input: Input) {
        match input {
            Input::Cmd(command) => self.command(command),
            Input::SignedIn(Ok(())) => self.signed_in(),
            Input::SignedIn(Err(e)) => {
                self.phase = Phase::SignedOut;
                self.say(e);
            }
            Input::Quit => {}
        }
    }

    fn say(&mut self, text: String) {
        self.shared.views().notice = Some(text);
        self.notify = true;
    }

    fn command(&mut self, command: Command) {
        match command {
            Command::Listen(listener) => {
                self.listener = Some(listener);
                self.notify = true;
            }
            Command::SignIn => self.sign_in(),
            Command::SignOut => {
                self.forget_all();
                self.desktop.sign_out();
            }
            Command::Wake => self.wake(),
            Command::Workspace(tenant) => self.show(&tenant),
            Command::Unlock(password) => self.unlock(&password),
            Command::QuickUnlock => self.quick_unlock(),
            Command::SetQuickUnlock(enabled) => {
                let binding = self.current.clone().and_then(|tenant| self.binding(&tenant));
                if let Some(Err(e)) = self.space().map(|space| space.set_quick_unlock(enabled, binding.as_deref())) {
                    self.say(e);
                }
            }
            Command::Lock => {
                for space in self.spaces.values_mut() {
                    space.lock();
                }
            }
            Command::SelectVault(vault) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.selected = Some(vault);
                    space.item = None;
                }
            }
            Command::Search(query) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.query = query;
                }
            }
            Command::OpenItem(vault, item) => {
                if let Some(space) = self.space() {
                    space.touch();
                    space.open_item(vault, item, false);
                }
            }
            Command::Reveal(shown) => {
                if let Some(space) = self.space()
                    && let Some(item) = space.item.take()
                {
                    space.touch();
                    space.open_item(item.vault, item.id, shown);
                }
            }
            Command::Copy(vault, item, field) => match self.space().map(|space| space.copy(&vault, &item, field)) {
                Some(Ok(value)) => {
                    if let Some(listener) = &self.listener {
                        listener.clipboard(value.to_string());
                    }
                }
                Some(Err(e)) => self.say(e),
                None => {}
            },
            Command::Confirm(vault) => {
                if let Some(Err(e)) = self.space().map(|space| space.confirm(&vault)) {
                    self.say(e);
                }
            }
        }
    }

    fn sign_in(&mut self) {
        if self.phase == Phase::SigningIn {
            return;
        }
        self.phase = Phase::SigningIn;
        let (desktop, inbox) = (Arc::clone(&self.desktop), self.inbox.clone());
        let _ = std::thread::Builder::new().name("vault-sign-in".into()).spawn(move || {
            let _ = inbox.send(Input::SignedIn(desktop.sign_in().map_err(|e| e.to_string())));
        });
    }

    fn forget_all(&mut self) {
        for space in self.spaces.values_mut() {
            space.forget();
        }
        self.spaces.clear();
        self.current = None;
        self.unavailable = None;
        self.phase = Phase::SignedOut;
    }

    fn wake(&mut self) {
        self.desktop.reload();
        match (self.phase, self.desktop.signed_in()) {
            (Phase::Ready, false) => self.forget_all(),
            (Phase::SignedOut, true) => self.signed_in(),
            _ => {}
        }
    }

    fn begin(&mut self) -> Option<(String, Option<String>)> {
        let tenant = self.current.clone()?;
        let binding = self.binding(&tenant);
        let space = self.spaces.get_mut(&tenant)?;
        if space.session.is_some() || space.state != LockState::Locked {
            return None;
        }
        space.state = LockState::Unlocking;
        space.problem = None;
        self.publish();
        Some((tenant, binding))
    }

    fn unlock(&mut self, password: &str) {
        let Some((tenant, binding)) = self.begin() else { return };
        let clock = Arc::clone(&self.clock);
        let Some(space) = self.spaces.get_mut(&tenant) else { return };
        match space.unlock(password, binding.as_deref(), clock) {
            Ok(session) => self.opened(&tenant, session),
            Err(problem) => {
                space.state = LockState::Locked;
                space.problem = Some(problem);
            }
        }
    }

    fn quick_unlock(&mut self) {
        let Some((tenant, binding)) = self.begin() else { return };
        let clock = Arc::clone(&self.clock);
        let Some(space) = self.spaces.get_mut(&tenant) else { return };
        match space.quick_unlock(binding.as_deref(), clock) {
            Ok(session) => self.opened(&tenant, session),
            Err(problem) => {
                space.state = LockState::Locked;
                space.problem = problem;
            }
        }
    }

    fn opened(&mut self, tenant: &str, session: Session) {
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        space.session = Some(session);
        space.state = LockState::Unlocked;
        space.cached();
        space.syncing = true;
        self.publish();
        let Some(space) = self.spaces.get_mut(tenant) else { return };
        let synced = space.sync();
        space.syncing = false;
        if let Err(e) = synced {
            self.say(format!("{e} Showing the copy on this Mac."));
        }
    }

    fn tick(&mut self) {
        for space in self.spaces.values_mut() {
            if space.session.as_mut().is_some_and(Session::locked) {
                space.lock();
            }
        }
    }

    fn account(&self) -> AccountView {
        let ready = self.phase == Phase::Ready;
        AccountView {
            phase: self.phase,
            person: ready.then(|| self.desktop.person().display().to_string()),
            workspaces: if ready {
                self.desktop.workspaces().into_iter().map(|w| WorkspaceView { id: w.tenant_id, name: w.name }).collect()
            } else {
                Vec::new()
            },
            current: self.current.clone(),
        }
    }

    fn screen(&mut self) -> ScreenView {
        let touch_id = self.config.access_group.is_some();
        if let Some(reason) = &self.unavailable {
            return screen(LockState::Unavailable { reason: reason.clone() });
        }
        match self.space() {
            Some(space) => space.view(touch_id),
            None => screen(LockState::Loading),
        }
    }

    fn publish(&mut self) {
        let account = self.account();
        let screen = self.screen();
        let changed = {
            let mut views = self.shared.views();
            let changed = views.account != account || views.screen != screen;
            views.account = account;
            views.screen = screen;
            changed
        };
        if (changed || self.notify)
            && let Some(listener) = &self.listener
        {
            self.notify = false;
            listener.changed();
        }
    }
}
