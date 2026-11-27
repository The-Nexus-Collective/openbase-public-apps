//! The assistant of the sample workspace: a few chats, one change waiting for a decision, and
//! replies written word by word from what the window shows, so the programs can be seen and
//! measured with it without a server.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openbase_desktop::assistant::{Action, Pending, Step, Thread, ThreadInfo, ThreadItem, ThreadSummary};
use openbase_desktop::{ApiError, ClientCall, TurnEvent, WindowContext};

use crate::backend::{Result, WindowRun};

struct Chat {
    id: String,
    title: String,
    updated: i64,
    items: Vec<ThreadItem>,
    pending: Vec<Pending>,
}

pub struct SampleAssistant {
    chats: Mutex<Vec<Chat>>,
    next: Mutex<u64>,
    /// Between the words of a reply.
    pub pace: Duration,
}

fn at(millis: i64) -> String {
    jiff::Timestamp::from_millisecond(millis).map(|t| t.to_string()).unwrap_or_default()
}

fn now() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

fn said(id: &str, mine: bool, text: &str) -> ThreadItem {
    if mine {
        ThreadItem::User { id: id.into(), text: text.into() }
    } else {
        ThreadItem::Reply { id: id.into(), text: text.into(), steps: Vec::new() }
    }
}

impl SampleAssistant {
    pub fn new() -> SampleAssistant {
        let hour = 3_600_000;
        let t = now();
        let chats = vec![
            Chat {
                id: "a-review".into(),
                title: "Design-Review vorbereiten".into(),
                updated: t - hour,
                items: vec![
                    said("1", true, "Kannst du für Donnerstag 15 Uhr das Design-Review mit Ben und Dana eintragen?"),
                    said("2", false, "Gern. Ich habe den Termin vorbereitet; er wird angelegt, sobald du zustimmst."),
                ],
                pending: vec![Pending {
                    id: "act-review".into(),
                    summary: "Termin „Design-Review“ am Donnerstag, 15:00–16:00, mit Ben Okafor und Dana Yilmaz anlegen".into(),
                    status: "pending".into(),
                }],
            },
            Chat {
                id: "a-notes".into(),
                title: "Release-Notes entwerfen".into(),
                updated: t - 5 * hour,
                items: vec![
                    said("1", true, "Schreib mir einen ersten Entwurf der Release-Notes aus #produkt."),
                    said(
                        "2",
                        false,
                        "**Neu in dieser Version**\n- Schnellere Navigation, die Suche sitzt oben\n- Einstellungen mit höchstens zwei Ebenen\n- Kürzere Ladezeiten auf älteren Laptops",
                    ),
                ],
                pending: Vec::new(),
            },
            Chat {
                id: "a-a11y".into(),
                title: "Barrierefreiheit vor dem Release".into(),
                updated: t - 30 * hour,
                items: vec![
                    said("1", true, "Was sollten wir vor dem Release zur Barrierefreiheit prüfen?"),
                    said(
                        "2",
                        false,
                        "Die drei wichtigsten Punkte:\n- Kontraste aller Texte und Schaltflächen\n- Bedienung nur mit der Tastatur\n- Beschriftungen für Bildschirmleser",
                    ),
                ],
                pending: Vec::new(),
            },
        ];
        SampleAssistant { chats: Mutex::new(chats), next: Mutex::new(0), pace: Duration::from_millis(28) }
    }

    fn chats(&self) -> MutexGuard<'_, Vec<Chat>> {
        self.chats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn thread_of(c: &Chat) -> Thread {
        Thread {
            thread: ThreadInfo { id: c.id.clone(), title: Some(c.title.clone()) },
            items: c.items.clone(),
            pending: c.pending.clone(),
            running: false,
        }
    }

    pub fn threads(&self, query: &str) -> Vec<ThreadSummary> {
        let q = query.trim().to_lowercase();
        let chats = self.chats();
        let mut found: Vec<&Chat> = chats
            .iter()
            .filter(|c| !c.items.is_empty())
            .filter(|c| {
                q.is_empty()
                    || c.title.to_lowercase().contains(&q)
                    || c.items
                        .iter()
                        .any(|i| matches!(i, ThreadItem::User { text, .. } | ThreadItem::Reply { text, .. } if text.to_lowercase().contains(&q)))
            })
            .collect();
        found.sort_by_key(|c| -c.updated);
        found.into_iter().map(|c| ThreadSummary { id: c.id.clone(), title: Some(c.title.clone()), updated_at: at(c.updated) }).collect()
    }

    pub fn waiting(&self) -> Vec<Action> {
        self.chats()
            .iter()
            .flat_map(|c| {
                c.pending.iter().map(|p| Action {
                    id: p.id.clone(),
                    summary: p.summary.clone(),
                    status: p.status.clone(),
                    thread_id: Some(c.id.clone()),
                })
            })
            .collect()
    }

    pub fn thread(&self, id: Option<&str>) -> Result<Thread> {
        match id {
            Some(id) => self.chats().iter().find(|c| c.id == id).map(Self::thread_of).ok_or(ApiError::NotFound),
            None => {
                let id = {
                    let mut next = self.next.lock().unwrap_or_else(PoisonError::into_inner);
                    *next += 1;
                    format!("a-new-{next}")
                };
                let chat = Chat { id, title: String::new(), updated: now(), items: Vec::new(), pending: Vec::new() };
                let thread = Self::thread_of(&chat);
                self.chats().push(chat);
                Ok(thread)
            }
        }
    }

    pub fn decide(&self, action: &str, approve: bool) -> String {
        for c in self.chats().iter_mut() {
            if let Some(i) = c.pending.iter().position(|p| p.id == action) {
                c.pending.remove(i);
                let note = if approve { "Der Termin ist angelegt." } else { "Gut, ich lege den Termin nicht an." };
                let n = c.items.len() + 1;
                c.items.push(said(&n.to_string(), false, note));
                return if approve { "executed" } else { "rejected" }.into();
            }
        }
        "gone".into()
    }

    pub fn turn(
        &self,
        thread: &str,
        text: &str,
        window: &mut dyn FnMut() -> WindowContext,
        run: &mut WindowRun<'_>,
        on: &mut dyn FnMut(TurnEvent),
    ) -> Result<()> {
        if !self.chats().iter().any(|c| c.id == thread) {
            return Err(ApiError::NotFound);
        }
        let context = window();
        let lower = text.to_lowercase();
        let wants_draft = context.tools.iter().any(|t| t.name == "write_draft")
            && ["entwurf", "antwort", "antworte", "draft", "reply", "schreib"].iter().any(|w| lower.contains(w));
        let seen: Vec<&str> = context.state.lines().filter(|l| l.starts_with('[')).collect();
        let reply = if wants_draft {
            let step = Step {
                call_id: "w1".into(),
                tool: "window_write_draft".into(),
                label: "Entwurf ins Eingabefeld gelegt".into(),
                source: String::new(),
                status: "running".into(),
            };
            on(TurnEvent::Step { step: step.clone() });
            let call = ClientCall {
                call_id: "w1".into(),
                tool: "window_write_draft".into(),
                arguments: serde_json::json!({ "text": "Danke euch! Ich habe die Punkte gesammelt und schicke bis Donnerstag eine Zusammenfassung mit den offenen Fragen." }).to_string(),
            };
            let results = run(&[call]);
            let status = if results.iter().any(|r| r.failed) { "failed" } else { "done" };
            on(TurnEvent::Step { step: Step { status: status.into(), ..step } });
            "Ich habe dir eine Antwort ins Eingabefeld gelegt. Lies sie durch, passe sie an und schick sie ab, wenn sie passt.".to_string()
        } else if !seen.is_empty() {
            let points: Vec<String> =
                seen.iter().rev().take(3).rev().filter_map(|l| l.split_once("] ").map(|(_, rest)| rest)).map(|l| format!("- {}", gist(l))).collect();
            format!("**Kurz zusammengefasst** ({} Nachrichten gelesen):\n{}\n\nSoll ich eine Antwort entwerfen?", seen.len(), points.join("\n"))
        } else {
            "Gern. Das ist der Assistent des Beispiel-Workspaces: Öffne ihn neben einem Kanal (⌘J), dann sieht er, was dort steht, und kann Antworten entwerfen.".to_string()
        };
        for word in reply.split_inclusive(' ') {
            std::thread::sleep(self.pace);
            on(TurnEvent::Text { delta: word.to_string() });
        }
        let items = {
            let mut chats = self.chats();
            let Some(c) = chats.iter_mut().find(|c| c.id == thread) else {
                return Err(ApiError::NotFound);
            };
            let n = c.items.len();
            c.items.push(said(&(n + 1).to_string(), true, text));
            c.items.push(ThreadItem::Reply {
                id: (n + 2).to_string(),
                text: reply,
                steps: if wants_draft {
                    vec![Step {
                        call_id: "w1".into(),
                        tool: "window_write_draft".into(),
                        label: "Entwurf ins Eingabefeld gelegt".into(),
                        source: String::new(),
                        status: "done".into(),
                    }]
                } else {
                    Vec::new()
                },
            });
            if c.title.is_empty() {
                c.title = text.chars().take(50).collect();
            }
            c.updated = now();
            c.items.clone()
        };
        on(TurnEvent::Done { items, pending: Vec::new() });
        Ok(())
    }
}

impl Default for SampleAssistant {
    fn default() -> Self {
        Self::new()
    }
}

/// A message as one point of a summary: whole words, at most about a line.
fn gist(line: &str) -> String {
    const MOST: usize = 90;
    if line.chars().count() <= MOST {
        return line.to_string();
    }
    let cut: String = line.chars().take(MOST).collect();
    let words = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head);
    format!("{}…", words.trim_end_matches([',', ':', ';', ' ']))
}
