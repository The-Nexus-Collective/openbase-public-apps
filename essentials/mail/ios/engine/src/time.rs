//! Instants as the app sends them (ISO 8601 in UTC) and as the app on the phone draws them
//! (seconds since 1970, formatted in the person's language there).

use std::str::FromStr;

/// Seconds since 1970 of an instant, 0 when it is not one.
pub fn seconds(iso: &str) -> i64 {
    jiff::Timestamp::from_str(iso.trim()).map(|t| t.as_second()).unwrap_or_default()
}

pub fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #[test]
    fn instants_read_with_and_without_milliseconds() {
        assert_eq!(super::seconds("1970-01-01T00:01:00Z"), 60);
        assert_eq!(super::seconds("1970-01-01T00:01:00.250Z"), 60);
        assert_eq!(super::seconds("not a date"), 0);
    }
}
