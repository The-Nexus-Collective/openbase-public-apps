//! Managing a website from OpenBuild: its name, its domains, and whether it is reachable. These are the platform's own
//! routes for its website page (apps/workspace-portal/src/app/api/websites), called with the person's sign-in.

use openbase_desktop::i18n::t;
use openbase_desktop::{ApiError, Desktop};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::apps::is_slug;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DomainAction {
    Add,
    Check,
    Remove,
}

fn path(slug: &str, rest: &str) -> Result<String, ApiError> {
    if is_slug(slug) { Ok(format!("/api/websites/{slug}{rest}")) } else { Err(ApiError::Invalid("not a website".into())) }
}

/// The platform answers with the website as it is after the change.
fn website(mut answer: Value) -> Value {
    answer["website"].take()
}

pub fn read(desktop: &Desktop, tenant: &str, slug: &str) -> Result<Value, ApiError> {
    let path = path(slug, "")?;
    desktop.call(tenant, |api, token| api.get_json(&path, token)).map(website)
}

pub fn rename(desktop: &Desktop, tenant: &str, slug: &str, name: &str) -> Result<Value, ApiError> {
    let path = path(slug, "")?;
    desktop.call(tenant, |api, token| api.call_json("PATCH", &path, token, &json!({ "name": name }))).map(website)
}

/// Takes the website offline, or brings it back as it was.
pub fn set_offline(desktop: &Desktop, tenant: &str, slug: &str, offline: bool) -> Result<Value, ApiError> {
    let path = path(slug, "/lifecycle")?;
    let action = if offline { "archive" } else { "reopen" };
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({ "action": action }))).map(website)
}

pub fn domain(desktop: &Desktop, tenant: &str, slug: &str, action: DomainAction, domain: &str) -> Result<Value, ApiError> {
    let path = path(slug, "/domains")?;
    let action = match action {
        DomainAction::Add => "add",
        DomainAction::Check => "check",
        DomainAction::Remove => "remove",
    };
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({ "action": action, "domain": domain }))).map(website)
}

/// Why a change of a website did not work, in the person's language.
pub fn refusal(e: &ApiError) -> String {
    match e {
        ApiError::Forbidden => {
            t("Only an admin may do that.", "Może to zrobić tylko administrator.", "Das darf nur ein Admin.", "Bare en administrator kan gjøre det.")
                .to_string()
        }
        ApiError::NotFound => t(
            "This website is not there anymore, or you may not change it.",
            "Tej witryny już nie ma albo nie możesz jej zmieniać.",
            "Diese Website gibt es nicht mehr, oder du darfst sie nicht ändern.",
            "Dette nettstedet finnes ikke lenger, eller du kan ikke endre det.",
        )
        .to_string(),
        other => other.to_string(),
    }
}

/// The same for its domains. Who may not manage them is not offered to, so a refusal is about the domain.
pub fn domain_refusal(e: &ApiError) -> String {
    match e {
        ApiError::Status(400, _) => t(
            "That is not a domain. Enter it like www.example.com, without https:// or a path.",
            "To nie jest domena. Wpisz ją jak www.example.com, bez https:// i bez ścieżki.",
            "Das ist keine Domain. Gib sie ein wie www.example.com, ohne https:// und ohne Pfad.",
            "Det er ikke et domene. Skriv det som www.example.com, uten https:// og uten sti.",
        )
        .to_string(),
        ApiError::Forbidden => t(
            "You may not connect this domain here.",
            "Nie możesz tu podłączyć tej domeny.",
            "Diese Domain darfst du hier nicht verbinden.",
            "Du kan ikke koble til dette domenet her.",
        )
        .to_string(),
        ApiError::Status(409, _) => t(
            "This domain already opens another website or app. Remove it there first.",
            "Pod tą domeną otwiera się już inna strona lub aplikacja. Najpierw usuń ją tam.",
            "Unter dieser Domain öffnet sich schon eine andere Website oder App. Entferne sie zuerst dort.",
            "Dette domenet åpner allerede et annet nettsted eller en app. Fjern det der først.",
        )
        .to_string(),
        ApiError::TooLarge => t(
            "Your workspace cannot have more domains.",
            "Twój obszar roboczy nie może mieć więcej domen.",
            "Euer Workspace kann nicht mehr Domains haben.",
            "Arbeidsområdet kan ikke ha flere domener.",
        )
        .to_string(),
        other => refusal(other),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_never_leaves_its_path() {
        assert_eq!(path("r2e3e27123adf15e01169", "/domains").unwrap(), "/api/websites/r2e3e27123adf15e01169/domains");
        for bad in ["../admin", "shop/../x", "", "Shop"] {
            assert!(path(bad, "/lifecycle").is_err(), "{bad}");
        }
    }

    #[test]
    fn each_refused_domain_says_what_to_do() {
        let said = [
            domain_refusal(&ApiError::Status(400, "invalid".into())),
            domain_refusal(&ApiError::Status(409, "conflict".into())),
            domain_refusal(&ApiError::TooLarge),
            domain_refusal(&ApiError::Forbidden),
        ];
        assert!(said.iter().enumerate().all(|(i, text)| !said[i + 1..].contains(text)));
    }

    #[test]
    fn the_answer_is_the_website_itself() {
        assert_eq!(website(json!({ "website": { "slug": "shop" } })), json!({ "slug": "shop" }));
        assert!(website(json!({})).is_null());
    }
}
