//! How mail and bookings are grouped for the screen, as OpenMail's web screens group them: the
//! mail of one conversation in one row, the legs of one journey in one card.

use crate::model::{BookingItem, Summary};
use crate::time;
use crate::view::{BookingKind, ListFilters};

/// One row of the list: the conversation's mail on screen, newest first.
pub struct Conversation<'a> {
    pub workspace: &'a str,
    pub members: Vec<(&'a Summary, i64)>,
}

impl Conversation<'_> {
    pub fn lead(&self) -> (&Summary, i64) {
        self.members[0]
    }

    pub fn keeps(&self, filters: &ListFilters) -> bool {
        (!filters.unread || self.members.iter().any(|(m, _)| !m.seen))
            && (!filters.flagged || self.members.iter().any(|(m, _)| m.flagged))
            && (!filters.attachments || self.members.iter().any(|(m, _)| m.has_attachments))
    }
}

/// Groups a newest-first list into conversations, per workspace; drafts and mail without a
/// conversation stay on their own.
pub fn conversations<'a>(items: &[(&'a str, &'a Summary, i64)]) -> Vec<Conversation<'a>> {
    let mut out: Vec<Conversation<'a>> = Vec::new();
    for (workspace, m, date) in items {
        let joins = !m.draft && !m.thread_id.is_empty();
        let known = joins
            .then(|| out.iter().position(|c| c.workspace == *workspace && !c.members[0].0.draft && c.members[0].0.thread_id == m.thread_id))
            .flatten();
        match known {
            Some(i) => out[i].members.push((m, *date)),
            None => out.push(Conversation { workspace, members: vec![(m, *date)] }),
        }
    }
    out
}

/// Who wrote in a conversation, oldest first, by first name: "Jonas, me, Mia"; more than three
/// keep the first and the last two.
pub fn writers(members: &[(&Summary, i64)], own: &[String], me: &str) -> String {
    let mut names: Vec<String> = Vec::new();
    for (m, _) in members.iter().rev() {
        let name = match m.from.first() {
            Some(p) if own.iter().any(|o| o.eq_ignore_ascii_case(&p.address)) => me.to_string(),
            Some(p) => p.display().split_whitespace().next().unwrap_or_default().to_string(),
            None => continue,
        };
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    if names.len() > 3 {
        let tail = names.split_off(names.len() - 2);
        names.truncate(1);
        names.push("…".into());
        names.extend(tail);
    }
    names.join(", ")
}

const DAY: i64 = 24 * 3600;

/// Legs of one booking that follow each other within a day form one journey, like outbound
/// and return; every other item stands alone.
pub fn journeys(items: &[BookingItem]) -> Vec<Vec<&BookingItem>> {
    let mut out: Vec<Vec<&BookingItem>> = Vec::new();
    for item in items {
        let joins = out.last().and_then(|g| g.last()).is_some_and(|prev| {
            BookingKind::of(&item.kind).leg()
                && BookingKind::of(&prev.kind).leg()
                && prev.confirmation.as_deref().unwrap_or_default() == item.confirmation.as_deref().unwrap_or_default()
                && time::seconds(&item.start) - time::seconds(prev.end.as_deref().unwrap_or(&prev.start)) < DAY
                && match (prev.to.as_ref().and_then(|p| p.code.as_deref()), item.from.as_ref().and_then(|p| p.code.as_deref())) {
                    (Some(a), Some(b)) => a == b,
                    _ => true,
                }
        });
        match out.last_mut() {
            Some(group) if joins => group.push(item),
            _ => out.push(vec![item]),
        }
    }
    out
}

/// "Hamburg – Lisbon" for a journey, the title of anything else.
pub fn journey_title(legs: &[&BookingItem]) -> String {
    let (Some(first), Some(last)) = (legs.first(), legs.last()) else { return String::new() };
    if BookingKind::of(&first.kind).leg()
        && let (Some(from), Some(to)) = (&first.from, &last.to)
    {
        return format!("{} – {}", from.city.clone().unwrap_or_else(|| from.name.clone()), to.city.clone().unwrap_or_else(|| to.name.clone()));
    }
    first.title.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{BookingPlace, Person};

    fn mail(uid: u32, thread: &str, from: &str) -> Summary {
        Summary {
            mailbox: "INBOX".into(),
            uid,
            thread_id: thread.into(),
            from: vec![Person { name: from.into(), address: format!("{}@x.example", from.to_lowercase()) }],
            ..Default::default()
        }
    }

    #[test]
    fn mail_of_one_conversation_shares_a_row_per_workspace() {
        let (a, b, c, d) = (mail(4, "t1", "Jonas Weber"), mail(3, "t2", "Mia"), mail(2, "t1", "Anna"), mail(1, "t1", "Lea"));
        let mut draft = mail(5, "t1", "Anna");
        draft.draft = true;
        let items = [("w", &draft, 5), ("w", &a, 4), ("w", &b, 3), ("w", &c, 2), ("v", &d, 1)];
        let rows = conversations(&items);
        let uids: Vec<Vec<u32>> = rows.iter().map(|r| r.members.iter().map(|(m, _)| m.uid).collect()).collect();
        assert_eq!(uids, [vec![5], vec![4, 2], vec![3], vec![1]], "the draft stays alone; t1 of another workspace is another row");
        assert_eq!(writers(&rows[1].members, &["anna@x.example".into()], "me"), "me, Jonas");
    }

    #[test]
    fn filters_keep_conversations_with_a_matching_mail() {
        let (mut a, b) = (mail(2, "t", "A"), mail(1, "t", "B"));
        a.seen = true;
        let items = [("w", &a, 2), ("w", &b, 1)];
        let rows = conversations(&items);
        assert!(rows[0].keeps(&ListFilters { unread: true, ..Default::default() }), "b is unread");
        assert!(!rows[0].keeps(&ListFilters { attachments: true, ..Default::default() }));
    }

    #[test]
    fn many_writers_keep_the_first_and_the_last_two() {
        let ms: Vec<Summary> = ["Eve", "Dan", "Cat", "Bob", "Ada"].iter().enumerate().map(|(i, n)| mail(i as u32, "t", n)).collect();
        let members: Vec<(&Summary, i64)> = ms.iter().map(|m| (m, 0)).collect();
        assert_eq!(writers(&members, &[], "me"), "Ada, …, Dan, Eve");
    }

    fn leg(key: &str, from: &str, to: &str, start: &str, end: &str) -> BookingItem {
        let place = |code: &str| Some(BookingPlace { code: Some(code.into()), name: code.into(), city: Some(format!("{code} city")), address: None });
        BookingItem {
            key: key.into(),
            kind: "flight".into(),
            start: start.into(),
            end: Some(end.into()),
            from: place(from),
            to: place(to),
            confirmation: Some("ABC".into()),
            ..Default::default()
        }
    }

    #[test]
    fn connecting_flights_form_one_journey_and_the_return_another() {
        let items = [
            leg("1", "HAM", "FRA", "2026-12-10T06:00:00Z", "2026-12-10T07:00:00Z"),
            leg("2", "FRA", "LIS", "2026-12-10T09:00:00Z", "2026-12-10T12:00:00Z"),
            leg("3", "LIS", "HAM", "2026-12-17T13:00:00Z", "2026-12-17T18:00:00Z"),
        ];
        let groups = journeys(&items);
        assert_eq!(groups.iter().map(Vec::len).collect::<Vec<_>>(), [2, 1]);
        assert_eq!(journey_title(&groups[0]), "HAM city – LIS city");
    }
}
