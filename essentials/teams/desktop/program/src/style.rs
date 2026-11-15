//! OpenTeams' look: the Openbase programs' quiet light ground and white panels, Inter for text,
//! one accent for what matters (unread, mentions, the composer's send).

use egui::{Color32, CornerRadius, FontData, FontDefinitions, FontFamily, FontId, Shadow, Stroke, vec2};
use openbase_desktop_egui::Palette;

pub const GROUND: Color32 = Color32::from_rgb(0xf6, 0xf6, 0xf7);
pub const CARD: Color32 = Color32::WHITE;
pub const SIDEBAR: Color32 = Color32::from_rgb(0xfa, 0xfa, 0xfb);
pub const LINE: Color32 = Color32::from_rgb(0xe8, 0xe8, 0xeb);
pub const HOVER: Color32 = Color32::from_rgb(0xf0, 0xf0, 0xf3);
pub const SELECTED: Color32 = Color32::from_rgb(0xea, 0xe7, 0xff);
pub const INK: Color32 = Color32::from_rgb(0x18, 0x18, 0x1b);
pub const MUTED: Color32 = Color32::from_rgb(0x6b, 0x6b, 0x74);
pub const FAINT: Color32 = Color32::from_rgb(0xa1, 0xa1, 0xaa);
pub const ACCENT: Color32 = Color32::from_rgb(0x6e, 0x5b, 0xf6);
pub const ACCENT_SOFT: Color32 = Color32::from_rgb(0xf0, 0xee, 0xff);
pub const MENTION: Color32 = Color32::from_rgb(0xfd, 0xf3, 0xd8);
pub const GREEN: Color32 = Color32::from_rgb(0x22, 0xa0, 0x6b);
pub const RED: Color32 = Color32::from_rgb(0xe5, 0x48, 0x4d);

pub fn medium() -> FontFamily {
    FontFamily::Name("ob-medium".into())
}

pub fn semibold() -> FontFamily {
    FontFamily::Name("ob-semibold".into())
}

pub fn install(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    let faces = [
        ("Inter-Regular", &include_bytes!("../assets/fonts/Inter-Regular.ttf")[..]),
        ("Inter-Medium", &include_bytes!("../assets/fonts/Inter-Medium.ttf")[..]),
        ("Inter-SemiBold", &include_bytes!("../assets/fonts/Inter-SemiBold.ttf")[..]),
    ];
    for (name, bytes) in faces {
        fonts.font_data.insert(name.into(), std::sync::Arc::new(FontData::from_static(bytes)));
    }
    let fallback = fonts.families.get(&FontFamily::Proportional).cloned().unwrap_or_default();
    let family = |first: &str| std::iter::once(first.to_string()).chain(fallback.iter().cloned()).collect::<Vec<_>>();
    fonts.families.insert(FontFamily::Proportional, family("Inter-Regular"));
    fonts.families.insert(medium(), family("Inter-Medium"));
    fonts.families.insert(semibold(), family("Inter-SemiBold"));
    ctx.set_fonts(fonts);

    ctx.set_theme(egui::Theme::Light);
    ctx.all_styles_mut(|style| {
        use egui::TextStyle;
        style.text_styles = [
            (TextStyle::Small, FontId::proportional(11.5)),
            (TextStyle::Body, FontId::proportional(14.0)),
            (TextStyle::Button, FontId::new(13.0, medium())),
            (TextStyle::Heading, FontId::new(17.0, semibold())),
            (TextStyle::Monospace, FontId::monospace(12.5)),
        ]
        .into();
        style.spacing.item_spacing = vec2(8.0, 6.0);
        style.spacing.button_padding = vec2(10.0, 5.0);
        style.spacing.interact_size.y = 28.0;
        let v = &mut style.visuals;
        v.panel_fill = GROUND;
        v.window_fill = CARD;
        v.window_stroke = Stroke::new(1.0, LINE);
        v.window_corner_radius = CornerRadius::same(12);
        v.window_shadow = Shadow { offset: [0, 8], blur: 24, spread: 0, color: Color32::from_black_alpha(28) };
        v.popup_shadow = Shadow { offset: [0, 6], blur: 18, spread: 0, color: Color32::from_black_alpha(24) };
        v.menu_corner_radius = CornerRadius::same(10);
        v.extreme_bg_color = CARD;
        v.selection.bg_fill = ACCENT_SOFT;
        v.selection.stroke = Stroke::new(1.0, ACCENT);
        v.hyperlink_color = ACCENT;
        v.override_text_color = Some(INK);
        for w in [&mut v.widgets.inactive, &mut v.widgets.hovered, &mut v.widgets.active, &mut v.widgets.open] {
            w.corner_radius = CornerRadius::same(8);
        }
        v.widgets.inactive.weak_bg_fill = HOVER;
        v.widgets.inactive.bg_stroke = Stroke::NONE;
        v.widgets.hovered.weak_bg_fill = SELECTED;
        v.widgets.hovered.bg_stroke = Stroke::NONE;
    });
}

pub fn palette() -> Palette {
    Palette {
        panel: CARD,
        divider: LINE,
        text: INK,
        text_muted: MUTED,
        accent: ACCENT,
        accent_soft: SELECTED,
        accent_text: Color32::WHITE,
        danger: RED,
        radius: CornerRadius::same(10),
    }
}

/// A colour per person, the same everywhere, for the initials when there is no picture.
pub fn person_colour(id: &str) -> Color32 {
    const COLOURS: [Color32; 8] = [
        Color32::from_rgb(0x4f, 0x46, 0xe5),
        Color32::from_rgb(0x08, 0x91, 0xb2),
        Color32::from_rgb(0x05, 0x96, 0x69),
        Color32::from_rgb(0xd9, 0x77, 0x06),
        Color32::from_rgb(0xdb, 0x27, 0x77),
        Color32::from_rgb(0x7c, 0x3a, 0xed),
        Color32::from_rgb(0x25, 0x63, 0xeb),
        Color32::from_rgb(0xdc, 0x26, 0x26),
    ];
    let h = id.bytes().fold(0u32, |h, b| h.wrapping_mul(31).wrapping_add(u32::from(b)));
    COLOURS[(h % COLOURS.len() as u32) as usize]
}

pub fn initials(name: &str) -> String {
    let mut words = name.split_whitespace();
    let first = words.next().and_then(|w| w.chars().next());
    let last = words.last().and_then(|w| w.chars().next());
    first.into_iter().chain(last).flat_map(char::to_uppercase).collect()
}
