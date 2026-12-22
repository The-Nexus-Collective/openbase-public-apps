use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::core::percent_decode;
use crate::view::{EventDraft, GuestDraft, Phase, PrefsPatch, Scope, WeekStart};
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
    until("the events", || engine.events().items.len() == 13 && !engine.events().loading);
    assert_eq!(engine.account().phase, Phase::Ready);
    let events = engine.events();
    let workspaces: std::collections::BTreeSet<&str> = events.items.iter().map(|e| e.workspace.as_str()).collect();
    assert_eq!(workspaces.len(), 2);
    assert!(events.items.windows(2).all(|w| w[0].start <= w[1].start), "by start");
    let offsite = events.items.iter().find(|e| e.title == "Offsite").unwrap();
    assert!(offsite.all_day && offsite.start_day.len() == 10);
    assert_eq!(offsite.origin, "Team · Acme");
    let workshop = events.items.iter().find(|e| e.title == "Workshop").unwrap();
    assert_eq!(workshop.origin, "Nordlicht", "a calendar named like its workspace is named once");
    assert!(events.items.iter().any(|e| e.title == "Release planning" && e.own_video));
    assert!(!offsite.own_video);
    assert_eq!(engine.calendars().sections.iter().map(|s| s.calendars.len()).sum::<usize>(), 3);
}

#[test]
fn a_hidden_calendar_leaves_the_view_until_shown_again() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    engine.set_hidden("acme".into(), "acme-team".into(), true);
    until("hidden", || engine.events().items.len() == 10);
    assert!(engine.calendars().sections[0].calendars.iter().any(|c| c.id == "acme-team" && c.hidden));
    engine.set_hidden("acme".into(), "acme-team".into(), false);
    until("shown", || engine.events().items.len() == 13);
}

#[test]
fn an_invitation_is_answered_and_an_event_created_changed_and_deleted() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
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
        rrule: Some("FREQ=WEEKLY;BYDAY=TH".into()),
        reminders: Some(vec![10]),
        video: None,
        transparent: None,
        scope: Scope::All,
        time_zone: "Europe/Berlin".into(),
        zone_changed: false,
    };
    engine.save(draft.clone());
    until("created", || find(&engine, "Kick-off").is_some());
    assert_eq!(engine.take_notice().map(|n| n.text).as_deref(), Some("Saved."));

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

fn draft_of(engine: &Engine, title: &str) -> EventDraft {
    let start = engine.events().from + 12 * 86_400 + 9 * 3_600;
    EventDraft {
        workspace: "acme".into(),
        calendar: "acme-anna".into(),
        key: None,
        title: title.into(),
        start: crate::time::iso(start),
        end: crate::time::iso(start + 3_600),
        all_day: false,
        location: String::new(),
        description: String::new(),
        guests: None,
        repeat_changed: false,
        rrule: None,
        reminders: Some(vec![10]),
        video: None,
        transparent: None,
        scope: Scope::All,
        time_zone: "Europe/Berlin".into(),
        zone_changed: false,
    }
}

fn notice(engine: &Engine, text: &str) -> crate::view::NoticeView {
    let mut seen = None;
    until(text, || {
        if let Some(n) = engine.take_notice() {
            seen = Some(n);
        }
        seen.as_ref().is_some_and(|n| n.text == text)
    });
    seen.unwrap()
}

#[test]
fn a_change_and_a_deletion_are_undone() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let lunch = find(&engine, "Lunch with Mia").unwrap();
    engine.save(EventDraft {
        key: Some(lunch.key.clone()),
        workspace: "acme".into(),
        calendar: lunch.calendar.clone(),
        title: "Lunch with Mia and Jonas".into(),
        ..draft_of(&engine, "")
    });
    assert!(notice(&engine, "Saved.").undo, "a change offers undo");
    until("changed", || find(&engine, "Lunch with Mia and Jonas").is_some());
    engine.undo();
    notice(&engine, "Undone.");
    until("restored", || find(&engine, "Lunch with Mia").is_some_and(|e| e.start == lunch.start));

    let lunch = find(&engine, "Lunch with Mia").unwrap();
    engine.remove(lunch.key, Scope::All);
    assert!(notice(&engine, "Deleted.").undo);
    until("deleted", || find(&engine, "Lunch with Mia").is_none());
    engine.undo();
    until("back", || find(&engine, "Lunch with Mia").is_some());
}

#[test]
fn a_new_event_offers_no_undo() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    engine.save(draft_of(&engine, "Planning"));
    assert!(!notice(&engine, "Saved.").undo);
}

#[test]
fn an_invitation_takes_only_the_persons_reminders_and_its_removal_is_final() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let review = find(&engine, "Quarterly review").unwrap();
    assert!(!review.editable);
    engine.save(EventDraft { key: Some(review.key.clone()), title: "Renamed".into(), reminders: Some(vec![30, 1440]), ..draft_of(&engine, "") });
    notice(&engine, "Saved.");
    engine.open(review.key.clone());
    until("reminders", || engine.event().is_some_and(|e| e.reminders == vec![30, 1440]));
    assert!(find(&engine, "Quarterly review").is_some(), "the title stays the organizer's");
    engine.remove(review.key, Scope::One);
    assert!(!notice(&engine, "Deleted.").undo);
}

#[test]
fn an_invitation_saved_without_changed_reminders_keeps_them() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let review = find(&engine, "Quarterly review").unwrap();
    engine.save(EventDraft { key: Some(review.key.clone()), reminders: Some(vec![30]), ..draft_of(&engine, "") });
    notice(&engine, "Saved.");
    engine.save_with_result("unchanged".into(), EventDraft { key: Some(review.key.clone()), reminders: None, ..draft_of(&engine, "") });
    let mut result = None;
    until("the save result", || {
        result = engine.take_save_result();
        result.is_some()
    });
    assert!(result.unwrap().saved);
    engine.open(review.key);
    until("the reminders", || engine.event().is_some_and(|e| !e.loading));
    assert_eq!(engine.event().unwrap().reminders, vec![30]);
}

#[test]
fn one_occurrence_of_a_series_is_deleted() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let first = engine.events().items.into_iter().find(|e| e.title == "Standup").unwrap();
    engine.open(first.key.clone());
    until("the rule", || engine.event().is_some_and(|e| e.repeat.as_ref().is_some_and(|r| r.by_day.len() == 5)));
    engine.remove(first.key.clone(), Scope::One);
    notice(&engine, "Deleted.");
    until("one gone", || engine.events().items.iter().filter(|e| e.title == "Standup").count() == 4);
}

#[test]
fn settings_have_defaults_reach_every_workspace_and_hide_declined_events() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13 && !engine.events().loading);
    let p = engine.prefs();
    assert_eq!((p.week_start, p.duration, p.video, p.declined, p.reminder), (WeekStart::Monday, 60, true, true, Some(10)));
    let review = find(&engine, "Quarterly review").unwrap();
    engine.respond(review.key, "DECLINED".into());
    until("answered", || find(&engine, "Quarterly review").and_then(|e| e.response).as_deref() == Some("DECLINED"));
    engine.set_prefs(PrefsPatch {
        week_start: Some(WeekStart::Sunday),
        duration: Some(30),
        declined: Some(false),
        reminder: Some(-1),
        ..Default::default()
    });
    until("saved", || engine.prefs().week_start == WeekStart::Sunday);
    let p = engine.prefs();
    assert_eq!((p.duration, p.declined, p.reminder), (30, false, None));
    until("declined hidden", || find(&engine, "Quarterly review").is_none());
    engine.refresh();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(engine.prefs().duration, 30, "kept by the workspaces");
}

#[test]
fn a_calendar_takes_a_colour() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    engine.set_color("acme".into(), "acme-team".into(), "#D50000".into());
    until("coloured", || find(&engine, "Retro").is_some_and(|e| e.color == "#d50000"));
    engine.set_color("acme".into(), "acme-team".into(), "red".into());
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(find(&engine, "Retro").unwrap().color, "#d50000", "not a colour");
}

#[test]
fn editor_receives_the_matching_result_for_a_saved_or_unavailable_event() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let mut result = None;
    let draft = draft_of(&engine, "Calendar save check");
    engine.save_with_result("android-test-save".into(), draft.clone());
    until("the successful save", || {
        result = engine.take_save_result();
        result.is_some()
    });
    let outcome = result.take().unwrap();
    assert_eq!(outcome.request, "android-test-save");
    assert!(outcome.saved);

    engine.save_with_result("android-test-missing".into(), EventDraft { key: Some("acme#removed".into()), ..draft });
    until("the failed save", || {
        result = engine.take_save_result();
        result.is_some()
    });
    let outcome = result.unwrap();
    assert_eq!(outcome.request, "android-test-missing");
    assert!(!outcome.saved);
}

#[test]
fn editor_lookups_keep_the_request_that_produced_the_result() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let start = engine.events().from;
    engine.free_busy_for("short-window".into(), "acme".into(), vec!["jonas@acme.example".into()], start, start + 86_400);
    engine.free_busy_for("long-window".into(), "acme".into(), vec!["jonas@acme.example".into()], start, start + 3 * 86_400);
    until("the longer availability window", || engine.guest_availability().is_some_and(|r| r.request == "long-window" && r.items.len() == 1));
    engine.suggest_for("first".into(), "acme".into(), "an".into());
    engine.suggest_for("latest".into(), "acme".into(), "jon".into());
    until("the latest guest search", || engine.guest_suggestions().is_some_and(|r| r.request == "latest"));
}

#[test]
fn guests_are_saved_with_their_role_and_their_busy_times_come() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let guests = vec![
        GuestDraft { address: "jonas@acme.example".into(), name: "Jonas Weber".into(), optional: false },
        GuestDraft { address: "x@elsewhere.example".into(), name: String::new(), optional: true },
    ];
    engine.save(EventDraft { guests: Some(guests), transparent: Some(true), ..draft_of(&engine, "Review") });
    notice(&engine, "Saved.");
    let review = find(&engine, "Review").unwrap();
    assert!(review.transparent);
    engine.open(review.key);
    until("guests", || engine.event().is_some_and(|e| e.guests.len() == 2 && e.guests.iter().any(|g| g.optional)));
    let from = engine.events().from;
    engine.free_busy("acme".into(), vec!["jonas@acme.example".into(), "x@elsewhere.example".into()], from, from + 3 * 86_400);
    until("busy", || engine.availability().len() == 2);
    let a = engine.availability();
    assert!(a.iter().any(|x| x.address == "jonas@acme.example" && x.known && !x.busy.is_empty()));
    assert!(a.iter().any(|x| x.address == "x@elsewhere.example" && !x.known));
}

#[test]
fn the_video_meeting_is_handed_to_openmeet() {
    let engine = demo();
    until("the events", || engine.events().items.len() == 13);
    let planning = find(&engine, "Release planning").unwrap();
    engine.open(planning.key.clone());
    until("the event", || engine.event().is_some_and(|e| e.own_video && e.guests.iter().any(|g| g.room)));
    assert_eq!(engine.event().unwrap().guest_link.as_deref(), Some("https://openbase.one/meet/demo"));
    assert!(engine.event().unwrap().links.iter().all(|l| l.url.starts_with("tel:")), "the meeting is not one of the other links");
    engine.join_meeting(planning.key);
    let mut handoff = None;
    until("the meeting", || {
        handoff = handoff.take().or_else(|| engine.take_meeting());
        handoff.is_some()
    });
    let h = handoff.unwrap();
    assert_eq!((h.workspace.as_str(), h.app.as_str(), h.collection.as_str()), ("acme", "calendar", "calls"));
    assert!(h.record.starts_with("call-") && h.fallback.is_some());
}

#[test]
fn a_meeting_of_meet_is_known_by_the_code_in_its_colleague_link() {
    use crate::model::{Conference, MEET_LABEL, Occurrence, meet_code};
    assert_eq!(meet_code("https://acme.openbase.one/apps/meet/j/abc-defg-hij").as_deref(), Some("abc-defg-hij"));
    assert_eq!(meet_code("https://acme.openbase.one/apps/meet/j/ABCDEFGHIJ?x=1").as_deref(), Some("abc-defg-hij"));
    assert_eq!(meet_code("https://acme.openbase.one/meet/g/guest-token"), None);
    assert_eq!(meet_code("http://acme.openbase.one/apps/meet/j/abc-defg-hij"), None, "only https");
    assert_eq!(meet_code("https://acme.openbase.one/apps/meet/j/abc-defg"), None);
    let made = Occurrence {
        conferences: vec![
            Conference { url: "https://acme.openbase.one/apps/meet/j/abc-defg-hij".into(), label: MEET_LABEL.into() },
            Conference { url: "https://acme.openbase.one/meet/g/guest-token".into(), label: "Guest link".into() },
        ],
        ..Default::default()
    };
    assert!(made.has_video() && made.own_video().is_none());
    assert_eq!(
        made.meet_link().map(|(c, code)| (c.url.as_str(), code)),
        Some(("https://acme.openbase.one/apps/meet/j/abc-defg-hij", "abc-defg-hij".to_string()))
    );
    let pasted =
        Occurrence { conferences: vec![Conference { url: "https://meet.example.com/xyz".into(), label: "Video".into() }], ..Default::default() };
    assert!(!pasted.has_video() && pasted.meet_link().is_none());
}

#[test]
fn a_meeting_of_meet_with_only_its_guest_link_goes_to_meet_by_that_link() {
    use crate::model::{Conference, MEET_LABEL, Occurrence};
    let guest = "https://acme.openbase.one/meet/g/guest-token";
    let older = Occurrence { conferences: vec![Conference { url: guest.into(), label: MEET_LABEL.into() }], ..Default::default() };
    assert_eq!(older.meet_link().map(|(c, by)| (c.url.as_str(), by)), Some((guest, guest.to_string())));
    let shared = Occurrence { conferences: vec![Conference { url: guest.into(), label: "Guest link".into() }], ..Default::default() };
    assert!(shared.meet_link().is_none(), "a guest link someone pasted is opened as it is");
}

struct Changes(std::sync::mpsc::Sender<()>);

impl Listener for Changes {
    fn changed(&self, _: Vec<Topic>) {
        let _ = self.0.send(());
    }
}

fn observe(engine: &Engine) -> impl Fn(&dyn Fn() -> bool) {
    let (tx, rx) = std::sync::mpsc::channel();
    engine.listen(Box::new(Changes(tx)));
    move |ready| {
        while !ready() {
            rx.recv().unwrap();
        }
    }
}

#[test]
fn redo_reapplies_the_resized_event() {
    let engine = demo();
    let settle = observe(&engine);
    settle(&|| find(&engine, "Budget review").is_some());
    let row = find(&engine, "Budget review").unwrap();
    let draft = EventDraft {
        key: Some(row.key),
        start: crate::time::iso(row.start),
        end: crate::time::iso(row.end + 1800),
        ..draft_of(&engine, "Budget review")
    };
    let ends_at = |end| find(&engine, "Budget review").is_some_and(|e| e.end == end);
    engine.save(draft);
    settle(&|| ends_at(row.end + 1800));
    engine.undo();
    settle(&|| ends_at(row.end));
    assert!(engine.can_redo());
    engine.redo();
    settle(&|| ends_at(row.end + 1800));
    assert!(!engine.can_redo());
}

#[test]
fn a_whole_series_moves_to_the_zone_chosen_for_it() {
    let engine = demo();
    until("the events", || !engine.events().loading && !engine.events().items.is_empty());
    let row = engine.events().items.into_iter().find(|e| e.recurring && e.editable && !e.all_day).unwrap();
    engine.save(EventDraft {
        key: Some(row.key.clone()),
        calendar: row.calendar.clone(),
        workspace: row.workspace.clone(),
        start: crate::time::iso(row.start),
        end: crate::time::iso(row.end),
        reminders: None,
        time_zone: "America/New_York".into(),
        zone_changed: true,
        ..draft_of(&engine, &row.title)
    });
    engine.open(row.key);
    until("the new zone", || engine.event().is_some_and(|e| e.time_zone.as_deref() == Some("America/New_York")));
}

#[test]
fn hiding_a_calendar_closes_its_inspector() {
    let engine = demo();
    let settle = observe(&engine);
    settle(&|| find(&engine, "Workshop").is_some());
    let row = find(&engine, "Workshop").unwrap();
    engine.open(row.key);
    settle(&|| engine.event().is_some());
    engine.set_hidden(row.workspace, row.calendar, true);
    settle(&|| find(&engine, "Workshop").is_none());
    assert!(engine.event().is_none());
}
