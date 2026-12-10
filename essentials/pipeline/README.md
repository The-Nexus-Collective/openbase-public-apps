# Pipeline

Revenue hub of OpenGTM: deduplicated accounts and leads, append-only signal, touch and stage journals, workspace suppressions, per-market trust policies with rehab, personal lead/account dossiers, a unified approval queue, Deal Rooms and video call intelligence.

## Contracts held

Pipeline holds three OpenGTM contracts (configured under **Guardrails → App Permissions**):

| Contract | Collection | Actions held |
|---|---|---|
| `account@1` | `accounts` | `upsert`, `signal`, `addFacts` |
| `lead@1` | `leads` | `ingest`, `touch`, `propose`, `suppress`, `checkSuppression`, `proposalStatus`, `dossier`, `checkDomain`, `policyStats` |
| `deal@1` | `deals` | `open`, `log` |

Pipeline asks for `market@1`, `message@1` (Playbooks) and `knowledge@1` (Brain). Companion apps need explicit admin grants: background read (`readers`), contract write/query calls (`callers`), and a separate explicit grant (`dossierReaders`) before reading personal dossier facts via `lead@1.dossier`.

## Approval queue and consent rules

- Every proposed outbound touch (`proposeTouch`) checks global email/domain suppressions (including expiry), the lead's status and the target market's `contactBasis`.
- **Consent.** Cold email fails closed: it is allowed only when the lead's market is readable and its `contactBasis` is explicitly `opt_out` or `legitimate_interest` (otherwise blocked with `market_unavailable`). When `contactBasis` is `consent_required` and the lead has no recorded consent (`consent`, `inbound`, `customer`), the email proposal is answered `blocked` (never sent, including for older Outreach versions) and Pipeline creates a separate manual task in the queue with channel `linkedin` (if the lead has a LinkedIn URL) or `call`.
- **Guarded proposal transitions and re-checks.** Proposals change status exclusively through guarded server actions (`proposeTouch`, `decideProposal`, `markProposalExecuted`) and the `vetoWindowExpired` timer — never through direct collection writes or transitions. Market contact basis, channel, suppression, the current effective trust policy and the daily send cap (`sent` touches by send day plus executed proposals by execution day) are re-evaluated on `decideProposal`, on `vetoWindowExpired` (only when the proposal is still pending and its stored veto deadline matches the timer's and has elapsed), on `getProposalStatus` for approved proposals (returning `blocked` with `daily_cap` when the effective cap is reached), and before `markProposalExecuted`. Suppression block reasons store only a reason code and generic text, never recipient email addresses or domains.

## Trust policies and rehab

Policies live on **Guardrails → Trust Policies**, scoped per market with a workspace fallback (existing policies act as the workspace fallback):

| Level | Behaviour |
|---|---|
| `manual` | Every proposal waits for an Account Executive to approve, edit or reject it. |
| `veto_15m` | Queued for a configurable veto window (`15`–`240` minutes, default `15`) and approved on expiry if still allowed and under daily cap. Changing the veto duration or switching to `manual` reschedules or cancels pending veto timers. |
| `auto` | Approved immediately up to the policy's daily cap; overflow queues for manual review. |

- **Rehab.** Evaluated per market and channel on a daily schedule (`06:00`, which also migrates legacy rehab policy rows and reconciles stale domain claims on closed/suppressed leads) and on every `bounced` or `unsubscribed` touch, serialized with optimistic concurrency (`expectedVersion`). Configured policies remain untouched: effective trust (`manual`) and effective daily cap (`min(dailyCap, 10)`) are derived from the single `rehabStates` record per market and channel, and editing a policy during rehab never clears active rehab. Over the trailing 7 days with at least `20` sends, a bounce rate `>= 3.0 %` or unsubscribe rate `>= 2.0 %` enters rehab, pulls pending veto drafts back to manual review (cancelling timers and clearing deadlines) and records the reason. After `>= 30` clean sends (`< 3.0 %` bounce and `< 2.0 %` unsubscribe), rehab ends and the configured trust level and daily cap take effect again.
- **Promotion stats.** `getPolicyStats` reports 30-day **human** decisions (approved unchanged, approved edited, rejected) by decision time and full-window sends, bounces and unsubscribes per market for Playbooks.

## Domain eligibility and 90-day contact cap

`checkDomain` evaluates complete workspace data (no 500-row scan limits):

1. Global domain suppression (`suppressed`)
2. Market or workspace blocklist of domains and Google Places types (`blocked`)
3. Active lead or customer account already in Pipeline (`in_pipeline`)
4. Cooldown after negative reply or historical inbound relationship (`cooldown`)
5. Outbound `sent` touch to the domain within the last 90 days (`contacted_90d`)

`ingestLead` re-evaluates domain eligibility and claims the domain atomically (`activeDomainClaim` unique key) so concurrent sourcing plans racing for the same domain create at most one lead. Closing or suppressing a lead releases `activeDomainClaim` in the same write/transition, and the daily sweep reconciles any stale claims on closed or suppressed leads.

## Personal dossier

Sourced research facts (proof of attention, mirroring phrases, specifics, owner/role, triggers) are stored in the restricted `dossierFacts` collection (`classification: 'personal'`):

- Text, source URL and collector are marked `sensitive: 'personal'` so personal excerpts stay out of change history.
- Readable only by the lead/account owner, Revenue Analysts (`role:analyst`), workspace admins and apps with the dedicated `dossierReaders` grant; never searchable by all workspace members.
- `lead@1.dossier` returns only that lead's facts plus account-level facts (`subjectKey: account:<id>`), never mixing contacts of the same company.
- Positive, neutral and replied touches (`positive_reply`, `neutral_reply`, `replied`) stamp `lead.dossierRequestedAt` to trigger a refresh; `negative_reply` closes the open lead and sets cooldown; `auto_reply` leaves stage unchanged.
- Erasing a lead or account (`eraseDossier` or delete/purge triggers) drains and permanently purges all live and soft-deleted dossier rows — and erasing an account also purges facts stored under all of its leads.

## Tests

```
DATABASE_URL=postgres://… npx tsx scripts/essentials/test.ts pipeline
npx tsx scripts/essentials/publish.ts --dry-run pipeline
```
