# Time

Working time for every employment HR Core holds, checked against the law of
the legal entity's country. Built for M2 of the HR bundle (OPEN-188); held
back and experimental until the whole M2 scope is in.

The design is in `docs/designs/hr-bundle/time/checklist.md` (T1–T18, §22
Germany, §23 Poland), `docs/designs/hr-bundle/country-rule-packs.md`
(CP1–CP4) and `docs/designs/hr-bundle/obligations-pl.md` (PQ1–PQ16).

## What is there

- **My time** (`/`): clock in and out (one clock per person), the week's
  entries with hours, and adding, changing or withdrawing time with start,
  end and a break (T2). Within the edit window a change counts at once;
  older days need a reason and wait for an approval (T3). An entry counts for
  the day it starts on in the location's time zone, or for the workday of
  the entry before when it follows within the workday split (T4). Entries
  are never deleted: a mistake is withdrawn, history keeps every change, and
  the collection keeps them at least two years.
- **Team** (`/team`): the manager's reports (HR: everyone) with their hours
  per week and their entries. A running clock shows only where the legal
  entity allows live presence (T18): clocks are a collection of their own
  that a manager reads only through `visibleTo`, which Time fills at clock
  in while the setting is on.
- **Settings** (`/settings`, Time admins): per legal entity from a day on,
  the day a month closes by itself (T3, default the 10th), how many days
  back people change their own entries (T3, default 14), the break after
  which an entry starts a new workday (T4, default 4 hours) and whether
  managers see who is clocked in (T18, off). A value the law sets is never
  a setting: it comes from the country pack.

- **Country rules** (`rules/`): a pack per country picked by the legal
  entity's country (`legal-entity@1.country`): Germany and Poland, the
  neutral pack for any other or none. Dated legal values with sources
  (`values.json`), the room a company may move each one in, the obligations
  each pack carries and a scenario per obligation (`scenarios/*.json`,
  readable without code). `rules/core` is shared with Leave and kept
  identical by CI. See `docs/designs/hr-bundle/country-rule-packs.md`.
- **Workdays**: after every change of an entry or a flag, Time computes the
  workdays around it as the app: worked and break minutes, warnings of
  limits and breaks (never a block), a break deducted where the legal
  entity turned it on (Germany only; Poland's breaks are paid), and hours
  per premium window. The person and the manager see the week's warnings;
  warnings that follow from a flag only the person and HR.
- **Flags** (`/flags`, HR): dated facts the packs read (under 18, maternity
  protection, exempt from hour records, …), never the reason.
- **Reminders** (T5): at 7:30 for a planned workday without time and
  without an absence (`absence@1` once Leave holds it), hourly for a clock
  running over 12 hours.

- **Approvals of exceptions** (T10): everything counts when saved, except
  changes after the edit window, days that break a rule and work on a day
  without target hours. Time collects them per person and week (`weeks`)
  and asks Approvals once as the app (`approval@1`, kind `time-week`, the
  employment as record, the manager as fallback): late changes the next
  morning, the rest when the week is over. The decision arrives as a
  contract event; a trigger then confirms or rejects the week's late
  changes. Without Approvals (or when it refuses Time) the manager or HR
  decides on Team. Trust-based time is never asked about (T6). In a
  workspace, an approval admin allows Time under Apps in Approvals.

## What Time reads

Approvals: `approval@1`. From HR Core: `employee@1`, `employment@1`, `legal-entity@1` (the country
picks the pack), `location@1` (time zone) and `working-time@1` (target hours
through `plannedHours` and `personDays`). In a workspace, HR names Time under
"apps that read people" in HR Core so Time's schedules read as the app.

## Test

```bash
DATABASE_URL=postgres://… npx tsx scripts/essentials/test.ts time
```
