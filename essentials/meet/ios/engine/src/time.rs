//! Instants as the app sends them (ISO 8601 in UTC) and as the app on the phone draws them
//! (seconds since 1970, formatted in the person's time zone there).

use std::str::FromStr;

/// Seconds since 1970 of an instant, or of the start of a date (UTC); 0 when it is neither.
pub fn seconds(iso: &str) -> i64 {
    let iso = iso.trim();
    if let Ok(t) = jiff::Timestamp::from_str(iso) {
        return t.as_second();
    }
    jiff::civil::Date::from_str(iso)
        .ok()
        .and_then(|d| d.to_zoned(jiff::tz::TimeZone::UTC).ok())
        .map(|z| z.timestamp().as_second())
        .unwrap_or_default()
}

/// An instant as the app's actions take it.
pub fn iso(seconds: i64) -> String {
    jiff::Timestamp::from_second(seconds).map(|t| t.to_string()).unwrap_or_default()
}

/// Now, as the app's records keep it.
pub fn stamp() -> String {
    jiff::Timestamp::now().to_string()
}

/// The time of day of an instant in the phone's time zone, for the meeting chat.
pub fn clock(at: &str) -> String {
    at.parse::<jiff::Timestamp>().ok().map(|t| t.to_zoned(jiff::tz::TimeZone::system()).strftime("%H:%M").to_string()).unwrap_or_default()
}

pub fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #[test]
    fn instants_and_dates_read() {
        assert_eq!(super::seconds("1970-01-01T00:01:00Z"), 60);
        assert_eq!(super::seconds("1970-01-01T00:01:00.250Z"), 60);
        assert_eq!(super::seconds("1970-01-02"), 86_400);
        assert_eq!(super::seconds("not a date"), 0);
        assert_eq!(super::iso(60), "1970-01-01T00:01:00Z");
    }
}
