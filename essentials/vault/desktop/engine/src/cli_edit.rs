use serde::Deserialize;
use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::field_kinds;
use crate::generator::{self, Recipe};
use crate::item::{Contents, Field, Section};
use crate::item_types;
use crate::secret_ref::SecretRefError;
use crate::vaults::VaultError;

const GENERATED_LENGTH: u32 = 32;

#[derive(Deserialize)]
pub(crate) struct WriteRequest {
    pub op: String,
    #[serde(default)]
    pub vault: Option<String>,
    #[serde(default)]
    pub item: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub favorite: Option<bool>,
    #[serde(default)]
    pub generate: Option<String>,
    #[serde(default)]
    pub assignments: Vec<String>,
}

pub(crate) struct Assignment {
    section: Option<String>,
    label: String,
    kind: Option<String>,
    value: Zeroizing<String>,
}

fn invalid(message: impl Into<String>) -> SecretRefError {
    SecretRefError::Invalid { message: message.into() }
}

fn same(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim())
}

fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut escaped = false;
    for c in text.chars() {
        match (escaped, c) {
            (false, '\\') => escaped = true,
            _ => {
                out.push(c);
                escaped = false;
            }
        }
    }
    out
}

fn split_once_unescaped(text: &str, at: char) -> Option<(&str, &str)> {
    let mut escaped = false;
    for (i, c) in text.char_indices() {
        match (escaped, c) {
            (false, '\\') => escaped = true,
            (false, c) if c == at => return Some((text.get(..i)?, text.get(i + c.len_utf8()..)?)),
            _ => escaped = false,
        }
    }
    None
}

fn kind_named(name: &str) -> Result<String, SecretRefError> {
    let wanted = name.trim().to_lowercase();
    let known = [
        ("text", ""),
        ("string", ""),
        ("concealed", "password"),
        ("password", "password"),
        ("otp", "otp"),
        ("totp", "otp"),
        ("multiline", "multiline"),
        ("date", "date"),
        ("expiry", "expiry"),
        ("email", "email"),
        ("phone", "phone"),
        ("url", "url"),
        ("pin", "pin"),
        ("iban", "iban"),
        ("cardnumber", "cardNumber"),
        ("cvv", "cvv"),
    ];
    known
        .iter()
        .find(|(name, _)| *name == wanted)
        .map(|(_, kind)| (*kind).to_string())
        .ok_or_else(|| invalid(format!("“{name}” is not a field type; use one of {}", known.iter().map(|(n, _)| *n).collect::<Vec<_>>().join(", "))))
}

pub(crate) fn parse_assignment(text: &str) -> Result<Assignment, SecretRefError> {
    let form = "a field assignment has the form [section.]field[[type]]=value, as in password=secret";
    let (left, value) = split_once_unescaped(text, '=').ok_or_else(|| invalid(format!("“{text}” sets no value: {form}")))?;
    let (left, kind) = match left.strip_suffix(']').and_then(|rest| split_once_unescaped(rest, '[')) {
        Some((left, kind)) => (left, Some(kind_named(&unescape(kind))?)),
        None => (left, None),
    };
    let (section, label) = match split_once_unescaped(left, '.') {
        Some((section, label)) => (Some(unescape(section)), unescape(label)),
        None => (None, unescape(left)),
    };
    if label.trim().is_empty() || section.as_deref().is_some_and(|s| s.trim().is_empty()) {
        return Err(invalid(format!("“{text}” names no field: {form}")));
    }
    Ok(Assignment { section, label, kind, value: Zeroizing::new(value.to_string()) })
}

pub(crate) fn recipe(spec: &str) -> Result<Recipe, SecretRefError> {
    let mut length = None;
    let (mut letters, mut digits, mut symbols) = (false, false, false);
    for token in spec.split(',').map(str::trim).filter(|t| !t.is_empty()) {
        match token.to_lowercase().as_str() {
            "letters" => letters = true,
            "digits" => digits = true,
            "symbols" => symbols = true,
            number => match number.parse::<u32>() {
                Ok(n) if generator::RANDOM_LENGTH.contains(&n) => length = Some(n),
                Ok(_) => {
                    let (least, most) = (generator::RANDOM_LENGTH.start(), generator::RANDOM_LENGTH.end());
                    return Err(invalid(format!("a generated password is {least} to {most} characters long")));
                }
                Err(_) => return Err(invalid(format!("“{token}” is not part of a recipe; use letters, digits, symbols and a length"))),
            },
        }
    }
    if !letters && !digits && !symbols {
        (letters, digits, symbols) = (true, true, true);
    }
    Ok(Recipe::Random { length: length.unwrap_or(GENERATED_LENGTH), letters, digits, symbols, avoid_ambiguous: false })
}

pub(crate) fn generated(spec: &str) -> Result<Zeroizing<String>, SecretRefError> {
    generator::generate(&recipe(spec)?).ok_or_else(|| SecretRefError::Failed { message: "Vault could not generate a password".into() })
}

fn builtin<'c>(contents: &'c mut Contents, label: &str) -> Option<&'c mut String> {
    match label.trim().to_lowercase().as_str() {
        "title" => Some(&mut contents.title),
        "username" => Some(&mut contents.username),
        "password" => Some(&mut contents.password),
        "totp" | "otp" | "one-time password" => Some(&mut contents.totp),
        "notes" => Some(&mut contents.notes),
        "url" | "website" => Some(&mut contents.url),
        _ => None,
    }
}

fn found(contents: &Contents, assignment: &Assignment) -> Option<(usize, usize)> {
    let metas = item_types::metas(contents);
    let matches = |s: usize, f: usize| -> bool {
        let Some(section) = contents.sections.get(s) else { return false };
        if assignment.section.as_deref().is_some_and(|wanted| !same(&section.title, wanted)) {
            return false;
        }
        let by_id = metas.get(s).and_then(|row| row.get(f)).is_some_and(|meta| !meta.id.is_empty() && same(&meta.id, &assignment.label));
        by_id || section.fields.get(f).is_some_and(|field| same(&field.label, &assignment.label))
    };
    (0..contents.sections.len())
        .flat_map(|s| (0..contents.sections.get(s).map_or(0, |section| section.fields.len())).map(move |f| (s, f)))
        .find(|(s, f)| matches(*s, *f))
}

fn place(contents: &mut Contents, section: Option<&str>) -> usize {
    let title = section.unwrap_or_default().trim();
    if let Some(at) = contents.sections.iter().position(|s| same(&s.title, title)) {
        return at;
    }
    contents.sections.push(Section { title: title.to_string(), fields: Vec::new(), extra: Map::new() });
    contents.sections.len() - 1
}

fn set_field(field: &mut Field, assignment: &Assignment, stored_kind: &str) {
    let kind = assignment.kind.as_deref().unwrap_or(stored_kind);
    field.value = field_kinds::stored(kind, &assignment.value);
    if let Some(kind) = &assignment.kind {
        field.concealed = kind == "password" || kind == "otp" || item_types::conceals(kind);
        if kind.is_empty() {
            field.extra.shift_remove("kind");
        } else {
            field.extra.insert("kind".into(), Value::String(kind.clone()));
        }
    }
}

pub(crate) fn apply(contents: &mut Contents, assignments: &[Assignment]) -> Result<(), SecretRefError> {
    for assignment in assignments {
        // A category with a template carries its own username, password and URL
        // fields, so those win over the login's built-in ones.
        let templated = item_types::has_template(&contents.item_type);
        let builtin_first = assignment.section.is_none() && !templated;
        if (builtin_first || found(contents, assignment).is_none())
            && assignment.section.is_none()
            && let Some(slot) = builtin(contents, &assignment.label)
        {
            slot.clone_from(&assignment.value);
            continue;
        }
        match found(contents, assignment) {
            Some((s, f)) => {
                let stored_kind = item_types::metas(contents).get(s).and_then(|row| row.get(f)).map(|meta| meta.kind.clone()).unwrap_or_default();
                let Some(field) = contents.sections.get_mut(s).and_then(|section| section.fields.get_mut(f)) else {
                    return Err(SecretRefError::Failed { message: "Vault could not change that field".into() });
                };
                set_field(field, assignment, &stored_kind);
            }
            None => {
                let kind = assignment.kind.clone().unwrap_or_default();
                let mut field = Field { label: assignment.label.trim().to_string(), value: String::new(), concealed: false, extra: Map::new() };
                set_field(&mut field, assignment, &kind);
                let at = place(contents, assignment.section.as_deref());
                let Some(section) = contents.sections.get_mut(at) else {
                    return Err(SecretRefError::Failed { message: "Vault could not add that field".into() });
                };
                section.fields.push(field);
            }
        }
    }
    Ok(())
}

pub(crate) fn category(name: &str) -> Result<Contents, SecretRefError> {
    if let Some(found) = item_types::types().iter().find(|t| t.creatable && same(&t.name, name))
        && let Some(contents) = item_types::template(&found.name)
    {
        return Ok(contents);
    }
    let known: Vec<&str> = item_types::types().iter().filter(|t| t.creatable).map(|t| t.name.as_str()).collect();
    Err(SecretRefError::NotFound { message: format!("no category called “{name}”; Vault has {}", known.join(", ")) })
}

pub(crate) fn failed(error: &VaultError) -> SecretRefError {
    match error {
        VaultError::NotFound => SecretRefError::NotFound { message: "Vault no longer has that item".into() },
        VaultError::ReadOnly => SecretRefError::Unsupported { message: "you may only read that vault".into() },
        VaultError::Conflict | VaultError::RevisionConflict | VaultError::Older => {
            SecretRefError::Failed { message: "the item changed in Vault; read it again and retry".into() }
        }
        VaultError::Refused(message) | VaultError::NoAccess(message) => SecretRefError::Unsupported { message: message.clone() },
        VaultError::Api(_) | VaultError::Crypto(_) | VaultError::Store(_) => SecretRefError::Failed { message: error.to_string() },
    }
}

pub(crate) fn assignment(label: &str, value: &str) -> Assignment {
    Assignment { section: None, label: label.to_string(), kind: None, value: Zeroizing::new(value.to_string()) }
}

pub(crate) fn sets_password(assignment: &Assignment) -> bool {
    assignment.section.is_none() && same(&assignment.label, "password")
}
