//! What the agent asks before it changes apps and websites that existed before its chat (ADR 0133).
//! The agent's key opens a question and waits; the answer goes to the platform with the person's own
//! sign-in, which only this program holds (apps/workspace-portal/src/app/api/openbuild/asks).

use openbase_desktop::{ApiError, Desktop};
use serde_json::{Value, json};

use crate::bundles::is_id;

/// Where the agent's key asks; the platform's answer to it names the question.
pub const PATH: &str = "/v1/build-bundle/asks";

/// The question the platform just opened, if it has to be asked at all.
pub fn opened(answer: &str) -> Option<String> {
    let value: Value = serde_json::from_str(answer).ok()?;
    let id = value["id"].as_str().filter(|id| is_id(id))?;
    (value["state"] == "open").then(|| id.to_string())
}

fn path(question: &str) -> Result<String, ApiError> {
    if is_id(question) { Ok(format!("/api/openbuild/asks/{question}")) } else { Err(ApiError::Invalid("not a question".into())) }
}

pub fn read(desktop: &Desktop, tenant: &str, question: &str) -> Result<Value, ApiError> {
    let path = path(question)?;
    let mut answer: Value = desktop.call(tenant, |api, token| api.get_json(&path, token))?;
    Ok(answer["ask"].take())
}

pub fn answer(desktop: &Desktop, tenant: &str, question: &str, allow: bool) -> Result<Value, ApiError> {
    let path = path(question)?;
    desktop.call(tenant, |api, token| api.call_json("POST", &path, token, &json!({ "allow": allow })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_open_question_reaches_the_person() {
        let id = "78cb0b7e-2bda-464c-afcc-78a9a6786bd4";
        assert_eq!(opened(&format!(r#"{{"state":"open","id":"{id}"}}"#)).as_deref(), Some(id));
        assert_eq!(opened(r#"{"state":"allowed"}"#), None);
        assert_eq!(opened(r#"{"state":"open","id":"../../admin"}"#), None);
        assert_eq!(opened("<html>"), None);
        assert!(path("../../admin").is_err());
    }
}
