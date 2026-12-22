use super::*;
use crate::model::EventsPage;

fn standups(demo: &Demo) -> Vec<Occurrence> {
    let today = (time::now() as i64).div_euclid(DAY) * DAY;
    let page = demo.read("events", &json!({"from": time::iso(today - DAY), "to": time::iso(today + 14 * DAY)})).unwrap();
    serde_json::from_value::<EventsPage>(page).unwrap().items.into_iter().filter(|e| e.uid == "acme-standup").collect()
}

fn change(demo: &Demo, selected: &Occurrence, scope: &str) {
    demo.action(
        "save",
        &json!({
            "uid": selected.uid, "calendar": selected.calendar, "scope": scope, "recurrenceId": selected.recurrence_id,
            "event": { "location": "Studio", "start": selected.start, "end": selected.end }
        }),
        None,
    )
    .unwrap();
}

#[test]
fn one_edit_keeps_other_dates_and_every_key() {
    let demo = Demo::new("acme");
    let mut expected = standups(&demo);
    change(&demo, &expected[2], "one");
    expected[2].location = "Studio".into();
    assert_eq!(standups(&demo), expected);
}

#[test]
fn following_edit_leaves_earlier_occurrences_alone() {
    let demo = Demo::new("acme");
    let mut expected = standups(&demo);
    change(&demo, &expected[2], "following");
    for event in &mut expected[2..] {
        event.location = "Studio".into();
    }
    assert_eq!(standups(&demo), expected);
}

#[test]
fn new_daily_repeats_keep_distinct_keys_across_refresh() {
    let demo = Demo::new("acme");
    let saved = demo
        .action(
            "save",
            &json!({
                "calendar": "acme-anna", "timeZone": "Europe/Berlin",
                "event": { "title":"Daily", "start":"2026-03-27T09:00:00Z", "end":"2026-03-27T10:00:00Z", "rrule":"FREQ=DAILY;COUNT=3" }
            }),
            None,
        )
        .unwrap();
    let detail = demo.read("event", &saved).unwrap();
    assert_eq!(detail["timeZone"], "Europe/Berlin");
    let window = json!({"from":"2026-03-26","to":"2026-04-04"});
    let page = demo.read("events", &window).unwrap();
    assert_eq!(demo.read("events", &window).unwrap(), page);
    let rows: Vec<_> = page["items"].as_array().unwrap().iter().filter(|r| r["uid"] == saved["uid"]).collect();
    assert_eq!(rows.len(), 3);
    assert_ne!(rows[0]["key"], rows[1]["key"]);
    assert_eq!(rows[2]["start"], "2026-03-29T08:00:00Z");
}

#[test]
fn matching_attendee_reflects_the_answer() {
    let demo = Demo::new("acme");
    demo.action("respond", &json!({"uid":"acme-4","answer":"ACCEPTED"}), None).unwrap();
    let state = demo.lock();
    let event = state.events.iter().find(|e| e.uid == "acme-4").unwrap();
    assert_eq!(event.guests[0].partstat, event.response.as_deref().unwrap());
}

#[test]
fn suggestions_filter_by_name_or_address() {
    let demo = Demo::new("acme");
    let search = |q| demo.read("suggest", &json!({"query":q})).unwrap()["items"].clone();
    assert_eq!(search("xyz"), json!([]));
    assert_eq!(search("WEBER")[0]["address"], "jonas@acme.example");
    assert_eq!(search("mia@")[0]["name"], "Mia Novak");
}

#[test]
fn editing_all_from_the_middle_keeps_the_dates() {
    let demo = Demo::new("acme");
    let mut expected = standups(&demo);
    change(&demo, &expected[2], "all");
    for event in &mut expected {
        event.location = "Studio".into();
    }
    assert_eq!(standups(&demo), expected);
}

#[test]
fn undo_restores_the_rule_for_dates_beyond_the_loaded_range() {
    let demo = Demo::new("acme");
    let event = json!({"start":"2026-01-30", "end":"2026-01-31", "allDay":true, "rrule":"FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20260228T235959Z"});
    let saved = demo.action("save", &json!({"calendar":"acme-anna", "event":event}), None).unwrap();
    let mut source = demo.read("source", &saved).unwrap();
    source["uid"] = saved["uid"].clone();
    demo.action("remove", &saved, None).unwrap();
    demo.action("restore", &source, None).unwrap();
    let page = demo.read("events", &json!({"from":"2026-02-01","to":"2026-04-01"})).unwrap();
    let starts: Vec<_> = page["items"].as_array().unwrap().iter().filter(|r| r["uid"] == saved["uid"]).map(|r| &r["start"]).collect();
    assert_eq!(starts, ["2026-02-27"]);
}

fn meetings(demo: &Demo) -> Vec<Occurrence> {
    let page = demo.read("events", &json!({"from": "2027-03-26T00:00:00Z", "to": "2027-04-04T00:00:00Z"})).unwrap();
    serde_json::from_value::<EventsPage>(page).unwrap().items.into_iter().filter(|e| e.uid.starts_with("new-")).collect()
}

fn daily() -> Demo {
    let demo = Demo::new("acme");
    let event = json!({"title":"Check", "start":"2027-03-27T09:00:00Z", "end":"2027-03-27T10:00:00Z", "rrule":"FREQ=DAILY;COUNT=4"});
    demo.action("save", &json!({"calendar":"acme-anna","timeZone":"Europe/Warsaw","event":event}), None).unwrap();
    demo
}

#[test]
fn daily_meetings_keep_local_time_after_the_clock_change() {
    let rows = meetings(&daily());
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[1].start, "2027-03-28T08:00:00Z");
    assert_eq!(rows[1].end, "2027-03-28T09:00:00Z");
    assert_ne!(rows[0].key, rows[1].key);
}

#[test]
fn one_edit_keeps_other_dates_and_occurrence_keys() {
    let demo = daily();
    let before = meetings(&demo);
    let selected = &before[1];
    let event = json!({"title":"Changed","start":"2027-03-28T10:00:00Z","end":"2027-03-28T11:00:00Z"});
    let input = json!({"uid":selected.uid, "calendar":selected.calendar, "scope":"one", "recurrenceId":selected.recurrence_id, "event":event});
    demo.action("save", &input, None).unwrap();
    let after = meetings(&demo);
    assert_eq!(after[1].key, selected.key);
    assert_eq!(after[1].title, "Changed");
    assert_eq!(after[1].start, "2027-03-28T10:00:00Z");
    assert_eq!(after[0], before[0]);
    assert_eq!(after[2..], before[2..]);
}

#[test]
fn following_changes_only_the_tail() {
    let demo = daily();
    let before = meetings(&demo);
    let row = &before[2];
    let event = json!({"title":"Later","start":row.start,"end":row.end});
    let input = json!({"uid":row.uid,"calendar":row.calendar,"scope":"following","recurrenceId":row.recurrence_id,"event":event});
    demo.action("save", &input, None).unwrap();
    let after = meetings(&demo);
    assert_eq!(after[..2], before[..2]);
    assert_eq!(after[3].title, "Later");
    assert_eq!(after[3].start, before[3].start);
}

#[test]
fn changing_the_rule_from_one_date_keeps_the_earlier_meetings() {
    let demo = daily();
    let before = meetings(&demo);
    let row = &before[2];
    let event = json!({"rrule":"FREQ=WEEKLY","start":row.start,"end":row.end});
    let input = json!({"uid":row.uid,"calendar":row.calendar,"scope":"following","recurrenceId":row.recurrence_id,"event":event});
    demo.action("save", &input, None).unwrap();
    let after = meetings(&demo);
    assert_eq!(after.len(), 3);
    assert_eq!(after[..2], before[..2]);
}
