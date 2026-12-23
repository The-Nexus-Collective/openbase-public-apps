use serde::{Deserialize, Serialize};
use specta::Type;

/// Official desktop name of the Dictation Essential in `openbase.app.ts`.
pub const DICTATION_DESKTOP_NAME: &str = "OpenDictate";
/// Slug of the Dictation Essential's source app in OpenBase.one's own workspace.
pub const DICTATION_SOURCE_SLUG: &str = "dictation";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct OpenbasePerson {
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct OpenbaseWorkspace {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum AppStatus {
    Ready,
    Missing,
    Offline,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum EngineChoice {
    Openbase,
    Local,
}

/// Public state shared with the React UI and emitted on the `openbase-state` event.
/// Tokens are never part of this struct.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct OpenbaseState {
    pub signed_in: bool,
    pub person: Option<OpenbasePerson>,
    pub workspaces: Vec<OpenbaseWorkspace>,
    pub workspace: Option<String>,
    pub app: AppStatus,
    pub app_url: Option<String>,
    pub cloud: bool,
    pub cleanup: bool,
    pub engine: Option<EngineChoice>,
}

impl OpenbaseState {
    pub fn signed_out(engine: Option<EngineChoice>) -> Self {
        Self {
            signed_in: false,
            person: None,
            workspaces: Vec::new(),
            workspace: None,
            app: AppStatus::Missing,
            app_url: None,
            cloud: false,
            cleanup: false,
            engine,
        }
    }
}

/// Minimal `/api/apps` entry read via `api.get_json` so we also inspect `essential`
/// for OpenBase.one's own source app without changing `openbase-desktop`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct ListedDesktop {
    pub name: String,
    #[serde(default)]
    pub program: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct ListedApp {
    pub slug: String,
    #[serde(default)]
    pub published: bool,
    #[serde(default)]
    pub essential: bool,
    #[serde(default)]
    pub desktop: Option<ListedDesktop>,
}

#[derive(Deserialize)]
struct AppsEnvelope {
    apps: Vec<ListedApp>,
}

pub fn list_apps(
    api: &openbase_desktop::Api,
    token: &str,
) -> std::result::Result<Vec<ListedApp>, openbase_desktop::ApiError> {
    api.get_json::<AppsEnvelope>("/api/apps", token)
        .map(|out| out.apps)
}

/// Identifies the OpenDictate app from `/api/apps`.
///
/// 1. Preferred: an installed official store copy (`published && desktop.program &&
///    desktop.name == "OpenDictate"`), regardless of workspace slug (e.g. `dictation-2`).
/// 2. Source app in OpenBase.one's own workspace where `/api/apps` omits `desktop` and sets
///    `essential: true`: `published && essential && desktop.is_none() && slug == "dictation"`.
///    An app without `essential: true` never matches by slug.
pub fn find_dictation_app(apps: &[ListedApp]) -> Option<&ListedApp> {
    let official_install = apps.iter().find(|app| {
        app.published
            && app.desktop.as_ref().is_some_and(|desktop| {
                desktop.program && desktop.name.eq_ignore_ascii_case(DICTATION_DESKTOP_NAME)
            })
    });
    if official_install.is_some() {
        return official_install;
    }
    apps.iter().find(|app| {
        app.published && app.essential && app.desktop.is_none() && app.slug == DICTATION_SOURCE_SLUG
    })
}

pub fn app_url(origin: &str, slug: &str) -> String {
    format!("{}/apps/{slug}", origin.trim_end_matches('/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listed_app(
        slug: &str,
        published: bool,
        essential: bool,
        desktop: Option<(&str, bool)>,
    ) -> ListedApp {
        ListedApp {
            slug: slug.to_string(),
            published,
            essential,
            desktop: desktop.map(|(name, program)| ListedDesktop {
                name: name.to_string(),
                program,
            }),
        }
    }

    #[test]
    fn finds_official_dictation_app_by_program_identity_even_with_renamed_slug() {
        let apps = vec![
            // Non-official app trying to spoof the name/slug
            listed_app("dictation", true, false, Some(("OpenDictate", false))),
            // Different official program
            listed_app("pdf", true, true, Some(("OpenPDF", true))),
            // Official OpenDictate installed with a suffixed slug
            listed_app("dictation-2", true, true, Some(("OpenDictate", true))),
        ];

        let found = find_dictation_app(&apps).expect("must find official OpenDictate install");
        assert_eq!(found.slug, "dictation-2");
        assert_eq!(
            app_url("https://app.openbase.one/", &found.slug),
            "https://app.openbase.one/apps/dictation-2"
        );
    }

    #[test]
    fn finds_essential_source_app_when_desktop_is_absent() {
        let apps = vec![
            listed_app("pdf", true, true, None),
            listed_app("dictation", true, true, None),
        ];

        let found = find_dictation_app(&apps).expect("must find essential source dictation app");
        assert_eq!(found.slug, "dictation");
    }

    #[test]
    fn prefers_official_install_over_essential_source_app_when_both_exist() {
        let apps = vec![
            listed_app("dictation", true, true, None),
            listed_app("dictation-2", true, true, Some(("OpenDictate", true))),
        ];

        let found = find_dictation_app(&apps).expect("must find OpenDictate");
        assert_eq!(found.slug, "dictation-2");
    }

    #[test]
    fn never_matches_non_essential_app_by_slug_or_unpublished_apps() {
        let apps = vec![
            // Non-essential app with matching slug and no desktop field
            listed_app("dictation", true, false, None),
            // Essential source app with a different slug
            listed_app("dictation-2", true, true, None),
            // Essential app with desktop present (not a source app and not official OpenDictate)
            listed_app("dictation", true, true, Some(("OpenDictate", false))),
            // Unpublished official install
            listed_app("dictation", false, true, Some(("OpenDictate", true))),
            // Unpublished essential source app
            listed_app("dictation", false, true, None),
        ];

        assert!(find_dictation_app(&apps).is_none());
    }

    #[test]
    fn openbase_state_serializes_with_contract_field_names() {
        let state = OpenbaseState {
            signed_in: true,
            person: Some(OpenbasePerson {
                name: "Anna".to_string(),
            }),
            workspaces: vec![OpenbaseWorkspace {
                id: "ws-1".to_string(),
                name: "Acme".to_string(),
            }],
            workspace: Some("ws-1".to_string()),
            app: AppStatus::Ready,
            app_url: Some("https://app.openbase.one/apps/dictation-2".to_string()),
            cloud: true,
            cleanup: true,
            engine: Some(EngineChoice::Openbase),
        };

        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json["signedIn"], true);
        assert_eq!(json["person"]["name"], "Anna");
        assert_eq!(json["workspaces"][0]["id"], "ws-1");
        assert_eq!(json["workspaces"][0]["name"], "Acme");
        assert_eq!(json["workspace"], "ws-1");
        assert_eq!(json["app"], "ready");
        assert_eq!(json["appUrl"], "https://app.openbase.one/apps/dictation-2");
        assert_eq!(json["cloud"], true);
        assert_eq!(json["cleanup"], true);
        assert_eq!(json["engine"], "openbase");

        let signed_out = serde_json::to_value(OpenbaseState::signed_out(None)).unwrap();
        assert_eq!(signed_out["signedIn"], false);
        assert!(signed_out["person"].is_null());
        assert!(signed_out["workspace"].is_null());
        assert!(signed_out["appUrl"].is_null());
        assert!(signed_out["engine"].is_null());
    }

    #[test]
    fn resolves_slug_and_essential_source_from_api_apps_http_response() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let server = thread::spawn(move || {
            let responses = [
                r#"{"apps":[{"slug":"dictation","published":true,"essential":false},{"slug":"dictation-2","published":true,"desktop":{"name":"OpenDictate","program":true}}]}"#,
                r#"{"apps":[{"slug":"dictation","published":true,"essential":true}]}"#,
            ];
            for body in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                loop {
                    line.clear();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                }
                let resp = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(resp.as_bytes()).unwrap();
            }
        });

        let api = openbase_desktop::Api::new(&origin);

        let apps1 = list_apps(&api, "test-token").unwrap();
        let found1 = find_dictation_app(&apps1).expect("must find official OpenDictate install");
        assert_eq!(found1.slug, "dictation-2");

        let apps2 = list_apps(&api, "test-token").unwrap();
        let found2 = find_dictation_app(&apps2).expect("must find essential source app");
        assert_eq!(found2.slug, "dictation");

        server.join().unwrap();
    }
}
