# Signals

Market, account, intent and PLG intelligence engine for the **OpenGTM** suite (`essentials/bundles/gtm.json`).

- **Waterfall TAM enrichment:** Combines admin-approved firmographic APIs (`ctx.http.fetch`), live website crawling (`ctx.web.read`) and `Brain` (`knowledge@1`) into structured ICP dossiers in batched timer chains (`BATCH = 20`).
- **Community, social, job & champion listening:** Monitors communities, forums, job boards and former-champion role changes via `ctx.web.search`, separating genuine buying intent from noise and routing social replies through the central `Pipeline` approval queue (`lead@1.propose`).
- **PLG & session-replay bridges:** Captures self-serve product milestones (PQA) and privacy-masked session-replay friction links via signed `ctx.hooks` plus OS-governed statistics consent snippets (`ctx.hosting.snippets.set`), enriching `account@1` and `lead@1` records directly.
- **Lead sourcing:** Keeps a number of fresh, not yet contacted leads ready in `Pipeline` for each market (page *Lead sourcing*). See below.

## Lead sourcing

Signals finds people who fit a market, checks their business email and adds them to Pipeline, every morning and on request.

**Providers.** There is no connector for people search, so Signals calls two services through `ctx.http`, each with an admin-approved origin:

| Service | Used for | Calls | Cost |
|---|---|---|---|
| Apollo (`api.apollo.io`) | finding people, revealing their business email | `POST /api/v1/mixed_people/api_search` (free, 25 per page, at most 500 pages), `POST /api/v1/people/bulk_match?reveal_personal_emails=false` (10 per call) | credits Apollo reports in `credits_consumed` |
| Bouncer (`api.usebouncer.com`) | checking an address exists | `GET /v1.1/email/verify` | one per check |

Both keys go in headers, never in an address. (MillionVerifier only takes its key in the query string, so it is not used.)

**Who sets what.**
- A workspace admin pastes both API keys and the daily budget of paid lookups under *Providers* (`configureLeadSourcing`) and allows both origins under *Admin, Outgoing requests*.
- A Signals Analyst picks a market and says whom to look for: job titles, seniority, industries (from Apollo's list), regions and company sizes. The *Suggest* button proposes this from the market's customer profile in Playbooks. The analyst also sets how many fresh leads to keep ready and whether addresses the check cannot confirm (catch-all, risky) are left out or added. The search is shown in plain words.

**A run.** The daily run is a timer at 05:00 UTC (`dailySourcing`). A run started by hand uses the same steps (`sourcingStep`, one search page and one reveal batch per step, because a trigger run has 2 minutes). Each run:
1. Counts the market's leads in Pipeline that are still *new* and needs only the difference to the target. It stops at once if the pool is full.
2. Retries addresses an earlier run could not check, before it buys anything new.
3. Reads the next search page. Each market remembers its page, so the next run reads on. It keeps people whose title fits and for whom Apollo holds an email, and skips anyone Signals has seen before.
4. Reveals only as many people as are still needed and as the budget pays for.
5. Leaves out personal mailboxes, companies outside the chosen industries and addresses already in Pipeline (a `lead@1` lookup by email). It also asks Pipeline's suppression check (`checkSuppression`).
6. Checks each remaining address with Bouncer: `deliverable` is valid; `undeliverable` and disposable domains are invalid; `risky` on an accept-all domain is catch-all; other `risky` is risky. Catch-all and risky are added only when the market allows them. An address Bouncer does not answer for is retried up to three times, then left out as unverifiable.
7. Hands each lead over through `account@1.upsert` and `lead@1.ingest`, with source `signals_sourcing` and the market's legal basis (`opt_out` or `legitimate_interest`). It adds a `lead_sourced` signal that carries the email verdict. Pipeline's own suppression still applies on ingest.

Markets whose contact basis is `consent_required` get no sourced leads: people found through a search have not consented.

**Budget.** Every revealed email and every email check counts as a paid lookup. The run stops when today's budget, shared by all markets, is used up. Each step posts one entry to the `sourcingTally` journal, and a run's counts and the lookups of a day are balances of it.

**Personal data.** `sourcedPeople` keeps, for each person found, a provider id, a hash of the email, the company and the verdict, so that nobody is bought twice. Email and name stay only while a check is waiting to be retried. Nothing is logged.

**Trade-offs and limits.**
- `ctx.formats` calls need a person, so the morning run runs as the person who last saved or resumed the market (shown on the market). If that person loses the Analyst role, the run stops and says so.
- For the same reason, analysts can read the two API keys, as they already can the enrichment key. The screens never show them.
- The test fake for other apps' records ignores `state`, so counting fresh leads is unit tested only.
