//! What may pass the host's proxy. Everything here is pure, so it is tested without a server.
//!
//! The proxy listens on 127.0.0.1, where any program and any web page of the computer can reach
//! it. So OpenBuild's window proves itself with the password of its server entry, OpenCode and
//! the CLI with a placeholder key the bridge made for this run, and both are swapped for the real
//! credentials (OpenCode's password, the session key, the model token) only here.

use std::path::{Component, Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

/// The origin of OpenBuild's window (OpenCode's desktop renderer).
pub const APP_ORIGIN: &str = "oc://renderer";
const BROWSER_TUNNEL_PATH: &str = "/api/experimental/browser/tunnel";
const BROWSER_TUNNEL_TICKET: &str = "x-opencode-browser-ticket";

/// The small model OpenCode asks for side tasks (titles, summaries), when the turn names none;
/// the gateway allows it next to the session's model (`SMALL_BUILD_MODEL` in packages/gateway/src/models.ts).
pub const SMALL_MODEL: &str = "claude-haiku-5-5";
/// The two models OpenCode knows (config.rs); which model each is, the platform decides per turn.
pub const MODEL: &str = "openbuild";
pub const MODEL_SMALL: &str = "openbuild-small";

/// A request header by name, case-insensitively.
pub fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

/// A query parameter, decoded.
pub fn query_param(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (percent_decode(k) == name).then(|| percent_decode(v))
    })
}

/// The Basic credential of the window's server entry (user `opencode`, as OpenCode's own).
pub fn app_credential(secret: &str) -> String {
    STANDARD.encode(format!("opencode:{secret}"))
}

/// To this proxy by its own address (no other name, so no DNS rebinding), from OpenBuild's
/// window, from the proxy's own address, or from no page at all (the desktop's main process).
/// `OPENBUILD_DEV=1` also accepts the unpacked window, which Vite serves on a loopback port.
fn addressed(headers: &[(String, String)], host: &str) -> bool {
    header(headers, "host") == Some(host) && header(headers, "origin").is_none_or(|o| window_origin(o) || o == format!("http://{host}"))
}

/// The packaged window is `oc://renderer`. While developing, the same window is a page on
/// `localhost` or `127.0.0.1`, and only then (`OPENBUILD_DEV=1`).
fn window_origin(origin: &str) -> bool {
    origin == APP_ORIGIN || (std::env::var("OPENBUILD_DEV").ok().as_deref() == Some("1") && loopback_http(origin))
}

fn loopback_http(origin: &str) -> bool {
    let Some(rest) = origin.strip_prefix("http://") else {
        return false;
    };
    let host = rest.split([':', '/']).next().unwrap_or(rest);
    host == "localhost" || host == "127.0.0.1"
}

/// A request of OpenBuild's window or its main process: with the password of its server entry,
/// as a Basic credential or, for a stream the page cannot set headers on, as `auth_token`.
pub fn from_app(headers: &[(String, String)], query: &str, host: &str, secret: &str) -> bool {
    if !addressed(headers, host) {
        return false;
    }
    let expected = app_credential(secret);
    let basic = header(headers, "authorization").is_some_and(|a| {
        let mut parts = a.split_whitespace();
        matches!((parts.next(), parts.next(), parts.next()), (Some(s), Some(v), None) if s.eq_ignore_ascii_case("basic") && v == expected)
    });
    basic || query_param(query, "auth_token").is_some_and(|t| t == expected)
}

/// A CORS preflight of the window, which carries no credentials; OpenCode answers it.
pub fn preflight(method: &str, headers: &[(String, String)], host: &str) -> bool {
    method == "OPTIONS"
        && header(headers, "host") == Some(host)
        && header(headers, "origin").is_some_and(window_origin)
        && header(headers, "access-control-request-method").is_some()
}

pub fn is_upgrade(headers: &[(String, String)]) -> bool {
    header(headers, "upgrade").is_some_and(|u| u.eq_ignore_ascii_case("websocket"))
}

/// A WebSocket upgrade of the desktop browser's tunnel, which OpenCode checks by its single-use
/// ticket (server/src/middleware/authorization.ts), not by password.
pub fn browser_tunnel(path: &str, headers: &[(String, String)], host: &str) -> bool {
    path == BROWSER_TUNNEL_PATH
        && is_upgrade(headers)
        && addressed(headers, host)
        && header(headers, BROWSER_TUNNEL_TICKET).is_some_and(|t| !t.is_empty())
}

/// The query for OpenCode: the window's `auth_token` becomes OpenCode's own.
pub fn rewrite_query(query: &str, opencode_credential: &str) -> String {
    query
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|pair| match pair.split_once('=') {
            Some((k, _)) if percent_decode(k) == "auth_token" => {
                format!("auth_token={}", opencode_credential.replace('=', "%3D").replace('+', "%2B").replace('/', "%2F"))
            }
            _ => pair.to_string(),
        })
        .collect::<Vec<_>>()
        .join("&")
}

/// A request a browser made, which the routes of OpenCode's and the CLI's credentials never take.
/// Not `sec-fetch-mode`: Node's fetch sends it (`cors`) on every request of the CLI.
pub fn from_browser(headers: &[(String, String)]) -> bool {
    header(headers, "sec-fetch-site").is_some() || header(headers, "sec-fetch-dest").is_some() || header(headers, "origin").is_some()
}

/// Whether a Bearer token, an `x-api-key` or a Basic password is the run's placeholder.
pub fn holds_placeholder(headers: &[(String, String)], placeholder: &str) -> bool {
    if header(headers, "x-api-key") == Some(placeholder) {
        return true;
    }
    header(headers, "authorization").is_some_and(|a| rewrite_authorization(a, placeholder, "x").is_some())
}

/// A Bearer token or Basic password equal to the placeholder becomes the session key; any other
/// credential is dropped, as the build runner's egress does (services/build-runner/src/egress/platform.ts).
pub fn rewrite_authorization(header: &str, placeholder: &str, key: &str) -> Option<String> {
    let mut parts = header.split_whitespace();
    let (scheme, value) = (parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    if scheme.eq_ignore_ascii_case("bearer") {
        return (value == placeholder).then(|| format!("Bearer {key}"));
    }
    if !scheme.eq_ignore_ascii_case("basic") {
        return None;
    }
    let decoded = String::from_utf8(STANDARD.decode(value).ok()?).ok()?;
    let (user, password) = decoded.split_once(':')?;
    (password == placeholder).then(|| format!("Basic {}", STANDARD.encode(format!("{user}:{key}"))))
}

/// The repository a path of the platform's git names, in this workspace (`/git/<workspace>/<app>.git/…`).
pub fn git_repo<'a>(path: &'a str, tenant: &str) -> Option<&'a str> {
    let (repo, _) = path.strip_prefix("/git/")?.strip_prefix(tenant)?.strip_prefix('/')?.split_once(".git/")?;
    (!repo.contains('/')).then_some(repo)
}

/// The platform's addresses a turn reaches: the builder API, the git repositories of what the
/// turn builds and the SDK tarballs.
pub fn platform_path_allowed(path: &str, tenant: &str, repos: &[&str]) -> bool {
    if path.contains("/../") || path.ends_with("/..") || path.contains("//") {
        return false;
    }
    if path.starts_with("/v1/") || git_repo(path, tenant).is_some_and(|repo| repos.contains(&repo)) {
        return true;
    }
    path.strip_prefix("/sdk/")
        .and_then(|f| f.strip_suffix(".tgz"))
        .is_some_and(|stem| !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-'))
}

/// The session of `POST /api/session/:id/prompt`, the message the person sends.
pub fn prompt_session<'a>(method: &str, path: &'a str) -> Option<&'a str> {
    if method != "POST" {
        return None;
    }
    let id = path.strip_prefix("/api/session/")?.strip_suffix("/prompt")?;
    (!id.is_empty() && !id.contains('/')).then_some(id)
}

/// The project folder a request of OpenCode names, by header or query (server/src/location.ts).
pub fn named_directory(headers: &[(String, String)], query: &str) -> Option<String> {
    // OpenCode reads an empty value as none named and works in its own folder, the workspace's.
    if let Some(dir) = header(headers, "x-opencode-directory").filter(|d| !d.is_empty()) {
        return Some(percent_decode(dir));
    }
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (percent_decode(k) == "location[directory]" && !v.is_empty()).then(|| percent_decode(v))
    })
}

/// Whether `dir` is `root` or inside it, read without the file system: a `..` that leaves `root`
/// leaves it, wherever it points.
pub fn within(root: &Path, dir: &str) -> bool {
    let path = Path::new(dir);
    if !path.is_absolute() {
        return false;
    }
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                if !clean.pop() {
                    return false;
                }
            }
            Component::CurDir => {}
            other => clean.push(other),
        }
    }
    clean.starts_with(root)
}

pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => match std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                Some(b) => {
                    out.push(b);
                    i += 3;
                    continue;
                }
                None => out.push(b'%'),
            },
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The request body for the gateway: OpenCode's model names become the turn's model or the small
/// one, so the platform, not the computer, picks the model.
pub fn gateway_body(body: &[u8], session_model: &str, small_model: &str) -> Option<Vec<u8>> {
    let mut value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let asked = value.get("model").and_then(|m| m.as_str()).unwrap_or(MODEL);
    let model = if asked == MODEL_SMALL { small_model } else { session_model };
    value.as_object_mut()?.insert("model".into(), serde_json::Value::String(model.into()));
    serde_json::to_vec(&value).ok()
}

/// The text of a prompt (`{ text, files?, … }`, schema/src/prompt-input.ts).
pub fn prompt_text(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let text = value.get("text")?.as_str()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn only_the_window_reaches_opencode() {
        let host = "127.0.0.1:4100";
        let auth = format!("Basic {}", app_credential("s3cret"));
        assert!(from_app(&h(&[("Host", host), ("Authorization", &auth), ("Origin", APP_ORIGIN)]), "", host, "s3cret"));
        assert!(from_app(&h(&[("Host", host), ("Authorization", &auth)]), "", host, "s3cret"));
        let token = app_credential("s3cret").replace('=', "%3D");
        assert!(from_app(&h(&[("Host", host)]), &format!("a=1&auth_token={token}"), host, "s3cret"));
        assert!(!from_app(&h(&[("Host", host)]), "", host, "s3cret"));
        let wrong = format!("Basic {}", app_credential("guess"));
        assert!(!from_app(&h(&[("Host", host), ("Authorization", &wrong)]), "", host, "s3cret"));
        assert!(!from_app(&h(&[("Host", "evil.example:4100"), ("Authorization", &auth)]), "", host, "s3cret"));
        let other_origin = h(&[("Host", host), ("Authorization", &auth), ("Origin", "http://127.0.0.1:9999")]);
        assert!(!from_app(&other_origin, "", host, "s3cret"));
        let page = h(&[("Host", host), ("Authorization", &auth), ("Origin", "https://crm.example")]);
        assert!(!from_app(&page, "", host, "s3cret"));
    }

    #[test]
    fn the_cli_is_no_browser() {
        let node_fetch = h(&[
            ("Host", "127.0.0.1:4100"),
            ("Authorization", "Bearer obph_1"),
            ("Accept", "*/*"),
            ("Sec-Fetch-Mode", "cors"),
            ("User-Agent", "node"),
        ]);
        assert!(!from_browser(&node_fetch));
        let git = h(&[("Host", "127.0.0.1:4100"), ("User-Agent", "git/2.47.0"), ("Git-Protocol", "version=2")]);
        assert!(!from_browser(&git));
        assert!(from_browser(&h(&[("Sec-Fetch-Mode", "cors"), ("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Dest", "empty")])));
        assert!(from_browser(&h(&[("Sec-Fetch-Dest", "document")])));
        assert!(from_browser(&h(&[("Origin", "https://evil.example")])));
    }

    #[test]
    fn preflights_and_the_browser_tunnel() {
        let host = "127.0.0.1:4100";
        assert!(preflight("OPTIONS", &h(&[("Host", host), ("Origin", APP_ORIGIN), ("Access-Control-Request-Method", "POST")]), host));
        assert!(!preflight("OPTIONS", &h(&[("Host", host), ("Origin", "https://evil.example"), ("Access-Control-Request-Method", "POST")]), host));
        assert!(!preflight("OPTIONS", &h(&[("Host", host), ("Origin", "http://localhost:5173"), ("Access-Control-Request-Method", "POST")]), host));
        assert!(loopback_http("http://localhost:5173") && loopback_http("http://127.0.0.1:5173"));
        assert!(!loopback_http("https://localhost:5173") && !loopback_http("http://localhost.evil:5173"));
        let tunnel = h(&[("Host", host), ("Upgrade", "websocket"), ("x-opencode-browser-ticket", "t1")]);
        assert!(browser_tunnel("/api/experimental/browser/tunnel", &tunnel, host));
        assert!(!browser_tunnel("/api/event", &tunnel, host));
        assert!(!browser_tunnel("/api/experimental/browser/tunnel", &h(&[("Host", host), ("Upgrade", "websocket")]), host));
        assert_eq!(rewrite_query("a=1&auth_token=x", "b2M6cA=="), "a=1&auth_token=b2M6cA%3D%3D");
        assert_eq!(rewrite_query("", "x"), "");
    }

    #[test]
    fn credentials_are_swapped_only_for_the_placeholder() {
        assert_eq!(rewrite_authorization("Bearer ph", "ph", "obs_key").as_deref(), Some("Bearer obs_key"));
        assert_eq!(rewrite_authorization("Bearer other", "ph", "obs_key"), None);
        let basic = format!("Basic {}", STANDARD.encode("x-access-token:ph"));
        let swapped = rewrite_authorization(&basic, "ph", "obs_key").unwrap();
        assert_eq!(STANDARD.decode(swapped.strip_prefix("Basic ").unwrap()).unwrap(), b"x-access-token:obs_key");
        assert_eq!(rewrite_authorization(&format!("Basic {}", STANDARD.encode("u:nope")), "ph", "k"), None);
        assert_eq!(rewrite_authorization("Bearer ph extra", "ph", "k"), None);
        assert!(holds_placeholder(&h(&[("x-api-key", "ph")]), "ph"));
        assert!(!holds_placeholder(&h(&[("x-api-key", "obm_real")]), "ph"));
    }

    #[test]
    fn a_turn_reaches_only_what_it_builds() {
        assert!(platform_path_allowed("/v1/apps/crm/deployments", "acme", &["crm"]));
        assert!(platform_path_allowed("/git/acme/crm.git/info/refs", "acme", &["crm"]));
        assert!(!platform_path_allowed("/git/acme/hr.git/info/refs", "acme", &["crm"]));
        assert!(platform_path_allowed("/git/acme/hr.git/info/refs", "acme", &["crm", "hr"]));
        assert!(!platform_path_allowed("/git/other/crm.git/info/refs", "acme", &["crm"]));
        assert!(!platform_path_allowed("/git/acme/crm.git/../hr.git/info/refs", "acme", &["crm"]));
        assert!(platform_path_allowed("/sdk/openbase-app-sdk-1.2.0.tgz", "acme", &["crm"]));
        assert!(!platform_path_allowed("/sdk/../secret.tgz", "acme", &["crm"]));
        assert!(!platform_path_allowed("/api/admin/hosted-building", "acme", &["crm"]));
    }

    #[test]
    fn projects_stay_in_the_workspace_folder() {
        let root = Path::new("/home/mia/OpenBuild/Acme");
        assert!(within(root, "/home/mia/OpenBuild/Acme"));
        assert!(within(root, "/home/mia/OpenBuild/Acme/crm"));
        assert!(!within(root, "/home/mia/OpenBuild/Acme/../Other/crm"));
        assert!(!within(root, "/home/mia/OpenBuild/AcmeX"));
        assert!(!within(root, "/home/mia"));
        assert!(!within(root, "crm"));
        let q = "location%5Bdirectory%5D=%2Fhome%2Fmia%2FOpenBuild%2FAcme%2Fcrm&x=1";
        assert_eq!(named_directory(&[], q).as_deref(), Some("/home/mia/OpenBuild/Acme/crm"));
        assert_eq!(named_directory(&h(&[("x-opencode-directory", "%2Ftmp")]), "").as_deref(), Some("/tmp"));
        assert_eq!(named_directory(&[], "a=1"), None);
        assert_eq!(named_directory(&[], "location%5Bdirectory%5D="), None);
        assert_eq!(named_directory(&h(&[("x-opencode-directory", "")]), ""), None);
    }

    #[test]
    fn prompts_and_models() {
        assert_eq!(prompt_session("POST", "/api/session/ses_1/prompt"), Some("ses_1"));
        assert_eq!(prompt_session("GET", "/api/session/ses_1/prompt"), None);
        assert_eq!(prompt_session("POST", "/api/session/a/b/prompt"), None);
        assert_eq!(prompt_text(br#"{"text":"  Eine Urlaubsliste  ","files":[]}"#).as_deref(), Some("Eine Urlaubsliste"));
        assert_eq!(prompt_text(br#"{"text":"  "}"#), None);
        let body = gateway_body(br#"{"model":"openbuild","max_tokens":10}"#, "claude-opus-5-6", SMALL_MODEL).unwrap();
        assert!(String::from_utf8(body).unwrap().contains(r#""model":"claude-opus-5-6""#));
        let small = gateway_body(br#"{"model":"openbuild-small"}"#, "claude-opus-5-6", SMALL_MODEL).unwrap();
        assert!(String::from_utf8(small).unwrap().contains(SMALL_MODEL));
        let other = gateway_body(br#"{"model":"gpt-9"}"#, "claude-sonnet-5-6", SMALL_MODEL).unwrap();
        assert!(String::from_utf8(other).unwrap().contains("claude-sonnet-5-6"));
        // A workspace that chose one model builds and does its side tasks with it.
        let chosen = gateway_body(br#"{"model":"openbuild-small"}"#, "gpt-6-3-astra", "gpt-6-3-astra").unwrap();
        assert!(String::from_utf8(chosen).unwrap().contains(r#""model":"gpt-6-3-astra""#));
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("a%20b+c%2F"), "a b c/");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }
}
