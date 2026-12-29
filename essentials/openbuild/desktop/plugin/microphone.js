// The microphone in the message field: OpenCode's own dictation needs another program on the computer.

const ui = require("@opencode/ui");
const { button } = require("./look.js");
const { createDictation, createDictations, spaced } = require("./dictation.js");

const LABELS = { idle: "voice.start", starting: "voice.starting", recording: "voice.finish", transcribing: "voice.transcribing", retry: "voice.retry", interrupted: "voice.sendPartial" };

function addMicrophone(ctx, store) {
    const App = ctx.GetService("App");
    const Audio = ctx.GetService("Audio");
    const Composer = ctx.GetService("Composer");
    const { T } = store;
    let count = 0;

    const create = (tenant) => createDictation({
        available: () => store.ask("canDictate", { tenant }),
        record: (maxSeconds) => Audio.StartCaptureAsync({ maxSeconds, sampleRate: 16000, channels: 1, format: "wav" }),
        // A file, because a recording is too large to spell out for the bridge.
        async keep(audio) {
            const name = `dictation-${++count}.wav`;
            const written = await App.WriteDataFileAsync(name, audio, { temp: true });
            if (!written.ok) throw new Error(written.error);
            return name;
        },
        drop: (name) => void App.DeleteDataFileAsync(name, { temp: true }),
        transcribe: (name, durationMs) => store.ask("transcribe", { tenant, audio: `${App.TempDir()}/${name}`, durationMs }),
        insert: (text) => {
            Composer.InsertText(spaced(text, Composer.Text(), Composer.Selection()));
            Composer.Focus();
        },
        fail: (reason) => store.fail(new Error(T(`voice.${reason}`))),
        changed: store.touch,
        later: (seconds, run) => {
            const timer = task.delay(seconds, () => task.spawn(run));
            return () => task.cancel(timer);
        },
        now: Date.now,
    });

    // What was said goes on into whichever chat is open, so sending or changing chats loses none of it.
    // Another person who signs in must not find it.
    const dictations = createDictations(create);
    store.changed.Connect(() => {
        if (store.now()?.signedIn === false) dictations.cancel();
        dictations.open(store.fieldOf());
    });
    ctx.Disposing.Connect(dictations.cancel);

    function controls() {
        const dictation = dictations.of(store.tenant());
        const phase = dictation.phase();
        const label = T(LABELS[phase]);
        const waiting = phase === "starting" || phase === "transcribing";
        const held = phase === "retry" || phase === "interrupted";
        const at = dictation.seconds();
        const main = () => {
            if (waiting) return ui.box({ key: "voice-wait", w: 28, h: 28, center: true, role: "status", label }, [ui.loader({ size: 14 })]);
            if (held) return button(label, () => store.run(dictation.resend), { help: T(phase === "retry" ? "voice.retryable" : "voice.interrupted") });
            const recording = phase === "recording";
            return ui.iconButton({ key: "voice", icon: recording ? "stop" : "microphone", variant: "ghost-muted", label, onPress: () => store.run(recording ? dictation.finish : dictation.start) });
        };
        // The main button first, so it stays under the pointer that pressed it.
        return ui.row({ gap: 4, align: "center" }, [
            main(),
            phase === "recording" ? ui.text(`${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")}`, { size: 12, color: "status-danger", wrap: false }) : null,
            phase === "idle" ? null : ui.iconButton({ key: "voice-discard", icon: "close", size: "small", variant: "ghost-muted", label: T(phase === "transcribing" ? "voice.stopWaiting" : "voice.cancel"), onPress: dictation.cancel }),
        ]);
    }

    store.addComposerSlot({
        id: "microphone",
        at: "composer.toolbar",
        order: 0,
        render: (view) => (store.ready() ? view.Memo("microphone", store.version(), controls) : null),
    });
}

module.exports = { addMicrophone };
