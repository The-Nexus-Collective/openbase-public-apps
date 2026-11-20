use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

use zeroize::Zeroizing;

use crate::core::{self, Command, Input, Shared};

#[derive(Debug, Clone, uniffi::Record)]
pub struct Config {
    pub data_dir: String,
    pub access_group: Option<String>,
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Phase {
    Starting,
    SignedOut,
    SigningIn,
    Ready,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AccountView {
    pub phase: Phase,
    pub person: Option<String>,
    pub workspaces: Vec<WorkspaceView>,
    pub current: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum LockState {
    Loading,
    Unavailable { reason: String },
    NoProfile,
    Locked,
    Unlocking,
    Unlocked,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum VaultStatus {
    Open,
    NeedsVerification { owner: String, fingerprint: String },
    KeyChanged { owner: String, pinned: String, current: String },
    Failed { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultRow {
    pub id: String,
    pub name: String,
    pub status: VaultStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ItemRow {
    pub vault: String,
    pub id: String,
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ItemView {
    pub vault: String,
    pub id: String,
    pub title: String,
    pub username: Option<String>,
    pub has_password: bool,
    pub password: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScreenView {
    pub state: LockState,
    pub touch_id: bool,
    pub quick_unlock: bool,
    pub problem: Option<String>,
    pub syncing: bool,
    pub vaults: Vec<VaultRow>,
    pub selected: Option<String>,
    pub query: String,
    pub items: Vec<ItemRow>,
    pub item: Option<ItemView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Field {
    Username,
    Password,
}

#[uniffi::export(callback_interface)]
pub trait Listener: Send + Sync {
    fn changed(&self);
    fn clipboard(&self, text: String);
}

#[derive(uniffi::Object)]
pub struct Engine {
    tx: Mutex<Sender<Input>>,
    shared: Arc<Shared>,
}

impl Engine {
    fn send(&self, command: Command) {
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Cmd(command));
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.tx.lock().unwrap_or_else(PoisonError::into_inner).send(Input::Quit);
    }
}

#[uniffi::export]
impl Engine {
    #[uniffi::constructor]
    pub fn new(config: Config) -> Arc<Engine> {
        let (tx, rx) = channel();
        let shared = Arc::new(Shared::default());
        core::spawn(config, tx.clone(), rx, Arc::clone(&shared));
        Arc::new(Engine { tx: Mutex::new(tx), shared })
    }

    pub fn listen(&self, listener: Box<dyn Listener>) {
        self.send(Command::Listen(listener));
    }

    pub fn account(&self) -> AccountView {
        self.shared.views().account.clone()
    }

    pub fn screen(&self) -> ScreenView {
        self.shared.views().screen.clone()
    }

    pub fn take_notice(&self) -> Option<String> {
        self.shared.views().notice.take()
    }

    pub fn sign_in(&self) {
        self.send(Command::SignIn);
    }

    pub fn sign_out(&self) {
        self.send(Command::SignOut);
    }

    pub fn wake(&self) {
        self.send(Command::Wake);
    }

    pub fn select_workspace(&self, id: String) {
        self.send(Command::Workspace(id));
    }

    pub fn unlock(&self, password: String) {
        self.send(Command::Unlock(Zeroizing::new(password)));
    }

    pub fn quick_unlock(&self) {
        self.send(Command::QuickUnlock);
    }

    pub fn set_quick_unlock(&self, enabled: bool) {
        self.send(Command::SetQuickUnlock(enabled));
    }

    pub fn lock(&self) {
        self.send(Command::Lock);
    }

    pub fn select_vault(&self, id: String) {
        self.send(Command::SelectVault(id));
    }

    pub fn search(&self, query: String) {
        self.send(Command::Search(query));
    }

    pub fn open_item(&self, vault: String, item: String) {
        self.send(Command::OpenItem(vault, item));
    }

    pub fn reveal(&self, shown: bool) {
        self.send(Command::Reveal(shown));
    }

    pub fn copy(&self, vault: String, item: String, field: Field) {
        self.send(Command::Copy(vault, item, field));
    }

    pub fn confirm_owner(&self, vault: String) {
        self.send(Command::Confirm(vault));
    }
}
