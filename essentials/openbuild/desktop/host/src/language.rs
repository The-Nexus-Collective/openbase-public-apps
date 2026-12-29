//! The language of the person's OpenBase.one account, which OpenBuild speaks: the window, this program's
//! own words and the agent. The computer's language is only the fallback before the sign-in.

use std::path::PathBuf;

use openbase_desktop::Desktop;
use openbase_desktop::i18n::{self, Lang};
use serde::Deserialize;

#[derive(Deserialize)]
struct Account {
    /// One the platform speaks, or none while the person has not chosen.
    locale: Option<String>,
}

fn file() -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join("openbuild").join("language"))
}

/// The account's language as last heard, so the program does not start in another one and change.
pub fn recall() {
    if let Some(lang) = file().and_then(|file| std::fs::read_to_string(file).ok()).and_then(|tag| Lang::of_tag(&tag)) {
        i18n::set(lang);
    }
}

/// Asks the account. Whoever cannot be asked keeps the language there is.
pub fn follow(desktop: &Desktop) {
    let Some(workspace) = desktop.last_workspace().or_else(|| desktop.workspaces().into_iter().next()) else { return };
    let Ok(account) = desktop.call(&workspace.tenant_id, |api, token| api.get_json::<Account>("/api/me/locale", token)) else { return };
    let Some(lang) = account.locale.as_deref().and_then(Lang::of_tag) else { return };
    i18n::set(lang);
    if let Some(file) = file()
        && let Err(e) = std::fs::create_dir_all(file.parent().unwrap_or(&file)).and_then(|()| std::fs::write(&file, lang.code()))
    {
        log::warn!("could not keep the language: {e}");
    }
}
