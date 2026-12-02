//! `openbase-pdf://open?workspace=<tenant id>&file=<file id>&name=<file name>`: how the web app
//! and the launcher open a drive file in OpenPDF. Windows and Linux hand the link to the app as
//! an argument, which the app takes out before PdfCraft reads its arguments; macOS sends it as
//! an Apple event ([`listen`]), also to a running OpenPDF. Each link opens in a window of its
//! own once the person is signed in.

use std::sync::Mutex;

pub const SCHEME: &str = "openbase-pdf";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub workspace: String,
    pub file: String,
    pub name: String,
}

static PENDING: Mutex<Vec<Link>> = Mutex::new(Vec::new());
static WAKE: Mutex<Option<egui::Context>> = Mutex::new(None);

/// macOS: receives the links LaunchServices sends, the one that launched OpenPDF too. Call on
/// the main thread before the event loop starts; elsewhere a no-op.
pub fn listen() {
    #[cfg(target_os = "macos")]
    openbase_desktop::platform::on_links(|url| {
        let _ = take([url]);
        if let Some(ctx) = WAKE.lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref() {
            ctx.request_repaint();
        }
    });
}

/// The window that opens links arriving later.
pub(crate) fn wake(ctx: &egui::Context) {
    *WAKE.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(ctx.clone());
}

/// The arguments without the links; the links wait for the window ([`pending`]).
pub fn take(args: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut rest = Vec::new();
    let mut found = Vec::new();
    for arg in args {
        if arg.to_ascii_lowercase().starts_with(&format!("{SCHEME}:")) {
            match parse(&arg) {
                Some(link) => found.push(link),
                None => log::warn!("not an OpenPDF link: {arg}"),
            }
        } else {
            rest.push(arg);
        }
    }
    PENDING.lock().unwrap_or_else(std::sync::PoisonError::into_inner).extend(found);
    rest
}

pub(crate) fn pending() -> Vec<Link> {
    std::mem::take(&mut *PENDING.lock().unwrap_or_else(std::sync::PoisonError::into_inner))
}

pub fn parse(link: &str) -> Option<Link> {
    let url = url::Url::parse(link).ok()?;
    if url.scheme() != SCHEME || url.host_str() != Some("open") {
        return None;
    }
    let get = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.trim().to_string()).filter(|v| !v.is_empty());
    let id = |v: String| (v.len() <= 64 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then_some(v);
    let name = openbase_desktop::safe_file_name(
        &get("name").unwrap_or_else(|| openbase_desktop::i18n::t("Document.pdf", "Dokument.pdf", "Dokument.pdf", "Dokument.pdf").into()),
    );
    Some(Link { workspace: id(get("workspace")?)?, file: id(get("file")?)?, name })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn links_open_a_drive_file_and_stay_out_of_pdfcrafts_arguments() {
        let rest = take([
            "--new-window".to_string(),
            "openbase-pdf://open?workspace=0a1b-2c&file=f-9&name=Vertrag%202027.pdf".to_string(),
            "local.pdf".to_string(),
        ]);
        assert_eq!(rest, ["--new-window", "local.pdf"]);
        assert_eq!(pending(), [Link { workspace: "0a1b-2c".into(), file: "f-9".into(), name: "Vertrag 2027.pdf".into() }]);
        assert!(pending().is_empty());
    }

    #[test]
    fn odd_links_are_refused() {
        assert!(parse("openbase-pdf://open?workspace=a&file=../../etc").is_none());
        assert!(parse("openbase-pdf://delete?workspace=a&file=b").is_none());
        assert!(parse("https://open?workspace=a&file=b").is_none());
        assert_eq!(parse("openbase-pdf://open?workspace=a&file=b&name=../x").unwrap().name, "_x");
    }
}
