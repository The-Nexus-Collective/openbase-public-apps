use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::data::CFData;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::{CFString, CFStringRef};
use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::passwords::AccessControlOptions;
use security_framework_sys::base::{errSecItemNotFound, errSecSuccess};
use security_framework_sys::item::{
    kSecAttrAccessControl, kSecAttrAccessGroup, kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword, kSecReturnData,
    kSecUseDataProtectionKeychain, kSecValueData,
};
use security_framework_sys::keychain_item::{SecItemAdd, SecItemCopyMatching, SecItemDelete};
use zeroize::Zeroizing;

use crate::crypto::Error;
use crate::device::{DeviceStore, Scope, Slot};

unsafe extern "C" {
    static kSecUseOperationPrompt: CFStringRef;
}

pub struct Keychain {
    access_group: String,
    prompt: String,
}

fn key(constant: CFStringRef) -> CFString {
    unsafe { CFString::wrap_under_get_rule(constant) }
}

fn service(workspace: &str) -> String {
    format!("one.openbase.vault/{workspace}")
}

fn account(scope: &Scope, slot: Slot) -> String {
    let name = match slot {
        Slot::UnlockKey => "unlock-key",
        Slot::Identity => "identity",
        Slot::Trust => "trust",
        Slot::SecurityKey => "security-key",
    };
    format!("{}/{name}", scope.person)
}

fn checked(status: i32) -> Result<(), Error> {
    if status == errSecSuccess || status == errSecItemNotFound { Ok(()) } else { Err(Error::Keychain(status)) }
}

impl Keychain {
    pub fn new(access_group: &str, prompt: &str) -> Keychain {
        Keychain { access_group: access_group.into(), prompt: prompt.into() }
    }

    fn query(&self, workspace: &str, account: Option<String>) -> Vec<(CFString, CFType)> {
        let mut query = vec![
            (key(unsafe { kSecClass }), key(unsafe { kSecClassGenericPassword }).into_CFType()),
            (key(unsafe { kSecAttrService }), CFString::new(&service(workspace)).into_CFType()),
            (key(unsafe { kSecAttrAccessGroup }), CFString::new(&self.access_group).into_CFType()),
            (key(unsafe { kSecUseDataProtectionKeychain }), CFBoolean::true_value().into_CFType()),
        ];
        if let Some(account) = account {
            query.push((key(unsafe { kSecAttrAccount }), CFString::new(&account).into_CFType()));
        }
        query
    }

    fn remove(&self, query: &[(CFString, CFType)]) -> Result<(), Error> {
        checked(unsafe { SecItemDelete(CFDictionary::from_CFType_pairs(query).as_concrete_TypeRef()) })
    }
}

impl DeviceStore for Keychain {
    fn read(&self, scope: &Scope, slot: Slot) -> Result<Option<Zeroizing<Vec<u8>>>, Error> {
        let mut query = self.query(&scope.workspace, Some(account(scope, slot)));
        query.push((key(unsafe { kSecReturnData }), CFBoolean::true_value().into_CFType()));
        if slot == Slot::UnlockKey {
            query.push((key(unsafe { kSecUseOperationPrompt }), CFString::new(&self.prompt).into_CFType()));
        }
        let mut result = std::ptr::null();
        let status = unsafe { SecItemCopyMatching(CFDictionary::from_CFType_pairs(&query).as_concrete_TypeRef(), &mut result) };
        if status == errSecItemNotFound {
            return Ok(None);
        }
        checked(status)?;
        let data = unsafe { CFType::wrap_under_create_rule(result) }.downcast_into::<CFData>().ok_or(Error::Keychain(status))?;
        Ok(Some(Zeroizing::new(data.bytes().to_vec())))
    }

    fn write(&self, scope: &Scope, slot: Slot, bytes: &[u8]) -> Result<(), Error> {
        if slot == Slot::UnlockKey {
            return self.write_key(scope, bytes, false);
        }
        self.add(scope, slot, bytes, AccessControlOptions::empty())
    }

    fn write_key(&self, scope: &Scope, bytes: &[u8], mac_password: bool) -> Result<(), Error> {
        let mut either = AccessControlOptions::WATCH | AccessControlOptions::OR;
        if mac_password {
            either |= AccessControlOptions::DEVICE_PASSCODE;
        }
        self.add(scope, Slot::UnlockKey, bytes, either | AccessControlOptions::BIOMETRY_CURRENT_SET)
            .or_else(|_| self.add(scope, Slot::UnlockKey, bytes, either))
    }

    fn delete(&self, scope: &Scope, slot: Slot) -> Result<(), Error> {
        self.remove(&self.query(&scope.workspace, Some(account(scope, slot))))
    }

    fn delete_workspace(&self, workspace: &str) -> Result<(), Error> {
        self.remove(&self.query(workspace, None))
    }
}

impl Keychain {
    fn add(&self, scope: &Scope, slot: Slot, bytes: &[u8], flags: AccessControlOptions) -> Result<(), Error> {
        let query = self.query(&scope.workspace, Some(account(scope, slot)));
        self.remove(&query)?;
        let access = SecAccessControl::create_with_protection(Some(ProtectionMode::AccessibleWhenUnlockedThisDeviceOnly), flags.bits())
            .map_err(|error| Error::Keychain(error.code()))?;
        let mut item = query;
        item.push((key(unsafe { kSecAttrAccessControl }), access.into_CFType()));
        item.push((key(unsafe { kSecValueData }), CFData::from_buffer(bytes).into_CFType()));
        let status = unsafe { SecItemAdd(CFDictionary::from_CFType_pairs(&item).as_concrete_TypeRef(), std::ptr::null_mut()) };
        if status == errSecSuccess { Ok(()) } else { Err(Error::Keychain(status)) }
    }
}
