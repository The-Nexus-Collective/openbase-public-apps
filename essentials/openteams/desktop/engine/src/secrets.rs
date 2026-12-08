//! The program's secure store, for a system the keyring crate has no store for (Android): the
//! SDK keeps the account in it (`openbase_desktop::secrets`).

use std::sync::Arc;

use openbase_desktop::secrets::{Secrets, StoreUnavailable, keep_in};

/// Whether the host read the entry, which can be absent.
#[derive(uniffi::Record)]
pub struct SecretRead {
    pub value: Option<String>,
    pub available: bool,
}

/// The program's secure store, by key. Calls can come from several engine threads.
#[uniffi::export(callback_interface)]
pub trait SecretStore: Send + Sync {
    /// The value kept under `key` and whether the store could read it.
    fn read(&self, key: String) -> SecretRead;
    /// Keeps `value` under `key`, or removes it (none). False when the store failed.
    fn write(&self, key: String, value: Option<String>) -> bool;
}

/// From now on the account is kept in `store`. Call it once, before creating the engine.
#[uniffi::export]
pub fn use_secret_store(store: Box<dyn SecretStore>) {
    keep_in(Arc::new(Program(store)));
}

struct Program(Box<dyn SecretStore>);

impl Secrets for Program {
    fn read(&self, key: String) -> Result<Option<String>, StoreUnavailable> {
        let read = self.0.read(key);
        if read.available { Ok(read.value) } else { Err(StoreUnavailable) }
    }

    fn write(&self, key: String, value: Option<String>) -> bool {
        self.0.write(key, value)
    }
}
