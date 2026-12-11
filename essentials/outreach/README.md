# Outreach

1:1 cold and warm email from a pool of the team's own mailboxes (Google and Microsoft, bought and warmed through InboxKit). InboxKit Google mailboxes sign in automatically through `ctx.externalMail` (the platform fetches each mailbox's app password from InboxKit) and read replies over InboxKit's HTTPS message API. Direct OAuth mailboxes still send and read over Gmail REST or Microsoft Graph. Every send goes to one recipient with an unsubscribe header and a suppression check first.

## How the autopilot sends

Once an admin turns the autopilot on (Settings), Outreach works on timers. Nobody has to keep a screen open.

```
enrolled ──(nextStepAt due, inside the market's hours)──▶ write the step (Playbooks briefing + Brain)
   ▲                                                      │  proposes it in Pipeline
   │                                                      ▼
   │                                                   drafted ──(Pipeline: pending)──▶ wait, check again next run
   │                                                      │
   │                                         (Pipeline: approved, mailbox has room)
   │                                                      ▼
   └──── next step after stepGapDays business days ◀── sent (1:1, unsubscribe header)
                                                          │
                     reply / bounce / unsubscribe ───────▶ stopped (replied, bounced, unsubscribed)
```

| Timer | Every | Does |
|---|---|---|
| `autopilotTick` | 5 minutes (1 minute while more is due) | Writes due steps, checks approvals (cold steps and queued warm emails), sends approved steps. A run handles a bounded batch; each mailbox sends at most one email per run, so a day's sends spread over the sending window. |
| `warmPollTick` | 5 minutes while queued warm mail awaits approval | Checks `lead@2.proposalStatus` on pending warm emails (and proposes pre-upgrade queued warm drafts) so delivery resumes automatically once approved. |
| `replyPollTick` | 12 minutes | Reads every connected mailbox for replies, bounces, auto-replies and unsubscribe answers (skipping completed receipts and pre-upgrade journal rows) and routes them through the unified durable reply handler. |
| `processInboundTimer` | on demand (`as: 'app'`) | Receives workspace mail handed off from `mail: 'received'` (`as: 'actor'`) so all Pipeline and Playbooks side-effects execute under the single `app` principal with matching idempotency keys. |
| `drainInboundReceipts` | hourly (`:17`) | Drains any unfinished inbound receipts after a crash or transient failure, reusing persisted effect inputs without duplicating side-effects. |
| `dailyCapacityReport` | daily 06:00 | Computes active sending mailboxes and daily first-touch slots per market (after subtracting follow-ups due in the next 24 hours, with a 25% floor) and reports them to Playbooks via `market@1.reportCapacity`. Also runs automatically after mailbox pool changes. |
| `autopilotWatchdog` | hourly (`:07`) | Re-arms sending, reply-check and queued warm-mail timers if a run was lost. |
| `dailyPoolSync` | daily 05:30 | Syncs domains, mailboxes and warm-up scores from InboxKit and continues any unfinished mailbox order follow-up. |
| `dailyCrmMaintenance` | daily 04:30 | Resumably maps stored legacy `lead@1` and `account@1` refs to `lead@2`, `person@1`, `organization@1` and `target-account@1`, and reconciles missed `person@1` `erased` events via `ctx.formats.changes('person@1')`. |
| `expireMailboxOrderTick` | 30 minutes after a quote | Expires unconfirmed sending mailbox quotes and clears saved registrant contact details. |
| `orderFollowupTick` | every 10 minutes (2 minutes when more than 3 mailboxes wait; up to 48 hours) | Syncs ordered mailboxes from InboxKit, checks automatic sign-in with `ctx.externalMail.check` (at most 3 per run), marks mailboxes connected and moves the order to `ready`. Also connects hand-bought InboxKit Google mailboxes after daily pool sync. |

Rules the autopilot keeps:

- **Reviewed angles only.** Sequence selection (`formChoices`), sequence creation, enrollment, drafting and dispatch (`deliverStep`, used by both `autopilotTick` and "Send now") require a valid `message@1` record in the sequence's market whose state is strictly `testing` or `scaling` (never `draft`, `stopped` or `null`). Immediately before dispatch, Outreach re-reads both the sequence (must be `active`) and its angle; if an angle moves to `stopped`, Outreach pauses the sequence (`pauseReason: note:angle_stopped`) and refuses to send.
- **Dossier-grounded drafting, strict validation & `noFit`.** Every first-touch draft loads the market briefing (`market@1.getBriefing` — product profile, confirmed ICP, personas, competitors/USP block, facts, lessons), the reviewed angle, organization details (`organization@1`), target-account summary (`target-account@1`) and fresh lead dossier facts (`lead@2.dossier`, always read live without an idempotency key). Cold drafting defers cleanly when the market briefing or lead dossier is unavailable. Draft output is strictly schema-validated (no raw-text fallback; malformed output fails the step for retry). Only dossier facts may be cited as recipient specifics; the facts used are stored in `draftFacts` and shown on both the sequence draft inspector and the person tab (`record:person@1`). When a lead is clearly outside the ICP, the drafter returns `noFit` and skips the lead with a stored reason. Follow-ups include prior thread touches, stay short and introduce one new angle per step.
- **Market binding & pre-send checks (cold and warm).** Enrollments (single and bulk) reject cold leads without a market or belonging to a different market. Immediately before every send — both cold sequence steps and warm 1:1 workspace emails — Outreach re-checks `lead@2.proposalStatus` (treating anything other than `approved`, including `blocked`, as do-not-send), the lead's own current market (cold delivery requires `lead.market === sequence.market` with no fallback; legacy marketless cold enrollments pause with `note:lead_market_missing` until a market is assigned), legal contact basis (`legalBasis`: cold email only for `opt_out` or `legitimate_interest`; warm mail strictly for `inbound`, `customer` or `consent`), and `lead@2.checkSuppression`. Pending and blocked warm emails appear on the Overview page with a manual send action and resume automatically once approved.
- **Hours.** Each sequence has sending hours and days, in the time zone of its market (market@1 `timeZone`). Defaults: 08:00 to 18:00, Monday to Friday. Follow-ups are due `stepGapDays` business days after the last send.
- **Rate.** At most 120 provider requests per minute per origin (Gmail, Graph, InboxKit).

## Unified reply handling

Inbound messages from both paths — polled sending mailboxes (`replyPollTick`) and workspace mail (`mail: 'received'` trigger, handed off to `processInboundTimer`) — execute under the single `app` principal through one shared handler keyed by a **provider-independent canonical receipt identity** (`normalized RFC 5322 Message-ID`, falling back to a SHA-256 hash of `from + date + subject + first body bytes` only when no Message-ID exists; provider message IDs are stored separately). Only messages arriving in a mailbox Outreach actually sent from and correlating to a real outbound touch (`In-Reply-To`/`References` to a sent message ID or matching `threadId`) mutate Pipeline. Each side-effect persists its exact input on `inboundReceipts` before calling Pipeline/Playbooks and writes `sendLog` idempotently by deterministic `dedupeKey`, while `drainInboundReceipts` resumes unfinished receipts hourly:

1. **Rule layer, then AI classifier:** Strips quoted replies, signatures (`--`, mobile footers) and forwarded sections before applying rules. Detects self-sends, structured delivery-status reports (`multipart/report`, DSN) tied to the recipient, explicit un-negated opt-out intent in newly authored text, and auto-reply headers before calling the classifier (`human_reply` + `positive`/`neutral`/`negative` sentiment, `auto_reply`, `bounce`, `unsubscribe`, `notification`, with confidence).
2. **Per-class actions & suppression safety:**
   - Explicit opt-out or high-confidence (`>= 0.85`) AI `unsubscribe` with an opt-out phrase in authored text, or a structured hard DSN tied to the recipient → `lead@2.suppress` (and `person@1.object` on unsubscribe), log touch (`lead@2.touch`, which also writes `activity@1` in OpenCRM), record angle outcome, stop all active enrollments.
   - Ambiguous AI `unsubscribe` (low confidence or no opt-out phrase in authored text) or AI `bounce` without a structured DSN → never auto-suppresses; records a `note` touch in Pipeline, flags the receipt for human review and holds active enrollments.
   - `auto_reply` → log `auto_reply` touch and keep the sequence running, pausing until the parsed return date (or 4 days when none is found).
   - `negative` human reply → log `negative_reply` touch and stop enrollments (no reply draft, no deal).
   - `positive` / `neutral` human reply → log `positive_reply` / `neutral_reply` touch, stop enrollments, record angle outcome, propose a strictly validated reply draft (`lead@2.propose`, kind `reply`) with **exactly one** `nextStep` (`offer_link`/`booking` using a configured link, `call_times` strictly in the future, or `answer_only` with no booking links or call times), and idempotently open one deal per lead in OpenCRM via `deal@2.open` (in the default pipeline's first open stage from `deal@2.pipelines`) when the lead has an organization or person ref.
   - `notification` → recorded on the receipt and ignored (sequences stay untouched).
3. **Visibility:** Classification, sentiment, reason and proposed next step appear directly on the person's Outreach tab (`record:person@1`), and active sequences show on the organization's Outreach tab (`record:organization@1`).
4. **Erasure:** Reacting to `person@1` `erased` (plus a daily `ctx.formats.changes('person@1')` reconcile), Outreach forgets `sendLog` journal entries via `ctx.db.forget` and purges personal copies across `enrollments`, `draftFacts`, `inboundReceipts`, `warmMessages`, `escalations` and `leadDeals`.

## Mailbox ramp

A new mailbox starts at 10 emails a day and adds 2 a day until it reaches its daily cap (default 30). It slows down on its own:

| Signal | Effect |
|---|---|
| warm-up score below 75, or at least 2 % bounces over 7 days (at least 10 sends, 2 bounces) | today's cap is halved |
| warm-up score below 50, or at least 3 % bounces (at least 20 sends, 3 bounces) | the mailbox sends nothing today |
| InboxKit InfraGuard alert | the mailbox is quarantined and admins are notified |

About 35 mailboxes at 30 a day give roughly 1,000 emails a day once all are ramped up, about two weeks after they start.

## Setting it up

1. **Admins** connect mailboxes on the Mailbox Pool / Settings page (or order new ones in the OpenBase assistant chat):
   - **InboxKit (optional):** Connect your InboxKit API key via the assistant's secure key card or *Settings → Connections → REST API* (base URL `https://api.inboxkit.com/v1`, auth style `Bearer token`, test path `/api/workspaces/list`), grant that connection to **Outreach**, and approve `https://api.inboxkit.com` and `smtp://smtp.gmail.com` on the approval cards in chat or under *Admin → Outgoing requests*. Your InboxKit workspace ID is detected automatically on the first sync. Outreach never stores the InboxKit API key or mailbox app passwords in app records. The platform injects `Authorization: Bearer ...` for InboxKit and fetches each mailbox's app password on demand when sending. Scheduled `dailyPoolSync` skips cleanly when InboxKit is not in use or disconnected.
   - **Order domains and Google mailboxes in chat:** Once InboxKit is connected, an admin can search available separate sending domains (`searchSendingDomains`), request a live 30-minute quote with 1 to 5 Google Workspace mailboxes and warm-up enabled (`quoteSendingMailboxes`), and confirm the purchase directly on the `mailboxOrder` card in chat (`placeSendingOrder`). That action re-checks live prices, locks the order before calling InboxKit once, clears registrant contact details right away, and refuses connected external agents.
   - **Automatic sign-in for InboxKit Google mailboxes:** No Google Cloud setup is needed. Once an admin approves `smtp://smtp.gmail.com`, Outreach verifies sign-in for newly ordered and hand-bought InboxKit Google mailboxes with `ctx.externalMail.check` (at most 3 checks per run), marks them connected, sends with `ctx.externalMail.send` (at most 3 sends per run), and reads replies through InboxKit's HTTPS message API. Existing warm-up rules still govern when a connected mailbox begins sending.
   - **Direct mailbox list:** Or paste mailboxes one per line (`address, sender name, refresh token, daily cap`). Direct Gmail and Microsoft OAuth tokens stay admin and app restricted on each mailbox record.
2. Install OpenCRM, Playbooks and Pipeline (the OpenGTM bundle) and create a market in Playbooks with its time zone, consent basis and postal address.
3. In **Pipeline**, give `cold_step_1` (or the proposal kind a sequence uses) a trust policy that approves automatically, with a daily cap of at least the planned volume (for example 1,000). Without it, every email waits for a person to approve it in Pipeline.
4. Grant Outreach read/call access to OpenCRM (`organization@1`, `person@1`, `deal@2`), Playbooks (`market@1`, `message@1`) and Pipeline (`target-account@1`, `lead@2`), so the autopilot can read people, organizations, leads, market briefings and approvals while nobody is signed in.
5. Preview 2–3 sample emails for real Pipeline leads (`previewDraft`) to check tone, style and length, then create the sequence, add a whole market or a selection of leads, and turn the autopilot on in Settings.

## Known limits

- **One-click unsubscribe.** Every email carries `List-Unsubscribe` with a `mailto:` address on the sending mailbox and an opt-out line in the footer. A per-recipient HTTPS one-click link (RFC 8058) needs the platform to pass a link's query or path to the app's hook; that block does not exist yet.
- **Brain search.** knowledge@1 search is not open to app-run triggers. The autopilot still asks; when Brain does not answer, the draft rests on Playbooks, Pipeline and the sequence's step briefs.
- **Legacy `deal@1` refs and pre-upgrade `sendLog` rows.** Daily stored-ref reconciliation (`dailyCrmMaintenance`) maps stored legacy `lead@1` and `account@1` refs onto `lead@2`, `person@1`, `organization@1` and `target-account@1` via Pipeline's `legacyLead` / `legacyAccount` fields. Existing `deal@1` refs stored on `leadDeals` / `inboundReceipts` remain as they are (new deals open on OpenCRM's `deal@2` and populate `dealV2Ref`), and immutable pre-upgrade `sendLog` journal entries keep their original `leadRef` while new entries write `leadV2Ref`, `personRef` and `organizationRef`.

## Tests

```
DATABASE_URL=postgres://… npx tsx scripts/essentials/test.ts outreach pipeline
npx tsx scripts/essentials/publish.ts --dry-run outreach
```
