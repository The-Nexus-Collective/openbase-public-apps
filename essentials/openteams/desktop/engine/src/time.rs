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

/// When a status the person sets ends, in the computer's time zone: `Ok(None)` lasts until they
/// change it; a chosen time that has passed is refused.
pub fn status_end(end: &crate::StatusEnd, now: &jiff::Zoned) -> Result<Option<String>, String> {
    use crate::StatusEnd;
    let last_second = |days: i64| {
        let day = now.date().checked_add(jiff::Span::new().days(days)).ok()?;
        day.at(23, 59, 59, 0).to_zoned(now.time_zone().clone()).ok().map(|z| z.timestamp())
    };
    let at = match end {
        StatusEnd::Never => return Ok(None),
        StatusEnd::HalfHour => now.timestamp().checked_add(jiff::Span::new().minutes(30)).ok(),
        StatusEnd::Hour => now.timestamp().checked_add(jiff::Span::new().hours(1)).ok(),
        StatusEnd::Today => last_second(0),
        // Until Sunday night, the end of the week as the web counts it.
        StatusEnd::Week => last_second(6 - i64::from(now.weekday().to_monday_zero_offset())),
        StatusEnd::At { seconds } => jiff::Timestamp::from_second(*seconds).ok(),
    };
    match at {
        Some(t) if t > now.timestamp() => Ok(Some(t.to_string())),
        _ => Err(lang::t().status_in_past.into()),
    }
}

/// "until 08:00", "until Tomorrow, 08:00", "until Friday, November 27, 17:00".
pub fn status_until(at: &str) -> String {
    status_until_in(at, &jiff::Zoned::now())
}

fn status_until_in(at: &str, now: &jiff::Zoned) -> String {
    let Some(z) = at.parse::<jiff::Timestamp>().ok().map(|t| t.to_zoned(now.time_zone().clone())) else {
        return String::new();
    };
    let t = lang::t();
    let clock = z.strftime("%H:%M").to_string();
    let today = now.date();
    let when = if z.date() == today {
        clock
    } else {
        let day = if today.tomorrow().ok() == Some(z.date()) { t.tomorrow.to_string() } else { date_label(z.date(), today) };
        lang::fill(t.day_and_time, &[("day", &day), ("time", &clock)])
    };
    lang::fill(t.status_until, &[("time", &when)])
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
    fn a_status_ends_where_the_person_meant() {
        use crate::StatusEnd;
        let tz = jiff::tz::TimeZone::get("Europe/Berlin").unwrap();
        // Monday, 23 November 2026, 16:46 in Berlin.
        let now = jiff::civil::date(2026, 11, 23).at(16, 46, 0, 0).to_zoned(tz.clone()).unwrap();
        let end = |e: StatusEnd| status_end(&e, &now);
        assert_eq!(end(StatusEnd::Never), Ok(None));
        assert_eq!(end(StatusEnd::Hour), Ok(Some("2026-11-23T16:46:00Z".into())));
        assert_eq!(end(StatusEnd::Today), Ok(Some("2026-11-23T22:59:59Z".into())));
        assert_eq!(end(StatusEnd::Week), Ok(Some("2026-11-29T22:59:59Z".into())));
        let eight = jiff::civil::date(2026, 11, 24).at(8, 0, 0, 0).to_zoned(tz.clone()).unwrap();
        assert_eq!(end(StatusEnd::At { seconds: eight.timestamp().as_second() }), Ok(Some("2026-11-24T07:00:00Z".into())));
        assert!(end(StatusEnd::At { seconds: now.timestamp().as_second() - 60 }).is_err());

        assert_eq!(status_until_in("2026-11-23T19:00:00Z", &now), "bis 20:00");
        assert_eq!(status_until_in("2026-11-24T07:00:00Z", &now), "bis morgen, 08:00 Uhr");
        assert_eq!(status_until_in("2026-11-27T16:00:00Z", &now), "bis Freitag, 27. November, 17:00 Uhr");
    }

    #[test]
    fn groups_break_after_five_minutes() {
        assert_eq!(seconds_between("2026-11-15T10:00:00Z", "2026-11-15T10:04:59Z"), Some(299));
        assert_eq!(seconds_between("x", "2026-11-15T10:04:59Z"), None);
    }
}
