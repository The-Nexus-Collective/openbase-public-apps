use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

use crate::session::Session;

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct BrowserPerson {
    pub workspace: String,
    pub origin: String,
    pub person_id: String,
    pub public_key: String,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct BrowserUnlockTarget {
    pub workspace: String,
    pub name: String,
    pub person: BrowserPerson,
    pub binding: String,
    pub quick: bool,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct BrowserIdentity {
    pub workspace: String,
    pub person_id: String,
    pub secret: String,
}

pub(crate) fn identities<'a>(sessions: impl Iterator<Item = &'a mut Session>, people: &[BrowserPerson]) -> Vec<BrowserIdentity> {
    let mut found = Vec::new();
    for session in sessions {
        let Ok(identity) = session.identity() else { continue };
        let asked = people.iter().find(|p| p.person_id == identity.person_id() && p.public_key == identity.public_key());
        if let Some(person) = asked {
            found.push(BrowserIdentity {
                workspace: person.workspace.clone(),
                person_id: identity.person_id().into(),
                secret: URL_SAFE_NO_PAD.encode(identity.secret.as_ref()),
            });
        }
    }
    found
}
