//! Slack apps in a conversation: their slash commands, the buttons and choices of their messages,
//! the messages only the person sees and the forms they open. The server does the Slack side;
//! the engine reads Block Kit only as far as the programs draw it.

use serde::Deserialize;
use serde_json::Value;

use crate::lang;
use crate::model::Message;

/// A Slack app of the workspace that is switched on, as `slackAppList` answers.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SlackApp {
    pub id: String,
    pub name: String,
    pub commands: Vec<SlackCommand>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SlackCommand {
    pub command: String,
    pub description: String,
    pub usage_hint: String,
}

/// An answer of an app to the person alone (`ephemerals`).
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Ephemeral {
    pub id: String,
    pub created_at: String,
    pub channel: String,
    pub parent: Option<String>,
    pub app: Option<String>,
    pub text: Option<String>,
    pub blocks: Option<Value>,
}

/// Ids of messages only the person sees start with this; the programs pass them back as they are.
pub const ONLY_ME: &str = "eph:";

impl Ephemeral {
    pub fn message(&self, me: &str, apps: &[SlackApp]) -> Message {
        let name = self.app.as_deref().and_then(|a| apps.iter().find(|x| x.id == a)).map_or_else(|| "App".to_string(), |a| a.name.clone());
        Message {
            id: format!("{ONLY_ME}{}", self.id),
            created_at: self.created_at.clone(),
            channel: self.channel.clone(),
            author: me.to_string(),
            text: self.text.clone(),
            kind: "message".into(),
            parent: self.parent.clone(),
            bot: Some(name),
            app: self.app.clone(),
            blocks: self.blocks.clone(),
            ..Message::default()
        }
    }
}

/// A form an app opened for the person (`slackViews`).
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FormRow {
    pub id: String,
    pub channel: Option<String>,
    pub view_id: String,
    pub previous_view_id: Option<String>,
    pub view: Value,
    pub values: Option<Value>,
    pub errors: Option<Value>,
    pub status: String,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ControlKind {
    Button,
    /// One of `options`.
    Choice,
    /// Any of `options`.
    Choices,
    Date,
    Time,
    Text,
    /// A field the programs cannot show yet (people, conversations); it says so.
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct OptionView {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ConfirmView {
    pub title: String,
    pub text: String,
    pub confirm: String,
    pub deny: String,
}

/// A button, choice or date of an app message; pass `block_id` and `action_id` back with what was chosen.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ControlView {
    pub block_id: String,
    pub action_id: String,
    pub kind: ControlKind,
    pub label: String,
    /// What a button sends.
    pub value: Option<String>,
    /// A button that opens this address (and tells the app).
    pub url: Option<String>,
    pub primary: bool,
    pub danger: bool,
    pub options: Vec<OptionView>,
    pub initial: Option<String>,
    pub confirm: Option<ConfirmView>,
}

/// A field of a form.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FieldView {
    pub block_id: String,
    pub action_id: String,
    pub kind: ControlKind,
    pub label: String,
    pub hint: String,
    pub placeholder: String,
    pub optional: bool,
    pub multiline: bool,
    pub options: Vec<OptionView>,
    /// What the field holds now: entered before, or what the app set.
    pub values: Vec<String>,
    pub error: Option<String>,
}

/// The form on top for the open conversation.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FormView {
    pub id: String,
    pub title: String,
    /// The form's text outside its fields, as Markdown.
    pub text: String,
    pub submit: Option<String>,
    pub close: String,
    pub fields: Vec<FieldView>,
    pub buttons: Vec<ControlView>,
    pub problem: Option<String>,
    /// Sent; waiting for the app.
    pub busy: bool,
}

/// What the person entered in one field.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FieldValue {
    pub action_id: String,
    pub values: Vec<String>,
}

/// A slash command of an app, for suggestions after `/`.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct CommandView {
    pub command: String,
    pub hint: String,
    pub app: String,
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

/// The text of a text object, plain or mrkdwn.
fn text_of(v: &Value) -> String {
    if let Some(t) = v.as_str() { t.to_string() } else { s(&v["text"]).to_string() }
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn options_of(e: &Value) -> Vec<OptionView> {
    let groups = list(&e["option_groups"]);
    let all: Vec<&Value> =
        if groups.is_empty() { list(&e["options"]).iter().collect() } else { groups.iter().flat_map(|g| list(&g["options"])).collect() };
    all.into_iter()
        .take(100)
        .filter(|o| !s(&o["value"]).is_empty())
        .map(|o| OptionView {
            value: s(&o["value"]).to_string(),
            label: Some(text_of(&o["text"])).filter(|t| !t.is_empty()).unwrap_or_else(|| s(&o["value"]).to_string()),
        })
        .collect()
}

fn kind_of(t: &str) -> ControlKind {
    match t {
        "button" => ControlKind::Button,
        "static_select" | "overflow" | "radio_buttons" => ControlKind::Choice,
        "checkboxes" | "multi_static_select" => ControlKind::Choices,
        "datepicker" => ControlKind::Date,
        "timepicker" => ControlKind::Time,
        "plain_text_input" | "number_input" | "email_input" | "url_input" => ControlKind::Text,
        _ => ControlKind::Unsupported,
    }
}

fn control(block_id: &str, e: &Value) -> Option<ControlView> {
    let action_id = s(&e["action_id"]);
    let kind = kind_of(s(&e["type"]));
    if action_id.is_empty() || matches!(kind, ControlKind::Text | ControlKind::Unsupported) {
        return None;
    }
    let c = &e["confirm"];
    let confirm = (!c.is_null()).then(|| ConfirmView {
        title: text_of(&c["title"]),
        text: text_of(&c["text"]),
        confirm: Some(text_of(&c["confirm"])).filter(|t| !t.is_empty()).unwrap_or_else(|| "OK".into()),
        deny: Some(text_of(&c["deny"])).filter(|t| !t.is_empty()).unwrap_or_else(|| lang::t().cancel.into()),
    });
    let initial =
        [s(&e["initial_option"]["value"]), s(&e["initial_date"]), s(&e["initial_time"])].into_iter().find(|v| !v.is_empty()).map(str::to_string);
    let url = s(&e["url"]);
    Some(ControlView {
        block_id: block_id.to_string(),
        action_id: action_id.to_string(),
        kind,
        label: if kind == ControlKind::Button { text_of(&e["text"]) } else { text_of(&e["placeholder"]) },
        value: Some(s(&e["value"]).to_string()).filter(|v| !v.is_empty()),
        url: (url.starts_with("https://") || url.starts_with("http://")).then(|| url.to_string()),
        primary: e["style"] == "primary",
        danger: e["style"] == "danger",
        options: options_of(e),
        initial,
        confirm,
    })
}

fn block_id(b: &Value, i: usize) -> String {
    Some(s(&b["block_id"]).to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| format!("b{i}"))
}

/// The buttons, choices and dates of `actions` blocks and of section accessories.
pub fn controls(blocks: &Value) -> Vec<ControlView> {
    let mut out = Vec::new();
    for (i, b) in list(blocks).iter().take(50).enumerate() {
        let id = block_id(b, i);
        if b["type"] == "actions" {
            out.extend(list(&b["elements"]).iter().take(25).filter_map(|e| control(&id, e)));
        }
        if b["type"] == "section" && b["accessory"].is_object() {
            out.extend(control(&id, &b["accessory"]));
        }
    }
    out
}

/// What blocks say outside their fields, as Markdown.
fn form_text(blocks: &Value) -> String {
    let mut parts = Vec::new();
    for b in list(blocks).iter().take(100) {
        match s(&b["type"]) {
            "header" => parts.push(format!("**{}**", text_of(&b["text"]))),
            "section" => {
                let t = text_of(&b["text"]);
                if !t.is_empty() {
                    parts.push(t);
                }
                let fields: Vec<String> = list(&b["fields"]).iter().map(text_of).filter(|t| !t.is_empty()).collect();
                if !fields.is_empty() {
                    parts.push(fields.join("\n"));
                }
            }
            "context" => {
                let line: Vec<String> = list(&b["elements"]).iter().filter(|e| e["type"] != "image").map(text_of).filter(|t| !t.is_empty()).collect();
                if !line.is_empty() {
                    parts.push(format!("_{}_", line.join(" · ")));
                }
            }
            _ => {}
        }
    }
    parts.join("\n\n")
}

fn values_of(v: &Value) -> Vec<String> {
    match v {
        Value::String(t) if !t.is_empty() => vec![t.clone()],
        Value::Array(a) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        _ => Vec::new(),
    }
}

pub fn form(row: &FormRow) -> FormView {
    let blocks = &row.view["blocks"];
    let mut fields = Vec::new();
    for (i, b) in list(blocks).iter().take(100).enumerate().filter(|(_, b)| b["type"] == "input") {
        let e = &b["element"];
        let id = block_id(b, i);
        let action_id = Some(s(&e["action_id"]).to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| format!("a{i}"));
        let entered = row.values.as_ref().map(|v| &v[&action_id]).filter(|v| !v.is_null());
        let initial: Value = [&e["initial_value"], &e["initial_option"]["value"], &e["initial_date"], &e["initial_time"]]
            .into_iter()
            .find(|v| v.as_str().is_some_and(|t| !t.is_empty()))
            .cloned()
            .unwrap_or_else(|| Value::Array(list(&e["initial_options"]).iter().map(|o| o["value"].clone()).collect()));
        fields.push(FieldView {
            block_id: id.clone(),
            action_id,
            kind: kind_of(s(&e["type"])),
            label: text_of(&b["label"]),
            hint: text_of(&b["hint"]),
            placeholder: text_of(&e["placeholder"]),
            optional: b["optional"] == true,
            multiline: e["multiline"] == true,
            options: options_of(e),
            values: values_of(entered.unwrap_or(&initial)),
            error: row.errors.as_ref().and_then(|errors| errors[&id].as_str()).map(str::to_string),
        });
    }
    let without_inputs = Value::Array(list(blocks).iter().filter(|b| b["type"] != "input").cloned().collect());
    FormView {
        id: row.id.clone(),
        title: text_of(&row.view["title"]),
        text: form_text(&without_inputs),
        submit: Some(text_of(&row.view["submit"])).filter(|t| !t.is_empty()),
        close: Some(text_of(&row.view["close"])).filter(|t| !t.is_empty()).unwrap_or_else(|| lang::t().close.into()),
        fields,
        buttons: controls(&without_inputs).into_iter().filter(|c| c.kind == ControlKind::Button).collect(),
        problem: row.problem.clone(),
        busy: row.status == "submitting",
    }
}

/// The form on top of the stack opened from `channel`, if any.
pub fn top_form<'a>(forms: &'a [FormRow], channel: &str) -> Option<&'a FormRow> {
    let open: Vec<&FormRow> = forms.iter().filter(|f| f.status != "closed").collect();
    open.iter()
        .find(|f| f.channel.as_deref() == Some(channel) && !open.iter().any(|g| g.previous_view_id.as_deref() == Some(f.view_id.as_str())))
        .copied()
}

/// What the person typed, when it is a command: `/invite` with the app's name, or a command of an app.
#[derive(Debug, PartialEq)]
pub enum Slash {
    Invite(String),
    Command { command: String, text: String },
}

pub fn slash(text: &str, apps: &[SlackApp]) -> Option<Slash> {
    let t = text.trim_start();
    let rest = t.strip_prefix('/')?;
    let (word, text) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    if word.is_empty() || !word.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    let command = format!("/{}", word.to_ascii_lowercase());
    let text = text.trim().to_string();
    if apps.iter().any(|a| a.commands.iter().any(|c| c.command == command)) {
        return Some(Slash::Command { command, text });
    }
    if command == "/invite" {
        let name = text.trim_start_matches('@').to_lowercase();
        return apps.iter().find(|a| a.name.to_lowercase() == name).map(|a| Slash::Invite(a.id.clone()));
    }
    None
}

pub fn commands(apps: &[SlackApp], prefix: &str) -> Vec<CommandView> {
    let p = prefix.trim_start_matches('/').to_lowercase();
    apps.iter()
        .flat_map(|a| {
            a.commands.iter().filter(|c| c.command[1..].starts_with(&p)).map(|c| CommandView {
                command: c.command.clone(),
                hint: [c.usage_hint.as_str(), c.description.as_str()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · "),
                app: a.name.clone(),
            })
        })
        .take(20)
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn apps() -> Vec<SlackApp> {
        vec![SlackApp { id: "a1".into(), name: "Deploybot".into(), commands: vec![SlackCommand { command: "/deploy".into(), ..Default::default() }] }]
    }

    #[test]
    fn commands_of_apps_and_invite_are_recognised() {
        assert_eq!(slash("/deploy  prod now", &apps()), Some(Slash::Command { command: "/deploy".into(), text: "prod now".into() }));
        assert_eq!(slash("/invite @deploybot", &apps()), Some(Slash::Invite("a1".into())));
        assert_eq!(slash("/shrug", &apps()), None);
        assert_eq!(slash("a /deploy", &apps()), None);
        assert_eq!(slash("/usr/bin is a path", &apps()), None);
        assert_eq!(commands(&apps(), "/de").len(), 1);
    }

    #[test]
    fn buttons_choices_and_dates_of_a_message() {
        let blocks = json!([
            { "type": "section", "text": { "type": "mrkdwn", "text": "Deploy?" }, "accessory": { "type": "overflow", "action_id": "more", "options": [{ "text": { "type": "plain_text", "text": "Logs" }, "value": "logs" }] } },
            { "type": "actions", "block_id": "b1", "elements": [
                { "type": "button", "action_id": "yes", "text": { "type": "plain_text", "text": "Ja" }, "value": "go", "style": "primary",
                  "confirm": { "title": { "type": "plain_text", "text": "Sicher?" }, "text": { "type": "plain_text", "text": "Prod" } } },
                { "type": "datepicker", "action_id": "when", "initial_date": "2026-12-01" },
                { "type": "users_select", "action_id": "who" }
            ] }
        ]);
        let c = controls(&blocks);
        assert_eq!(c.iter().map(|c| c.kind).collect::<Vec<_>>(), [ControlKind::Choice, ControlKind::Button, ControlKind::Date]);
        assert_eq!(c[0].block_id, "b0");
        assert!(c[1].primary && c[1].confirm.as_ref().is_some_and(|x| x.title == "Sicher?" && x.confirm == "OK"));
        assert_eq!(c[2].initial.as_deref(), Some("2026-12-01"));
    }

    #[test]
    fn a_form_keeps_what_was_entered_and_the_errors_of_the_app() {
        let row = FormRow {
            id: "v1".into(),
            view_id: "V1".into(),
            channel: Some("c".into()),
            status: "open".into(),
            view: json!({ "title": { "type": "plain_text", "text": "Freigabe" }, "submit": { "type": "plain_text", "text": "Senden" }, "blocks": [
                { "type": "section", "text": { "type": "mrkdwn", "text": "Bitte *begründen*" } },
                { "type": "input", "block_id": "r", "label": { "type": "plain_text", "text": "Grund" }, "element": { "type": "plain_text_input", "action_id": "reason", "initial_value": "weil" } },
                { "type": "input", "block_id": "e", "optional": true, "label": { "type": "plain_text", "text": "Wo" }, "element": { "type": "checkboxes", "action_id": "env", "options": [{ "text": { "type": "plain_text", "text": "Prod" }, "value": "prod" }] } }
            ] }),
            values: Some(json!({ "env": ["prod"] })),
            errors: Some(json!({ "r": "Zu kurz" })),
            ..Default::default()
        };
        let f = form(&row);
        assert_eq!((f.title.as_str(), f.submit.as_deref(), f.text.as_str()), ("Freigabe", Some("Senden"), "Bitte *begründen*"));
        assert_eq!(f.fields[0].values, ["weil"]);
        assert_eq!(f.fields[0].error.as_deref(), Some("Zu kurz"));
        assert_eq!((f.fields[1].kind, f.fields[1].values.clone()), (ControlKind::Choices, vec!["prod".to_string()]));
        let above = FormRow { id: "v2".into(), view_id: "V2".into(), previous_view_id: Some("V1".into()), ..row.clone() };
        assert_eq!(top_form(&[row, above], "c").map(|f| f.id.as_str()), Some("v2"));
    }
}
