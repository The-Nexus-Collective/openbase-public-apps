//! What the person tries and publishes: a bundle, one app or website on its own, or several at once (ADR 0129).
//! Both answer alike on the platform's side (apps/workspace-portal/src/lib/openbuild/whole-routes.server.ts).
//! Only the person's own sign-in gets here, never the key of the agent.

use openbase_desktop::i18n::t;
use openbase_desktop::{ApiError, Desktop};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::apps::is_slug;
use crate::bundles::is_id;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Whole {
    Bundle(String),
    Part(String),
    /// Several of them at once, without a common name.
    Parts(Vec<String>),
}

/// As many as the platform takes at once (apps/workspace-portal/src/lib/openbuild/parts-path.ts).
const MAX_PARTS: usize = 24;

/// A build the person read, with the design they confirm by publishing it.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadPart {
    pub slug: String,
    pub deployment_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub design: Option<ReadDesign>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct ReadDesign {
    pub version: u32,
    pub hash: String,
}

fn path(whole: &Whole, rest: &str) -> Result<String, ApiError> {
    match whole {
        Whole::Bundle(id) if is_id(id) => Ok(format!("/api/openbuild/bundles/{id}{rest}")),
        Whole::Part(slug) if is_slug(slug) => Ok(format!("/api/openbuild/parts/{slug}{rest}")),
        Whole::Parts(slugs) if (1..=MAX_PARTS).contains(&slugs.len()) && slugs.iter().all(|slug| is_slug(slug)) => {
            Ok(format!("/api/openbuild/parts/{}{rest}", slugs.join("~")))
        }
        _ => Err(ApiError::Invalid("not an app, a website or a bundle".into())),
    }
}

/// What would go live, what is missing, and what went live before.
pub fn review(desktop: &Desktop, tenant: &str, whole: &Whole) -> Result<Value, ApiError> {
    let path = path(whole, "/publish")?;
    desktop.call(tenant, |api, token| api.get_json(&path, token))
}

/// Takes exactly what the person read live, or asks the admins to.
pub fn publish(desktop: &Desktop, tenant: &str, whole: &Whole, parts: &[ReadPart], calls: &[String]) -> Result<Value, ApiError> {
    let path = path(whole, "/publish")?;
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({ "parts": parts, "calls": calls })))
}

/// Takes one release back as it went live.
pub fn take_back(desktop: &Desktop, tenant: &str, whole: &Whole, release: &str) -> Result<Value, ApiError> {
    let path = path(whole, "/undo")?;
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({ "release": release })))
}

/// Puts the newest builds into a test environment and names the addresses, per part and person.
pub fn try_out(desktop: &Desktop, tenant: &str, whole: &Whole) -> Result<Value, ApiError> {
    let path = path(whole, "/try")?;
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({})))
}

/// Why it did not work, in the person's language.
pub fn refusal(e: &ApiError) -> String {
    match e {
        ApiError::NotFound => t(
            "This is not there anymore, or you may not change it.",
            "Tego już nie ma albo nie możesz tego zmieniać.",
            "Das gibt es nicht mehr, oder du darfst es nicht ändern.",
            "Dette finnes ikke lenger, eller du kan ikke endre det.",
        )
        .to_string(),
        // The platform's reasons (apps/workspace-portal/src/lib/openbuild/together.server.ts).
        ApiError::Status(409, msg) if msg.starts_with("The agent is still working") => t(
            "The agent is still working on it. Try again when it is done.",
            "Agent jeszcze nad tym pracuje. Spróbuj ponownie, gdy skończy.",
            "Der Agent arbeitet noch daran. Versuch es wieder, wenn er fertig ist.",
            "Agenten arbeider fortsatt med det. Prøv igjen når den er ferdig.",
        )
        .to_string(),
        ApiError::Status(409, msg) if msg.starts_with("Not every part is ready") => t(
            "Not everything is ready yet, so nothing went live. What is missing is listed here.",
            "Nie wszystko jest jeszcze gotowe, więc nic nie zostało opublikowane. Poniżej widać, czego brakuje.",
            "Noch ist nicht alles bereit, deshalb ging nichts live. Was fehlt, steht hier.",
            "Ikke alt er klart ennå, så ingenting ble publisert. Her står det som mangler.",
        )
        .to_string(),
        ApiError::Status(_, msg) if msg.starts_with("The website needs data") => t(
            "The website uses data that no published app of this workspace offers. Publish the app it belongs to first.",
            "Witryna korzysta z danych, których nie udostępnia żadna opublikowana aplikacja tej przestrzeni roboczej. Najpierw opublikuj aplikację, do której należą.",
            "Die Website nutzt Daten, die keine veröffentlichte App dieses Workspaces anbietet. Veröffentliche zuerst die App, zu der sie gehören.",
            "Nettstedet bruker data som ingen publisert app i dette arbeidsområdet tilbyr. Publiser først appen dataene hører til.",
        )
        .to_string(),
        ApiError::Status(409, _) => t(
            "Something changed just now. Look at it once more.",
            "Coś się właśnie zmieniło. Sprawdź to jeszcze raz.",
            "Gerade hat sich etwas geändert. Sieh es dir noch einmal an.",
            "Noe ble endret akkurat nå. Se på det en gang til.",
        )
        .to_string(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "78cb0b7e-2bda-464c-afcc-78a9a6786bd4";

    #[test]
    fn a_bundle_a_part_and_several_have_the_same_routes() {
        assert_eq!(path(&Whole::Parts(vec!["stock".into(), "shop".into()]), "/publish").unwrap(), "/api/openbuild/parts/stock~shop/publish");
        assert_eq!(path(&Whole::Bundle(ID.into()), "/publish").unwrap(), format!("/api/openbuild/bundles/{ID}/publish"));
        assert_eq!(path(&Whole::Part("stock".into()), "/publish").unwrap(), "/api/openbuild/parts/stock/publish");
    }

    #[test]
    fn a_name_never_leaves_its_path() {
        for bad in ["../admin", "stock/../../x", "", "Stock"] {
            assert!(path(&Whole::Part(bad.into()), "/try").is_err(), "{bad}");
            assert!(path(&Whole::Bundle(bad.into()), "/try").is_err(), "{bad}");
            assert!(path(&Whole::Parts(vec!["stock".into(), bad.into()]), "/try").is_err(), "{bad}");
        }
        assert!(path(&Whole::Parts(vec![]), "/try").is_err());
        assert!(path(&Whole::Parts(vec!["stock".into(); MAX_PARTS + 1]), "/try").is_err());
    }

    #[test]
    fn a_read_part_goes_out_as_it_came_in() {
        let app = r#"{"slug":"stock","deploymentId":"d1","design":{"version":3,"hash":"h"}}"#;
        let site = r#"{"slug":"shop","deploymentId":"d2"}"#;
        for text in [app, site] {
            assert_eq!(serde_json::to_string(&serde_json::from_str::<ReadPart>(text).unwrap()).unwrap(), text);
        }
    }

    #[test]
    fn each_refusal_says_what_to_do() {
        let said = |msg: &str| refusal(&ApiError::Status(409, msg.into()));
        let all = [said("The agent is still working on a part"), said("Not every part is ready"), said("A part changed meanwhile")];
        assert!(all[0] != all[1] && all[1] != all[2] && all[0] != all[2]);
    }
}
