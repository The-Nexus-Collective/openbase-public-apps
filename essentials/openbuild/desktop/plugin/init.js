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

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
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

    // The host reads these titles once, so another language registers them again.
    let titled = [];
    function title() {
        for (const contribution of titled) contribution.Withdraw();
        titled = [ctx.AddPanel(preview.spec()), ctx.AddPanel(builds.spec()), ...settingsPages(ctx, store).map((page) => ctx.AddSettingsPage(page()))];
    }
    title();
    I18n.Changed.Connect(title);
    store.heard();
});
