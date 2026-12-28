//! The platform's side of a turn (apps/workspace-portal/src/app/api/openbuild/turns): each message the person
//! sends starts or continues their build session of the app and claims that turn for this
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
    /// The one app or website the turn is about; none in a turn of a bundle.
    pub app: Option<TurnApp>,
    pub bundle: Option<Remote>,
    pub tenant: TurnTenant,
    pub turn: TurnId,
    pub session_key: String,
    pub model_token: String,
    pub platform_url: Option<String>,
}

impl Turn {
    /// The repositories the turn reaches: its own, or those of every part of its bundle.
    pub fn repos(&self) -> Vec<&str> {
        let parts = self.bundle.iter().flat_map(|b| b.parts.iter().map(|p| p.slug.as_str()));
        self.app.iter().map(|a| a.slug.as_str()).chain(parts).collect()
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
pub struct TurnApp {
    pub slug: String,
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

/// Why no turn started, in the person's language.
pub fn refusal(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden => t(
            "You may not build this app in this workspace. Admins decide who builds, under Admin → Builder keys.",
            "Nie możesz budować tej aplikacji w tej przestrzeni roboczej. O tym, kto buduje, decydują administratorzy w Administracja → Klucze buildera.",
            "Du darfst diese App in diesem Workspace nicht bauen. Wer bauen darf, legen Admins unter Admin → Builder-Keys fest.",
            "Du kan ikke bygge denne appen i dette arbeidsområdet. Administratorer bestemmer hvem som bygger, under Admin → Byggenøkler.",
        )
        .to_string(),
        ApiError::NotFound => t(
            "This app is not in this workspace (anymore).",
            "Tej aplikacji nie ma (już) w tej przestrzeni roboczej.",
            "Diese App gibt es in diesem Workspace nicht (mehr).",
            "Denne appen finnes ikke (lenger) i dette arbeidsområdet.",
        )
        .to_string(),
        // The platform's reasons (apps/workspace-portal/src/lib/openbuild/errors.ts).
        ApiError::Status(409, msg) if msg.starts_with("This app was installed from the App Store") => t(
            "This app comes from the App Store. To change it, make your own copy first: open it in OpenBase.one and choose Customize on its store page.",
            "Ta aplikacja pochodzi z App Store. Aby ją zmienić, najpierw utwórz własną kopię: otwórz ją w OpenBase.one i wybierz Dostosuj na jej stronie w sklepie.",
            "Diese App kommt aus dem App Store. Um sie zu ändern, erstelle zuerst eine eigene Kopie: Öffne sie in OpenBase.one und wähle auf ihrer Store-Seite Anpassen.",
            "Denne appen kommer fra App Store. For å endre den må du først lage din egen kopi: åpne den i OpenBase.one og velg Tilpass på butikksiden.",
        )
        .to_string(),
        ApiError::Status(409, msg) if msg.starts_with("This session is being worked on elsewhere") || msg.starts_with("This claim") => t(
            "Your previous message on this app is still being worked on, here or on another computer. Try again in a moment.",
            "Twoja poprzednia wiadomość dotycząca tej aplikacji jest jeszcze przetwarzana, tutaj albo na innym komputerze. Spróbuj ponownie za chwilę.",
            "Deine vorige Nachricht zu dieser App wird noch bearbeitet, hier oder auf einem anderen Computer. Versuch es gleich noch einmal.",
            "Den forrige meldingen din om denne appen behandles fortsatt, her eller på en annen datamaskin. Prøv igjen om et øyeblikk.",
        )
        .to_string(),
        ApiError::Status(409, _) => t(
            "This app is being built right now: by someone else, or by you in OpenBase.one. Try again when that is done, or stop that build in OpenBase.one.",
            "Ta aplikacja jest właśnie budowana: przez kogoś innego albo przez Ciebie w OpenBase.one. Spróbuj ponownie, gdy to się skończy, albo zatrzymaj tamtą budowę w OpenBase.one.",
            "An dieser App wird gerade gebaut: von jemand anderem oder von dir in OpenBase.one. Versuch es wieder, wenn das fertig ist, oder stoppe das Bauen dort in OpenBase.one.",
            "Denne appen bygges akkurat nå: av noen andre, eller av deg i OpenBase.one. Prøv igjen når det er ferdig, eller stopp byggingen i OpenBase.one.",
        )
        .to_string(),
        other => other.to_string(),
    }
}

/// Why creating a website or installing OpenWebsite failed, in the person's language.
pub fn site_refusal(e: &ApiError) -> String {
    match e {
        ApiError::NotFound => t(
            "OpenWebsite is not available in this workspace, or creating websites is not enabled on the server yet.",
            "OpenWebsite nie jest dostępne w tej przestrzeni roboczej, albo tworzenie witryn nie jest jeszcze włączone na serwerze.",
            "OpenWebsite ist in diesem Workspace nicht verfügbar, oder das Anlegen von Websites ist auf dem Server noch nicht freigeschaltet.",
            "OpenWebsite er ikke tilgjengelig i dette arbeidsområdet, eller oppretting av nettsteder er ikke aktivert på serveren ennå.",
        )
        .to_string(),
        ApiError::Forbidden => t(
            "Only an admin of this workspace can add OpenWebsite.",
            "Tylko administrator tej przestrzeni roboczej może dodać OpenWebsite.",
            "Nur ein Admin dieses Workspace kann OpenWebsite hinzufügen.",
            "Bare en administrator i dette arbeidsområdet kan legge til OpenWebsite.",
        )
        .to_string(),
        ApiError::Status(_, msg) if msg == "store_disabled" => t(
            "The App Store is switched off in this workspace.",
            "App Store jest wyłączony w tej przestrzeni roboczej.",
            "Der App Store ist in diesem Workspace ausgeschaltet.",
            "App Store er slått av i dette arbeidsområdet.",
        )
        .to_string(),
        ApiError::Status(_, msg) if msg == "listing_not_allowed" => t(
            "This workspace's App Store does not offer OpenWebsite.",
            "App Store tej przestrzeni roboczej nie oferuje OpenWebsite.",
            "Der App Store dieses Workspace bietet OpenWebsite nicht an.",
            "App Store i dette arbeidsområdet tilbyr ikke OpenWebsite.",
        )
        .to_string(),
        other => refusal(other),
    }
}

/// Why something with a bundle did not work, in the person's language.
pub fn bundle_refusal(e: &ApiError) -> String {
    match e {
        ApiError::NotFound | ApiError::Forbidden => t(
            "This is not there anymore, or you may not change it.",
            "Tego już nie ma albo nie możesz tego zmieniać.",
            "Das gibt es nicht mehr, oder du darfst es nicht ändern.",
            "Dette finnes ikke lenger, eller du kan ikke endre det.",
        )
        .to_string(),
        ApiError::Status(409, _) => t(
            "The agent is working on it right now. Try again when it is done.",
            "Agent właśnie nad tym pracuje. Spróbuj ponownie, gdy skończy.",
            "Der Agent arbeitet gerade daran. Versuch es wieder, wenn er fertig ist.",
            "Agenten arbeider med dette akkurat nå. Prøv igjen når den er ferdig.",
        )
        .to_string(),
        other => other.to_string(),
    }
}

/// What the turn builds: an ordinary app, a website repository (`siteSlug`), or a bundle of them.
#[derive(Debug, Clone, Copy)]
pub enum Target<'a> {
    App(&'a str),
    Site(&'a str),
    Bundle(&'a str),
    NewBundle,
}

pub fn start(desktop: &Desktop, tenant: &str, text: &str, client_id: &str, target: Option<Target<'_>>) -> Result<Turn, ApiError> {
    let mut body = json!({ "text": text, "clientId": client_id });
    match target {
        Some(Target::App(slug)) => body["appSlug"] = json!(slug),
        Some(Target::Site(slug)) => body["siteSlug"] = json!(slug),
        Some(Target::Bundle(id)) => body["bundleId"] = json!(id),
        Some(Target::NewBundle) => body["newBundle"] = json!(true),
        None => {}
    }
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
        let wire = r#"{"session":{"id":"s1","model":"claude-opus-5-6","smallModel":"claude-haiku-5-5","isNewApp":true,"locale":"de"},"app":{"slug":"urlaub","name":"Urlaub"},
            "tenant":{"slug":"acme"},"turn":{"id":"t1","generation":2,"seq":1},"sessionKey":"obs_x","modelToken":"obm_y",
            "platformUrl":"https://app.openbase.one","leaseSeconds":120,"recap":null}"#;
        let turn: Turn = serde_json::from_str(wire).unwrap();
        assert_eq!(turn.repos(), ["urlaub"]);
        assert_eq!(turn.turn.generation, 2);
        assert_eq!(turn.session.model, "claude-opus-5-6");
        assert_eq!(turn.session.small_model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(turn.tenant.slug, "acme");
    }

    #[test]
    fn a_turn_of_a_bundle_reaches_all_its_parts() {
        let turn: Turn = serde_json::from_value(json!({
            "session": { "model": "m" }, "app": null, "tenant": { "slug": "acme" }, "turn": { "id": "t", "generation": 1 },
            "bundle": { "id": "78cb0b7e-2bda-464c-afcc-78a9a6786bd4", "name": "Orders", "parts": [
                { "slug": "orders", "name": "Orders", "kind": "app", "live": false, "change": true, "allow": false },
                { "slug": "front", "name": "Front", "kind": "site", "live": true, "change": false, "allow": true }
            ] },
            "sessionKey": "s", "modelToken": "m"
        }))
        .unwrap();
        assert_eq!(turn.repos(), ["orders", "front"]);
    }

    #[test]
    fn each_refusal_has_its_own_words() {
        let say = |msg: &str| refusal(&ApiError::Status(409, msg.to_string()));
        let library = say("This app was installed from the App Store; customize it first");
        let busy = say("Someone is already building this app");
        let elsewhere = say("This session is being worked on elsewhere");
        assert_ne!(library, busy);
        assert_ne!(busy, elsewhere);
        assert_eq!(say("This claim is no longer valid"), elsewhere);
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
