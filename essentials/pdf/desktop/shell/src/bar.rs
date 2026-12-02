//! The OpenBase.one toolbar above PdfCraft's own chrome, right of the rail. As a Mac window's
//! title bar it names the document and where it lives; opening from and saving to OpenBase.one
//! are in the File menu.

use egui::text::LayoutJob;
use egui::{Color32, RichText, TextFormat};
use openbase_desktop::i18n;
use openbase_desktop_egui::{Toolbar, toolbar};
use pdfcraft_ui_egui::theme::{self, Tokens};

use crate::Shell;

/// Room the assistant button and the updates keep on the right.
const RIGHT: f32 = 200.0;
const SIZE: f32 = 13.0;

/// The toolbar as this window has it: on macOS it is the title bar, beside the rail.
pub(crate) fn of(shell: &Shell) -> Toolbar {
    Toolbar { mac_title: shell.mac_title, rail: shell.account.shows_rail() }
}

pub(crate) fn show(shell: &mut Shell, ui: &mut egui::Ui) {
    let t = Tokens::get(ui.ctx());
    let p = crate::palette(ui.ctx());
    toolbar(ui, &p, of(shell), |ui| {
        title(shell, ui, &t);
        if !shell.account.signed_in() {
            ui.add_space(6.0);
            shell.account.sign_in_button(ui, &p);
        }
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            let signed_in = shell.account.signed_in();
            shell.assist.toggle(ui, &p, signed_in);
            shell.updates.button(ui, &p);
        });
    });
}

/// The active document's name, then where it lives and whether its last save is in
/// OpenBase.one; the workspace's name while no document is open.
fn title(shell: &Shell, ui: &mut egui::Ui, t: &Tokens) {
    let Some(doc) = shell.active_doc() else {
        let name = shell.tenant().map_or_else(|| "OpenBase.one".to_string(), |w| shell.workspace_name(&w));
        ui.label(RichText::new(name).font(theme::semibold(SIZE)).color(t.text));
        return;
    };
    let (place, color) = match doc.path.as_deref().and_then(|p| shell.copies.by_path(p)) {
        Some(s) => {
            let failed = matches!(s.status, crate::sync::Status::Failed(..));
            (format!("{} · {}", s.workspace, s.describe()), if failed { Color32::from_rgb(0xC6, 0x28, 0x28) } else { t.text_muted })
        }
        None => {
            let place = if doc.path.is_some() {
                i18n::t("On this computer", "Na tym komputerze", "Auf diesem Computer", "På denne datamaskinen")
            } else {
                i18n::t("Not saved yet", "Jeszcze nie zapisano", "Noch nicht gespeichert", "Ikke lagret ennå")
            };
            let edited = i18n::t("Edited", "Zmieniony", "Bearbeitet", "Endret");
            (if doc.dirty && doc.path.is_some() { format!("{place} · {edited}") } else { place.to_owned() }, t.text_muted)
        }
    };
    let mut job = LayoutJob::default();
    job.append(&doc.name, 0.0, TextFormat::simple(theme::semibold(SIZE), t.text));
    job.append(&place, 8.0, TextFormat::simple(theme::regular(SIZE), color));
    let width = (ui.available_width() - RIGHT).max(80.0);
    ui.allocate_ui(egui::vec2(width, ui.available_height()), |ui| {
        ui.add(egui::Label::new(job).truncate());
    });
}
