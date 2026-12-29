//! The platform's side of a turn (apps/workspace-portal/src/app/api/openbuild/turns): each message the person
//! sends starts or continues the session of their chat (ADR 0133) and claims that turn for this
//! computer, which then holds its session key and model token until the turn ends. Heartbeats
//! keep the claim and ask whether the person may still build; a lost claim fails the turn.

use openbase_desktop::i18n::t;
use openbase_desktop::{ApiError, Desktop};
use serde::Deserialize;
use serde_json::json;

use crate::bundles::Remote;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub session: TurnSession,
    /// What the chat works on by now.
    pub bundle: Remote,
    pub tenant: TurnTenant,
    pub turn: TurnId,
    pub session_key: String,
    pub model_token: String,
    pub platform_url: Option<String>,
}

impl Turn {
    /// The repositories the turn reaches: those of every part of its chat.
    pub fn repos(&self) -> Vec<&str> {
        self.bundle.parts.iter().map(|p| p.slug.as_str()).collect()
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnSession {
    pub model: String,
    /// The model for OpenCode's side tasks; the platform decides whether that is the session's own.
    pub small_model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TurnTenant {
    pub slug: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TurnId {
    pub id: String,
    pub generation: u64,
}

/// Why a chat of the workspace could not go on, in the person's language.
pub fn refusal(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden | ApiError::NotFound => t(
            "You may not build in this workspace. Admins decide who builds, under Admin → Builder keys.",
            "Nie możesz budować w tej przestrzeni roboczej. O tym, kto buduje, decydują administratorzy w Administracja → Klucze buildera.",
            "Du darfst in diesem Workspace nicht bauen. Wer bauen darf, legen Admins unter Admin → Builder-Keys fest.",
            "Du kan ikke bygge i dette arbeidsområdet. Administratorer bestemmer hvem som bygger, under Admin → Byggenøkler.",
        )
        .to_string(),
        ApiError::Status(409, _) => t(
            "Your previous message in this chat is still being worked on. Try again in a moment.",
            "Twoja poprzednia wiadomość na tym czacie jest jeszcze przetwarzana. Spróbuj ponownie za chwilę.",
            "Deine vorige Nachricht in diesem Chat wird noch bearbeitet. Versuch es gleich noch einmal.",
            "Den forrige meldingen din i denne chatten behandles fortsatt. Prøv igjen om et øyeblikk.",
        )
        .to_string(),
        other => other.to_string(),
    }
}

/// Why the person's answer to the agent did not count.
pub fn question_refusal(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden => t(
            "You may no longer change one of these.",
            "Nie możesz już zmieniać jednej z tych rzeczy.",
            "Eines davon darfst du nicht mehr ändern.",
            "Du kan ikke lenger endre en av disse.",
        )
        .to_string(),
        ApiError::NotFound | ApiError::Status(409, _) => t(
            "The agent is no longer waiting for this answer.",
            "Agent nie czeka już na tę odpowiedź.",
            "Der Agent wartet nicht mehr auf diese Antwort.",
            "Agenten venter ikke lenger på dette svaret.",
        )
        .to_string(),
        other => other.to_string(),
    }
}

/// `chat` is OpenCode's id of it, whichever folder of the workspace it runs in.
pub fn start(desktop: &Desktop, tenant: &str, text: &str, client_id: &str, chat: &str) -> Result<Turn, ApiError> {
    let body = json!({ "text": text, "clientId": client_id, "chat": chat });
    desktop.call(tenant, |api, token| api.call_json("POST", "/api/openbuild/turns", token, &body))
}

/// Keeps the claim; `true` when the turn has to stop (the right to build is gone, the session
/// was stopped).
pub fn heartbeat(desktop: &Desktop, tenant: &str, turn: &Turn) -> Result<bool, ApiError> {
    #[derive(Deserialize)]
    struct Out {
        #[serde(default)]
        cancel: bool,
    }
    let body = json!({ "generation": turn.turn.generation, "events": [] });
    let out: Out =
        desktop.call(tenant, |api, token| api.call_json("POST", &format!("/api/openbuild/turns/{}/heartbeat", turn.turn.id), token, &body))?;
    Ok(out.cancel)
}

pub fn complete(desktop: &Desktop, tenant: &str, turn: &Turn, done: bool, error: Option<&str>) -> Result<(), ApiError> {
    let mut body = json!({ "generation": turn.turn.generation, "status": if done { "done" } else { "failed" }, "events": [] });
    if let Some(e) = error {
        body["error"] = json!(e);
    }
    let _: serde_json::Value =
        desktop.call(tenant, |api, token| api.call_json("POST", &format!("/api/openbuild/turns/{}/complete", turn.turn.id), token, &body))?;
    Ok(())
}

/// A version 4 UUID, for the message's `clientId` (one per message: the platform takes a
/// message once by it).
pub fn uuid() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("system randomness");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// A secret for this run (the proxy's cookie, the placeholder key, OpenCode's password).
pub fn secret() -> String {
    let mut b = [0u8; 24];
    getrandom::fill(&mut b).expect("system randomness");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_turn_reads_as_the_platform_writes_it() {
        let turn: Turn = serde_json::from_value(json!({
            "session": { "id": "s1", "model": "claude-opus-5-6", "smallModel": "claude-haiku-5-5", "isNewApp": true, "locale": "de" },
            "app": null, "tenant": { "slug": "acme" }, "turn": { "id": "t1", "generation": 2, "seq": 1 },
            "bundle": { "id": "78cb0b7e-2bda-464c-afcc-78a9a6786bd4", "name": "Orders", "parts": [
                { "slug": "orders", "name": "Orders", "kind": "app", "live": false, "change": true, "allow": false },
                { "slug": "front", "name": "Front", "kind": "site", "live": true, "change": false, "allow": true }
            ] },
            "sessionKey": "obs_x", "modelToken": "obm_y", "platformUrl": "https://app.openbase.one", "leaseSeconds": 120, "recap": null
        }))
        .unwrap();
        assert_eq!(turn.repos(), ["orders", "front"]);
        assert_eq!(turn.turn.generation, 2);
        assert_eq!(turn.session.model, "claude-opus-5-6");
        assert_eq!(turn.session.small_model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(turn.tenant.slug, "acme");
    }

    #[test]
    fn uuids_are_version_4() {
        let id = uuid();
        assert_eq!(id.len(), 36);
        assert_eq!(&id[14..15], "4");
        assert!(matches!(&id[19..20], "8" | "9" | "a" | "b"));
        assert_ne!(uuid(), id);
    }
}
