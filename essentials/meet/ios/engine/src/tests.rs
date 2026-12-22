use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::core::{code_from, code_link, entry_from, percent_decode, room_link};
use crate::manage::{Failed, mail_addresses, repeat_of, rule_of};
use crate::meet::{JoinChoice, MeetingPhase};
use crate::view::{EnterState, JoinPreferences, MeetingPlan, Phase, PlanGuest, Repeat, Role, RoomChange, RoomView};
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
    assert_eq!(home.upcoming.len(), 5);
    assert_eq!(home.upcoming[1].meeting.as_deref(), Some("acme#acme-design"));
    assert!(home.upcoming[2].url.is_some() && !home.upcoming[2].calendar_call);
    assert!(home.upcoming[3].calendar_call, "Calendar's own meeting");
}

#[test]
fn a_calendar_meeting_runs_here_through_the_calendar_app() {
    let engine = demo();
    loaded(&engine);
    let planning = engine.home().upcoming.into_iter().find(|u| u.title == "Release planning").unwrap();
    engine.join_upcoming(planning.key);
    until("the call", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin && m.title == "Release planning"));
    engine.join_meeting(JoinChoice::default());
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
    engine.meeting_hand(true);
    until("raised", || engine.meeting().is_some_and(|m| m.hand));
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

fn opened(engine: &Engine, key: &str) -> RoomView {
    engine.open(key.into());
    until("the meeting", || engine.room().is_some_and(|r| r.key == key && !r.loading));
    engine.room().unwrap()
}

#[test]
fn a_meeting_is_planned_in_the_usual_calendar_and_opens() {
    let engine = demo();
    loaded(&engine);
    let draft = engine.plan_draft("acme".into(), None).unwrap();
    assert_eq!((draft.plan.calendar.as_str(), draft.calendars[0].label.as_str()), ("cal-work", "Work · anna@acme.example"));
    assert_eq!((draft.plan.start % 1_800, draft.plan.end - draft.plan.start), (0, 1_800));
    let guests = vec![PlanGuest { address: "ben@example.org".into(), name: String::new() }];
    let plan = MeetingPlan { title: " Budget ".into(), guests, repeat: Repeat::Weekly, ..draft.plan };
    let key = engine.plan("acme".into(), None, plan.clone()).unwrap();
    until("opened", || engine.room().is_some_and(|r| r.key == key && r.title == "Budget" && r.planned));
    until("calendar", || engine.home().upcoming.iter().any(|event| event.meeting.as_ref() == Some(&key) && event.title == "Budget"));
    let again = engine.plan_draft("acme".into(), Some(key)).unwrap().plan;
    assert_eq!((again.start, again.repeat, again.guests), (plan.start, Repeat::Weekly, plan.guests));
}

#[test]
fn a_plan_without_a_title_or_ending_first_is_refused_in_words() {
    let engine = demo();
    loaded(&engine);
    let plan = engine.plan_draft("acme".into(), None).unwrap().plan;
    let t = crate::lang::t();
    assert_eq!(engine.plan("acme".into(), None, plan.clone()), Err(Failed::Refused(t.plan_needs_title.into())));
    let backwards = MeetingPlan { title: "Budget".into(), end: plan.start, ..plan };
    assert_eq!(engine.plan("acme".into(), None, backwards), Err(Failed::Refused(t.plan_ends_first.into())));
}

#[test]
fn a_repetition_another_calendar_made_stays_as_it_is() {
    let rule = "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO";
    assert_eq!(repeat_of(Some(rule), 0), Repeat::Kept);
    let kept = MeetingPlan { repeat: Repeat::Kept, rule: Some(rule.into()), ..MeetingPlan::default() };
    assert_eq!(rule_of(&kept).as_deref(), Some(rule));
    for repeat in [Repeat::Once, Repeat::Daily, Repeat::Weekdays, Repeat::Weekly, Repeat::Monthly] {
        let plan = MeetingPlan { repeat, start: 1_800_000_000, ..MeetingPlan::default() };
        assert_eq!(repeat_of(rule_of(&plan).as_deref(), plan.start), repeat);
    }
}

#[test]
fn a_host_invites_makes_a_cohost_and_takes_an_invitation_back() {
    let engine = demo();
    loaded(&engine);
    let key = opened(&engine, "acme#acme-standup").key;
    let nora = engine.find_people("acme".into(), "nora".into()).unwrap().remove(0);
    let has = |list: &[crate::view::RoomPersonView]| list.iter().any(|p| p.id == nora.id);
    engine.invite(key.clone(), vec![nora.id.clone()]);
    until("invited", || engine.room().is_some_and(|r| has(&r.members)));
    engine.set_cohost(key.clone(), nora.id.clone(), true);
    until("co-host", || engine.room().is_some_and(|r| has(&r.cohosts) && !has(&r.members)));
    engine.set_cohost(key.clone(), nora.id.clone(), false);
    until("no co-host", || engine.room().is_some_and(|r| r.cohosts.is_empty()));
    engine.uninvite(key, "p-lea".into());
    until("taken back", || engine.room().is_some_and(|r| r.members.iter().all(|p| p.id != "p-lea")));
}

#[test]
fn dialling_in_closes_and_opens_with_a_new_pin() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-standup");
    let pin = room.dial_in.unwrap().pin;
    engine.dial_in(room.key.clone(), false, false);
    until("closed", || engine.room().is_some_and(|r| r.dial_in.is_none()));
    engine.dial_in(room.key, true, true);
    until("a new PIN", || engine.room().is_some_and(|r| r.dial_in.is_some_and(|d| d.pin != pin)));
}

#[test]
fn guests_are_mailed_and_what_is_no_address_is_named() {
    let engine = demo();
    loaded(&engine);
    assert_eq!(mail_addresses("Ben@example.org, eva@example.com;ben@example.org".into()).unwrap(), ["ben@example.org", "eva@example.com"]);
    let key = "acme#acme-standup".to_string();
    let refused = engine.mail_guests(key.clone(), "ben@example.org, eva@".into(), String::new());
    assert_eq!(refused, Err(Failed::Refused(crate::lang::fill(crate::lang::t().bad_address, "eva@"))));
    engine.mail_guests(key, "ben@example.org eva@example.com".into(), "See you".into()).unwrap();
    until("told", || engine.take_notice().is_some_and(|n| n == crate::lang::fill(crate::lang::t().mailed, "2")));
}

#[test]
fn past_calls_list_everyone_once() {
    let engine = demo();
    loaded(&engine);
    let past = engine.past_meetings("acme#acme-standup".into()).unwrap();
    let names: Vec<&str> = past[0].people.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, ["Anna Berg", "Mia Keller", "Guest", "Phone"]);
    let mia = &past[0].people[1];
    assert_eq!((mia.joined - past[0].started, mia.left.unwrap() - past[0].started), (60, 2_400), "both visits as one");
}

#[test]
fn a_deleted_meeting_comes_back_unless_its_event_was_cancelled() {
    let engine = demo();
    loaded(&engine);
    engine.remove("acme#acme-standup".into());
    let mut gone = None;
    until("deleted", || {
        gone = engine.take_removed();
        gone.is_some()
    });
    engine.restore(gone.unwrap());
    until("back", || engine.room().is_some_and(|r| r.title == "Daily stand-up"));
    engine.remove("nordlicht#nordlicht-weekly".into());
    until("cancelled", || engine.take_notice().is_some_and(|n| n == crate::lang::t().removed_cancelled));
    assert_eq!(engine.take_removed(), None);
}

#[test]
fn a_recording_plays_from_a_link() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-design");
    assert_eq!(room.recording.unwrap().name, "Design review.mp4");
    assert!(engine.recording_link(room.key).unwrap().starts_with("https://"));
    assert!(engine.recording_link("acme#acme-standup".into()).is_err(), "nothing was recorded there");
}

#[test]
fn preferences_are_kept_on_the_server_for_each_workspace() {
    let engine = demo();
    loaded(&engine);
    let of = |id: &str| engine.account().workspaces.into_iter().find(|w| w.id == id).unwrap().preferences;
    assert_eq!(of("acme"), JoinPreferences::default());
    let mine = JoinPreferences { camera: false, speaker_layout: true, ..JoinPreferences::default() };
    engine.save_preferences("acme".into(), mine);
    until("saved", || of("acme") == mine);
    engine.wake();
    until("read again", || !engine.home().loading && of("acme") == mine);
    assert_eq!(of("nordlicht"), JoinPreferences::default());
}

#[test]
fn only_admins_choose_who_transcribes() {
    let engine = demo();
    loaded(&engine);
    let before = engine.transcribers("acme".into()).unwrap();
    assert_eq!(before.apps.iter().map(|a| a.allowed).collect::<Vec<_>>(), [true, false], "only apps that ask or may");
    engine.allow_transcriber("acme".into(), "app-notes".into(), true).unwrap();
    engine.keep_sound("acme".into(), 90).unwrap();
    let after = engine.transcribers("acme".into()).unwrap();
    assert!(after.apps[1].allowed && after.sound_days == 90);
    assert!(engine.transcribers("nordlicht".into()).is_err());
}

#[test]
fn captions_ask_the_app_to_listen_and_show_what_it_heard() {
    let engine = demo();
    loaded(&engine);
    engine.start_meeting("acme#acme-standup".into());
    until("before going in", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin && m.workspace_id == "acme"));
    engine.join_meeting(JoinChoice { microphone: true, camera: false, microphone_device: None, speaker_device: None });
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live && !m.listen));
    engine.meeting_captions(true);
    until("listening", || engine.meeting().is_some_and(|m| m.captions && m.listen));
    engine.meeting_caption("Good morning".into(), true);
    until("the line", || engine.meeting().is_some_and(|m| m.lines.iter().any(|l| l.text == "Good morning")));
}

#[test]
fn two_promotions_before_the_room_refreshes_keep_both_cohosts() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-standup");
    assert_eq!(room.members.len(), 2);
    for person in &room.members {
        engine.set_cohost(room.key.clone(), person.id.clone(), true);
    }
    // The demo removes each promoted member when applying the update.
    until("both promotions", || engine.room().is_some_and(|r| r.members.is_empty() || r.cohosts.len() == 2));
    let updated = engine.room().unwrap();
    for person in &room.members {
        assert!(updated.cohosts.iter().any(|p| p.id == person.id), "missing co-host {}", person.id);
    }
}

#[test]
fn a_long_caption_keeps_the_latest_words() {
    let engine = demo();
    loaded(&engine);
    engine.start_meeting("acme#acme-standup".into());
    until("ready", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice { microphone: true, camera: false, microphone_device: None, speaker_device: None });
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
    engine.meeting_captions(true);
    until("listening", || engine.meeting().is_some_and(|m| m.listen));
    engine.meeting_caption("héllo ".repeat(85) + "last word", true);
    // The demo also sends a short line from another participant.
    until("own caption", || engine.meeting().is_some_and(|m| m.lines.iter().any(|l| l.text.contains("héllo") || l.text.contains("last word"))));
    assert!(engine.meeting().unwrap().lines.iter().any(|l| l.text.ends_with("last word")));
}

#[test]
fn captions_follow_the_selected_input_and_stop_on_mute() {
    let engine = demo();
    loaded(&engine);
    engine.start_meeting("acme#acme-standup".into());
    until("ready", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice { microphone: true, microphone_device: Some("built-in".into()), ..Default::default() });
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
    engine.meeting_captions(true);
    until("listening", || engine.meeting().is_some_and(|m| m.listen && m.microphone_device.as_deref() == Some("built-in")));
    engine.meeting_use_microphone("headset".into());
    until("switched", || engine.meeting().is_some_and(|m| m.listen && m.microphone_device.as_deref() == Some("headset")));
    engine.meeting_microphone(false);
    until("muted", || engine.meeting().is_some_and(|m| m.captions && !m.listen));
}

#[test]
fn a_new_demo_session_does_not_inherit_capture() {
    let engine = demo();
    loaded(&engine);
    let enter = || {
        engine.start_meeting("acme#acme-standup".into());
        until("preview", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
        engine.join_meeting(JoinChoice { camera: true, ..Default::default() });
        until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
    };
    enter();
    engine.meeting_record(true);
    until("recording", || engine.meeting().is_some_and(|m| m.recording == crate::meet::Recording::On && m.transcript));
    engine.leave_meeting();
    until("closed", || engine.meeting().is_none());
    enter();
    let next = engine.meeting().unwrap();
    assert!(!next.transcript);
    assert_eq!(next.recording, crate::meet::Recording::Allowed);
    assert!(engine.meeting_frame(crate::meet::OWN_CAMERA.into(), 32, 18, 0).is_some());
}

#[test]
fn the_demo_member_remains_a_participant_in_the_call() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-customer");
    engine.start_meeting(room.key.clone());
    until("ready", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice::default());
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
    let meeting = engine.meeting().unwrap();
    assert_eq!(meeting.room_key, Some(room.key));
    assert!(!meeting.moderator && !meeting.people[0].moderator);
    assert_eq!(meeting.people[0].name, engine.account().name);
}

#[test]
fn the_demo_refuses_disabled_recording_and_guest_actions() {
    use crate::backend::Backend;
    use serde_json::json;
    let service = crate::demo::Demo::new("acme");
    let target =
        openbase_desktop::meet::MeetTarget { app: "meet".into(), env: "live".into(), collection: "rooms".into(), record: "acme-standup".into() };
    service.action("update", &json!({"id": target.record, "guests": false, "recordable": false}), None).unwrap();
    for action in ["record", "invite", "admit"] {
        assert!(matches!(service.meet_control(&target, &json!({"action":action})), Err(openbase_desktop::ApiError::Forbidden)));
    }
}

#[test]
fn the_demo_agenda_tracks_an_event_in_its_own_workspace() {
    let engine = demo();
    loaded(&engine);
    let draft = engine.plan_draft("nordlicht".into(), None).unwrap();
    assert!(draft.calendars[0].label.contains("nordlicht.example"));
    let plan = MeetingPlan {
        title: "Budget".into(),
        calendar: draft.calendars[1].id.clone(),
        repeat: Repeat::Kept,
        rule: Some("FREQ=DAILY;COUNT=4".into()),
        ..draft.plan
    };
    let key = engine.plan("nordlicht".into(), None, plan.clone()).unwrap();
    until("listed", || engine.home().upcoming.iter().any(|u| u.meeting.as_ref() == Some(&key) && u.title == plan.title));
    let saved = engine.plan_draft("nordlicht".into(), Some(key)).unwrap();
    assert_eq!(saved.plan.calendar, plan.calendar);
    assert_eq!(saved.plan.rule, plan.rule);
}

#[test]
fn the_demo_guest_joins_the_same_roster_as_the_room() {
    let engine = demo();
    loaded(&engine);
    let before = opened(&engine, "acme#acme-standup");
    engine.start_meeting(before.key.clone());
    until("ready", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice::default());
    until("waiting guest", || engine.meeting().is_some_and(|m| !m.lobby.is_empty()));
    let call = engine.meeting().unwrap();
    assert_eq!(call.people.len(), before.in_call.len() + 1);
    let guest = &call.lobby[0];
    assert!(before.requests.iter().any(|request| request.name == guest.name));
    engine.meeting_admit(guest.id.clone(), true);
    until("admitted", || engine.meeting().is_some_and(|m| m.people.iter().any(|p| p.name == guest.name)));
    engine.leave_meeting();
    until("roster", || engine.room().is_some_and(|r| r.in_call.len() == before.in_call.len() + 1 && r.in_call.iter().any(|p| p.name == guest.name)));
}

#[test]
fn start_now_keeps_the_title_and_the_signed_in_link() {
    let engine = demo();
    loaded(&engine);
    engine.create("acme".into(), "Roadmap".into(), true);
    until("prejoin", || engine.meeting().is_some());
    assert_eq!(engine.meeting().unwrap().title, "Roadmap");
    until("link", || engine.meeting().is_some_and(|m| m.link.is_some_and(|l| l.contains("/apps/meet/j/"))));
}

#[test]
fn quick_join_fetches_separate_links_without_opening_a_room() {
    let engine = demo();
    loaded(&engine);
    engine.start_meeting("acme#acme-standup".into());
    until("links", || engine.meeting().is_some_and(|m| m.guest_link.is_some()));
    let call = engine.meeting().unwrap();
    assert!(call.link.unwrap().ends_with("/apps/meet/j/abc-defg-hij"));
    assert!(call.guest_link.unwrap().contains("/meet/g/"));
    assert!(engine.room().is_none());
}

#[test]
fn replacement_rejects_the_previous_guest_url_and_accepts_the_new_one() {
    use crate::backend::Backend;
    use serde_json::json;
    let backend = crate::demo::Demo::new("acme");
    let input = json!({"id":"acme-standup"});
    let old = backend.read("room", &input).unwrap()["guestUrl"].clone();
    let new = backend.action("guestLink", &input, None).unwrap()["url"].clone();
    assert!(crate::valid_meeting_entry(new.as_str().unwrap().to_string()));
    assert!(backend.action("enter", &json!({"code":old}), None).is_err());
    assert_eq!(backend.action("enter", &json!({"code":new}), None).unwrap()["id"], "acme-standup");
}

fn join_demo(engine: &Engine, key: &str) {
    engine.start_meeting(key.into());
    until("preview", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice { microphone: false, camera: false, microphone_device: None, speaker_device: None });
    until("live", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Live));
}

#[test]
fn a_restricted_demo_room_has_neither_recording_nor_guest_actions() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-standup");
    engine.update(room.key.clone(), RoomChange { guests: Some(false), recordable: Some(false), ..Default::default() });
    until("saved", || engine.room().is_some_and(|r| r.guest_link.is_none() && r.requests.is_empty()));
    join_demo(&engine, &room.key);
    let call = engine.meeting().unwrap();
    assert!(!call.guests_allowed && call.guest_link.is_none() && call.lobby.is_empty());
    assert_eq!(call.recording, crate::meet::Recording::Off);
}

#[test]
fn a_member_does_not_host_the_sample_call() {
    let engine = demo();
    loaded(&engine);
    join_demo(&engine, "acme#acme-customer");
    assert!(!engine.meeting().unwrap().moderator);
}

#[test]
fn admitting_in_the_call_updates_the_room_and_home() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-standup");
    join_demo(&engine, &room.key);
    until("waiting guest", || engine.meeting().is_some_and(|m| m.lobby.len() == 1));
    let live = engine.meeting().unwrap();
    assert_eq!(live.people.len(), room.in_call.len() + 1);
    engine.meeting_admit(live.lobby[0].id.clone(), true);
    until("present", || engine.meeting().is_some_and(|m| m.people.len() == 5 && m.lobby.is_empty()));
    until("room", || engine.room().is_some_and(|r| r.in_call.len() == 5 && r.requests.is_empty()));
    until("home", || engine.home().meetings[0].in_call == 5);
}

#[test]
fn ending_the_demo_meeting_clears_the_roster_and_lobby() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-standup");
    join_demo(&engine, &room.key);
    engine.meeting_end_for_all();
    until("ended", || engine.meeting().is_some_and(|m| m.phase == MeetingPhase::Ended));
    until("empty", || engine.room().is_some_and(|r| !r.live && r.in_call.is_empty() && r.requests.is_empty()));
    until("home", || engine.home().meetings.iter().all(|m| !m.live));
}

#[test]
fn a_recorded_demo_meeting_has_readable_passages() {
    let engine = demo();
    loaded(&engine);
    let room = opened(&engine, "acme#acme-design");
    let page = engine.transcript_page(room.key, room.transcript_capture.unwrap(), 0).unwrap();
    assert_eq!(page.lines[0].speaker, "Mia Keller");
    assert!(!page.lines[0].text.is_empty() && page.next.is_none());
}
