//! What the desktop's `openbase` plugin and the bridge say to each other, one JSON object per
//! line (the plugin's side: gui-plugins/src/openbase/contract.ts in the patched OpenCode).

use serde::{Deserialize, Serialize};

use crate::sites::DomainAction;
use crate::whole::{ReadPart, Whole};

#[derive(Debug, Deserialize)]
pub struct Request {
    pub id: u64,
    #[serde(flatten)]
    pub command: Command,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Command {
    SignIn,
    AddWorkspace,
    RefreshWorkspaces,
    SignOut,
    Start {
        tenant: String,
    },
    Stop {
        tenant: String,
    },
    OpenFolder {
        tenant: String,
    },
    /// The apps the person may build in the workspace, with their folders on this computer.
    Apps {
        tenant: String,
    },
    CanDictate {
        tenant: String,
    },
    Transcribe {
        tenant: String,
        audio: String,
        #[serde(rename = "durationMs")]
        duration_ms: u32,
    },
    /// An app's icon (its sha256) as a `data:` URL.
    Icon {
        tenant: String,
        sha: String,
    },
    /// A one-time address that opens the app or website on OpenBase.one, signed in.
    Manage {
        tenant: String,
        slug: String,
        #[serde(default)]
        path: Option<String>,
    },
    /// One website's go-live checklist.
    SiteDetail {
        tenant: String,
        slug: String,
    },
    /// Makes one chosen version of a website live.
    GoLive {
        tenant: String,
        slug: String,
        #[serde(default)]
        deployment_id: Option<String>,
        #[serde(default)]
        legal_pages_confirmed: Option<bool>,
    },
    /// Rolls a live website back to the version that was live before.
    Rollback {
        tenant: String,
        slug: String,
    },
    /// The local website checkout's current commit.
    SiteHead {
        tenant: String,
        slug: String,
    },
    /// First lines of commits the local website folder already has.
    SiteSubjects {
        tenant: String,
        slug: String,
        commits: Vec<String>,
    },
    /// The addresses of a test environment with the newest builds, per part and person.
    TryOut {
        tenant: String,
        whole: Whole,
    },
    /// What would go live, what is missing, and what went live before.
    Review {
        tenant: String,
        whole: Whole,
    },
    /// Takes what the person read live, or asks the admins to.
    Publish {
        tenant: String,
        whole: Whole,
        parts: Vec<ReadPart>,
        calls: Vec<String>,
    },
    /// Takes one release back as it went live.
    TakeBack {
        tenant: String,
        whole: Whole,
        release: String,
    },
    /// What the agent asks the person before it changes existing apps and websites.
    Question {
        tenant: String,
        question: String,
    },
    /// The person's click on it.
    Answer {
        tenant: String,
        question: String,
        allow: bool,
    },
    /// Opens one app's folder in the file manager, when it sits in the workspace folder.
    Reveal {
        tenant: String,
        directory: String,
    },
    Rename {
        tenant: String,
        slug: String,
        name: String,
        #[serde(default)]
        site: bool,
    },
    /// Asks the platform to delete an app, and then removes its folder.
    Remove {
        tenant: String,
        slug: String,
        #[serde(default)]
        directory: Option<String>,
    },
    /// A website's address, state and domains.
    Website {
        tenant: String,
        slug: String,
    },
    /// Takes a website offline or brings it back. Admins only.
    SetOffline {
        tenant: String,
        slug: String,
        offline: bool,
    },
    Domain {
        tenant: String,
        slug: String,
        action: DomainAction,
        domain: String,
    },
}

impl Command {
    /// Commands that wait for the platform answer on their own thread, so the others never queue behind them.
    pub fn is_slow(&self) -> bool {
        matches!(
            self,
            Command::RefreshWorkspaces
                | Command::Apps { .. }
                | Command::CanDictate { .. }
                | Command::Transcribe { .. }
                | Command::Icon { .. }
                | Command::Manage { .. }
                | Command::SiteDetail { .. }
                | Command::GoLive { .. }
                | Command::Rollback { .. }
                | Command::SiteHead { .. }
                | Command::SiteSubjects { .. }
                | Command::Rename { .. }
                | Command::TryOut { .. }
                | Command::Review { .. }
                | Command::Publish { .. }
                | Command::TakeBack { .. }
                | Command::Question { .. }
                | Command::Answer { .. }
                | Command::Remove { .. }
                | Command::Website { .. }
                | Command::SetOffline { .. }
                | Command::Domain { .. }
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Stopped,
    Starting,
    Ready,
    Failed,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    pub tenant: String,
    pub name: String,
    /// The workspace's colour (`#rrggbb`) and initials, as every OpenBase.one program draws it.
    pub color: String,
    pub initials: String,
    pub phase: Phase,
    /// Grows when a turn ended; the list of apps is read again then.
    pub revision: u64,
    /// A turn runs on this computer; the desktop app keeps the computer from sleeping meanwhile.
    pub building: bool,
    /// The chat whose agent waits for the person's yes or no, and the question.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asking: Option<Asking>,
    /// Why it did not start, in the person's language.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// The proxy's address and the password of its server entry, once it is ready.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Asking {
    pub chat: String,
    pub question: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub signed_in: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person: Option<PersonState>,
    /// A sign-in runs in the system browser.
    pub busy: bool,
    /// OpenCode's name of the person's language (`en`, `de`, `pl`, `no`).
    pub language: String,
    pub workspaces: Vec<WorkspaceState>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonState {
    pub name: String,
    pub initials: String,
    pub color: String,
}

pub fn hex(color: u32) -> String {
    format!("#{color:06x}")
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Message {
    State(State),
    Reply {
        id: u64,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<serde_json::Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

impl Message {
    pub fn reply(id: u64, result: Result<serde_json::Value, String>) -> Message {
        match result {
            Ok(value) => Message::Reply { id, ok: true, value: (!value.is_null()).then_some(value), error: None },
            Err(error) => Message::Reply { id, ok: false, value: None, error: Some(error) },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_read_as_the_plugin_writes_them() {
        let r: Request = serde_json::from_str(r#"{"id":3,"op":"start","tenant":"t1"}"#).unwrap();
        assert_eq!(r.id, 3);
        assert_eq!(r.command, Command::Start { tenant: "t1".into() });
        let r: Request = serde_json::from_str(r#"{"id":4,"op":"signIn"}"#).unwrap();
        assert_eq!(r.command, Command::SignIn);
        assert!(serde_json::from_str::<Request>(r#"{"id":5,"op":"shell","cmd":"rm"}"#).is_err());
        let r: Request = serde_json::from_str(r#"{"id":8,"op":"remove","tenant":"t1","slug":"crm","directory":"/apps/crm"}"#).unwrap();
        assert_eq!(r.command, Command::Remove { tenant: "t1".into(), slug: "crm".into(), directory: Some("/apps/crm".into()) });
        assert!(r.command.is_slow());
        let r: Request = serde_json::from_str(r#"{"id":9,"op":"reveal","tenant":"t1","directory":"/apps/crm"}"#).unwrap();
        assert_eq!(r.command, Command::Reveal { tenant: "t1".into(), directory: "/apps/crm".into() });
        assert!(!r.command.is_slow());
        let r: Request = serde_json::from_str(r#"{"id":10,"op":"siteSubjects","tenant":"t1","slug":"reabc","commits":["72aa166"]}"#).unwrap();
        assert_eq!(r.command, Command::SiteSubjects { tenant: "t1".into(), slug: "reabc".into(), commits: vec!["72aa166".into()] });
        assert!(r.command.is_slow());
    }

    #[test]
    fn publishing_reads_as_the_plugin_writes_it() {
        let read = |text: &str| serde_json::from_str::<Request>(text).unwrap().command;
        let review = read(r#"{"id":1,"op":"review","tenant":"t1","whole":{"part":"crm"}}"#);
        assert_eq!(review, Command::Review { tenant: "t1".into(), whole: Whole::Part("crm".into()) });
        let publish =
            read(r#"{"id":2,"op":"publish","tenant":"t1","whole":{"bundle":"x"},"parts":[{"slug":"crm","deploymentId":"d"}],"calls":["k"]}"#);
        let parts = vec![ReadPart { slug: "crm".into(), deployment_id: "d".into(), design: None }];
        assert_eq!(publish, Command::Publish { tenant: "t1".into(), whole: Whole::Bundle("x".into()), parts, calls: vec!["k".into()] });
        assert!(review.is_slow() && publish.is_slow());
    }

    #[test]
    fn managing_a_website_reads_as_the_plugin_writes_it() {
        let read = |text: &str| serde_json::from_str::<Request>(text).unwrap().command;
        let domain = read(r#"{"id":1,"op":"domain","tenant":"t1","slug":"shop","action":"add","domain":"www.example.com"}"#);
        let wanted = Command::Domain { tenant: "t1".into(), slug: "shop".into(), action: DomainAction::Add, domain: "www.example.com".into() };
        assert_eq!(domain, wanted);
        let offline = read(r#"{"id":2,"op":"setOffline","tenant":"t1","slug":"shop","offline":true}"#);
        assert_eq!(offline, Command::SetOffline { tenant: "t1".into(), slug: "shop".into(), offline: true });
        assert!(domain.is_slow() && offline.is_slow());
    }

    #[test]
    fn an_answer_reads_as_the_plugin_writes_it() {
        let r: Request = serde_json::from_str(r#"{"id":1,"op":"answer","tenant":"t1","question":"q","allow":true}"#).unwrap();
        assert_eq!(r.command, Command::Answer { tenant: "t1".into(), question: "q".into(), allow: true });
        assert!(r.command.is_slow());
        assert!(serde_json::from_str::<Request>(r#"{"id":1,"op":"answer","tenant":"t1","question":"q"}"#).is_err());
    }

    #[test]
    fn rename_carries_the_workspace_slug_and_new_name() {
        let r: Request = serde_json::from_str(r#"{"id":10,"op":"rename","tenant":"t1","slug":"crm","name":"Übersicht"}"#).unwrap();
        assert_eq!(r.command, Command::Rename { tenant: "t1".into(), slug: "crm".into(), name: "Übersicht".into(), site: false });
        assert!(r.command.is_slow());
    }

    #[test]
    fn state_and_replies_as_the_plugin_reads_them() {
        let state = Message::State(State {
            signed_in: true,
            person: None,
            busy: false,
            language: "de".into(),
            workspaces: vec![WorkspaceState {
                tenant: "t1".into(),
                name: "Acme".into(),
                color: hex(0x4F46E5),
                initials: "A".into(),
                phase: Phase::Ready,
                revision: 0,
                building: true,
                asking: Some(Asking { chat: "ses_1".into(), question: "q".into() }),
                error: None,
                url: Some("http://127.0.0.1:4100".into()),
                password: Some("s".into()),
                folder: None,
            }],
        });
        let text = serde_json::to_string(&state).unwrap();
        assert!(text.starts_with(
            r##"{"type":"state","signedIn":true,"busy":false,"language":"de","workspaces":[{"tenant":"t1","name":"Acme","color":"#4f46e5","initials":"A","phase":"ready","revision":0,"building":true,"asking":{"chat":"ses_1","question":"q"},"url""##
        ));
        let reply = serde_json::to_string(&Message::reply(7, Err("nein".into()))).unwrap();
        assert_eq!(reply, r#"{"type":"reply","id":7,"ok":false,"error":"nein"}"#);
    }
}
