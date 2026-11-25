use zeroize::Zeroize;

use crate::backend::VaultRecord;
use crate::bridge::PasskeyIdentity;
use crate::crypto::Error;
use crate::device::{DeviceStore, Scope};
use crate::fill::{Browse, Failure};
use crate::item::{Contents, Kind, Passkey};
use crate::matching::{self, ServiceKind};
use crate::outbox::{Entry, Outbox};
use crate::session::Session;
use crate::vaults::{VaultError, Vaults, editable};
use crate::webauthn::{self, Assertion, Problem, Request};

pub struct Pending {
    pub entry: Entry,
    pub contents: Contents,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub record: String,
    pub credential_id: Vec<u8>,
    pub title: String,
    pub user_name: String,
    pub vault_name: String,
    pub pending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetVault {
    pub id: String,
    pub name: String,
    pub personal: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetLogin {
    pub vault: String,
    pub item: String,
    pub title: String,
    pub username: String,
    pub has_passkey: bool,
}

pub struct Create {
    pub vault: String,
    pub login: Option<String>,
    pub rp_id: String,
    pub user_name: String,
    pub user_handle: Vec<u8>,
    pub client_data_hash: Vec<u8>,
    pub algorithms: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Created {
    pub record: String,
    pub credential_id: Vec<u8>,
    pub attestation_object: Vec<u8>,
}

pub fn personal(vault: &VaultRecord, me: &str) -> bool {
    vault.kind == "personal" && vault.owner == me
}

pub fn problem(problem: Problem) -> Failure {
    Failure::Refused(match problem {
        Problem::Unsupported => "This site asks for a kind of passkey Vault doesn't support".into(),
        Problem::Malformed => "This passkey request is not one Vault can answer".into(),
        Problem::Crypto(e) => crate::core::crypto_message(e),
    })
}

pub fn wipe(passkey: &mut Option<Passkey>) {
    if let Some(passkey) = passkey.as_mut() {
        passkey.private_key.zeroize();
    }
}

pub fn open_pending<S: DeviceStore>(outbox: &Outbox, scope: &Scope, vaults: &Vaults<S>, session: &mut Session) -> Vec<Pending> {
    outbox
        .entries(scope)
        .into_iter()
        .filter(|entry| vaults.open.contains_key(&entry.vault))
        .filter_map(|entry| {
            let contents = entry.open(session.vault(&entry.vault_key, entry.key_version).ok()?).ok()?;
            Some(Pending { entry, contents })
        })
        .collect()
}

pub fn new_login(rp_id: &str, user_name: &str, passkey: Passkey) -> Contents {
    Contents {
        title: rp_id.into(),
        kind: Kind::Login,
        username: user_name.into(),
        url: format!("https://{rp_id}"),
        passkey: Some(passkey),
        ..crate::core::blank()
    }
}

impl<S: DeviceStore> Browse<S> {
    pub fn load_outbox(&mut self, outbox: Outbox) {
        if self.session.touch().is_ok() {
            self.pending = open_pending(&outbox, &self.vaults.scope, &self.vaults, &mut self.session);
        }
        self.outbox = Some(outbox);
    }

    fn known(&mut self, rp_id: &str) -> Vec<(Row, Passkey)> {
        let workspace = self.workspace.clone();
        let names: std::collections::BTreeMap<String, String> =
            self.vaults.open.iter().map(|(id, opened)| (id.clone(), opened.name.clone())).collect();
        let row = |record: String, vault: &str, title: &str, passkey: &Passkey, pending: bool| {
            Some((
                Row {
                    record,
                    credential_id: webauthn::decode(&passkey.credential_id)?,
                    title: title.into(),
                    user_name: passkey.user_name.clone(),
                    vault_name: names.get(vault).cloned().unwrap_or_default(),
                    pending,
                },
                passkey.clone(),
            ))
        };
        let mut out: Vec<(Row, Passkey)> = self
            .vaults
            .logins(&mut self.session)
            .into_iter()
            .filter_map(|(listed, c)| {
                let passkey = c.passkey.as_ref().filter(|p| p.rp_id == rp_id)?;
                row(matching::record(&workspace, &listed.vault, &listed.item), &listed.vault, &listed.title, passkey, false)
            })
            .collect();
        for pending in &self.pending {
            let Some(passkey) = pending.contents.passkey.as_ref().filter(|p| p.rp_id == rp_id) else { continue };
            if let Some(found) = row(pending.entry.record(), &pending.entry.vault, &pending.contents.title, passkey, true)
                && !out.iter().any(|(known, _)| known.credential_id == found.0.credential_id)
            {
                out.push(found);
            }
        }
        out.sort_by_key(|(row, _)| (row.user_name.to_lowercase(), row.title.to_lowercase(), row.record.clone()));
        out
    }

    pub fn passkeys(&mut self, rp_id: &str, allowed: &[Vec<u8>]) -> Vec<Row> {
        if self.session.touch().is_err() {
            self.close();
            return Vec::new();
        }
        self.known(rp_id)
            .into_iter()
            .map(|(row, mut passkey)| {
                passkey.private_key.zeroize();
                row
            })
            .filter(|row| allowed.is_empty() || allowed.contains(&row.credential_id))
            .collect()
    }

    pub fn excluded(&mut self, rp_id: &str, excluded: &[Vec<u8>]) -> bool {
        !excluded.is_empty() && self.passkeys(rp_id, excluded).into_iter().next().is_some()
    }

    pub fn sign(&mut self, rp_id: &str, credential_id: &[u8], client_data_hash: &[u8]) -> Result<Assertion, Failure> {
        let signed = if self.session.touch().is_err() {
            Err(Failure::Refused(crate::core::crypto_message(Error::Locked)))
        } else {
            let mut found = self.known(rp_id);
            let signed = match found.iter().find(|(row, _)| row.credential_id == credential_id) {
                Some((_, passkey)) => webauthn::sign(passkey, rp_id, client_data_hash).map_err(problem),
                None => Err(Failure::Refused("This passkey is no longer in Vault".into())),
            };
            for (_, passkey) in &mut found {
                passkey.private_key.zeroize();
            }
            signed
        };
        self.close();
        signed
    }

    pub fn targets(&mut self, rp_id: &str) -> (Vec<TargetVault>, Vec<TargetLogin>) {
        if self.session.touch().is_err() {
            self.close();
            return (Vec::new(), Vec::new());
        }
        let me = self.vaults.scope.person.clone();
        let mut vaults: Vec<TargetVault> = self
            .vaults
            .open
            .iter()
            .filter(|(_, opened)| editable(&opened.held.vault, &me))
            .map(|(id, opened)| TargetVault { id: id.clone(), name: opened.name.clone(), personal: personal(&opened.held.vault, &me) })
            .collect();
        vaults.sort_by_key(|v| (!v.personal, v.name.to_lowercase(), v.id.clone()));
        let writable: Vec<String> = vaults.iter().map(|v| v.id.clone()).collect();
        let page = matching::service(ServiceKind::Domain, rp_id);
        let mut logins: Vec<TargetLogin> = self
            .vaults
            .logins(&mut self.session)
            .into_iter()
            .filter(|(listed, c)| writable.contains(&listed.vault) && page.as_ref().is_some_and(|page| matching::fits(c, std::slice::from_ref(page))))
            .map(|(listed, c)| TargetLogin {
                vault: listed.vault,
                item: listed.item,
                title: listed.title,
                username: c.username.clone(),
                has_passkey: c.passkey.is_some(),
            })
            .collect();
        logins.sort_by_key(|l| (l.title.to_lowercase(), l.username.to_lowercase(), l.item.clone()));
        (vaults, logins)
    }

    pub fn create(&mut self, request: &Create, now: u64) -> Result<Created, Failure> {
        let created = match self.outbox.clone() {
            Some(outbox) => create(&mut self.vaults, &mut self.session, &outbox, request, now),
            None => Err(Failure::Refused("Vault for Mac isn't set up for AutoFill on this Mac".into())),
        };
        self.close();
        created
    }
}

pub fn create<S: DeviceStore>(
    vaults: &mut Vaults<S>,
    session: &mut Session,
    outbox: &Outbox,
    request: &Create,
    now: u64,
) -> Result<Created, Failure> {
    session.touch().map_err(|e| Failure::Refused(crate::core::crypto_message(e)))?;
    let me = vaults.scope.person.clone();
    let opened = vaults.open.get(&request.vault).ok_or_else(|| Failure::Refused("This vault is no longer here".into()))?;
    if !editable(&opened.held.vault, &me) {
        return Err(Failure::Refused(format!("You can view {} but not add passkeys to it", opened.name)));
    }
    let (key_id, key_version) = (opened.held.vault.key_id.clone(), opened.held.vault.key_version);
    let base = match &request.login {
        Some(item) => match vaults.item(session, &request.vault, item) {
            Some((_, Some(contents))) if contents.kind == Kind::Login => Some(contents),
            _ => return Err(Failure::Refused("This login is no longer here".into())),
        },
        None => None,
    };
    let registration = webauthn::register(
        &Request {
            rp_id: &request.rp_id,
            user_name: &request.user_name,
            user_handle: &request.user_handle,
            client_data_hash: &request.client_data_hash,
            algorithms: &request.algorithms,
        },
        now.saturating_mul(1000),
    )
    .map_err(problem)?;
    let mut contents = match base {
        Some(mut login) => {
            wipe(&mut login.passkey);
            login.passkey = Some(registration.passkey);
            login
        }
        None => new_login(&request.rp_id, &request.user_name, registration.passkey),
    };
    let sealed = session
        .vault(&key_id, key_version)
        .and_then(|key| Entry::seal(&vaults.scope, &request.vault, request.login.clone(), key, &contents, now.saturating_mul(1000)));
    crate::fill::wipe(&mut contents);
    let entry = sealed.map_err(|e| Failure::Refused(crate::core::crypto_message(e)))?;
    outbox.put(&entry).map_err(|_| Failure::Refused("Vault could not save the passkey on this Mac".into()))?;
    Ok(Created { record: entry.record(), credential_id: registration.credential_id, attestation_object: registration.attestation_object })
}

pub struct Unsynced {
    pub id: String,
    pub site: String,
    pub user_name: String,
    pub vault: String,
    pub problem: Option<String>,
    pub identity: Option<PasskeyIdentity>,
}

pub fn identity(record: String, passkey: &Passkey) -> Option<PasskeyIdentity> {
    Some(PasskeyIdentity {
        rp_id: passkey.rp_id.clone(),
        user_name: passkey.user_name.clone(),
        credential_id: webauthn::decode(&passkey.credential_id)?,
        user_handle: webauthn::decode(&passkey.user_handle)?,
        record,
    })
}

pub fn identities<'a>(workspace: &str, logins: impl IntoIterator<Item = (&'a str, &'a str, &'a Contents)>) -> Vec<PasskeyIdentity> {
    logins
        .into_iter()
        .filter(|(_, _, c)| c.kind == Kind::Login)
        .filter_map(|(vault, item, c)| identity(matching::record(workspace, vault, item), c.passkey.as_ref()?))
        .collect()
}

fn stored<S: DeviceStore>(vaults: &mut Vaults<S>, session: &mut Session, vault: &str, credential_id: &str) -> bool {
    vaults.logins(session).iter().any(|(listed, c)| listed.vault == vault && c.passkey.as_ref().is_some_and(|p| p.credential_id == credential_id))
}

fn save<S: DeviceStore>(vaults: &mut Vaults<S>, session: &mut Session, entry: &Entry, contents: &Contents) -> Result<(), VaultError> {
    vaults.writable(&entry.vault)?;
    let passkey = contents.passkey.clone();
    match &entry.item {
        Some(item) => match vaults.edit(session, &entry.vault, item, |c| c.passkey = passkey) {
            Err(VaultError::NotFound | VaultError::ReadOnly) => vaults.create(session, &entry.vault, contents.clone()).map(|_| ()),
            saved => saved.map(|_| ()),
        },
        None => vaults.create(session, &entry.vault, contents.clone()).map(|_| ()),
    }
}

pub fn upload<S: DeviceStore>(vaults: &mut Vaults<S>, session: &mut Session, entry: &Entry, contents: &Contents) -> Result<(), VaultError> {
    let credential_id = contents.passkey.as_ref().map(|p| p.credential_id.clone()).unwrap_or_default();
    if stored(vaults, session, &entry.vault, &credential_id) {
        return Ok(());
    }
    match save(vaults, session, entry, contents) {
        Err(VaultError::Conflict) if !stored(vaults, session, &entry.vault, &credential_id) => save(vaults, session, entry, contents),
        saved => saved,
    }
}

pub fn sync_outbox<S: DeviceStore>(outbox: &Outbox, vaults: &mut Vaults<S>, session: &mut Session, send: bool) -> (bool, Vec<Unsynced>) {
    let names: std::collections::BTreeMap<String, String> = vaults.open.iter().map(|(id, opened)| (id.clone(), opened.name.clone())).collect();
    let mut uploaded = false;
    let mut left = Vec::new();
    for entry in outbox.entries(&vaults.scope) {
        let vault = names.get(&entry.vault).cloned().unwrap_or_default();
        let opened = session.vault(&entry.vault_key, entry.key_version).ok().and_then(|key| entry.open(key).ok());
        let Some(mut contents) = opened else {
            left.push(Unsynced {
                id: entry.id.clone(),
                site: String::new(),
                user_name: String::new(),
                vault,
                problem: Some("Vault can't open this passkey: you no longer have access to the vault it was saved to".into()),
                identity: None,
            });
            continue;
        };
        match send.then(|| upload(vaults, session, &entry, &contents)) {
            Some(Ok(())) if outbox.remove(&entry.id).is_ok() => uploaded = true,
            outcome => {
                let passkey = contents.passkey.as_ref();
                left.push(Unsynced {
                    id: entry.id.clone(),
                    site: passkey.map(|p| p.rp_id.clone()).unwrap_or_default(),
                    user_name: passkey.map(|p| p.user_name.clone()).unwrap_or_default(),
                    vault,
                    problem: outcome.and_then(Result::err).map(|e| crate::core::message(&e)),
                    identity: passkey.and_then(|p| identity(entry.record(), p)),
                });
            }
        }
        crate::fill::wipe(&mut contents);
    }
    (uploaded, left)
}

pub fn save_elsewhere<S: DeviceStore>(
    outbox: &Outbox,
    vaults: &mut Vaults<S>,
    session: &mut Session,
    id: &str,
    vault: &str,
) -> Result<(), VaultError> {
    let entry = outbox.find(&vaults.scope, id).ok_or(VaultError::NotFound)?;
    let mut contents = entry.open(session.vault(&entry.vault_key, entry.key_version)?)?;
    let moved = Entry { vault: vault.into(), item: None, ..entry.clone() };
    let saved = upload(vaults, session, &moved, &contents);
    crate::fill::wipe(&mut contents);
    saved?;
    outbox.remove(id).map_err(|e| VaultError::Store(e.to_string()))
}
