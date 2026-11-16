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
    assert_eq!(account.workspaces.len(), 1);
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
    assert!(conv.messages.iter().any(|m| m.author.name != "…"), "names arrive");
    let oldest = conv.messages[0].id.clone();

    engine.load_older(false);
    let conv = until(&engine, &rx, "an older page", |e| e.conversation().filter(|c| c.messages.len() == 100));
    assert_eq!(conv.messages[50].id, oldest);

    engine.send_message(false, "Hallo **alle**".into(), false);
    let sent = until(&engine, &rx, "the sent message", |e| {
        e.conversation()
            .and_then(|c| c.messages.last().cloned())
            .filter(|m| m.mine && m.delivery == Delivery::Delivered && m.spans.iter().any(|s| s.text == "alle"))
    });
    engine.react(sent.id.clone(), "🎉".into());
    until(&engine, &rx, "the reaction", |e| {
        e.conversation()
            .and_then(|c| c.messages.into_iter().find(|m| m.id == sent.id))
            .filter(|m| m.reactions.iter().any(|r| r.mine && r.emoji == "🎉"))
    });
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
    let p = PersonView { id: "p1".into(), name: "Ana".into(), initials: "A".into(), color: 0, online: false };
    assert_eq!(mention_text(p), "@[Ana](person:p1) ");
    assert_eq!(quick_reactions().len(), 6);
}
