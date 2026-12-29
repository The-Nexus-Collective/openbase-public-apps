// The app half, once per process: it runs OpenBuild's bridge (the Rust program that signs in and
// guards one OpenCode server per workspace), offers its workspaces as servers, and tells every
// window what it knows through the `openbase` contract. The bridge speaks JSON lines.

const plugin = require("@opencode/plugin");

const PHASES = { stopped: "stopped", starting: "starting", ready: "ready", failed: "failed" };
/** Answers no window came back for, because it closed meanwhile. */
const RESULTS_KEPT = 64;
/** An app is as good as connected for longer than the host waits for one (120 s). */
const CONNECT_SECONDS = 110;

module.exports = plugin.defineApp((ctx) => {
    const App = ctx.GetService("App");
    const Console = ctx.GetService("Console");
    const Contracts = ctx.GetService("Contracts");
    const I18n = ctx.GetService("I18n");
    const Power = ctx.GetService("Power");
    const Process = ctx.GetService("Process");

    /** @type {any} What the bridge last said; `null` until it has said something. */
    let state = null;
    let fault = false;
    let bridge = null;
    let provided = null;
    let leaving = false;
    let attempt = 0;
    let nextId = 1;
    /** Held while an agent works in any workspace, so the computer does not fall asleep under it. */
    let awake = null;
    /** Answers the windows wait for: a promise does not cross the halves, an id does. */
    const results = {};
    const order = [];
    /** Commands the bridge has not answered yet. */
    const open = new Set();

    const source = ctx.AddServerSource({
        id: "workspaces",
        title: I18n.T("server.label"),
        order: 1,
        connect: async (id) => {
            send("start", { tenant: id });
            for (let i = 0; i < CONNECT_SECONDS * 4; i++) {
                const phase = workspace(id)?.phase;
                if (phase === "ready" || phase === "failed") return phase === "ready";
                await task.wait(0.25);
            }
            return false;
        },
    });

    function workspace(id) {
        return state?.workspaces.find((w) => w.tenant === id);
    }

    function keepAwake(building) {
        if (building) awake ??= Power.KeepAwake(I18n.T("chats.list"));
        else {
            awake?.Release();
            awake = null;
        }
    }

    function publish() {
        const workspaces = state?.signedIn === true ? state.workspaces : [];
        keepAwake(workspaces.some((w) => w.building));
        source.SetEntries(
            workspaces.map((w) => ({
                id: w.tenant,
                name: w.name,
                state: PHASES[w.phase] ?? "stopped",
                listed: true,
                managed: true,
                ...(w.phase === "ready" ? { http: { url: w.url, password: w.password } } : {}),
            })),
            state !== null,
        );
        provided = Contracts.Provide("openbase", {
            known: state !== null,
            signedIn: state?.signedIn === true,
            busy: state?.busy === true,
            person: state?.person ?? null,
            language: state?.language ?? null,
            fault,
            // The proxy's password stays in this half: the host needs it, the windows do not.
            workspaces: workspaces.map(({ password: _password, url: _url, ...shown }) => shown),
            results: { ...results },
            request: (op, args) => send(op, args),
            taken: (id) => {
                delete results[id];
            },
        });
    }

    function keep(id, result) {
        open.delete(id);
        results[String(id)] = result;
        order.push(String(id));
        while (order.length > RESULTS_KEPT) delete results[order.shift()];
    }

    const gone = () => ({ ok: false, error: I18n.T("error.unavailable") });

    function send(op, args) {
        const id = nextId++;
        open.add(id);
        if (!bridge || !bridge.Write(`${JSON.stringify({ id, op, ...(args ?? {}) })}\n`)) {
            keep(id, gone());
            task.defer(publish);
        }
        return String(id);
    }

    function hear(line) {
        let message;
        try {
            message = JSON.parse(line);
        } catch {
            Console.Warn("the bridge wrote a line that is not JSON");
            return;
        }
        if (message.type === "reply") {
            keep(message.id, message.ok ? { ok: true, value: message.value ?? null } : { ok: false, error: message.error || I18n.T("error.unavailable") });
            return publish();
        }
        if (message.type !== "state") return;
        const first = state === null;
        state = message;
        fault = false;
        attempt = 0;
        publish();
        // The list the last run left behind may be out of date.
        if (first && message.signedIn) send("refreshWorkspaces");
    }

    /** The folder with the bridge, Node, Git and OpenCode's server: the program names its own (openbuild.rs). */
    const resources = () => App.Arg("openbuild-resources") ?? "openbuild";

    function start() {
        const folder = resources();
        const file = App.Platform === "windows" ? "openbuild-bridge.exe" : "openbuild-bridge";
        const env = { OPENBUILD_RESOURCES: folder };
        const server = App.Arg("openbuild-server");
        if (server) env.OPENBUILD_OPENCODE = server;
        const child = Process.Spawn({ program: `${folder}/${file}`, env, keepStdin: true });
        bridge = child;
        let rest = "";
        child.Output.Connect((stream, text) => {
            if (stream !== "stdout") return;
            const lines = (rest + text).split("\n");
            rest = lines.pop() ?? "";
            for (const line of lines) if (line.trim()) hear(line);
        });
        child.Exited.Connect(() => {
            if (bridge === child) bridge = null;
            if (leaving) return;
            state = null;
            fault = true;
            for (const id of [...open]) keep(id, gone());
            publish();
            const seconds = Math.min(30, 2 ** attempt++);
            task.delay(seconds, () => {
                if (!leaving && bridge === null) start();
            });
        });
    }

    // Closing its stdin is how the bridge learns to stop its servers.
    const stop = () => {
        leaving = true;
        bridge?.Write("", true);
        provided?.Withdraw();
    };
    App.BeforeQuit.Connect(stop);
    ctx.Disposing.Connect(stop);

    publish();
    start();
});
