# Approvals

Approvals for every app of a workspace ([ADR 0009](../../docs/adr/0009-approvals-across-apps.md)).
It defines and holds `approval@1`: a calling app asks as itself about one of
its records, Approvals runs the steps the workspace set up, and the calling
app hears the result through the contract's events.

## What people do

- **Inbox** (`/`): what to decide, one's own requests and those about one,
  what one watches as an observer, what one decided; approval admins also
  see every open request with how many escalated.
- **Request** (`/requests/:id`): summary, confidential lines for those who
  decide, the steps with who is asked, substitutes and escalation, the
  trail, and Approve, Reject or Withdraw.
- **Delegations**: hand one's approvals to a substitute for a period, for
  some calling apps or all. Approval admins set them for others too.
- **Settings** (`/settings`, approval admins; `/policies`, `/roles` and
  `/apps` still open it): HR Time's setup checklist at the top until an
  approval admin marks the setup done for everyone (`setup`, `finishSetup`):
  allow the apps, let Approvals read managers and teams in HR Core, roles,
  policies, each with when it is needed and when to skip it and an "Open"
  button. Then three areas, the app's own first: **Policies** (steps per
  calling app and kind; the kind and a step's condition chosen by name from
  what the app named, a step's HR Core sources, roles, people and escalation
  each as one multi-select row), **Roles** (named groups of people) and,
  last, **Apps** (one table: which apps ask, which may, how many policies).
  Terms (policy, kind, step, any or all, escalation, observers, condition,
  roles, approval admins) are explained behind each section's info button.
  Deleting a policy or a role, ending a delegation and every decision say
  first what they do.

## How a request runs

0. A calling app names its kinds, the attributes it sends with them and the
   values of a word attribute, in every language it speaks (`approval@1`
   `describe`, optional, as itself; OPEN-267 #23). HR Leave, HR Time, HR Core
   and HR Payroll data do so right before they ask, without an idempotency
   key, so a refusal (not yet allowed) is not kept. Approvals keeps them in
   `kinds`, and learns a kind and its attribute keys from every request too,
   so a kind an app never named is offered by its word.
1. The calling app asks from a trigger or schedule `as: 'app'`
   (`approval@1` `request`), with `subject`, `requestedBy`, `kind`,
   `target`, `title`, `summary`, `attributes`, and optionally `records`,
   `observers` (people who read without deciding, as the caller scopes
   them), `escalation` (whom a step that names nobody escalates to, as the
   caller scopes them, e.g. HR of the subject's legal entity, before the
   approval admins; OPEN-258) and `fallback`. A person's call is refused. An approval admin allows the
   app first under Settings → Apps (`callers` of the contract).
   Each reader sees the request in their language (OPEN-226): the app gives its
   words per language tag (`titles`, a summary line's `labels`; `title` and
   `label` are the fallback) and the values typed (`period`, shown after the
   title, and a line's `format`, `date` or `number`), and Approvals writes the
   dates and numbers as each reader does, on its pages and in its notices.
   The calling app's words come from it; the reader is known only here.
2. The steps come from the policy for that app and kind, else for every kind
   of the app (`*`), else the caller's `fallback`, else the subject's
   manager. Each step is resolved to people now: named people, roles, and
   the `manager` of the subject's `employment@1` and the `lead`, `coLead` or
   `deputyLead` of its `team@1`, read through each employee's `account`.
   Requester, subject and non-members are dropped. A step whose condition
   on the attributes fails is left out. With no step left the request is
   approved only when the policy says no approval is needed; otherwise the
   subject's manager decides.
3. A step names nobody: it goes at once to its escalation, else the approval
   admins. Running delegations add substitutes next to the approvers.
4. People decide. `all` needs every approver (or their substitute), `any`
   one; an escalation approver settles the step. One rejection rejects.
5. A daily schedule at 07:00 asks a step's sources again when an approver
   left the workspace (or escalates when they name nobody), adds
   substitutes whose delegation starts that day, reminds open approvers from `remindAfter`, then at most once a week, in one message per person and day that replaces the one before (OPEN-237), and
   escalates at `escalateAfter` working days (`ctx.calendar.workingDays`). It counts over any gap since its last run
   (a workspace clock that jumped years ahead, OPEN-255): in pieces of at most 1098 days, the calendar's longest
   period, and Monday to Friday for years its holiday catalogue does not know; a request it cannot follow keeps no
   other from the run.
   Approval admins can give an open step to others (`reassignStep`).
6. The request enters `approved`, `rejected` or `withdrawn`; the contract
   raises the event of that name, which reaches the calling app because the
   request names it in `callerApp`.

## Data

| Collection | What |
|---|---|
| `requests` | One request per record asked about; holds `approval@1`. Revision-safe, kept 10 years from its decision. `confidential` has field access (ADR 0031). |
| `trail` | Every request, step, substitute, reminder, escalation and decision, in `stamp` order. Revision-safe, kept 10 years. |
| `policies` | Steps per calling app and kind, and observers. |
| `roles` | Named groups of people a step or observers name. |
| `delegations` | Approver, substitute, period, optional calling apps. |
| `connections` | The apps allowed to ask (`callers` of `approval@1`). |
| `kinds` | Per calling app and kind: its names and the attributes a condition can compare, as the app named them (`describe`) or as its requests carried them. |
| `setup` | When an approval admin marked the setup done; empty while Settings shows the checklist. |

## Contracts

- Defines and holds `approval@1` (`contract.ts`).
- Asks for `employee@1`, `employment@1` and `team@1` (HR Core, ADR 0007).
  HR Core grants Approvals read on them once HR names it in "apps that read people" (`readerGrants`, `saveReaderApps`; `readerApps` on employees, employments and teams, PR #1024); until then manager and lead
  sources name nobody and those steps escalate. Without HR Core, named
  people and roles still work.
- Asks for `legal-entity@1` and `location@1` (HR Core) for the time zone
  days count in: a delegation's days are its approver's, a request's (the
  day a step starts, reminders and the deadline) those of the person it is
  about, each from their employment's location, else its legal entity; days of
  nobody in particular the default legal entity's. Without a zone from HR Core
  days count in Europe/Berlin, the zone the platform runs schedules in. The
  delegations screen gets the zones from `dayZones`.
- Not yet `absence@1`: Approvals asks for it once HR Leave defines it with
  `absentOn(person, date)` (ADR 0009, decision 7).

## Test

```bash
DATABASE_URL=... npx tsx scripts/essentials/test.ts approvals
git add -N essentials/approvals && npx tsx scripts/essentials/publish.ts --dry-run approvals; git reset -q
```

Tests are named by the scenarios of `design.json`. The test run installs
HR Core's manifest, so its contracts resolve and `fakeHolder` stands in for
HR Core's records (S30 in `tests/sources.test.ts`); S25 tests the lookup's
edge cases against an in-memory reader.

## Release

Held back (`essentials/held.json`): published hidden and installed only in
the OpenBase.one workspace, like HR Core, until it is tried there. Its
publish waits for HR Core's, whose contracts it asks for.
