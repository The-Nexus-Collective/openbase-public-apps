//! OpenPDF's window, laid out as a Mac document window (OpenBase.one; `desktop/sync.sh` puts this
//! file into PdfCraft's crate): one toolbar, a source-list sidebar with the document's panels and
//! every tool, and an inspector on the right that shows the chosen panel or tool. It takes the
//! place of PdfCraft's mode bar, Tools pane and rail, and of the tab strip while one document is
//! open; the panels and tools in it are PdfCraft's own. The markup tools are PdfCraft's quick bar,
//! docked under the toolbar and shown by the toolbar's pen button.

use egui::{Align, Color32, Layout, Rect, Sense, Stroke, vec2};
use pdfcraft_engine::catalog::{Availability, TOOL_GROUPS};

use crate::theme::{self, Tokens};
use crate::{LeftPanel, Mode, PdfCraftApp, RightPanel, icons};

const TOOLBAR: f32 = 40.0;
const BUTTON: f32 = 28.0;
const ROW: f32 = 28.0;
const SIDEBAR_WIDTH: f32 = 230.0;
const INSPECTOR_WIDTH: f32 = crate::side_panels::SIDE_WIDTH;

/// The layout's state, owned by the program around PdfCraft ([`PdfCraftApp::native_look`]).
#[derive(Clone, Debug)]
pub struct NativeLook {
    /// The person's accent colour (System Settings on a Mac), which replaces PdfCraft's blue.
    pub accent: Option<Color32>,
    pub sidebar: bool,
    pub markup: bool,
    shows: Shows,
    seen_left: LeftPanel,
    seen_right: Option<RightPanel>,
}

/// What the inspector shows when a tool and a panel are both open: the one chosen last.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Shows {
    Panel,
    Tool,
}

impl NativeLook {
    pub fn new(accent: Option<Color32>) -> Self {
        Self { accent, sidebar: true, markup: false, shows: Shows::Panel, seen_left: LeftPanel::AllTools, seen_right: None }
    }
}

/// Whether a tool's panel is open: one chosen from the sidebar, Home, the palette or a command.
fn tool_open(app: &PdfCraftApp) -> bool {
    app.mode != Mode::Read && (app.left != LeftPanel::AllTools || (app.active.is_some() && crate::organize_panel::showing(app)))
}

fn panel_open(app: &PdfCraftApp) -> bool {
    app.active.is_some() && app.right.is_some()
}

/// Follows what opened since the last frame, so the inspector shows what was chosen last, by
/// whatever means.
fn follow(app: &mut PdfCraftApp, look: &mut NativeLook) {
    // A tool panel's Close hides PdfCraft's Tools pane; here it closes the tool.
    if !app.left_open {
        app.left_open = true;
        close_tool(app);
    }
    if app.left != look.seen_left && tool_open(app) {
        look.shows = Shows::Tool;
    }
    if app.right != look.seen_right && app.right.is_some() {
        look.shows = Shows::Panel;
    }
    look.seen_left = app.left;
    look.seen_right = app.right;
    look.shows = match look.shows {
        Shows::Tool if !tool_open(app) && panel_open(app) => Shows::Panel,
        Shows::Panel if !panel_open(app) && tool_open(app) => Shows::Tool,
        shows => shows,
    };
}

fn inspector_open(app: &PdfCraftApp, look: &NativeLook) -> bool {
    match look.shows {
        Shows::Tool => tool_open(app),
        Shows::Panel => panel_open(app),
    }
}

/// Back to no tool, as a tool panel's Back does.
fn close_tool(app: &mut PdfCraftApp) {
    app.left = LeftPanel::AllTools;
    if app.mode != Mode::AllTools && app.mode != Mode::Read {
        app.enter_mode(Mode::AllTools);
    }
    if let Some(view) = app.active.and_then(|i| app.views.get_mut(i)) {
        view.organize = false;
    }
}

/// Opens a tool as the mode bar would for the tools that have a mode of their own.
fn open_tool(app: &mut PdfCraftApp, id: &'static str) {
    match id {
        "edit" => app.switch_mode(Mode::Edit, true),
        "fill_sign" => app.switch_mode(Mode::Sign, true),
        _ => {
            if app.mode != Mode::AllTools {
                app.switch_mode(Mode::AllTools, false);
            }
            app.select_tool(id);
        }
    }
}

/// The person's accent in PdfCraft's theme and in egui's selection colours. The theme is set again
/// whenever the light or dark choice changes, so this runs every frame and changes only what moved.
fn tint(ctx: &egui::Context, accent: Option<Color32>) {
    let Some(accent) = accent else { return };
    let mut t = Tokens::get(ctx);
    if t.accent == accent {
        return;
    }
    let toward = if t.dark() { Color32::WHITE } else { Color32::BLACK };
    t.accent = accent;
    t.badge_new = accent;
    t.accent_text = accent.lerp_to_gamma(toward, if t.dark() { 0.35 } else { 0.12 });
    t.accent_soft = t.panel.lerp_to_gamma(accent, if t.dark() { 0.28 } else { 0.14 });
    t.selected = t.panel.lerp_to_gamma(accent, if t.dark() { 0.4 } else { 0.22 });
    ctx.data_mut(|d| d.insert_temp(egui::Id::unique("pdfcraft-theme"), t));
    ctx.global_style_mut(|s| {
        s.visuals.selection.bg_fill = t.accent_soft;
        s.visuals.selection.stroke = Stroke::new(1.0, accent);
        s.visuals.hyperlink_color = t.accent_text;
    });
    let style = ctx.global_style();
    ctx.set_style_of(egui::Theme::Light, style.clone());
    ctx.set_style_of(egui::Theme::Dark, style);
}

/// The quick bar shows: with this layout, only while the toolbar's pen button is on.
pub(crate) fn markup_shown(app: &PdfCraftApp) -> bool {
    app.native_look.as_ref().is_none_or(|look| look.markup)
}

/// Draws the top of the window in place of the tab strip and mode bar. `false`: this layout is
/// off, PdfCraft draws its own.
pub(crate) fn chrome(app: &mut PdfCraftApp, ui: &mut egui::Ui) -> bool {
    let Some(mut look) = app.native_look.take() else { return false };
    tint(ui.ctx(), look.accent);
    follow(app, &mut look);
    // Documents as tabs only while there is more than one; a Mac window shows its tab bar so too.
    if app.views.len() > 1 {
        crate::chrome::tab_strip(app, ui);
    }
    toolbar(app, &mut look, ui);
    app.native_look = Some(look);
    true
}

/// Draws the sidebar and the inspector in place of PdfCraft's panes and rail. `false`: this
/// layout is off.
pub(crate) fn panels(app: &mut PdfCraftApp, ui: &mut egui::Ui) -> bool {
    let Some(mut look) = app.native_look.take() else { return false };
    if let Some(panel) = app.right {
        app.last_right = panel;
    }
    // The expanded All tools view fills the window, as it does in PdfCraft.
    if !(app.mode == Mode::AllTools && app.all_tools_full) {
        if look.sidebar && app.mode != Mode::Read {
            sidebar(app, &mut look, ui);
        }
        inspector(app, &mut look, ui);
    }
    app.native_look = Some(look);
    true
}

fn toolbar(app: &mut PdfCraftApp, look: &mut NativeLook, ui: &mut egui::Ui) {
    let t = Tokens::get(ui.ctx());
    egui::Panel::top("openpdf-toolbar")
        .exact_size(TOOLBAR)
        .frame(egui::Frame::NONE.fill(t.chrome).inner_margin(egui::Margin::symmetric(8, 0)).stroke(Stroke::new(1.0, t.divider)))
        .show(ui, |ui| {
            ui.horizontal_centered(|ui| {
                ui.spacing_mut().item_spacing.x = 2.0;
                // The menus, unless the menu bar at the top of a Mac's screen has them.
                if app.native_menu.is_none() {
                    app.menu_bar_ui(ui);
                    ui.add_space(6.0);
                }
                if app.mode != Mode::Read && icons::button(ui, "panel-left", BUTTON, look.sidebar, tl!("Side panels")).clicked() {
                    look.sidebar = !look.sidebar;
                }
                if let Some(index) = app.active {
                    ui.add_space(10.0);
                    page_controls(app, index, ui, &t);
                    ui.add_space(10.0);
                    zoom_controls(app, index, ui, &t);
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.spacing_mut().item_spacing.x = 4.0;
                    if search_field(ui, &t).clicked() {
                        app.execute("edit.find");
                    }
                    if app.active.is_none() {
                        return;
                    }
                    ui.add_space(6.0);
                    let open = inspector_open(app, look);
                    if icons::button(ui, "panel-right", BUTTON, open, tl!("Inspector")).clicked() {
                        if open {
                            match look.shows {
                                Shows::Tool => close_tool(app),
                                Shows::Panel => app.choose_right_panel(None),
                            }
                        } else {
                            look.shows = Shows::Panel;
                            app.choose_right_panel(Some(app.last_right));
                        }
                    }
                    if app.mode == Mode::Read {
                        return;
                    }
                    let signing = look.shows == Shows::Tool && app.left == LeftPanel::Tool("fill_sign");
                    if icons::button(ui, "signature", BUTTON, signing, tl!("Fill & Sign")).clicked() {
                        if signing {
                            close_tool(app);
                        } else {
                            open_tool(app, "fill_sign");
                        }
                    }
                    if icons::button(ui, "pen-line", BUTTON, look.markup, tl!("Markup")).clicked() {
                        look.markup = !look.markup;
                        if look.markup && app.hotbar.dock.is_none() {
                            // A row under the toolbar, as a Mac's markup toolbar, unless the
                            // person has placed the bar themselves.
                            let _ = app.hotbar.place("top");
                            app.hotbar.full_side = true;
                        }
                    }
                });
            });
        });
}

/// The toolbar's search field: finds text in the document (⌘F), as on a Mac; Help › Search finds
/// commands.
fn search_field(ui: &mut egui::Ui, t: &Tokens) -> egui::Response {
    let label = tl!("Search");
    let (rect, resp) = ui.allocate_exact_size(vec2(180.0, BUTTON), Sense::click());
    resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::SearchInput, true, label));
    let press = theme::Press::track(ui, &resp);
    ui.painter().rect(rect, 7, press.fill(t.field, t.hover, t.pressed), Stroke::new(1.0, t.border), egui::StrokeKind::Inside);
    icons::paint(ui, Rect::from_center_size(rect.left_center() + vec2(16.0, 0.0), vec2(14.0, 14.0)), "search", 14.0, t.text_muted);
    ui.painter().text(rect.left_center() + vec2(30.0, 0.0), egui::Align2::LEFT_CENTER, label, theme::regular(13.0), t.text_faint);
    let tip = format!("{} ({})", tl!("Find…"), crate::commands::command_shortcut_label(ui.ctx(), "edit.find"));
    theme::hand(resp).on_hover_text(tip)
}

/// Previous and next page around the page field, which takes a page number or label as PdfCraft's
/// rail did (⇧⌘N focuses it), and the page count after it.
fn page_controls(app: &mut PdfCraftApp, index: usize, ui: &mut egui::Ui, t: &Tokens) {
    let Some((_, id)) = app.active_ids() else { return };
    let Some(doc) = app.session.get(id) else { return };
    let labels: Vec<String> = doc.info.pages.iter().map(|p| p.label.clone()).collect();
    let count = labels.len();
    let Some(view) = app.views.get_mut(index) else { return };
    if icons::button(ui, "chevron-up", BUTTON, false, tl!("Previous page")).clicked() {
        view.step_page(false);
    }
    if icons::button(ui, "chevron-down", BUTTON, false, tl!("Next page")).clicked() {
        view.step_page(true);
    }
    let input = view.page_input_id();
    let reselect = std::mem::take(&mut view.page_input_reselect);
    if !ui.memory(|m| m.has_focus(input)) {
        view.page_input = view.current_page_label(labels.get(view.current).map(String::as_str));
    } else if reselect {
        let mut state = egui::TextEdit::load_state(ui.ctx(), input).unwrap_or_default();
        let end = egui::text::CCursor::new(view.page_input.chars().count());
        state.cursor.set_char_range(Some(egui::text::CCursorRange::two(egui::text::CCursor::new(0), end)));
        state.store(ui.ctx(), input);
    }
    let edit = egui::TextEdit::singleline(&mut view.page_input)
        .id(input)
        .align(egui::Align2::CENTER_CENTER)
        .font(theme::regular(13.0))
        .frame(egui::Frame::NONE)
        .margin(vec2(2.0, 4.0));
    let shown = if view.current < count { view.current + 1 } else { count };
    let of = crate::i18n::fmt(tl!("Page {p} of {n}"), &[("p", &shown.to_string()), ("n", &count.to_string())]);
    let field = egui::Frame::NONE
        .fill(t.field)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(egui::CornerRadius::same(5))
        .show(ui, |ui| {
            ui.spacing_mut().interact_size.x = 0.0;
            ui.add_sized([40.0, 22.0], edit)
        })
        .inner
        .on_hover_text(&of)
        .accessible_name(tl!("Current page"));
    if field.lost_focus() {
        if ui.input(|i| i.key_pressed(egui::Key::Enter)) {
            let typed = view.page_input.clone();
            view.go_to_typed(&typed, &labels);
        }
        view.page_input = view.current_page_label(labels.get(view.current).map(String::as_str));
    }
    ui.label(egui::RichText::new(format!("/ {count}")).font(theme::regular(13.0)).color(t.text_muted)).on_hover_text(of);
}

fn zoom_controls(app: &mut PdfCraftApp, index: usize, ui: &mut egui::Ui, t: &Tokens) {
    let Some(view) = app.views.get_mut(index) else { return };
    let tip = crate::commands::key_tip(ui.ctx(), tl!("Zoom out ({key})"), crate::commands::ZOOM_OUT);
    if icons::button(ui, "zoom-out", BUTTON, false, &tip).clicked() {
        view.zoom_step(false);
    }
    let percent = format!("{:.0}%", view.zoom * 100.0);
    ui.add_sized([44.0, BUTTON], egui::Label::new(egui::RichText::new(percent).font(theme::regular(13.0)).color(t.text_muted)))
        .on_hover_text(tl!("Zoom"));
    let tip = crate::commands::key_tip(ui.ctx(), tl!("Zoom in ({key})"), crate::commands::ZOOM_IN);
    if icons::button(ui, "zoom-in", BUTTON, false, &tip).clicked() {
        view.zoom_step(true);
    }
}

/// The source list: the document's panels, then every tool.
fn sidebar(app: &mut PdfCraftApp, look: &mut NativeLook, ui: &mut egui::Ui) {
    let t = Tokens::get(ui.ctx());
    let fill = t.titlebar.lerp_to_gamma(t.panel, 0.4);
    egui::Panel::left("openpdf-sidebar")
        .resizable(true)
        .default_size(SIDEBAR_WIDTH)
        .size_range(180.0..=360.0)
        .frame(egui::Frame::NONE.fill(fill).inner_margin(egui::Margin { left: 8, right: 8, top: 10, bottom: 8 }).stroke(Stroke::new(1.0, t.divider)))
        .show(ui, |ui| {
            egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
                // Clear of the scrollbar, which floats over the right edge.
                ui.set_max_width((ui.available_width() - 10.0).max(0.0));
                ui.spacing_mut().item_spacing.y = 1.0;
                if app.active.is_some() {
                    heading(ui, &t, tl!("Document"));
                    for (panel, icon, label, count) in document_rows(app) {
                        let chosen = look.shows == Shows::Panel && app.right == Some(panel);
                        if row(ui, &t, icon, tl!(label), count, chosen, true).clicked() {
                            look.shows = Shows::Panel;
                            app.choose_right_panel(if chosen { None } else { Some(panel) });
                        }
                    }
                    ui.add_space(10.0);
                }
                heading(ui, &t, tl!("Tools"));
                for g in TOOL_GROUPS {
                    let chosen = look.shows == Shows::Tool && tool_open(app) && app.left == LeftPanel::Tool(g.id);
                    let ready = !matches!(g.availability, Availability::Planned(_));
                    if row(ui, &t, g.icon, tl!(g.label), None, chosen, ready).clicked() {
                        if chosen {
                            close_tool(app);
                        } else {
                            look.shows = Shows::Tool;
                            open_tool(app, g.id);
                        }
                    }
                }
            });
        });
}

/// The document's panels, as PdfCraft's rail lists them, with a count where one says something.
fn document_rows(app: &PdfCraftApp) -> Vec<(RightPanel, &'static str, &'static str, Option<usize>)> {
    let Some((_, id)) = app.active_ids() else { return Vec::new() };
    let Some(doc) = app.session.get(id) else { return Vec::new() };
    let some = |n: usize| (n > 0).then_some(n);
    let mut rows = vec![
        (RightPanel::Pages, "files", "Page thumbnails", some(doc.info.pages.len())),
        (RightPanel::Bookmarks, "bookmark", "Bookmarks", None),
        (RightPanel::Comments, "message-square-text", "Comments", None),
        (RightPanel::Attachments, "paperclip", "Attachments", some(doc.info.attachments.len())),
        (RightPanel::Fields, "text-cursor-input", "Form fields", some(doc.info.fields.len())),
        (RightPanel::Layers, "layers", "Layers", some(doc.info.layers.len())),
        (RightPanel::Signatures, "signature", "Signatures", None),
    ];
    if app.a11y.report.as_ref().is_some_and(|(d, _)| *d == id) {
        rows.push((RightPanel::Accessibility, "accessibility", "Accessibility Checker", None));
    }
    rows.push((RightPanel::Tags, "tag", "Tags", None));
    rows
}

fn heading(ui: &mut egui::Ui, t: &Tokens, text: &str) {
    ui.add_space(2.0);
    ui.horizontal(|ui| {
        ui.add_space(8.0);
        ui.label(egui::RichText::new(text).font(theme::semibold(11.0)).color(t.text_faint));
    });
    ui.add_space(2.0);
}

/// A source-list row: the icon in the accent, the label, a count at the end. Chosen, the row is
/// filled with the accent, as a Mac sidebar's selection.
fn row(ui: &mut egui::Ui, t: &Tokens, icon: &str, label: &str, count: Option<usize>, chosen: bool, ready: bool) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), ROW), Sense::click());
    resp.widget_info(|| egui::WidgetInfo::selected(egui::Role::Button, ready, chosen, label));
    if chosen {
        ui.painter().rect_filled(rect, 6, t.accent);
    } else {
        theme::Press::track(ui, &resp).wash(ui, rect, 6, false);
    }
    let (icon_color, text_color, count_color) = match (chosen, ready) {
        (true, _) => (Color32::WHITE, Color32::WHITE, Color32::WHITE),
        (false, true) => (t.accent, t.text, t.text_muted),
        (false, false) => (t.text_faint, t.text_faint, t.text_faint),
    };
    icons::paint(ui, Rect::from_center_size(rect.left_center() + vec2(18.0, 0.0), vec2(16.0, 16.0)), icon, 16.0, icon_color);
    let mut right = rect.right() - 8.0;
    if let Some(n) = count {
        let galley = ui.painter().layout_no_wrap(n.to_string(), theme::regular(12.0), count_color);
        right -= galley.size().x;
        ui.painter().galley(egui::pos2(right, rect.center().y - galley.size().y / 2.0), galley, count_color);
        right -= 8.0;
    }
    let left = rect.left() + 34.0;
    let mut job = egui::text::LayoutJob::simple_singleline(label.to_owned(), theme::regular(13.0), text_color);
    job.wrap = egui::text::TextWrapping { max_width: (right - left).max(1.0), max_rows: 1, break_anywhere: true, ..Default::default() };
    let galley = ui.fonts_mut(|f| f.layout_job(job));
    ui.painter().galley(egui::pos2(left, rect.center().y - galley.size().y / 2.0), galley, text_color);
    theme::hand(resp)
}

fn inspector(app: &mut PdfCraftApp, look: &mut NativeLook, ui: &mut egui::Ui) {
    if !inspector_open(app, look) {
        return;
    }
    let t = Tokens::get(ui.ctx());
    egui::Panel::right("openpdf-inspector")
        .resizable(true)
        .default_size(INSPECTOR_WIDTH)
        .size_range(260.0..=520.0)
        .frame(egui::Frame::NONE.fill(t.panel))
        .show(ui, |ui| match look.shows {
            Shows::Tool => crate::panels::left_panel(app, ui),
            Shows::Panel => {
                ui.data_mut(|data| data.insert_temp(egui::Id::unique("pdfcraft-inspector-body"), ui.max_rect()));
                crate::panels::right_panel(app, ui);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app() -> (PdfCraftApp, NativeLook) {
        (PdfCraftApp::new(), NativeLook::new(None))
    }

    #[test]
    fn a_tool_chosen_anywhere_shows_in_the_inspector() {
        let (mut app, mut look) = app();
        follow(&mut app, &mut look);
        assert!(!inspector_open(&app, &look));
        // As Home or the palette opens a tool.
        app.select_tool("compress");
        follow(&mut app, &mut look);
        assert_eq!(look.shows, Shows::Tool);
        assert!(inspector_open(&app, &look));
    }

    #[test]
    fn a_tool_panels_close_closes_the_tool_and_keeps_the_sidebar() {
        let (mut app, mut look) = app();
        open_tool(&mut app, "compress");
        follow(&mut app, &mut look);
        // What the panel's Close does.
        app.left_open = false;
        follow(&mut app, &mut look);
        assert!(app.left_open);
        assert_eq!(app.left, LeftPanel::AllTools);
        assert!(look.sidebar);
        assert!(!inspector_open(&app, &look));
    }

    #[test]
    fn signing_opens_with_its_mode_as_the_mode_bar_did() {
        let (mut app, _) = app();
        open_tool(&mut app, "fill_sign");
        assert_eq!((app.mode, app.left), (Mode::Sign, LeftPanel::Tool("fill_sign")));
        open_tool(&mut app, "compress");
        assert_eq!((app.mode, app.left), (Mode::AllTools, LeftPanel::Tool("compress")));
        close_tool(&mut app);
        assert_eq!(app.left, LeftPanel::AllTools);
    }

    #[test]
    fn the_quick_bar_shows_only_with_markup_on_in_this_layout() {
        let (mut app, look) = app();
        assert!(markup_shown(&app), "PdfCraft's own layout keeps its quick bar");
        app.native_look = Some(look);
        assert!(!markup_shown(&app));
        if let Some(look) = app.native_look.as_mut() {
            look.markup = true;
        }
        assert!(markup_shown(&app));
    }

    #[test]
    fn the_persons_accent_replaces_the_theme_blue_in_light_and_dark() {
        let ctx = egui::Context::default();
        let accent = Color32::from_rgb(0x8A, 0x3F, 0xD1);
        for kind in [theme::ThemeKind::Light, theme::ThemeKind::Dark] {
            theme::apply(&ctx, kind);
            tint(&ctx, Some(accent));
            let t = Tokens::get(&ctx);
            assert_eq!((t.kind, t.accent), (kind, accent));
            assert_ne!(t.accent_soft, Tokens::for_kind(kind).accent_soft);
        }
        theme::apply(&ctx, theme::ThemeKind::Light);
        tint(&ctx, None);
        assert_eq!(Tokens::get(&ctx).accent, Tokens::for_kind(theme::ThemeKind::Light).accent);
    }
}
