/**
 * Keeps what the host names once, when it is added, in the language spoken. Right after a change of language
 * `T` still answers with the words it remembered, so the words are compared with every change in the store.
 */
function keepTitled(ctx, store, add, specs) {
    let titled = [];
    let words = "";
    function title() {
        const now = specs();
        const spoken = JSON.stringify(now);
        if (spoken === words) return;
        words = spoken;
        for (const contribution of titled) contribution.Withdraw();
        titled = now.map((spec) => add(spec));
    }
    title();
    ctx.GetService("I18n").Changed.Connect(title);
    store.changed.Connect(title);
}

module.exports = { keepTitled };
