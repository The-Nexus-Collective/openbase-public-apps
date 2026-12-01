use serde_json::json;

use crate::item::parse_contents;
use crate::matching::{ServiceKind, fits, identities, matches, record, service, site, sites, split};

const TABLE: &[(&str, ServiceKind, &str, bool)] = &[
    ("https://example.com", ServiceKind::Domain, "example.com", true),
    ("https://example.com", ServiceKind::Domain, "login.example.com", true),
    ("https://login.example.com/path?q=1", ServiceKind::Domain, "example.com", true),
    ("example.com", ServiceKind::Url, "https://www.example.com/sign-in", true),
    ("EXAMPLE.com.", ServiceKind::Url, "https://Example.COM", true),
    ("https://example.com:8443", ServiceKind::Url, "https://example.com", true),
    ("https://example.com", ServiceKind::Domain, "example.org", false),
    ("https://example.com", ServiceKind::Domain, "example.com.evil.net", false),
    ("https://example.com", ServiceKind::Domain, "notexample.com", false),
    ("https://shop.example.co.uk", ServiceKind::Url, "https://www.example.co.uk/", true),
    ("https://example.co.uk", ServiceKind::Url, "https://other.co.uk/", false),
    ("https://alice.github.io", ServiceKind::Url, "https://bob.github.io/", false),
    ("https://alice.github.io/repo", ServiceKind::Url, "https://alice.github.io/", true),
    ("http://example.com", ServiceKind::Url, "http://example.com/login", true),
    ("http://example.com", ServiceKind::Url, "https://example.com/login", false),
    ("http://example.com", ServiceKind::Domain, "example.com", false),
    ("https://example.com", ServiceKind::Url, "http://example.com/login", false),
    ("example.com", ServiceKind::Url, "http://example.com/login", false),
    ("http://192.168.1.1", ServiceKind::Url, "http://192.168.1.1/admin", true),
    ("http://192.168.1.1:8080", ServiceKind::Url, "http://192.168.1.1/admin", false),
    ("http://192.168.1.1", ServiceKind::Url, "http://192.168.1.10/", false),
    ("https://[::1]:3000", ServiceKind::Url, "https://[::1]:3000/", true),
    ("http://localhost:3000", ServiceKind::Url, "http://localhost:3000/", true),
    ("http://localhost:3000", ServiceKind::Url, "http://localhost:4000/", false),
    ("https://nas.lan", ServiceKind::Url, "https://printer.lan/", false),
    ("https://nas.lan", ServiceKind::Url, "https://nas.lan/", true),
    ("https://bücher.example", ServiceKind::Url, "https://xn--bcher-kva.example/", true),
    ("ftp://example.com", ServiceKind::Url, "https://example.com/", false),
    ("mailto:ana@example.com", ServiceKind::Domain, "example.com", false),
    ("", ServiceKind::Domain, "example.com", false),
    ("https://example.com", ServiceKind::Domain, "https://example.com", false),
    ("https://example.com", ServiceKind::Url, "example.com", false),
    ("https://example.com", ServiceKind::Domain, "", false),
];

#[test]
fn the_registrable_domain_and_the_scheme_decide_a_match() {
    for (item, kind, page, expected) in TABLE {
        let found = match (site(item), service(*kind, page)) {
            (Some(item), Some(page)) => matches(&item, &page),
            _ => false,
        };
        assert_eq!(found, *expected, "{item} against {kind:?} {page}");
    }
}

#[test]
fn any_url_of_a_login_can_match_and_notes_never_do() {
    let login = parse_contents(json!({
        "title": "Bank", "kind": "login", "username": "ana", "password": "pw", "url": "", "notes": "",
        "urls": [{ "label": "Old", "url": "https://old-bank.com" }, { "label": "App", "url": "https://app.bank.com" }]
    }))
    .unwrap();
    let page = |url: &str| vec![service(ServiceKind::Url, url).unwrap()];
    assert!(fits(&login, &page("https://www.bank.com/")));
    assert!(fits(&login, &page("https://old-bank.com/")));
    assert!(!fits(&login, &page("https://bank.org/")));
    let mut note = login.clone();
    note.kind = crate::item::Kind::Note;
    assert!(!fits(&note, &page("https://www.bank.com/")));
}

#[test]
fn a_website_fills_on_its_domain_only_on_its_host_or_never() {
    let login = parse_contents(json!({
        "title": "Bank", "kind": "login", "username": "ana", "password": "pw", "url": "https://login.bank.com", "urlMatch": "host", "notes": "",
        "urls": [{ "label": "Old", "url": "https://old-bank.com", "match": "never" }, { "label": "Shop", "url": "https://shop.com", "match": "domain" }]
    }))
    .unwrap();
    let page = |url: &str| vec![service(ServiceKind::Url, url).unwrap()];
    assert!(fits(&login, &page("https://login.bank.com/sign-in")));
    assert!(!fits(&login, &page("https://www.bank.com/")));
    assert!(!fits(&login, &page("https://old-bank.com/")));
    assert!(fits(&login, &page("https://www.shop.com/")));
    assert_eq!(sites(&login).len(), 3);
    let hosts: Vec<String> = identities("w", [("v", "i", &login)]).into_iter().map(|identity| identity.host).collect();
    assert_eq!(hosts, ["login.bank.com", "shop.com"]);
}

#[test]
fn identities_carry_host_username_and_record_only() {
    let logins = [
        parse_contents(json!({
            "title": "Secret title", "kind": "login", "username": "ana", "password": "hunter2", "url": "https://Login.Example.com/x",
            "notes": "secret notes", "urls": [{ "label": "", "url": "login.example.com" }, { "label": "", "url": "http://example.org" }],
            "totp": "JBSWY3DPEHPK3PXP"
        }))
        .unwrap(),
        parse_contents(json!({ "title": "No URL", "kind": "login", "username": "bo", "password": "pw", "url": "", "notes": "" })).unwrap(),
        parse_contents(json!({ "title": "Nothing", "kind": "login", "username": "cy", "password": "", "url": "https://empty.com", "notes": "" }))
            .unwrap(),
        parse_contents(json!({ "title": "Code only", "kind": "login", "username": "", "password": "", "url": "https://codes.com", "notes": "", "totp": "JBSWY3DPEHPK3PXP" }))
            .unwrap(),
        parse_contents(json!({ "title": "Note", "kind": "note", "username": "", "password": "x", "url": "https://note.com", "notes": "" })).unwrap(),
    ];
    let rows = identities("w", logins.iter().enumerate().map(|(n, c)| ("v", ["a", "b", "c", "d", "e"][n], c)));
    let summary: Vec<(&str, &str, &str, bool, bool)> =
        rows.iter().map(|r| (r.host.as_str(), r.username.as_str(), r.record.as_str(), r.has_password, r.has_one_time_code)).collect();
    assert_eq!(
        summary,
        [("login.example.com", "ana", "w/v/a", true, true), ("example.org", "ana", "w/v/a", true, true), ("codes.com", "", "w/v/d", false, true),]
    );
    let text = format!("{rows:?}");
    for secret in ["Secret title", "hunter2", "secret notes", "JBSWY3DPEHPK3PXP"] {
        assert!(!text.contains(secret));
    }
}

#[test]
fn a_record_names_workspace_vault_and_item() {
    assert_eq!(split(&record("w", "v", "i")), Some(("w", "v", "i")));
    for bad in ["w/v", "w//i", "/v/i", "w/v/", "w/v/i/x", ""] {
        assert_eq!(split(bad), None, "{bad}");
    }
}
