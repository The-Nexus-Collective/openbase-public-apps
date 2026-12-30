use std::env;
use std::path::PathBuf;

// Vault's SSH test keys live in the platform's tests/fixtures/vault-ssh, which the app repository
// does not carry: OPENBASE_DESKTOP_SDK names the platform's desktop/ folder, and in the
// OpenBase.one repository the keys are found beside the app without the variable.
fn main() {
    println!("cargo:rerun-if-env-changed=OPENBASE_DESKTOP_SDK");
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let beside = manifest.join("../../../../tests/fixtures/vault-ssh");
    let keys = env::var("OPENBASE_DESKTOP_SDK")
        .ok()
        .map(|sdk| PathBuf::from(sdk).join("../tests/fixtures/vault-ssh"))
        .filter(|dir| dir.join("ed25519").exists())
        .unwrap_or(beside);
    println!("cargo:rustc-env=VAULT_SSH_KEYS={}", keys.display());
}
