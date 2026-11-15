//! The window: the workspace rail, the sidebar with the conversations, the open conversation
//! with its composer, the thread beside it and the assistant on the right.
//!
//! Drawing only reads the state and collects what the person did as [`Intent`]s, which are
//! applied once the frame is drawn.

use std::collections::HashMap;

use egui::{
    Align, Align2, Color32, CornerRadius, FontId, Frame, Id, Key, KeyboardShortcut, Layout, Margin, Modifiers, RichText, Sense, Stroke, Ui, vec2,
};
use openbase_desktop::AppPerson;
use openbase_desktop_egui::{Palette, Rail};
use serde_json::{Value, json};

use crate::model::{self, ChannelDetail, ChannelRow, Extras, FileRef, LinkPreview, Message, Piece};
use crate::net::{Load, Reply, answer};
use crate::outbox::{Pending, State};
use crate::style::{self, ACCENT, ACCENT_SOFT, CARD, FAINT, GREEN, HOVER, INK, LINE, MENTION, MUTED, RED, SELECTED, SIDEBAR};
use crate::{Conv, Dialog, OpenTeams, Search, Space, window};

const QUICK: [&str; 4] = ["👍", "✅", "😂", "🎉"];
const MORE: [&str; 8] = ["❤", "👀", "🙏", "🔥", "😮", "😢", "👏", "💯"];
/// Messages of one author this close together share one header.
const GROUP_SECONDS: i64 = 5 * 60;
/// The message whose toolbar has a menu open: last frame's, and this frame's as it is drawn.
/// The toolbar stays while its menu is open, also when the pointer has left the message.
const TOOLS_OPEN: &str = "teams-tools-open";
const TOOLS_NOW: &str = "teams-tools-open-now";

pub(crate) enum Intent {
    Open(String),
    OpenThread(String),
    CloseThread,
    Send { thread: bool },
    Retry(String),
    Discard(String),
    Older { thread: bool },
    Newer { thread: bool },
    Newest { thread: bool },
    Typed { thread: bool },
    OpenEcho(String),
    Quote { thread: bool, text: String },
    Search,
    Reveal(Box<Message>),
    Act(&'static str, Value),
    Dialog(Dialog),
    CloseDialog,
    CreateChannel,
    OpenDirect,
    SearchPeople(String),
    Browse(String),
    Meeting(Value),
    PlanMeeting,
    OpenFile(FileRef),
    Assistant,
    Copy(String),
    Edit { thread: bool, edit: Option<(String, String)> },
}

impl OpenTeams {
    pub(crate) fn draw(&mut self, ui: &mut Ui) {
        let p = style::palette();
        let mut intents = Vec::new();
        ui.data_mut(|d| match d.get_temp::<String>(Id::unique(TOOLS_NOW)) {
            Some(id) => {
                d.remove::<String>(Id::unique(TOOLS_NOW));
                d.insert_temp(Id::unique(TOOLS_OPEN), id);
            }
            None => d.remove::<String>(Id::unique(TOOLS_OPEN)),
        });
        let unread = self.spaces.iter().filter_map(|(t, s)| s.sidebar.as_ref().map(|b| (t.clone(), b.attention()))).collect();
        self.account.workspace_rail(ui, &p, Rail { top: 0.0, shortcuts: true, unread, drag: false });

        let signed_in = self.account.signed_in();
        let tenant = self.account.tenant().map(str::to_string);
        let workspace = tenant.as_deref().map(|t| self.account.workspace_name(t)).unwrap_or_default();
        if !signed_in {
            self.welcome(ui, &p);
            return;
        }
        if !tenant.as_ref().is_some_and(|t| self.spaces.contains_key(t)) {
            egui::CentralPanel::default().show(ui, |ui| ui.centered_and_justified(|ui| ui.spinner()));
            return;
        }
        let find = ui.input_mut(|i| [Key::K, Key::F].into_iter().any(|k| i.consume_shortcut(&KeyboardShortcut::new(Modifiers::COMMAND, k))));
        let searching = tenant.as_ref().and_then(|t| self.spaces.get(t)).is_some_and(|s| matches!(s.dialog, Some(Dialog::Search(_))));
        if find && !searching {
            intents.push(Intent::Dialog(search_dialog()));
        }

        egui::Panel::left("teams-sidebar")
            .resizable(true)
            .default_size(260.0)
            .min_size(200.0)
            .max_size(420.0)
            .show_separator_line(false)
            .frame(Frame::NONE.fill(SIDEBAR).stroke(Stroke::new(1.0, LINE)))
            .show(ui, |ui| {
                egui::Panel::bottom("teams-person").show_separator_line(false).frame(Frame::NONE.inner_margin(Margin::symmetric(12, 10))).show(ui, |ui| {
                    ui.horizontal(|ui| {
                        if self.account.person_menu(ui, &p) {
                            self.spaces.clear();
                            self.assist.reset();
                        }
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| self.updates.button(ui, &p));
                    });
                });
                if let Some(space) = tenant.as_ref().and_then(|t| self.spaces.get_mut(t)) {
                    sidebar(ui, space, &workspace, &mut intents);
                }
            });
        let Some(space) = tenant.as_ref().and_then(|t| self.spaces.get_mut(t)) else { return };

        if self.assist.open {
            let w = window::TeamsWindow::new(space, std::sync::Arc::clone(&self.commands), self.assist.consent());
            self.assist.panel(ui, &p, move || Box::new(w));
        }
        if space.thread.is_some() {
            egui::Panel::right("teams-thread")
                .resizable(true)
                .default_size(400.0)
                .min_size(300.0)
                .max_size(640.0)
                .show_separator_line(false)
                .frame(Frame::NONE.fill(CARD).stroke(Stroke::new(1.0, LINE)))
                .show(ui, |ui| thread_pane(ui, space, &mut intents));
        }
        egui::CentralPanel::default().frame(Frame::NONE.fill(CARD)).show(ui, |ui| {
            if space.not_installed {
                notice(ui, "OpenTeams ist in diesem Workspace nicht installiert.", "Eine Admin-Person kann es im App Store des Workspace installieren.");
            } else if let Some(e) = space.error.clone().filter(|_| space.sidebar.is_none()) {
                notice(ui, "OpenTeams ist gerade nicht erreichbar.", &e);
            } else if space.main.is_some() {
                channel_pane(ui, space, self.assist.open, &mut intents);
            } else if space.sidebar.is_some() {
                notice(ui, "Noch keine Unterhaltung.", "Leg links einen Kanal an oder schreib jemandem direkt.");
            } else {
                ui.centered_and_justified(|ui| ui.spinner());
            }
        });
        dialog(ui.ctx(), space, &mut intents);
        if let Some((text, _)) = &self.toast {
            egui::Area::new(Id::unique("teams-toast")).anchor(Align2::CENTER_BOTTOM, vec2(0.0, -24.0)).order(egui::Order::Tooltip).show(ui.ctx(), |ui| {
                Frame::NONE.fill(INK).corner_radius(10).inner_margin(Margin::symmetric(14, 10)).show(ui, |ui| ui.label(RichText::new(text).color(Color32::WHITE)));
            });
        }
        self.apply(ui.ctx(), intents);
    }

    fn welcome(&mut self, ui: &mut Ui, p: &Palette) {
        egui::CentralPanel::default().frame(Frame::NONE.fill(CARD)).show(ui, |ui| {
            ui.vertical_centered(|ui| {
                ui.add_space((ui.available_height() / 2.0 - 90.0).max(24.0));
                ui.label(RichText::new(crate::NAME).font(FontId::new(26.0, style::semibold())));
                ui.add_space(6.0);
                ui.label(RichText::new("Kanäle, Direktnachrichten und Threads deines Workspace.").color(MUTED));
                ui.add_space(18.0);
                self.account.sign_in_button(ui, p);
            });
        });
    }

    fn apply(&mut self, ctx: &egui::Context, intents: Vec<Intent>) {
        let now = ctx.input(|i| i.time);
        let net = self.net.clone();
        for intent in intents {
            match intent {
                Intent::Open(id) => self.open_channel(&id),
                Intent::OpenThread(id) => self.open_thread(&id),
                Intent::Assistant => self.assist.open = !self.assist.open,
                Intent::Copy(text) => ctx.copy_text(text),
                Intent::Act(name, input) => self.act(name, input),
                Intent::Meeting(input) => {
                    if self.space().is_some() {
                        self.say(ctx, "Die Besprechung wird angelegt …");
                    }
                    if let Some(space) = self.space() {
                        net_meeting(&net, space, input);
                    }
                }
                Intent::OpenFile(file) => {
                    if let Some(space) = self.space() {
                        let tenant = space.tenant.clone();
                        net.run(&space.client, move |c| Reply::FileOpened(answer(c.file(&file.id)).and_then(|bytes| open_file(&tenant, &file, &bytes))));
                    }
                }
                Intent::Quote { thread, text } => {
                    if let Some(c) = self.space_mut().and_then(|s| s.conv_of(thread)) {
                        quote_into(ctx, c, thread, &text);
                    }
                }
                other => {
                    let Some(space) = self.space_mut() else { continue };
                    space_intent(space, &net, other, now);
                }
            }
        }
    }
}

fn net_meeting(net: &crate::net::Net, space: &Space, mut input: Value) {
    let Some(channel) = space.open.clone() else { return };
    input["channel"] = json!(channel);
    net.run(&space.client, move |c| Reply::Meeting(answer(c.action("startMeeting", &input, None).and_then(crate::parse))));
}

fn space_intent(space: &mut Space, net: &crate::net::Net, intent: Intent, now: f64) {
    match intent {
        Intent::CloseThread => space.close_thread(net),
        Intent::Send { thread } => space.send(net, thread, now),
        Intent::Retry(key) => space.retry(&key, now),
        Intent::Discard(key) => space.discard(&key),
        Intent::Typed { thread } => space.typed(now, thread),
        Intent::Older { thread } | Intent::Newer { thread } | Intent::Newest { thread } => {
            let load = match intent {
                Intent::Older { .. } => Load::Older,
                Intent::Newer { .. } => Load::Newer,
                _ => Load::Newest,
            };
            if let Some(key) = space.conv_of(thread).map(|c| c.key.clone()) {
                space.load(net, &key, load);
            }
        }
        Intent::OpenEcho(reply) => space.open_echo(net, &reply),
        Intent::Search => space.search(net),
        Intent::Reveal(hit) => {
            space.dialog = None;
            space.reveal(net, &hit);
        }
        Intent::Edit { thread, edit } => {
            if let Some(c) = space.conv_of(thread) {
                c.editing = edit;
            }
        }
        Intent::Dialog(d) => {
            if let Dialog::Browse { .. } = d {
                browse(space, net, String::new());
            }
            space.dialog = Some(d);
        }
        Intent::CloseDialog => space.dialog = None,
        Intent::Browse(query) => browse(space, net, query),
        Intent::SearchPeople(query) => {
            if let Some(Dialog::NewDirect { searched, .. }) = &mut space.dialog {
                *searched = query.clone();
            }
            if query.is_empty() {
                return;
            }
            net.run(&space.client, move |c| Reply::Found(query.clone(), c.people(&[], Some(&query), 20).unwrap_or_default()));
        }
        Intent::CreateChannel => {
            if let Some(Dialog::NewChannel { name, topic, public, busy, error }) = &mut space.dialog {
                let name = model::channel_name(name);
                if name.is_empty() {
                    *error = Some("Ein Kanal braucht einen Namen.".into());
                    return;
                }
                *busy = true;
                *error = None;
                let input = json!({ "name": name, "topic": topic.trim(), "public": *public });
                net.run(&space.client, move |c| {
                    let got = c.action("createChannel", &input, None).map(|v| v.get("id").and_then(Value::as_str).unwrap_or_default().to_string());
                    Reply::Opened(answer(got))
                });
            }
        }
        Intent::OpenDirect => {
            if let Some(Dialog::NewDirect { chosen, busy, error, .. }) = &mut space.dialog {
                if chosen.is_empty() {
                    *error = Some("Wähle mindestens eine Person.".into());
                    return;
                }
                *busy = true;
                let input = json!({ "people": chosen.iter().map(|p| p.id.clone()).collect::<Vec<_>>() });
                net.run(&space.client, move |c| {
                    let got = c.action("openDirect", &input, None).map(|v| v.get("id").and_then(Value::as_str).unwrap_or_default().to_string());
                    Reply::Opened(answer(got))
                });
            }
        }
        Intent::PlanMeeting => {
            if let Some(Dialog::Plan { title, date, time, minutes, error }) = &mut space.dialog {
                match planned(date, time, minutes) {
                    Ok((start, end)) => {
                        let input = json!({ "title": title.trim(), "start": start, "end": end });
                        space.dialog = None;
                        net_meeting(net, space, input);
                    }
                    Err(e) => *error = Some(e),
                }
            }
        }
        Intent::Open(_) | Intent::OpenThread(_) | Intent::Assistant | Intent::Copy(_) | Intent::Act(..) | Intent::Meeting(_) | Intent::OpenFile(_) | Intent::Quote { .. } => {}
    }
}

fn browse(space: &Space, net: &crate::net::Net, query: String) {
    net.run(&space.client, move |c| {
        let got = c.action("browse", &json!({ "query": query }), None).and_then(|v| crate::parse(v.get("items").cloned().unwrap_or(json!([]))));
        Reply::Browse(answer(got))
    });
}

/// A planned meeting's start and end as the server takes them, from what the person typed.
fn planned(date: &str, time: &str, minutes: &str) -> Result<(String, String), String> {
    let at: jiff::civil::DateTime = format!("{}T{}", date.trim(), time.trim()).parse().map_err(|_| "Datum als JJJJ-MM-TT und Uhrzeit als HH:MM angeben.".to_string())?;
    let minutes: i64 = minutes.trim().parse().ok().filter(|m| (5..=24 * 60).contains(m)).ok_or("Die Dauer in Minuten angeben (5 bis 1440).")?;
    let start = at.to_zoned(jiff::tz::TimeZone::system()).map_err(|e| e.to_string())?;
    let end = start.checked_add(jiff::Span::new().minutes(minutes)).map_err(|e| e.to_string())?;
    Ok((start.timestamp().to_string(), end.timestamp().to_string()))
}

fn open_file(tenant: &str, file: &FileRef, bytes: &[u8]) -> Result<(), String> {
    let dir = dirs_cache().join("openteams").join(tenant.chars().filter(char::is_ascii_alphanumeric).take(16).collect::<String>()).join(&file.id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(openbase_desktop::safe_file_name(&file.name));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    open::that_detached(&path).map_err(|e| e.to_string())
}

fn dirs_cache() -> std::path::PathBuf {
    std::env::var_os("XDG_CACHE_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from))
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(if cfg!(target_os = "macos") { "Library/Caches" } else { ".cache" })))
        .unwrap_or_else(std::env::temp_dir)
}

fn composer_id(thread: bool, channel: &str) -> Id {
    Id::unique(("teams-compose", thread, channel))
}

/// Puts a quoted message into the composer where its cursor is, on a line of its own, and
/// leaves the cursor after it.
fn quote_into(ctx: &egui::Context, conv: &mut Conv, thread: bool, quote: &str) {
    let id = composer_id(thread, &conv.key.channel);
    let mut state = egui::TextEdit::load_state(ctx, id).unwrap_or_default();
    let count = conv.composer.chars().count();
    let at = state.cursor.char_range().map_or(count, |r| r.primary.index.0.min(count));
    let after_text = conv.composer.chars().nth(at.wrapping_sub(1)).filter(|_| at > 0).is_some_and(|c| c != '\n');
    let text = if after_text { format!("\n{quote}") } else { quote.to_string() };
    let end = model::insert_at(&mut conv.composer, at, &text);
    state.cursor.set_char_range(Some(egui::text::CCursorRange::one(egui::text::CCursor::new(end))));
    state.store(ctx, id);
    ctx.memory_mut(|m| m.request_focus(id));
}

fn search_dialog() -> Dialog {
    Dialog::Search(Box::default())
}

fn notice(ui: &mut Ui, title: &str, text: &str) {
    ui.vertical_centered(|ui| {
        ui.add_space((ui.available_height() / 2.0 - 40.0).max(24.0));
        ui.label(RichText::new(title).font(FontId::new(16.0, style::semibold())));
        ui.add_space(4.0);
        ui.label(RichText::new(text).color(MUTED));
    });
}

/* ---------- Sidebar ---------- */

fn sidebar(ui: &mut Ui, space: &mut Space, workspace: &str, intents: &mut Vec<Intent>) {
    Frame::NONE.inner_margin(Margin { left: 14, right: 10, top: 14, bottom: 6 }).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(RichText::new(workspace).font(FontId::new(15.5, style::semibold())));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.small_button("✏").on_hover_text("Neue Direktnachricht").clicked() {
                    intents.push(Intent::Dialog(new_direct()));
                }
                if ui.small_button("🔍").on_hover_text("Nachrichten suchen").clicked() {
                    intents.push(Intent::Dialog(search_dialog()));
                }
            });
        });
    });
    let Some(bar) = space.sidebar.clone() else {
        ui.add_space(20.0);
        ui.vertical_centered(|ui| ui.spinner());
        return;
    };
    let open = space.open.clone();
    egui::ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
        ui.add_space(4.0);
        if !bar.starred.is_empty() {
            section(ui, "Mit Stern", None, intents);
            for r in &bar.starred {
                row(ui, space, r, open.as_deref(), intents);
            }
            ui.add_space(8.0);
        }
        section(ui, "Kanäle", Some(("Kanal anlegen", Intent::Dialog(Dialog::NewChannel { name: String::new(), topic: String::new(), public: true, busy: false, error: None }))), intents);
        for r in &bar.channels {
            row(ui, space, r, open.as_deref(), intents);
        }
        if quiet_link(ui, "Kanäle durchsuchen").clicked() {
            intents.push(Intent::Dialog(Dialog::Browse { rows: None, filter: String::new(), error: None }));
        }
        ui.add_space(8.0);
        section(ui, "Direktnachrichten", Some(("Neue Direktnachricht", Intent::Dialog(new_direct()))), intents);
        for r in &bar.direct {
            row(ui, space, r, open.as_deref(), intents);
        }
        ui.add_space(12.0);
    });
}

fn new_direct() -> Dialog {
    Dialog::NewDirect { query: String::new(), searched: String::new(), found: Vec::new(), chosen: Vec::new(), busy: false, error: None }
}

fn section(ui: &mut Ui, title: &str, add: Option<(&str, Intent)>, intents: &mut Vec<Intent>) {
    ui.horizontal(|ui| {
        ui.add_space(14.0);
        ui.label(RichText::new(title).size(12.0).color(MUTED).family(style::medium()));
        if let Some((hint, intent)) = add {
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.add_space(8.0);
                if ui.small_button("+").on_hover_text(hint).clicked() {
                    intents.push(intent);
                }
            });
        }
    });
}

fn quiet_link(ui: &mut Ui, text: &str) -> egui::Response {
    ui.horizontal(|ui| {
        ui.add_space(14.0);
        ui.add(egui::Label::new(RichText::new(text).size(13.0).color(MUTED)).sense(Sense::click())).on_hover_cursor(egui::CursorIcon::PointingHand)
    })
    .inner
}

pub(crate) fn title_of(space: &Space, r: &ChannelRow) -> String {
    if r.is_direct() {
        if r.people.is_empty() { "Du".into() } else { r.people.iter().map(|p| space.name_of(p)).collect::<Vec<_>>().join(", ") }
    } else {
        format!("#{}", r.name)
    }
}

fn row(ui: &mut Ui, space: &Space, r: &ChannelRow, open: Option<&str>, intents: &mut Vec<Intent>) {
    let (rect, response) = ui.allocate_exact_size(vec2(ui.available_width(), 28.0), Sense::click());
    let on = open == Some(r.id.as_str());
    let rect = rect.shrink2(vec2(8.0, 1.0));
    if on || response.hovered() {
        ui.painter().rect_filled(rect, CornerRadius::same(7), if on { SELECTED } else { HOVER });
    }
    let strong = r.unread > 0 && !r.muted;
    let colour = if r.muted { FAINT } else if strong || on { INK } else { MUTED };
    let mut x = rect.left() + 10.0;
    let mid = rect.center().y;
    if r.is_direct() {
        let online = r.people.first().and_then(|p| space.people.get(p)).and_then(|p| p.availability.as_deref()) == Some("online");
        ui.painter().circle(egui::pos2(x + 4.0, mid), 4.0, if online { GREEN } else { CARD }, Stroke::new(1.5, if online { GREEN } else { FAINT }));
        x += 14.0;
    } else {
        let mark = if r.public { "#" } else { "🔒" };
        ui.painter().text(egui::pos2(x, mid), Align2::LEFT_CENTER, mark, FontId::proportional(13.0), colour);
        x += 14.0;
    }
    let label = if r.is_direct() { title_of(space, r) } else { r.name.clone() };
    let family = if strong { style::semibold() } else { egui::FontFamily::Proportional };
    let badge = if r.muted { 0 } else if r.is_direct() { r.unread } else { r.mentions };
    let right = if badge > 0 { rect.right() - 34.0 } else { rect.right() - 8.0 };
    let galley = ui.painter().layout(label, FontId::new(13.5, family), colour, right - x);
    let row_y = mid - galley.size().y / 2.0;
    ui.painter().with_clip_rect(rect).galley(egui::pos2(x, row_y), galley, colour);
    if badge > 0 {
        let pill = egui::Rect::from_center_size(egui::pos2(rect.right() - 18.0, mid), vec2(if badge > 9 { 26.0 } else { 20.0 }, 18.0));
        ui.painter().rect_filled(pill, CornerRadius::same(9), RED);
        ui.painter().text(pill.center(), Align2::CENTER_CENTER, if badge > 99 { "99+".into() } else { badge.to_string() }, FontId::new(11.0, style::semibold()), Color32::WHITE);
    }
    if response.clicked() {
        intents.push(Intent::Open(r.id.clone()));
    }
    response.context_menu(|ui| settings_menu(ui, r, intents));
}

fn settings_menu(ui: &mut Ui, r: &ChannelRow, intents: &mut Vec<Intent>) {
    let id = r.id.clone();
    if ui.button(if r.starred { "Stern entfernen" } else { "Mit Stern markieren" }).clicked() {
        intents.push(Intent::Act("settings", json!({ "channel": id, "starred": !r.starred })));
        ui.close();
    }
    if ui.button(if r.muted { "Stummschaltung aufheben" } else { "Stummschalten" }).clicked() {
        intents.push(Intent::Act("settings", json!({ "channel": id, "muted": !r.muted })));
        ui.close();
    }
    ui.menu_button("Benachrichtigungen", |ui| {
        for (value, label) in [("all", "Alle Nachrichten"), ("mentions", "Nur Erwähnungen"), ("nothing", "Keine")] {
            if ui.radio(r.notify == value, label).clicked() {
                intents.push(Intent::Act("settings", json!({ "channel": id, "notify": value })));
                ui.close();
            }
        }
    });
}

/* ---------- Conversation ---------- */

fn channel_pane(ui: &mut Ui, space: &mut Space, assistant: bool, intents: &mut Vec<Intent>) {
    let detail = space.detail.clone();
    let row = space.open.as_deref().and_then(|id| space.sidebar.as_ref().and_then(|s| s.row(id)).cloned()).or_else(|| detail.as_ref().map(|d| d.row.clone()));
    egui::Panel::top("teams-head").show_separator_line(false).frame(Frame::NONE.fill(CARD).inner_margin(Margin::symmetric(18, 10)).stroke(Stroke::new(1.0, LINE))).show(ui, |ui| {
        ui.horizontal(|ui| {
            let title = row.as_ref().map(|r| title_of(space, r)).unwrap_or_default();
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 1.0;
                ui.label(RichText::new(title).font(FontId::new(16.0, style::semibold())));
                if let Some(topic) = row.as_ref().map(|r| r.topic.clone()).filter(|t| !t.is_empty()) {
                    ui.add(egui::Label::new(RichText::new(topic).size(12.5).color(MUTED)).truncate());
                }
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.selectable_label(assistant, "✨ Assistent").clicked() {
                    intents.push(Intent::Assistant);
                }
                let find = KeyboardShortcut::new(Modifiers::COMMAND, Key::K);
                if ui.button("🔍").on_hover_text(format!("Nachrichten suchen ({})", ui.ctx().format_shortcut(&find))).clicked() {
                    intents.push(Intent::Dialog(search_dialog()));
                }
                if let Some(r) = &row {
                    if ui.button(if r.starred { "★" } else { "☆" }).on_hover_text(if r.starred { "Stern entfernen" } else { "Mit Stern markieren" }).clicked() {
                        intents.push(Intent::Act("settings", json!({ "channel": r.id, "starred": !r.starred })));
                    }
                    ui.menu_button("⋯", |ui| settings_menu(ui, r, intents));
                }
                if let Some(d) = &detail {
                    if d.member && !d.row.archived {
                        ui.menu_button("📹 Besprechung", |ui| {
                            if ui.button("Jetzt starten").clicked() {
                                intents.push(Intent::Meeting(json!({})));
                                ui.close();
                            }
                            if ui.button("Planen …").clicked() {
                                let today = jiff::Zoned::now().date().to_string();
                                intents.push(Intent::Dialog(Dialog::Plan { title: String::new(), date: today, time: "10:00".into(), minutes: "30".into(), error: None }));
                                ui.close();
                            }
                        });
                    }
                    if ui.button(format!("👥 {}", d.members.len())).on_hover_text("Mitglieder und Einstellungen").clicked() {
                        intents.push(Intent::Dialog(Dialog::Details));
                    }
                }
            });
        });
    });
    if let Some(url) = space.meeting.clone() {
        banner(ui, "Deine Besprechung ist bereit.", Some(("Teilnehmen", Intent::OpenFile(FileRef::default()))), intents, Some(url), &mut space.meeting);
    }
    if let Some(d) = &detail {
        if d.row.archived {
            banner(ui, "Dieser Kanal ist archiviert: zum Lesen und Suchen, keine neuen Nachrichten.", None, intents, None, &mut None);
        } else if !d.member && d.row.public {
            banner(ui, "Du bist kein Mitglied dieses Kanals.", Some(("Beitreten", Intent::Act("joinChannel", json!({ "id": d.row.id })))), intents, None, &mut None);
        }
    }
    let writable = detail.as_ref().is_none_or(|d| !d.row.archived);
    let placeholder = row.as_ref().map(|r| format!("Nachricht an {}", title_of(space, r))).unwrap_or_default();
    conversation(ui, space, false, writable, &placeholder, intents);
}

/// A line above the conversation. With `url`, the button opens it and the cross clears `shown`.
fn banner(ui: &mut Ui, text: &str, button: Option<(&str, Intent)>, intents: &mut Vec<Intent>, url: Option<String>, shown: &mut Option<String>) {
    egui::Panel::top(Id::unique(("teams-banner", text))).show_separator_line(false).frame(Frame::NONE.fill(ACCENT_SOFT).inner_margin(Margin::symmetric(18, 8))).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(RichText::new(text).color(INK));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if url.is_some() && ui.small_button("✕").clicked() {
                    *shown = None;
                }
                if let Some((label, intent)) = button {
                    if let Some(url) = &url {
                        if ui.button(label).clicked() && open::that_detached(url).is_err() {
                            ui.ctx().copy_text(url.clone());
                        }
                    } else if ui.button(label).clicked() {
                        intents.push(intent);
                    }
                }
            });
        });
    });
}

fn thread_pane(ui: &mut Ui, space: &mut Space, intents: &mut Vec<Intent>) {
    egui::Panel::top("teams-thread-head").show_separator_line(false).frame(Frame::NONE.inner_margin(Margin::symmetric(16, 12)).stroke(Stroke::new(1.0, LINE))).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(RichText::new("Thread").font(FontId::new(15.0, style::semibold())));
            if let Some(r) = space.open.as_deref().and_then(|id| space.sidebar.as_ref().and_then(|s| s.row(id))) {
                ui.label(RichText::new(title_of(space, r)).color(MUTED));
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.small_button("✕").on_hover_text("Thread schließen").clicked() {
                    intents.push(Intent::CloseThread);
                }
            });
        });
    });
    let writable = space.detail.as_ref().is_none_or(|d| !d.row.archived);
    conversation(ui, space, true, writable, "Antworten …", intents);
}

struct Look<'a> {
    me: &'a str,
    people: &'a HashMap<String, AppPerson>,
    detail: Option<&'a ChannelDetail>,
    in_thread: bool,
}

impl Look<'_> {
    fn name(&self, person: &str) -> String {
        self.people.get(person).map(|p| p.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "…".into())
    }

    /// Who a message shows as its sender: the integration that posted it, or its author.
    fn author(&self, m: &Message) -> String {
        m.bot().map_or_else(|| self.name(&m.author), str::to_string)
    }
}

fn app_tag(ui: &mut Ui) -> egui::Response {
    Frame::NONE
        .fill(HOVER)
        .corner_radius(4)
        .inner_margin(Margin::symmetric(5, 1))
        .show(ui, |ui| ui.label(RichText::new("App").size(10.5).family(style::medium()).color(MUTED)))
        .response
}

/// The previews the server made of a message's web addresses, as small cards.
fn links(ui: &mut Ui, links: &[LinkPreview]) {
    for l in links.iter().filter(|l| l.url.starts_with("https://") || l.url.starts_with("http://")) {
        Frame::NONE.stroke(Stroke::new(1.0, LINE)).corner_radius(8).inner_margin(Margin { left: 10, right: 10, top: 6, bottom: 7 }).show(ui, |ui| {
            ui.set_max_width(ui.available_width().min(520.0));
            ui.spacing_mut().item_spacing.y = 2.0;
            if let Some(site) = l.site.as_deref().filter(|s| !s.trim().is_empty()) {
                ui.add(egui::Label::new(RichText::new(site).size(11.5).color(MUTED)).truncate());
            }
            let title = if l.title.trim().is_empty() { l.url.as_str() } else { l.title.as_str() };
            ui.add(egui::Hyperlink::from_label_and_url(RichText::new(title).family(style::semibold()), &l.url)).on_hover_text(&l.url);
            if let Some(description) = l.description.as_deref().filter(|d| !d.trim().is_empty()) {
                let mut job = egui::text::LayoutJob::simple(description.trim().to_string(), FontId::proportional(12.5), MUTED, ui.available_width());
                job.wrap.max_rows = 2;
                job.wrap.overflow_character = Some('…');
                ui.label(job);
            }
        });
    }
}

/// Where each drawn message starts and ends in the scrolled content.
type Tops = Vec<(String, f32, f32)>;

fn conversation(ui: &mut Ui, space: &mut Space, thread: bool, writable: bool, placeholder: &str, intents: &mut Vec<Intent>) {
    let Space { main, thread: thread_conv, people, detail, me, outbox, .. } = space;
    let Some(conv) = (if thread { thread_conv.as_mut() } else { main.as_mut() }) else { return };
    let look = Look { me: me.as_deref().unwrap_or_default(), people, detail: detail.as_ref(), in_thread: thread };
    let pending: Vec<Pending> = outbox.iter().filter(|p| p.conv == conv.key).cloned().collect();

    egui::Panel::bottom(Id::unique(("teams-composer", thread))).show_separator_line(false).frame(Frame::NONE.inner_margin(Margin { left: 16, right: 16, top: 4, bottom: 14 })).show(ui, |ui| {
        typing_line(ui, conv, &look);
        if writable && look.detail.is_none_or(|d| d.member || d.row.public) {
            composer(ui, conv, &look, thread, placeholder, intents);
        }
    });
    egui::CentralPanel::default().frame(Frame::NONE).show(ui, |ui| {
        let jump = std::mem::take(&mut conv.jump_to_bottom);
        let restore = conv.scroll_to.take();
        let mut area = egui::ScrollArea::vertical().id_salt(("teams-messages", thread)).stick_to_bottom(!conv.has_after && restore.is_none()).auto_shrink(false);
        if let Some(y) = restore {
            area = area.vertical_scroll_offset(y);
        }
        let mut tops = Tops::new();
        let out = area.show(ui, |ui| {
            let origin = ui.max_rect().top();
            ui.add_space(10.0);
            if conv.has_before {
                ui.vertical_centered(|ui| {
                    if conv.loading_older {
                        ui.spinner();
                    } else if ui.button("Ältere Nachrichten laden").clicked() {
                        intents.push(Intent::Older { thread });
                    }
                });
            } else if conv.loaded && !thread {
                ui.add_space(12.0);
                ui.label(RichText::new("Hier beginnt die Unterhaltung.").color(MUTED));
                ui.add_space(8.0);
            }
            if let Some(e) = &conv.error {
                ui.colored_label(RED, e);
            }
            if !conv.loaded {
                ui.vertical_centered(|ui| ui.spinner());
            }
            if thread && let Some(root) = conv.root.clone() {
                message(ui, conv, &root, &look, false, thread, intents);
                let n = conv.messages.len();
                ui.horizontal(|ui| {
                    ui.add_space(16.0);
                    ui.label(RichText::new(if n == 1 { "1 Antwort".into() } else { format!("{n} Antworten") }).size(12.0).color(MUTED));
                });
                ui.separator();
            }
            messages(ui, conv, &look, thread, origin, &mut tops, intents);
            if conv.has_after {
                ui.vertical_centered(|ui| {
                    if conv.loading_newer {
                        ui.spinner();
                    } else if ui.button("Neuere Nachrichten laden").clicked() {
                        intents.push(Intent::Newer { thread });
                    }
                });
            } else {
                for p in &pending {
                    pending_row(ui, p, &look, intents);
                }
            }
            ui.add_space(8.0);
            if jump {
                ui.scroll_to_cursor(Some(Align::BOTTOM));
            }
        });
        let offset = out.state.clamped_offset().y;
        let height = out.inner_rect.height();
        conv.at_bottom = offset + height >= out.content_size.y - 40.0;
        keep_place(ui.ctx(), conv, &tops, offset);
        let settled = conv.loaded && !jump && conv.scroll_to.is_none() && conv.focus.is_none();
        if settled && conv.has_before && !conv.loading_older && offset < 120.0 {
            intents.push(Intent::Older { thread });
        }
        if settled && conv.has_after && !conv.loading_newer && conv.at_bottom {
            intents.push(Intent::Newer { thread });
        }
        if conv.has_after {
            let rect = out.inner_rect;
            egui::Area::new(Id::unique(("teams-newest", thread))).fixed_pos(egui::pos2(rect.center().x - 90.0, rect.bottom() - 46.0)).order(egui::Order::Foreground).show(ui.ctx(), |ui| {
                let button = egui::Button::new(RichText::new("↓ Zu den neuesten Nachrichten").color(Color32::WHITE)).fill(ACCENT).corner_radius(16);
                if ui.add(button).clicked() {
                    intents.push(Intent::Newest { thread });
                }
            });
        }
    });
}

/// Keeps the message the person reads where it was when messages above it came or went, by
/// scrolling the same distance in a discarded pass of the frame; otherwise notes which message
/// that is.
fn keep_place(ctx: &egui::Context, conv: &mut Conv, tops: &Tops, offset: f32) {
    if std::mem::take(&mut conv.hold) {
        if let Some((id, delta)) = &conv.anchor
            && let Some((_, top, _)) = tops.iter().find(|(m, _, _)| m == id)
        {
            let y = (top - delta).max(0.0);
            if (y - offset).abs() > 0.5 {
                conv.scroll_to = Some(y);
                ctx.request_discard("keep the place in the conversation");
            }
        }
        return;
    }
    conv.anchor = tops.iter().find(|(_, _, bottom)| *bottom > offset).map(|(id, top, _)| (id.clone(), top - offset));
}

fn messages(ui: &mut Ui, conv: &mut Conv, look: &Look, thread: bool, origin: f32, tops: &mut Tops, intents: &mut Vec<Intent>) {
    let first_unread = conv.unread_after.clone().flatten().and_then(|last| {
        let at = conv.messages.iter().position(|m| m.id == last)?;
        conv.messages[at + 1..].iter().find(|m| m.author != look.me && m.kind != "system").map(|m| m.id.clone())
    });
    let list = conv.messages.clone();
    let mut previous: Option<&Message> = None;
    for m in &list {
        let day = day_of(&m.created_at);
        if previous.is_none_or(|p| day_of(&p.created_at) != day) {
            divider(ui, &day_label(&m.created_at), MUTED);
        }
        let unread_here = first_unread.as_deref() == Some(m.id.as_str());
        if unread_here {
            divider(ui, "Neu", RED);
        }
        let compact = !unread_here
            && previous.is_some_and(|p| {
                p.author == m.author
                    && p.bot() == m.bot()
                    && p.kind == "message"
                    && m.kind == "message"
                    && !p.deleted()
                    && p.echo.is_none()
                    && m.echo.is_none()
                    && seconds_between(&p.created_at, &m.created_at).is_some_and(|s| s < GROUP_SECONDS)
            });
        let top = ui.cursor().top() - origin;
        message(ui, conv, m, look, compact, thread, intents);
        tops.push((m.id.clone(), top, ui.cursor().top() - origin));
        previous = Some(m);
    }
}

fn divider(ui: &mut Ui, text: &str, colour: Color32) {
    ui.add_space(6.0);
    ui.horizontal(|ui| {
        let w = ui.available_width();
        let galley = ui.painter().layout_no_wrap(text.to_string(), FontId::new(11.5, style::medium()), colour);
        let (rect, _) = ui.allocate_exact_size(vec2(w, 18.0), Sense::hover());
        let y = rect.center().y;
        let mid = rect.center().x;
        let half = galley.size().x / 2.0 + 10.0;
        ui.painter().hline(rect.left() + 16.0..=mid - half, y, Stroke::new(1.0, if colour == RED { RED } else { LINE }));
        ui.painter().hline(mid + half..=rect.right() - 16.0, y, Stroke::new(1.0, if colour == RED { RED } else { LINE }));
        ui.painter().galley(egui::pos2(mid - galley.size().x / 2.0, y - galley.size().y / 2.0), galley, colour);
    });
    ui.add_space(4.0);
}

fn avatar(ui: &mut Ui, person: &str, name: &str, size: f32) {
    let (rect, _) = ui.allocate_exact_size(vec2(size, size), Sense::hover());
    ui.painter().rect_filled(rect, CornerRadius::same((size / 4.0) as u8), style::person_colour(person));
    ui.painter().text(rect.center(), Align2::CENTER_CENTER, style::initials(name), FontId::new(size * 0.4, style::semibold()), Color32::WHITE);
}

fn message(ui: &mut Ui, conv: &mut Conv, m: &Message, look: &Look, compact: bool, thread: bool, intents: &mut Vec<Intent>) {
    if m.kind == "system" {
        ui.horizontal(|ui| {
            ui.add_space(62.0);
            ui.label(RichText::new(format!("{} · {}", m.text(), clock(&m.created_at))).size(12.5).italics().color(MUTED));
        });
        return;
    }
    let background = ui.painter().add(egui::Shape::Noop);
    let top = ui.cursor().top();
    let author = look.author(m);
    let editing = conv.editing.as_ref().filter(|(id, _)| id == &m.id).map(|(_, t)| t.clone());
    ui.add_space(if compact { 0.0 } else { 6.0 });
    ui.horizontal_top(|ui| {
        ui.add_space(16.0);
        if compact {
            ui.add_space(36.0);
        } else {
            match m.bot() {
                Some(bot) => avatar(ui, &format!("app:{bot}"), bot, 36.0),
                None => avatar(ui, &m.author, &author, 36.0),
            }
        }
        ui.add_space(4.0);
        ui.vertical(|ui| {
            ui.set_width(ui.available_width() - 16.0);
            ui.spacing_mut().item_spacing.y = 3.0;
            if m.echo.is_some() && !look.in_thread {
                let line = ui.add(egui::Label::new(RichText::new("↳ hat in einem Thread geantwortet").size(11.5).color(MUTED)).sense(Sense::click()));
                if let Some(reply) = &m.echo
                    && line.on_hover_cursor(egui::CursorIcon::PointingHand).on_hover_text("Thread öffnen").clicked()
                {
                    intents.push(Intent::OpenEcho(reply.clone()));
                }
            }
            if !compact {
                ui.horizontal(|ui| {
                    ui.label(RichText::new(&author).family(style::semibold()));
                    if m.bot().is_some() {
                        app_tag(ui).on_hover_text(format!("Verbunden von {}", look.name(&m.author)));
                    }
                    ui.label(RichText::new(clock(&m.created_at)).size(11.5).color(MUTED)).on_hover_text(long_time(&m.created_at));
                    if m.pinned.unwrap_or(false) {
                        ui.label(RichText::new("📌 angeheftet").size(11.5).color(MUTED));
                    }
                });
            }
            if look.in_thread && m.also_in_channel.unwrap_or(false) {
                ui.label(RichText::new("Auch in der Unterhaltung gesendet").size(11.5).color(MUTED));
            }
            if m.deleted() {
                ui.label(RichText::new("Diese Nachricht wurde gelöscht.").italics().color(MUTED));
            } else if let Some(mut text) = editing {
                let r = ui.add(egui::TextEdit::multiline(&mut text).desired_rows(2).desired_width(f32::INFINITY).return_key(KeyboardShortcut::new(Modifiers::SHIFT, Key::Enter)));
                r.request_focus();
                let save = r.has_focus() && ui.input(|i| i.key_pressed(Key::Enter) && !i.modifiers.shift);
                let cancel = ui.input(|i| i.key_pressed(Key::Escape));
                ui.horizontal(|ui| {
                    if ui.button("Speichern").clicked() || save {
                        intents.push(Intent::Act("editMessage", json!({ "id": m.id, "text": text.trim() })));
                        intents.push(Intent::Edit { thread, edit: None });
                    } else if ui.button("Abbrechen").clicked() || cancel {
                        intents.push(Intent::Edit { thread, edit: None });
                    } else {
                        conv.editing = Some((m.id.clone(), text.clone()));
                    }
                    ui.label(RichText::new("Enter speichert, Esc bricht ab").size(11.5).color(MUTED));
                });
            } else if m.kind == "meeting" {
                meeting_card(ui, m);
            } else {
                body(ui, m.text(), look, intents);
                if m.edited.unwrap_or(false) {
                    ui.label(RichText::new("(bearbeitet)").size(11.0).color(FAINT));
                }
                links(ui, m.links.as_deref().unwrap_or_default());
            }
            if !m.deleted() {
                files(ui, conv.extras.files.get(&m.id), intents);
                reactions(ui, m, look, intents);
            }
            if !look.in_thread {
                thread_line(ui, m, &conv.extras, look, intents);
            }
        });
    });
    ui.add_space(2.0);
    let rect = egui::Rect::from_min_max(egui::pos2(ui.min_rect().left(), top), egui::pos2(ui.max_rect().right(), ui.cursor().top()));
    let hovered = ui.input(|i| i.pointer.hover_pos()).is_some_and(|p| rect.contains(p) && ui.clip_rect().contains(p));
    let mentioned = m.mentions(look.me) && m.author != look.me;
    if conv.focus.as_deref() == Some(m.id.as_str()) {
        conv.focus = None;
        ui.scroll_to_rect(rect, Some(Align::Center));
    }
    if conv.marked.as_deref() == Some(m.id.as_str()) {
        ui.painter().set(background, egui::Shape::rect_filled(rect, 0.0, SELECTED));
    } else if mentioned {
        ui.painter().set(background, egui::Shape::rect_filled(rect, 0.0, MENTION));
    } else if hovered {
        ui.painter().set(background, egui::Shape::rect_filled(rect, 0.0, style::GROUND));
    }
    if compact && hovered {
        ui.painter().text(egui::pos2(rect.left() + 34.0, rect.top() + 12.0), Align2::CENTER_CENTER, clock(&m.created_at), FontId::proportional(10.5), FAINT);
    }
    let menu_open = ui.data(|d| d.get_temp::<String>(Id::unique(TOOLS_OPEN))).as_deref() == Some(m.id.as_str());
    if (hovered || menu_open) && !m.deleted() && conv.editing.as_ref().is_none_or(|(id, _)| id != &m.id) {
        toolbar(ui, rect, m, look, thread, intents);
    }
}

fn toolbar(ui: &mut Ui, rect: egui::Rect, m: &Message, look: &Look, thread: bool, intents: &mut Vec<Intent>) {
    egui::Area::new(Id::unique(("teams-tools", &m.id)))
        .fixed_pos(egui::pos2(rect.right() - 230.0, rect.top() - 10.0))
        .order(egui::Order::Foreground)
        .constrain(true)
        .show(ui.ctx(), |ui| {
            Frame::NONE.fill(CARD).stroke(Stroke::new(1.0, LINE)).corner_radius(8).inner_margin(Margin::symmetric(4, 2)).show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 2.0;
                    for e in QUICK {
                        if ui.small_button(e).clicked() {
                            intents.push(Intent::Act("react", json!({ "id": m.id, "emoji": e })));
                        }
                    }
                    ui.menu_button("☺", |ui| {
                        ui.data_mut(|d| d.insert_temp(Id::unique(TOOLS_NOW), m.id.clone()));
                        ui.horizontal_wrapped(|ui| {
                            ui.set_max_width(200.0);
                            for e in MORE {
                                if ui.button(e).clicked() {
                                    intents.push(Intent::Act("react", json!({ "id": m.id, "emoji": e })));
                                    ui.close();
                                }
                            }
                        });
                        ui.separator();
                        let id = Id::unique(("teams-react-words", &m.id));
                        let mut words = ui.data_mut(|d| d.get_temp::<String>(id)).unwrap_or_default();
                        let field = ui.add(egui::TextEdit::singleline(&mut words).hint_text("Mit Worten reagieren …").char_limit(model::REACTION_TEXT).desired_width(200.0));
                        let reaction = model::reaction_text(&words);
                        let enter = field.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                        if let Some(text) = reaction.filter(|_| enter) {
                            intents.push(Intent::Act("react", json!({ "id": m.id, "emoji": text })));
                            ui.data_mut(|d| d.remove::<String>(id));
                            ui.close();
                        } else {
                            ui.data_mut(|d| d.insert_temp(id, words));
                        }
                    });
                    if !thread && m.kind != "system" && ui.small_button("💬").on_hover_text("Im Thread antworten").clicked() {
                        intents.push(reply_in_thread(m));
                    }
                    ui.menu_button("⋯", |ui| {
                        ui.data_mut(|d| d.insert_temp(Id::unique(TOOLS_NOW), m.id.clone()));
                        message_menu(ui, m, look, thread, intents);
                    });
                });
            });
        });
}

/// A reply shown in the conversation is answered in the thread it came from.
fn reply_in_thread(m: &Message) -> Intent {
    match &m.echo {
        Some(reply) => Intent::OpenEcho(reply.clone()),
        None => Intent::OpenThread(m.id.clone()),
    }
}

fn message_menu(ui: &mut Ui, m: &Message, look: &Look, thread: bool, intents: &mut Vec<Intent>) {
    let mine = m.author == look.me;
    let admin = look.detail.is_some_and(|d| d.admin);
    if !thread && ui.button("Im Thread antworten").clicked() {
        intents.push(reply_in_thread(m));
        ui.close();
    }
    if ui.button("Für später speichern").clicked() {
        intents.push(Intent::Act("saveMessage", json!({ "id": m.id, "saved": true })));
        ui.close();
    }
    let pinned = m.pinned.unwrap_or(false);
    if ui.button(if pinned { "Lösen" } else { "Anheften" }).clicked() {
        intents.push(Intent::Act("pinMessage", json!({ "id": m.id, "pinned": !pinned })));
        ui.close();
    }
    if ui.button("Text kopieren").clicked() {
        intents.push(Intent::Copy(model::plain(m.text())));
        ui.close();
    }
    if m.kind != "system" && ui.button("Zitieren").clicked() {
        intents.push(Intent::Quote { thread, text: model::quote(m.text(), &look.author(m)) });
        ui.close();
    }
    if m.editable_by(look.me) && ui.button("Bearbeiten").clicked() {
        intents.push(Intent::Edit { thread, edit: Some((m.id.clone(), m.text().to_string())) });
        ui.close();
    }
    if (mine || admin) && ui.button(RichText::new("Löschen").color(RED)).clicked() {
        intents.push(Intent::Act("deleteMessage", json!({ "id": m.id })));
        ui.close();
    }
}

fn body(ui: &mut Ui, text: &str, look: &Look, intents: &mut Vec<Intent>) {
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = vec2(0.0, 2.0);
        for piece in model::pieces(text) {
            match piece {
                Piece::Text(t) => {
                    ui.label(t);
                }
                Piece::Bold(t) => {
                    ui.label(RichText::new(t).family(style::semibold()));
                }
                Piece::Code(t) => {
                    ui.label(RichText::new(t).code());
                }
                Piece::Mention { name, person } => {
                    let bg = if person == look.me { MENTION } else { ACCENT_SOFT };
                    ui.label(RichText::new(format!("@{name}")).color(ACCENT).background_color(bg));
                }
                Piece::Everyone(t) => {
                    ui.label(RichText::new(t).color(ACCENT).background_color(MENTION));
                }
                Piece::Link { label, url } => {
                    if let Some(id) = url.strip_prefix("/c/") {
                        if ui.link(label).clicked() {
                            intents.push(Intent::Open(id.split('/').next().unwrap_or_default().to_string()));
                        }
                    } else if url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:") {
                        ui.hyperlink_to(label, url);
                    } else {
                        ui.label(label);
                    }
                }
                Piece::Break => ui.end_row(),
            }
        }
    });
}

fn meeting_card(ui: &mut Ui, m: &Message) {
    Frame::NONE.fill(ACCENT_SOFT).corner_radius(10).inner_margin(Margin::symmetric(12, 10)).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(RichText::new("📹").size(20.0));
            ui.vertical(|ui| {
                let title = model::pieces(m.text()).into_iter().find_map(|p| if let Piece::Bold(t) = p { Some(t) } else { None }).unwrap_or_else(|| model::plain(m.text()));
                ui.label(RichText::new(title).family(style::semibold()));
                let when = m.meeting_start.as_deref().map(long_time).unwrap_or_else(|| "Jetzt".into());
                ui.label(RichText::new(when).size(12.5).color(MUTED));
            });
            if let Some(url) = m.meeting_url.as_deref().filter(|u| !u.is_empty()) {
                ui.add_space(12.0);
                if ui.add(egui::Button::new(RichText::new("Teilnehmen").color(Color32::WHITE)).fill(ACCENT)).clicked() && open::that_detached(url).is_err() {
                    ui.ctx().copy_text(url.to_string());
                }
            }
        });
    });
}

fn files(ui: &mut Ui, files: Option<&Vec<FileRef>>, intents: &mut Vec<Intent>) {
    let Some(files) = files.filter(|f| !f.is_empty()) else { return };
    ui.horizontal_wrapped(|ui| {
        for f in files {
            let chip = Frame::NONE.stroke(Stroke::new(1.0, LINE)).corner_radius(8).inner_margin(Margin::symmetric(10, 6)).show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.label("📄");
                    ui.label(RichText::new(&f.name).family(style::medium()));
                    ui.label(RichText::new(model::size(f.size)).size(11.5).color(MUTED));
                });
            });
            if ui.interact(chip.response.rect, Id::unique(("teams-file", &f.id)), Sense::click()).on_hover_text("Öffnen").clicked() {
                intents.push(Intent::OpenFile(f.clone()));
            }
        }
    });
}

fn reactions(ui: &mut Ui, m: &Message, look: &Look, intents: &mut Vec<Intent>) {
    let Some(r) = m.reactions.as_ref().filter(|r| !r.is_empty()) else { return };
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing.x = 4.0;
        for (emoji, people) in r.iter().filter(|(_, p)| !p.is_empty()) {
            let mine = people.iter().any(|p| p == look.me);
            let chip = egui::Button::new(RichText::new(format!("{emoji} {}", people.len())).size(12.5))
                .fill(if mine { ACCENT_SOFT } else { style::GROUND })
                .stroke(Stroke::new(1.0, if mine { ACCENT } else { LINE }))
                .corner_radius(12);
            let names = people.iter().map(|p| look.name(p)).collect::<Vec<_>>().join(", ");
            if ui.add(chip).on_hover_text(names).clicked() {
                intents.push(Intent::Act("react", json!({ "id": m.id, "emoji": emoji })));
            }
        }
    });
}

fn thread_line(ui: &mut Ui, m: &Message, extras: &Extras, look: &Look, intents: &mut Vec<Intent>) {
    let Some(n) = extras.replies.get(&m.id).copied().filter(|n| *n > 0) else { return };
    let response = ui
        .horizontal(|ui| {
            for p in m.repliers.iter().flatten().take(4) {
                avatar(ui, p, &look.name(p), 20.0);
            }
            let text = if n == 1 { "1 Antwort".to_string() } else { format!("{n} Antworten") };
            let l = ui.add(egui::Label::new(RichText::new(text).color(ACCENT).family(style::semibold())).sense(Sense::click()));
            if let Some(at) = &m.last_reply_at {
                ui.label(RichText::new(format!("zuletzt {}", short_time(at))).size(11.5).color(MUTED));
            }
            l
        })
        .inner;
    if response.on_hover_cursor(egui::CursorIcon::PointingHand).clicked() {
        intents.push(Intent::OpenThread(m.id.clone()));
    }
}

fn pending_row(ui: &mut Ui, p: &Pending, look: &Look, intents: &mut Vec<Intent>) {
    ui.horizontal_top(|ui| {
        ui.add_space(16.0);
        avatar(ui, look.me, &look.name(look.me), 36.0);
        ui.add_space(4.0);
        ui.vertical(|ui| {
            ui.label(RichText::new(look.name(look.me)).family(style::semibold()));
            Frame::NONE.multiply_with_opacity(0.6).show(ui, |ui| body(ui, &p.text, look, intents));
            match &p.state {
                State::Failed(e) => {
                    ui.horizontal_wrapped(|ui| {
                        ui.colored_label(RED, format!("Nicht gesendet: {e}"));
                        if ui.small_button("Erneut senden").clicked() {
                            intents.push(Intent::Retry(p.key.clone()));
                        }
                        if ui.small_button("Verwerfen").clicked() {
                            intents.push(Intent::Discard(p.key.clone()));
                        }
                    });
                }
                State::Waiting if p.tries > 0 => {
                    let label = ui.label(RichText::new("Keine Verbindung – wird gesendet, sobald OpenTeams wieder erreichbar ist").size(11.5).color(MUTED));
                    if let Some(e) = &p.last_error {
                        label.on_hover_text(e);
                    }
                }
                State::Waiting | State::Sending | State::Sent(_) => {
                    ui.label(RichText::new("Wird gesendet …").size(11.5).color(MUTED));
                }
            }
        });
    });
}

fn typing_line(ui: &mut Ui, conv: &Conv, look: &Look) {
    let names: Vec<String> = conv.typing.iter().filter(|p| *p != look.me).map(|p| look.name(p)).collect();
    let text = match names.len() {
        0 => String::new(),
        1 => format!("{} schreibt …", names[0]),
        2 => format!("{} und {} schreiben …", names[0], names[1]),
        _ => "Mehrere Personen schreiben …".into(),
    };
    ui.label(RichText::new(text).size(11.5).color(MUTED));
}

fn composer(ui: &mut Ui, conv: &mut Conv, look: &Look, thread: bool, placeholder: &str, intents: &mut Vec<Intent>) {
    if let Some(q) = model::mention_query(&conv.composer).map(str::to_lowercase) {
        let mut candidates: Vec<(&String, String)> =
            look.detail.map(|d| d.members.iter().map(|m| &m.person).filter(|p| *p != look.me).map(|p| (p, look.name(p))).collect()).unwrap_or_default();
        candidates.retain(|(_, n)| n.to_lowercase().split_whitespace().any(|w| w.starts_with(&q)) || n.to_lowercase().starts_with(&q));
        candidates.sort_by(|a, b| a.1.cmp(&b.1));
        if !candidates.is_empty() {
            ui.horizontal_wrapped(|ui| {
                for (id, name) in candidates.into_iter().take(6) {
                    if ui.button(format!("@{name}")).clicked() {
                        let cut = conv.composer.len() - q.len() - 1;
                        conv.composer.truncate(cut);
                        conv.composer.push_str(&model::mention(&name, id));
                    }
                }
                if !thread && ui.button("@channel").on_hover_text("Alle im Kanal benachrichtigen").clicked() {
                    let cut = conv.composer.len() - q.len() - 1;
                    conv.composer.truncate(cut);
                    conv.composer.push_str("@channel ");
                }
            });
        }
    }
    Frame::NONE.fill(CARD).stroke(Stroke::new(1.0, LINE)).corner_radius(10).inner_margin(Margin::symmetric(10, 8)).show(ui, |ui| {
        ui.horizontal(|ui| {
            let was_empty = conv.composer.is_empty();
            let edit = egui::TextEdit::multiline(&mut conv.composer)
                .id(composer_id(thread, &conv.key.channel))
                .hint_text(placeholder)
                .frame(egui::Frame::NONE)
                .desired_rows(1)
                .desired_width(ui.available_width() - 70.0)
                .return_key(KeyboardShortcut::new(Modifiers::SHIFT, Key::Enter));
            let r = ui.add(edit);
            if r.changed() {
                intents.push(Intent::Typed { thread });
            }
            if was_empty
                && conv.composer.is_empty()
                && r.has_focus()
                && ui.input(|i| i.key_pressed(Key::ArrowUp) && i.modifiers.is_none())
                && let Some(own) = conv.messages.iter().rev().find(|m| m.editable_by(look.me))
            {
                intents.push(Intent::Edit { thread, edit: Some((own.id.clone(), own.text().to_string())) });
            }
            let enter = r.has_focus() && ui.input(|i| i.key_pressed(Key::Enter) && !i.modifiers.shift);
            let empty = conv.composer.trim().is_empty();
            let send = ui.add_enabled(!empty, egui::Button::new(RichText::new("Senden").color(Color32::WHITE)).fill(ACCENT));
            if (enter || send.clicked()) && !empty {
                intents.push(Intent::Send { thread });
                r.request_focus();
            }
        });
    });
    ui.horizontal(|ui| {
        if thread {
            let label = match look.detail {
                Some(d) if d.row.is_direct() => "Auch an die Unterhaltung senden".to_string(),
                Some(d) => format!("Auch an #{} senden", d.row.name),
                None => "Auch an den Kanal senden".to_string(),
            };
            ui.checkbox(&mut conv.also_in_channel, RichText::new(label).size(12.0).color(MUTED));
        }
        ui.label(RichText::new("Enter sendet · Shift+Enter neue Zeile · @ erwähnt · ↑ bearbeitet").size(11.0).color(FAINT));
    });
}

/* ---------- Dialogs ---------- */

fn dialog(ctx: &egui::Context, space: &mut Space, intents: &mut Vec<Intent>) {
    let people = space.people.clone();
    let detail = space.detail.clone();
    let title = detail.as_ref().map(|d| title_of(space, &d.row)).unwrap_or_default();
    let titles: HashMap<String, String> =
        if matches!(space.dialog, Some(Dialog::Search(_))) { space.sidebar.as_ref().map(|s| s.rows().map(|r| (r.id.clone(), title_of(space, r))).collect()).unwrap_or_default() } else { HashMap::new() };
    let Some(d) = &mut space.dialog else { return };
    let modal = egui::Modal::new(Id::unique("teams-dialog")).show(ctx, |ui| {
        ui.set_width(440.0);
        match d {
            Dialog::NewChannel { name, topic, public, busy, error } => {
                ui.heading("Kanal anlegen");
                ui.add_space(8.0);
                ui.label("Name");
                ui.add(egui::TextEdit::singleline(name).hint_text("z. B. team-nord").desired_width(f32::INFINITY));
                ui.label("Thema (optional)");
                ui.add(egui::TextEdit::singleline(topic).desired_width(f32::INFINITY));
                ui.checkbox(public, "Öffentlich: alle im Workspace können ihn finden und beitreten");
                error_line(ui, error);
                buttons(ui, *busy, "Anlegen", Intent::CreateChannel, intents);
            }
            Dialog::NewDirect { query, found, chosen, busy, error, .. } => {
                ui.heading("Neue Direktnachricht");
                ui.add_space(8.0);
                ui.horizontal_wrapped(|ui| {
                    let mut drop = None;
                    for (i, p) in chosen.iter().enumerate() {
                        if ui.button(format!("{} ✕", p.name)).clicked() {
                            drop = Some(i);
                        }
                    }
                    if let Some(i) = drop {
                        chosen.remove(i);
                    }
                });
                let r = ui.add(egui::TextEdit::singleline(query).hint_text("Name suchen …").desired_width(f32::INFINITY));
                if r.changed() && query.trim().chars().count() >= 1 {
                    intents.push(Intent::SearchPeople(query.trim().to_string()));
                }
                egui::ScrollArea::vertical().max_height(220.0).show(ui, |ui| {
                    for p in found.iter() {
                        if chosen.iter().any(|c| c.id == p.id) {
                            continue;
                        }
                        ui.horizontal(|ui| {
                            avatar(ui, &p.id, &p.name, 22.0);
                            if ui.selectable_label(false, &p.name).clicked() {
                                chosen.push(p.clone());
                            }
                        });
                    }
                });
                error_line(ui, error);
                buttons(ui, *busy, "Öffnen", Intent::OpenDirect, intents);
            }
            Dialog::Browse { rows, filter, error } => {
                ui.heading("Kanäle durchsuchen");
                ui.add_space(8.0);
                if ui.add(egui::TextEdit::singleline(filter).hint_text("Kanal suchen …").desired_width(f32::INFINITY)).changed() {
                    intents.push(Intent::Browse(filter.trim().to_string()));
                }
                error_line(ui, error);
                egui::ScrollArea::vertical().max_height(320.0).show(ui, |ui| match rows {
                    None => {
                        ui.spinner();
                    }
                    Some(rows) if rows.is_empty() => {
                        ui.label(RichText::new("Keine öffentlichen Kanäle gefunden.").color(MUTED));
                    }
                    Some(rows) => {
                        for r in rows.iter() {
                            ui.horizontal(|ui| {
                                ui.vertical(|ui| {
                                    ui.label(RichText::new(format!("#{}", r.name)).family(style::semibold()));
                                    let members = if r.members == 1 { "1 Mitglied".into() } else { format!("{} Mitglieder", r.members) };
                                    ui.label(RichText::new(if r.topic.is_empty() { members } else { format!("{members} · {}", r.topic) }).size(12.0).color(MUTED));
                                });
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    if r.joined {
                                        if ui.button("Öffnen").clicked() {
                                            intents.push(Intent::Open(r.id.clone()));
                                            intents.push(Intent::CloseDialog);
                                        }
                                    } else if ui.button("Beitreten").clicked() {
                                        intents.push(Intent::Act("joinChannel", json!({ "id": r.id })));
                                        intents.push(Intent::Open(r.id.clone()));
                                        intents.push(Intent::CloseDialog);
                                    }
                                });
                            });
                            ui.separator();
                        }
                    }
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui.button("Schließen").clicked() {
                        intents.push(Intent::CloseDialog);
                    }
                });
            }
            Dialog::Plan { title, date, time, minutes, error } => {
                ui.heading("Besprechung planen");
                ui.add_space(8.0);
                ui.label("Titel (optional)");
                ui.add(egui::TextEdit::singleline(title).desired_width(f32::INFINITY));
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label("Datum");
                        ui.add(egui::TextEdit::singleline(date).desired_width(110.0));
                    });
                    ui.vertical(|ui| {
                        ui.label("Uhrzeit");
                        ui.add(egui::TextEdit::singleline(time).desired_width(70.0));
                    });
                    ui.vertical(|ui| {
                        ui.label("Minuten");
                        ui.add(egui::TextEdit::singleline(minutes).desired_width(60.0));
                    });
                });
                ui.label(RichText::new("Die Besprechung kommt aus der Meeting-App des Workspace und wird hier mit ihrem Link gepostet.").size(12.0).color(MUTED));
                error_line(ui, error);
                buttons(ui, false, "Planen", Intent::PlanMeeting, intents);
            }
            Dialog::Details => details(ui, detail.as_ref(), &title, &people, intents),
            Dialog::Search(s) => search_view(ui, s, &title, &titles, &people, intents),
        }
    });
    if modal.should_close() {
        intents.push(Intent::CloseDialog);
    }
}

/// The search over the messages the person may read, with its filters; a hit opens its
/// conversation (or thread) at that message.
fn search_view(ui: &mut Ui, s: &mut Search, here: &str, titles: &HashMap<String, String>, people: &HashMap<String, AppPerson>, intents: &mut Vec<Intent>) {
    ui.set_width(560.0);
    ui.heading("Nachrichten suchen");
    ui.add_space(8.0);
    let mut run = false;
    ui.horizontal(|ui| {
        let field = ui.add(egui::TextEdit::singleline(&mut s.query).hint_text("Wörter suchen …").desired_width(ui.available_width() - 80.0));
        if ui.memory(|m| m.focused().is_none()) {
            field.request_focus();
        }
        run |= field.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
        run |= ui.add(egui::Button::new(RichText::new("Suchen").color(Color32::WHITE)).fill(ACCENT)).clicked();
    });
    ui.horizontal_wrapped(|ui| {
        let in_here = if here.is_empty() { "In dieser Unterhaltung".to_string() } else { format!("In {here}") };
        run |= ui.add_enabled(!here.is_empty(), egui::Checkbox::new(&mut s.here, in_here)).changed();
        run |= ui.checkbox(&mut s.mentions_me, "Erwähnt mich").changed();
        run |= ui.checkbox(&mut s.files, "Mit Dateien").changed();
        run |= ui.checkbox(&mut s.links, "Mit Link").changed();
        run |= ui.checkbox(&mut s.threads, "Nur in Threads").changed();
    });
    ui.horizontal(|ui| {
        ui.label("Von");
        match s.from.clone() {
            Some(p) => {
                if ui.button(format!("{} ✕", p.name)).on_hover_text("Filter entfernen").clicked() {
                    s.from = None;
                    run = true;
                }
            }
            None => {
                if ui.add(egui::TextEdit::singleline(&mut s.from_query).hint_text("Person …").desired_width(220.0)).changed() {
                    intents.push(Intent::SearchPeople(s.from_query.trim().to_string()));
                }
            }
        }
    });
    if s.from.is_none() && !s.from_query.trim().is_empty() {
        ui.horizontal_wrapped(|ui| {
            for p in s.from_found.clone().into_iter().take(6) {
                if ui.button(&p.name).clicked() {
                    s.from = Some(p);
                    s.from_query.clear();
                    s.from_found.clear();
                    run = true;
                }
            }
        });
    }
    if run {
        intents.push(Intent::Search);
    }
    error_line(ui, &s.error);
    ui.separator();
    egui::ScrollArea::vertical().max_height(380.0).auto_shrink([false, true]).show(ui, |ui| match &s.found {
        None if s.busy => {
            ui.spinner();
        }
        None => {
            ui.label(RichText::new("Wörter eingeben und Enter drücken.").color(MUTED));
        }
        Some(found) if found.items.is_empty() => {
            ui.label(RichText::new("Nichts gefunden.").color(MUTED));
        }
        Some(found) => {
            let total = found.total.max(found.items.len() as u32);
            ui.label(RichText::new(if total == 1 { "1 Treffer".into() } else { format!("{total} Treffer") }).size(12.0).color(MUTED));
            for hit in &found.items {
                search_hit(ui, hit, titles, people, intents);
            }
        }
    });
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if ui.button("Schließen").clicked() {
            intents.push(Intent::CloseDialog);
        }
    });
}

fn search_hit(ui: &mut Ui, hit: &model::Hit, titles: &HashMap<String, String>, people: &HashMap<String, AppPerson>, intents: &mut Vec<Intent>) {
    let m = &hit.record;
    let who = m.bot().map(str::to_string).or_else(|| people.get(&m.author).map(|p| p.name.clone()).filter(|n| !n.is_empty())).unwrap_or_else(|| "…".into());
    let place = titles.get(&m.channel).cloned().unwrap_or_default();
    let text = hit.snippets.iter().find(|s| s.field == "text").or(hit.snippets.first()).map_or_else(|| model::plain(m.text()), |s| model::plain(&s.text));
    let row = Frame::NONE.inner_margin(Margin::symmetric(6, 6)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.label(RichText::new(who).family(style::semibold()));
            if m.bot().is_some() {
                app_tag(ui);
            }
            let thread = if m.parent.is_some() { " · im Thread" } else { "" };
            ui.label(RichText::new(format!("{place}{thread} · {}", short_time(&m.created_at))).size(11.5).color(MUTED));
        });
        let mut job = egui::text::LayoutJob::simple(text, FontId::proportional(13.0), INK, ui.available_width());
        job.wrap.max_rows = 2;
        job.wrap.overflow_character = Some('…');
        ui.label(job);
    });
    let click = ui.interact(row.response.rect, Id::unique(("teams-hit", &m.id)), Sense::click()).on_hover_cursor(egui::CursorIcon::PointingHand);
    if click.hovered() {
        ui.painter().rect_stroke(row.response.rect, CornerRadius::same(6), Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
    }
    if click.clicked() {
        intents.push(Intent::Reveal(Box::new(m.clone())));
    }
}

fn error_line(ui: &mut Ui, error: &Option<String>) {
    if let Some(e) = error {
        ui.colored_label(RED, e);
    }
}

fn buttons(ui: &mut Ui, busy: bool, label: &str, intent: Intent, intents: &mut Vec<Intent>) {
    ui.add_space(8.0);
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if busy {
            ui.spinner();
        } else if ui.add(egui::Button::new(RichText::new(label).color(Color32::WHITE)).fill(ACCENT)).clicked() {
            intents.push(intent);
        }
        if ui.button("Abbrechen").clicked() {
            intents.push(Intent::CloseDialog);
        }
    });
}

fn details(ui: &mut Ui, detail: Option<&ChannelDetail>, title: &str, people: &HashMap<String, AppPerson>, intents: &mut Vec<Intent>) {
    let Some(d) = detail else {
        ui.spinner();
        return;
    };
    let name = |p: &str| people.get(p).map(|x| x.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "…".into());
    ui.heading(title);
    if !d.row.topic.is_empty() {
        ui.label(RichText::new(&d.row.topic).color(MUTED));
    }
    if !d.purpose.is_empty() {
        ui.label(&d.purpose);
    }
    ui.add_space(8.0);
    ui.label(RichText::new(format!("Mitglieder ({})", d.members.len())).family(style::semibold()));
    egui::ScrollArea::vertical().max_height(280.0).show(ui, |ui| {
        for m in &d.members {
            ui.horizontal(|ui| {
                avatar(ui, &m.person, &name(&m.person), 22.0);
                ui.label(name(&m.person));
                if m.role == "admin" {
                    ui.label(RichText::new("Admin").size(11.5).color(MUTED));
                }
                if d.admin && !d.row.is_direct() {
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.menu_button("⋯", |ui| {
                            let make = if m.role == "admin" { ("Zum Mitglied machen", "member") } else { ("Zum Admin machen", "admin") };
                            if ui.button(make.0).clicked() {
                                intents.push(Intent::Act("removeMember", json!({ "id": d.row.id, "person": m.person, "role": make.1 })));
                                ui.close();
                            }
                            if !d.mandatory && ui.button(RichText::new("Aus dem Kanal entfernen").color(RED)).clicked() {
                                intents.push(Intent::Act("removeMember", json!({ "id": d.row.id, "person": m.person })));
                                ui.close();
                            }
                        });
                    });
                }
            });
        }
    });
    ui.add_space(8.0);
    if d.mandatory {
        ui.label(RichText::new("Alle im Workspace sind Mitglied dieses Kanals; er kann nicht verlassen werden.").color(MUTED));
    }
    ui.horizontal(|ui| {
        if !d.row.is_direct() && d.member && !d.mandatory && ui.button("Kanal verlassen").clicked() {
            intents.push(Intent::Act("leaveChannel", json!({ "id": d.row.id })));
            intents.push(Intent::CloseDialog);
        }
        if d.admin && !d.row.is_direct() && !d.mandatory && ui.button(if d.row.archived { "Wiederherstellen" } else { "Archivieren" }).clicked() {
            intents.push(Intent::Act("archiveChannel", json!({ "id": d.row.id, "archived": !d.row.archived })));
            intents.push(Intent::CloseDialog);
        }
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if ui.button("Schließen").clicked() {
                intents.push(Intent::CloseDialog);
            }
        });
    });
}

/* ---------- Time ---------- */

fn zoned(at: &str) -> Option<jiff::Zoned> {
    at.parse::<jiff::Timestamp>().ok().map(|t| t.to_zoned(jiff::tz::TimeZone::system()))
}

fn clock(at: &str) -> String {
    zoned(at).map(|z| z.strftime("%H:%M").to_string()).unwrap_or_default()
}

fn day_of(at: &str) -> Option<jiff::civil::Date> {
    zoned(at).map(|z| z.date())
}

fn seconds_between(a: &str, b: &str) -> Option<i64> {
    let (a, b) = (a.parse::<jiff::Timestamp>().ok()?, b.parse::<jiff::Timestamp>().ok()?);
    Some(b.as_second() - a.as_second())
}

const WEEKDAYS: [&str; 7] = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const MONTHS: [&str; 12] = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

fn date_label(d: jiff::civil::Date, today: jiff::civil::Date) -> String {
    if d == today {
        return "Heute".into();
    }
    if today.yesterday().ok() == Some(d) {
        return "Gestern".into();
    }
    let weekday = WEEKDAYS[d.weekday().to_monday_zero_offset() as usize];
    let month = MONTHS[(d.month() - 1) as usize];
    if d.year() == today.year() { format!("{weekday}, {}. {month}", d.day()) } else { format!("{weekday}, {}. {month} {}", d.day(), d.year()) }
}

fn day_label(at: &str) -> String {
    day_of(at).map(|d| date_label(d, jiff::Zoned::now().date())).unwrap_or_default()
}

fn short_time(at: &str) -> String {
    match day_of(at) {
        Some(d) if d == jiff::Zoned::now().date() => clock(at),
        Some(d) => format!("{}, {}", date_label(d, jiff::Zoned::now().date()), clock(at)),
        None => String::new(),
    }
}

fn long_time(at: &str) -> String {
    format!("{}, {} Uhr", day_label(at), clock(at))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_read_like_a_calendar() {
        let today = jiff::civil::date(2026, 11, 15);
        assert_eq!(date_label(today, today), "Heute");
        assert_eq!(date_label(jiff::civil::date(2026, 11, 14), today), "Gestern");
        assert_eq!(date_label(jiff::civil::date(2026, 11, 11), today), "Mittwoch, 11. November");
        assert_eq!(date_label(jiff::civil::date(2025, 3, 3), today), "Montag, 3. März 2025");
    }

    #[test]
    fn planned_meetings_need_a_time_and_a_length() {
        let (start, end) = planned("2026-11-20", "10:30", "45").unwrap();
        let (s, e) = (start.parse::<jiff::Timestamp>().unwrap(), end.parse::<jiff::Timestamp>().unwrap());
        assert_eq!(e.as_second() - s.as_second(), 45 * 60);
        assert!(planned("20.11.2026", "10:30", "45").is_err());
        assert!(planned("2026-11-20", "10:30", "0").is_err());
    }

    #[test]
    fn groups_break_after_five_minutes() {
        assert_eq!(seconds_between("2026-11-15T10:00:00Z", "2026-11-15T10:04:59Z"), Some(299));
        assert_eq!(seconds_between("x", "2026-11-15T10:04:59Z"), None);
    }
}
