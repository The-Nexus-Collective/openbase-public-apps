use serde::Serialize;
use serde_json::{Map, Value};

pub const MAX_ITEM_TEXT: usize = 7168;

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Login,
    Note,
}

#[derive(Clone, PartialEq, Serialize)]
pub struct Link {
    pub label: String,
    pub url: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, PartialEq, Serialize)]
pub struct Field {
    pub label: String,
    pub value: String,
    pub concealed: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, PartialEq, Serialize)]
pub struct Section {
    pub title: String,
    pub fields: Vec<Field>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Passkey {
    pub v: u64,
    pub rp_id: String,
    pub credential_id: String,
    pub user_handle: String,
    pub user_name: String,
    pub user_display_name: String,
    pub algorithm: i64,
    pub private_key: String,
    pub created: u64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, PartialEq, Serialize)]
pub struct Contents {
    pub title: String,
    pub kind: Kind,
    pub username: String,
    pub password: String,
    pub url: String,
    pub notes: String,
    pub favorite: bool,
    #[serde(rename = "type")]
    pub item_type: String,
    pub urls: Vec<Link>,
    pub totp: String,
    pub tags: Vec<String>,
    pub sections: Vec<Section>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passkey: Option<Passkey>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub archived: bool,
    #[serde(rename = "ignoredAlerts", skip_serializing_if = "Vec::is_empty")]
    pub ignored_alerts: Vec<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

pub(crate) fn parse_json(bytes: &[u8]) -> Option<Value> {
    let text = String::from_utf8_lossy(bytes);
    serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text)).ok()
}

fn record(value: Value) -> Option<Map<String, Value>> {
    match value {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

fn string(value: Value) -> Option<String> {
    match value {
        Value::String(s) => Some(s),
        _ => None,
    }
}

fn list<T>(value: Value, item: fn(Value) -> Option<T>) -> Option<Vec<T>> {
    match value {
        Value::Array(values) => values.into_iter().map(item).collect(),
        _ => None,
    }
}

fn required<T>(data: &mut Map<String, Value>, key: &str, read: fn(Value) -> Option<T>) -> Option<T> {
    data.shift_remove(key).and_then(read)
}

fn optional<T: Default>(data: &mut Map<String, Value>, key: &str, read: fn(Value) -> Option<T>) -> Option<T> {
    data.shift_remove(key).map_or(Some(T::default()), read)
}

fn link(value: Value) -> Option<Link> {
    let mut data = record(value)?;
    Some(Link { label: required(&mut data, "label", string)?, url: required(&mut data, "url", string)?, extra: data })
}

fn field(value: Value) -> Option<Field> {
    let mut data = record(value)?;
    Some(Field {
        label: required(&mut data, "label", string)?,
        value: required(&mut data, "value", string)?,
        concealed: required(&mut data, "concealed", |v| v.as_bool())?,
        extra: data,
    })
}

fn section(value: Value) -> Option<Section> {
    let mut data = record(value)?;
    Some(Section { title: required(&mut data, "title", string)?, fields: required(&mut data, "fields", |v| list(v, field))?, extra: data })
}

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

fn whole(value: Value) -> Option<u64> {
    value.as_u64().filter(|n| *n <= MAX_SAFE_INTEGER)
}

fn integer(value: Value) -> Option<i64> {
    value.as_i64().filter(|n| n.unsigned_abs() <= MAX_SAFE_INTEGER)
}

fn base64url(value: Value) -> Option<String> {
    string(value).filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
}

fn passkey(value: Value) -> Option<Passkey> {
    let mut data = record(value)?;
    Some(Passkey {
        v: required(&mut data, "v", whole).filter(|v| *v >= 1)?,
        rp_id: required(&mut data, "rpId", string).filter(|s| !s.is_empty())?,
        credential_id: required(&mut data, "credentialId", base64url)?,
        user_handle: required(&mut data, "userHandle", base64url)?,
        user_name: required(&mut data, "userName", string)?,
        user_display_name: required(&mut data, "userDisplayName", string)?,
        algorithm: required(&mut data, "algorithm", integer)?,
        private_key: required(&mut data, "privateKey", base64url)?,
        created: required(&mut data, "created", whole)?,
        extra: data,
    })
}

fn ignored(value: Option<Value>) -> Vec<String> {
    let mut alerts: Vec<String> = match value {
        Some(Value::Array(values)) => values.into_iter().filter_map(string).filter(|alert| !alert.is_empty()).collect(),
        _ => Vec::new(),
    };
    alerts.sort();
    alerts.dedup();
    alerts
}

fn kind(value: Value) -> Option<Kind> {
    match value.as_str()? {
        "login" => Some(Kind::Login),
        "note" => Some(Kind::Note),
        _ => None,
    }
}

pub fn parse_contents(value: Value) -> Option<Contents> {
    let mut data = record(value)?;
    let kind = required(&mut data, "kind", kind)?;
    let passkey = match data.shift_remove("passkey") {
        None => None,
        Some(value) => Some(passkey(value).filter(|_| kind == Kind::Login)?),
    };
    Some(Contents {
        title: required(&mut data, "title", string)?,
        kind,
        username: required(&mut data, "username", string)?,
        password: required(&mut data, "password", string)?,
        url: required(&mut data, "url", string)?,
        notes: required(&mut data, "notes", string)?,
        favorite: data.shift_remove("favorite") == Some(Value::Bool(true)),
        item_type: optional(&mut data, "type", string)?,
        urls: optional(&mut data, "urls", |v| list(v, link))?,
        totp: optional(&mut data, "totp", string)?,
        tags: optional(&mut data, "tags", |v| list(v, string))?,
        sections: optional(&mut data, "sections", |v| list(v, section))?,
        passkey,
        archived: data.shift_remove("archived") == Some(Value::Bool(true)),
        ignored_alerts: ignored(data.shift_remove("ignoredAlerts")),
        extra: data,
    })
}

pub fn read_contents(bytes: &[u8]) -> Option<Contents> {
    parse_json(bytes).and_then(parse_contents)
}
