//! The OpenBase.one file dialog: the drive of every workspace, with the workspace switcher in it.

use egui::{Align, Layout, RichText};
use openbase_desktop::{DriveEntry, DriveListing, Place, WorkingCopy, i18n};
use pdfcraft_ui_egui::theme::Tokens;

use crate::{Msg, Shell};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Purpose {
    Open,
    /// Store the active document, a file on this computer, in a folder of the drive.
    Store,
}

pub(crate) struct Picker {
    pub purpose: Purpose,
    place: Place,
    listing: Option<Result<DriveListing, String>>,
    serial: u64,
    name: String,
}

impl Picker {
    pub fn new(purpose: Purpose, name: String) -> Picker {
        Picker { purpose, place: Place::Mine, listing: None, serial: 0, name }
    }

    pub fn listed(&mut self, serial: u64, result: Result<DriveListing, String>) {
        if serial == self.serial {
            self.listing = Some(result);
        }
    }

    /// The folder files are stored in here: a folder, or the person's own files.
    fn folder(&self) -> Option<Option<String>> {
        match &self.place {
            Place::Mine => Some(None),
            Place::Folder(id) => Some(Some(id.clone())),
            Place::Shared | Place::Drives => None,
        }
    }

    fn may_store(&self) -> bool {
        let role = self.listing.as_ref().and_then(|l| l.as_ref().ok()).and_then(|l| l.role.as_deref());
        self.folder().is_some() && role.is_none_or(|r| matches!(r, "editor" | "manager" | "owner"))
    }
}

pub(crate) fn is_pdf(entry: &DriveEntry) -> bool {
    entry.media_type.as_deref() == Some("application/pdf") || entry.name.to_ascii_lowercase().ends_with(".pdf")
}

pub(crate) fn open(shell: &mut Shell, purpose: Purpose) {
    let name = shell.active_doc().map(|d| d.name).unwrap_or_default();
    shell.picker = Some(Picker::new(purpose, name));
    list(shell);
}

pub(crate) fn list(shell: &mut Shell) {
    let Some(tenant) = shell.tenant() else { return };
    let Some(picker) = shell.picker.as_mut() else { return };
    picker.serial += 1;
    picker.listing = None;
    let (serial, place) = (picker.serial, picker.place.clone());
    shell.spawn(move |desktop| Msg::Listing { serial, result: desktop.call(&tenant, |api, t| api.browse(t, &place)).map_err(|e| e.to_string()) });
}

fn go(shell: &mut Shell, place: Place) {
    if let Some(p) = shell.picker.as_mut() {
        p.place = place;
    }
    list(shell);
}

fn fetch(shell: &mut Shell, entry: &DriveEntry) {
    let (Some(tenant), Some(id)) = (shell.tenant(), entry.open_id().map(str::to_string)) else { return };
    shell.picker = None;
    shell.open_drive(tenant, id, entry.name.clone(), Some(entry.writable()));
}

fn store(shell: &mut Shell) {
    let (Some(tenant), Some(picker)) = (shell.tenant(), shell.picker.as_ref()) else { return };
    let Some(folder) = picker.folder() else { return };
    let Some(doc) = shell.active_doc() else { return };
    let Some(path) = doc.path.clone() else {
        shell.app.notify(i18n::t(
            "Save the file on this computer first, then it can go to OpenBase.one.",
            "Najpierw zapisz plik na tym komputerze, potem można go umieścić w OpenBase.one.",
            "Speichere die Datei zuerst auf diesem Computer, dann kann sie in OpenBase.one.",
            "Lagre filen på denne datamaskinen først, så kan den legges i OpenBase.one.",
        ));
        return;
    };
    let name = openbase_desktop::safe_file_name(if picker.name.trim().is_empty() { &doc.name } else { picker.name.trim() });
    let name = if name.to_ascii_lowercase().ends_with(".pdf") { name } else { format!("{name}.pdf") };
    shell.picker = None;
    let workspace = shell.workspace_name(&tenant);
    shell.spawn(move |desktop| {
        let result = desktop.call(&tenant, |api, t| api.upload(t, &name, std::path::Path::new(&path), folder.as_deref())).map_err(|e| e.to_string());
        Msg::Stored(result.map(|id| (WorkingCopy::adopt(&tenant, &id, &name, std::path::Path::new(&path)), workspace)))
    });
}

/// What a click in the dialog does, once the dialog is drawn.
type Action = Box<dyn FnOnce(&mut Shell)>;

pub(crate) fn show(shell: &mut Shell, ctx: &egui::Context) {
    let Some(purpose) = shell.picker.as_ref().map(|p| p.purpose) else { return };
    let t = Tokens::get(ctx);
    let mut action: Option<Action> = None;
    let modal = egui::Modal::new(egui::Id::unique("openbase-drive")).show(ctx, |ui| {
        ui.set_width(620.0);
        ui.horizontal(|ui| {
            let title = if purpose == Purpose::Open {
                i18n::t("Open from OpenBase.one", "Otwórz z OpenBase.one", "Aus OpenBase.one öffnen", "Åpne fra OpenBase.one")
            } else {
                i18n::t("Save to OpenBase.one", "Zapisz w OpenBase.one", "In OpenBase.one speichern", "Lagre i OpenBase.one")
            };
            ui.label(RichText::new(title).strong().size(16.0).color(t.text));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let workspace = shell.tenant().map(|w| shell.workspace_name(&w)).unwrap_or_default();
                ui.label(RichText::new(workspace).color(t.text_muted));
            });
        });
        ui.add_space(6.0);
        let Some(picker) = shell.picker.as_ref() else { return };
        ui.horizontal(|ui| {
            for (place, label) in [
                (Place::Mine, i18n::t("My files", "Moje pliki", "Meine Dateien", "Mine filer")),
                (Place::Shared, i18n::t("Shared with me", "Udostępnione mi", "Mit mir geteilt", "Delt med meg")),
                (Place::Drives, i18n::t("Shared drives", "Dyski współdzielone", "Geteilte Ablagen", "Delte disker")),
            ] {
                if ui.selectable_label(picker.place == place, label).clicked() {
                    action = Some(Box::new(move |s: &mut Shell| go(s, place)));
                }
            }
        });
        let trail = crumbs(picker);
        if !trail.is_empty() {
            ui.horizontal_wrapped(|ui| {
                for (i, (id, name)) in trail.iter().enumerate() {
                    if i > 0 {
                        ui.label(RichText::new("›").color(t.text_faint));
                    }
                    if ui.link(name).clicked() {
                        let id = id.clone();
                        action = Some(Box::new(move |s: &mut Shell| go(s, Place::Folder(id))));
                    }
                }
            });
        }
        ui.separator();
        egui::ScrollArea::vertical().max_height(360.0).min_scrolled_height(360.0).auto_shrink([false, false]).show(ui, |ui| match &picker.listing {
            None => {
                ui.spinner();
            }
            Some(Err(e)) => {
                ui.label(RichText::new(e).color(egui::Color32::from_rgb(0xC6, 0x28, 0x28)));
            }
            Some(Ok(listing)) if listing.items.is_empty() => {
                ui.label(RichText::new(i18n::t("Nothing here.", "Nic tu nie ma.", "Hier liegt nichts.", "Ingenting her.")).color(t.text_muted));
            }
            Some(Ok(listing)) => {
                let mut items: Vec<&DriveEntry> = listing.items.iter().collect();
                items.sort_by_key(|e| (!e.is_folder(), e.name.to_lowercase()));
                for entry in items {
                    let folder = entry.is_folder();
                    let usable = folder || (purpose == Purpose::Open && is_pdf(entry));
                    let icon = if folder {
                        "📁"
                    } else if is_pdf(entry) {
                        "📄"
                    } else {
                        "·"
                    };
                    let text = RichText::new(format!("{icon}  {}", entry.name)).color(if usable { t.text } else { t.text_faint });
                    let row = ui.add_enabled(usable, egui::Button::new(text).frame(false).min_size(egui::vec2(ui.available_width(), 26.0)));
                    if row.clicked() {
                        let entry = entry.clone();
                        action = Some(Box::new(move |s: &mut Shell| match (entry.is_folder(), entry.open_id()) {
                            (true, Some(id)) => go(s, Place::Folder(id.to_string())),
                            _ => fetch(s, &entry),
                        }));
                    }
                }
            }
        });
        let may = picker.may_store();
        ui.separator();
        ui.horizontal(|ui| {
            if purpose == Purpose::Store {
                if let Some(p) = shell.picker.as_mut() {
                    ui.add(egui::TextEdit::singleline(&mut p.name).desired_width(300.0).hint_text(i18n::t(
                        "File name",
                        "Nazwa pliku",
                        "Dateiname",
                        "Filnavn",
                    )));
                }
                let button = ui.add_enabled(may, egui::Button::new(i18n::t("Save here", "Zapisz tutaj", "Hier speichern", "Lagre her")));
                if !may {
                    button.on_disabled_hover_text(i18n::t(
                        "Choose a folder in which you may create files.",
                        "Wybierz folder, w którym możesz tworzyć pliki.",
                        "Wähle einen Ordner, in dem du Dateien anlegen darfst.",
                        "Velg en mappe der du kan opprette filer.",
                    ));
                } else if button.clicked() {
                    action = Some(Box::new(store));
                }
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.button(i18n::t("Cancel", "Anuluj", "Abbrechen", "Avbryt")).clicked() {
                    action = Some(Box::new(|s: &mut Shell| s.picker = None));
                }
            });
        });
    });
    if modal.should_close() && action.is_none() {
        shell.picker = None;
    }
    if let Some(action) = action {
        action(shell);
    }
}

/// The folders above the one shown, and it, from the listing.
fn crumbs(picker: &Picker) -> Vec<(String, String)> {
    match (&picker.place, &picker.listing) {
        (Place::Folder(_), Some(Ok(listing))) => listing.path.iter().map(|p| (p.id.clone(), p.name.clone())).collect(),
        _ => Vec::new(),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn listing(role: Option<&str>) -> DriveListing {
        serde_json::from_value(serde_json::json!({ "items": [], "path": [], "role": role })).unwrap()
    }

    #[test]
    fn files_are_stored_only_where_the_person_may_add_them() {
        let mut p = Picker::new(Purpose::Store, "a.pdf".into());
        p.serial = 1;
        p.listed(1, Ok(listing(None)));
        assert!(p.may_store(), "the person's own files");
        p.place = Place::Folder("f".into());
        p.listed(1, Ok(listing(Some("viewer"))));
        assert!(!p.may_store());
        p.listed(1, Ok(listing(Some("editor"))));
        assert!(p.may_store());
        p.place = Place::Shared;
        assert!(!p.may_store(), "a folder must be chosen among shared files");
    }

    #[test]
    fn a_late_listing_does_not_replace_the_current_one() {
        let mut p = Picker::new(Purpose::Open, String::new());
        p.serial = 2;
        p.listed(1, Ok(listing(None)));
        assert!(p.listing.is_none());
    }

    #[test]
    fn pdfs_are_known_by_type_or_name() {
        let entry = |name: &str, media: Option<&str>| -> DriveEntry {
            serde_json::from_value(serde_json::json!({ "id": "1", "kind": "file", "name": name, "role": "editor", "mediaType": media })).unwrap()
        };
        assert!(is_pdf(&entry("Vertrag.PDF", None)));
        assert!(is_pdf(&entry("scan", Some("application/pdf"))));
        assert!(!is_pdf(&entry("Plan.xlsx", None)));
    }
}
