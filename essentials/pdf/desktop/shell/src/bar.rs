//! The OpenBase.one toolbar above PdfCraft's own chrome, right of the rail: the workspace, the
//! drive and the assistant.

use egui::RichText;
use openbase_desktop::i18n;
use openbase_desktop_egui::{Toolbar, toolbar};
use pdfcraft_ui_egui::theme::Tokens;

use crate::Shell;
use crate::picker::{self, Purpose};

/// Room the assistant button and the updates keep on the right.
const RIGHT: f32 = 200.0;

/// The toolbar as this window has it: on macOS it is the title bar, beside the rail.
pub(crate) fn of(shell: &Shell) -> Toolbar {
    Toolbar { mac_title: shell.mac_title, rail: shell.account.shows_rail() }
}

pub(crate) fn show(shell: &mut Shell, ui: &mut egui::Ui) {
    let t = Tokens::get(ui.ctx());
    let p = crate::palette(ui.ctx());
    toolbar(ui, &p, of(shell), |ui| {
        let title = shell.tenant().map_or_else(|| "OpenBase.one".to_string(), |w| shell.workspace_name(&w));
        ui.label(RichText::new(title).strong().color(t.text));
        ui.add_space(6.0);
        if !shell.account.signed_in() {
            shell.account.sign_in_button(ui, &p);
        } else {
            if ui
                .add(egui::Button::new(i18n::t("Open …", "Otwórz …", "Öffnen …", "Åpne …")).frame_when_inactive(false))
                .on_hover_text(i18n::t(
                    "Open a PDF from OpenBase.one",
                    "Otwórz plik PDF z OpenBase.one",
                    "Eine PDF aus OpenBase.one öffnen",
                    "Åpne en PDF fra OpenBase.one",
                ))
                .clicked()
            {
                picker::open(shell, Purpose::Open);
            }
            document_status(shell, ui, &t);
        }
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            let signed_in = shell.account.signed_in();
            shell.assist.toggle(ui, &p, signed_in);
            shell.updates.button(ui, &p);
        });
    });
}

/// Where the active document lives, and for a file on this computer the way into OpenBase.one.
fn document_status(shell: &mut Shell, ui: &mut egui::Ui, t: &Tokens) {
    let Some(doc) = shell.active_doc() else { return };
    ui.separator();
    let synced = doc.path.as_deref().and_then(|p| shell.copies.by_path(p));
    match synced {
        Some(s) => {
            let failed = matches!(s.status, crate::sync::Status::Failed(..));
            let color = if failed { egui::Color32::from_rgb(0xC6, 0x28, 0x28) } else { t.text_muted };
            let width = (ui.available_width() - RIGHT).max(80.0);
            ui.allocate_ui(egui::vec2(width, ui.available_height()), |ui| {
                ui.add(egui::Label::new(RichText::new(format!("{} · {}", s.workspace, s.describe())).color(color)).truncate());
            });
        }
        None if doc.path.is_some() => {
            if ui
                .add(
                    egui::Button::new(i18n::t(
                        "Save to OpenBase.one …",
                        "Zapisz w OpenBase.one …",
                        "In OpenBase.one speichern …",
                        "Lagre i OpenBase.one …",
                    ))
                    .frame_when_inactive(false),
                )
                .on_hover_text(i18n::t(
                    "Put this file into a workspace; later saves become versions there.",
                    "Umieść ten plik w workspace'ie; kolejne zapisy staną się tam wersjami.",
                    "Diese Datei in einem Workspace ablegen; weitere Speicherungen werden dort zu Versionen.",
                    "Legg denne filen i et arbeidsområde; senere lagringer blir versjoner der.",
                ))
                .clicked()
            {
                picker::open(shell, Purpose::Store);
            }
        }
        None => {
            ui.label(
                RichText::new(i18n::t("Not saved yet", "Jeszcze nie zapisano", "Noch nicht gespeichert", "Ikke lagret ennå")).color(t.text_muted),
            );
        }
    }
}
