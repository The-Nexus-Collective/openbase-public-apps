//! One list over several folders (every inbox of every workspace), newest first, paged per
//! folder. Each folder answers its newest page and a cursor for older mail. The list shows only
//! what is certainly in order: nothing older than the oldest mail loaded of a folder that has
//! more, since older mail of that folder could still come before it. "More" loads the next page
//! of the folders that hold the list back.

use crate::model::Summary;
use crate::time;

#[derive(Debug, Clone, Default)]
pub struct Source {
    pub workspace: String,
    pub folder: String,
    /// Only the folder's unread mail: what it loaded is not the whole folder, so a list of all
    /// mail does not reuse it, and it is not kept as the folder's mail.
    pub unread: bool,
    pub items: Vec<(Summary, i64)>,
    pub next: Option<u32>,
    /// A page arrived.
    pub loaded: bool,
    /// No older mail.
    pub done: bool,
    pub loading: bool,
    /// Its newest page was asked for while a page was loading: it loads once that one arrived.
    pub again: bool,
    pub failed: bool,
}

impl Source {
    pub fn new(workspace: &str, folder: &str) -> Source {
        Source { workspace: workspace.to_string(), folder: folder.to_string(), ..Default::default() }
    }

    fn oldest(&self) -> Option<i64> {
        self.items.iter().map(|(_, d)| *d).min()
    }

    /// A page of older mail.
    pub fn append(&mut self, items: Vec<Summary>, next: Option<u32>) {
        for s in items {
            if !self.items.iter().any(|(k, _)| k.uid == s.uid && k.mailbox == s.mailbox) {
                let d = time::seconds(&s.date);
                self.items.push((s, d));
            }
        }
        self.next = next;
        self.done = next.is_none();
        self.loaded = true;
        self.loading = false;
        self.failed = false;
        sort(&mut self.items);
    }

    /// The newest page again (new mail arrived, or the app came back): it replaces what the
    /// folder had down to the page's cursor; older pages loaded before stay. Pages follow the
    /// UID, not the date: a mail moved back into the folder is on the newest page with an old
    /// date. When nothing loaded reaches the page, mail between them is unknown, so the older
    /// pages load again.
    pub fn renew(&mut self, items: Vec<Summary>, next: Option<u32>) {
        let reached = next.filter(|edge| self.loaded && self.items.iter().any(|(s, _)| s.uid >= *edge));
        let Some(edge) = reached else {
            self.items.clear();
            self.append(items, next);
            return;
        };
        self.items.retain(|(s, _)| s.uid < edge);
        let (next, done) = if self.items.is_empty() { (next, false) } else { (self.next, self.done) };
        self.append(items, next);
        self.done = done;
    }

    pub fn update(&mut self, mailbox: &str, uid: u32, change: impl Fn(&mut Summary)) {
        if let Some((s, _)) = self.items.iter_mut().find(|(s, _)| s.mailbox == mailbox && s.uid == uid) {
            change(s);
        }
    }

    pub fn remove(&mut self, mailbox: &str, uid: u32) {
        self.items.retain(|(s, _)| !(s.mailbox == mailbox && s.uid == uid));
    }
}

fn sort(items: &mut [(Summary, i64)]) {
    items.sort_by(|(a, da), (b, db)| db.cmp(da).then(b.uid.cmp(&a.uid)));
}

/// Mail older than this may still have mail of another folder before it.
fn watermark(sources: &[Source]) -> Option<i64> {
    sources.iter().filter(|s| s.loaded && !s.done && !s.failed).filter_map(Source::oldest).max()
}

/// What the list shows, in order: the source and the mail.
pub fn merged(sources: &[Source]) -> Vec<(usize, &Summary, i64)> {
    let floor = watermark(sources).unwrap_or(i64::MIN);
    let mut out: Vec<(usize, &Summary, i64)> =
        sources.iter().enumerate().flat_map(|(i, s)| s.items.iter().filter(move |(_, d)| *d >= floor).map(move |(m, d)| (i, m, *d))).collect();
    out.sort_by(|a, b| b.2.cmp(&a.2).then(b.1.uid.cmp(&a.1.uid)));
    out
}

/// The folders whose next page the list waits for.
pub fn holding_back(sources: &[Source]) -> Vec<usize> {
    let Some(floor) = watermark(sources) else {
        return Vec::new();
    };
    sources.iter().enumerate().filter(|(_, s)| s.loaded && !s.done && !s.loading && !s.failed && s.oldest() == Some(floor)).map(|(i, _)| i).collect()
}

pub fn more(sources: &[Source]) -> bool {
    sources.iter().any(|s| s.loaded && !s.done && !s.failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mail(uid: u32, at: &str) -> Summary {
        Summary { mailbox: "INBOX".into(), uid, date: format!("2026-11-{at}Z"), ..Default::default() }
    }

    #[test]
    fn the_list_never_shows_mail_another_folder_could_still_come_before() {
        let mut a = Source::new("w1", "a");
        let mut b = Source::new("w2", "b");
        a.append(vec![mail(9, "20T10:00:00"), mail(8, "18T10:00:00")], Some(8));
        b.append(vec![mail(5, "19T10:00:00")], None);
        let uids: Vec<u32> = merged(&[a.clone(), b.clone()]).iter().map(|(_, m, _)| m.uid).collect();
        assert_eq!(uids, [9, 5, 8], "a is held back at its oldest loaded mail, b is complete");

        let mut c = Source::new("w2", "c");
        c.append(vec![mail(3, "19T12:00:00"), mail(2, "17T10:00:00")], Some(2));
        let sources = [a.clone(), b, c];
        let uids: Vec<u32> = merged(&sources).iter().map(|(_, m, _)| m.uid).collect();
        assert_eq!(uids, [9, 3, 5, 8], "c's 17th may follow mail of a older than the 18th");
        assert_eq!(holding_back(&sources), [0], "a holds the list back");
        assert!(more(&sources));
    }

    #[test]
    fn new_mail_replaces_the_newest_page_and_keeps_older_pages() {
        let mut a = Source::new("w", "a");
        a.append(vec![mail(9, "20T10:00:00"), mail(8, "19T10:00:00")], Some(8));
        a.append(vec![mail(7, "18T10:00:00"), mail(6, "17T10:00:00")], Some(6));
        a.renew(vec![mail(10, "21T10:00:00"), mail(9, "20T10:00:00")], Some(9));
        let uids: Vec<u32> = a.items.iter().map(|(m, _)| m.uid).collect();
        assert_eq!(uids, [10, 9, 8, 7, 6]);
        assert_eq!(a.next, Some(6), "the cursor of the older pages stays");
    }

    #[test]
    fn an_old_mail_moved_back_hides_none_of_the_mail_loaded_before() {
        let mut a = Source::new("w", "a");
        a.append(vec![mail(9, "20T10:00:00"), mail(8, "19T10:00:00")], Some(8));
        a.append(vec![mail(7, "18T10:00:00"), mail(5, "16T10:00:00")], Some(5));
        // The mail of the 17th was archived and came back with a new UID.
        a.renew(vec![mail(10, "17T10:00:00"), mail(9, "20T10:00:00")], Some(9));
        let uids: Vec<u32> = a.items.iter().map(|(m, _)| m.uid).collect();
        assert_eq!(uids, [9, 8, 7, 10, 5]);
        assert_eq!((a.next, a.done), (Some(5), false));
    }

    #[test]
    fn more_new_mail_than_a_page_leaves_no_gap() {
        let mut a = Source::new("w", "a");
        a.append(vec![mail(2, "02T10:00:00"), mail(1, "01T10:00:00")], None);
        a.renew(vec![mail(9, "20T10:00:00"), mail(8, "19T10:00:00")], Some(8));
        let uids: Vec<u32> = a.items.iter().map(|(m, _)| m.uid).collect();
        assert_eq!(uids, [9, 8]);
        assert_eq!((a.next, a.done), (Some(8), false), "the mail between comes with the next page");
    }

    #[test]
    fn a_folder_that_failed_does_not_hold_the_others_back() {
        let mut a = Source::new("w", "a");
        a.append(vec![mail(9, "20T10:00:00")], Some(9));
        a.failed = true;
        let mut b = Source::new("w", "b");
        b.append(vec![mail(1, "01T10:00:00")], None);
        assert_eq!(merged(&[a, b]).len(), 2);
    }
}
