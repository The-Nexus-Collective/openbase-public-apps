use std::collections::BTreeSet;

use crate::backend::{VaultRecord, VersionRecord};
use crate::device::DeviceStore;
use crate::vaults::{Entry, Vaults};

pub type Base = (String, String, u64);

pub fn millis(iso: &str) -> Option<u64> {
    let number = |range: std::ops::Range<usize>| iso.get(range)?.parse::<i64>().ok();
    if !matches!(iso.get(10..11), Some("T" | "t" | " ")) {
        return None;
    }
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let fraction: String = iso.get(19..).unwrap_or("").strip_prefix('.').unwrap_or("").chars().take_while(char::is_ascii_digit).take(3).collect();
    let ms = if fraction.is_empty() { 0 } else { format!("{fraction:0<3}").parse::<i64>().ok()? };
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + ms).ok()
}

pub fn base(created: u64, versions: &[VersionRecord]) -> Option<u64> {
    let mut timed: Vec<(u64, u64, u64)> = versions.iter().filter_map(|v| Some((v.version, millis(&v.at)?, v.key_version))).collect();
    timed.sort_unstable();
    timed.iter().rev().find(|(_, at, _)| *at <= created).or_else(|| timed.first()).map(|(_, _, key_version)| *key_version)
}

pub fn exposed(vault: &VaultRecord, base: Option<u64>) -> bool {
    vault.rotation_required || vault.pending_key_version.is_some() || base.is_some_and(|base| vault.key_version > base)
}

impl<S: DeviceStore> Vaults<S> {
    fn passkey_items(&self) -> Vec<(VaultRecord, String, String, Base)> {
        self.open
            .iter()
            .flat_map(|(vault, opened)| {
                opened.entries.iter().filter_map(move |(id, entry)| match entry {
                    Entry::Item(record, contents) => contents
                        .passkey
                        .as_ref()
                        .map(|p| (opened.held.vault.clone(), record.id.clone(), record.key_id.clone(), (vault.clone(), id.clone(), p.created))),
                    _ => None,
                })
            })
            .collect()
    }

    pub fn learn_bases(&mut self) {
        for (vault, record, key_id, key) in self.passkey_items() {
            if self.bases.contains_key(&key) {
                continue;
            }
            if vault.key_version == 1 {
                self.bases.insert(key, 1);
                continue;
            }
            let Ok(versions) = self.backend.item_history(&vault.id, &record) else { continue };
            let versions: Vec<VersionRecord> = versions.into_iter().filter(|v| v.key_id == key_id).collect();
            if let Some(found) = base(key.2, &versions) {
                self.bases.insert(key, found);
            }
        }
    }

    pub fn exposed(&self) -> BTreeSet<(String, String)> {
        self.passkey_items()
            .into_iter()
            .filter(|(vault, _, _, key)| exposed(vault, self.bases.get(key).copied()))
            .map(|(_, _, _, (vault, item, _))| (vault, item))
            .collect()
    }
}
