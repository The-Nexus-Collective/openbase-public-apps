use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::core::{code_from, code_link, entry_from, percent_decode, room_link};
use crate::meet::{JoinChoice, MeetingPhase};
use crate::view::{EnterState, Phase, Role, RoomChange};
use crate::{Config, Engine, Listener, Topic};

struct Ear;

impl Listener for Ear {
    fn changed(&self, _topics: Vec<Topic>) {}
    fn open_url(&self, _url: String) {}
}

fn demo() -> Arc<Engine> {
    let dir = tempfile::tempdir().unwrap().keep();
    let engine = Engine::new(Config { data_dir: dir.to_string_lossy().into_owned(), demo: true, origin: None });
    engine.listen(Box::new(Ear));
    engine
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(8);
    while !ok() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn loaded(engine: &Engine) {
    until("the meetings", || engine.home().meetings.len() == 4 && !engine.home().loading);
}

#[test]
fn the_meetings_of_every_workspace_in_one_list_running_ones_first() {
    let engine = demo();
    loaded(&engine);
    assert_eq!(engine.account().phase, Phase::Ready);
    let home = engine.home();
    assert_eq!(home.meetings[0].title, "Daily stand-up");
    assert!(home.meetings[0].live && home.meetings[0].in_call == 3);
    assert_eq!(home.meetings[0].origin, "Acme");
    assert!(home.meetings[1..].windows(2).all(|w| w[0].recent >= w[1].recent), "by the latest start");
    let workspaces: std::collections::BTreeSet<&str> = home.meetings.iter().map(|m| m.workspace.as_str()).collect();
    assert_eq!(workspaces.len(), 2);
    assert_eq!(home.upcoming.len(), 3);
    assert_eq!(home.upcoming[0].meeting.as_deref(), Some("acme#acme-design"));
    assert!(home.upcoming[1].url.is_some() && !home.upcoming[1].calendar_call);
    assert!(home.upcoming[2].calendar_call, "Calendar's own meeting");
}

#[test]
fn a_calendar_meeting_runs_here_through_the_calendar_app() {
    let engine = demo();
    loaded(&engine);
    let planning = engine.home().upcoming.into_iter().find(|u| u.title == "Release planning").unwrap();
    engine.join_upcoming(planning.key);
    until("the call", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin && m.title == "Release planning"));
}

#[test]
fn the_microphones_and_speakers_to_pick_before_going_in() {
    let devices = demo().meeting_devices();
    assert_eq!(devices.microphones.len(), 2);
    assert_eq!(devices.speakers[1].name, "Jabra Evolve2 65");
}

#[test]
fn a_code_gets_the_person_into_a_meeting_after_the_app_let_them_in() {
    let engine = demo();
    loaded(&engine);
    engine.enter("acme".into(), "xyz abcd efg".into(), false);
    until("asking", || engine.entering().is_some_and(|e| e.state == EnterState::Asking));
    until("in", || engine.entering().is_none() && engine.room().is_some_and(|r| r.title == "Project kick-off"));
    assert_eq!(engine.room().unwrap().role, Role::Member);
    until("call opens", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.leave_meeting();
    until("call closed", || engine.meeting().is_none());
    until("listed", || engine.home().meetings.len() == 5);
    engine.enter("acme".into(), "no code".into(), false);
    until("refused", || engine.take_notice().is_some_and(|n| n.contains("abc-defg-hij")));
    assert!(engine.entering().is_none());
}

#[test]
fn a_host_lets_someone_in_changes_creates_and_deletes_meetings() {
    let engine = demo();
    loaded(&engine);
    engine.open("acme#acme-standup".into());
    until("the meeting", || engine.room().is_some_and(|r| !r.loading && r.requests.len() == 1));
    let room = engine.room().unwrap();
    assert!(room.can_edit && !room.open_to_workspace && room.guest_link.is_some());
    assert_eq!(room.in_call.len(), 3);
    engine.answer(room.key.clone(), room.requests[0].id.clone(), true);
    until("let in", || engine.room().is_some_and(|r| r.requests.is_empty()));
    engine.update(room.key.clone(), RoomChange { lobby: Some(true), open_to_workspace: Some(true), ..Default::default() });
    until("changed", || engine.room().is_some_and(|r| r.lobby && r.open_to_workspace));
    let old_link = engine.room().unwrap().guest_link;
    engine.new_guest_link(room.key.clone());
    until("new link", || engine.room().is_some_and(|r| r.guest_link != old_link));

    engine.create("nordlicht".into(), "Planning".into(), false);
    until("created", || engine.room().is_some_and(|r| r.title == "Planning" && r.role == Role::Host));
    until("listed", || engine.home().meetings.len() == 5);
    engine.remove(engine.room().unwrap().key);
    until("deleted", || engine.room().is_none() && engine.home().meetings.len() == 4);

    engine.open("acme#acme-customer".into());
    until("a meeting of someone else", || engine.room().is_some_and(|r| !r.loading && r.title == "Customer call Müller"));
    assert!(!engine.room().unwrap().can_edit);
}

#[test]
fn the_call_runs_in_the_app_and_ends_when_the_person_leaves() {
    let engine = demo();
    loaded(&engine);
    assert!(engine.meetings_here());
    engine.start_meeting("acme#acme-standup".into());
    until("before going in", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin && m.title == "Daily stand-up"));
    engine.join_meeting(JoinChoice { microphone: true, camera: false, microphone_device: None, speaker_device: None });
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live && m.people.len() > 1));
    engine.meeting_microphone(false);
    until("muted", || engine.meeting().is_some_and(|m| !m.microphone));
    engine.leave_meeting();
    until("left", || engine.meeting().is_none());
}

#[test]
fn codes_are_read_and_a_notification_opens_its_meeting() {
    assert_eq!(percent_decode("acme%2Dstandup"), "acme-standup");
    assert_eq!(code_from(" ABC defg-hij ").as_deref(), Some("abc-defg-hij"));
    assert_eq!(code_from("https://acme.openbase.one/apps/meet/j/abcdefghij?x=1").as_deref(), Some("abc-defg-hij"));
    assert_eq!(code_from("abc-defg-hi"), None);
    let engine = demo();
    loaded(&engine);
    engine.open_push("acme".into(), "/r/acme%2Ddesign".into());
    until("opened", || engine.room().is_some_and(|r| r.title == "Design review" && r.role == Role::Cohost));
}

#[test]
fn a_link_names_another_apps_meeting_and_nothing_else() {
    let link = room_link("openmeet://meeting?workspace=acme&app=calendar&collection=calls&record=c-1&title=Release%20planning&link=https%3A%2F%2Fopenbase.one%2Fapps%2Fcalendar%2Fjoin%2Fa%2Fb").unwrap();
    assert_eq!(
        (link.workspace.as_str(), link.target.app.as_str(), link.target.collection.as_str(), link.target.record.as_str()),
        ("acme", "calendar", "calls", "c-1")
    );
    assert_eq!(link.title, "Release planning");
    assert_eq!(link.link.as_deref(), Some("https://openbase.one/apps/calendar/join/a/b"));
    assert!(room_link("openmeet://meeting?workspace=acme&app=calendar&collection=calls").is_none(), "no record");
    assert!(room_link("openmeet://meeting?workspace=acme&app=..%2F..&collection=calls&record=1").is_none(), "no paths");
    assert!(room_link("https://meeting?workspace=acme&app=calendar&collection=calls&record=1").is_none());
    let plain = room_link("openmeet://meeting?workspace=acme&app=calendar&collection=calls&record=1&link=javascript:x").unwrap();
    assert_eq!(plain.link, None, "only https links");
}

#[test]
fn a_join_link_names_a_meeting_by_its_code() {
    let link =
        code_link("openmeet://join?workspace=acme&code=xyzabcdefg&link=https%3A%2F%2Facme.openbase.one%2Fapps%2Fmeet%2Fj%2Fxyz-abcd-efg").unwrap();
    assert_eq!((link.workspace.as_str(), link.code.as_str()), ("acme", "xyz-abcd-efg"));
    assert_eq!(link.link.as_deref(), Some("https://acme.openbase.one/apps/meet/j/xyz-abcd-efg"));
    assert!(code_link("openmeet://join?workspace=acme&code=nonsense").is_none(), "no code");
    assert!(code_link("openmeet://join?workspace=..%2F&code=xyz-abcd-efg").is_none(), "no paths");
    assert!(code_link("openmeet://meeting?workspace=acme&code=xyz-abcd-efg").is_none());
}

#[test]
fn a_guest_link_opens_its_meeting_like_a_code() {
    let id = "Ab_cd-EF0123456789xyzQ";
    let guest = format!("https://app.openbase.one/meet/g/{id}");
    assert_eq!(entry_from(&format!(" {guest}?lang=de ")).as_deref(), Some(guest.as_str()), "the token keeps its case");
    assert_eq!(entry_from("abcdefghij").as_deref(), Some("abc-defg-hij"));
    assert_eq!(entry_from("https://app.openbase.one/meet/g/short"), None, "too short a token");
    assert_eq!(entry_from("https://app.openbase.one/apps/meet/r/Ab_cd-EF0123456789xyzQ"), None);
    let encoded = guest.replace(':', "%3A").replace('/', "%2F");
    let link = code_link(&format!("openmeet://join?workspace=acme&code={encoded}&link={encoded}")).unwrap();
    assert_eq!((link.code.as_str(), link.link.as_deref()), (guest.as_str(), Some(guest.as_str())));
}

#[test]
fn a_join_link_from_calendar_gets_the_person_into_the_call() {
    let engine = demo();
    loaded(&engine);
    engine.open_link("openmeet://join?workspace=acme&code=xyz-abcd-efg".into());
    until("in", || engine.entering().is_none() && engine.room().is_some_and(|r| r.title == "Project kick-off"));
    until("call opens", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
}

#[test]
fn another_meeting_never_cuts_off_the_call_the_person_is_in() {
    let engine = demo();
    loaded(&engine);
    engine.start_meeting("acme#acme-standup".into());
    until("before going in", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice { microphone: false, camera: false, microphone_device: None, speaker_device: None });
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
    engine.open_link("openmeet://meeting?workspace=acme&app=calendar&collection=calls&record=c-1&title=Release%20planning".into());
    until("told", || engine.take_notice().is_some_and(|n| n == crate::lang::t().meeting_busy));
    assert!(engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live && m.title == "Daily stand-up"));
}

#[test]
fn a_link_opens_the_call_before_the_person_goes_in() {
    let engine = demo();
    until("the workspaces", || engine.account().phase == Phase::Ready);
    engine.open_link("openmeet://meeting?workspace=acme&app=calendar&collection=calls&record=c-1&title=Release%20planning".into());
    until("the call", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin && m.title == "Release planning"));
}

#[test]
fn an_android_device_registers_for_firebase_and_an_iphone_for_apple() {
    let device = || crate::PushDevice {
        installation: "i".repeat(20),
        token: Some("t".into()),
        topic: "one.openbase.meet".into(),
        sandbox: false,
        label: "Pixel".into(),
    };
    let android = crate::push_body(device(), "fcm", "android");
    assert_eq!(
        (android["kind"].as_str(), android["platform"].as_str(), android["permission"].as_str(), android["token"].as_str()),
        (Some("fcm"), Some("android"), Some("granted"), Some("t"))
    );
    let iphone = crate::push_body(crate::PushDevice { token: None, ..device() }, "apns", "ios");
    assert_eq!(
        (iphone["kind"].as_str(), iphone["permission"].as_str(), iphone["app"].as_str()),
        (Some("apns"), Some("denied"), Some(crate::backend::SLUG))
    );
    assert!(iphone.get("token").is_none());
}
