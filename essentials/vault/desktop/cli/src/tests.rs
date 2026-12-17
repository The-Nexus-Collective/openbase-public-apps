#![allow(clippy::unwrap_used)]

use std::io::Cursor;
use std::os::unix::net::UnixListener;
use std::sync::{Arc, Mutex};

use super::*;

#[derive(Clone, Default)]
struct Sink(Arc<Mutex<Vec<u8>>>);

impl Write for Sink {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Sink {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

fn secret(reference: &str) -> Option<&'static str> {
    match reference {
        "obv://Private/GitHub/password" => Some("Gh-Pass-1"),
        "obv://Private/GitHub/username" => Some("walker"),
        "obv://Work/DB/password" => Some("s3cr3t"),
        _ => None,
    }
}

fn answer(request: &Value) -> Value {
    let missing = |r: &str| json!({ "error": format!("no item for {r}"), "code": "not_found" });
    match request["op"].as_str() {
        Some("read") => {
            let reference = request["reference"].as_str().unwrap_or_default();
            secret(reference).map_or_else(|| missing(reference), |v| json!({ "value": v }))
        }
        Some("resolve") => {
            let references: Vec<&str> = request["references"].as_array().unwrap().iter().map(|r| r.as_str().unwrap()).collect();
            match references.iter().find(|r| secret(r).is_none()) {
                Some(r) => missing(r),
                None => json!({ "values": references.iter().map(|r| secret(r)).collect::<Vec<_>>() }),
            }
        }
        Some("items") => json!({ "items": [
            { "id": "i-github", "title": "GitHub", "vault": { "id": "v-private", "name": "Private" }, "category": "Login", "updated_at": "2026-11-27T10:00:00Z" },
            { "id": "i-db", "title": "Database", "vault": { "id": "v-work", "name": "Work" }, "category": "Database", "updated_at": null },
        ] }),
        Some("item") if request["item"] == "GitHub" => json!({ "item": {
            "id": "i-github", "title": "GitHub", "vault": { "id": "v-private", "name": "Private" }, "category": "Login", "updated_at": "2026-11-27T10:00:00Z",
            "fields": [
                { "id": "username", "label": "username", "section": null, "type": "STRING", "value": "walker", "reference": "obv://Private/GitHub/username" },
                { "id": "password", "label": "password", "section": null, "type": "CONCEALED", "value": "Gh-Pass-1", "reference": "obv://Private/GitHub/password" },
                { "id": "totp", "label": "one-time password", "section": null, "type": "OTP", "value": "otpauth://x", "totp": "287082", "reference": null },
                { "id": "", "label": "token", "section": "API", "type": "CONCEALED", "value": "ghp-api", "reference": "obv://Private/GitHub/API/token" },
            ],
            "urls": [{ "label": "website", "href": "https://github.com" }],
        } }),
        Some("item") => json!({ "error": "no item called “x” in Vault", "code": "not_found" }),
        Some("create") | Some("edit") => json!({ "item": {
            "id": "i-new", "title": "Deploy key", "vault": { "id": "v-private", "name": "Private" }, "category": "Login", "updated_at": "2026-12-17T09:00:00Z",
            "fields": [{ "id": "password", "label": "password", "section": null, "type": "CONCEALED", "value": "made-up", "reference": null }],
            "urls": [],
        } }),
        Some("create_vault") => json!({ "vault": { "id": "v-new", "name": request["name"].as_str().unwrap_or_default() } }),
        Some("delete") => json!({ "deleted": { "id": "i-github", "title": "GitHub", "vault": "v-private" } }),
        Some("whoami") => json!({ "account": { "person": "Walker", "workspace": "Acme", "workspace_id": "w-1" } }),
        _ => json!({ "error": "unknown request", "code": "invalid" }),
    }
}

struct Fake {
    dir: PathBuf,
    requests: Arc<Mutex<Vec<Value>>>,
}

impl Fake {
    fn socket(&self) -> PathBuf {
        self.dir.join("cli.sock")
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn fake(name: &str) -> Fake {
    let dir = std::env::temp_dir().join(format!("obv-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let listener = UnixListener::bind(dir.join("cli.sock")).unwrap();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let request: Value = serde_json::from_slice(&read_frame(&mut stream).unwrap()).unwrap();
            let reply = serde_json::to_vec(&answer(&request)).unwrap();
            seen.lock().unwrap().push(request);
            write_frame(&mut stream, &reply).unwrap();
        }
    });
    Fake { dir, requests }
}

fn call(socket: &Path, args: &[&str], stdin: &str) -> (Result<i32, Failure>, String) {
    let mut out = Vec::new();
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let result = cli(&args, socket, &mut out, &mut Cursor::new(stdin.as_bytes().to_vec()));
    (result, String::from_utf8(out).unwrap())
}

#[test]
fn read_prints_the_value_with_a_newline_unless_n_is_given() {
    let app = fake("read");
    assert_eq!(call(&app.socket(), &["read", "obv://Private/GitHub/password"], ""), (Ok(0), "Gh-Pass-1\n".into()));
    assert_eq!(call(&app.socket(), &["read", "-n", "obv://Private/GitHub/password"], ""), (Ok(0), "Gh-Pass-1".into()));
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "read", "reference": "obv://Private/GitHub/password" }));
}

#[test]
fn errors_from_the_app_and_a_missing_app_are_failures() {
    let app = fake("errors");
    assert_eq!(call(&app.socket(), &["read", "obv://Private/Nope/password"], "").0, Err(fail("no item for obv://Private/Nope/password")));
    assert_eq!(call(&app.dir.join("none.sock"), &["read", "obv://Private/GitHub/password"], "").0, Err(fail(NOT_RUNNING)));
    assert!(call(&app.socket(), &["read"], "").0.is_err());
    assert!(call(&app.socket(), &["read", "--json", "obv://x/y/z"], "").0.is_err());
    assert!(call(&app.socket(), &["frobnicate"], "").0.is_err());
    assert!(app.requests.lock().unwrap().len() == 1);
}

#[test]
fn help_and_version_need_no_app() {
    let none = Path::new("/nonexistent/cli.sock");
    for args in [&[][..], &["--help"], &["read", "--help"], &["run", "-h"]] {
        let (result, out) = call(none, args, "");
        assert_eq!(result, Ok(0));
        assert!(out.contains("obv read <reference>"), "{args:?}");
    }
    assert_eq!(call(none, &["--version"], ""), (Ok(0), format!("{VERSION}\n")));
}

#[test]
fn inject_replaces_every_reference_and_leaves_other_braces() {
    let app = fake("inject");
    let template =
        "user={{ obv://Private/GitHub/username }}\npass={{obv://Private/GitHub/password}}\nkeep={{ name }} {{ obv://Private/GitHub/password";
    let (result, out) = call(&app.socket(), &["inject"], template);
    assert_eq!(result, Ok(0));
    assert_eq!(out, "user=walker\npass=Gh-Pass-1\nkeep={{ name }} {{ obv://Private/GitHub/password");
    assert_eq!(
        app.requests.lock().unwrap()[0],
        json!({ "op": "resolve", "references": ["obv://Private/GitHub/username", "obv://Private/GitHub/password"] })
    );
    let input = app.dir.join("config.tpl");
    let output = app.dir.join("config.env");
    fs::write(&input, "DB={{ obv://Work/DB/password }}\n").unwrap();
    fs::write(&output, "old").unwrap();
    fs::set_permissions(&output, fs::Permissions::from_mode(0o644)).unwrap();
    let (result, out) = call(&app.socket(), &["inject", "-i", input.to_str().unwrap(), "-o", output.to_str().unwrap()], "");
    assert_eq!((result, out.as_str()), (Ok(0), ""));
    assert_eq!(fs::read_to_string(&output).unwrap(), "DB=s3cr3t\n");
    assert_eq!(fs::metadata(&output).unwrap().permissions().mode() & 0o777, 0o600);
    assert!(call(&app.socket(), &["inject"], "{{ obv://Private/Nope/x }}").0.is_err());
}

#[test]
fn run_resolves_references_masks_them_in_the_output_and_passes_the_exit_code() {
    let app = fake("run");
    let env = app.dir.join("app.env");
    fs::write(&env, "# comment\nexport DB_PASSWORD=\"obv://Work/DB/password\"\nPLAIN='hello'\n").unwrap();
    let command = |script: &str| -> Vec<String> { ["sh", "-c", script].iter().map(|s| s.to_string()).collect() };
    let (out, err) = (Sink::default(), Sink::default());
    let script = command("printf '%s %s\\n' \"$DB_PASSWORD\" \"$PLAIN\"; printf 'e:%s' \"$DB_PASSWORD\" >&2; exit 7");
    assert_eq!(run(&app.socket(), std::slice::from_ref(&env), true, &script, out.clone(), err.clone()), Ok(7));
    assert_eq!(out.text(), "<concealed by Vault> hello\n");
    assert_eq!(err.text(), "e:<concealed by Vault>");
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "resolve", "references": ["obv://Work/DB/password"] }));
    assert_eq!(run(&app.socket(), &[], true, &command("exit 0"), out.clone(), err.clone()), Ok(0));
    assert!(run(&app.socket(), &[], true, &[], out.clone(), err.clone()).is_err());
    assert!(run(&app.socket(), &[app.dir.join("missing.env")], true, &command("exit 0"), out.clone(), err.clone()).is_err());
    fs::write(&env, "TOKEN=obv://Private/Nope/x\n").unwrap();
    assert!(run(&app.socket(), &[env], true, &command("exit 0"), out, err).is_err());
}

#[test]
fn masking_hides_secrets_split_across_reads_and_keeps_near_misses() {
    struct Drip(Vec<u8>, usize);
    impl Read for Drip {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let n = self.1.min(buf.len()).min(self.0.len());
            buf[..n].copy_from_slice(&self.0[..n]);
            self.0.drain(..n);
            Ok(n)
        }
    }
    let hidden = secrets(&["abc".into(), "abcdef".into(), String::new()]);
    for step in [1, 2, 5, 64] {
        let out = Sink::default();
        mask(Drip(b"xabcdefy ab abcz abc".to_vec(), step), out.clone(), &hidden).unwrap();
        assert_eq!(out.text(), "x<concealed by Vault>y ab <concealed by Vault>z <concealed by Vault>", "step {step}");
    }
}

#[test]
fn env_files_take_key_value_lines() {
    assert_eq!(
        env_file("A=1\n\n# no\nexport B = \"two words\"\nC='x=y'\nbad line\n=empty\n"),
        [("A".to_string(), "1".to_string()), ("B".into(), "two words".into()), ("C".into(), "x=y".into())]
    );
}

#[test]
fn item_list_prints_a_table_of_titles_and_ids_or_json() {
    let app = fake("list");
    let (result, out) = call(&app.socket(), &["item", "list", "--vault", "Private"], "");
    assert_eq!(result, Ok(0));
    assert_eq!(out, "ID          TITLE       VAULT      EDITED\ni-github    GitHub      Private    2026-11-27\ni-db        Database    Work\n");
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "items", "vault": "Private" }));
    let (_, json) = call(&app.socket(), &["item", "ls", "--format=json"], "");
    assert_eq!(serde_json::from_str::<Value>(&json).unwrap()[1]["id"], "i-db");
    assert_eq!(app.requests.lock().unwrap()[1], json!({ "op": "items" }));
    assert!(call(&app.socket(), &["item", "list", "extra"], "").0.is_err());
    assert!(call(&app.socket(), &["item", "list", "--format", "yaml"], "").0.is_err());
}

#[test]
fn item_get_hides_concealed_fields_unless_revealed() {
    let app = fake("get");
    let (result, out) = call(&app.socket(), &["item", "get", "GitHub"], "");
    assert_eq!(result, Ok(0));
    assert!(out.contains("Vault:       Private (v-private)"), "{out}");
    assert!(out.contains("  username:    walker"), "{out}");
    assert!(out.contains("  password:    [use 'obv item get i-github --reveal' to reveal]"), "{out}");
    assert!(out.contains("API:\n  token:    [use"), "{out}");
    assert!(out.contains("URLs:\n  website:    https://github.com"), "{out}");
    assert!(!out.contains("Gh-Pass-1") && !out.contains("ghp-api") && !out.contains("otpauth"), "{out}");
    let (_, revealed) = call(&app.socket(), &["item", "get", "GitHub", "--reveal"], "");
    assert!(revealed.contains("  password:    Gh-Pass-1"), "{revealed}");
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "item", "item": "GitHub" }));
}

#[test]
fn item_get_prints_named_fields_and_the_current_one_time_password() {
    let app = fake("fields");
    assert_eq!(call(&app.socket(), &["item", "get", "GitHub", "--fields", "username,label=Password", "--reveal"], "").1, "walker,Gh-Pass-1\n");
    assert_eq!(call(&app.socket(), &["item", "get", "GitHub", "--fields", "username"], "").1, "walker\n");
    let (_, json) = call(&app.socket(), &["item", "get", "GitHub", "--fields", "password", "--format", "json"], "");
    assert_eq!(serde_json::from_str::<Value>(&json).unwrap()["reference"], "obv://Private/GitHub/password");
    assert_eq!(call(&app.socket(), &["item", "get", "GitHub", "--otp"], "").1, "287082\n");
    assert!(call(&app.socket(), &["item", "get", "GitHub", "--fields", "pin"], "").0.is_err());
    assert_eq!(call(&app.socket(), &["item", "get", "Nope"], "").0, Err(fail("no item called “x” in Vault")));
    assert!(call(&app.socket(), &["item", "get"], "").0.is_err());
    assert!(call(&app.socket(), &["item", "archive", "GitHub"], "").0.is_err());
}

#[test]
fn whoami_names_the_workspace_and_person() {
    let app = fake("whoami");
    let (result, out) = call(&app.socket(), &["whoami"], "");
    assert_eq!(result, Ok(0));
    assert!(out.starts_with("Workspace:       Acme\nWorkspace ID:    w-1\nPerson:          Walker\n"), "{out}");
    let (_, json) = call(&app.socket(), &["whoami", "--format", "json"], "");
    assert_eq!(serde_json::from_str::<Value>(&json).unwrap()["workspace_id"], "w-1");
}

#[test]
fn item_create_sends_the_vault_title_category_and_assignments() {
    let app = fake("create");
    let (result, printed) =
        call(&app.socket(), &["item", "create", "--vault", "Private", "--title", "Deploy key", "--category", "Server", "username=root"], "");
    assert_eq!(result, Ok(0));
    assert!(printed.contains("Title:       Deploy key"), "{printed}");
    assert_eq!(
        app.requests.lock().unwrap()[0],
        json!({
            "op": "create", "assignments": ["username=root"], "vault": "Private", "title": "Deploy key", "category": "Server",
        })
    );
}

#[test]
fn item_create_needs_a_vault_and_a_title() {
    let app = fake("create-needs");
    assert_eq!(
        call(&app.socket(), &["item", "create", "--title", "x"], "").0,
        Err(fail("obv item create needs --vault, the vault to create the item in"))
    );
    assert_eq!(call(&app.socket(), &["item", "create", "--vault", "Private"], "").0, Err(fail("obv item create needs --title")));
    assert!(app.requests.lock().unwrap().is_empty(), "nothing was sent to Vault");
}

#[test]
fn item_create_passes_a_password_recipe_and_the_tags_and_url() {
    let app = fake("create-recipe");
    let args = [
        "item",
        "create",
        "--vault",
        "Private",
        "--title",
        "Deploy key",
        "--generate-password=letters,digits,24",
        "--tag",
        "ops",
        "--url",
        "https://example.com",
        "--favorite",
    ];
    assert_eq!(call(&app.socket(), &args, "").0, Ok(0));
    assert_eq!(
        app.requests.lock().unwrap()[0],
        json!({
            "op": "create", "assignments": [], "vault": "Private", "title": "Deploy key", "url": "https://example.com",
            "generate": "letters,digits,24", "favorite": true, "tags": ["ops"],
        })
    );
}

#[test]
fn item_edit_sends_the_item_and_only_what_changes() {
    let app = fake("edit");
    let (result, printed) = call(&app.socket(), &["item", "edit", "GitHub", "password=new", "--format", "json"], "");
    assert_eq!(result, Ok(0));
    assert!(printed.contains("\"id\": \"i-new\""), "{printed}");
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "edit", "item": "GitHub", "assignments": ["password=new"] }));
}

#[test]
fn item_edit_needs_a_change_and_refuses_a_stray_word() {
    let app = fake("edit-needs");
    assert_eq!(
        call(&app.socket(), &["item", "edit", "GitHub"], "").0,
        Err(fail("obv item edit needs something to change, like password=secret or --title"))
    );
    assert_eq!(
        call(&app.socket(), &["item", "edit", "GitHub", "nonsense"], "").0,
        Err(fail("“nonsense” sets no field; obv item edit takes field assignments like password=secret"))
    );
    assert_eq!(call(&app.socket(), &["item", "edit"], "").0, Err(fail("obv item edit needs one item, by its title or ID")));
    assert!(app.requests.lock().unwrap().is_empty());
}

#[test]
fn a_field_value_of_a_dash_comes_from_standard_input() {
    let app = fake("stdin");
    assert_eq!(call(&app.socket(), &["item", "edit", "GitHub", "password=-"], "piped-secret\n").0, Ok(0));
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "edit", "item": "GitHub", "assignments": ["password=piped-secret"] }));
    assert_eq!(
        call(&app.socket(), &["item", "edit", "GitHub", "password=-", "username=-"], "x").0,
        Err(fail("only one field at a time can read its value from standard input"))
    );
}

#[test]
fn item_delete_names_the_item_and_prints_nothing_unless_json_is_asked_for() {
    let app = fake("delete");
    assert_eq!(call(&app.socket(), &["item", "delete", "GitHub", "--vault", "Private"], ""), (Ok(0), String::new()));
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "delete", "item": "GitHub", "vault": "Private" }));
    let (result, printed) = call(&app.socket(), &["item", "delete", "GitHub", "--format", "json"], "");
    assert_eq!(result, Ok(0));
    assert!(printed.contains("\"title\": \"GitHub\""), "{printed}");
}

#[test]
fn vault_create_names_the_vault_and_prints_its_id() {
    let app = fake("vault-create");
    let (result, printed) = call(&app.socket(), &["vault", "create", "Deploy secrets"], "");
    assert_eq!(result, Ok(0));
    assert!(printed.contains("ID:          v-new"), "{printed}");
    assert!(printed.contains("Name:        Deploy secrets"), "{printed}");
    assert_eq!(app.requests.lock().unwrap()[0], json!({ "op": "create_vault", "name": "Deploy secrets" }));
    let (_, json) = call(&app.socket(), &["vault", "create", "Deploy secrets", "--format", "json"], "");
    assert_eq!(serde_json::from_str::<Value>(&json).unwrap()["id"], "v-new");
}

#[test]
fn vault_needs_a_name_and_takes_no_other_command() {
    let app = fake("vault-needs");
    assert_eq!(call(&app.socket(), &["vault", "create"], "").0, Err(fail("obv vault create needs one name for the vault")));
    assert_eq!(call(&app.socket(), &["vault", "create", "  "], "").0, Err(fail("a vault needs a name")));
    assert_eq!(call(&app.socket(), &["vault"], "").0, Err(fail("obv vault needs create")));
    assert_eq!(
        call(&app.socket(), &["vault", "delete", "Private"], "").0,
        Err(fail("unknown command obv vault delete; obv vault create makes a vault"))
    );
    assert!(app.requests.lock().unwrap().is_empty(), "nothing was sent to Vault");
}
