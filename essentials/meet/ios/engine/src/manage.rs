//! Planning a meeting, its people, past calls and recording, and the settings: what the app asks
//! for and waits on while the person looks at a form. These calls block until the server answered,
//! so the app runs them off its main thread; what they changed then shows in the usual views.

use std::collections::BTreeMap;
use std::sync::Arc;

use openbase_desktop::ApiError;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::backend::Backend;
use crate::core::{Command, row_key, split_key};
use crate::meet::ParticipantKind;
use crate::model::RoomDetail;
use crate::view::{
    CalendarView, InviteeView, MeetingPlan, PastMeetingView, PastPersonView, PlanDraft, PlanGuest, Repeat, RoomPersonView, TranscriberView,
    TranscribersView,
};
use crate::{Engine, lang, time};

const HALF_HOUR: i64 = 1_800;
const MAX_GUESTS: usize = 100;
const MAX_MAILED: usize = 50;
const PEOPLE_FOUND: u32 = 20;
const WEEKDAYS: &str = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
const DAYS: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/// Why something the person asked for did not happen, in words they can read.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
#[uniffi(flat_error)]
pub enum Failed {
    Refused(String),
}

impl std::fmt::Display for Failed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let Failed::Refused(why) = self;
        f.write_str(why)
    }
}

impl std::error::Error for Failed {}

impl From<ApiError> for Failed {
    fn from(e: ApiError) -> Failed {
        Failed::Refused(lang::error(&e))
    }
}

type Answer<T> = Result<T, Failed>;

#[derive(Default, Deserialize)]
#[serde(default)]
struct Items<T: Default> {
    items: Vec<T>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Calendar {
    id: String,
    name: String,
    account_name: String,
    can_send: bool,
    is_default: bool,
    own: bool,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Guest {
    address: String,
    name: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Planned {
    calendar: Option<String>,
    attendees: Vec<Guest>,
    rrule: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Suggestion {
    name: String,
    address: String,
    source: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Past {
    id: String,
    started_at: String,
    ended_at: Option<String>,
    peak: u32,
    people: Vec<Visit>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Visit {
    person_id: Option<String>,
    kind: String,
    name: String,
    joined_at: String,
    left_at: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Transcriber {
    id: String,
    name: String,
    asks: bool,
    allowed: bool,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Transcribers {
    items: Vec<Transcriber>,
    sound_days: u32,
}

fn parsed<T: DeserializeOwned>(v: Value) -> Answer<T> {
    serde_json::from_value(v).map_err(|e| ApiError::Invalid(e.to_string()).into())
}

fn once(name: &str) -> String {
    format!("app-{name}-{}", openbase_desktop::signin::random_hex(8))
}

impl Engine {
    fn backend(&self, workspace: &str) -> Answer<Arc<dyn Backend>> {
        Ok(self.shared.backend(workspace).ok_or(ApiError::NotFound)?)
    }

    fn of_key<'a>(&self, key: &'a str) -> Answer<(Arc<dyn Backend>, &'a str)> {
        let (workspace, id) = split_key(key).ok_or(ApiError::NotFound)?;
        Ok((self.backend(workspace)?, id))
    }

    fn settled(&self, key: &str, open: bool, notice: String) {
        self.send(Command::Settled { key: key.to_string(), open, notice });
    }
}

#[uniffi::export]
impl Engine {
    /// What planning starts from: a new meeting in the next free half hour, or the planned one of
    /// `key` as its calendar has it; and the calendars it can be in.
    pub fn plan_draft(&self, workspace: String, key: Option<String>) -> Answer<PlanDraft> {
        let backend = self.backend(&workspace)?;
        let calendars: Items<Calendar> = parsed(backend.read("calendars", &json!({}))?)?;
        let calendars = calendars.items;
        let usual = calendars
            .iter()
            .find(|c| c.own && c.is_default && c.can_send)
            .or_else(|| calendars.iter().find(|c| c.can_send))
            .or_else(|| calendars.first())
            .map(|c| c.id.clone())
            .unwrap_or_default();
        let plan = match key.as_deref().and_then(split_key) {
            Some((_, id)) => planned(&*backend, id, usual)?,
            None => {
                let start = (time::now() as i64).div_euclid(HALF_HOUR) * HALF_HOUR + HALF_HOUR;
                MeetingPlan { start, end: start + HALF_HOUR, calendar: usual, ..MeetingPlan::default() }
            }
        };
        let calendars = calendars
            .into_iter()
            .map(|c| CalendarView {
                label: if c.account_name.is_empty() || c.account_name == c.name { c.name } else { format!("{} · {}", c.name, c.account_name) },
                id: c.id,
                can_send: c.can_send,
            })
            .collect();
        Ok(PlanDraft { calendars, plan })
    }

    /// Puts the meeting into the calendar and invites its guests, or changes the planned one of
    /// `key`; opens it and answers its row key.
    pub fn plan(&self, workspace: String, key: Option<String>, plan: MeetingPlan) -> Answer<String> {
        let t = lang::t();
        let refused = |why: &str| Err(Failed::Refused(why.to_string()));
        if plan.title.trim().is_empty() {
            return refused(t.plan_needs_title);
        }
        if plan.end <= plan.start {
            return refused(t.plan_ends_first);
        }
        if plan.guests.len() > MAX_GUESTS {
            return refused(&lang::fill(t.too_many_addresses, &MAX_GUESTS.to_string()));
        }
        let guests: Vec<Value> = plan.guests.iter().map(|g| json!({ "address": g.address, "name": g.name })).collect();
        let mut input = json!({
            "title": plan.title.trim(), "start": time::iso(plan.start), "end": time::iso(plan.end),
            "calendar": plan.calendar, "attendees": guests, "notes": plan.notes.trim(),
        });
        if let Some(rule) = rule_of(&plan) {
            input["rrule"] = json!(rule);
        }
        if let Some((_, id)) = key.as_deref().and_then(split_key) {
            input["id"] = json!(id);
        }
        let done = self.backend(&workspace)?.action("plan", &input, Some(&once("plan")))?;
        let key = row_key(&workspace, done["id"].as_str().unwrap_or_default());
        self.settled(&key, true, if plan.guests.is_empty() { t.planned } else { t.planned_invited }.to_string());
        Ok(key)
    }

    /// Colleagues and the person's contacts matching what they typed as a guest.
    pub fn suggest_guests(&self, workspace: String, query: String) -> Answer<Vec<InviteeView>> {
        let found: Items<Suggestion> = parsed(self.backend(&workspace)?.read("suggest", &json!({ "query": query.trim() }))?)?;
        Ok(found.items.into_iter().map(|s| InviteeView { colleague: s.source == "directory", name: s.name, address: s.address }).collect())
    }

    /// Colleagues of the workspace by a part of their name.
    pub fn find_people(&self, workspace: String, query: String) -> Answer<Vec<RoomPersonView>> {
        let found = self.backend(&workspace)?.people(query.trim(), PEOPLE_FOUND)?;
        Ok(found.into_iter().map(|p| RoomPersonView { id: p.id, name: p.name }).collect())
    }

    /// Hosts: mails the guest link and the dial-in from the person's mailbox to `addresses`, as
    /// they typed them.
    pub fn mail_guests(&self, key: String, addresses: String, note: String) -> Answer<()> {
        let list = mail_addresses(addresses)?;
        if list.is_empty() || list.len() > MAX_MAILED {
            return Err(Failed::Refused(lang::fill(lang::t().too_many_addresses, &MAX_MAILED.to_string())));
        }
        let (backend, id) = self.of_key(&key)?;
        let mut input = json!({ "id": id, "addresses": list });
        if !note.trim().is_empty() {
            input["note"] = json!(note.trim());
        }
        let sent = backend.action("sendInvites", &input, Some(&once("mail")))?;
        self.settled(&key, false, lang::fill(lang::t().mailed, &sent["sent"].as_u64().unwrap_or_default().to_string()));
        Ok(())
    }

    /// The calls that took place in a meeting, newest first, with who was there.
    pub fn past_meetings(&self, key: String) -> Answer<Vec<PastMeetingView>> {
        let (backend, id) = self.of_key(&key)?;
        let past: Items<Past> = parsed(backend.read("history", &json!({ "id": id }))?)?;
        Ok(past.items.into_iter().map(past_view).collect())
    }

    pub fn transcript_page(&self, key: String, capture: String, from: u32) -> Answer<TranscriptPage> {
        let (backend, id) = self.of_key(&key)?;
        let answer = backend.read("meetingOccurrence", &json!({"meeting": id, "capture": capture, "from": from}))?;
        let page: Passages = parsed(answer)?;
        Ok(TranscriptPage {
            lines: page.passages.into_iter().map(|p| TranscriptLine { speaker: p.speaker.name, text: p.text }).collect(),
            next: page.next.filter(|n| *n > from),
        })
    }

    /// Where a meeting's recording plays and downloads from, for a while.
    pub fn recording_link(&self, key: String) -> Answer<String> {
        let (backend, id) = self.of_key(&key)?;
        let room: RoomDetail = parsed(backend.read("room", &json!({ "id": id }))?)?;
        let file = room.recording.ok_or(ApiError::NotFound)?.file.id;
        Ok(backend.file_link(&file)?)
    }

    /// Admins of the workspace: the apps that may transcribe meetings and how long their sound is
    /// kept. Refused for everyone else.
    pub fn transcribers(&self, workspace: String) -> Answer<TranscribersView> {
        let found: Transcribers = parsed(self.backend(&workspace)?.read("transcribers", &json!({}))?)?;
        let apps = found.items.into_iter().filter(|a| a.asks || a.allowed).map(|a| TranscriberView { id: a.id, name: a.name, allowed: a.allowed });
        Ok(TranscribersView { apps: apps.collect(), sound_days: found.sound_days })
    }

    pub fn allow_transcriber(&self, workspace: String, app: String, allowed: bool) -> Answer<()> {
        self.backend(&workspace)?.action("allowTranscriber", &json!({ "app": app, "allowed": allowed }), Some(&once("allow")))?;
        Ok(())
    }

    /// How many days the sound of a transcript is kept; 0 deletes it once the transcript is done.
    pub fn keep_sound(&self, workspace: String, days: u32) -> Answer<()> {
        self.backend(&workspace)?.action("saveCaptureSettings", &json!({ "soundDays": days }), Some(&once("sound")))?;
        Ok(())
    }
}

/// The mail addresses in what the person typed, separated by commas, semicolons or spaces;
/// refused with the first that is none.
#[uniffi::export]
pub fn mail_addresses(text: String) -> Answer<Vec<String>> {
    let mut list: Vec<String> = Vec::new();
    for word in text.split(|c: char| c == ',' || c == ';' || c.is_whitespace()).filter(|w| !w.is_empty()) {
        if !is_address(word) {
            return Err(Failed::Refused(lang::fill(lang::t().bad_address, word)));
        }
        let address = word.to_lowercase();
        if !list.contains(&address) {
            list.push(address);
        }
    }
    Ok(list)
}

/// As the app's own check: one @, no separators, a dot inside the domain.
fn is_address(word: &str) -> bool {
    let Some((name, domain)) = word.split_once('@') else { return false };
    let plain = |s: &str| !s.is_empty() && !s.contains(|c: char| c.is_whitespace() || "@<>()\",;:".contains(c));
    plain(name) && plain(domain) && domain.rsplit_once('.').is_some_and(|(host, top)| !host.is_empty() && !top.is_empty())
}

fn planned(backend: &dyn Backend, id: &str, usual: String) -> Answer<MeetingPlan> {
    let room: RoomDetail = parsed(backend.read("room", &json!({ "id": id }))?)?;
    let event: Planned = parsed(backend.read("planned", &json!({ "id": id }))?)?;
    let start = room.start.as_deref().map(time::seconds).unwrap_or_default();
    Ok(MeetingPlan {
        title: room.title,
        start,
        end: room.end.as_deref().map(time::seconds).unwrap_or(start + HALF_HOUR),
        calendar: event.calendar.filter(|c| !c.is_empty()).unwrap_or(usual),
        guests: event.attendees.into_iter().map(|g| PlanGuest { address: g.address, name: g.name.unwrap_or_default() }).collect(),
        repeat: repeat_of(event.rrule.as_deref(), start),
        rule: event.rrule,
        notes: room.notes,
    })
}

/// The day of the week as calendar rules write it, where the person is.
fn day_of(at: i64) -> &'static str {
    let day = jiff::Timestamp::from_second(at).unwrap_or_default().to_zoned(jiff::tz::TimeZone::system()).weekday();
    DAYS[day.to_monday_zero_offset() as usize % DAYS.len()]
}

#[uniffi::export]
pub fn repeat_pattern(rule: String, start: i64) -> Repeat {
    repeat_of(Some(&rule), start)
}

#[uniffi::export]
pub fn calendar_rule(pattern: Repeat, start: i64) -> Option<String> {
    rule_of(&MeetingPlan { repeat: pattern, start, ..MeetingPlan::default() })
}

pub fn repeat_of(rule: Option<&str>, start: i64) -> Repeat {
    match rule {
        None | Some("") => Repeat::Once,
        Some("FREQ=DAILY") => Repeat::Daily,
        Some(WEEKDAYS) => Repeat::Weekdays,
        Some("FREQ=MONTHLY") => Repeat::Monthly,
        Some(r) if r.strip_prefix("FREQ=WEEKLY;BYDAY=") == Some(day_of(start)) => Repeat::Weekly,
        Some(_) => Repeat::Kept,
    }
}

pub fn rule_of(plan: &MeetingPlan) -> Option<String> {
    match plan.repeat {
        Repeat::Once => None,
        Repeat::Daily => Some("FREQ=DAILY".into()),
        Repeat::Weekdays => Some(WEEKDAYS.into()),
        Repeat::Weekly => Some(format!("FREQ=WEEKLY;BYDAY={}", day_of(plan.start))),
        Repeat::Monthly => Some("FREQ=MONTHLY".into()),
        Repeat::Kept => plan.rule.clone().filter(|r| !r.is_empty()),
    }
}

/// A past call with one line a person: someone who left and came back was there from the first
/// time in to the last time out.
fn past_view(p: Past) -> PastMeetingView {
    let mut people: Vec<PastPersonView> = Vec::new();
    let mut known: BTreeMap<String, usize> = BTreeMap::new();
    for v in p.people {
        let kind = match v.kind.as_str() {
            "member" => ParticipantKind::Member,
            "phone" => ParticipantKind::Phone,
            _ => ParticipantKind::Guest,
        };
        let (joined, left) = (time::seconds(&v.joined_at), v.left_at.as_deref().map(time::seconds));
        // Older servers omit personId. Keep those visits separate, even for matching names.
        let id = v.person_id.filter(|id| kind == ParticipantKind::Member && !id.is_empty());
        let same = id.as_ref().and_then(|id| known.get(id).copied());
        if let Some(seen) = same.and_then(|at| people.get_mut(at)) {
            seen.joined = seen.joined.min(joined);
            seen.left = seen.left.zip(left).map(|(a, b)| a.max(b));
            continue;
        }
        if let Some(id) = id {
            known.insert(id, people.len());
        }
        let name = match kind {
            _ if !v.name.is_empty() => v.name,
            ParticipantKind::Phone => lang::t().phone.into(),
            _ => lang::t().guest.into(),
        };
        people.push(PastPersonView { name, kind, joined, left });
    }
    PastMeetingView { id: p.id, started: time::seconds(&p.started_at), ended: p.ended_at.as_deref().map(time::seconds), peak: p.peak, people }
}

#[cfg(test)]
mod tests {
    use super::{Past, past_view};
    use serde_json::json;

    #[test]
    fn attendance_requires_a_matching_member_id_to_merge_visits() {
        let past: Past = serde_json::from_value(json!({ "people": [
            {"kind": "member", "name": "Alex", "personId": "a"},
            {"kind": "member", "name": "Alex", "personId": "b"},
            {"kind": "member", "name": "Alex", "personId": "a"},
            {"kind": "member", "name": "Alex"},
            {"kind": "member", "name": "Alex"}
        ] }))
        .unwrap();
        assert_eq!(past_view(past).people.len(), 4);
    }
}

#[derive(Deserialize)]
struct Passages {
    passages: Vec<Passage>,
    next: Option<u32>,
}

#[derive(Deserialize)]
struct Passage {
    speaker: Speaker,
    text: String,
}

#[derive(Deserialize)]
struct Speaker {
    name: String,
}

#[derive(uniffi::Record)]
pub struct TranscriptPage {
    pub lines: Vec<TranscriptLine>,
    pub next: Option<u32>,
}

#[derive(uniffi::Record)]
pub struct TranscriptLine {
    pub speaker: String,
    pub text: String,
}
