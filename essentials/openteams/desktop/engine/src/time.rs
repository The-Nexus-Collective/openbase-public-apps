//! Times as the conversation shows them, in the computer's time zone and the engine's language.

use crate::lang::{self, Lang};

fn zoned(at: &str) -> Option<jiff::Zoned> {
    at.parse::<jiff::Timestamp>().ok().map(|t| t.to_zoned(jiff::tz::TimeZone::system()))
}

pub fn clock(at: &str) -> String {
    zoned(at).map(|z| z.strftime("%H:%M").to_string()).unwrap_or_default()
}

pub fn day_of(at: &str) -> Option<jiff::civil::Date> {
    zoned(at).map(|z| z.date())
}

pub fn seconds_between(a: &str, b: &str) -> Option<i64> {
    let (a, b) = (a.parse::<jiff::Timestamp>().ok()?, b.parse::<jiff::Timestamp>().ok()?);
    Some(b.as_second() - a.as_second())
}

pub fn date_label(d: jiff::civil::Date, today: jiff::civil::Date) -> String {
    date_label_in(lang::current(), d, today)
}

pub fn date_label_in(lang: Lang, d: jiff::civil::Date, today: jiff::civil::Date) -> String {
    let t = lang.texts();
    if d == today {
        return t.today.into();
    }
    if today.yesterday().ok() == Some(d) {
        return t.yesterday.into();
    }
    let weekday = t.weekdays[d.weekday().to_monday_zero_offset() as usize];
    let month = t.months[(d.month() - 1) as usize];
    let (day, year) = (d.day().to_string(), d.year().to_string());
    let template = if d.year() == today.year() { t.date } else { t.date_with_year };
    lang::fill(template, &[("weekday", weekday), ("day", &day), ("month", month), ("year", &year)])
}

pub fn day_label(at: &str) -> String {
    day_of(at).map(|d| date_label(d, jiff::Zoned::now().date())).unwrap_or_default()
}

pub fn short_time(at: &str) -> String {
    match day_of(at) {
        Some(d) if d == jiff::Zoned::now().date() => clock(at),
        Some(d) => format!("{}, {}", date_label(d, jiff::Zoned::now().date()), clock(at)),
        None => String::new(),
    }
}

pub fn long_time(at: &str) -> String {
    lang::fill(lang::t().day_and_time, &[("day", &day_label(at)), ("time", &clock(at))])
}

pub fn now() -> String {
    jiff::Timestamp::now().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_read_like_a_calendar() {
        let today = jiff::civil::date(2026, 11, 15);
        let label = |lang, d| date_label_in(lang, d, today);
        assert_eq!(label(Lang::De, today), "Heute");
        assert_eq!(label(Lang::De, jiff::civil::date(2026, 11, 14)), "Gestern");
        assert_eq!(label(Lang::De, jiff::civil::date(2026, 11, 11)), "Mittwoch, 11. November");
        assert_eq!(label(Lang::De, jiff::civil::date(2025, 3, 3)), "Montag, 3. März 2025");
        assert_eq!(label(Lang::En, jiff::civil::date(2026, 11, 14)), "Yesterday");
        assert_eq!(label(Lang::En, jiff::civil::date(2026, 11, 11)), "Wednesday, November 11");
        assert_eq!(label(Lang::En, jiff::civil::date(2025, 3, 3)), "Monday, March 3, 2025");
        assert_eq!(label(Lang::Pl, jiff::civil::date(2026, 11, 11)), "Środa, 11 listopada");
        assert_eq!(label(Lang::Nb, jiff::civil::date(2026, 11, 11)), "Onsdag 11. november");
    }

    #[test]
    fn groups_break_after_five_minutes() {
        assert_eq!(seconds_between("2026-11-15T10:00:00Z", "2026-11-15T10:04:59Z"), Some(299));
        assert_eq!(seconds_between("x", "2026-11-15T10:04:59Z"), None);
    }
}
