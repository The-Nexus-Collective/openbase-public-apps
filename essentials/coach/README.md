# Coach

Private AI sales coach plugin for OpenMeet (`essentials/meet`). Coach asks for `meeting@1` (plus optional `deal@1`, `account@1`, `market@1`, and `knowledge@1`), renders a `record:meeting@1` surface inside OpenMeet's live call side panel (`captions: true`), and adds a `nav:meeting@1` sidebar entry for coaching sessions, reports, team briefs, and private notes.

## How it works

- **Private live coaching** — A workspace member turns Coach on for themselves inside a live OpenMeet call after confirming consent. Only the coached person sees the panel, cards, lines, notes, and reports (`owner: 'person'`, `classification: 'personal'`).
- **Context snapshot** — At start, Coach resolves the live `meeting@1` occurrence (`occurrence({ meeting, at })`), stores its `session` id as `occurrence`, and freezes a context snapshot from the meeting title and guests, call goal, private notes, optional linked deal/account, `market@1` briefing (confirmed facts as `approved`, profile/lessons as `research`), up to 5 `knowledge@1` hits, and the selected team brief. Conflicts between the brief and approved facts become non-blocking warnings; the brief wins.
- **Writer lease and gated live cards** — Only the window holding the 30-second writer lease appends caption batches (`addCoachLines`, idempotent per batch) and triggers `coachTick` (guarded by a 6/min rate limit, 45s + 4 lines automatic cool-down, and atomic `tickClaim` / `stateVersion`). Every candidate card passes the deterministic gate (length, sentence count, transcript evidence, source validity, approved/brief requirement for pricing/money, no duplicates).
- **Actor timer and post-call report** — Each live session runs an `as: 'actor'` timer (key = session id) checking `occurrence({ meeting, session })` every 10 minutes. It ends the session on `ended`, after 15 minutes without lines/heartbeat (`lastSeenAt`), or immediately without a report (`status: 'failed'`, `error: 'forbidden'`) on `forbidden`. After the end, while `transcript.status` is `recording` or `processing`, it re-checks after 5 seconds at first, then a fifth of the time waited so far up to 5 minutes (giving up at 45 minutes), then builds one evidence-bound report under a 5-minute `reportClaim` + `reportUntil` takeover lease using paged occurrence passages (`source: 'transcript'`) or captured caption lines (`source: 'captions'`).
- **CRM push & retention** — From the report, the person explicitly pushes agreed next steps to `deal@1` `log` and agreed facts to `account@1` `addFacts`. A daily `as: 'app'` purge timer deletes and purges sessions older than 180 days with their lines, cards, and reports.

## Tests

From `essentials/coach`:

```bash
npm install
npx tsc --noEmit
npx vitest run
```

Platform integration tests run when `OPENBASE_TEST_URL` is set (`npx tsx scripts/essentials/test.ts coach` from the repo root).
