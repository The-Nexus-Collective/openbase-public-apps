//! Sample mailboxes of two workspaces, answered like Mail's actions, for previews,
//! screenshots and tests without a server.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;

use openbase_desktop::api::PathPart;
use openbase_desktop::{ApiError, DriveEntry, DriveListing, LiveEvent};
use serde_json::{Value, json};

use crate::backend::{Backend, Result};
use crate::model::{Account, Folder, Person, Summary};

struct Mail {
    summary: Summary,
    text: String,
    html: Option<String>,
    attachments: Vec<Value>,
    invitation: Option<Value>,
    /// Blind copies, which only a draft keeps.
    bcc: Vec<String>,
}

struct State {
    accounts: Vec<Account>,
    files: BTreeMap<String, Vec<u8>>,
    outbound: String,
    returning: String,
    mail: Vec<Mail>,
    next_uid: u32,
    prefs: Option<Value>,
    in_calendar: Vec<String>,
    bookings_hidden: bool,
}

/// The conversation of a subject, as the app derives it.
fn thread_of(subject: &str) -> String {
    let mut s = subject.trim().to_string();
    loop {
        let lower = s.to_lowercase();
        let Some(rest) = ["re:", "aw:", "fwd:", "fw:", "wg:"].iter().find_map(|p| lower.starts_with(p).then(|| s[p.len()..].trim().to_string()))
        else {
            return s.to_lowercase();
        };
        s = rest;
    }
}

const BUDGET_HTML: &str = "<p>Hi Anna,</p><p>here is the draft for next year. Can you look at the <b>travel costs</b>? They grew by 12&nbsp;%.</p>\
<p><img src=\"https://images.example/chart.png\" alt=\"Chart\" width=\"320\"></p><p>Thanks, Jonas</p>\
<div class=\"gmail_quote\"><div>On Mon, Mia Schulz wrote:</div><blockquote>Jonas, can you send Anna the budget before Friday?</blockquote></div>";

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
                    ("anna", "Mia Schulz", "mia@acme.example", "Budget 2027", "Jonas, can you send Anna the budget before Friday?", 20.0, true),
                    (
                        "anna",
                        "TAP Air Portugal",
                        "booking@flytap.example",
                        "Your trip to Lisbon",
                        "Booking ABC123: Hamburg – Frankfurt – Lisbon, returning to Hamburg one week later.",
                        3.0,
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
                    (
                        "anna",
                        "Calendar",
                        "calendar@acme.example",
                        "Invitation: Quarterly review",
                        "Please join the quarterly review in room Elbe.",
                        50.0,
                        true,
                    ),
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
        let mut files = BTreeMap::new();
        let mut mail = Vec::new();
        for (uid, (acc, name, address, subject, text, hours, seen)) in letters.into_iter().enumerate() {
            let attachments = if subject.starts_with("Invoice") || subject.starts_with("Minutes") {
                let (name, bytes): (&str, &[u8]) = if subject.starts_with("Invoice") {
                    ("Invoice.pdf", include_bytes!("../samples/invoice.pdf"))
                } else {
                    ("Minutes.pdf", include_bytes!("../samples/minutes.pdf"))
                };
                files.insert(name.to_string(), bytes.to_vec());
                vec![json!({"id":name, "name":name, "contentType":"application/pdf", "size":bytes.len()})]
            } else {
                Vec::new()
            };
            mail.push(Mail {
                html: (subject.starts_with("Budget") && hours < 1.0).then(|| BUDGET_HTML.to_string()),
                summary: Summary {
                    mailbox: format!("{acc}:inbox"),
                    uid: 100 + uid as u32,
                    thread_id: thread_of(subject),
                    subject: subject.into(),
                    from: vec![Person { name: name.into(), address: address.into() }],
                    to: vec![Person {
                        name: accounts.iter().find(|a| a.id == acc).map(|a| a.name.clone()).unwrap_or_default(),
                        address: accounts.iter().find(|a| a.id == acc).map(Account::address).unwrap_or_default(),
                    }],
                    date: ago(hours),
                    seen,
                    flagged: subject.starts_with("Budget") && hours < 1.0,
                    has_attachments: !attachments.is_empty(),
                    preview: text.into(),
                    ..Default::default()
                },
                text: text.into(),
                attachments,
                invitation: subject.starts_with("Invitation").then(|| {
                    json!({
                        "summary":"Quarterly review", "method":"REQUEST", "start":ago(-40.0), "end":ago(-41.5),
                        "allDay":false, "location":"Elbe", "organizer":"calendar@acme.example", "partstat":"NEEDS-ACTION", "cancelled":false
                    })
                }),
                bcc: Vec::new(),
            });
        }
        if workspace == "acme" {
            let anna = Person { name: "Anna Berg".into(), address: "anna@acme.example".into() };
            let jonas = Person { name: "Jonas Weber".into(), address: "jonas@acme.example".into() };
            let note = |mailbox: &str, uid: u32, subject: &str, text: &str, hours: f64, draft: bool| Mail {
                summary: Summary {
                    mailbox: mailbox.into(),
                    uid,
                    thread_id: thread_of(subject),
                    subject: subject.into(),
                    from: vec![anna.clone()],
                    to: vec![jonas.clone()],
                    date: ago(hours),
                    seen: true,
                    draft,
                    preview: text.into(),
                    ..Default::default()
                },
                text: text.into(),
                html: None,
                attachments: Vec::new(),
                invitation: None,
                bcc: Vec::new(),
            };
            mail.push(note("anna:sent", 90, "Re: Budget 2027", "Thanks Mia, I will look at it on Thursday.", 8.0, false));
            mail.push(note("anna:drafts", 91, "Offsite agenda", "Day one: strategy. Day two: ", 2.0, true));
        }
        let day = |days| ago(-24.0 * days).chars().take(10).collect();
        let state = State {
            accounts,
            files,
            outbound: day(14.0),
            returning: day(21.0),
            mail,
            next_uid: 1000,
            prefs: None,
            in_calendar: Vec::new(),
            bookings_hidden: false,
        };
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
        out["html"] = json!(m.html);
        out["replyTo"] = json!([]);
        out["account"] = json!(mailbox.split(':').next().unwrap_or_default());
        out["attachments"] = json!(
            m.attachments
                .iter()
                .enumerate()
                .map(|(i, f)| json!({ "index": i, "name": f["name"], "mediaType": f["contentType"], "size": f["size"] }))
                .collect::<Vec<_>>()
        );
        out["invitation"] = json!(m.invitation);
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

    fn find(&self, input: &Value) -> Result<&Mail> {
        let mailbox = text(input, "mailbox");
        let uid = input.get("uid").and_then(Value::as_u64).unwrap_or_default() as u32;
        self.mail.iter().find(|m| m.summary.mailbox == mailbox && m.summary.uid == uid).ok_or(ApiError::NotFound)
    }

    fn thread(&self, input: &Value) -> Result<Value> {
        let m = self.find(input)?;
        let account = m.summary.mailbox.split(':').next().unwrap_or_default().to_string();
        let mut items: Vec<&Summary> = self
            .mail
            .iter()
            .map(|x| &x.summary)
            .filter(|s| s.thread_id == m.summary.thread_id && !s.draft && s.mailbox.starts_with(&format!("{account}:")))
            .collect();
        items.sort_by(|a, b| a.date.cmp(&b.date));
        Ok(json!({ "subject": m.summary.subject, "items": items }))
    }

    fn draft(&self, input: &Value) -> Result<Value> {
        let m = self.find(input)?;
        Ok(json!({
            "account": m.summary.mailbox.split(':').next().unwrap_or_default(),
            "from": m.summary.from.first().map(|p| p.address.clone()),
            "to": m.summary.to,
            "cc": m.summary.cc,
            "bcc": m.bcc.iter().map(|a| json!({ "name": "", "address": a })).collect::<Vec<_>>(),
            "subject": m.summary.subject,
            "body": m.text,
            "attachments": m.attachments.iter().enumerate().map(|(i, f)| json!({ "index": i, "name": f["name"], "size": f["size"] })).collect::<Vec<_>>(),
        }))
    }

    fn store_mail(&mut self, input: &Value, draft: bool) -> Value {
        let people = |field| strings(input, field).into_iter().map(|address| Person { name: String::new(), address }).collect::<Vec<_>>();
        let mut attachments = input["attachments"].as_array().cloned().unwrap_or_default();
        let mut body = text(input, "body");
        if input["mode"] == "forward"
            && let Some(original) = self.mail.iter().find(|m| m.summary.mailbox == input["replyMailbox"] && input["replyUid"] == m.summary.uid)
        {
            let sender = original.summary.from.first().map(|p| p.address.as_str()).unwrap_or_default();
            body.push_str(&format!("\n\n{} · {} · {}\n\n{}", sender, original.summary.date, original.summary.subject, original.text));
            if input["forwardAttachments"] == true {
                attachments.extend(original.attachments.clone());
            }
        }
        let account = text(input, "account");
        let old = (text(input, "draftMailbox"), input.get("draftUid").and_then(Value::as_u64).unwrap_or_default() as u32);
        self.mail.retain(|m| !(m.summary.mailbox == old.0 && m.summary.uid == old.1));
        self.next_uid += 1;
        let subject = text(input, "subject");
        self.mail.push(Mail {
            summary: Summary {
                mailbox: format!("{account}:{}", if draft { "drafts" } else { "sent" }),
                uid: self.next_uid,
                thread_id: thread_of(&subject),
                subject,
                from: vec![Person {
                    name: self.accounts.iter().find(|a| a.id == account).map(|a| a.name.clone()).unwrap_or_default(),
                    address: text(input, "from"),
                }],
                to: people("to"),
                cc: people("cc"),
                date: ago(0.0),
                seen: true,
                draft,
                has_attachments: !attachments.is_empty(),
                preview: body.chars().take(120).collect(),
                ..Default::default()
            },
            text: body,
            html: None,
            attachments,
            invitation: None,
            bcc: if draft { strings(input, "bcc") } else { Vec::new() },
        });
        if draft {
            json!({ "mailbox": format!("{account}:drafts"), "uid": self.next_uid })
        } else {
            json!({ "messageId": format!("<{}@demo>", self.next_uid), "recipients": input["to"], "suppressed": [] })
        }
    }

    fn bookings(&self, input: &Value) -> Result<Value> {
        let m = self.find(input)?;
        if !m.summary.subject.starts_with("Your trip") {
            return Ok(json!({ "items": [], "source": "none", "calendar": null, "hidden": false, "ask": false }));
        }
        // The itinerary is structured sample data. Reading it never needs AI consent.
        let place = |code: &str, name: &str, city: &str| json!({ "code": code, "name": name, "city": city, "address": null });
        let leg = |key: &str, provider: &str, number: &str, from: Value, to: Value, start: &str, end: &str, local: (&str, &str), seat: &str| {
            json!({
                "key": key, "kind": "flight", "title": number, "start": start, "end": end,
                "startLocal": local.0, "endLocal": local.1, "allDay": false,
                "from": from, "to": to, "place": null, "provider": provider, "number": number,
                "confirmation": "ABC123", "seat": seat, "travellers": ["Anna Berg"],
                "manageUrl": null, "cancelled": false,
                "inCalendar": self.in_calendar.iter().any(|k| k == key),
            })
        };
        let (out, back) = (&self.outbound, &self.returning);
        let ham = || place("HAM", "Hamburg Airport", "Hamburg");
        let fra = || place("FRA", "Frankfurt Airport", "Frankfurt");
        let lis = || place("LIS", "Humberto Delgado Airport", "Lisbon");
        Ok(json!({
            "items": [
                leg("k1", "Lufthansa", "LH 2", ham(), fra(), &format!("{out}T06:00:00Z"), &format!("{out}T07:10:00Z"), (&format!("{out}T07:00"), &format!("{out}T08:10")), "12A"),
                leg("k2", "TAP Air Portugal", "TP 579", fra(), lis(), &format!("{out}T09:05:00Z"), &format!("{out}T12:00:00Z"), (&format!("{out}T10:05"), &format!("{out}T12:00")), "8C"),
                leg("k3", "TAP Air Portugal", "TP 560", lis(), ham(), &format!("{back}T13:00:00Z"), &format!("{back}T17:40:00Z"), (&format!("{back}T13:00"), &format!("{back}T18:40")), "9A"),
            ],
            "source": "sample", "ask": false,
            "calendar": "cal-anna",
            "hidden": self.bookings_hidden,
        }))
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

    fn search(&self, input: &Value) -> Value {
        let q = text(input, "query").to_lowercase();
        let items: Vec<Value> = self
            .mail
            .iter()
            .filter(|m| !m.summary.mailbox.ends_with(":trash") && !m.summary.mailbox.ends_with(":junk"))
            .filter(|m| {
                m.summary.subject.to_lowercase().contains(&q)
                    || m.text.to_lowercase().contains(&q)
                    || m.summary
                        .from
                        .iter()
                        .chain(&m.summary.to)
                        .chain(&m.summary.cc)
                        .any(|p| p.name.to_lowercase().contains(&q) || p.address.to_lowercase().contains(&q))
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
        let items: Vec<&Summary> = self
            .mail
            .iter()
            .map(|m| &m.summary)
            .filter(|s| s.flagged && s.mailbox.starts_with(&prefix) && !s.draft && !s.mailbox.ends_with(":trash") && !s.mailbox.ends_with(":junk"))
            .collect();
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
            "thread" => state.thread(input),
            "draft" => state.draft(input),
            "bookings" => state.bookings(input),
            "suggest" => {
                let query = text(input, "query").to_lowercase();
                let mut people = BTreeMap::new();
                for person in state.mail.iter().flat_map(|m| m.summary.from.iter().chain(&m.summary.to)) {
                    if !state.accounts.iter().any(|a| a.addresses.contains(&person.address))
                        && (person.name.to_lowercase().contains(&query) || person.address.to_lowercase().contains(&query))
                    {
                        people.entry(&person.address).or_insert(person);
                    }
                }
                Ok(json!({"items": people.values().collect::<Vec<_>>() }))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn action(&self, name: &str, input: &Value, _key: Option<&str>) -> Result<Value> {
        let mut state = self.lock();
        match name {
            "flag" => Ok(state.flag(input)),
            "move" => Ok(state.move_to(input)),
            "remove" => Ok(state.remove(input)),
            "send" => {
                let refused = ["to", "cc", "bcc"]
                    .into_iter()
                    .flat_map(|field| strings(input, field))
                    .find(|a| a.trim_end_matches('>').to_ascii_lowercase().ends_with("@refused.example"));
                if let Some(address) = refused {
                    return Err(ApiError::Status(422, crate::lang::fill(crate::lang::t().refused, &address)));
                }
                Ok(state.store_mail(input, false))
            }
            "openAttachment" => {
                let index = input["index"].as_u64().ok_or(ApiError::NotFound)? as usize;
                let file = state.find(input)?.attachments.get(index).ok_or(ApiError::NotFound)?;
                Ok(json!({ "file": file, "record": "r" }))
            }
            "respond" => {
                let mailbox = text(input, "mailbox");
                let invitation = state
                    .mail
                    .iter_mut()
                    .find(|m| m.summary.mailbox == mailbox && input["uid"] == m.summary.uid)
                    .and_then(|m| m.invitation.as_mut())
                    .ok_or(ApiError::NotFound)?;
                invitation["partstat"] = input["answer"].clone();
                Ok(json!({ "partstat": input["answer"], "calendar": "c" }))
            }
            "saveDraft" => Ok(state.store_mail(input, true)),
            "discardDraft" => {
                let (mailbox, uid) = (text(input, "mailbox"), input.get("uid").and_then(Value::as_u64).unwrap_or_default() as u32);
                state.mail.retain(|m| !(m.summary.mailbox == mailbox && m.summary.uid == uid));
                Ok(json!({ "removed": true }))
            }
            "addBooking" => {
                state.in_calendar.push(text(input, "key"));
                Ok(json!({ "calendar": "cal-anna", "uid": text(input, "key") }))
            }
            "removeBooking" => {
                let key = text(input, "key");
                state.in_calendar.retain(|k| *k != key);
                Ok(json!({ "removed": true }))
            }
            "hideBookings" => {
                state.bookings_hidden = input.get("hidden").and_then(Value::as_bool).unwrap_or(false);
                Ok(json!({ "hidden": state.bookings_hidden }))
            }
            _ => Err(ApiError::NotFound),
        }
    }

    fn upload(&self, name: &str, content_type: &str, bytes: &[u8]) -> Result<Value> {
        let mut state = self.lock();
        let id = format!("upload-{}", state.files.len());
        state.files.insert(id.clone(), bytes.to_vec());
        Ok(json!({ "id": id, "name": name, "size": bytes.len(), "contentType": content_type }))
    }

    fn file(&self, id: &str) -> Result<Vec<u8>> {
        self.lock().files.get(id).cloned().ok_or(ApiError::NotFound)
    }

    fn live(&self, _cursor: Option<u64>, _on: &mut dyn FnMut(LiveEvent) -> bool) -> Result<()> {
        Err(ApiError::NotFound)
    }

    fn register_device(&self, _device: &Value) -> Result<()> {
        Ok(())
    }

    fn me(&self) -> Result<String> {
        Ok("anna".into())
    }

    fn list(&self, collection: &str) -> Result<Vec<Value>> {
        Ok(if collection == "settings" { self.lock().prefs.clone().into_iter().collect() } else { Vec::new() })
    }

    fn insert(&self, _collection: &str, data: &Value) -> Result<Value> {
        let mut record = data.clone();
        record["id"] = json!("prefs-1");
        self.lock().prefs = Some(record.clone());
        Ok(record)
    }

    fn update(&self, _collection: &str, _id: &str, patch: &Value) -> Result<Value> {
        let mut state = self.lock();
        let record = state.prefs.get_or_insert_with(|| json!({ "id": "prefs-1" }));
        if let (Value::Object(r), Value::Object(p)) = (record, patch) {
            r.extend(p.clone());
        }
        Ok(state.prefs.clone().unwrap_or(Value::Null))
    }

    fn browse(&self, folder: Option<&str>) -> Result<DriveListing> {
        let entry = |id: &str, name: &str| DriveEntry {
            id: id.into(),
            kind: "folder".into(),
            name: name.into(),
            role: "owner".into(),
            size: None,
            media_type: None,
            version: None,
            updated_at: None,
            target: None,
        };
        let items = match folder {
            None => vec![entry("f-finance", "Finance"), entry("f-travel", "Travel")],
            Some("f-finance") => vec![entry("f-2027", "2027")],
            Some(_) => Vec::new(),
        };
        let part = |id: &str, name: &str| PathPart { id: id.into(), name: name.into() };
        let path = match folder {
            Some("f-finance") => vec![part("f-finance", "Finance")],
            Some("f-2027") => vec![part("f-finance", "Finance"), part("f-2027", "2027")],
            Some("f-travel") => vec![part("f-travel", "Travel")],
            _ => Vec::new(),
        };
        Ok(DriveListing { items, path, role: folder.map(|_| "owner".into()) })
    }

    fn save_to_drive(&self, _name: &str, _path: &Path, _folder: Option<&str>) -> Result<String> {
        Ok("drive-file".into())
    }
}
