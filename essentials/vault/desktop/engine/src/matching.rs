use serde_json::{Map, Value};
use url::{Host, Url};

use crate::item::{Contents, Kind};
use crate::totp;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceKind {
    Domain,
    Url,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Site {
    secure: bool,
    host: String,
    port: Option<u16>,
    domain: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub host: String,
    pub username: String,
    pub record: String,
    pub has_password: bool,
    pub has_one_time_code: bool,
}

fn parse(url: &Url) -> Option<Site> {
    let secure = match url.scheme() {
        "https" => true,
        "http" => false,
        _ => return None,
    };
    let (host, domain) = match url.host()? {
        Host::Domain(name) => {
            let host = name.trim_end_matches('.').to_ascii_lowercase();
            let domain = psl::domain(host.as_bytes())
                .filter(|domain| domain.suffix().is_known())
                .and_then(|domain| std::str::from_utf8(domain.as_bytes()).ok().map(String::from));
            (host, domain)
        }
        Host::Ipv4(ip) => (ip.to_string(), None),
        Host::Ipv6(ip) => (format!("[{ip}]"), None),
    };
    if host.is_empty() {
        return None;
    }
    Some(Site { secure, host, port: url.port_or_known_default(), domain })
}

pub fn site(text: &str) -> Option<Site> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    if text.contains("://") {
        return parse(&Url::parse(text).ok()?);
    }
    let url = Url::parse(&format!("https://{text}")).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    parse(&url)
}

pub fn service(kind: ServiceKind, identifier: &str) -> Option<Site> {
    match kind {
        ServiceKind::Domain if !identifier.contains("://") && !identifier.contains('/') => site(identifier).filter(|s| s.secure),
        ServiceKind::Domain => None,
        ServiceKind::Url => site(identifier).filter(|_| identifier.contains("://")),
    }
}

pub fn matches(item: &Site, page: &Site) -> bool {
    if item.secure != page.secure {
        return false;
    }
    match (&item.domain, &page.domain) {
        (Some(a), Some(b)) => a == b,
        _ => item.host == page.host && item.port == page.port,
    }
}

pub fn sites(contents: &Contents) -> Vec<Site> {
    let mut found: Vec<Site> = Vec::new();
    for site in std::iter::once(&contents.url).chain(contents.urls.iter().map(|link| &link.url)).filter_map(|url| site(url)) {
        if !found.contains(&site) {
            found.push(site);
        }
    }
    found
}

pub const URL_FILL: &str = "urlMatch";
pub const LINK_FILL: &str = "match";

pub fn fill_rule(value: Option<&Value>) -> &'static str {
    match value.and_then(Value::as_str) {
        Some("host") => "host",
        Some("never") => "never",
        _ => "",
    }
}

pub fn set_fill_rule(extra: &mut Map<String, Value>, key: &str, rule: &str) {
    match rule {
        "host" | "never" => {
            extra.insert(key.into(), Value::from(rule));
        }
        _ => {
            extra.remove(key);
        }
    }
}

fn ruled(url: &str, rule: Option<&Value>) -> Option<Site> {
    match fill_rule(rule) {
        "never" => None,
        "host" => site(url).map(|site| Site { domain: None, ..site }),
        _ => site(url),
    }
}

pub fn fill_sites(contents: &Contents) -> Vec<Site> {
    let mut found: Vec<Site> = Vec::new();
    let links =
        std::iter::once((&contents.url, contents.extra.get(URL_FILL))).chain(contents.urls.iter().map(|link| (&link.url, link.extra.get(LINK_FILL))));
    for site in links.filter_map(|(url, rule)| ruled(url, rule)) {
        if !found.contains(&site) {
            found.push(site);
        }
    }
    found
}

pub fn fits(contents: &Contents, pages: &[Site]) -> bool {
    contents.kind == Kind::Login && fill_sites(contents).iter().any(|item| pages.iter().any(|page| matches(item, page)))
}

pub fn host(site: &Site) -> &str {
    &site.host
}

pub fn record(workspace: &str, vault: &str, item: &str) -> String {
    format!("{workspace}/{vault}/{item}")
}

pub fn split(record: &str) -> Option<(&str, &str, &str)> {
    let mut parts = record.splitn(3, '/');
    let (workspace, vault, item) = (parts.next()?, parts.next()?, parts.next()?);
    (!workspace.is_empty() && !vault.is_empty() && !item.is_empty() && !item.contains('/')).then_some((workspace, vault, item))
}

pub fn identities<'a>(workspace: &str, logins: impl IntoIterator<Item = (&'a str, &'a str, &'a Contents)>) -> Vec<Identity> {
    let mut out = Vec::new();
    for (vault, item, contents) in logins {
        let has_password = !contents.password.is_empty();
        let has_one_time_code = totp::parse(&contents.totp).is_some();
        if contents.kind != Kind::Login || !(has_password || has_one_time_code) {
            continue;
        }
        let mut hosts: Vec<String> = Vec::new();
        for site in fill_sites(contents) {
            if hosts.contains(&site.host) {
                continue;
            }
            out.push(Identity {
                host: site.host.clone(),
                username: contents.username.clone(),
                record: record(workspace, vault, item),
                has_password,
                has_one_time_code,
            });
            hosts.push(site.host);
        }
    }
    out
}
