use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::core::percent_decode;
use crate::view::{EventDraft, Frequency, Phase, Scope};
use crate::{Config, Engine, Listener, Topic};

struct Ear;

impl Listener for Ear {
    fn changed(&self, _topics: Vec<Topic>) {}
}

fn demo() -> Arc<Engine> {
    let dir = tempfile::tempdir().unwrap().keep();
    let engine = Engine::new(Config { data_dir: dir.to_string_lossy().into_owned(), demo: true, origin: None });
    engine.listen(Box::new(Ear));
    engine
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !ok() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn find(engine: &Engine, title: &str) -> Option<crate::view::EventRow> {
    engine.events().items.into_iter().find(|e| e.title == title)
}

#[test]
fn the_events_of_every_calendar_of_every_workspace_in_one_view() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 8 && !engine.events().loading);
    assert_eq!(engine.account().phase, Phase::Ready);
    let events = engine.events();
    let workspaces: std::collections::BTreeSet<&str> = events.items.iter().map(|e| e.workspace.as_str()).collect();
    assert_eq!(workspaces.len(), 2);
    assert!(events.items.windows(2).all(|w| w[0].start <= w[1].start), "by start");
    let offsite = events.items.iter().find(|e| e.title == "Offsite").unwrap();
    assert!(offsite.all_day && offsite.start_day.len() == 10);
    assert_eq!(offsite.origin, "Team · Acme");
    assert_eq!(engine.calendars().sections.iter().map(|s| s.calendars.len()).sum::<usize>(), 3);
}

#[test]
fn a_hidden_calendar_leaves_the_view_until_shown_again() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 8);
    engine.set_hidden("acme".into(), "acme-team".into(), true);
    until("hidden", || engine.events().items.len() == 5);
    assert!(engine.calendars().sections[0].calendars.iter().any(|c| c.id == "acme-team" && c.hidden));
    engine.set_hidden("acme".into(), "acme-team".into(), false);
    until("shown", || engine.events().items.len() == 8);
}

#[test]
fn an_invitation_is_answered_and_an_event_created_changed_and_deleted() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 8);
    let review = find(&engine, "Quarterly review").unwrap();
    assert_eq!(review.response.as_deref(), Some("NEEDS-ACTION"));
    engine.open(review.key.clone());
    until("the event", || engine.event().is_some_and(|e| !e.loading && e.organizer_name == "Clara"));
    engine.respond(review.key.clone(), "ACCEPTED".into());
    until("answered", || find(&engine, "Quarterly review").and_then(|e| e.response).as_deref() == Some("ACCEPTED"));

    let start = engine.events().from + 10 * 86_400 + 9 * 3_600;
    let draft = EventDraft {
        workspace: "nordlicht".into(),
        calendar: "nordlicht-tom".into(),
        key: None,
        title: "Kick-off".into(),
        start: crate::time::iso(start),
        end: crate::time::iso(start + 3_600),
        all_day: false,
        location: String::new(),
        description: String::new(),
        guests: None,
        repeat_changed: true,
        repeat: Some(Frequency::Weekly),
        reminders: Some(vec![10]),
        video: None,
        scope: Scope::All,
        time_zone: "Europe/Berlin".into(),
    };
    engine.save(draft.clone());
    until("created", || find(&engine, "Kick-off").is_some());
    assert_eq!(engine.take_notice().as_deref(), Some("Saved."));

    let created = find(&engine, "Kick-off").unwrap();
    engine.save(EventDraft { key: Some(created.key.clone()), title: "Kick-off 2027".into(), repeat_changed: false, ..draft });
    until("changed", || find(&engine, "Kick-off 2027").is_some());

    let changed = find(&engine, "Kick-off 2027").unwrap();
    engine.remove(changed.key, Scope::All);
    until("deleted", || find(&engine, "Kick-off 2027").is_none());
}

#[test]
fn notification_paths_decode() {
    assert_eq!(percent_decode("acme%7Cteam"), "acme|team");
    assert_eq!(percent_decode("2026-11-26T09%3A00%3A00.000Z"), "2026-11-26T09:00:00.000Z");
    assert_eq!(percent_decode("50%"), "50%");
}
