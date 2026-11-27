use serde_json::{Map, Value};

use crate::bridge::Field as Target;
use crate::core::blank;
use crate::item::{Contents, Field, Section};
use crate::secret_ref::{RefItem, RefVault, SecretRefError, reference, resolve};
use crate::ssh::SshKey;

const ED25519_PKCS8: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519-pkcs8.pem");
const ED25519_PUB: &str = include_str!("../../../../../tests/fixtures/vault-ssh/ed25519.pub");
const RFC6238: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

fn field(label: &str, value: &str, id: &str, kind: &str) -> Field {
    let mut extra = Map::new();
    if !id.is_empty() {
        extra.insert("id".into(), Value::String(id.into()));
    }
    if !kind.is_empty() {
        extra.insert("kind".into(), Value::String(kind.into()));
    }
    Field { label: label.into(), value: value.into(), concealed: true, extra }
}

fn section(title: &str, fields: Vec<Field>) -> Section {
    Section { title: title.into(), fields, extra: Map::new() }
}

fn login(title: &str, username: &str, password: &str) -> Contents {
    Contents { title: title.into(), username: username.into(), password: password.into(), ..blank() }
}

struct Fixture {
    github: Contents,
    database: Contents,
    twin_a: Contents,
    twin_b: Contents,
    slashed: Contents,
    deploy: Contents,
    shared: Contents,
}

fn fixture() -> Fixture {
    Fixture {
        github: Contents {
            totp: RFC6238.into(),
            sections: vec![
                section("API", vec![field("token", "ghp-api", "", ""), field("url", "https://api.github.com", "", "url")]),
                section("Backup", vec![field("token", "ghp-backup", "", ""), field("code", RFC6238, "", "otp")]),
            ],
            notes: "recovery codes".into(),
            ..login("GitHub", "walker", "Gh-Pass-1")
        },
        database: Contents {
            sections: vec![section("Connection", vec![field("Host", "db.example.com", "", ""), field("Host", "db2.example.com", "", "")])],
            ..login("Data Base", "", "Db-Pass?#%")
        },
        twin_a: login("Twin", "a", "Twin-A"),
        twin_b: Contents { sections: vec![section("Deploy/CI", vec![field("CI/CD token", "ci-token", "", "")])], ..login("Twin", "b", "Twin-B") },
        slashed: login("CI/CD", "ci", "Ci-Pass"),
        deploy: Contents {
            item_type: "SSH Key".into(),
            sections: vec![section(
                "",
                vec![field("Private key", ED25519_PKCS8, "private_key", ""), field("Public key", ED25519_PUB, "public_key", "")],
            )],
            ..login("Deploy Key", "", "")
        },
        shared: login("GitHub", "team", "Team-Pass"),
    }
}

fn vaults(f: &Fixture) -> Vec<RefVault<'_>> {
    vec![
        RefVault {
            id: "v-private",
            name: "Private",
            items: vec![
                RefItem { id: "i-github", contents: &f.github },
                RefItem { id: "i-db", contents: &f.database },
                RefItem { id: "i-twin-a", contents: &f.twin_a },
                RefItem { id: "i-twin-b", contents: &f.twin_b },
                RefItem { id: "i-slash", contents: &f.slashed },
                RefItem { id: "i-deploy", contents: &f.deploy },
            ],
        },
        RefVault { id: "v-work", name: "Work", items: vec![RefItem { id: "i-shared", contents: &f.shared }] },
        RefVault { id: "v-work-2", name: "work", items: Vec::new() },
    ]
}

fn read(vaults: &[RefVault<'_>], reference: &str) -> Result<String, SecretRefError> {
    resolve(reference, vaults, 59).map(|v| v.to_string())
}

fn message(error: SecretRefError) -> String {
    error.to_string()
}

#[test]
fn reads_built_in_and_section_fields_by_name_or_id_without_regard_to_case() {
    let f = fixture();
    let v = vaults(&f);
    assert_eq!(read(&v, "obv://Private/GitHub/password").unwrap(), "Gh-Pass-1");
    assert_eq!(read(&v, "OBV://private/github/USERNAME").unwrap(), "walker");
    assert_eq!(read(&v, "obv://v-private/i-github/password").unwrap(), "Gh-Pass-1");
    assert_eq!(read(&v, "obv://Private/GitHub/notes").unwrap(), "recovery codes");
    assert_eq!(read(&v, "obv://Private/GitHub/API/token").unwrap(), "ghp-api");
    assert_eq!(read(&v, "obv://Private/GitHub/backup/Token").unwrap(), "ghp-backup");
    assert_eq!(read(&v, "obv://Private/GitHub/url").unwrap(), "https://api.github.com");
    assert_eq!(read(&v, "obv://Private/Data%20Base/password").unwrap(), "Db-Pass?#%");
    assert_eq!(read(&v, "obv://Private/Data Base/password").unwrap(), "Db-Pass?#%");
    assert_eq!(read(&v, "obv://Private/CI%2FCD/password").unwrap(), "Ci-Pass");
    assert_eq!(read(&v, "obv://Private/Deploy Key/public_key").unwrap(), ED25519_PUB);
    assert_eq!(read(&v, "obv://v-work/GitHub/password").unwrap(), "Team-Pass");
}

#[test]
fn the_otp_attribute_returns_the_current_code_and_ssh_format_the_openssh_key() {
    let f = fixture();
    let v = vaults(&f);
    assert_eq!(read(&v, "obv://Private/GitHub/one-time password?attribute=otp").unwrap(), "287082");
    assert_eq!(read(&v, "obv://Private/GitHub/Backup/code?attribute=totp").unwrap(), "287082");
    assert_eq!(read(&v, "obv://Private/GitHub/one-time password").unwrap(), RFC6238);
    let openssh = read(&v, "obv://Private/Deploy Key/private key?ssh-format=openssh").unwrap();
    assert_eq!(openssh, SshKey::parse(ED25519_PKCS8, None).unwrap().openssh(None).unwrap().as_str());
    assert_ne!(openssh, ED25519_PKCS8);
    assert_eq!(SshKey::parse(&openssh, None).unwrap().public_key().unwrap(), SshKey::parse(ED25519_PKCS8, None).unwrap().public_key().unwrap());
    assert!(matches!(read(&v, "obv://Private/GitHub/password?attribute=otp"), Err(SecretRefError::Unsupported { .. })));
    assert!(matches!(read(&v, "obv://Private/GitHub/password?ssh-format=openssh"), Err(SecretRefError::Unsupported { .. })));
}

#[test]
fn names_that_are_not_unique_are_errors_that_list_the_ids() {
    let f = fixture();
    let v = vaults(&f);
    let vault = message(read(&v, "obv://WORK/GitHub/password").unwrap_err());
    assert!(vault.contains("v-work") && vault.contains("v-work-2"), "{vault}");
    let item = read(&v, "obv://Private/twin/password").unwrap_err();
    assert!(matches!(item, SecretRefError::Ambiguous { .. }));
    assert!(message(item).contains("i-twin-a, i-twin-b"));
    assert_eq!(read(&v, "obv://Private/i-twin-b/password").unwrap(), "Twin-B");
    let field = read(&v, "obv://Private/GitHub/token").unwrap_err();
    assert!(matches!(field, SecretRefError::Ambiguous { .. }), "{field:?}");
    assert!(matches!(read(&v, "obv://Private/Data Base/Connection/Host"), Err(SecretRefError::Ambiguous { .. })));
}

#[test]
fn unknown_names_and_malformed_references_are_errors() {
    let f = fixture();
    let v = vaults(&f);
    assert!(matches!(read(&v, "obv://Nope/GitHub/password"), Err(SecretRefError::NotFound { .. })));
    assert!(matches!(read(&v, "obv://Private/Nope/password"), Err(SecretRefError::NotFound { .. })));
    assert!(matches!(read(&v, "obv://Private/GitHub/nope"), Err(SecretRefError::NotFound { .. })));
    assert!(matches!(read(&v, "obv://Private/GitHub/Nope/token"), Err(SecretRefError::NotFound { .. })));
    for bad in ["op://Private/GitHub/password", "obv://Private/GitHub", "obv://Private//password", "obv://a/b/c/d/e", "obv://Private/%FF/x", "GitHub"]
    {
        assert!(matches!(read(&v, bad), Err(SecretRefError::Invalid { .. })), "{bad}");
    }
    assert!(matches!(read(&v, "obv://Private/GitHub/password?attribute=type"), Err(SecretRefError::Unsupported { .. })));
    assert!(matches!(read(&v, "obv://Private/GitHub/password?attribute=otp&ssh-format=openssh"), Err(SecretRefError::Invalid { .. })));
    assert!(matches!(read(&[], "obv://Private/GitHub/password"), Err(SecretRefError::NotFound { .. })));
}

#[test]
fn built_references_use_names_and_fall_back_to_sections_and_ids() {
    let f = fixture();
    let v = vaults(&f);
    let built = |vault: &str, item: &str, field: Target| reference(&v, vault, item, field).unwrap();
    let concealed = |section: u32, field: u32| Target::Concealed { section, field };
    assert_eq!(built("v-private", "i-github", Target::Password), "obv://Private/GitHub/password");
    assert_eq!(built("v-private", "i-github", Target::Totp), "obv://Private/GitHub/one-time password?attribute=otp");
    assert_eq!(built("v-private", "i-github", concealed(0, 0)), "obv://Private/GitHub/API/token");
    assert_eq!(built("v-private", "i-github", concealed(0, 1)), "obv://Private/GitHub/url");
    assert_eq!(built("v-private", "i-github", concealed(1, 1)), "obv://Private/GitHub/code?attribute=otp");
    assert_eq!(built("v-private", "i-twin-a", Target::Username), "obv://Private/i-twin-a/username");
    assert_eq!(built("v-private", "i-slash", Target::Password), "obv://Private/i-slash/password");
    assert_eq!(built("v-private", "i-deploy", concealed(0, 0)), "obv://Private/Deploy Key/Private key?ssh-format=openssh");
    assert_eq!(built("v-work", "i-shared", Target::Password), "obv://v-work/GitHub/password");
    assert_eq!(reference(&v, "v-private", "i-db", concealed(0, 0)), None);
    assert_eq!(reference(&v, "v-private", "i-db", Target::Username), None);
    assert_eq!(reference(&v, "v-private", "i-missing", Target::Password), None);
    for (vault, item, field) in [
        ("v-private", "i-github", Target::Username),
        ("v-private", "i-github", concealed(1, 0)),
        ("v-private", "i-db", Target::Password),
        ("v-private", "i-twin-b", Target::Password),
        ("v-private", "i-slash", Target::Password),
        ("v-private", "i-deploy", concealed(0, 1)),
        ("v-work", "i-shared", Target::Password),
    ] {
        let built = built(vault, item, field);
        assert!(read(&v, &built).is_ok(), "{built} does not resolve");
    }
    assert_eq!(read(&v, &built("v-private", "i-db", Target::Password)).unwrap(), "Db-Pass?#%");
    let slashed = built("v-private", "i-twin-b", concealed(0, 0));
    assert_eq!(slashed, "obv://Private/i-twin-b/CI%2FCD token");
    assert_eq!(read(&v, &slashed).unwrap(), "ci-token");
    assert_eq!(read(&v, "obv://Private/i-twin-b/Deploy%2FCI/ci%2Fcd TOKEN").unwrap(), "ci-token");
}
