# Signals

Market, account, intent and PLG intelligence engine for the **OpenGTM** suite (`essentials/bundles/gtm.json`).

- **Waterfall TAM enrichment:** Combines admin-approved firmographic APIs via OS REST API key connections (`ctx.connectors.request`), live website crawling (`ctx.web.read`) and `Brain` (`knowledge@1`) into structured ICP dossiers in batched timer chains (`BATCH = 20`).
- **Community, social, job & champion listening:** Monitors communities, forums, job boards and former-champion role changes via `ctx.web.search`, separating genuine buying intent from noise and routing social replies through the central `Pipeline` approval queue (`lead@1.propose`).
- **PLG & session-replay bridges:** Captures self-serve product milestones (PQA) and privacy-masked session-replay friction links via signed `ctx.hooks` plus OS-governed statistics consent snippets (`ctx.hosting.snippets.set`), enriching `account@1` and `lead@1` records directly.
- **Lead sourcing & cited dossiers:** Keeps a demand-sized pool of fresh, verified, dossier-ready leads in `Pipeline` per market, active messaging angle (`message@1`) and source (*Lead sourcing*). See below.

## Lead sourcing

Signals discovers target businesses and contacts for each `(market, angle, source)` plan, verifies emails with MillionVerifier, builds a cited dossier for every lead and hands leads over to Pipeline within per-market EUR spend caps.

**Providers (OS key connections).** Signals never stores third-party API keys in its own records. Every external provider is called through `ctx.connectors.request` (`connectors: ['http_api']`), with credentials kept in the workspace's OS REST API key connections and each origin approved by a workspace admin under *Admin, Outgoing requests*:

| Service | Used for | Base URL | Auth style | Calls |
|---|---|---|---|---|
| Google Places | finding local businesses by search term and locality (and optional enrichment for LLM research) | `https://places.googleapis.com` | Header `X-Goog-Api-Key` | `POST /v1/places:searchText` (≤20 per page, ≤3 pages per query, field mask) |
| MillionVerifier | checking an email address exists before ingest | `https://api.millionverifier.com` | Query parameter `api` (injected by the OS; app URLs never contain `api=`) | `GET /api/v3/?email=<email>&timeout=10` (15 s timeout, 1 per tick) |
| Apollo (optional) | B2B people search and business email reveal | `https://api.apollo.io` | Header `x-api-key` | `POST /api/v1/mixed_people/api_search`, `POST /api/v1/people/bulk_match?reveal_personal_emails=false` |
| Firmographic Enrichment API (optional) | waterfall TAM enrichment (`enrichmentEndpoint`) | Configured endpoint base URL | Bearer token (`Authorization: Bearer`) | `GET <enrichmentEndpoint>?domain=<domain>` |

To connect a provider, save its key using the assistant's secure key card or under *Settings → Connections → REST API* with the base URL and auth settings above, grant the connection to **Signals**, and ask a workspace admin to approve its origin under *Admin → Outgoing requests*. Background runs needing an unconnected provider pause cleanly (`needs_setup`) until the connection is granted and approved.

Bouncer has been removed and replaced by MillionVerifier.

**Plans per market × angle × source.**
- `sourcingPlans` is unique on `[marketRef, messageRef, source]` (`places`, `llm_research`, `apollo`). Market, source and assigned messaging angle are immutable on existing plans (legacy plans without an angle stay paused until assigned one).
- New and resumed plans require an active `message@1` angle from Playbooks (`testing` or `scaling`). Continuation steps revalidate that the angle is still active and the market still exists.
- Places and Apollo plans run every morning on a daily timer; `llm_research` plans run weekly via the `weeklyLlmResearch` schedule trigger (`scheduleSlotKey` prevents duplicate runs if the weekly schedule is replayed).
- Sourcing runs in every market (`opt_out`, `legitimate_interest`, and `consent_required`). Leads keep the market's non-consented basis (never upgraded to `consent`); cold-email sending rules and call/LinkedIn task conversion live in Pipeline.

**Google Places sourcing flow (bounded timer steps, ≤1 paid call per tick).**
1. **Query and locality resolution (persisted init phases):** Resolves search terms (`init_queries`) and ~25 cached market localities (`init_localities`) in separate ticks so each tick makes at most one model call. Uses `message@1.getSourcingHints` when available (or derives 1–3 concise local-language category terms via `openbase:fast` from the angle and market ICP), caches major cities in `marketLocalities`, and rotates queries and localities in a locality-major search plan.
2. **Places page fetch (1 page per tick):** Reserves market EUR budget before fetching, fetches at most 20 results (≤3 pages per query) and persists candidates under `places:<placeId>` *before* advancing the cursor, so pagination replay is idempotent.
3. **Gates in order:** Operational business → valid public website → not a platform domain (`facebook.com`, `instagram.com`, `linktr.ee`, `google.com`, `wa.me`, `whatsapp.com`, …) → not blocked → `lead@1.checkDomain` (`in_pipeline`, `cooldown`, `contacted_90d`, `blocked`, `suppressed`). If `checkDomain` is unavailable (`none` or error), candidates are held (`outcome: 'held'`) and rechecked in a bounded batch on later runs.
4. **Contact extraction (1 `ctx.web.read` per tick, `mainContent: false`):** Reads the homepage and up to 4 same-host contact/legal pages. Enforces that every fetched page's `finalUrl` stays on the approved registrable business domain (shared hosting suffixes such as `github.io`, `wixsite.com`, `jimdofree.com`, `squarespace.com`, `wordpress.com`, `netlify.app`, `vercel.app`, `pages.dev`, `myshopify.com`, `carrd.co`, etc. are treated as private suffixes where only the exact host matches; cross-domain redirects are rejected with `redirected_domain`). Distinguishes `limit`/`forbidden` (stops run, keeps candidates) and transient read failures (`retry` / `read_failed`) from readable pages without an address (`no_email`). Extracts `mailto:` and deobfuscated `(at)`/`(dot)` emails from Markdown and links, runs one `openbase:fast` pass for owner name/role grounded strictly in `<untrusted_web_page>` contact evidence (no AI-only email fallback; owner attached only when linked to the chosen email), and ranks candidates with `pickBestEmail`.
5. **Verification → Dossier → Ingest:** Advances at most one MillionVerifier check per tick (re-arming the timer for the next) and persists each verdict *before* dossier/ingest so crashes never cause a second paid check. HTTP 429 and timeouts keep candidates as `retry` rather than marking them `invalid`. Every verified lead then receives a cited dossier before ingest.

**Weekly agentic LLM web research (`source: 'llm_research'`).**
- Runs weekly per active plan (deduplicated per UTC ISO week via `scheduleSlotKey`) and on demand, executing **at most one paid step per timer tick**. Raw page excerpts, search snippets and candidate working data are stored only in the initiator/admin/app-restricted, expiring `sourcingRunWorkspaces` collection and cleared on completion, failure, cancellation and erasure; member-readable `sourcingRuns.runState` holds only phase, counts and non-personal status.
- Searches and reads live web pages via `ctx.web.search` and `ctx.web.read` for at most `researchMaxRounds` (default/ceiling 8) rounds within both the plan's per-run EUR cap (`researchRunCapCents`) and the market's daily/monthly EUR caps. Every phase (planning, search, read, emission, judge) reserves against the run cap and evidence collection stops while enough room for emission + judge remains.
- Wraps page text as untrusted data inside `<untrusted_web_page>` tags. Every claim must cite an actually-read URL AND carry a short verbatim excerpt (6–240 chars) that occurs (whitespace/case-normalized) in that exact page's read text; unsupported claims are dropped.
- Runs a **fail-closed judge model** over redacted claim + excerpt evidence keyed by stable `candidateId`, requiring exactly one verdict per candidate (missing or duplicate verdicts reject). If the judge fails, times out or returns invalid JSON, the run stops with zero leads kept; rejected leads are dropped (`judge_rejected`).
- Kept leads pass through optional Google Places lookup (when configured), the shared W2 gates, website contact extraction, MillionVerifier verification and lead dossier synthesis before ingest with the plan's `message` angle.

**Lead dossiers, refresh & erasure.**
- Every sourced lead (Places, LLM research and Apollo) goes through `advanceDossierStep` (one paid step per tick, ≤3 rounds, €0.15 per-lead cap) to produce structured `DossierFact` entries (`proof_of_attention`, `mirroring_phrase`, `specific`, `owner`, `role`, `trigger`, `firmographic`) grounded by a verbatim excerpt occurring in the exact read page for `sourceUrl`.
- Contact-specific/personal facts (`owner`, `role`, and any fact naming or describing a person) are written only to the lead (`lead@1.ingest.dossier`), never copied to the account (`account@1.addFacts`), so lead erasure leaves no second copy. Only company-scoped facts go to `account@1.addFacts`.
- Trigger `onLeadChanged` listens to `lead@1` `changed` events and binds every refresh to the lead's captured `dossierRequestedAt`. Immediately before every write to Pipeline (`account@1.upsert` and `account@1.addFacts`), Signals re-reads `lead@1` and aborts (marking the refresh `superseded` with zero writes) if the lead is gone, deleted, suppressed, or its `dossierRequestedAt` no longer matches the captured value.

**Demand-based allocator & per-market EUR caps.**
- Before sourcing, `computePlanAllocation` reads `market@1.getBriefing` (for reported `capacity`: `mailboxes` and `firstTouchSlotsPerDay`) and pages through fresh, unsuppressed, **dossier-ready** leads in Pipeline (capped at 4 pages × 100 = 400 rows to stay inside the gateway's 500-record window) until the ready target is reached or results are exhausted. If the 400-row window is exhausted without reaching the target while more rows remain, the pool is treated as having enough unprocessed leads for this tick (no error, no extra sourcing); a real read failure aborts the allocation tick instead of counting as zero.
  - No capacity report (`capacity` absent): falls back to the plan's target and caps.
  - `mailboxes === 0`: seeds at most 10 fresh leads (`SEED_POOL_SIZE = 10`).
  - `firstTouchSlotsPerDay === 0`: sources 0 leads.
  - Otherwise: `gap = max(0, firstTouchSlotsPerDay × bufferDays − freshPool)`, split across active plans in the market by Laplace-smoothed explore/exploit weights (equal split when no outcomes are recorded).
- `marketBudgets` (period-keyed `day:YYYY-MM-DD` and `month:YYYY-MM` counters so concurrent cross-midnight/month-end retries never erase booked spend) and `budgetReservations` enforce configurable per-market daily and monthly EUR caps (`saveMarketBudget`). Every paid call reserves an authoritative upper bound (`max(gatewayPrice, estimate)`) atomically via `ctx.db.atomic` + `expectedVersion` **before** dispatch and settles with its actual charge after, including billed `invalid_answer` errors.

**Funnel and personal data.**
- Each step posts one entry to the `sourcingTally` journal tracking the full funnel (`found` → `gatesPassed` → `emailsFound` → `verified` → `dossiersReady` → `added`, plus `dropped`, `lookups`, `pages`, `steps`).
- `sourcedPeople` keeps provider keys, email hashes, company domains, verdicts and dossier status/timestamps. `email`, `name`, `workState`, `dossierRefreshes.refreshState` and `sourcingRunWorkspaces.workingData` are marked `sensitive: 'personal'` and cleared once settled. No personal data or API URLs are logged.
