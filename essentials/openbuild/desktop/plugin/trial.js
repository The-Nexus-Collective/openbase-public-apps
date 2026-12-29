// The preview of an app or of several: all of them in one test environment, and which one the person sees as whom.
// Changing either stays in the same environment, so what a visitor did is there for the team to see.

/** In the order a menu lists them (services/app-platform/src/sandboxes.ts). */
const TRIAL_PEOPLE = ["visitor", "customer", "admin", "manager", "employee", "colleague", "member"];

const peopleOf = (part) => TRIAL_PEOPLE.filter((who) => part.links[who]);

/** A website is looked at as its visitor; an app shows most to an admin. */
function firstPerson(part) {
    const people = peopleOf(part);
    return part.kind !== "site" && people.includes("admin") ? "admin" : people[0];
}

/** Where one part of a test environment opens when nobody has chosen a person. */
function linkTo(environment, slug) {
    const part = environment.parts.find((item) => item.slug === slug);
    const who = part && firstPerson(part);
    return who && part.links[who];
}

/**
 * @param {{
 *   run: (tenant: string, whole: any) => Promise<any>,
 *   fail: (cause: unknown) => void,
 *   changed: () => void,
 *   spawn: (work: () => Promise<void>) => void,
 *   later: (seconds: number, run: () => void) => () => void,
 *   now: () => number,
 * }} input
 */
function createTrial(input) {
    let seen = { target: undefined, tenant: undefined, shown: false, built: false };
    let held;
    let picked = {};
    let loading = false;
    let failed = false;
    let ticket = 0;
    let stopExpiry = () => {};

    const key = () => seen.target && `${seen.tenant} ${seen.target.key}`;
    const environment = () => (held && held.key === key() ? held.environment : undefined);
    const ended = (known) => Date.parse(known.sandbox.expiresAt) <= input.now();

    function parts() {
        const names = new Map(seen.target?.parts.map((part) => [part.slug, part.name]));
        return (environment()?.parts ?? [])
            .map((part) => ({ slug: part.slug, name: names.get(part.slug) ?? part.name ?? part.slug, people: peopleOf(part) }))
            .filter((part) => part.people.length > 0);
    }
    const part = () => parts().find((item) => item.slug === picked.slug) ?? parts()[0];
    const opened = () => environment()?.parts.find((item) => item.slug === part()?.slug);
    function person() {
        const current = part();
        if (!current) return undefined;
        return current.people.includes(picked.person) ? picked.person : firstPerson(opened());
    }
    const link = () => opened()?.links[person()];

    /** @returns {"off" | "open" | "starting" | "failed" | "none"} */
    function state() {
        if (!key() || !seen.shown) return "off";
        if (link()) return "open";
        if (loading) return "starting";
        return failed ? "failed" : "none";
    }

    function forget() {
        ticket++;
        stopExpiry();
        held = undefined;
        loading = false;
        failed = false;
    }

    /** A new test environment with the newest build of every part. The one on screen stays until it is ready. */
    async function start() {
        const { target, tenant } = seen;
        const about = key();
        const mine = ++ticket;
        stopExpiry();
        failed = false;
        loading = Boolean(target && tenant && target.parts.length);
        input.changed();
        if (!loading) return;
        try {
            const next = await input.run(tenant, target.whole);
            if (mine !== ticket) return;
            held = { key: about, environment: next };
            stopExpiry = input.later(Math.max(0, (Date.parse(next.sandbox.expiresAt) - input.now()) / 1000), renew);
        } catch (cause) {
            if (mine !== ticket) return;
            const known = environment();
            if (known && !ended(known)) input.fail(cause);
            else {
                held = undefined;
                failed = seen.built;
            }
        }
        loading = false;
        input.changed();
    }

    /** Starts one when it is looked at and there is none, or the last one has ended. */
    function renew() {
        if (!key() || !seen.shown || loading) return;
        const known = environment();
        if (!known || ended(known)) input.spawn(start);
    }

    return {
        /** Tells what the open chat works on, and whether its preview is shown. */
        look(next) {
            const before = { key: key(), shown: seen.shown, some: Boolean(seen.target?.parts.length) };
            seen = next;
            if (before.key !== key()) {
                forget();
                picked = {};
            }
            // The first part of something new arrives while its preview is already open.
            if (before.key !== key() || before.shown !== seen.shown || before.some !== Boolean(seen.target?.parts.length)) renew();
        },
        /** Forgets the environment, so the next look at it starts with the newest builds. */
        outdate() {
            if (seen.shown) input.spawn(start);
            else forget();
        },
        pick(choice) {
            picked = { ...picked, ...choice };
            input.changed();
        },
        state,
        busy: () => loading,
        parts,
        part,
        person,
        url: () => (state() === "open" ? link() : undefined),
        start,
        renew,
    };
}

module.exports = { createTrial, linkTo };
