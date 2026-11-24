use std::cmp::Reverse;
use std::fs;
use std::io::{self, Read};
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use sha2::{Digest, Sha256};
use url::{Host, Url};

pub const PAGE_BYTES: u64 = 256 * 1024;
pub const ICON_BYTES: u64 = 256 * 1024;
pub const INLINE_BYTES: usize = 32 * 1024;
pub const FOUND_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);
pub const MISSING_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const REDIRECTS: usize = 3;
const CANDIDATES: usize = 3;
const TIMEOUT: Duration = Duration::from_secs(5);
const AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Remote(Url),
    Inline(Vec<u8>),
}

pub fn host(website: &str) -> Option<String> {
    let text = website.trim();
    if text.is_empty() {
        return None;
    }
    let url = if text.contains("://") { Url::parse(text).ok()? } else { Url::parse(&format!("https://{text}")).ok()? };
    if !matches!(url.scheme(), "https" | "http") || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let Some(Host::Domain(name)) = url.host() else { return None };
    let name = name.trim_end_matches('.').to_ascii_lowercase();
    psl::domain(name.as_bytes()).filter(|domain| domain.suffix().is_known())?;
    Some(name)
}

pub fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || v4.is_multicast()
                || a == 0
                || a >= 240
                || (a == 100 && (64..128).contains(&b))
                || (a == 198 && (18..20).contains(&b))
                || (a == 192 && b == 0 && c == 0))
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public(IpAddr::V4(v4));
            }
            let [first, second, ..] = v6.segments();
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
                || (first == 0x2001 && second == 0x0db8)
                || (first == 0x0064 && second == 0xff9b))
        }
    }
}

pub fn image(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.starts_with(&[0xff, 0xd8, 0xff])
        || bytes.starts_with(b"GIF8")
        || bytes.starts_with(&[0, 0, 1, 0])
        || (bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP")
}

fn attributes(tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = tag;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '/');
        if rest.is_empty() {
            return out;
        }
        let end = rest.find(|c: char| c.is_ascii_whitespace() || c == '=' || c == '/').unwrap_or(rest.len());
        if end == 0 {
            rest = &rest[1..];
            continue;
        }
        let name = rest[..end].to_ascii_lowercase();
        rest = rest[end..].trim_start();
        let mut value = "";
        if let Some(after) = rest.strip_prefix('=') {
            let after = after.trim_start();
            let (found, tail) = match after.chars().next() {
                Some(quote @ ('"' | '\'')) => {
                    let body = &after[1..];
                    let close = body.find(quote).unwrap_or(body.len());
                    (&body[..close], body.get(close + 1..).unwrap_or(""))
                }
                _ => {
                    let close = after.find(|c: char| c.is_ascii_whitespace()).unwrap_or(after.len());
                    after.split_at(close)
                }
            };
            value = found;
            rest = tail;
        }
        out.push((name, value.replace("&amp;", "&")));
    }
}

fn links(html: &str) -> Vec<Vec<(String, String)>> {
    let lower = html.to_ascii_lowercase();
    let stop = ["</head", "<body"].iter().filter_map(|mark| lower.find(mark)).min().unwrap_or(lower.len());
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = lower[at..stop].find("<link") {
        let start = at + found + 5;
        let Some(end) = lower[start..].find('>').map(|end| start + end) else { break };
        if html[start..].starts_with(|c: char| c.is_ascii_whitespace() || c == '/') {
            out.push(attributes(&html[start..end]));
        }
        at = end;
        if at >= stop {
            break;
        }
    }
    out
}

fn size(sizes: &str) -> Option<u32> {
    sizes.split_whitespace().filter_map(|s| s.to_ascii_lowercase().split_once('x').and_then(|(w, _)| w.parse().ok())).max()
}

fn rank(link: &[(String, String)]) -> Option<(u8, Reverse<u32>)> {
    let get = |key: &str| link.iter().find(|(name, _)| name == key).map(|(_, value)| value.as_str());
    let rel = get("rel")?.to_ascii_lowercase();
    let apple = rel.split_whitespace().any(|token| token.starts_with("apple-touch-icon"));
    if !apple && !rel.split_whitespace().any(|token| token == "icon") {
        return None;
    }
    let href = get("href").filter(|href| !href.trim().is_empty())?;
    let svg = get("type").is_some_and(|kind| kind.to_ascii_lowercase().contains("svg"))
        || href.split(['?', '#']).next().is_some_and(|path| path.to_ascii_lowercase().ends_with(".svg"));
    if svg {
        return None;
    }
    let declared = get("sizes").and_then(size);
    Some(match (apple, declared) {
        (true, size) => (0, Reverse(size.unwrap_or(180))),
        (false, Some(size)) if size >= 32 => (1, Reverse(size)),
        (false, None) => (2, Reverse(0)),
        (false, Some(size)) => (3, Reverse(size)),
    })
}

fn inline(url: &Url) -> Option<Vec<u8>> {
    let (meta, data) = url.as_str().strip_prefix("data:")?.split_once(',')?;
    if !meta.to_ascii_lowercase().ends_with(";base64") || data.len() > INLINE_BYTES.div_ceil(3) * 4 {
        return None;
    }
    let bytes = STANDARD.decode(percent_encoding::percent_decode_str(data).collect::<Vec<u8>>()).ok()?;
    Some(bytes).filter(|bytes| bytes.len() <= INLINE_BYTES)
}

fn source(href: &str, page: &Url) -> Option<Source> {
    let url = page.join(href.trim()).ok()?;
    match url.scheme() {
        "https" => Some(Source::Remote(url)),
        "data" => inline(&url).map(Source::Inline),
        _ => None,
    }
}

pub fn sources(html: &str, page: &Url, host: &str) -> Vec<Source> {
    let mut ranked: Vec<_> = links(html)
        .iter()
        .filter_map(|link| {
            let rank = rank(link)?;
            let href = link.iter().find(|(name, _)| name == "href").map(|(_, value)| value.as_str())?;
            Some((rank, source(href, page)?))
        })
        .collect();
    ranked.sort_by_key(|(rank, _)| *rank);
    let mut out: Vec<Source> = Vec::new();
    for (_, found) in ranked {
        if out.len() < CANDIDATES && !out.contains(&found) {
            out.push(found);
        }
    }
    if let Ok(fallback) = Url::parse(&format!("https://{host}/favicon.ico")) {
        let fallback = Source::Remote(fallback);
        if !out.contains(&fallback) {
            out.push(fallback);
        }
    }
    out
}

fn entry(dir: &Path, host: &str) -> PathBuf {
    let digest = Sha256::digest(host.as_bytes());
    dir.join(digest.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

pub fn cached(dir: &Path, host: &str, now: SystemTime) -> Option<Option<Vec<u8>>> {
    let path = entry(dir, host);
    let meta = fs::metadata(&path).ok()?;
    let age = now.duration_since(meta.modified().ok()?).unwrap_or_default();
    let keep = if meta.len() == 0 { MISSING_FOR } else { FOUND_FOR };
    if age > keep {
        return None;
    }
    if meta.len() == 0 {
        return Some(None);
    }
    fs::read(&path).ok().filter(|bytes| image(bytes)).map(Some)
}

pub fn store(dir: &Path, host: &str, icon: Option<&[u8]>) {
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    let path = entry(dir, host);
    let partial = path.with_extension("partial");
    if fs::write(&partial, icon.unwrap_or_default()).is_ok() && fs::rename(&partial, &path).is_err() {
        let _ = fs::remove_file(&partial);
    }
}

pub fn clear(dir: &Path) {
    let _ = fs::remove_dir_all(dir);
}

struct PublicOnly;

impl ureq::Resolver for PublicOnly {
    fn resolve(&self, netloc: &str) -> io::Result<Vec<SocketAddr>> {
        let found: Vec<SocketAddr> = netloc.to_socket_addrs()?.filter(|address| public(address.ip())).collect();
        if found.is_empty() { Err(io::Error::new(io::ErrorKind::AddrNotAvailable, "no public address")) } else { Ok(found) }
    }
}

fn get(agent: &ureq::Agent, url: &Url, limit: u64) -> Option<(Url, Vec<u8>)> {
    let mut url = url.clone();
    for _ in 0..=REDIRECTS {
        if url.scheme() != "https" {
            return None;
        }
        let res = agent.request_url("GET", &url).set("accept", "text/html,image/*;q=0.9,*/*;q=0.8").call().ok()?;
        if (300..400).contains(&res.status()) {
            url = url.join(res.header("location")?).ok()?;
            continue;
        }
        if res.status() != 200 {
            return None;
        }
        let mut body = Vec::new();
        res.into_reader().take(limit + 1).read_to_end(&mut body).ok()?;
        return (body.len() as u64 <= limit).then_some((url, body));
    }
    None
}

fn fetch(host: &str) -> Option<Vec<u8>> {
    let agent = openbase_desktop::agent().redirects(0).timeout(TIMEOUT).user_agent(AGENT).resolver(PublicOnly).build();
    let root = Url::parse(&format!("https://{host}/")).ok()?;
    let found = match get(&agent, &root, PAGE_BYTES) {
        Some((page, html)) => sources(&String::from_utf8_lossy(&html), &page, host),
        None => sources("", &root, host),
    };
    found.into_iter().find_map(|source| {
        match source {
            Source::Inline(bytes) => Some(bytes),
            Source::Remote(url) => get(&agent, &url, ICON_BYTES).map(|(_, bytes)| bytes),
        }
        .filter(|bytes| image(bytes))
    })
}

pub fn icon(dir: &Path, host: &str) -> Option<Vec<u8>> {
    if cfg!(feature = "walkthrough") || self::host(host).as_deref() != Some(host) {
        return None;
    }
    if let Some(known) = cached(dir, host, SystemTime::now()) {
        return known;
    }
    let found = fetch(host);
    store(dir, host, found.as_deref());
    found
}
