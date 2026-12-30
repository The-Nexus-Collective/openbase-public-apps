// The window half: OpenBuild's screens in OpenCode's slots, dialogs and panels. Each file draws one of
// them; store.js holds what they share. Everything else is OpenCode's.

const plugin = require("@opencode/plugin");
const { settingsPages } = require("./about.js");
const { createBuilds } = require("./builds.js");
const { createChat } = require("./chat.js");
const { addMicrophone } = require("./microphone.js");
const { addGate } = require("./gate.js");
const { createOverview } = require("./overview.js");
const { createPartDialogs } = require("./part-dialogs.js");
const { createPreview } = require("./preview.js");
const { createPublishDialog } = require("./publish-dialog.js");
const { addRail } = require("./rail.js");
const { addSidebar } = require("./sidebar.js");
const { createStore } = require("./store.js");
const { keepTitled } = require("./titled.js");

module.exports = plugin.defineWindow((ctx) => {
    const store = createStore(ctx);
    const publish = createPublishDialog(ctx, store);
    const preview = createPreview(ctx, store);
    const builds = createBuilds(ctx, store, preview);

    addGate(ctx, store);
    addRail(ctx, store);
    addSidebar(ctx, store);
    createOverview(ctx, store, { ...createPartDialogs(ctx, store), publish });
    createChat(ctx, store, preview, publish);
    addMicrophone(ctx, store);

    const pages = settingsPages(ctx, store);
    keepTitled(ctx, store, (spec) => ctx.AddPanel(spec), () => [preview.spec(), builds.spec()]);
    keepTitled(ctx, store, (spec) => ctx.AddSettingsPage(spec), () => pages.map((page) => page()));
    store.heard();
});
