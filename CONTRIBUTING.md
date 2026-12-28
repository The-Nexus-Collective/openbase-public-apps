# Contributing

## Running the tests

There is no way to run an app's tests on this repository's CI for you: a test
run needs a workspace, and a fork gets no key. Run them against a workspace of
your own, which is how every builder works:

```bash
cd essentials/<app>
npm install
npx openbase deploy && npx openbase test
```

`npm install`, not `npm ci`. The lockfiles here pin the apps' own dependencies,
but not the SDK and the CLI: those come from a URL that always serves the newest
build, so a pinned hash would go stale with the next SDK release. `npm install`
resolves them; it rewrites the lockfile as it goes, and that rewrite does not
belong in a pull request unless the change is about a dependency. An install that
stops at `EINTEGRITY` is this and nothing worse — delete that app's
`package-lock.json` and install again.

A maintainer runs the same tests with the project's key before a change lands.

## What CI does check

On every pull request, without a workspace:

| Check | What it refuses |
|---|---|
| `node scripts/essentials/loop-calls.mjs` | a platform call inside a loop in an app's `server/` |
| `node scripts/tests/test-rules.mjs` | a test over 30 lines, 15 awaited steps, 2 settles, more than one `[S…]` scenario, or one that waits on real time |
| `node scripts/essentials/shared-copies.mjs` | copies of shared code that have drifted apart |
| `node scripts/essentials/contract-copies.mjs` | copies of a contract that have drifted apart |
| `node scripts/essentials/rules-core.mjs` | country rule packs that disagree with their core |
| `npm run typecheck -w <app>` | TypeScript errors |

The lists of exceptions beside those scripts only ever get shorter. Do not add
an entry to make a check pass: make the test or the code smaller.

## House rules

- **Few calls per action.** Every platform call is a round trip with a
  transaction of its own. Read what an action needs once and pass it on, read
  many records with one `list`, write together with `ctx.db.atomic`. A loop
  around a `ctx` call is a defect until shown otherwise.
- **No test is slow by design.** A slow test means slow code or too much data.
  Never raise a time limit and never wait on real time: settle the triggers or
  move the clock.
- **Every language.** No user-facing text in code — labels, placeholders, empty
  states, errors, notifications and store pages go through the app's strings,
  with every language the app ships filled in the same pull request. No locale
  pinned in code: dates, numbers, plurals and sorting follow the person's own.
- **No comments that restate the code.** Comments are for decisions and
  non-obvious behaviour.
- **One scenario per test**, at most one `[S…]` tag, about 30 lines.

## Pull requests

Say what changed and what you ran. A change to an app's behaviour updates that
app's `README.md` in the same pull request. A change to a contract an app
defines is a change other apps depend on: say which apps read it.
