use crate::view::BusySpan;

/// The first quarter-hour with room for this appointment. Only suggest times in
/// the window for which the editor has actually fetched availability.
#[uniffi::export]
pub fn next_guest_slot(start: i64, end: i64, mut busy: Vec<BusySpan>) -> Option<i64> {
    let duration = end - start;
    if duration <= 0 {
        return None;
    }
    busy.sort_by_key(|s| s.start);
    let mut at = start;
    for span in busy {
        if at + duration <= span.start {
            break;
        }
        if span.end > at {
            at = (span.end + 899).div_euclid(900) * 900;
        }
    }
    (at > start && at <= start + 12 * 3600).then_some(at)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_the_whole_event_after_overlapping_commitments() {
        let spans = vec![BusySpan { start: 1900, end: 3100 }, BusySpan { start: 0, end: 1200 }];
        assert_eq!(next_guest_slot(0, 900, spans), Some(3600));
    }

    #[test]
    fn never_suggests_unchecked_hours() {
        assert_eq!(next_guest_slot(0, 900, vec![BusySpan { start: 1, end: 44000 }]), None);
    }
}
