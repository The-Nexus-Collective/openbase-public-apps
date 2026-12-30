// The few shapes OpenBuild's screens share, drawn from OpenCode's own nodes.

const ui = require("@opencode/ui");
const { initials } = require("./facts.js");

/** The app colours of OpenBase.one (APP_COLORS in the app SDK). */
const APP_COLORS = {
    blue: "#3b82f6",
    green: "#16a34a",
    orange: "#f97316",
    red: "#ef4444",
    purple: "#8b5cf6",
    teal: "#0d9488",
    amber: "#d97706",
    pink: "#ec4899",
    slate: "#64748b",
};
const STATUS_COLORS = { live: "status-success", changed: "status-warning" };
const WHITE = ui.hex("#ffffff");

const SMALL = { size: 12, lineHeight: 18 };
const TEXT = { size: 13, lineHeight: 20 };

const para = (text, props) => ui.text(text, { ...TEXT, wrap: true, color: "text-base", ...props });
const small = (text, props) => ui.text(text, { ...SMALL, wrap: true, color: "text-weak", ...props });

function mark(label, color, size, radius = Math.round(size * 0.26)) {
    return ui.box({ w: size, h: size, radius, center: true, fill: ui.hex(color) }, [
        ui.text(label, { size: Math.max(10, Math.round(size * 0.4)), weight: "semibold", color: WHITE }),
    ]);
}

/** An app's own icon image, or its initials on its colour; a website shows a globe. */
function appMark(store, app, name, size) {
    const radius = Math.round(size * 0.26);
    if (!app) return ui.box({ w: size, h: size, radius, center: true, fill: "surface-2" }, [ui.icon("globe", { size: Math.round(size / 2), color: "icon-base" })]);
    const image = app.iconImage ? store.icon(app.iconImage) : null;
    const plain = mark(initials(name), APP_COLORS[app.color] ?? APP_COLORS.slate, size, radius);
    return image ? ui.image({ image, w: size, h: size, radius, fit: "cover" }, plain) : plain;
}

const kindIcon = (kind) => ui.icon(kind === "site" ? "outline-globe" : "window-cursor", { size: 16, color: "icon-weak" });

function status(store, state, label) {
    return ui.row({ gap: 6, align: "center" }, [
        ui.box({ w: 6, h: 6, radius: 3, fill: STATUS_COLORS[state] ?? "icon-weaker" }, []),
        small(label ?? store.T(`parts.status.${state}`), { weight: "medium", wrap: false }),
    ]);
}

const spinner = (size = 14) => ui.loader({ size });

/** A list with dots, for lines a person reads. */
const lines = (items, props) =>
    ui.col({ w: "full", gap: 4 }, items.map((text, i) => ui.row({ key: `line-${i}`, w: "full", gap: 8, align: "start" }, [
        ui.text("•", { ...TEXT, color: "text-weak" }),
        para(text, { grow: 1, shrink: true, ...props }),
    ])));

const button = (text, onPress, props) => ui.button({ key: text, text, size: "small", variant: "ghost", onPress, ...props });

/**
 * A dialog's body between its heading and its buttons, which stay in view while it scrolls.
 * @param {{ title: string, description?: string, body: any[], footer: any[] }} what
 */
function dialog({ title, description, body, footer }) {
    return ui.col({ w: "full", shrink: true, minH: 0 }, [
        ui.dialogHeader({ title, description, wrapTitle: true }),
        ui.col({ key: "body", w: "full", shrink: true, minH: 0, scrollY: true, px: 16, pt: 4, pb: 8, gap: 16 }, body),
        ui.row({ key: "foot", w: "full", pad: 16, gap: 8, align: "center" }, footer),
    ]);
}

const box = (children, props) => ui.col({ w: "full", gap: 8, px: 14, py: 12, radius: 10, fill: "surface-1", ...props }, children);

/** The middle of an empty page. */
const centered = (children) => ui.col({ w: "full", h: "full", gap: 12, center: true, px: 24 }, children);

module.exports = { appMark, box, button, centered, dialog, kindIcon, lines, mark, para, small, spinner, status };
