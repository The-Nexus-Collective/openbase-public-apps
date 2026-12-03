//! Sample mailboxes of two workspaces, answered like OpenMail's actions, for previews,
//! screenshots and tests without a server.

use std::sync::Mutex;

use openbase_desktop::{ApiError, LiveEvent};
use serde_json::{Value, json};

use crate::backend::{Backend, Result};
use crate::model::{Account, Folder, Person, Summary};

struct Mail {
    summary: Summary,
    text: String,
    attachments: Vec<(String, String, u64)>,
}

struct State {
    accounts: Vec<Account>,
    mail: Vec<Mail>,
    next_uid: u32,
}

pub struct Demo {
    state: Mutex<State>,
}

fn folders(prefix: &str, inbox_unseen: u32) -> Vec<Folder> {
    [("inbox", "Inbox"), ("drafts", "Drafts"), ("sent", "Sent"), ("archive", "Archive"), ("junk", "Junk"), ("trash", "Trash")]
        .into_iter()
        .map(|(role, name)| Folder {
            id: format!("{prefix}:{role}"),
            name: name.into(),
            role: role.into(),
            messages: 0,
            unseen: if role == "inbox" { inbox_unseen } else { 0 },
        })
        .collect()
}

fn account(id: &str, kind: &str, name: &str, address: &str) -> Account {
    Account {
        id: id.into(),
        kind: kind.into(),
        name: name.into(),
        addresses: vec![address.into()],
        primary: Some(address.into()),
        can_send: true,
        folders: folders(id, 0),
    }
}

/// Account, sender's name and address, subject, text, hours ago, read.
type Letter = (&'static str, &'static str, &'static str, &'static str, &'static str, f64, bool);

fn ago(hours: f64) -> String {
    let at = jiff::Timestamp::now().as_second() - (hours * 3600.0) as i64;
    jiff::Timestamp::from_second(at).map(|t| t.to_string()).unwrap_or_default()
}

impl Demo {
    /// The sample of a workspace: `acme` (the person's own mailbox and the shared support
    /// mailbox) or anything else (one mailbox).
    pub fn new(workspace: &str) -> Demo {
        let (accounts, letters): (Vec<Account>, Vec<Letter>) = if workspace == "acme" {
            (
                vec![account("anna", "person", "Anna Berg", "anna@acme.example"), account("support", "shared", "Support", "support@acme.example")],
                vec![
                    (
                        "anna",
                        "Jonas Weber",
                        "jonas@acme.example",
                        "Budget 2027",
                        "Here is the draft for next year. Can you look at the travel costs?",
                        0.4,
                        false,
                    ),
                    (
                        "support",
                        "Lea Hoffmann",
                        "lea@kunde.example",
                        "Order 4711 has not arrived",
                        "Hello, my order from last week has not arrived yet. Can you check?",
                        1.2,
                        false,
                    ),
                    (
                        "anna",
                        "Mia Schulz",
                        "mia@acme.example",
                        "Team lunch on Friday",
                        "Shall we go to the new place by the river? 12:30?",
                        5.0,
                        true,
                    ),
                    ("support", "Paul Richter", "paul@partner.example", "Invoice for October", "Please find the invoice attached.", 26.0, true),
                    ("anna", "Calendar", "calendar@acme.example", "Invitation: Quarterly review", "Thursday 10:00 – 11:30, room Elbe.", 50.0, true),
                ],
            )
        } else {
            (
                vec![account("tom", "person", "Anna Berg", "anna@nordlicht.example")],
                vec![
                    (
                        "tom",
                        "Tom Larsen",
                        "tom@nordlicht.example",
                        "Photos from the workshop",
                        "The photos are in the shared folder now.",
                        0.9,
                        false,
                    ),
                    (
                        "tom",
                        "Board",
                        "board@nordlicht.example",
                        "Minutes of the meeting",
                        "Attached are the minutes of Tuesday's meeting.",
                        30.0,
                        true,
                    ),
                ],
            )
        };
        let mut mail = Vec::new();
        for (uid, (acc, name, address, subject, text, hours, seen)) in letters.into_iter().enumerate() {
            let attachments = if subject.starts_with("Invoice") || subject.starts_with("Minutes") {
                vec![(format!("{}.pdf", subject.split_whitespace().next().unwrap_or("file")), "application/pdf".to_string(), 48_213)]
            } else {
                Vec::new()
            };
            mail.push(Mail {
                summary: Summary {
                    mailbox: format!("{acc}:inbox"),
                    uid: 100 + uid as u32,
                    subject: subject.into(),
                    from: vec![Person { name: name.into(), address: address.into() }],
                    to: vec![Person {
                        name: "Anna Berg".into(),
                        address: accounts.iter().find(|a| a.id == acc).map(Account::address).unwrap_or_default(),
                    }],
                    date: ago(hours),
                    seen,
                    flagged: subject.starts_with("Budget"),
                    has_attachments: !attachments.is_empty(),
                    preview: text.into(),
                    ..Default::default()
                },
                text: text.into(),
                attachments,
            });
        }
        let state = State { accounts, mail, next_uid: 1000 };
        Demo { state: Mutex::new(state) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

fn uids(input: &Value) -> Vec<u32> {
    input.get("uids").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_u64).map(|u| u as u32).collect()).unwrap_or_default()
}

fn text(input: &Value, key: &str) -> String {
    input.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn strings(input: &Value, key: &str) -> Vec<String> {
    input.get(key).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

impl State {
    fn overview(&self) -> Value {
        let accounts: Vec<Account> = self
            .accounts
            .iter()
            .map(|a| {
                let mut a = a.clone();
                for f in &mut a.folders {
                    let inside = self.mail.iter().filter(|m| m.summary.mailbox == f.id);
                    f.messages = inside.clone().count() as u32;
                    f.unseen = inside.filter(|m| !m.summary.seen).count() as u32;
                }
                a
            })
            .collect();
        json!({ "accounts": accounts })
    }

    fn page(&self, input: &Value) -> Value {
        let folder = text(input, "folder");
        let before = input.get("before").and_then(Value::as_u64).map(|u| u as u32);
        let limit = input.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
        let unread = input.get("unread").and_then(Value::as_bool).unwrap_or(false);
        let mut items: Vec<&Summary> = self
            .mail
            .iter()
            .map(|m| &m.summary)
            .filter(|s| s.mailbox == folder && before.is_none_or(|b| s.uid < b) && (!unread || !s.seen))
            .collect();
        items.sort_by_key(|a| std::cmp::Reverse(a.uid));
        let more = items.len() > limit;
        items.truncate(limit);
        let next = if more { items.last().map(|s| s.uid) } else { None };
        json!({ "items": items, "next": next, "folder": null, "account": null })
    }

    fn message(&self, input: &Value) -> Result<Value> {
        let mailbox = text(input, "mailbox");
        let uid = input.get("uid").and_then(Value::as_u64).unwrap_or_default() as u32;
        let m = self.mail.iter().find(|m| m.summary.mailbox == mailbox && m.summary.uid == uid).ok_or(ApiError::NotFound)?;
        let mut out = serde_json::to_value(&m.summary).map_err(|e| ApiError::Invalid(e.to_string()))?;
        out["text"] = json!(m.text);
        out["html"] = Value::Null;
        out["cc"] = json!([]);
        out["replyTo"] = json!([]);
        out["account"] = json!(mailbox.split(':').next().unwrap_or_default());
        out["attachments"] = json!(
            m.attachments.iter().enumerate().map(|(i, (n, t, s))| json!({ "index": i, "name": n, "mediaType": t, "size": s })).collect::<Vec<_>>()
        );
        out["invitation"] = if m.summary.subject.starts_with("Invitation") {
            json!({ "summary": "Quarterly review", "method": "REQUEST", "start": ago(-40.0), "end": ago(-41.5), "allDay": false, "location": "Elbe", "organizer": "calendar@acme.example", "partstat": "NEEDS-ACTION", "cancelled": false })
        } else {
            Value::Null
        };
        Ok(out)
    }

    fn original(&self, input: &Value) -> Result<Value> {
        let m = self.message(input)?;
        let people = |key: &str| {
            m[key]
                .as_array()
                .into_iter()
                .flatten()
                .map(|p| format!("{} <{}>", p["name"].as_str().unwrap_or_default(), p["address"].as_str().unwrap_or_default()))
                .collect::<Vec<_>>()
                .join(", ")
        };
        let domain = m["from"][0]["address"].as_str().and_then(|a| a.split('@').nth(1)).unwrap_or("example.org").to_string();
        let source = format!(
            "Authentication-Results: amazonses.com;\r\n spf=pass smtp.mailfrom={domain};\r\n dkim=pass header.i=@{domain};\r\n dmarc=pass header.from={domain};\r\nFrom: {}\r\nTo: {}\r\nSubject: {}\r\nDate: {}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n{}",
            people("from"),
            people("to"),
            m["subject"].as_str().unwrap_or_default(),
            m["date"].as_str().unwrap_or_default(),
            m["text"].as_str().unwrap_or_default(),
        );
        let checks = ["spf", "dkim", "dmarc"].map(|method| json!({ "method": method, "result": "pass", "domain": domain }));
        Ok(json!({ "source": source, "size": source.len(), "checks": checks }))
    }

    fn flag(&mut self, input: &Value) -> Value {
        let mailbox = text(input, "mailbox");
        let (add, remove) = (strings(input, "add"), strings(input, "remove"));
        let wanted = uids(input);
        let mut changed = 0;
        for m in self.mail.iter_mut().filter(|m| m.summary.mailbox == mailbox && wanted.contains(&m.summary.uid)) {
            for (flags, on) in [(&add, true), (&remove, false)] {
                for flag in flags {
                    match flag.as_str() {
                        "\\Seen" => m.summary.seen = on,
                        "\\Flagged" => m.summary.flagged = on,
                        "\\Answered" => m.summary.answered = on,
                        _ => {}
                    }
                }
            }
            changed += 1;
        }
        json!({ "changed": changed })
    }

    fn move_to(&mut self, input: &Value) -> Value {
        let (mailbox, to) = (text(input, "mailbox"), text(input, "to"));
        let wanted = uids(input);
        let mut moved = Vec::new();
        for m in self.mail.iter_mut().filter(|m| m.summary.mailbox == mailbox && wanted.contains(&m.summary.uid)) {
            self.next_uid += 1;
            moved.push(json!({ "from": m.summary.uid, "to": self.next_uid }));
            m.summary.mailbox = to.clone();
            m.summary.uid = self.next_uid;
        }
        json!({ "moved": moved })
    }

    fn remove(&mut self, input: &Value) -> Value {
        let mailbox = text(input, "mailbox");
        let wanted = uids(input);
        let before = self.mail.len();
        self.mail.retain(|m| !(m.summary.mailbox == mailbox && wanted.contains(&m.summary.uid)));
        json!({ "removed": before - self.mail.len() })
    }

    fn send(&mut self, input: &Value) -> Value {
        let account = text(input, "account");
        self.next_uid += 1;
        let to: Vec<Person> = strings(input, "to").into_iter().map(|a| Person { name: String::new(), address: a }).collect();
        let body = text(input, "body");
        self.mail.push(Mail {
            summary: Summary {
                mailbox: format!("{account}:sent"),
                uid: self.next_uid,
                subject: text(input, "subject"),
                from: vec![Person { name: "Anna Berg".into(), address: text(input, "from") }],
                to: to.clone(),
                date: ago(0.0),
                seen: true,
                preview: body.chars().take(120).collect(),
                ..Default::default()
            },
            text: body,
            attachments: Vec::new(),
        });
        json!({ "messageId": format!("<{}@demo>", self.next_uid), "recipients": to.iter().map(|p| p.address.clone()).collect::<Vec<_>>(), "suppressed": [] })
    }

    fn search(&self, input: &Value) -> Value {
        let q = text(input, "query").to_lowercase();
        let items: Vec<Value> = self
            .mail
            .iter()
            .filter(|m| {
                m.summary.subject.to_lowercase().contains(&q)
                    || m.text.to_lowercase().contains(&q)
                    || m.summary.from.iter().any(|p| p.name.to_lowercase().contains(&q) || p.address.contains(&q))
            })
            .filter_map(|m| {
                let mut v = serde_json::to_value(&m.summary).ok()?;
                v["folder"] = json!(m.summary.mailbox);
                Some(v)
            })
            .collect();
        json!({ "items": items })
    }

    fn starred(&self, input: &Value) -> Value {
        let account = text(input, "account");
        let prefix = format!("{account}:");
        let items: Vec<&Summary> = self.mail.iter().map(|m| &m.summary).filter(|s| s.flagged && s.mailbox.starts_with(&prefix)).collect();
        json!({ "items": items })
    }
}

impl Backend for Demo {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        let state = self.lock();
        match name {
            "overview" => Ok(state.overview()),
            "messages" => Ok(state.page(input)),
            "message" => state.message(input),
            "original" => state.original(input),
            "search" => Ok(state.search(input)),
            "starred" => Ok(state.starred(input)),
            "suggest" => Ok(json!({ "items": [{ "name": "Jonas Weber", "address": "jonas@acme.example", "org": "" }] })),
            _ => Err(ApiError::NotFound),
        }
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let mut state = self.lock();
        match name {
            "flag" => Ok(state.flag(input)),
            "move" => Ok(state.move_to(input)),
            "remove" => Ok(state.remove(input)),
            "send" => Ok(state.send(input)),
            "openAttachment" => {
                Ok(json!({ "file": { "id": "demo-file", "name": "document.pdf", "size": 3, "contentType": "application/pdf" }, "record": "r" }))
            }
            "respond" => Ok(json!({ "partstat": text(input, "answer"), "calendar": "c" })),
            _ => Err(ApiError::NotFound),
        }
    }

    fn upload(&self, name: &str, content_type: &str, bytes: &[u8]) -> Result<Value> {
        Ok(json!({ "id": format!("upload-{name}"), "name": name, "size": bytes.len(), "contentType": content_type }))
    }

    fn file(&self, _id: &str) -> Result<Vec<u8>> {
        Ok(b"%PDF".to_vec())
    }

    fn live(&self, _cursor: Option<u64>, _on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()> {
        Err(ApiError::NotFound)
    }

    fn register_device(&self, _device: &Value) -> Result<()> {
        Ok(())
    }
}
