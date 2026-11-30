# Outreach

1:1 cold and warm email from a pool of the team's own mailboxes (Google and Microsoft, bought and warmed through InboxKit). Mail leaves over Gmail REST or Microsoft Graph, one recipient per message, with an unsubscribe header and a suppression check before every send.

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
| `autopilotTick` | 5 minutes (1 minute while more is due) | Writes due steps, checks approvals, sends approved steps. A run handles a bounded batch; each mailbox sends at most one email per run, so a day's sends spread over the sending window. |
| `replyPollTick` | 12 minutes | Reads every connected mailbox for replies, bounces and unsubscribe answers, and stops those enrollments. |
| `autopilotWatchdog` | hourly | Re-arms the two timers if a run was lost. |
| `dailyPoolSync` | daily 05:30 | Pulls domain and mailbox health from InboxKit. |

Rules the autopilot keeps:

- **Approval.** A step is sent only when its Pipeline proposal is `approved`. Approval by a Pipeline trust policy counts the same as a person's. Pending, rejected or expired proposals are never sent.
- **Hours.** Each sequence has sending hours and days, in the time zone of its market (market@1 `timeZone`). Defaults: 08:00 to 18:00, Monday to Friday. Follow-ups are due `stepGapDays` business days after the last send.
- **Suppression.** Before every send Outreach asks Pipeline whether the address is suppressed; if it is, the enrollment stops. Without an answer from Pipeline nothing is sent. Consent and the open stage are checked when people are added, and Pipeline's suppression feed stops enrollments in between.
- **Rate.** At most 120 provider requests per minute per origin (Gmail, Graph, InboxKit).

## Mailbox ramp

A new mailbox starts at 10 emails a day and adds 2 a day until it reaches its daily cap (default 30). It slows down on its own:

| Signal | Effect |
|---|---|
| warm-up score below 75, or at least 2 % bounces over 7 days (at least 10 sends, 2 bounces) | today's cap is halved |
| warm-up score below 50, or at least 3 % bounces (at least 20 sends, 3 bounces) | the mailbox sends nothing today |
| InboxKit InfraGuard alert | the mailbox is quarantined and admins are notified |

About 35 mailboxes at 30 a day give roughly 1,000 emails a day once all are ramped up, about two weeks after they start.

## Setting it up

1. **Admins** add mailboxes on the Mailbox Pool page: sync from InboxKit, or paste one per line (`address, sender name, refresh token, daily cap`). Credentials are visible only to admins and the app.
2. Install Playbooks and Pipeline (the GTM bundle) and create a market there with its time zone, consent basis and postal address.
3. In **Pipeline**, give `cold_step_1` (or the proposal kind a sequence uses) a trust policy that approves automatically, with a daily cap of at least the planned volume (for example 1,000). Without it, every email waits for a person to approve it in Pipeline.
4. Grant Outreach read access to Playbooks and Pipeline, call access to Pipeline's `propose` and `proposalStatus`, and add Outreach to the apps allowed to report outcomes and fetch briefings in Playbooks' permissions, so the autopilot can read leads, the market briefing (product profile, confirmed facts, lessons) and approvals while nobody is signed in.
5. Create a sequence, add a whole market or a selection of leads, and turn the autopilot on in Settings.

## Known limits

- **One-click unsubscribe.** Every email carries `List-Unsubscribe` with a `mailto:` address on the sending mailbox and an opt-out line in the footer. A per-recipient HTTPS one-click link (RFC 8058) needs the platform to pass a link's query or path to the app's hook; that block does not exist yet.
- **Brain search.** knowledge@1 search is not open to app-run triggers. The autopilot still asks; when Brain does not answer, the draft rests on Playbooks, Pipeline and the sequence's step briefs.

## Tests

```
DATABASE_URL=postgres://… npx tsx scripts/essentials/test.ts outreach pipeline
npx tsx scripts/essentials/publish.ts --dry-run outreach
```
