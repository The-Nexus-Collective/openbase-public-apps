# Playbooks

The strategic brain of **OpenGTM**: products, target markets, competitors, structured ICP & buying personas, messaging angles with sourcing hints, and what the market taught the team. Every other GTM app writes and sources from it.

- **Product intelligence:** a product is a name and its website. Playbooks runs a timer-chained background research job (`researchInBackground`, strictly one `ctx.web.read` or `ctx.ai.text` step per tick, atomically locked to one active job per target via a unique key, bound to the target URL/version so results are discarded if the target changes, and subject to a 15-minute failure retry cooldown for transient failures — permanent address/permission refusals pass through the gateway reason, do not start a cooldown, and stop automatic briefing refreshes for that URL while still allowing explicit `researchProduct`). When a website cannot be read automatically, `upsertProduct` accepts `profileText` so a strategist or assistant can save a ready product profile directly with `profileSource: 'team'` (labelled as provided by the team and not verified from the website in briefings and prompts, rather than website-grounded). It reads the homepage and up to 11 key same-host subpages (at most 12 pages total: pricing, features, customers, product, solutions, security, integrations, comparisons, about; legal, login and career pages skipped; at most 12,000 characters per page). Page text is passed as delimited untrusted data; every claim must carry both its `sourceUrl` and a short verbatim `excerpt` verified against the exact supplied text for that URL, and gap labels are generated strictly in code from missing briefing sections. Legacy website profiles from older grounding formats are withheld from `getBriefing` (status `researching`) and queued for re-research with bounded concurrency.
- **Competitors & USP matrix:** `suggestCompetitors` runs a two-step background job (`ctx.web.search` + `ctx.ai.text`) proposing 3–8 competitors in status `suggested` without overwriting confirmed or dismissed decisions. Strategists confirm (`confirmCompetitor`, idempotent), dismiss (`dismissCompetitor`), or add manually (`addCompetitor`). `researchCompetitor` reads the competitor's site and pricing page via a timer chain and extracts positioning, audience, pricing, strengths and weaknesses with verbatim excerpt grounding (claims without a matching excerpt on the cited page are dropped). `buildUspMatrix` writes `markets.uspMatrix` strictly from confirmed competitors and the product profile, bound to their input signature; if a confirmed competitor changes/is dismissed or the linked product changes, the matrix is marked stale in the UI and withheld from `getBriefing` until rebuilt.
- **ICP & buying personas:** `deriveIcp` atomically writes a versioned structured ICP (`industries`, `sizes`, `regions`, `triggers`, `exclusions`) and 2–4 buying personas (`role`, `pains`, `objections`, `language`) stored in `icpVersions` as `suggested`. `confirmIcp` atomically commits the version status, personas and market pointer with expected-version checks (completing the pointer on retry after partial failure), saves edits made while confirming as a new revision without rewriting the suggested one, refuses stale suggestions (`409 conflict`), and is idempotent when confirming the current version again. Unconfirmed suggestions never reach `getBriefing` or drafts.
- **Markets & legal contact basis:** every market input across Playbooks accepts a market code (case-insensitive, e.g. `DE-PHYSIO`), record id, or `market@1` ref (unknown markets return a 400 listing valid codes). `upsertMarket` derives time zone and currency from the market's country when omitted (`DE` → `Europe/Berlin`/`EUR`, `ES` → `Europe/Madrid`/`EUR`; multi-timezone countries such as `US` require an explicit or inherited `timeZone`; never a silent US default for non-US countries). Opt-out markets require a physical postal address (CAN-SPAM) in both `upsertMarket` and `setMarketContactBasis`. Only workspace admins may set a non-consent `contactBasis` (non-admins creating a market always get `consent_required` regardless of input; non-admin updates omit `contactBasis` so concurrent admin changes cannot be reverted). Changing a market's `contactBasis` (`setMarketContactBasis` or admin `upsertMarket`) returns compliance notices when choosing `legitimate_interest` (cold email allowed) and when leaving `consent_required`.
- **Angle proposals & sourcing hints:** `proposeAngles` drafts testable messaging angles using the grounded product profile, confirmed ICP and personas, fresh USP matrix, confirmed competitors, Company Brain (`knowledge@1`), active facts/lessons and angle memory. Each proposal also stores sourcing hints (`placesTerms` ≤3 in the market language, `researchHints` ≤5, `audienceNote`) plus experiment metadata (`evidence`, `differsFrom`, `successCriterion`). Manual angles via `createMessage` and `updateMessage` also accept `successCriterion`. `getSourcingHints` (`message@1`) answers only for active angles in `testing` or `scaling`; draft, stopped and rejected angles return empty hints.
- **Angle evaluation & trust promotion hints:** outcomes are summed from the append-only `outcomes` journal. `evaluateAngles` and the daily 06:30 schedule propose scaling or stopping angles after `minSampleSends`. `getPromotionSuggestions` reads Pipeline's `lead@1.policyStats` and suggests raising a trust level where ≥90 % of ≥30 decisions were approved unchanged (with healthy delivery) without changing policies automatically.
- **Facts, lessons, budgets, app access and weekly council:** active facts and numbered lessons sync onto `market@1`; budgets require admin approval; `appAccessChoices` lists installed workspace apps with `id`, `slug` and `name` for `grantApps`; weekly council reviews capture decisions.

## GTM setup order (`gtmSetupStatus`)

Call `gtmSetupStatus` (optional `market` code or id) to see what is done, what is missing, and the `nextStep`:

1. **Playbooks — Product profile grounded** (`upsertProduct` with website or manual `profileText`, or `researchProduct` / `linkMarketProduct`)
2. **Playbooks — Target market configured** (`upsertMarket` / `setMarketContactBasis`: active market, legal contact basis, time zone, and physical postal address for `opt_out` markets)
3. **Playbooks — Competitors confirmed** (`suggestCompetitors` + `confirmCompetitor`, or `addCompetitor`)
4. **Playbooks — Competitive USP matrix fresh** (`buildUspMatrix`)
5. **Playbooks — ICP and 2–4 buying personas confirmed** (`deriveIcp` + `confirmIcp`)
6. **Playbooks — At least one messaging angle active in testing** (`proposeAngles` + `reviewAngleProposal`, or `createMessage` with `activateNow: true`)
7. **Playbooks — Workspace GTM apps authorized** (`appAccessChoices` to look up app ids, then admin `grantApps`)
8. **Pipeline — Trust policy and app access** (check Pipeline `appAccessChoices`, configure `grantApps` and `setPolicy`)
9. **Signals — Provider keys & admin approval** (check Signals `leadSourcingSetup`; enter provider keys on the Signals setup screen and have a workspace admin approve outside services)
10. **Signals — Sourcing plan & market budget** (check Signals `leadSourcingSetup`)
11. **Outreach — Mailboxes connected & healthy** (check Outreach `poolOverview`)
12. **Outreach — Active sequence & sending switch** (check Outreach `setupStatus` / sequences for this market, `createSequence`, and `poolOverview` / `setAutopilot` for the workspace sending switch)

## `market@1` & `message@1` for writers and sourcing

Optional action `market@1.getBriefing` (`apps: true`, held by `getMarketBriefing`), input `{ market, ensureProfile? }`, output:

```ts
{
  id, code, name, language, icpSummary,
  productName, productUrl,
  productProfileStatus: 'missing' | 'researching' | 'ready' | 'failed',
  productProfile, productProfileUpdatedAt, productProfileGaps, // null unless ready
  facts: { id, question, answer, source }[],
  lessons: { id, number, text, appliesTo, kind }[],
  factsBlock, lessonsBlock,
  icp?,         // present only when icpConfirmedAt is set
  personas?,    // present only when icpConfirmedAt is set (2–4 personas)
  competitors?, // up to 8 confirmed competitors: { name, domain, positioning, weaknesses }
  uspBlock,     // markets.uspMatrix (null until built from confirmed competitors)
  capacity?,    // { reportedAt, mailboxes, firstTouchSlotsPerDay } when reported via reportCapacity
}
```

Optional action `message@1.getSourcingHints` (`apps: true`, held by `getSourcingHints`), input `{ message }`, output:

```ts
{
  id,
  placesTerms: string[],   // up to 3 in market language
  researchHints: string[], // up to 5 in market language
  audienceNote: string | null,
}
```

Every GTM app keeps a byte-identical copy of `shared/contracts.ts`.

## Test

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts playbooks
```

`tests/intelligence.test.ts` covers timer-chained product and competitor research, malformed AI answers, citation grounding (dropping unsupported claims), the 12-page ceiling, stale ICP confirmation conflicts, idempotent confirmations, unconfirmed-data isolation from `getBriefing` and `getSourcingHints`, admin-only `contactBasis` changes, `lead@1.policyStats` promotion thresholds, and locale key parity across `en`, `de`, `pl`, `nb`.
