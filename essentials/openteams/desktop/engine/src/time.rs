//! Times as the conversation shows them, in the computer's time zone and in German, the same
//! words as the web app.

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

const WEEKDAYS: [&str; 7] = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const MONTHS: [&str; 12] = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

pub fn date_label(d: jiff::civil::Date, today: jiff::civil::Date) -> String {
    if d == today {
        return "Heute".into();
    }
    if today.yesterday().ok() == Some(d) {
        return "Gestern".into();
    }
    let weekday = WEEKDAYS[d.weekday().to_monday_zero_offset() as usize];
    let month = MONTHS[(d.month() - 1) as usize];
    if d.year() == today.year() { format!("{weekday}, {}. {month}", d.day()) } else { format!("{weekday}, {}. {month} {}", d.day(), d.year()) }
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
    format!("{}, {} Uhr", day_label(at), clock(at))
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
        assert_eq!(date_label(today, today), "Heute");
        assert_eq!(date_label(jiff::civil::date(2026, 11, 14), today), "Gestern");
        assert_eq!(date_label(jiff::civil::date(2026, 11, 11), today), "Mittwoch, 11. November");
        assert_eq!(date_label(jiff::civil::date(2025, 3, 3), today), "Montag, 3. März 2025");
    }

    #[test]
    fn groups_break_after_five_minutes() {
        assert_eq!(seconds_between("2026-11-15T10:00:00Z", "2026-11-15T10:04:59Z"), Some(299));
        assert_eq!(seconds_between("x", "2026-11-15T10:04:59Z"), None);
    }
}
