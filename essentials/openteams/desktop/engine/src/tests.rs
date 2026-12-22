//! The engine as the programs use it: commands in, views out, against the sample workspace.

use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::*;
use crate::view::{Delivery, Phase};

struct Heard(Mutex<Sender<Vec<Topic>>>);

impl Listener for Heard {
    fn changed(&self, topics: Vec<Topic>) {
        let _ = self.0.lock().map(|tx| tx.send(topics));
    }

    fn open_url(&self, _url: String) {}

    fn open_file(&self, _path: String) {}
}

fn demo() -> (Arc<Engine>, Receiver<Vec<Topic>>) {
    let engine = Engine::new(Config { data_dir: String::new(), demo: true, origin: None });
    let (tx, rx) = channel();
    engine.listen(Box::new(Heard(Mutex::new(tx))));
    (engine, rx)
}

/// Waits until `ready` holds, reading the views after every change.
fn until<T>(engine: &Engine, rx: &Receiver<Vec<Topic>>, what: &str, ready: impl Fn(&Engine) -> Option<T>) -> T {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(v) = ready(engine) {
            return v;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        assert!(!left.is_zero(), "timed out waiting for {what}");
        let _ = rx.recv_timeout(left.min(Duration::from_millis(100)));
    }
}

#[test]
fn the_sample_workspace_opens_on_its_first_channel() {
    let (engine, rx) = demo();
    let account = until(&engine, &rx, "the account", |e| Some(e.account()).filter(|a| a.phase == Phase::Ready && a.current.is_some()));
    assert_eq!(account.current.as_deref(), Some(demo::WORKSPACE));
    let sidebar = until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    assert_eq!(sidebar.sections.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["channels", "direct"]);
    let conv = until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));
    assert_eq!(conv.title, "allgemein");
    assert!(conv.messages.iter().any(|m| m.day.is_some()), "day dividers");
}

#[test]
fn a_busy_channel_pages_and_a_sent_message_comes_back() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    let opened = Instant::now();
    engine.open(demo::BUSY.into());
    let conv = until(&engine, &rx, "the busy channel", |e| e.conversation().filter(|c| c.channel == demo::BUSY && c.fresh));
    assert!(opened.elapsed() < Duration::from_secs(2), "opened in {:?}", opened.elapsed());
    assert_eq!(conv.messages.len(), 50);
    assert!(conv.has_older && !conv.has_newer);
    assert!(conv.messages.iter().any(|m| m.compact), "groups");
    // The names are a request of their own and may land after the page.
    until(&engine, &rx, "names arrive", |e| e.conversation().filter(|c| c.messages.iter().any(|m| m.author.name != "…")));
    let oldest = conv.messages[0].id.clone();

    engine.load_older(false);
    let conv = until(&engine, &rx, "an older page", |e| e.conversation().filter(|c| c.messages.len() == 100));
    assert_eq!(conv.messages[50].id, oldest);

    engine.send_message(false, "Hallo **alle**".into(), false);
    // Found by its text and key, not as the last row: Dana keeps writing into this channel.
    let pending = until(&engine, &rx, "the pending message", |e| {
        e.conversation().and_then(|c| c.messages.into_iter().rev().find(|m| m.mine && m.spans.iter().any(|s| s.text == "alle")))
    });
    let sent = until(&engine, &rx, "the sent message", |e| {
        e.conversation()
            .and_then(|c| c.messages.into_iter().find(|m| m.key == pending.key))
            .filter(|m| m.delivery == Delivery::Delivered && m.spans.iter().any(|s| s.text == "alle"))
    });
    assert_eq!(sent.key, pending.key, "the row stays the same row once delivered");
    assert_eq!(engine.conversation().and_then(|c| c.last_mine), Some(sent.id.clone()), "the sent message is the one Up edits");
    engine.react(sent.id.clone(), "🎉".into());
    until(&engine, &rx, "the reaction", |e| {
        e.conversation()
            .and_then(|c| c.messages.into_iter().find(|m| m.id == sent.id))
            .filter(|m| m.reactions.iter().any(|r| r.mine && r.emoji == "🎉"))
    });
}

#[test]
fn show_newest_pages_back_to_the_newest_messages_and_scrolls_there() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open(demo::BUSY.into());
    let mut conv = until(&engine, &rx, "the busy channel", |e| e.conversation().filter(|c| c.channel == demo::BUSY && c.fresh));
    let newest = conv.messages.last().unwrap().id.clone();

    while !conv.has_newer {
        let oldest = conv.messages[0].id.clone();
        engine.load_older(false);
        conv = until(&engine, &rx, "an older page", |e| {
            e.conversation().filter(|c| !c.loading_older && c.messages.first().map(|m| m.id.as_str()) != Some(oldest.as_str()))
        });
    }
    assert!(conv.has_newer);
    assert!(!conv.messages.iter().any(|m| m.id == newest), "the newest fell out of the window");

    let serial = conv.scroll.serial;
    engine.show_newest(false);
    let conv = until(&engine, &rx, "the newest page back", |e| {
        e.conversation().filter(|c| !c.has_newer && c.messages.iter().any(|m| m.id == newest))
    });
    assert!(!conv.has_newer);
    assert!(conv.scroll.serial > serial);
    assert_eq!(conv.scroll.message, None);

    // Already on the newest page: only bumps the scroll target to the bottom.
    let serial = conv.scroll.serial;
    engine.show_newest(false);
    let conv = until(&engine, &rx, "a scroll to bottom", |e| e.conversation().filter(|c| c.scroll.serial > serial));
    assert_eq!(conv.scroll.serial, serial + 1);
    assert_eq!(conv.scroll.message, None);
    assert!(!conv.has_newer);
}

#[test]
fn threads_open_beside_the_conversation() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open(demo::BUSY.into());
    let root = until(&engine, &rx, "a thread", |e| {
        e.conversation().filter(|c| c.channel == demo::BUSY && c.fresh).and_then(|c| c.messages.into_iter().find(|m| m.replies > 0))
    });
    engine.open_thread(root.id.clone());
    let thread = until(&engine, &rx, "the replies", |e| e.thread().filter(|t| t.fresh && t.root.is_some() && !t.messages.is_empty()));
    assert_eq!(thread.thread.as_deref(), Some(root.id.as_str()));
    engine.send_message(true, "Antwort".into(), true);
    until(&engine, &rx, "the reply", |e| {
        e.thread().filter(|t| t.messages.iter().any(|m| m.mine && m.spans.first().is_some_and(|s| s.text == "Antwort")))
    });
    engine.close_thread();
    until(&engine, &rx, "the closed thread", |e| e.thread().is_none().then_some(()));
    let echo = until(&engine, &rx, "the reply also in the channel", |e| {
        e.conversation().and_then(|c| c.messages.into_iter().find(|m| m.echo_of.is_some() && m.mine))
    });
    let reply = echo.echo_of.clone().expect("the copy names its reply");
    engine.open_thread(reply.clone());
    let t = until(&engine, &rx, "the thread from the copy", |e| e.thread().filter(|t| t.fresh && t.thread.as_deref() == Some(root.id.as_str())));
    assert!(t.messages.iter().any(|m| m.id == reply && m.marked), "the reply is shown in its thread");
    engine.close_thread();
    until(&engine, &rx, "the closed thread", |e| e.thread().is_none().then_some(()));
    engine.open_thread(root.id.clone());
    until(&engine, &rx, "the thread from its root", |e| e.thread().filter(|t| t.fresh && t.thread.as_deref() == Some(root.id.as_str()) && !t.messages.is_empty()));
}

#[test]
fn slack_apps_answer_commands_clicks_and_forms() {
    use crate::slack::{ControlKind, FieldValue};
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open("c-vertrieb".into());
    let conv = until(&engine, &rx, "the app's message and commands", |e| {
        e.conversation()
            .filter(|c| c.channel == "c-vertrieb" && c.fresh && !c.commands.is_empty() && c.messages.iter().any(|m| m.id == demo::SLACK_MESSAGE))
    });
    assert_eq!(conv.commands[0].command, "/deploy");
    let m = conv.messages.iter().find(|m| m.id == demo::SLACK_MESSAGE).cloned().unwrap();
    assert_eq!(m.bot.as_deref(), Some("Deploybot"));
    assert_eq!(m.controls.iter().map(|c| c.kind).collect::<Vec<_>>(), [ControlKind::Button, ControlKind::Choice]);

    engine.send_message(false, "/deploy prod".into(), false);
    let own = until(&engine, &rx, "the answer only the person sees", |e| e.conversation().and_then(|c| c.messages.into_iter().find(|m| m.only_me)));
    assert!(own.spans.iter().any(|s| s.text == "prod"));
    assert!(
        !engine.conversation().unwrap().messages.iter().any(|m| m.mine && m.spans.iter().any(|s| s.text.contains("/deploy"))),
        "a command is no message"
    );
    let stop = own.controls.first().cloned().unwrap();
    engine.press(own.id.clone(), stop.block_id, stop.action_id, None);
    until(&engine, &rx, "the answer gone", |e| e.conversation().filter(|c| !c.messages.iter().any(|m| m.only_me)));

    let env = m.controls[1].clone();
    engine.press(m.id.clone(), env.block_id, env.action_id, Some(env.options[1].value.clone()));
    until(&engine, &rx, "the replaced message", |e| {
        e.conversation().and_then(|c| c.messages.into_iter().find(|x| x.id == demo::SLACK_MESSAGE)).filter(|x| x.edited && x.controls.is_empty())
    });

    engine.send_message(false, "/deploy freigabe".into(), false);
    let form = until(&engine, &rx, "the form", |e| e.conversation().and_then(|c| c.form));
    assert_eq!((form.title.as_str(), form.submit.as_deref(), form.fields.len()), ("Freigabe", Some("Freigeben"), 1));
    let reason = |text: &str| vec![FieldValue { action_id: "reason".into(), values: vec![text.into()] }];
    engine.submit_form(form.id.clone(), reason("ok"));
    let form = until(&engine, &rx, "the app's error", |e| e.conversation().and_then(|c| c.form).filter(|f| f.fields[0].error.is_some()));
    assert_eq!(form.fields[0].values, ["ok"]);
    engine.submit_form(form.id.clone(), reason("Tests sind grün"));
    until(&engine, &rx, "the form closed and the app's answer", |e| {
        e.conversation()
            .filter(|c| c.form.is_none() && c.messages.iter().any(|m| m.bot.is_some() && m.spans.iter().any(|s| s.text.contains("Tests sind grün"))))
    });
}

#[test]
fn search_finds_and_reveals_old_messages() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.search("Barrierefreiheit".into(), false);
    let results = until(&engine, &rx, "hits", |e| Some(e.search_results()).filter(|s| !s.busy && !s.hits.is_empty()));
    let hit = results.hits.iter().rev().find(|h| h.thread.is_none() && h.channel == demo::BUSY).cloned();
    let Some(hit) = hit else { return };
    engine.reveal(hit.id.clone());
    let conv =
        until(&engine, &rx, "the hit in its conversation", |e| e.conversation().filter(|c| c.messages.iter().any(|m| m.id == hit.id && m.marked)));
    assert_eq!(conv.scroll.message.as_deref(), Some(hit.id.as_str()));
}

#[test]
fn helpers_for_the_composer() {
    assert_eq!(mention_query("Hallo @an".into()).as_deref(), Some("an"));
    assert_eq!(channel_name("Team Nord".into()), "team-nord");
    let p =
        PersonView { id: "p1".into(), name: "Ana".into(), initials: "A".into(), color: 0, online: false, image: None, status_emoji: String::new() };
    assert_eq!(mention_text(p), "@[Ana](person:p1) ");
    assert_eq!(quick_reactions().len(), 6);
}

#[test]
fn a_channel_offers_to_mention_everyone_but_a_direct_message_does_not() {
    let words = |kind, q: &str| everyone_mentions(kind, q.into()).into_iter().map(|m| m.text).collect::<Vec<_>>();
    assert_eq!(words(RowKind::Channel, ""), ["@channel", "@here"]);
    assert_eq!(words(RowKind::Private, "He"), ["@here"]);
    assert!(words(RowKind::Channel, "ana").is_empty());
    assert!(words(RowKind::Direct, "").is_empty());
    assert!(words(RowKind::Group, "h").is_empty());
    assert_eq!(everyone_mentions(RowKind::Channel, "c".into())[0].about, lang::t().notifies_everyone);
}

#[test]
fn a_direct_message_from_someone_else_alerts_while_the_window_is_away() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.set_focused(false);
    let seen = Mutex::new(Vec::new());
    let alert = until(&engine, &rx, "a direct alert", |e| {
        let mut seen = seen.lock().unwrap();
        seen.extend(e.take_alerts());
        seen.iter().find(|a| a.channel == "d-dana").cloned()
    });
    let mention = seen.lock().unwrap().iter().find(|a| a.channel == demo::BUSY).cloned().expect("the mention alerts too");
    assert_eq!(mention.title, "Dana Yilmaz in #produkt-und-design-entscheidungen");
    let alert = &alert;
    assert_eq!(alert.title, "Dana Yilmaz");
    assert_eq!(alert.channel, "d-dana");
    assert!(!alert.body.is_empty());
    engine.open_alert(alert.clone());
    until(&engine, &rx, "the alerted conversation", |e| {
        e.conversation().filter(|c| c.channel == "d-dana" && c.messages.iter().any(|m| m.id == alert.message))
    });
}

#[test]
fn a_huddle_in_a_direct_message_rings_until_it_is_answered() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    assert!(engine.ring().is_none(), "nothing rings by itself");
    engine.open("d-chris".into());
    until(&engine, &rx, "the conversation with Chris", |e| e.conversation().filter(|c| c.channel == "d-chris" && c.fresh));
    engine.send_message(false, "Hast du kurz Zeit?".into(), false);
    let ring = until(&engine, &rx, "the ring", |e| e.ring());
    assert_eq!(ring.channel, "d-chris");
    assert_eq!(ring.caller.id, "p-chris");
    assert_eq!(ring.workspace, demo::WORKSPACE);
    engine.dismiss_ring();
    until(&engine, &rx, "the ring to stop", |e| e.ring().is_none().then_some(()));
    std::thread::sleep(Duration::from_millis(800));
    assert!(engine.ring().is_none(), "an answered huddle rings no more");
}

#[test]
fn a_huddle_answered_on_the_phones_call_screen_goes_in_and_a_declined_one_stops_ringing() {
    let _turn = ONE_ROOM.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open("d-chris".into());
    until(&engine, &rx, "the conversation with Chris", |e| e.conversation().filter(|c| c.channel == "d-chris" && c.fresh));
    engine.send_message(false, "Hast du kurz Zeit?".into(), false);
    until(&engine, &rx, "the ring", |e| e.ring());
    engine.decline_call(demo::WORKSPACE.into(), "d-chris".into());
    until(&engine, &rx, "the ring to stop", |e| e.ring().is_none().then_some(()));
    std::thread::sleep(Duration::from_millis(800));
    assert!(engine.ring().is_none(), "a declined call rings no more");

    engine.answer_call(demo::WORKSPACE.into(), "d-chris".into());
    until(&engine, &rx, "the huddle", |e| e.meeting().filter(|m| m.huddle && m.channel.as_deref() == Some("d-chris")));
}

#[test]
fn a_call_answered_before_its_workspace_started_goes_in_once_it_starts() {
    let _turn = ONE_ROOM.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (engine, rx) = demo();
    engine.answer_call(demo::WORKSPACE.into(), "d-chris".into());
    until(&engine, &rx, "the huddle", |e| e.meeting().filter(|m| m.huddle && m.channel.as_deref() == Some("d-chris")));
}

#[test]
fn an_attached_image_comes_to_this_computer_to_show_in_the_conversation() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open(demo::BUSY.into());
    let path = until(&engine, &rx, "the image preview", |e| {
        e.conversation().filter(|c| c.channel == demo::BUSY).and_then(|c| c.messages.iter().flat_map(|m| &m.files).find_map(|f| f.preview.clone()))
    });
    let png = std::fs::read(&path).expect("the preview is on disk");
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "a PNG");
    assert!(png.ends_with(&[0xAE, 0x42, 0x60, 0x82]), "ends with its IEND chunk");
    println!("preview {path}");
}

#[test]
fn profile_pictures_come_to_this_computer_and_the_initials_stay_without_one() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open(demo::BUSY.into());
    let authors =
        |e: &Engine| e.conversation().filter(|c| c.channel == demo::BUSY).map(|c| c.messages.iter().map(|m| m.author.clone()).collect::<Vec<_>>());
    let dana = until(&engine, &rx, "Dana's picture", |e| authors(e)?.into_iter().find(|a| a.name == "Dana Yilmaz" && a.image.is_some()));
    let png = std::fs::read(dana.image.as_deref().unwrap()).expect("the picture is on disk");
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "a PNG");
    let chris = until(&engine, &rx, "Chris among the authors", |e| authors(e)?.into_iter().find(|a| a.name == "Chris Lindqvist"));
    assert_eq!(chris.image, None, "no picture, so the initials show");
}

#[test]
fn a_profile_shows_how_someone_is_reachable_and_what_they_wrote() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    let chris = until(&engine, &rx, "Chris", |e| e.profile("p-chris".into()));
    assert_eq!((chris.person.name.as_str(), chris.availability.as_str(), chris.me), ("Chris Lindqvist", "Abwesend", false));
    assert_eq!((chris.status.as_str(), chris.role.as_str()), ("🚆 Im Zug nach Hamburg", "Mitglied"));
    assert_eq!(chris.person.status_emoji, "🚆", "shown after the name");
    let fatma = until(&engine, &rx, "Fatma", |e| e.profile("p-fatma".into()));
    assert_eq!((fatma.status.as_str(), fatma.person.status_emoji.as_str()), ("🌴", "🌴"), "an emoji without a text");
    let me = until(&engine, &rx, "the person themselves", |e| e.profile(demo::ME.into()).filter(|p| p.me));
    assert!(me.status.is_empty(), "nothing written");
    assert_eq!(me.role, "Admin");
    assert_eq!(engine.profile("nobody".into()), None);
}

#[test]
fn the_person_is_away_after_five_minutes_off_the_computer_and_online_when_back() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the own card", |e| e.profile(demo::ME.into()).filter(|p| p.me && p.availability == "Online"));
    assert!(engine.account().person.is_some_and(|p| p.online), "the window in front counts as used");

    engine.set_idle(301.0);
    until(&engine, &rx, "the own dot away", |e| e.account().person.filter(|p| !p.online));
    until(&engine, &rx, "the own card away", |e| e.profile(demo::ME.into()).filter(|p| p.availability == "Abwesend"));

    engine.set_focused(true);
    engine.set_idle(2.0);
    until(&engine, &rx, "the own dot back", |e| e.account().person.filter(|p| p.online));
    until(&engine, &rx, "the own card back", |e| e.profile(demo::ME.into()).filter(|p| p.availability == "Online"));
}

#[test]
fn the_person_sets_a_status_until_a_time_and_clears_it() {
    let (engine, rx) = demo();
    let first = until(&engine, &rx, "the own status", |e| e.account().status);
    assert_eq!((first.text.as_str(), first.busy, first.until), ("", false, None));

    let eight = jiff::Timestamp::now().as_second() + 3 * 3600;
    engine.set_status("  Nicht erreichbar  ".into(), String::new(), true, StatusEnd::At { seconds: eight });
    let set = until(&engine, &rx, "the status set", |e| e.account().status.filter(|s| s.busy));
    assert_eq!((set.text.as_str(), set.emoji.as_str(), set.until), ("Nicht erreichbar", "💬", Some(eight)));
    assert!(set.until_label.starts_with("bis "), "{}", set.until_label);
    let me = until(&engine, &rx, "the own card", |e| e.profile(demo::ME.into()).filter(|p| !p.status.is_empty()));
    assert_eq!((me.status.as_str(), me.availability.as_str()), ("💬 Nicht erreichbar", "Beschäftigt"));

    let holiday = &status_suggestions()[5];
    assert_eq!((holiday.emoji.as_str(), holiday.text.as_str(), holiday.end), ("🌴", "Im Urlaub", StatusEnd::Never));
    engine.set_status(holiday.text.clone(), holiday.emoji.clone(), false, holiday.end);
    let away = until(&engine, &rx, "the suggestion set", |e| e.account().status.filter(|s| s.emoji == "🌴"));
    assert_eq!((away.text.as_str(), away.busy, away.until), ("Im Urlaub", false, None));
    let card = until(&engine, &rx, "the emoji above the own picture", |e| e.account().person.filter(|p| p.status_emoji == "🌴"));
    assert_eq!(card.name, "Anna Becker");

    engine.set_status("Später".into(), String::new(), false, StatusEnd::At { seconds: jiff::Timestamp::now().as_second() - 60 });
    assert_eq!(until(&engine, &rx, "the refusal", |e| e.take_notice()), "Wähle eine Zeit, die noch kommt.");

    engine.clear_status();
    let cleared = until(&engine, &rx, "the status cleared", |e| e.account().status.filter(|s| !s.busy && s.emoji.is_empty()));
    assert_eq!((cleared.text.as_str(), cleared.until, cleared.until_label.as_str()), ("", None, ""));
    assert_eq!(status_end_label(StatusEnd::Never), "Bis ich ihn ändere");
    assert_eq!(status_end_label(StatusEnd::HalfHour), "30 Minuten");
}

#[test]
fn an_own_status_shows_at_once_beside_the_own_name_in_the_open_conversation() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    // A quiet conversation, so nothing else redraws it in between.
    engine.open("d-chris".into());
    engine.send_message(false, "Bis gleich".into(), false);
    let own = |e: &Engine| {
        e.conversation().filter(|c| c.channel == "d-chris")?.messages.into_iter().rev().find(|m| m.mine && m.delivery == Delivery::Delivered)
    };
    until(&engine, &rx, "the own message", own);

    engine.set_status("Im Urlaub".into(), "🌴".into(), false, StatusEnd::Never);
    until(&engine, &rx, "the emoji above the own picture", |e| e.account().person.filter(|p| p.status_emoji == "🌴"));
    assert_eq!(own(&engine).map(|m| m.author.status_emoji), Some("🌴".into()), "redrawn with the own picture, not later");
}

#[test]
fn a_message_sent_before_its_files_are_up_shows_them_at_once_and_delivers_them() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open("d-dana".into());
    until(&engine, &rx, "the conversation", |e| e.conversation().filter(|c| c.channel == "d-dana" && c.fresh));
    let dir = tempfile::tempdir().unwrap();
    let photo = dir.path().join("photo.png");
    std::fs::write(&photo, b"\x89PNG\r\n\x1a\nnot really").unwrap();
    let notes = dir.path().join("notes.txt");
    std::fs::write(&notes, b"Agenda").unwrap();
    engine.attach_files(
        false,
        vec![
            NewFile { path: photo.to_string_lossy().into(), name: "Foto.png".into() },
            NewFile { path: notes.to_string_lossy().into(), name: "Notizen.txt".into() },
        ],
    );
    engine.send_message(false, "Hier die Unterlagen".into(), false);
    let pending = until(&engine, &rx, "the pending message with its files", |e| {
        e.conversation().and_then(|c| c.messages.last().cloned()).filter(|m| m.mine && m.files.len() == 2)
    });
    assert!(pending.files[0].image && pending.files[0].preview.is_some(), "the photo shows from this phone");
    // The server's copy can arrive before the answer to the post; the photo shows once both are in.
    let sent = until(&engine, &rx, "the delivered message with its files", |e| {
        e.conversation()
            .and_then(|c| c.messages.into_iter().find(|m| m.key == pending.key))
            .filter(|m| m.delivery == Delivery::Delivered && m.files.len() == 2 && m.files[0].preview.is_some())
    });
    assert_eq!(sent.files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["Foto.png", "Notizen.txt"]);
    let photo = sent.files[0].preview.clone().expect("the delivered photo is not fetched again");
    assert!(std::fs::read(photo).unwrap().starts_with(b"\x89PNG"));
    assert_eq!(engine.unsent(), 0);
}

#[test]
fn after_a_wake_live_changes_and_sending_go_on() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.wake();
    engine.open("d-dana".into());
    until(&engine, &rx, "the conversation", |e| e.conversation().filter(|c| c.channel == "d-dana" && c.fresh));
    engine.send_message(false, "Wieder da".into(), false);
    until(&engine, &rx, "the message after the wake", |e| {
        e.conversation()
            .and_then(|c| c.messages.last().cloned())
            .filter(|m| m.mine && m.delivery == Delivery::Delivered && m.spans.iter().any(|s| s.text == "Wieder da"))
    });
    assert!(engine.sign_in_url("openbase://openteams/signed-in".into()).is_none(), "no sign-in in the sample");
    assert!(engine.add_workspace_url("openbase://openteams/signed-in".into()).is_none(), "no other account in the sample");
}

#[test]
fn a_notification_opens_its_thread() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open(demo::BUSY.into());
    let root = until(&engine, &rx, "a thread", |e| {
        e.conversation().filter(|c| c.channel == demo::BUSY && c.fresh).and_then(|c| c.messages.into_iter().find(|m| m.replies > 0))
    });
    engine.open("d-dana".into());
    until(&engine, &rx, "another conversation", |e| e.conversation().filter(|c| c.channel == "d-dana"));
    engine.open_push(demo::WORKSPACE.into(), format!("/t/{}/m/{}", root.id, root.id));
    until(&engine, &rx, "the thread", |e| {
        e.thread().filter(|t| t.thread.as_deref() == Some(root.id.as_str())).and(e.conversation().filter(|c| c.channel == demo::BUSY))
    });
}

#[test]
fn the_activity_opens_a_notification_and_reads_them_all() {
    let (engine, rx) = demo();
    let sidebar = until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    assert!(sidebar.direct.iter().any(|r| r.id == "d-ben"));
    assert!(sidebar.direct.iter().all(|r| matches!(r.kind, RowKind::Direct | RowKind::Group)), "only direct messages");
    assert!(sidebar.direct.iter().all(|r| !r.when.is_empty()), "each with the time of its newest message");

    let activity = until(&engine, &rx, "the activity", |e| Some(e.activity()).filter(|a| a.loaded && a.unread > 0));
    let ben = activity.items.iter().find(|n| n.unread && n.title == "Ben Okafor").cloned().expect("Ben's direct message");
    assert_eq!(ben.sender.as_ref().map(|p| p.id.as_str()), Some("p-ben"));
    assert_eq!(ben.channel.as_deref(), Some("d-ben"));
    assert!(activity.items.iter().any(|n| !n.unread), "read ones stay listed");

    engine.open_notice(ben.id.clone());
    until(&engine, &rx, "Ben's conversation", |e| e.conversation().filter(|c| c.channel == "d-ben"));
    until(&engine, &rx, "the notification read", |e| e.activity().items.into_iter().find(|n| n.id == ben.id).filter(|n| !n.unread));

    let listed: Vec<String> = engine.activity().items.into_iter().map(|n| n.id).collect();
    engine.read_all_notices();
    until(&engine, &rx, "all read", |e| e.activity().items.iter().filter(|n| listed.contains(&n.id)).all(|n| !n.unread).then_some(()));
}

#[test]
fn threads_lists_the_persons_threads_and_opens_one_beside_the_list() {
    let (engine, rx) = demo();
    engine.set_focused(true);
    let start = until(&engine, &rx, "the unread reply", |e| Some(e.sidebar()).filter(|s| s.loaded && s.unread_threads == 1));
    engine.show(Showing::Threads);
    let shown = until(&engine, &rx, "the threads", |e| Some(e.threads()).filter(|t| t.loaded && !t.items.is_empty()));
    let sidebar = engine.sidebar();
    assert_eq!((sidebar.showing, sidebar.selected, sidebar.can_go_back), (Showing::Threads, None, true));
    assert!(shown.items.iter().all(|t| t.replies > 0 && !t.latest.is_empty() && t.latest.len() <= 2 && !t.title.is_empty()));

    let new = shown.items.iter().find(|t| t.unread > 0).cloned().expect("the thread with the unread reply");
    engine.open_thread(new.latest[0].id.clone());
    let thread = until(&engine, &rx, "the thread beside", |e| e.thread().filter(|t| t.fresh && t.root.is_some()));
    assert_eq!((thread.thread.as_deref(), thread.channel.as_str()), (Some(new.root.id.as_str()), new.channel.as_str()));
    until(&engine, &rx, "the thread read", |e| (e.sidebar().unread_threads == 0).then_some(()));
    assert_eq!(engine.sidebar().showing, Showing::Threads, "the list stays");

    engine.go_back();
    until(&engine, &rx, "the conversation again", |e| Some(e.sidebar()).filter(|s| s.selected == start.selected && s.selected.is_some()));
    until(&engine, &rx, "the thread closed with its list", |e| e.thread().is_none().then_some(()));
}

#[test]
fn a_reply_from_someone_else_brings_its_thread_up_and_all_are_read_at_once() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the unread reply", |e| Some(e.sidebar()).filter(|s| s.unread_threads == 1));
    engine.show(Showing::Threads);
    let new = until(&engine, &rx, "the threads", |e| e.threads().items.into_iter().find(|t| t.unread > 0));
    engine.read_all_threads();
    until(&engine, &rx, "all read", |e| (e.sidebar().unread_threads == 0 && e.threads().items.iter().all(|t| t.unread == 0)).then_some(()));
    engine.open_thread(new.root.id.clone());
    until(&engine, &rx, "the thread", |e| e.thread().filter(|t| t.fresh));
    engine.send_message(true, "Bin dabei".into(), false);
    until(&engine, &rx, "the own reply in the list", |e| {
        e.threads().items.first().filter(|t| t.root.id == new.root.id && t.latest.last().is_some_and(|m| m.mine)).map(|_| ())
    });
}

#[test]
fn a_saved_message_is_marked_listed_and_shown_where_it_was_written() {
    let (engine, rx) = demo();
    let last = until(&engine, &rx, "the first channel", |e| {
        e.conversation().filter(|c| c.fresh).and_then(|c| c.messages.into_iter().rev().find(|m| !m.notice && !m.saved))
    });
    let marked = |e: &Engine, id: &str| e.conversation().and_then(|c| c.messages.into_iter().find(|m| m.id == id)).map(|m| m.saved);
    engine.save(last.id.clone(), true);
    until(&engine, &rx, "the notice", |e| e.take_notice());
    assert_eq!(marked(&engine, &last.id), Some(true));

    engine.show(Showing::Saved);
    let list = until(&engine, &rx, "the saved messages", |e| Some(e.saved()).filter(|s| s.loaded));
    assert_eq!(list.items[0].message.id, last.id, "the last saved first");
    let other = list.items.iter().find(|s| s.channel != list.items[0].channel).cloned().expect("one from elsewhere");
    engine.save(last.id.clone(), false);
    until(&engine, &rx, "off the list", |e| e.saved().items.iter().all(|s| s.message.id != last.id).then_some(()));

    engine.reveal(other.message.id.clone());
    let conv = until(&engine, &rx, "its conversation", |e| e.conversation().filter(|c| c.channel == other.channel && c.fresh));
    assert!(conv.messages.iter().any(|m| m.id == other.message.id && m.saved));
    assert_eq!(engine.sidebar().showing, Showing::Conversation);
}

#[test]
fn a_peeked_conversation_stays_unread_until_it_is_marked_read() {
    let (engine, rx) = demo();
    engine.set_focused(true);
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    let unread = |e: &Engine, id: &str| e.sidebar().sections.iter().flat_map(|s| &s.rows).find(|r| r.id == id).map(|r| r.unread);
    assert_eq!(unread(&engine, "c-zufall"), Some(9));

    engine.peek("c-zufall".into());
    until(&engine, &rx, "#zufall", |e| e.conversation().filter(|c| c.channel == "c-zufall" && c.fresh && !c.messages.is_empty()));
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(unread(&engine, "c-zufall"), Some(9), "looking at it does not read it");

    engine.peek("d-ben".into());
    until(&engine, &rx, "Ben's conversation", |e| e.conversation().filter(|c| c.channel == "d-ben" && c.fresh));
    engine.mark_read("c-zufall".into());
    until(&engine, &rx, "#zufall read while closed", |e| (unread(e, "c-zufall") == Some(0)).then_some(()));
    assert_eq!(unread(&engine, "d-ben"), Some(2), "the open one is still unread");
    engine.mark_read("d-ben".into());
    until(&engine, &rx, "Ben's conversation read", |e| (unread(e, "d-ben") == Some(0)).then_some(()));
}

#[test]
fn a_file_put_into_the_composer_goes_with_the_message() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    engine.open(demo::BUSY.into());
    until(&engine, &rx, "the busy channel", |e| e.conversation().filter(|c| c.channel == demo::BUSY && c.fresh));

    let path = std::env::temp_dir().join(format!("openteams-attach-{}.png", std::process::id()));
    std::fs::write(&path, b"\x89PNG not really").unwrap();
    engine.attach_file(false, path.to_string_lossy().into());
    let ready = until(&engine, &rx, "the uploaded file", |e| {
        e.conversation().and_then(|c| c.attachments.first().cloned()).filter(|a| a.state == view::AttachmentState::Ready)
    });
    assert!(ready.image);
    assert!(ready.name.ends_with(".png"));

    engine.send_message(false, String::new(), false);
    // The sample colleague writes here all the time, so the message need not be the last one.
    let sent = until(&engine, &rx, "the message with the file", |e| {
        e.conversation().and_then(|c| {
            c.messages.into_iter().rev().find(|m| m.mine && m.delivery == Delivery::Delivered && m.files.iter().any(|f| f.name == ready.name))
        })
    });
    assert_eq!(sent.files[0].name, ready.name);
    assert_eq!(sent.files[0].content_type, "image/png");
    assert!(engine.conversation().unwrap().attachments.is_empty(), "the composer is empty again");
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_workspace_without_openteams_stays_out_of_the_rail() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    let account = until(&engine, &rx, "only the workspace with Teams", |e| Some(e.account()).filter(|a| a.workspaces.len() == 1));
    assert_eq!(account.workspaces[0].id, demo::WORKSPACE);
    assert_eq!(account.problem, None);
    engine.select_workspace(demo::BARE.into());
    std::thread::sleep(Duration::from_millis(200));
    let account =
        until(&engine, &rx, "still in the workspace with Teams", |e| Some(e.account()).filter(|a| a.current.as_deref() == Some(demo::WORKSPACE)));
    assert_eq!(account.workspaces.len(), 1);
}

#[test]
fn a_blocked_person_s_messages_are_hidden_until_unblocked() {
    let (engine, rx) = demo();
    let conv = until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));
    let other = conv.messages.iter().find(|m| !m.mine && m.bot.is_none()).expect("a message of someone else").clone();
    let author = other.author.id.clone();
    let theirs = conv.messages.iter().filter(|m| m.author.id == author).count();

    engine.block(author.clone(), true);
    let hidden = until(&engine, &rx, "their messages hidden", |e| e.conversation().filter(|c| c.messages.iter().all(|m| m.author.id != author)));
    assert_eq!(hidden.messages.len(), conv.messages.len() - theirs);
    until(&engine, &rx, "blocked on their card", |e| e.profile(author.clone()).filter(|p| p.blocked));

    engine.block(author.clone(), false);
    until(&engine, &rx, "their messages back", |e| e.conversation().filter(|c| c.messages.iter().any(|m| m.author.id == author)));

    engine.report(other.id.clone(), "beleidigend".into());
    until(&engine, &rx, "the notice", |e| e.take_notice().filter(|n| n.starts_with("Gemeldet")));
}

#[test]
fn the_assistant_is_a_contact_with_its_recent_chats() {
    let (engine, rx) = demo();
    let a = until(&engine, &rx, "the assistant's chats", |e| Some(e.assistant()).filter(|a| a.available && !a.chats.is_empty()));
    assert_eq!(a.name, "Assistent");
    assert_eq!(a.chats[0].title, "Design-Review vorbereiten");
    assert_eq!(a.chats[0].waiting, 1);
    assert_eq!(a.waiting, 1);

    engine.open_assistant(None);
    let chat = until(&engine, &rx, "the newest chat", |e| {
        Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Chat && !a.chat.loading && !a.chat.lines.is_empty())
    });
    assert!(chat.chats[0].selected);
    assert_eq!(chat.chat.pending.len(), 1);

    engine.decide_assistant(chat.chat.pending[0].id.clone(), true);
    let done = until(&engine, &rx, "the decision", |e| {
        Some(e.assistant()).filter(|a| a.chat.pending.is_empty() && a.waiting == 0 && a.chat.lines.len() == 3)
    });
    assert!(done.chat.lines[2].spans.iter().any(|s| s.text.contains("angelegt")));

    engine.new_assistant_chat();
    until(&engine, &rx, "a new chat", |e| Some(e.assistant()).filter(|a| a.chat.id.is_none() && a.chat.lines.is_empty()));
    // Nothing goes to the AI before the person agreed; "Not now" sends nothing.
    engine.send_to_assistant("Was kannst du hier?".into());
    let asked = until(&engine, &rx, "the question", |e| Some(e.assistant()).filter(|a| a.chat.consent.is_some()));
    assert!(asked.chat.lines.is_empty() && !asked.chat.busy && asked.chat.id.is_none());
    assert!(asked.chat.consent.as_ref().is_some_and(|c| c.text.starts_with("Assistent ist eine KI") && c.text.contains("OpenRouter")));
    engine.answer_assistant_consent(false);
    let declined = until(&engine, &rx, "the question gone", |e| Some(e.assistant()).filter(|a| a.chat.consent.is_none()));
    assert!(declined.chat.lines.is_empty() && declined.chat.id.is_none());
    engine.send_to_assistant("Was kannst du hier?".into());
    until(&engine, &rx, "asked again", |e| Some(e.assistant()).filter(|a| a.chat.consent.is_some()));
    engine.answer_assistant_consent(true);
    let started =
        until(&engine, &rx, "the reply", |e| Some(e.assistant()).filter(|a| a.chat.id.is_some() && !a.chat.busy && a.chat.lines.len() == 2));
    assert_eq!(started.chat.lines[1].kind, view::AssistantLineKind::Reply);
    let listed = until(&engine, &rx, "the new chat in the list", |e| Some(e.assistant()).filter(|a| a.chats.len() == 4));
    assert_eq!(listed.chats[0].title, "Was kannst du hier?");

    engine.open(demo::BUSY.into());
    until(&engine, &rx, "the channel in front", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Hidden));
}

#[test]
fn beside_a_conversation_the_assistant_reads_it_and_drafts_a_reply() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the assistant", |e| Some(e.assistant()).filter(|a| a.available));
    let conv = until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));
    engine.open_thread(conv.messages[0].id.clone());
    until(&engine, &rx, "a thread", |e| e.thread());

    engine.toggle_assistant_beside();
    let a = until(&engine, &rx, "the assistant beside", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Beside));
    assert_eq!(a.chat.context.as_deref(), Some("#allgemein"));
    until(&engine, &rx, "the thread closed", |e| e.thread().is_none().then_some(()));

    engine.send_message(false, "Release **morgen**:\n- Changelog\n> Bitte melden\n```\nnpm run release\n```".into(), false);
    until(&engine, &rx, "the formatted message", |e| e.conversation().filter(|c| c.messages.last().filter(|m| m.mine && m.delivery == view::Delivery::Delivered).is_some()));
    engine.send_to_assistant("Fass zusammen".into());
    until(&engine, &rx, "the question", |e| Some(e.assistant()).filter(|a| a.chat.consent.is_some()));
    engine.answer_assistant_consent(true);
    let summary = until(&engine, &rx, "the summary", |e| Some(e.assistant()).filter(|a| !a.chat.busy && a.chat.lines.len() == 2));
    assert!(summary.chat.lines[1].spans.iter().any(|s| s.text.contains("Nachrichten gelesen")), "it read the channel: {:?}", summary.chat.lines[1]);
    // The messages it read come as plain text, not as Markdown flattened into one line.
    let said: String = summary.chat.lines[1].spans.iter().map(|s| s.text.as_str()).collect();
    assert!(said.contains("Release morgen: Changelog Bitte melden npm run release"), "{said}");
    assert!(!said.contains("```") && !said.contains("- Changelog") && !said.contains("> Bitte"), "{said}");

    engine.send_to_assistant("Entwirf eine Antwort".into());
    let draft = until(&engine, &rx, "the draft", |e| e.take_assistant_draft());
    assert!(!draft.thread && draft.text.starts_with("Danke euch"));
    let a = until(&engine, &rx, "the step", |e| Some(e.assistant()).filter(|a| !a.chat.busy && a.chat.lines.len() == 4));
    assert_eq!(a.chat.lines[3].steps[0].state, view::StepState::Done);

    engine.toggle_assistant_beside();
    until(&engine, &rx, "hidden again", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Hidden));
    engine.toggle_assistant_beside();
    let again = until(&engine, &rx, "the same chat again", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Beside));
    assert_eq!(again.chat.lines.len(), 4, "the chat beside the same conversation stays");
}

#[test]
fn asked_about_a_saved_message_the_assistant_reads_it_and_not_the_conversation_behind_the_list() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the assistant", |e| Some(e.assistant()).filter(|a| a.available));
    let behind = until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));
    engine.show(Showing::Saved);
    let saved = until(&engine, &rx, "one from elsewhere", |e| e.saved().items.into_iter().find(|s| s.channel != behind.channel));
    engine.ask_assistant_about(saved.message.id.clone());
    let a = until(&engine, &rx, "the assistant beside", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Beside));
    assert_eq!(a.chat.about.map(|m| m.id), Some(saved.message.id));
    assert_ne!(a.chat.context.as_deref(), Some("#allgemein"));

    engine.answer_assistant_consent(true);
    engine.send_to_assistant("Fass zusammen".into());
    let done = until(&engine, &rx, "the answer", |e| Some(e.assistant()).filter(|a| !a.chat.busy && a.chat.lines.len() == 2));
    let said: String = done.chat.lines[1].spans.iter().map(|s| s.text.as_str()).collect();
    let leaked = behind.messages.iter().filter(|m| !m.notice).map(|m| m.spans.iter().map(|s| s.text.as_str()).collect::<String>());
    assert!(leaked.filter(|t| t.len() > 12).all(|t| !said.contains(&t)), "{said}");
}

#[test]
fn chats_with_the_assistant_are_found_by_what_was_said() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the assistant", |e| Some(e.assistant()).filter(|a| a.available));
    engine.search_assistant_chats("tastatur".into());
    let found = until(&engine, &rx, "a chat", |e| Some(e.assistant()).filter(|a| !a.searching && a.query == "tastatur"));
    assert_eq!(found.found.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Barrierefreiheit vor dem Release"]);
}

#[test]
fn back_and_forward_lead_through_the_places_of_the_main_pane() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the assistant's chats", |e| Some(e.assistant()).filter(|a| a.available && !a.chats.is_empty()));
    let start = until(&engine, &rx, "the first conversation", |e| Some(e.sidebar()).filter(|s| s.loaded && s.selected.is_some()));
    let first = start.selected.clone().unwrap();
    assert!(!start.can_go_back && !start.can_go_forward, "nowhere to go at the start");
    // Waits for the conversation in front together with where back and forward lead from it.
    let at = |id: &str, back: bool, forward: bool, what: &str| {
        until(&engine, &rx, what, |e| {
            Some(e.sidebar()).filter(|s| s.selected.as_deref() == Some(id) && (s.can_go_back, s.can_go_forward) == (back, forward))
        });
    };

    engine.open(demo::BUSY.into());
    engine.open("d-dana".into());
    engine.go_back();
    at(demo::BUSY, true, true, "back in the busy channel");
    engine.go_back();
    at(&first, false, true, "back at the start");
    engine.go_back();
    engine.go_forward();
    at(demo::BUSY, true, true, "forward again, after a back that led nowhere");
    engine.open(first.clone());
    at(&first, true, false, "opening a conversation ends the way forward");

    engine.open_assistant(None);
    until(&engine, &rx, "the assistant in the main pane", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Chat));
    engine.go_back();
    until(&engine, &rx, "the conversation again", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Hidden));
    at(&first, true, true, "the conversation the assistant was opened from");
    engine.go_forward();
    let chat = until(&engine, &rx, "the chat again", |e| Some(e.assistant()).filter(|a| a.place == view::AssistantPlace::Chat));
    assert!(chat.chats[0].selected, "the same chat with the assistant");
}

#[test]
fn a_member_adds_colleagues_to_a_channel_and_sees_them_in_it() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh));
    engine.open("c-gf".into());
    let c = until(&engine, &rx, "the private channel", |e| e.conversation().filter(|c| c.channel == "c-gf" && c.members == 3));
    assert!(c.can_add_people, "any member adds people, as on the web");

    engine.add_members("c-gf".into(), vec!["p-dana".into(), "p-ben".into()]);
    let c = until(&engine, &rx, "Dana in it", |e| e.conversation().filter(|c| c.channel == "c-gf" && c.members == 4));
    assert!(c.people.iter().any(|p| p.id == "p-dana"));

    engine.open("d-ben".into());
    let d = until(&engine, &rx, "the direct conversation", |e| e.conversation().filter(|c| c.channel == "d-ben" && c.members > 0));
    assert!(!d.can_add_people, "a direct message gets more people as a new one");
}

#[test]
fn a_channel_admin_makes_members_admins_and_removes_them() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh));
    engine.open("c-gf".into());
    let c = until(&engine, &rx, "the private channel", |e| e.conversation().filter(|c| c.channel == "c-gf" && c.members == 3));
    assert!(c.can_manage_members && c.can_remove_members);
    assert_eq!(c.admins, vec![demo::ME.to_string()]);

    engine.set_admin("c-gf".into(), "p-ben".into(), true);
    until(&engine, &rx, "Ben an admin", |e| e.conversation().filter(|c| c.admins.iter().any(|a| a == "p-ben")));
    engine.set_admin("c-gf".into(), "p-ben".into(), false);
    until(&engine, &rx, "Ben a member again", |e| e.conversation().filter(|c| c.admins == [demo::ME]));

    engine.remove_member("c-gf".into(), "p-georg".into());
    let c = until(&engine, &rx, "Georg gone", |e| e.conversation().filter(|c| c.channel == "c-gf" && c.members == 2));
    assert!(!c.people.iter().any(|p| p.id == "p-georg"));

    engine.open("d-ben".into());
    let d = until(&engine, &rx, "the direct conversation", |e| e.conversation().filter(|c| c.channel == "d-ben" && c.members > 0));
    assert!(!d.can_manage_members && d.admins.is_empty(), "a direct message has no admins");
}

/// The sample workspace has one meeting room for the whole process: meeting tests take turns.
static ONE_ROOM: Mutex<()> = Mutex::new(());

#[test]
fn a_huddle_starts_after_the_prejoin_with_the_microphone_on_and_the_camera_off() {
    let _turn = ONE_ROOM.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (engine, rx) = demo();
    let c = until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));
    assert!(c.can_huddle);
    assert!(c.huddle.is_empty(), "nobody huddles in #allgemein");
    let sidebar = engine.sidebar();
    let rows: Vec<&view::RowView> = sidebar.sections.iter().flat_map(|s| &s.rows).collect();
    assert!(rows.iter().find(|r| r.id == "c-vertrieb").is_some_and(|r| r.huddle), "the sales team huddles");
    assert!(!rows.iter().find(|r| r.id == c.channel).is_some_and(|r| r.huddle));

    engine.open_huddle(c.channel.clone(), Some("mic-headset".into()), None);
    let prejoin = until(&engine, &rx, "the prejoin", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Prejoin));
    assert!(prejoin.huddle && prejoin.people.is_empty());
    assert!(prejoin.microphone && !prejoin.camera, "heard and not seen unless the person changes it");
    engine.leave_meeting();
    until(&engine, &rx, "cancelled", |e| e.meeting().is_none().then_some(()));
    let c = until(&engine, &rx, "the channel", |e| e.conversation().filter(|v| v.channel == c.channel));
    assert!(c.huddle.is_empty(), "cancelling at the prejoin starts no huddle");

    engine.open_huddle(c.channel.clone(), Some("mic-headset".into()), None);
    until(&engine, &rx, "the prejoin again", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice { microphone: true, camera: false, microphone_device: Some("mic-headset".into()), speaker_device: None });
    let live = until(&engine, &rx, "the huddle", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Live && !m.people.is_empty()));
    assert!(live.huddle);
    assert_eq!(live.title, "#allgemein");
    assert!(live.microphone && !live.camera, "heard and not seen");
    assert!(live.dial_in.is_none());

    engine.open_huddle(c.channel.clone(), Some("mic-headset".into()), None);
    let again = until(&engine, &rx, "still the huddle", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Live));
    assert_eq!(again.people.len(), live.people.len(), "a second click keeps the same call");

    engine.leave_meeting();
    until(&engine, &rx, "closed", |e| e.meeting().is_none().then_some(()));
}

#[test]
fn a_huddles_chat_is_the_thread_of_its_line_and_stays_after_the_call() {
    let _turn = ONE_ROOM.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (engine, rx) = demo();
    let first = until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));

    engine.open_huddle("c-vertrieb".into(), Some("mic-headset".into()), None);
    let live = until(&engine, &rx, "the huddle", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Live));
    let mut guests: Vec<_> = live.people.iter().filter(|p| !p.own).map(|p| p.name.as_str()).collect();
    guests.sort_unstable();
    assert_eq!(guests, ["Ben Okafor", "Chris Lindqvist"]);
    assert_eq!(live.channel.as_deref(), Some("c-vertrieb"), "a running huddle is joined in one click");
    assert_eq!(engine.conversation().map(|c| c.channel), Some(first.channel), "going in leaves the person where they read");

    engine.open_huddle_thread();
    // The root comes with its own read, after or before the replies.
    let thread = until(&engine, &rx, "the huddle's thread", |e| e.thread().filter(|t| t.fresh && !t.messages.is_empty() && t.root.is_some()));
    assert_eq!(thread.channel, "c-vertrieb");
    assert_eq!(thread.thread.as_deref(), Some("m-huddle-now"));
    assert!(thread.root.as_ref().is_some_and(|r| r.notice), "the thread hangs on the huddle's line");
    assert!(thread.messages.iter().any(|m| m.author.id == "p-chris"), "what was written in the huddle");
    assert_eq!(engine.conversation().map(|c| c.channel).as_deref(), Some("c-vertrieb"));

    engine.leave_meeting();
    until(&engine, &rx, "closed", |e| e.meeting().is_none().then_some(()));
    engine.open("d-ben".into());
    let d = until(&engine, &rx, "the direct conversation", |e| e.conversation().filter(|c| c.channel == "d-ben" && c.fresh));
    let ended = d.messages.iter().find(|m| m.id == "m-huddle-ben").expect("the line of the huddle that ended");
    assert_eq!(ended.replies, 2, "its chat stays in its thread");
}

#[test]
fn a_huddle_from_a_profile_goes_into_the_direct_conversation_with_them() {
    let _turn = ONE_ROOM.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (engine, rx) = demo();
    until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));

    engine.huddle_with("p-dana".into(), Some("mic-headset".into()), None);
    until(&engine, &rx, "the prejoin", |e| e.meeting().filter(|m| m.huddle && m.phase == meet::MeetingPhase::Prejoin));
    engine.join_meeting(JoinChoice { microphone: true, camera: false, microphone_device: None, speaker_device: None });
    let live = until(&engine, &rx, "the huddle", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Live));
    assert!(live.huddle);
    assert!(live.microphone && !live.camera);
    assert_eq!(live.title, "Dana Yilmaz");
    let c = until(&engine, &rx, "the direct conversation", |e| e.conversation().filter(|c| c.channel == "d-dana"));
    assert!(c.can_huddle);

    engine.leave_meeting();
    until(&engine, &rx, "closed", |e| e.meeting().is_none().then_some(()));
}

#[test]
fn a_meeting_started_in_a_channel_opens_in_the_program() {
    let _turn = ONE_ROOM.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (engine, rx) = demo();
    until(&engine, &rx, "the first channel", |e| e.conversation().filter(|c| c.fresh && !c.messages.is_empty()));
    assert!(engine.meetings_here());
    engine.start_meeting();
    let prejoin = until(&engine, &rx, "the prejoin", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Prejoin));
    assert_eq!(prejoin.title, "#allgemein");
    assert!(prejoin.people.is_empty());

    engine.join_meeting(meet::JoinChoice { microphone: true, ..Default::default() });
    let live = until(&engine, &rx, "the meeting", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Live && !m.people.is_empty()));
    assert!(live.moderator && live.microphone && !live.camera);
    assert!(live.people[0].own, "the person comes first");
    assert!(live.people.iter().any(|p| p.kind == meet::ParticipantKind::Phone));
    assert!(live.people.iter().any(|p| p.hand && !p.own));
    assert!(live.dial_in.is_some());
    assert_eq!(live.recording, meet::Recording::Allowed);
    let ben = live.people.iter().find(|p| p.name == "Ben Okafor").and_then(|p| p.camera.clone()).expect("Ben's camera");
    until(&engine, &rx, "a frame of Ben", |e| e.meeting_frame(ben.clone(), 320, 180, 0));

    let lobby = until(&engine, &rx, "the lobby", |e| e.meeting().filter(|m| !m.lobby.is_empty()));
    engine.meeting_admit(lobby.lobby[0].id.clone(), true);
    until(&engine, &rx, "the guest inside", |e| {
        e.meeting().filter(|m| m.lobby.is_empty() && m.people.iter().any(|p| p.kind == meet::ParticipantKind::Guest && p.name == "Jonas Weber"))
    });

    engine.meeting_chat("Hallo zusammen".into());
    let chat = until(&engine, &rx, "an answer", |e| e.meeting().filter(|m| m.chat.len() == 2));
    assert!(chat.chat[0].own && !chat.chat[1].own);
    assert_eq!(chat.unread, 1, "the answer arrived while the chat was closed");
    engine.meeting_chat_open(true);
    until(&engine, &rx, "read", |e| e.meeting().filter(|m| m.unread == 0));

    engine.meeting_hand(true);
    until(&engine, &rx, "the own hand", |e| e.meeting().filter(|m| m.hand && m.people[0].hand));
    engine.meeting_react("🎉".into());
    engine.meeting_react("💩".into());
    let reacted = until(&engine, &rx, "a reaction", |e| e.meeting().filter(|m| !m.reactions.is_empty()));
    assert_eq!(reacted.reactions.iter().map(|r| r.emoji.as_str()).collect::<Vec<_>>(), ["🎉"]);

    engine.meeting_captions(true);
    until(&engine, &rx, "listening", |e| e.meeting().filter(|m| m.captions && m.listen));
    engine.meeting_caption("Guten Morgen".into(), true);
    until(&engine, &rx, "an own caption", |e| e.meeting().filter(|m| m.lines.iter().any(|l| l.text == "Guten Morgen")));

    engine.meeting_camera(true);
    until(&engine, &rx, "the camera on", |e| e.meeting().filter(|m| m.camera && m.people[0].camera.is_some()));
    engine.meeting_push_camera(4, 2, 16, vec![200; 32]);
    let own = until(&engine, &rx, "the own frame", |e| e.meeting_frame(meet::OWN_CAMERA.into(), 640, 360, 0));
    assert_eq!((own.width, own.height), (4, 2));

    engine.meeting_record(true);
    until(&engine, &rx, "the recording", |e| e.meeting().filter(|m| m.recording == meet::Recording::On && m.transcript));

    engine.meeting_end_for_all();
    let ended = until(&engine, &rx, "the end", |e| e.meeting().filter(|m| m.phase == meet::MeetingPhase::Ended));
    assert!(ended.ended.is_some());
    engine.leave_meeting();
    until(&engine, &rx, "closed", |e| e.meeting().is_none().then_some(()));
}

#[test]
fn an_android_device_registers_for_firebase_and_an_iphone_for_apple() {
    let device = |call_token: Option<&str>| crate::PushDevice {
        installation: "i".repeat(20),
        token: Some("t".into()),
        topic: "one.openbase.openteams".into(),
        sandbox: false,
        label: "Pixel".into(),
        call_token: call_token.map(str::to_string),
    };
    let android = crate::push_body(device(None), "fcm", "android");
    assert_eq!(
        (android["kind"].as_str(), android["platform"].as_str(), android["permission"].as_str()),
        (Some("fcm"), Some("android"), Some("granted"))
    );
    assert!(android.get("callToken").is_none());
    let iphone = crate::push_body(device(Some("c")), "apns", "ios");
    assert_eq!((iphone["kind"].as_str(), iphone["callToken"].as_str(), iphone["app"].as_str()), (Some("apns"), Some("c"), Some(crate::APP)));
}

#[test]
fn the_file_filter_includes_names_and_opens_the_post() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| e.sidebar().loaded.then_some(()));
    let filter = MessageFilter { channel: Some(demo::BUSY.into()), files: true, ..Default::default() };
    engine.filtered_search(String::new(), filter);
    let results = until(&engine, &rx, "the shared files", |e| Some(e.search_results()).filter(|r| !r.busy && !r.hits.is_empty()));
    let file = results.hits.iter().find(|h| h.spans.iter().any(|s| s.text.contains(".png"))).unwrap();
    engine.reveal(file.id.clone());
    until(&engine, &rx, "the file in its conversation", |e| e.conversation().filter(|c| c.messages.iter().any(|m| m.id == file.id)));
}

#[test]
fn the_pins_filter_pages_back_in_the_selected_channel() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| e.sidebar().loaded.then_some(()));
    let pins = |before| MessageFilter { channel: Some(demo::BUSY.into()), pinned: true, before, ..Default::default() };
    engine.filtered_search(String::new(), pins(None));
    let first = until(&engine, &rx, "pins", |e| Some(e.search_results()).filter(|r| !r.busy && r.older.is_some()));
    engine.filtered_search(String::new(), pins(first.older));
    let second = until(&engine, &rx, "older pins", |e| Some(e.search_results()).filter(|r| !r.busy && !r.hits.is_empty() && r.hits != first.hits));
    assert!(second.hits.iter().all(|h| h.channel == demo::BUSY && !first.hits.iter().any(|f| f.id == h.id)));
}

#[test]
fn the_oldest_page_of_a_filter_offers_no_older_one() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| e.sidebar().loaded.then_some(()));
    engine.filtered_search(String::new(), MessageFilter { channel: Some("d-anna".into()), ..Default::default() });
    let notes = until(&engine, &rx, "the only note", |e| Some(e.search_results()).filter(|r| !r.busy && !r.hits.is_empty()));
    assert_eq!((notes.hits.len(), notes.older), (1, None));
}

#[test]
fn a_filter_hides_the_messages_of_a_blocked_person() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| e.sidebar().loaded.then_some(()));
    engine.filtered_search(String::new(), MessageFilter { channel: Some("d-chris".into()), ..Default::default() });
    let theirs = |e: &Engine| e.search_results().hits.iter().any(|h| h.author.id == "p-chris");
    until(&engine, &rx, "their messages", |e| theirs(e).then_some(()));
    engine.block("p-chris".into(), true);
    let results = until(&engine, &rx, "them hidden", |e| (!theirs(e)).then(|| e.search_results()));
    assert!(!results.hits.is_empty(), "the person's own messages stay");
    assert_eq!(results.total as usize, results.hits.len());
}

#[test]
fn search_shows_a_cross_post_once_with_its_thread() {
    let (engine, rx) = demo();
    until(&engine, &rx, "the sidebar", |e| e.sidebar().loaded.then_some(()));
    engine.open(demo::BUSY.into());
    let root = until(&engine, &rx, "a thread", |e| {
        e.conversation().filter(|c| c.channel == demo::BUSY && c.fresh).and_then(|c| c.messages.into_iter().find(|m| m.replies > 0))
    });
    engine.open_thread(root.id.clone());
    until(&engine, &rx, "the replies", |e| e.thread().filter(|t| t.fresh && t.root.is_some()));
    engine.send_message(true, "Maplewalk6723".into(), true);
    until(&engine, &rx, "the copy", |e| e.conversation()?.messages.into_iter().find(|m| m.echo_of.is_some() && m.mine));
    engine.search("Maplewalk6723".into(), false);
    let result = until(&engine, &rx, "the search", |e| Some(e.search_results()).filter(|r| !r.busy && !r.hits.is_empty()));
    assert_eq!((result.total, result.hits.len()), (1, 1));
    assert_eq!(result.hits[0].thread.as_deref(), Some(root.id.as_str()));
}

#[test]
fn the_phone_follows_each_direct_open_even_when_the_selection_is_unchanged() {
    let (engine, rx) = demo();
    let sidebar = until(&engine, &rx, "sidebar", |e| Some(e.sidebar()).filter(|s| s.loaded));
    let own = sidebar.direct.iter().find(|r| r.person.as_ref().is_some_and(|p| p.id == demo::ME)).unwrap();
    // The selection comes in the same view as the count, so a phone never sees one without the other.
    let opened = |n: u32| until(&engine, &rx, "the opened conversation", |e| Some(e.sidebar()).filter(|s| s.opened >= n)).selected;
    engine.open_direct(vec![demo::ME.into()]);
    assert_eq!(opened(1).as_deref(), Some(own.id.as_str()));
    engine.open_direct(vec!["p-emil".into(), "p-chris".into()]);
    let first = opened(2);
    assert!(first.is_some() && first.as_ref() != Some(&own.id));
    engine.open_direct(vec!["p-chris".into(), "p-emil".into()]);
    assert_eq!(opened(3), first);
}

#[test]
fn an_open_search_drops_a_deleted_result() {
    let (engine, rx) = demo();
    until(&engine, &rx, "ready", |e| e.conversation().filter(|c| c.fresh));
    engine.send_message(false, "unique715".into(), false);
    let id = until(&engine, &rx, "delivered", |e| {
        e.conversation()?
            .messages
            .into_iter()
            .find(|m| m.delivery == Delivery::Delivered && m.spans.iter().any(|s| s.text == "unique715"))
            .map(|m| m.id)
    });
    engine.search("unique715".into(), false);
    until(&engine, &rx, "one hit", |e| (e.search_results().total == 1).then_some(()));
    engine.delete(id);
    until(&engine, &rx, "removed", |e| {
        let s = e.search_results();
        (!s.busy && s.total == 0 && s.hits.is_empty()).then_some(())
    });
}
