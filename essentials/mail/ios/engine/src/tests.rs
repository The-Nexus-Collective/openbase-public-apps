use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::core::{prefixed, push_target};
use crate::view::{BookingKind, ComposeMode, Density, DriveItem, FolderRole, ListFilters, OutgoingMail, Phase, Place, ReadingPane};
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

/// The sample mail of both workspaces.
fn demo() -> Arc<Engine> {
    let engine = demo_in(&tempfile::tempdir().unwrap().keep());
    engine.select_workspace(None);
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
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    assert_eq!(engine.account().phase, Phase::Ready);
    let list = engine.list();
    assert_eq!(list.title, "All inboxes");
    let workspaces: std::collections::BTreeSet<&str> = list.items.iter().map(|r| r.reference.workspace.as_str()).collect();
    assert_eq!(workspaces.len(), 2, "both workspaces");
    assert!(list.items.windows(2).all(|w| w[0].date >= w[1].date), "newest first");
    assert!(list.items.iter().any(|r| r.origin == "Support · Acme"), "the shared mailbox is named with its workspace");
    let mailboxes = engine.mailboxes();
    assert_eq!(mailboxes.sections.len(), 2);
    assert_eq!(mailboxes.inbox_unread, 4);
}

#[test]
fn reading_marks_read_and_archiving_takes_the_mail_out_of_the_list() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let first = engine.list().items.into_iter().find(|r| !r.seen).unwrap();
    engine.open(first.reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading));
    until("read", || engine.list().items.iter().any(|r| r.id == first.id && r.seen));
    until("the count", || engine.mailboxes().inbox_unread == 3);

    engine.archive(vec![first.reference.clone()]);
    until("archived", || !engine.list().items.iter().any(|r| r.id == first.id));
    assert!(engine.message().is_none(), "the archived mail closes");
}

#[test]
fn flagged_mail_of_every_workspace_and_a_search_over_all() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    engine.show(Place::AllFlagged);
    until("flagged", || engine.list().title == "Starred" && engine.list().items.len() == 1 && !engine.list().loading);
    engine.show(Place::Search { query: "photos".into() });
    until("found", || engine.list().items.len() == 1 && engine.list().items[0].reference.workspace == "nordlicht");
}

#[test]
fn sent_drafts_archive_spam_and_trash_of_every_account_are_lists_of_their_own() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    let joined: Vec<(FolderRole, String)> = engine.mailboxes().joined.into_iter().map(|j| (j.role, j.title)).collect();
    assert_eq!(
        joined,
        [
            (FolderRole::Sent, "Sent".to_string()),
            (FolderRole::Drafts, "Drafts".to_string()),
            (FolderRole::Archive, "Archive".to_string()),
            (FolderRole::Junk, "Spam".to_string()),
            (FolderRole::Trash, "Trash".to_string()),
        ]
    );
    let junk = engine.mailboxes().sections[0].accounts[0].folders.iter().find(|f| f.role == FolderRole::Junk).unwrap().name.clone();
    assert_eq!(junk, "Spam", "a folder with a role is named as on the web, not as the server named it");

    engine.show(Place::AllOf { role: FolderRole::Drafts });
    until("every draft", || engine.list().title == "Drafts" && engine.list().items.len() == 1 && !engine.list().loading);
    assert_eq!(engine.list().role, Some(FolderRole::Drafts));
    assert!(engine.list().items[0].draft);
}

#[test]
fn switching_between_all_inboxes_unread_and_flagged_changes_the_list() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    engine.show(Place::AllUnread);
    until("only unread", || engine.list().title == "Unread" && !engine.list().loading && engine.list().items.iter().all(|r| !r.seen));
    assert!(!engine.list().items.is_empty());
    engine.show(Place::AllFlagged);
    until("flagged", || engine.list().title == "Starred" && engine.list().items.len() == 1 && !engine.list().loading);
    engine.show(Place::AllUnread);
    until("unread again", || engine.list().title == "Unread" && !engine.list().loading && engine.list().items.iter().all(|r| !r.seen));
    engine.show(Place::AllInboxes);
    until("every inbox again", || engine.list().items.len() == 8 && !engine.list().loading);
}

#[test]
fn an_answer_to_ones_own_mail_goes_to_the_people_it_went_to() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    engine.show(Place::AllOf { role: FolderRole::Sent });
    until("the sent mail", || engine.list().items.len() == 1 && !engine.list().loading);
    engine.open(engine.list().items[0].reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading && !m.from.is_empty()));
    let reply = engine.compose(ComposeMode::Reply).unwrap();
    assert_eq!(reply.to, ["jonas@acme.example"], "not back to Anna herself");
    let all = engine.compose(ComposeMode::ReplyAll).unwrap();
    assert_eq!(all.to, ["jonas@acme.example"]);
    assert!(all.cc.is_empty());
}

#[test]
fn deleting_from_the_trash_says_it_is_for_good() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    let first = engine.list().items.remove(0);
    engine.trash(first.members.clone());
    until("in the trash", || engine.take_notice().as_deref() == Some("Moved to the trash."));
    engine.show(Place::AllOf { role: FolderRole::Trash });
    until("the trash", || engine.list().role == Some(FolderRole::Trash) && !engine.list().loading && !engine.list().items.is_empty());
    let trashed = engine.list().items.remove(0);
    assert_eq!(trashed.members.len(), first.members.len());
    assert!(trashed.members.iter().all(|r| r.mailbox == "anna:trash"), "the mail just trashed");
    engine.trash(trashed.members);
    until("gone for good", || engine.take_notice().as_deref() == Some("Deleted forever."));
    until("out of the trash", || engine.list().items.is_empty());
}

#[test]
fn an_answer_goes_from_the_account_it_was_sent_to() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let support = engine.list().items.into_iter().find(|r| r.origin.starts_with("Support")).unwrap();
    engine.open(support.reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading && !m.from.is_empty()));
    let draft = engine.compose(ComposeMode::Reply).unwrap();
    assert_eq!(draft.sender.as_ref().map(|s| s.address.as_str()), Some("support@acme.example"));
    assert_eq!(draft.to, ["lea@kunde.example"]);
    assert!(draft.subject.starts_with("Re: "));

    engine.send_mail("c1".into(), outgoing(&draft, "We are on it."));
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert_eq!(engine.unsent(), 1, "it waits to be taken back");
    engine.flush();
    until("sent", || engine.unsent() == 0 && engine.take_notice().as_deref() == Some("Sent."));
}

fn outgoing(draft: &crate::view::ComposeDraft, body: &str) -> OutgoingMail {
    let sender = draft.sender.clone().unwrap();
    OutgoingMail {
        workspace: sender.workspace,
        account: sender.account,
        from: sender.address,
        to: if draft.to.is_empty() { vec!["jonas@acme.example".into()] } else { draft.to.clone() },
        cc: Vec::new(),
        bcc: Vec::new(),
        subject: if draft.subject.is_empty() { "Hello".into() } else { draft.subject.clone() },
        body: body.into(),
        mode: draft.mode,
        reply: draft.reply.clone(),
        attachments: Vec::new(),
        forward_attachments: false,
        draft: draft.draft.clone(),
    }
}

fn show_drafts(engine: &Engine) {
    engine.show(Place::Folder { workspace: "acme".into(), folder: "anna:drafts".into() });
}

#[test]
fn mail_of_one_conversation_is_one_row_and_filters_keep_what_matches() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    let budget = engine.list().items.into_iter().find(|r| r.subject == "Budget 2027").unwrap();
    assert_eq!(budget.members.len(), 2, "Jonas's mail and Mia's");
    assert_eq!(budget.correspondent, "Mia, Jonas");
    engine.set_filters(ListFilters { attachments: true, ..Default::default() });
    until("filtered", || engine.list().items.len() == 2);
    assert!(engine.list().items.iter().all(|r| r.attachments));
    engine.show(Place::AllFlagged);
    until("filters reset with the place", || engine.list().filters == ListFilters::default());
}

#[test]
fn the_reader_shows_the_conversation_across_folders() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let budget = engine.list().items.into_iter().find(|r| r.subject == "Budget 2027").unwrap();
    engine.open(budget.reference.clone());
    until("the conversation", || engine.message().is_some_and(|m| m.thread.len() == 3));
    let m = engine.message().unwrap();
    assert!(m.thread.last().is_some_and(|t| t.current), "the newest is the one open");
    assert!(m.thread.iter().any(|t| t.reference.mailbox == "anna:sent"), "the answer from the sent folder");
    assert!(m.link.unwrap().ends_with("/apps/mail/m/anna%3Ainbox/100"));
    assert!(m.html.unwrap().contains("gmail_quote"));
}

#[test]
fn a_sent_mail_can_be_taken_back_into_the_composer() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let draft = engine.compose(ComposeMode::New).unwrap();
    let key = engine.send_mail("c2".into(), outgoing(&draft, "Oops"));
    engine.unsend(key.clone());
    until("back in the composer", || engine.take_compose().is_some_and(|c| c.body == "Oops" && c.to == ["jonas@acme.example"]));
    assert_eq!(engine.unsent(), 0);
    engine.unsend(key);
    until("too late", || engine.take_notice().as_deref() == Some("The mail has already been sent."));
}

#[test]
fn a_refused_mail_is_kept_in_the_drafts_and_opens_in_the_composer_again() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let draft = engine.compose(ComposeMode::New).unwrap();
    let mut mail = outgoing(&draft, "Please keep this.");
    mail.to = vec!["nobody@refused.example".into()];
    engine.send_mail("c6".into(), mail);
    engine.flush();
    until("refused", || engine.take_notice().as_deref() == Some("Not sent, saved in Drafts: nobody@refused.example refused the message."));
    let mut reopened = None;
    until("back in the composer", || {
        reopened = engine.take_compose();
        reopened.is_some()
    });
    let reopened = reopened.unwrap();
    assert_eq!(reopened.send_error.as_deref(), Some("Not sent, saved in Drafts: nobody@refused.example refused the message."));
    assert_eq!(reopened.body, "Please keep this.");
    assert_eq!(reopened.to, ["nobody@refused.example"]);
    assert_eq!(engine.unsent(), 0);
    show_drafts(&engine);
    until("in the drafts", || engine.list().items.iter().any(|r| r.draft && r.preview == "Please keep this.") && !engine.list().loading);
    let kept = engine.list().items.into_iter().find(|r| r.preview == "Please keep this.").unwrap();
    assert_eq!(reopened.draft.as_ref(), Some(&kept.reference), "writing on continues this draft");
}

#[test]
fn a_draft_is_continued_saved_again_and_removed_once_sent() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    show_drafts(&engine);
    until("the drafts", || engine.list().items.len() == 1 && !engine.list().loading);
    let row = engine.list().items.remove(0);
    assert!(row.draft);
    engine.open_draft(row.reference.clone());
    let mut opened = None;
    until("the draft in the composer", || {
        opened = engine.take_compose();
        opened.is_some()
    });
    let opened = opened.unwrap();
    assert_eq!(opened.draft.as_ref(), Some(&row.reference));
    assert_eq!(opened.subject, "Offsite agenda");

    engine.save_draft("c3".into(), outgoing(&opened, "Day one: strategy. Day two: hiking."), false);
    until("saved again", || {
        engine.list().items.len() == 1 && engine.list().items[0].preview.ends_with("hiking.") && engine.list().items[0].id != row.id
    });
    engine.send_mail("c3".into(), outgoing(&opened, "Day one: strategy. Day two: hiking."));
    engine.flush();
    until("sent and gone from the drafts", || engine.unsent() == 0 && engine.list().items.is_empty() && !engine.list().loading);
}

#[test]
fn a_draft_closed_unsaved_is_saved_and_a_discarded_one_removed() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let draft = engine.compose(ComposeMode::New).unwrap();
    engine.save_draft("c4".into(), outgoing(&draft, "Later"), true);
    until("saved", || engine.take_notice().as_deref() == Some("Draft saved."));
    show_drafts(&engine);
    until("two drafts", || engine.list().items.len() == 2 && !engine.list().loading);
    let saved = engine.list().items.into_iter().find(|r| r.preview == "Later").unwrap();
    engine.discard_draft("c5".into(), Some(saved.reference));
    until("discarded", || engine.list().items.len() == 1);
}

#[test]
fn settings_change_on_the_phone_and_the_signature_goes_below_new_mail() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    until("the settings", || engine.settings().workspaces.len() == 2);
    assert_eq!(engine.settings().undo_seconds, 5);
    engine.set_workspace_settings("acme".into(), "Anna Berg\nAcme".into());
    engine.set_preferences(10, Density::Compact, ReadingPane::List);
    until("changed", || engine.settings().undo_seconds == 10 && engine.settings().density == Density::Compact);
    let acme = engine.settings().workspaces.into_iter().find(|w| w.workspace == "acme").unwrap();
    assert!(!acme.ai_bookings, "AI reads no mail before the person said yes");
    let draft = engine.compose(ComposeMode::New).unwrap();
    assert_eq!(draft.body, "\n\n-- \nAnna Berg\nAcme");
}

#[test]
fn bookings_of_a_mail_go_into_the_calendar_and_can_be_hidden() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let trip = engine.list().items.into_iter().find(|r| r.subject.starts_with("Your trip")).unwrap();
    engine.open(trip.reference);
    until("the sample bookings", || engine.message().is_some_and(|m| m.bookings.is_some()));
    assert!(!engine.message().unwrap().ask_ai_bookings);
    assert!(engine.settings().workspaces.iter().all(|w| !w.ai_bookings));
    let b = engine.message().unwrap().bookings.unwrap();
    assert_eq!(b.groups.iter().map(|g| g.legs.len()).collect::<Vec<_>>(), [2, 1], "outbound with a change, then the return");
    assert!(b.groups.iter().flat_map(|group| &group.legs).all(|leg| leg.start > crate::time::now() as i64));
    assert_eq!(b.groups[0].title, "Hamburg – Lisbon");
    assert_eq!(b.groups[0].legs[0].kind, BookingKind::Flight);
    assert!(!b.ai && b.calendar);
    engine.add_bookings(vec!["k1".into(), "k2".into()]);
    until("in the calendar", || engine.message().and_then(|m| m.bookings).is_some_and(|b| b.groups[0].legs.iter().all(|l| l.in_calendar)));
    engine.hide_bookings(true);
    until("hidden", || engine.message().and_then(|m| m.bookings).is_some_and(|b| b.hidden));
}

#[test]
fn opting_out_of_ai_leaves_the_sample_itinerary_available() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let trip = engine.list().items.into_iter().find(|r| r.subject.starts_with("Your trip")).unwrap();
    let workspace = trip.reference.workspace.clone();
    let enabled = || engine.settings().workspaces.iter().any(|w| w.workspace == workspace && w.ai_bookings);
    engine.set_ai_bookings(workspace.clone(), true);
    until("enabled", enabled);
    engine.set_ai_bookings(workspace.clone(), false);
    until("disabled", || !enabled());
    engine.open(trip.reference);
    until("sample", || engine.message().is_some_and(|m| m.bookings.is_some()));
    let m = engine.message().unwrap();
    assert!(!m.ask_ai_bookings && !m.bookings.unwrap().ai);
}

#[test]
fn spam_leaves_the_inbox_and_attachments_go_to_drive() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let paul = engine.list().items.into_iter().find(|r| r.subject.starts_with("Invoice")).unwrap();
    engine.open(paul.reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading && !m.attachments.is_empty()));
    engine.browse_drive(None);
    until("drive", || engine.drive().is_some_and(|d| !d.loading && d.folders.len() == 2 && d.writable));
    engine.save_to_drive(DriveItem::Attachment { index: 0 }, Some("f-finance".into()));
    until("saved", || engine.take_notice().as_deref() == Some("Saved to Drive."));
    assert!(engine.drive().is_none());

    engine.report_spam(paul.members.clone());
    until("out of the inbox", || !engine.list().items.iter().any(|r| r.id == paul.id));
    engine.show(Place::Folder { workspace: "acme".into(), folder: "support:junk".into() });
    until("in spam", || engine.list().role == Some(FolderRole::Junk) && engine.list().items.len() == 1);
    engine.move_to_inbox(engine.list().items[0].members.clone());
    until("back", || engine.list().items.is_empty());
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
    until("the inboxes", || engine.list().items.len() == 8);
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

#[test]
fn an_android_device_registers_for_firebase_and_an_iphone_for_apple() {
    let device = || crate::PushDevice {
        installation: "i".repeat(20),
        token: Some("t".into()),
        topic: "one.openbase.mail".into(),
        sandbox: false,
        label: "Pixel".into(),
    };
    let android = crate::push_body(device(), "fcm", "android");
    assert_eq!(
        (android["kind"].as_str(), android["platform"].as_str(), android["permission"].as_str(), android["app"].as_str()),
        (Some("fcm"), Some("android"), Some("granted"), Some(crate::backend::SLUG))
    );
    let iphone = crate::push_body(device(), "apns", "ios");
    assert_eq!((iphone["kind"].as_str(), iphone["platform"].as_str(), iphone["token"].as_str()), (Some("apns"), Some("ios"), Some("t")));
}

#[test]
fn attachments_with_the_same_name_keep_their_own_contents() {
    let dir = tempfile::tempdir().unwrap();
    let files = ["first", "second"].map(|contents| {
        let path = dir.path().join(contents);
        std::fs::write(&path, contents).unwrap();
        crate::view::NewFile { path: path.to_string_lossy().into_owned(), name: "invoice.pdf".into() }
    });
    let staged = crate::core::stage_attachments(&dir.path().join("outbox"), &files).unwrap();
    assert_ne!(staged[0].path, staged[1].path);
    for (file, contents) in staged.iter().zip(["first", "second"]) {
        assert_eq!(file.name, "invoice.pdf");
        assert_eq!(std::fs::read_to_string(&file.path).unwrap(), contents);
    }
}

fn demo_in(dir: &std::path::Path) -> Arc<Engine> {
    let engine = Engine::new(Config { data_dir: dir.to_string_lossy().into_owned(), demo: true, origin: None });
    engine.listen(Box::new(Ear(Arc::default())));
    engine
}

#[test]
fn a_mail_written_before_signing_out_is_neither_kept_nor_sent() {
    let dir = tempfile::tempdir().unwrap().keep();
    let engine = demo_in(&dir);
    until("the inbox", || engine.list().items.len() == 6);
    let draft = engine.compose(ComposeMode::New).unwrap();
    engine.sign_out();
    engine.save_draft("c7".into(), outgoing(&draft, "Private"), true);
    engine.send_mail("c8".into(), outgoing(&draft, "Private too"));
    engine.unsend("none".into());
    until("every command taken", || engine.take_notice().as_deref() == Some("The mail has already been sent."));
    assert_eq!(engine.account().phase, Phase::SignedOut);
    assert_eq!(engine.unsent(), 0);
    let store = crate::store::Store::open(&dir.join("openmail.sqlite")).unwrap();
    assert!(store.entries(crate::core::DRAFTS).is_empty(), "no draft waits for the next account");
    assert!(store.queued().is_empty(), "no mail waits for the next account");
}

#[test]
fn a_draft_opened_again_keeps_its_copies_and_file_contents() {
    let dir = tempfile::tempdir().unwrap().keep();
    let engine = demo_in(&dir);
    until("the inbox", || engine.list().items.len() == 6);
    let file = dir.join("plan.pdf");
    std::fs::write(&file, include_bytes!("../samples/minutes.pdf")).unwrap();
    let draft = engine.compose(ComposeMode::New).unwrap();
    let mut mail = outgoing(&draft, "With the plan");
    mail.cc = vec!["lea@kunde.example".into()];
    mail.bcc = vec!["mia@acme.example".into()];
    mail.attachments = vec![crate::view::NewFile { path: file.to_string_lossy().into_owned(), name: "plan.pdf".into() }];
    engine.save_draft("c9".into(), mail, true);
    until("saved", || engine.take_notice().as_deref() == Some("Draft saved."));
    show_drafts(&engine);
    until("in the drafts", || engine.list().items.iter().any(|r| r.preview == "With the plan") && !engine.list().loading);
    let row = engine.list().items.into_iter().find(|r| r.preview == "With the plan").unwrap();
    engine.open_draft(row.reference);
    let mut opened = None;
    until("the draft in the composer", || {
        opened = engine.take_compose();
        opened.is_some()
    });
    let opened = opened.unwrap();
    assert_eq!(opened.cc, ["lea@kunde.example"]);
    assert_eq!(opened.bcc, ["mia@acme.example"]);
    assert_eq!(opened.attachments.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["plan.pdf"]);
    assert_eq!(std::fs::read(&opened.attachments[0].path).unwrap(), include_bytes!("../samples/minutes.pdf"));
}

#[test]
fn an_answer_waits_for_the_whole_mail() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    let support = engine.list().items.into_iter().find(|r| r.origin.starts_with("Support")).unwrap();
    engine.open(support.reference);
    until("the mail", || engine.message().is_some_and(|m| !m.loading));
    let mut views = crate::core::Views { message: engine.message(), senders: engine.senders(), ..Default::default() };
    assert!(crate::core::Core::compose_for(&views, ComposeMode::Reply).is_some());
    for (loading, error) in [(true, None), (false, Some("Offline".to_string()))] {
        let m = views.message.as_mut().unwrap();
        (m.loading, m.error) = (loading, error);
        for mode in [ComposeMode::Reply, ComposeMode::ReplyAll, ComposeMode::Forward] {
            assert!(crate::core::Core::compose_for(&views, mode).is_none(), "only the summary is known");
        }
    }
}

#[test]
fn another_search_asks_again() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8);
    engine.show(Place::Search { query: "photos".into() });
    until("found", || engine.list().items.len() == 1 && !engine.list().loading);
    engine.show(Place::Search { query: "budget".into() });
    until("found again", || !engine.list().loading && engine.list().items.iter().any(|r| r.subject == "Budget 2027"));
    assert!(engine.list().items.iter().all(|r| r.subject != "Photos from the workshop"), "nothing of the search before");
}

#[test]
fn composing_in_a_shared_folder_uses_its_owner() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8);
    engine.show(Place::Folder { workspace: "acme".into(), folder: "support:inbox".into() });
    until("Support", || engine.list().items.len() == 2 && !engine.list().loading);
    assert!(engine.list().title.contains("Support"));
    let draft = engine.compose(ComposeMode::New).unwrap();
    assert_eq!(draft.sender.unwrap().address, "support@acme.example");
}

#[test]
fn changing_workspace_selects_its_own_signature() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8 && engine.settings().workspaces.len() == 2);
    engine.set_workspace_settings("nordlicht".into(), "Nordlicht".into());
    engine.show(Place::Folder { workspace: "nordlicht".into(), folder: "tom:inbox".into() });
    until("Nordlicht", || engine.list().items.len() == 2 && !engine.list().loading);
    let draft = engine.compose(ComposeMode::New).unwrap();
    assert_eq!(draft.sender.unwrap().workspace, "nordlicht");
    assert_eq!(draft.body, "\n\n-- \nNordlicht");
}

#[test]
fn the_recipient_check_rejects_malformed_addresses() {
    for invalid in ["zzzz", "name@", "@example.org", "a@b@c.example", "no space@acme.example", "a@bad..domain", "a@b."] {
        assert!(!crate::valid_address(invalid));
    }
    assert!(crate::valid_address("Max <max+team@acme.example>"));
}

#[test]
fn undo_restores_each_message_in_its_original_workspace() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8 && !engine.list().loading);
    let refs = engine.list().items.iter().take(3).flat_map(|row| row.members.clone()).collect();
    engine.archive(refs);
    let mut undo = None;
    until("moved", || {
        undo = engine.take_feedback().and_then(|f| f.undo_move);
        undo.is_some()
    });
    engine.undo_move(undo.unwrap());
    until("restored", || engine.list().items.len() == 8 && !engine.list().loading);
    assert_eq!(engine.list().items[0].members.len(), 2);
}

#[test]
fn an_unconfirmed_trash_request_cannot_expunge_a_message() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8);
    let refs = engine.list().items.remove(0).members;
    assert!(!engine.needs_confirmation(refs.clone()));
    engine.move_to_trash(refs);
    until("moved", || engine.take_notice().as_deref() == Some("Moved to the trash."));
    engine.show(Place::AllOf { role: FolderRole::Trash });
    until("trash", || engine.list().role == Some(FolderRole::Trash) && !engine.list().items.is_empty());
    let trash = engine.list().items.remove(0).members;
    assert!(engine.needs_confirmation(trash.clone()));
    engine.move_to_trash(trash);
    until("refused", || engine.take_notice().is_some());
    assert_eq!(engine.list().items.len(), 1);
}

#[test]
fn a_demo_invitation_keeps_the_answer_and_original_time() {
    use crate::backend::Backend;
    use serde_json::json;
    let backend = crate::demo::Demo::new("acme");
    let input = json!({"mailbox":"anna:inbox","uid":106,"answer":"ACCEPTED"});
    let before = backend.read("message", &input).unwrap();
    backend.action("respond", &input, None).unwrap();
    let after = backend.read("message", &input).unwrap();
    assert_eq!(after["invitation"]["partstat"], "ACCEPTED");
    assert_eq!(before["invitation"]["start"], after["invitation"]["start"]);
}

#[test]
fn the_demo_invoice_has_the_bytes_and_size_it_advertises() {
    use crate::backend::Backend;
    use serde_json::json;
    let backend = crate::demo::Demo::new("acme");
    let input = json!({"mailbox":"support:inbox","uid":105,"index":0});
    let message = backend.read("message", &input).unwrap();
    let opened = backend.action("openAttachment", &input, None).unwrap();
    let file = backend.file(opened["file"]["id"].as_str().unwrap()).unwrap();
    assert_eq!(file, include_bytes!("../samples/invoice.pdf"));
    assert_eq!(message["attachments"][0]["size"], file.len());
    assert!(file.starts_with(b"%PDF-") && file.ends_with(b"%%EOF\n"));
}

#[test]
fn suggestions_match_the_query_and_clear_when_it_is_erased() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8);
    engine.suggest("acme".into(), "mia".into());
    until("Mia", || !engine.suggestions().is_empty());
    assert_eq!(engine.suggestions()[0].address, "mia@acme.example");
    assert!(engine.suggestions_for("nordlicht".into(), "mia".into()).is_empty());
    assert!(engine.suggestions_for("acme".into(), "jonas".into()).is_empty());
    assert_eq!(engine.suggestions_for("acme".into(), "mia".into()), engine.suggestions());
    engine.suggest("acme".into(), String::new());
    until("cleared", || engine.suggestions().is_empty());
}

#[test]
fn restarting_the_demo_restores_the_sample_inbox() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8);
    engine.archive(engine.list().items.remove(0).members);
    until("archived", || engine.take_notice().as_deref() == Some("Archived."));
    engine.restart_demo();
    until("reloaded", || engine.list().items.len() == 6 && engine.account().phase == Phase::Ready);
}

#[test]
fn a_copy_only_draft_shows_its_recipient_without_changing_the_to_field() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8);
    let mut mail = outgoing(&engine.compose(ComposeMode::New).unwrap(), "Review");
    mail.to.clear();
    mail.cc = vec!["mia@acme.example".into()];
    engine.save_draft("copy".into(), mail, true);
    until("saved", || engine.take_notice().is_some());
    show_drafts(&engine);
    until("drafts", || !engine.list().loading && engine.list().items.len() == 2);
    let row = engine.list().items.remove(0);
    assert_eq!(row.correspondent, "mia@acme.example");
    engine.open_draft(row.reference);
    let mut opened = None;
    until("draft", || {
        opened = engine.take_compose();
        opened.is_some()
    });
    let draft = opened.unwrap();
    assert!(draft.to.is_empty());
    assert_eq!(draft.cc, ["mia@acme.example"]);
}

#[test]
fn a_saved_forward_keeps_the_original_body_and_file() {
    use crate::backend::Backend;
    use serde_json::json;
    let backend = crate::demo::Demo::new("acme");
    let input = json!({"account":"support", "mode":"forward", "replyMailbox":"support:inbox", "replyUid":105,
                       "forwardAttachments":true, "body":"See below"});
    let saved = backend.action("saveDraft", &input, None).unwrap();
    let draft = backend.read("draft", &saved).unwrap();
    let body = draft["body"].as_str().unwrap();
    assert!(body.starts_with("See below") && body.contains("Please find the invoice attached."));
    assert_eq!(draft["attachments"][0]["name"], "Invoice.pdf");
}

#[test]
fn search_excludes_deleted_and_unwanted_mail_even_by_recipient() {
    use crate::backend::Backend;
    use serde_json::json;
    let backend = crate::demo::Demo::new("acme");
    let search = || backend.read("search", &json!({"query":"support@acme.example"})).unwrap()["items"].as_array().unwrap().len();
    assert_eq!(search(), 2);
    backend.action("move", &json!({"mailbox":"support:inbox","uids":[101],"to":"support:trash"}), None).unwrap();
    backend.action("move", &json!({"mailbox":"support:inbox","uids":[105],"to":"support:junk"}), None).unwrap();
    assert_eq!(search(), 0);
}

#[test]
fn an_explicit_folder_move_can_be_undone() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8 && !engine.list().loading);
    let row = engine.list().items.into_iter().find(|r| r.subject.starts_with("Invoice")).unwrap();
    engine.move_to(row.members, "support:archive".into());
    let mut key = None;
    until("undo offered", || {
        key = engine.take_feedback().and_then(|f| f.undo_move);
        key.is_some()
    });
    engine.undo_move(key.unwrap());
    until("restored", || engine.list().items.iter().any(|r| r.subject == row.subject));
}

#[test]
fn refining_search_scopes_actions_to_the_matching_message() {
    let engine = demo();
    until("ready", || engine.list().items.len() == 8);
    engine.show(Place::Search { query: "Budget".into() });
    until("thread", || engine.list().items.len() == 1 && engine.list().items[0].members.len() == 3);
    engine.refine_search(crate::view::SearchRefinement { sender: "mia".into(), recipient: "anna".into(), ..Default::default() });
    until("only Mia", || engine.list().items.first().is_some_and(|row| row.members.len() == 1));
    assert_eq!(engine.list().items[0].reference.uid, 102);
    engine.show(Place::AllInboxes);
    until("filters cleared", || engine.list().items.len() == 8);
}

#[test]
fn mail_opens_on_the_inbox_of_one_workspace() {
    let engine = demo_in(&tempfile::tempdir().unwrap().keep());
    until("the inbox", || engine.list().items.len() == 6 && !engine.list().loading);
    assert_eq!(engine.account().current.as_deref(), Some("acme"));
    assert_eq!((engine.list().title.as_str(), engine.mailboxes().inbox_title.as_str()), ("Inbox", "Inbox"));
    engine.select_workspace(None);
    until("every inbox", || engine.list().items.len() == 8 && engine.list().title == "All inboxes");
    assert_eq!(engine.mailboxes().inbox_title, "All inboxes");
}

#[test]
fn a_workspace_in_front_shows_its_mail_alone_until_all_show_again() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    engine.select_workspace(Some("nordlicht".into()));
    until("Nordlicht alone", || engine.list().items.len() == 2 && !engine.list().loading);
    assert!(engine.list().items.iter().all(|r| r.reference.workspace == "nordlicht" && !r.origin.contains("Nordlicht")));
    assert_eq!(engine.account().current.as_deref(), Some("nordlicht"));
    assert_eq!(engine.account().workspaces.len(), 2, "both can still be picked");
    let mailboxes = engine.mailboxes();
    assert_eq!(mailboxes.sections.iter().map(|s| s.workspace.as_str()).collect::<Vec<_>>(), ["nordlicht"]);
    assert_eq!(mailboxes.inbox_unread, engine.account().workspaces[1].unread);
    assert!(engine.settings().workspaces.iter().all(|w| !w.accounts.is_empty()), "the settings keep every workspace");

    engine.select_workspace(None);
    until("all again", || engine.list().items.len() == 8 && !engine.list().loading);
    assert_eq!(engine.mailboxes().sections.len(), 2);
}

#[test]
fn new_mail_goes_from_the_workspace_in_front() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    engine.select_workspace(Some("nordlicht".into()));
    until("Nordlicht", || engine.account().current.is_some());
    assert_eq!(engine.compose(ComposeMode::New).unwrap().sender.unwrap().workspace, "nordlicht");
    assert!(engine.senders().iter().any(|s| s.workspace == "acme"), "the others can still be picked");
}

#[test]
fn switching_closes_the_mail_and_the_folder_of_the_other_workspace() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    engine.show(Place::Folder { workspace: "acme".into(), folder: "support:inbox".into() });
    until("Support", || engine.list().items.len() == 2 && !engine.list().loading);
    engine.open(engine.list().items[0].reference.clone());
    until("the mail", || engine.message().is_some_and(|m| !m.loading));
    engine.select_workspace(Some("nordlicht".into()));
    until("its inboxes", || engine.list().place == Place::AllInboxes && engine.list().items.len() == 2);
    assert!(engine.message().is_none());
    engine.show(Place::Folder { workspace: "acme".into(), folder: "support:inbox".into() });
    engine.set_filters(ListFilters::default());
    until("still its inboxes", || engine.list().place == Place::AllInboxes && !engine.list().loading);
}

#[test]
fn a_search_follows_the_workspace_in_front() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    engine.show(Place::Search { query: "photos".into() });
    until("found", || engine.list().items.len() == 1 && !engine.list().loading);
    engine.select_workspace(Some("acme".into()));
    until("nothing in Acme", || engine.list().items.is_empty() && !engine.list().loading);
    engine.select_workspace(Some("nordlicht".into()));
    until("found again", || engine.list().items.len() == 1 && !engine.list().loading);
}

#[test]
fn a_notification_brings_its_workspace_to_the_front() {
    let engine = demo();
    until("the inboxes", || engine.list().items.len() == 8 && !engine.list().loading);
    let theirs = engine.list().items.into_iter().find(|r| r.reference.workspace == "nordlicht").unwrap().reference;
    engine.select_workspace(Some("acme".into()));
    engine.open_push(theirs.workspace.clone(), format!("/m/{}/{}", theirs.mailbox, theirs.uid));
    until("the mail", || engine.message().is_some_and(|m| m.reference == theirs));
    assert_eq!(engine.account().current.as_deref(), Some("nordlicht"));
}

#[test]
fn adding_a_workspace_asks_the_sign_in_page_for_another_person() {
    let dir = tempfile::tempdir().unwrap().keep();
    let origin = Some("http://127.0.0.1:9".to_string());
    let engine = Engine::new(Config { data_dir: dir.to_string_lossy().into_owned(), demo: false, origin });
    let url = engine.add_workspace_url("openbase://openmail/signed-in".into()).unwrap();
    assert!(url.ends_with("&add=1"));
    assert!(!engine.sign_in_url("openbase://openmail/signed-in".into()).unwrap().contains("add=1"));
    assert!(demo().add_workspace_url("openbase://openmail/signed-in".into()).is_none(), "the sample mailboxes take none");
}
