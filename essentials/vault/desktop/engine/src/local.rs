use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use zeroize::Zeroizing;

use crate::crypto::Error;
use crate::device::{DeviceStore, Scope, Slot};
#[cfg(target_os = "macos")]
use crate::keychain::Keychain;

type Slots = BTreeMap<(String, String, Slot), Zeroizing<Vec<u8>>>;

pub enum Local {
    #[cfg(target_os = "macos")]
    Keychain(Keychain),
    Memory(Mutex<Slots>),
}

impl Local {
    #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
    pub fn new(access_group: Option<&str>, prompt: &str) -> Local {
        #[cfg(target_os = "macos")]
        if let Some(group) = access_group {
            return Local::Keychain(Keychain::new(group, prompt));
        }
        Local::Memory(Mutex::default())
    }
}

fn slots(memory: &Mutex<Slots>) -> MutexGuard<'_, Slots> {
    memory.lock().unwrap_or_else(PoisonError::into_inner)
}

fn key(scope: &Scope, slot: Slot) -> (String, String, Slot) {
    (scope.workspace.clone(), scope.person.clone(), slot)
}

impl DeviceStore for Local {
    fn read(&self, scope: &Scope, slot: Slot) -> Result<Option<Zeroizing<Vec<u8>>>, Error> {
        match self {
            #[cfg(target_os = "macos")]
            Local::Keychain(keychain) => keychain.read(scope, slot),
            Local::Memory(memory) => Ok(slots(memory).get(&key(scope, slot)).cloned()),
        }
    }

    fn write(&self, scope: &Scope, slot: Slot, bytes: &[u8]) -> Result<(), Error> {
        match self {
            #[cfg(target_os = "macos")]
            Local::Keychain(keychain) => keychain.write(scope, slot, bytes),
            Local::Memory(memory) => {
                slots(memory).insert(key(scope, slot), Zeroizing::new(bytes.to_vec()));
                Ok(())
            }
        }
    }

    #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
    fn write_key(&self, scope: &Scope, bytes: &[u8], mac_password: bool) -> Result<(), Error> {
        match self {
            #[cfg(target_os = "macos")]
            Local::Keychain(keychain) => keychain.write_key(scope, bytes, mac_password),
            Local::Memory(_) => self.write(scope, Slot::UnlockKey, bytes),
        }
    }

    fn delete(&self, scope: &Scope, slot: Slot) -> Result<(), Error> {
        match self {
            #[cfg(target_os = "macos")]
            Local::Keychain(keychain) => keychain.delete(scope, slot),
            Local::Memory(memory) => {
                slots(memory).remove(&key(scope, slot));
                Ok(())
            }
        }
    }

    fn delete_workspace(&self, workspace: &str) -> Result<(), Error> {
        match self {
            #[cfg(target_os = "macos")]
            Local::Keychain(keychain) => keychain.delete_workspace(workspace),
            Local::Memory(memory) => {
                slots(memory).retain(|(w, _, _), _| w != workspace);
                Ok(())
            }
        }
    }
}
