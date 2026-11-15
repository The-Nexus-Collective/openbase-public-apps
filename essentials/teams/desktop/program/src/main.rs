//! OpenTeams: one window per start, signed in through the Openbase.one Launcher or the keychain.

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::process::ExitCode;

const ICON: &[u8] = include_bytes!("../brand/hicolor/256x256/apps/openteams.png");

fn main() -> ExitCode {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn")).init();
    let bundle = option_env!("OPENBASE_DESKTOP_BUNDLE").unwrap_or("one.openbase.openteams");
    openbase_desktop::platform::set_app_id(bundle);
    let mut viewport = egui::ViewportBuilder::default().with_title(openteams::NAME).with_app_id(bundle).with_inner_size([1240.0, 800.0]).with_min_inner_size([760.0, 480.0]);
    // On macOS the bundle's .icns is the icon; an icon handed to eframe would replace it in the Dock.
    viewport = if cfg!(target_os = "macos") {
        viewport.with_icon(egui::IconData::default())
    } else {
        match eframe::icon_data::from_png_bytes(ICON) {
            Ok(icon) => viewport.with_icon(icon),
            Err(_) => viewport,
        }
    };
    let options = eframe::NativeOptions { viewport, persist_window: true, system_font_fallback: false, ..Default::default() };
    match eframe::run_native(openteams::NAME, options, Box::new(|cc| Ok(Box::new(openteams::OpenTeams::new(&cc.egui_ctx))))) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            log::error!("{e}");
            ExitCode::FAILURE
        }
    }
}
