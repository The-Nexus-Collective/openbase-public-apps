use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::Value;

use crate::field_kinds::{date_valid, parse_expiry};
use crate::item::{Contents, Kind};
use crate::item_types::metas;
use crate::matching;

pub const SOON_DAYS: i64 = 30;
pub const EXPIRY_IDS: [&str; 3] = ["expiry", "expires", "expiry_date"];
pub const EXPIRY_ALERT: &str = "expiryAlert";

pub const BREACHED: &str = "breached";
pub const REUSED: &str = "reused";
pub const WEAK: &str = "weak";
pub const UNSECURED: &str = "unsecured";
pub const TWO_FACTOR: &str = "twoFactorAvailable";
pub const PASSKEY: &str = "passkeyAvailable";
pub const SHARED_AFTER_REMOVAL: &str = "sharedAfterRemoval";
pub const WEAK_BESIDE_PASSKEY: &str = "weakBesidePasskey";
pub const EXPIRED: &str = "expired";
pub const EXPIRING: &str = "expiring";
pub const DUPLICATES: &str = "duplicates";

#[derive(Deserialize)]
struct PasskeyList {
    domains: Vec<String>,
}

#[derive(Deserialize)]
struct TwoFactorList {
    sites: BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct Sites {
    passkeys: PasskeyList,
    #[serde(rename = "twoFactor")]
    two_factor: TwoFactorList,
}

type Lists = (BTreeSet<String>, BTreeMap<String, String>);

static SITES: LazyLock<Lists> = LazyLock::new(|| {
    serde_json::from_str::<Sites>(include_str!("../../../src/watchtower-sites.json"))
        .map(|sites| (sites.passkeys.domains.into_iter().collect(), sites.two_factor.sites))
        .unwrap_or_default()
});

pub(crate) fn listed<T>(host: &str, find: impl Fn(&str) -> Option<T>) -> Option<T> {
    let mut rest = host;
    loop {
        if let Some(found) = find(rest) {
            return Some(found);
        }
        let (_, parent) = rest.split_once('.')?;
        if !parent.contains('.') {
            return None;
        }
        rest = parent;
    }
}

pub fn offers_passkeys(contents: &Contents) -> bool {
    matching::sites(contents).iter().any(|site| listed(matching::host(site), |host| SITES.0.contains(host).then_some(())).is_some())
}

pub fn two_factor_setup(contents: &Contents) -> Option<String> {
    matching::sites(contents).iter().find_map(|site| listed(matching::host(site), |host| SITES.1.get(host).cloned()))
}

pub fn has_one_time_code(contents: &Contents) -> bool {
    !contents.totp.trim().is_empty()
        || contents
            .sections
            .iter()
            .zip(metas(contents))
            .any(|(section, row)| section.fields.iter().zip(row).any(|(field, meta)| meta.kind == "otp" && !field.value.trim().is_empty()))
}

pub fn two_factor_available(contents: &Contents) -> Option<String> {
    (contents.kind == Kind::Login && !contents.password.is_empty() && !has_one_time_code(contents)).then(|| two_factor_setup(contents)).flatten()
}

pub fn days(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year - era * 400;
    let shifted = (month + 9) % 12;
    let of_year = (153 * shifted + 2) / 5 + day - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}

pub fn date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let of_era = z - era * 146_097;
    let year_of_era = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * of_year + 2) / 153;
    let day = of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 { shifted + 3 } else { shifted - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

pub fn today() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).ok().and_then(|since| i64::try_from(since.as_secs() / 86_400).ok()).unwrap_or_default()
}

pub fn parse_day(text: &str) -> Option<i64> {
    let text = text.trim();
    if !date_valid(text) {
        return None;
    }
    let part = |range: std::ops::Range<usize>| text[range].parse::<i64>().ok();
    Some(days(part(0..4)?, part(5..7)?, part(8..10)?))
}

fn last_day(kind: &str, value: &str) -> Option<i64> {
    match kind {
        "date" => parse_day(value),
        "expiry" => parse_expiry(value).map(|(month, year)| {
            let (year, month) = (i64::from(year), i64::from(month));
            if month == 12 { days(year + 1, 1, 1) - 1 } else { days(year, month + 1, 1) - 1 }
        }),
        _ => None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Expiry {
    pub date: String,
    pub expired: bool,
}

pub fn expiry(contents: &Contents, today: i64) -> Option<Expiry> {
    let metas = metas(contents);
    contents
        .sections
        .iter()
        .zip(&metas)
        .flat_map(|(section, row)| section.fields.iter().zip(row))
        .filter(|(field, meta)| EXPIRY_IDS.contains(&meta.id.as_str()) || field.extra.get(EXPIRY_ALERT) == Some(&Value::Bool(true)))
        .filter_map(|(field, meta)| last_day(&meta.kind, &field.value))
        .min()
        .filter(|day| *day <= today + SOON_DAYS)
        .map(|day| Expiry { date: date(day), expired: day < today })
}

pub fn duplicate_key(contents: &Contents) -> Option<String> {
    let username = contents.username.trim().to_lowercase();
    if contents.kind != Kind::Login || username.is_empty() {
        return None;
    }
    let site = matching::sites(contents).into_iter().next()?;
    let host = matching::host(&site);
    Some(format!("{}\n{username}", host.strip_prefix("www.").unwrap_or(host)))
}

pub fn unsecured(contents: &Contents) -> bool {
    std::iter::once(&contents.url).chain(contents.urls.iter().map(|link| &link.url)).any(|url| url.trim().to_ascii_lowercase().starts_with("http://"))
}
