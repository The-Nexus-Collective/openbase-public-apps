use std::fs;
use std::net::IpAddr;
use std::time::{Duration, SystemTime};

use url::Url;

use crate::icons::{FOUND_FOR, INLINE_BYTES, MISSING_FOR, Source, cached, clear, host, icon, image, public, sources, store};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

fn page() -> Url {
    Url::parse("https://www.example.com/start/").unwrap()
}

fn remote(url: &str) -> Source {
    Source::Remote(Url::parse(url).unwrap())
}

#[test]
fn hosts_come_from_public_domains_only() {
    assert_eq!(host("https://GitHub.com/login"), Some("github.com".into()));
    assert_eq!(host("github.com"), Some("github.com".into()));
    assert_eq!(host("http://intranet.example.com/a?b"), Some("intranet.example.com".into()));
    assert_eq!(host("https://example.co.uk:443/"), Some("example.co.uk".into()));
    assert_eq!(host("example.com."), Some("example.com".into()));
    for refused in [
        "",
        "http://192.168.1.1",
        "https://10.0.0.8/",
        "https://[::1]/",
        "localhost",
        "https://localhost:3000",
        "printer.local",
        "nas.lan",
        "intranet",
        "https://example.com:8443/",
        "ftp://example.com",
        "https://someone@example.com/",
        "otpauth://totp/x",
    ] {
        assert_eq!(host(refused), None, "{refused}");
    }
}

#[test]
fn only_public_addresses_are_dialled() {
    for allowed in ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946", "::ffff:93.184.216.34"] {
        assert!(public(allowed.parse::<IpAddr>().unwrap()), "{allowed}");
    }
    for refused in [
        "127.0.0.1",
        "10.1.2.3",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "255.255.255.255",
        "224.0.0.1",
        "198.18.0.1",
        "::1",
        "::",
        "fe80::1",
        "fd00::1",
        "::ffff:127.0.0.1",
        "ff02::1",
    ] {
        assert!(!public(refused.parse::<IpAddr>().unwrap()), "{refused}");
    }
}

#[test]
fn apple_touch_icon_and_large_icons_come_first() {
    let html = r#"<!doctype html><html><head>
        <link rel="stylesheet" href="/site.css">
        <link rel="icon" href="/small.png" sizes="16x16">
        <LINK REL="shortcut icon" HREF="favicon-plain.ico">
        <link rel=icon href=/big.png sizes="32x32 96x96">
        <link href="/touch.png" rel="apple-touch-icon">
        </head><body><link rel="icon" href="/late.png"></body></html>"#;
    assert_eq!(
        sources(html, &page(), "example.com"),
        vec![
            remote("https://www.example.com/touch.png"),
            remote("https://www.example.com/big.png"),
            remote("https://www.example.com/start/favicon-plain.ico"),
            remote("https://example.com/favicon.ico"),
        ]
    );
}

#[test]
fn svg_cross_scheme_and_empty_hrefs_are_skipped() {
    let html = r#"<head>
        <link rel="icon" type="image/svg+xml" href="/logo.svg">
        <link rel="icon" href="/mark.SVG?v=2">
        <link rel="icon" href="http://example.com/plain.png">
        <link rel="icon" href="javascript:alert(1)">
        <link rel="icon" href="">
        <link rel="icon" href="//cdn.example.net/a.png?x=1&amp;y=2">
        <linkage rel="icon" href="/not-a-link.png">
    </head>"#;
    assert_eq!(
        sources(html, &page(), "example.com"),
        vec![remote("https://cdn.example.net/a.png?x=1&y=2"), remote("https://example.com/favicon.ico")]
    );
}

#[test]
fn small_inline_icons_are_kept_and_large_ones_refused() {
    let small = format!(r#"<link rel="icon" href="data:image/png;base64,{}">"#, "iVBORw0KGgo=");
    assert_eq!(sources(&small, &page(), "example.com")[0], Source::Inline(b"\x89PNG\r\n\x1a\n".to_vec()));
    let large = format!(r#"<link rel="icon" href="data:image/png;base64,{}">"#, "A".repeat(INLINE_BYTES * 2));
    assert_eq!(sources(&large, &page(), "example.com"), vec![remote("https://example.com/favicon.ico")]);
}

#[test]
fn at_most_three_links_are_tried_before_the_fallback() {
    let html: String = (1..=6).map(|n| format!(r#"<link rel="icon" sizes="{n}00x{n}00" href="/{n}.png">"#)).collect();
    let found = sources(&html, &page(), "example.com");
    assert_eq!(
        found,
        vec![
            remote("https://www.example.com/6.png"),
            remote("https://www.example.com/5.png"),
            remote("https://www.example.com/4.png"),
            remote("https://example.com/favicon.ico"),
        ]
    );
}

#[test]
fn broken_markup_does_not_stop_parsing() {
    for html in ["<link", "<link rel=", "<link rel='icon' href='/a.png'", "<link =x rel=icon href=/a.png>", "<head><link/></head>"] {
        let found = sources(html, &page(), "example.com");
        assert_eq!(found.last(), Some(&remote("https://example.com/favicon.ico")), "{html}");
    }
}

#[test]
fn only_real_images_count() {
    assert!(image(PNG));
    assert!(image(&[0xff, 0xd8, 0xff, 0xe0]));
    assert!(image(b"GIF89a"));
    assert!(image(&[0, 0, 1, 0, 2, 0]));
    assert!(image(b"RIFF\x10\0\0\0WEBPVP8 "));
    assert!(!image(b"<!doctype html>"));
    assert!(!image(b"<svg xmlns='http://www.w3.org/2000/svg'/>"));
    assert!(!image(b""));
}

#[test]
fn the_cache_keeps_icons_and_misses_for_their_own_time() {
    let dir = tempfile::tempdir().unwrap();
    let icons = dir.path().join("icons");
    let now = SystemTime::now();
    assert_eq!(cached(&icons, "example.com", now), None);

    store(&icons, "example.com", Some(PNG));
    store(&icons, "missing.example.com", None);
    assert_eq!(cached(&icons, "example.com", now), Some(Some(PNG.to_vec())));
    assert_eq!(cached(&icons, "missing.example.com", now), Some(None));

    let later = now + MISSING_FOR + Duration::from_secs(60);
    assert_eq!(cached(&icons, "example.com", later), Some(Some(PNG.to_vec())));
    assert_eq!(cached(&icons, "missing.example.com", later), None);
    assert_eq!(cached(&icons, "example.com", now + FOUND_FOR + Duration::from_secs(60)), None);

    let names: Vec<String> = fs::read_dir(&icons).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    assert!(names.iter().all(|name| name.len() == 64 && !name.contains("example")), "{names:?}");

    clear(&icons);
    assert_eq!(cached(&icons, "example.com", now), None);
    assert!(!icons.exists());
}

#[test]
fn a_damaged_cache_entry_is_not_an_icon() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path(), "example.com", Some(b"<html>"));
    assert_eq!(cached(dir.path(), "example.com", SystemTime::now()), None);
}

#[test]
fn icons_are_fetched_only_for_canonical_hosts() {
    let dir = tempfile::tempdir().unwrap();
    for refused in ["localhost", "192.168.1.1", "Example.com", "example.com:8443", "https://example.com", "printer.local"] {
        assert_eq!(icon(dir.path(), refused), None, "{refused}");
    }
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn a_cached_icon_needs_no_network() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path(), "example.com", Some(PNG));
    store(dir.path(), "missing.example.com", None);
    let expected = if cfg!(feature = "walkthrough") { None } else { Some(PNG.to_vec()) };
    assert_eq!(icon(dir.path(), "example.com"), expected);
    assert_eq!(icon(dir.path(), "missing.example.com"), None);
}
