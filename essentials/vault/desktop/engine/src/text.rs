use std::collections::HashMap;
use std::sync::{LazyLock, PoisonError, RwLock};

use openbase_desktop::ApiError;
use serde_json::{Map, Value, json};

static LABELS: LazyLock<RwLock<HashMap<String, String>>> = LazyLock::new(RwLock::default);

pub(crate) const MARK: char = '\u{1}';

pub(crate) fn msg(key: &str) -> String {
    format!("{MARK}{}", json!({ "k": key }))
}

pub(crate) fn msg_with(key: &str, args: &[(&str, &str)]) -> String {
    let args: Map<String, Value> = args.iter().map(|(name, value)| ((*name).to_string(), Value::String((*value).to_string()))).collect();
    format!("{MARK}{}", json!({ "k": key, "a": args }))
}

pub(crate) fn label(key: &str) -> Option<String> {
    LABELS.read().unwrap_or_else(PoisonError::into_inner).get(key).cloned()
}

pub(crate) fn render(key: &str, english: &str, args: &[(&str, &str)]) -> String {
    let template = label(key).unwrap_or_else(|| english.to_string());
    args.iter().fold(template, |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
}

pub(crate) fn set_labels(labels: HashMap<String, String>) {
    *LABELS.write().unwrap_or_else(PoisonError::into_inner) = labels;
}

pub(crate) fn api_code(e: &ApiError) -> String {
    match e {
        ApiError::Unauthorized => msg("signInAgain"),
        ApiError::Forbidden => msg("noPermission"),
        ApiError::NotFound => msg("notFound"),
        ApiError::TooLarge => msg("tooLarge"),
        ApiError::Locked => msg("busyElsewhere"),
        ApiError::Status(status, _) => msg_with("serverStatus", &[("status", &status.to_string())]),
        ApiError::Network(_) => msg("offline"),
        ApiError::Invalid(_) => msg("unexpectedAnswer"),
    }
}
