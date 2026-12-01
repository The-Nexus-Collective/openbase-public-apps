//! The account on a system the keyring crate has no store for (Android, where it would only keep
//! it in memory and every start would be signed out): the program keeps it in the system's own
//! store, encrypted with a key that never leaves the device, and the desktop SDK reads and writes
//! it through the keyring crate as on every other system.

use std::any::Any;
use std::sync::Arc;

use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi};

/// The program's secure store, by key. Called on the engine's thread.
#[uniffi::export(callback_interface)]
pub trait SecretStore: Send + Sync {
    /// The value kept under `key`, none when there is none.
    fn read(&self, key: String) -> Option<String>;
    /// Keeps `value` under `key`, or removes it (none). False when the store failed.
    fn write(&self, key: String, value: Option<String>) -> bool;
}

/// From now on the account is kept in `store`. Call it once, before creating the engine.
#[uniffi::export]
pub fn use_secret_store(store: Box<dyn SecretStore>) {
    keyring::set_default_credential_builder(Box::new(Builder(Arc::from(store))));
}

struct Builder(Arc<dyn SecretStore>);

impl CredentialBuilderApi for Builder {
    fn build(&self, _target: Option<&str>, service: &str, user: &str) -> keyring::Result<Box<Credential>> {
        Ok(Box::new(Entry { store: Arc::clone(&self.0), key: format!("{service}/{user}") }))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct Entry {
    store: Arc<dyn SecretStore>,
    key: String,
}

impl Entry {
    fn write(&self, value: Option<String>) -> keyring::Result<()> {
        if self.store.write(self.key.clone(), value) { Ok(()) } else { Err(keyring::Error::PlatformFailure("the secure store refused it".into())) }
    }
}

impl CredentialApi for Entry {
    fn set_secret(&self, secret: &[u8]) -> keyring::Result<()> {
        let text = String::from_utf8(secret.to_vec()).map_err(|e| keyring::Error::BadEncoding(e.into_bytes()))?;
        self.write(Some(text))
    }

    fn get_secret(&self) -> keyring::Result<Vec<u8>> {
        self.store.read(self.key.clone()).map(String::into_bytes).ok_or(keyring::Error::NoEntry)
    }

    fn delete_credential(&self) -> keyring::Result<()> {
        if self.store.read(self.key.clone()).is_none() {
            return Err(keyring::Error::NoEntry);
        }
        self.write(None)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Default)]
    struct Memory(Mutex<HashMap<String, String>>);

    impl SecretStore for Memory {
        fn read(&self, key: String) -> Option<String> {
            self.0.lock().unwrap().get(&key).cloned()
        }

        fn write(&self, key: String, value: Option<String>) -> bool {
            let mut map = self.0.lock().unwrap();
            match value {
                Some(v) => map.insert(key, v),
                None => map.remove(&key),
            };
            true
        }
    }

    #[test]
    fn an_entry_keeps_what_it_was_given_until_it_is_deleted() {
        let builder = Builder(Arc::new(Memory::default()));
        let entry = builder.build(None, "one.openbase.desktop", "https://app.openbase.one").unwrap();
        assert!(matches!(entry.get_password(), Err(keyring::Error::NoEntry)));
        entry.set_password("{\"tokens\":{}}").unwrap();
        let again = builder.build(None, "one.openbase.desktop", "https://app.openbase.one").unwrap();
        assert_eq!(again.get_password().unwrap(), "{\"tokens\":{}}");
        again.delete_credential().unwrap();
        assert!(matches!(entry.get_password(), Err(keyring::Error::NoEntry)));
        assert!(matches!(entry.delete_credential(), Err(keyring::Error::NoEntry)));
    }
}
