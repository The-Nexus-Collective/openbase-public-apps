// One recording at a time: what is said becomes text in the message field, which the person can still
// change. Each press starts an attempt of its own, and a late answer belongs only to its attempt.

/** The platform's limit (apps/workspace-portal/src/lib/dictation.ts). */
const MAX_SECONDS = 5 * 60;
const LOOK_SECONDS = 0.25;

/** @typedef {"idle" | "starting" | "recording" | "transcribing" | "retry" | "interrupted"} Phase */

const bytesOf = (code) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);

/** Dictated words stand apart from those around the selection they replace, which the host gives in UTF-8 bytes. */
function spaced(text, value, { start, stop }) {
    let [before, after] = ["", ""];
    let at = 0;
    for (const letter of value) {
        if (at < start) before += letter;
        if (at >= stop) after += letter;
        at += bytesOf(letter.codePointAt(0));
    }
    return `${/\S$/.test(before) ? " " : ""}${text}${/^[^\s.,!?;:]/.test(after) ? " " : ""}`;
}

/**
 * @param {{
 *   available: () => Promise<boolean>,
 *   record: (maxSeconds: number) => Promise<any>,
 *   keep: (audio: any) => Promise<string>,
 *   drop: (kept: string) => void,
 *   transcribe: (kept: string, durationMs: number) => Promise<any>,
 *   insert: (text: string) => void,
 *   fail: (reason: string) => void,
 *   changed: () => void,
 *   later: (seconds: number, run: () => void) => () => void,
 *   now: () => number,
 * }} input
 */
function createDictation(input) {
    /** @type {Phase} */
    let phase = "idle";
    /** @type {any} */
    let attempt = null;
    let away = false;

    function show(next) {
        phase = next;
        input.changed();
    }

    function cancel() {
        const mine = attempt;
        attempt = null;
        mine?.stopLooking?.();
        mine?.capture?.Cancel();
        if (mine?.kept) input.drop(mine.kept);
        if (phase !== "idle") show("idle");
    }

    function fail(mine, reason) {
        if (attempt !== mine) return;
        cancel();
        input.fail(reason);
    }

    const seconds = () => (attempt?.started === undefined ? 0 : Math.floor((input.now() - attempt.started) / 1000));

    /** A microphone that went away ends the recording by itself, and so does the longest one allowed. */
    function look(mine) {
        mine.stopLooking = input.later(LOOK_SECONDS, async () => {
            if (attempt !== mine || phase !== "recording") return;
            if (mine.capture.Recording()) {
                input.changed();
                return look(mine);
            }
            await stop(mine, seconds() < MAX_SECONDS - 1);
        });
    }

    async function start() {
        if (phase !== "idle") return;
        const mine = (attempt = {});
        show("starting");
        try {
            if (!(await input.available())) return fail(mine, "unavailable");
        } catch {
            return fail(mine, "unavailable");
        }
        if (attempt !== mine) return;
        const capture = await input.record(MAX_SECONDS).catch(() => null);
        if (attempt !== mine) return void capture?.Cancel();
        if (!capture) return fail(mine, "microphone");
        Object.assign(mine, { capture, started: input.now() });
        show("recording");
        look(mine);
    }

    async function stop(mine, interrupted) {
        mine.stopLooking?.();
        mine.durationMs = Math.max(1, Math.round(input.now() - mine.started));
        const { capture } = mine;
        mine.capture = null;
        show("transcribing");
        try {
            const audio = await capture.StopAsync();
            if (attempt !== mine) return;
            if (!audio?.length) return fail(mine, "silent");
            const kept = await input.keep(audio);
            if (attempt !== mine) return input.drop(kept);
            mine.kept = kept;
        } catch {
            return fail(mine, "microphone");
        }
        if (!interrupted) return send(mine);
        show("interrupted");
        if (!away) input.fail("interrupted");
    }

    function insert(mine) {
        cancel();
        input.insert(mine.text);
    }

    async function send(mine) {
        const result = await input.transcribe(mine.kept, mine.durationMs).catch(() => ({ error: "retryable" }));
        if (attempt !== mine) return;
        if (result.error === "retryable") {
            show("retry");
            return input.fail("retryable");
        }
        if (result.error) return fail(mine, result.error);
        mine.text = result.text;
        if (!away) insert(mine);
    }

    /** Where no message field is open, nothing is recorded, and what was said waits for the next field. */
    function leave(left) {
        if (left === away) return;
        away = left;
        if (away && phase === "starting") cancel();
        else if (away && phase === "recording") void stop(attempt, true);
        else if (!away && attempt?.text !== undefined) insert(attempt);
    }

    return {
        phase: () => phase,
        seconds,
        start,
        cancel,
        leave,
        finish: () => (phase === "recording" ? stop(attempt, false) : undefined),
        /** Sends what is recorded, again or although it broke off. Nothing is sent twice without this press. */
        resend() {
            if (phase !== "retry" && phase !== "interrupted") return;
            show("transcribing");
            return send(attempt);
        },
    };
}

/** One per workspace: what was said for one waits there, and no other sees it or pays for it. */
function createDictations(create) {
    const all = new Map();
    return {
        of(tenant) {
            if (!all.has(tenant)) all.set(tenant, create(tenant));
            return all.get(tenant);
        },
        /** `tenant` is the workspace whose message field is open, if any. */
        open(tenant) {
            for (const [id, one] of [...all]) one.leave(id !== tenant);
        },
        cancel() {
            for (const one of [...all.values()]) one.cancel();
        },
    };
}

module.exports = { createDictation, createDictations, spaced };
