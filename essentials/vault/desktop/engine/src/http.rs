use openbase_desktop::ApiError;
use serde_json::Value;

use crate::backend::{Actions, Result};

pub struct Http {
    base: String,
    token: String,
    agent: ureq::Agent,
}

impl Http {
    pub fn new(base: &str, token: &str) -> Http {
        Http { base: base.trim_end_matches('/').into(), token: token.into(), agent: openbase_desktop::agent().build() }
    }
}

fn refused(e: ureq::Error) -> ApiError {
    match e {
        ureq::Error::Status(401, _) => ApiError::Unauthorized,
        ureq::Error::Status(403, _) => ApiError::Forbidden,
        ureq::Error::Status(404, _) => ApiError::NotFound,
        ureq::Error::Status(code, res) => {
            let body = res.into_json::<Value>().unwrap_or(Value::Null);
            let text = |k: &str| body.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
            ApiError::Status(code, text("message").or_else(|| text("error")).unwrap_or_default())
        }
        ureq::Error::Transport(t) => ApiError::Network(t.to_string()),
    }
}

impl Actions for Http {
    fn read(&self, name: &str, input: &Value) -> Result<Value> {
        self.action(name, input)
    }

    fn action(&self, name: &str, input: &Value) -> Result<Value> {
        let res = self
            .agent
            .post(&format!("{}/api/actions/{name}", self.base))
            .set("authorization", &format!("Bearer {}", self.token))
            .send_json(input.clone());
        let out: Value = res.map_err(refused)?.into_json().map_err(|e| ApiError::Invalid(e.to_string()))?;
        Ok(out.get("result").cloned().unwrap_or(Value::Null))
    }
}
