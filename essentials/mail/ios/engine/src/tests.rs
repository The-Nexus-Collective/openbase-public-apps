use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::core::{prefixed, push_target};
use crate::view::{ComposeMode, OutgoingMail, Phase, Place};
use crate::{Config, Engine, Listener, Topic};

#[derive(Default)]
struct Heard(Mutex<Vec<Topic>>);

struct Ear(Arc<Heard>);

impl Listener for Ear {
    fn changed(&self, topics: Vec<Topic>) {
        self.0.0.lock().unwrap().extend(topics);
    }
    fn open_file(&self, _path: String) {}
}

fn demo() -> Arc<Engine> {
    let dir = tempfile::tempdir().unwrap().keep();
    let engine = Engine::new(Config { data_dir: dir.to_string_lossy().into_owned(), demo: true, origin: None });
    engine.listen(Box::new(Ear(Arc::default())));
    engine
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !ok() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn all_inboxes_hold_the_mail_of_every_account_of_every_workspace_newest_first() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 7 && !engine.list().loading);
    assert_eq!(engine.account().phase, Phase::Ready);
    let list = engine.list();
    assert_eq!(list.title, "All inboxes");
    let workspaces: std::collections::BTreeSet<&str> = list.items.iter().map(|r| r.reference.workspace.as_str()).collect();
    assert_eq!(workspaces.len(), 2, "both workspaces");
    assert!(list.items.windows(2).all(|w| w[0].date >= w[1].date), "newest first");
    assert!(list.items.iter().any(|r| r.origin == "Support · Acme"), "the shared mailbox is named with its workspace");
    let mailboxes = engine.mailboxes();
    assert_eq!(mailboxes.sections.len(), 2);
    assert_eq!(mailboxes.inbox_unread, 3);
}

#[test]
fn reading_marks_read_and_archiving_takes_the_mail_out_of_the_list() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 7);
    let first = engine.list().items.into_iter().find(|r| !r.seen).unwrap();
    engine.open(first.reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading));
    until("read", || engine.list().items.iter().any(|r| r.id == first.id && r.seen));
    until("the count", || engine.mailboxes().inbox_unread == 2);

    engine.archive(vec![first.reference.clone()]);
    until("archived", || !engine.list().items.iter().any(|r| r.id == first.id));
    assert!(engine.message().is_none(), "the archived mail closes");
}

#[test]
fn flagged_mail_of_every_workspace_and_a_search_over_all() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 7);
    engine.show(Place::AllFlagged);
    until("flagged", || engine.list().title == "Flagged" && engine.list().items.len() == 1 && !engine.list().loading);
    engine.show(Place::Search { query: "photos".into() });
    until("found", || engine.list().items.len() == 1 && engine.list().items[0].reference.workspace == "nordlicht");
}

#[test]
fn an_answer_goes_from_the_account_it_was_sent_to() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 7);
    let support = engine.list().items.into_iter().find(|r| r.origin.starts_with("Support")).unwrap();
    engine.open(support.reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading && !m.from.is_empty()));
    let draft = engine.compose(ComposeMode::Reply).unwrap();
    assert_eq!(draft.sender.as_ref().map(|s| s.address.as_str()), Some("support@acme.example"));
    assert_eq!(draft.to, ["lea@kunde.example"]);
    assert!(draft.subject.starts_with("Re: "));

    let sender = draft.sender.unwrap();
    engine.send_mail(OutgoingMail {
        workspace: sender.workspace,
        account: sender.account,
        from: sender.address,
        to: draft.to,
        cc: Vec::new(),
        bcc: Vec::new(),
        subject: draft.subject,
        body: "We are on it.".into(),
        mode: ComposeMode::Reply,
        reply: draft.reply,
        attachments: Vec::new(),
        forward_attachments: false,
    });
    until("sent", || engine.unsent() == 0 && engine.take_notice().as_deref() == Some("Sent."));
}

#[test]
fn subjects_and_notification_paths() {
    assert_eq!(prefixed("Budget", "Re"), "Re: Budget");
    assert_eq!(prefixed("RE: Budget", "Re"), "RE: Budget");
    assert_eq!(prefixed("Re: Budget", "Fwd"), "Fwd: Re: Budget");
    assert_eq!(push_target("/m/anna%3Ainbox/104"), Some(("anna:inbox".to_string(), 104)));
    assert_eq!(push_target("/f/inbox"), None);
}

#[test]
fn the_original_of_a_mail_is_kept_as_an_eml_file_with_the_sender_checks() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 7);
    let first = engine.list().items.into_iter().next().unwrap();
    engine.open(first.reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading));
    engine.show_original();
    until("the original", || engine.message().and_then(|m| m.original).is_some_and(|o| !o.loading));
    let original = engine.message().and_then(|m| m.original).unwrap();
    let path = original.path.expect("an .eml file");
    assert!(path.ends_with(".eml"));
    assert!(std::fs::read_to_string(&path).unwrap().contains("\r\nSubject: "));
    assert_eq!(original.checks.iter().map(|c| c.method.as_str()).collect::<Vec<_>>(), ["spf", "dkim", "dmarc"]);
    engine.close_original();
    until("put away", || engine.message().is_some_and(|m| m.original.is_none()));
}
