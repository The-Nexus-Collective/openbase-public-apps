# HR Time

Working time for every employment HR Core holds, checked against the law of
the legal entity's country. Built for M2 of the HR bundle (OPEN-188); experimental
and visible in the App Store since 2026-12-14.

The design is in `docs/designs/hr-bundle/time/checklist.md` (T1–T18, §22
Germany, §23 Poland), `docs/designs/hr-bundle/country-rule-packs.md`
(CP1–CP4) and `docs/designs/hr-bundle/obligations-pl.md` (PQ1–PQ16).

## What is there

- **My time** (`/`): clock in and out (one clock per person; a person whose
  policy has no clock is not offered one and adds time instead), the week's
  entries with hours, and adding, changing or withdrawing time with start,
  end and a break (T2). Within the edit window a change counts at once;
  older days need a reason and wait for an approval (T3). An entry counts for
  the day it starts on in the employment's time zone (the location's, else
  the legal entity's, else the company's), or for the workday of
  the entry before when it follows within the workday split (T4). Entries
  are never deleted: a mistake is withdrawn, history keeps every change, and
  the collection keeps them at least two years.
- **Team** (`/team`): the manager's reports (HR: everyone) with their hours
  per week and their entries. A running clock shows only where the legal
  entity allows live presence (T18): clocks are a collection of their own
  that a manager reads only through `visibleTo`, which HR Time fills at clock
  in while the setting is on. Reports are the workspace's (its teams and
  managers); a manager the workspace names nobody for sees a note saying so.
- **Navigation**: My time and Overtime account for everyone; Team for managers
  and HR; HR's pages together under "HR", each for the roles that work on it:
  Months (HR Time admin or payroll, HR for some legal entities), Policies and
  Settings (admin or setup), Flags (admin). A page opened without the role
  says it is for HR. A step that changes or ends something (withdraw an
  entry, decide a week, close or reopen a month, reverse a booking, end a
  policy, a flag or an HR scope) opens a dialog that says what happens first.
- **Settings** (`/settings`, HR Time admins): per legal entity from a day on,
  the day a month closes by itself (T3, default the 10th), how many days
  back people change their own entries (T3, default 14), the break after
  which an entry starts a new workday (T4, default 4 hours) and whether
  managers see who is clocked in (T18, off). A value the law sets is never
  a setting: it comes from the country pack. The page puts HR Time's own
  settings first (rules per legal entity, HR for some legal entities) and
  its connections to other apps last, each area at its own address
  (`/settings/entities`, `/settings/hr` with several legal entities,
  `/settings/connections`): the apps that read closed months,
  draw time off in lieu or ask the working-time values. Every page and term
  explains itself in place: a section's description, a "When do I need this?" or "What the terms mean" popover,
  and empty states that say what to do (Till, 2026-12-09). Until HR presses
  "Setup is done" (`finishSetup`, kept in `setup`), Settings opens with a
  setup checklist: rules per legal entity, opening balances, policies,
  flags, HR for some legal entities and connections, each with "you need
  this if" and "skip if", "Done" or "To do", and "Open" to its place.

- **Country rules** (`rules/`): a pack per country picked by the legal
  entity's country (`legal-entity@1.country`): Germany and Poland, the
  neutral pack for any other or none. Dated legal values with sources
  (`values.json`), the room a company may move each one in, the obligations
  each pack carries and a scenario per obligation (`scenarios/*.json`,
  readable without code). `rules/core` is shared with HR Leave and kept
  identical by CI. See `docs/designs/hr-bundle/country-rule-packs.md`.
- **Workdays**: after every change of an entry or a flag, HR Time computes the
  workdays around it as the app: worked and break minutes, warnings of
  limits and breaks (never a block), a break deducted where the legal
  entity turned it on (Germany only; Poland's breaks are paid), and hours
  per premium window. The person and the manager see the week's warnings;
  warnings that follow from a flag only the person and HR.
- **Flags** (`/flags`, HR): dated facts the packs read (under 18, maternity
  protection, exempt from hour records, …), never the reason. A warning that
  follows from a flag (no overtime during pregnancy, art. 178 KP; 8.5 hours a
  day and 90 a double week, § 4 MuSchG) is sent to the person and HR the first
  time a day shows it; the entry is never blocked, the hours are recorded as
  worked.
- **Reminders** (T5): at 7:30 for a planned workday without time and
  without an absence (`absence@1` once HR Leave holds it), hourly for a clock
  running over 12 hours.

- **Approvals of exceptions** (T10): everything counts when saved, except
  changes after the edit window, days that break a rule and work on a day
  without target hours. HR Time collects them per person and week (`weeks`)
  and asks Approvals once as the app (`approval@1`, kind `time-week`, the
  employment as record, the manager as fallback): late changes the next
  morning, the rest when the week is over. The request carries HR Time's
  words in every language, the week as its period and each exception's day
  as a date, so each approver reads it in their own language. The decision arrives as a
  contract event; a trigger then confirms or rejects the week's late
  changes. Without Approvals (or when it refuses HR Time) the manager or HR
  decides on Team. Trust-based time is never asked about (T6). In a
  workspace, an approval admin allows HR Time under Apps in Approvals.

- **Overtime account** (`/account`, T11–T14): a journal per employment
  (`account`): HR's opening balance at go-live, corrections and payouts with
  their factor; closed periods (with the month close); time off in lieu.
  Bookings are never changed, a wrong one is reversed. The balance adds the
  open overtime since the last closed period, computed live by the pack
  against `personDays` and HR Leave's absent hours, so every change counts at
  once (T14); per legal entity, deficits count or not and the salary may
  cover some hours a month. The person sees the balance on My time, the
  manager on Team. Month by month shows one person's last twelve months; the
  running month counts its target and overtime up to today, not against the
  whole month.
- **`overtime-account@1`** (T13, L27): HR Time defines and holds it on
  `account`. A leave app that HR allows on the account page (`callers`)
  calls as itself `balance` (with `hours` and `by` it also answers `cost`,
  what `draw` would book after the time-off factor), `draw` (once per
  absence `source`, refused below the floor) and `release` (a reversal).

- **Months** (`/months`, T3, T14, T15): a month closes by itself on the
  legal entity's close day of the next month (default the 10th), or by HR
  before it. Closing books the overtime of a period that ends with the month
  (every month for a running account, the settlement period's last month in
  Poland) and keeps the totals. A closed month refuses every change until HR
  reopens it with a reason, which reverses its period booking. HR exports a
  legal entity's month as CSV for payroll (personnel number, cost centre,
  target, worked, absent, overtime change and balance, paid out with factor,
  time off in lieu, warnings, hours per premium window). Managers see last
  month's totals of their reports on Team. These lists show an open month as
  "–" until it closes (they read no one's days); one person's month so far is
  on their overtime account.
- **Retention** (T17, PQ8): every night entries, workdays (those without
  an entry too) and weeks past the pack's retention are deleted for good, and a closed month's totals with
  its record for payroll once its last day is past it (Germany: two years after their
  year; Poland, by the day the employment began: from 2019 ten years after
  the employment's last year and nothing before HR Core's first day of
  destruction (`employment@1` `polishRetention`), before 2019 three years
  from the exit; HR's flag `records-50-years` keeps them 50 years from the
  exit); HR holds a person's records during a dispute. Without country
  rules nothing is deleted. Overtime account bookings are journal entries,
  never deleted one by one: the account of an ended employment goes as a
  whole (`forget`, ADR 0093) once every booking is past the same retention
  and the platform's two years, at night or when HR Core erases the person;
  while one booking is still kept, all stay (OPEN-236, OPEN-263).

- **API and exports** (§21, G9, PL31): `clockIn`, `clockOut`, `saveEntry`,
  `withdrawEntry` and `listEntries` are API actions (`api: true`) for
  terminals and other programs, run as the key's person. A person's
  timesheet over a span exports as CSV (`exportTimesheet`) for an
  inspection or at their request. Whoever must record under MiLoG § 17
  (HR Payroll data's `payroll-facts@1` `minimumWageRecords`: mini and
  short-term jobs, the § 2a sector, less the MiLoDokV pay exception; or
  HR's flag `minimum-wage-records` as the override) is reminded of a
  planned day still without time on the sixth day. `workingTimeRules` gives documents an employment's break,
  rest and overtime rules (G15).
- **What is recorded?** (G11, G12): a button in the header of My time, and
  of Settings for HR, opens a dialog with what is recorded, who sees what,
  how long it is kept, and per legal entity its rules, live presence,
  automatic breaks and the agreement it follows. It is information only, so
  it has no menu item; old links to `/about` open My time with the dialog.

## What HR Time shares

- `overtime-account@1` (T13) on `account`: HR Leave's hour-based time off in
  lieu draws on it (`balance`, `draw`, `release`), once HR lets HR Leave draw
  (Settings, Connections to other apps).
- `time-month@1` (T15) on `payrollMonths`: one record per employment and
  month for payroll, open until the month closes, then with its hours
  (target, worked, absent, overtime change and balance, paid out with
  factor, time off in lieu, overtime by 50 and 100 %, hours per premium
  window, Sunday and holiday hours without a day off, the month's and the
  settlement period's norm). HR-only: HR Time admins, HR Time payroll, HR for the
  legal entity, and the apps HR ticks under Settings, Connections to other apps; `months` itself stays
  readable by the person and their manager, so the contract has a
  collection of its own that triggers keep in step. `closedThrough` names a
  legal entity's last closed month (P8). Events `closed` and `reopened`.
- `time-settings@1` on `settings`: a legal entity's working-time values on
  a day (`settings`, action `legalEntityValues`): the night window, in
  Poland the settlement period with its span, in Germany the 24 weeks hours
  average over, each with its basis (law, HR Time's default, or the setting
  and its agreement). For the papers that state them: HR Core's Polish
  statement of terms (art. 29 § 3 KP) and HR Onboarding (OP17). HR-only: HR Time
  admins, HR Time setup, HR Time payroll, HR for the legal entity, and the apps HR
  ticks under Settings, Connections to other apps, a list of its own beside the month readers.

## What HR Time reads

Approvals: `approval@1`. HR Leave: `absence@1` (`days`, absent hours; HR allows HR Time under HR Leave's connected apps, else HR Leave refuses). From HR Core: `employee@1`, `employment@1`, `legal-entity@1` (the country
picks the pack), `location@1` (time zone) and `working-time@1` (target hours
through `plannedHours` and `personDays`). In a workspace, HR names HR Time under
"apps that read people" in HR Core so HR Time's schedules read as the app.

## Test

```bash
DATABASE_URL=postgres://… npx tsx scripts/essentials/test.ts time
```
