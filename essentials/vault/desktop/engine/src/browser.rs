use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

use crate::session::Session;

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct BrowserPerson {
    pub person_id: String,
    pub public_key: String,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct BrowserIdentity {
    pub person_id: String,
    pub secret: String,
}

pub(crate) fn identities<'a>(sessions: impl Iterator<Item = &'a mut Session>, people: &[BrowserPerson]) -> Vec<BrowserIdentity> {
    let mut found = Vec::new();
    for session in sessions {
        let Ok(identity) = session.identity() else { continue };
        let asked = people.iter().any(|p| p.person_id == identity.person_id() && p.public_key == identity.public_key());
        if asked && !found.iter().any(|f: &BrowserIdentity| f.person_id == identity.person_id()) {
            found.push(BrowserIdentity { person_id: identity.person_id().into(), secret: URL_SAFE_NO_PAD.encode(identity.secret.as_ref()) });
        }
    }
    found
}
