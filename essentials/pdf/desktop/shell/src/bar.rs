//! The OpenBase.one bar above PdfCraft's own chrome: account, workspace, drive and assistant.

use egui::{Align, Layout, RichText, Sense};
use pdfcraft_ui_egui::theme::Tokens;

use crate::Shell;
use crate::picker::{self, Purpose};

const HEIGHT: f32 = 34.0;
/// macOS draws the traffic lights over the top left of the window.
const MAC_TITLE_HEIGHT: f32 = 28.0;
const MAC_LEFT: i8 = 78;
/// Room the person menu and the assistant button keep on the right.
const RIGHT: f32 = 260.0;

pub(crate) fn show(shell: &mut Shell, ui: &mut egui::Ui) {
    let t = Tokens::get(ui.ctx());
    let p = crate::palette(ui.ctx());
    let mac = cfg!(target_os = "macos") && shell.app.integrated_titlebar;
    egui::Panel::top("openbase-bar")
        .exact_size(if mac { MAC_TITLE_HEIGHT } else { HEIGHT })
        .frame(egui::Frame::NONE.fill(t.titlebar).inner_margin(egui::Margin { left: if mac { MAC_LEFT } else { 10 }, right: 10, top: 0, bottom: 0 }))
        .show(ui, |ui| {
            let drag = ui.interact(ui.max_rect(), ui.scope_id().with("openbase-bar-drag"), Sense::click_and_drag());
            if drag.drag_started() {
                ui.ctx().send_viewport_cmd(egui::ViewportCommand::StartDrag);
            }
            if drag.double_clicked() {
                let max = ui.ctx().input(|i| i.viewport().maximized.unwrap_or(false));
                ui.ctx().send_viewport_cmd(egui::ViewportCommand::Maximized(!max));
            }
            ui.horizontal_centered(|ui| {
                let title = shell.tenant().map_or_else(|| "OpenBase.one".to_string(), |w| shell.workspace_name(&w));
                ui.label(RichText::new(title).strong().color(t.text));
                ui.add_space(6.0);
                if !shell.account.signed_in() {
                    shell.account.sign_in_button(ui, &p);
                } else {
                    if ui.button("Öffnen …").on_hover_text("Eine PDF aus OpenBase.one öffnen").clicked() {
                        picker::open(shell, Purpose::Open);
                    }
                    document_status(shell, ui, &t);
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let label = if shell.assist.open { shell.assist.called("Assistent ausblenden", "{} ausblenden") } else { shell.assist.name().unwrap_or("Assistent").to_string() };
                    if ui.add_enabled(shell.account.signed_in(), egui::Button::selectable(shell.assist.open, label)).clicked() {
                        shell.assist.open = !shell.assist.open;
                    }
                    if shell.account.signed_in() && shell.account.person_menu(ui, &p) {
                        shell.signed_out();
                    }
                    shell.updates.button(ui, &p);
                });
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
                .button("In OpenBase.one speichern …")
                .on_hover_text("Diese Datei in einem Workspace ablegen; weitere Speicherungen werden dort zu Versionen.")
                .clicked()
            {
                picker::open(shell, Purpose::Store);
            }
        }
        None => {
            ui.label(RichText::new("Noch nicht gespeichert").color(t.text_muted));
        }
    }
}
