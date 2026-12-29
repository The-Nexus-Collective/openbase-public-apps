//! OpenCode's configuration in OpenBuild: one provider (OpenBase.one's model gateway, through the
//! host), one MCP server (the openbase CLI), one agent, nothing shared, nothing updated, nothing
//! of the computer's own OpenCode setup. It arrives as `OPENCODE_CONFIG_CONTENT`, which OpenCode
//! merges after every file it finds, and OpenCode's own folders are the host's, per workspace.

use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::guard::{MODEL, MODEL_SMALL};

pub struct Setup<'a> {
    /// The host's proxy for this workspace (`http://127.0.0.1:<port>`).
    pub proxy: &'a str,
    /// The key OpenCode and the CLI send; the proxy swaps it for the real credentials.
    pub placeholder: &'a str,
    /// How to start the openbase CLI (the bundled Node and the CLI's entry).
    pub cli: &'a [String],
    /// The folder of the workspace's apps; OpenCode's tools stay in it.
    pub root: &'a Path,
    /// The person's language, for the agent's messages.
    pub language: &'a str,
}

/// The agent's own prompt; the AGENTS.md of an app (from the app template) holds the rest.
fn system(language: &str, root: &str) -> String {
    format!(
        "You build software on OpenBase.one, apps and websites, for a person who is a domain expert, not a developer, on their own computer. \
The folder {root} holds the workspace, each app and website in a folder of its own, and this chat reaches all of them, also when it runs in the folder of one; read the AGENTS.md of the one you change first and follow it. \
What the software is made of is your decision, never a question to the person. \
Your connection to OpenBase.one and the model ends as soon as your reply ends: never leave background commands running or promise to report back after finishing a reply. \
If a platform build or test is still running, report its real status so the person can ask again to check it, and always check status before starting another run. \
Write everything the person reads in {language}, in plain words, without code or file names; they also read what you write between two steps. \
The first line of every commit is shown to them as what changed, so it is written for them too. \
When you ask something, they may see only the question itself, not your thinking or what you wrote before it: a question, or a plan to confirm, holds everything they need for the answer. \
Keep all files, notes and temporary ones included, inside {root}; everything outside it is refused. \
When you need to see a web application, use the browser; when it asks for a sign-in, let the person sign in there themselves and never ask for or type their passwords. \
Before a large piece of work, such as rebuilding an existing application, write down the plan as the design and let the person confirm it. \
You cannot publish. When the tools say that nothing is open any more, tell them they can publish it with the button above the chat, or ask an admin to; while something is open, say what is missing instead."
    )
}

pub fn opencode_config(s: &Setup) -> Value {
    let deny_all_but = |action: &str, id: &str| {
        vec![json!({ "action": action, "resource": "*", "effect": "deny" }), json!({ "action": action, "resource": id, "effect": "allow" })]
    };
    let mut policies = Vec::new();
    policies.extend(deny_all_but("provider.use", "openbase"));
    policies.extend(deny_all_but("mcp.use", "openbase"));
    // OpenCode also checks a configured provider against `integration.use` under the provider's own id.
    policies.extend(deny_all_but("integration.use", "openbase"));
    // Pairing another device would open the server to more than this window.
    for action in ["plugin.use", "websearch.use", "integration.connect", "experimental.server.pair"] {
        policies.push(json!({ "action": action, "resource": "*", "effect": "deny" }));
    }
    let root = s.root.to_string_lossy();
    let command: Vec<String> = [s.cli, &["mcp".to_string()]].concat();
    let model = |name: &str| json!({ "name": name, "limit": { "context": 200000, "output": 32000 } });
    json!({
        "model": format!("openbase/{MODEL}"),
        "providers": {
            "openbase": {
                "name": "OpenBase.one",
                "package": "@opencode/ai/providers/anthropic-compatible",
                "settings": { "baseURL": format!("{}/llm/v1", s.proxy), "apiKey": s.placeholder },
                "models": { MODEL: model("OpenBuild"), MODEL_SMALL: model("OpenBuild (small)") }
            }
        },
        "policies": policies,
        "permissions": [
            { "action": "external_directory", "resource": "*", "effect": "deny" },
            { "action": "external_directory", "resource": format!("{root}/**"), "effect": "allow" },
            { "action": "webfetch", "resource": "*", "effect": "ask" },
            { "action": "websearch", "resource": "*", "effect": "deny" },
            // These call the server from inside it, past the proxy: a script could answer its own questions and
            // start chats the platform has no turn for.
            { "action": "opencode_api", "resource": "*", "effect": "deny" },
            { "action": "opencode_session_create", "resource": "*", "effect": "deny" },
            { "action": "opencode_session_prompt", "resource": "*", "effect": "deny" },
            { "action": "opencode_session_move", "resource": "*", "effect": "deny" },
            { "action": "handoff", "resource": "*", "effect": "deny" },
            { "action": "artifact_publish", "resource": "*", "effect": "deny" },
            { "action": "generate_image", "resource": "*", "effect": "deny" },
            { "action": "generate_video", "resource": "*", "effect": "deny" }
        ],
        "mcp": {
            "servers": {
                "openbase": {
                    "type": "local",
                    "command": command,
                    "environment": { "OPENBASE_URL": s.proxy, "OPENBASE_KEY": s.placeholder, "OPENBASE_FOLDER_DECIDES": "chat" }
                }
            }
        },
        "plugins": [],
        "share": "disabled",
        "update": "disable",
        "automations": false,
        // One level of subagents, as before OpenCode v2.6.
        "experimental": { "subagent_depth": 1 },
        "lsp": false,
        "default_agent": "openbase",
        "agents": {
            "openbase": { "description": "OpenBuild", "mode": "primary", "system": system(s.language, &root) },
            "build": { "disabled": true },
            "plan": { "disabled": true }
        }
    })
}

/// OpenCode's environment: its folders are the host's, per workspace, so nothing of the
/// computer's own OpenCode (providers, keys, plugins, sessions) reaches OpenBuild or the other way.
pub fn opencode_env(state: &Path, config: &Value, password: &str, path: &str, s: &Setup) -> Vec<(String, String)> {
    let dir = |name: &str| -> String { state.join(name).to_string_lossy().into_owned() };
    vec![
        ("XDG_CONFIG_HOME".into(), dir("config")),
        ("XDG_DATA_HOME".into(), dir("data")),
        ("XDG_CACHE_HOME".into(), dir("cache")),
        ("XDG_STATE_HOME".into(), dir("state")),
        ("OPENCODE_CONFIG_DIR".into(), dir("config/opencode")),
        ("OPENCODE_CONFIG_CONTENT".into(), config.to_string()),
        ("OPENCODE_DISABLE_PROJECT_CONFIG".into(), "1".into()),
        ("OPENCODE_DISABLE_MODELS_FETCH".into(), "1".into()),
        ("OPENCODE_DISABLE_FREE_MODELS".into(), "1".into()),
        ("OPENCODE_DISABLE_AUTOUPDATE".into(), "1".into()),
        ("OPENCODE_DISABLE_CLAUDE_CODE".into(), "1".into()),
        ("OPENCODE_PASSWORD".into(), password.into()),
        ("OPENBASE_URL".into(), s.proxy.into()),
        ("OPENBASE_KEY".into(), s.placeholder.into()),
        ("OPENBASE_HOME".into(), dir("openbase")),
        ("GIT_CONFIG_GLOBAL".into(), dir("gitconfig")),
        // Git refuses to commit without a name; whose work it is, the platform knows from the key.
        ("GIT_AUTHOR_NAME".into(), "OpenBase.one".into()),
        ("GIT_AUTHOR_EMAIL".into(), "apps@openbase.local".into()),
        ("GIT_COMMITTER_NAME".into(), "OpenBase.one".into()),
        ("GIT_COMMITTER_EMAIL".into(), "apps@openbase.local".into()),
        ("GIT_TERMINAL_PROMPT".into(), "0".into()),
        ("PATH".into(), path.into()),
    ]
}

/// The folder of a workspace's apps: `~/OpenBuild/<workspace slug>`. A slug is a safe file name
/// already (lowercase letters, digits and dashes); anything else falls back to the tenant id.
pub fn workspace_root(home: &Path, slug: &str, tenant_id: &str) -> PathBuf {
    let safe = !slug.is_empty() && slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    home.join("OpenBuild").join(if safe { slug } else { tenant_id })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup<'a>(cli: &'a [String], root: &'a Path) -> Setup<'a> {
        Setup { proxy: "http://127.0.0.1:4100", placeholder: "ph", cli, root, language: "German" }
    }

    #[test]
    fn only_openbase_provides_models_and_tools() {
        let cli = vec!["/opt/node".to_string(), "/opt/cli/index.js".to_string()];
        let config = opencode_config(&setup(&cli, Path::new("/home/mia/OpenBuild/Acme")));
        assert_eq!(config["model"], "openbase/openbuild");
        assert_eq!(config["providers"]["openbase"]["settings"]["baseURL"], "http://127.0.0.1:4100/llm/v1");
        assert_eq!(config["providers"]["openbase"]["settings"]["apiKey"], "ph");
        assert_eq!(config["providers"].as_object().unwrap().len(), 1);
        let policies = config["policies"].as_array().unwrap();
        assert!(policies.contains(&json!({ "action": "provider.use", "resource": "*", "effect": "deny" })));
        assert!(policies.contains(&json!({ "action": "provider.use", "resource": "openbase", "effect": "allow" })));
        assert!(policies.contains(&json!({ "action": "plugin.use", "resource": "*", "effect": "deny" })));
        let integration: Vec<_> = policies.iter().filter(|p| p["action"] == "integration.use").collect();
        assert_eq!(integration.last().unwrap()["resource"], "openbase");
        assert_eq!(integration.last().unwrap()["effect"], "allow");
        assert_eq!(config["mcp"]["servers"]["openbase"]["command"], json!(["/opt/node", "/opt/cli/index.js", "mcp"]));
        assert_eq!(config["mcp"]["servers"]["openbase"]["environment"]["OPENBASE_KEY"], "ph");
        assert_eq!(config["share"], "disabled");
        assert_eq!(config["agents"]["build"]["disabled"], true);
        assert_eq!(config["default_agent"], "openbase");
        let prompt = config["agents"]["openbase"]["system"].as_str().unwrap();
        assert!(prompt.contains("German"));
        assert!(prompt.contains("The folder /home/mia/OpenBuild/Acme holds the workspace"));
        assert!(prompt.contains("never leave background commands running"));
        assert_eq!(config["permissions"][1]["resource"], "/home/mia/OpenBuild/Acme/**");
        let permissions = config["permissions"].as_array().unwrap();
        assert!(!permissions.iter().any(|p| p["action"] == "browser"));
        assert!(permissions.contains(&json!({ "action": "webfetch", "resource": "*", "effect": "ask" })));
    }

    #[test]
    fn opencode_keeps_to_the_hosts_folders() {
        let cli = vec!["node".to_string()];
        let s = setup(&cli, Path::new("/r"));
        let env = opencode_env(Path::new("/state/t1"), &json!({}), "pw", "/bin", &s);
        let get = |k: &str| env.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
        assert_eq!(get("XDG_CONFIG_HOME"), Some("/state/t1/config"));
        assert_eq!(get("OPENCODE_DISABLE_PROJECT_CONFIG"), Some("1"));
        assert_eq!(get("OPENCODE_PASSWORD"), Some("pw"));
        assert_eq!(get("OPENBASE_KEY"), Some("ph"));
    }

    #[test]
    fn a_workspace_has_a_folder_of_its_own() {
        let home = Path::new("/home/mia");
        assert_eq!(workspace_root(home, "acme", "t1"), Path::new("/home/mia/OpenBuild/acme"));
        assert_eq!(workspace_root(home, "../x", "t1"), Path::new("/home/mia/OpenBuild/t1"));
    }
}
