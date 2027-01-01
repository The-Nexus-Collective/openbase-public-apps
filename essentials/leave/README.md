# HR Leave

Leave, sickness and other absences of a company's people, with the law of
each legal entity's country. HR Leave will hold `absence@1`
([ADR 0007](../../docs/adr/0007-hr-core-contracts.md) §5) and reads people,
employments and working time from [HR Core](../hr-core/README.md).

It is being built for M2 in steps (OpenProject OPEN-187) and is
experimental and visible in the App Store since
2026-12-14. What it does and why is in
`docs/designs/hr-bundle/leave/checklist.md` (L1–L28, PQ1–PQ16) and
`docs/designs/hr-bundle/country-rule-packs.md` (CP1–CP4).

## What people do

- **My leave** (`/`): the account per leave year and part (statutory,
  contractual, company) with what is granted, taken, left and when it
  expires, what open requests hold, the person's absences, and the public
  holidays and company days of the coming year from HR Core (`holidays`),
  also as a month.
  "Request absence" counts the working days (or hours) before it is sent.
- **Absence** (`/absences/:id`): the details, and Approve, Reject, Withdraw
  or Cancel for those who may. A request not decided yet is edited and asked
  again (`editAbsence`); the person asks to cancel an approved absence, which
  Approvals decides as its own kind (`<type>-cancellation`) or the manager in
  HR Leave (`askCancellation`, `decideCancellation`). Sickness may start with an
  open end that runs a week ahead until the last day is set (`endAbsence`). On a sick period the person sends the sick
  note as a photo or PDF (`sendCertificate`); only they and HR (leave,
  health) see it.
- **Calendar** (`/calendar`): who is away over three months, sorted by name
  in the reader's language, for everyone, the manager's team or one person,
  and by a department or team of HR Core with the teams below it.
- **Leave plan** (`/plan`, HR for leave): the year's requests people marked as planned,
  with a CSV export. Any legal entity may keep a plan (Settings → Leave plan,
  `setLeavePlan`): a Polish one by law (PL11, PQ5, `pl.leave.plan`, on until HR
  switches it off), any other as the company's practice (`leave.plan`, off until HR
  switches it on). The request dialog offers the tick only where the legal entity
  keeps a plan.
- **Team** (`/team`, managers and HR): the reports' requests and cancellations waiting for a
  decision in HR Leave, for workspaces without Approvals (HR sees everyone's).
- **Import** (`/import`, HR for leave): at go-live, the absences and then the
  balances the earlier tool shows (L23, ADR 0014), with a dry run, a report
  per row and undo within 7 days. Absences pass the same rules as a request
  (`prepareAbsence`) and are booked by HR; a balance is reached by an
  adjustment of the difference (`core.L23.opening`). People are found by work
  email or personnel number at HR Core.
- **e-ZLA** (`/import/ezla`, HR (leave) with the health role, PL63): the CSV
  of sick notes PUE ZUS exports for the payer. HR first sees per row what
  Leave would do: a new sick period, one it completes (period, e-ZLA series
  and number, code letters), a note the doctor cancelled, no change, or not
  imported with the reason (no PESEL match, overlap, invalid row, a care note,
  a status for HR to check). Then `ezlaApply` writes it in batches; the same
  file again changes nothing. People are found by PESEL in HR Core's
  `personal-details@1`, read as the HR person, so only HR with HR Core's
  personal-details right finds anyone. A cancelled note cancels the sick
  period the import made; one someone else entered stays, its note marked
  cancelled. The format (ZUS's 35 columns, UTF-8, also Windows-1250) is in one
  place, `shared/ezla.ts`; it was built from ZUS's published description and
  samples, and a real export has not been checked against it yet.
- **Settings** (`/settings`, HR for leave; `/setup` still opens it): a
  setup checklist at the top until HR marks the setup done for everyone
  (`finishSetup`, kept in `setup`); each step shows done or to do, says when
  one needs it and when to skip it, and has "Open" to its place. Then four
  areas, the app's own first:
  - **Absence types** (`/settings/types`): types on or off, shown to
    colleagues, half days, their colour in calendars and the legal entities
    they are offered in; company types, archived instead of deleted (their
    bookings stay) and with category and what they take locked once used;
    archived types behind "Show archived" in the same table.
  - **Policies** (`/settings/policies`): named policies with a note for HR,
    for a legal entity, every legal entity or one person (over the legal
    entity's), for vacation (extra days, days when the contract names none,
    below zero, rounding, expiry and a cap on carried-over contractual days,
    draw order) or a company type's yearly days; copied, archived once
    applied, deleted only before; a change names why.
  - **HR per legal entity** (`/settings/hr`, only with several legal
    entities): one row per HR person, one column per legal entity.
  - **Other apps** (`/settings/connections`), last: what to allow in HR Core,
    the apps that may ask who is absent (`absenceApps`, `allowApp`) and the
    payroll apps.
  Every section starts with what it is for; the terms an HR person may not
  know (types, policy, leave year, parts, carry-over, draw order, rounding,
  the payroll view) are explained behind the section's info button.
- **HR desk** (`/hr`, HR for leave): findings, sick notes to mark,
  reductions; one person's account with every entry, adjustments with a
  reason (an amount, or what is left, from a day; HR takes its own back) and
  booking for them; company leave per legal entity in Germany (HR of
  Polish legal entities reads why there is none); births; the
  month's export (with the sick note's state for HR (leave, health)) and a
  balance export.

The navigation shows Team only to managers and HR, and HR's pages (HR desk,
Leave plan, Import, Settings) only to HR for leave, together under "HR"; the
Leave plan only while one of HR's legal entities keeps one.
Every page and section says in one sentence what it is for; empty states say
what the thing is, when one needs it and that one can do without it.

## How it works

- **HR Core** (ADR 0007): HR Leave reads `employee@1` (the account),
  `employment@1`, `legal-entity@1` (the country picks the pack) and
  `working-time@1` (contractual days, and each day's planned hours from
  `personDays`; until HR Core offers it on the contract, from
  `plannedHours` per day, at most 93 days per request). A person's day
  (today, the first day open for a request, the day a sick note came in)
  counts in the time zone of their work location (`location@1`), else their
  legal entity's (`legal-entity@1` `timeZone`); a day of no person counts in
  the default legal entity's zone, and in Europe/Berlin only while HR Core
  names none. The nightly sync gives each employment its own day. For the nightly
  sync HR names HR Leave among HR Core's apps that read people. To book the
  extra leave for a disability on its own (LD20, PL17), HR also names HR Leave
  among HR Core's apps that ask facts from health data (none by default):
  HR Leave then reads `employment@1` `extraLeave`, yes or no and since when,
  never the degree. Without that grant HR books those days by hand with a
  `disability` adjustment. Settings → Other apps says both.
- **Extra leave for a disability** (LD20, PL17): each night HR Leave books the
  days the pack computes on the statutory part of the last and the current
  leave year (Germany § 208 SGB IX: five days at a five-day week, a twelfth
  per full month of the status in the year, half a day rounded up; Poland
  art. 19: 10 days in hours from one year after the recognition), only the
  difference. A `disability` adjustment HR books itself is HR's decision:
  HR Leave takes its own back. Managers see the days, not why: the account's
  label, rule, values and reason are the person's and HR's.
- **Requests** (`requestAbsence`): inside one employment, no overlap, the
  days counted neutrally (a day's share of a working day, or its hours;
  holidays and days off take nothing), the balance after open requests and
  a type's own yearly limit checked; HR may book beyond with a warning
  (L20). Types that need approval go to **Approvals** as the app
  (`approval@1`, kind = the type, attributes days, type, team, location
  and legal entity, the employment in `records`; the summary shows the days
  left after the request, the same figure the person's page shows as
  available, and how many of the team are away then, a count without names).
  The type's name and every label go in every language, with the period and
  the dates and numbers typed, so Approvals writes them for each approver
  (OPEN-226); an Approvals that does not know those fields yet is asked again
  in English. A decision Approvals makes is told to the person by Approvals,
  not again by HR Leave. Without Approvals the
  manager decides in HR Leave (`decideAbsence`) and is told. Sickness, types
  booked at once and bookings by HR or the manager are approved by the app.
- **The account** (`ledger`, a journal) is posted only by the app and HR:
  `syncAccount` posts the grants the pack and policy give per leave year
  and the booking of each approved absence in the order of use (L6: the
  older year first, then the statutory days before the contractual and
  company days, unless the policy's `drawOrder` says the contract puts them
  first; OPEN-231), and
  reverses bookings of absences that were withdrawn, rejected or cancelled.
  A contractual or company part booked below zero (its grant shrank after the
  booking) has those bookings drawn again in the order of use. Expiry takes
  only what is left and never makes a part negative; leave not taken before a
  maternity or parental period is kept after it, past the policy's own date
  for contractual days too (§ 24 MuSchG, § 17 (2) BEEG, art. 163 § 3 KP: the
  pack's `afterYear` gives `keptUntil`), and what had expired comes back. From
  the last day of an employment, what is left is paid out (`payout` entries,
  `core.L11.payout`, § 7 (4) BUrlG, art. 171 KP; OPEN-232), shown as paid out,
  not taken.
- **No country, no counting** (OPEN-225): when HR Core gives no country for
  the legal entity (it has none, or HR Leave may not read it as itself),
  nothing is counted or booked for it: the screens say so, requests are
  refused, findings name it, and HR is told once a leave year per person.
  It runs after every decision, when HR Core changes an employment, on
  HR's `recalculate` and every night. HR adds adjustments with a reason.
  Two syncs of one employment can run at the same moment (a split absence
  and the company leave that split it). Each books its entries with the
  employment's `accountSyncs` record, through its `book` transition at the
  version read before the account: the second finds the version moved,
  reads the account again and books only what is still missing, so an
  absence is never booked twice (OPEN-199).
- **Who sees what** (L11): colleagues see that someone is away and the
  types HR shows; the manager the type, every sickness as `sick`; the role
  "HR (leave)" every absence in the workspace, sickness as `sick` (HR scoped
  to its HR teams is postponed after M2, Till 2026-12-03). Health data (sick
  notes, the kind of sickness such as a sick child, births, the BEM notice)
  only the person and the role "HR (leave, health)", which "HR (leave)" does
  not include; workspace admins assign it.
- **`absence@1`**: `absentOn` and `days` (`absentDays`) answer who is away
  and for how many hours, never why; other apps call them as themselves
  once HR allowed them (`allowApp`).
- **`absence-payroll@1`** (L19), HR-only, for HR Payroll data: `month`
  (`payrollMonth`) answers the approved absences of one legal entity in one
  month, cut at its borders, with the type key, the payroll category, the
  absent days (a half day 0.5), the planned hours, what each takes and each
  day, at most 500 a page; `balance` (`payrollBalance`) the leave account as it
  stood at the end of a day (for the export, the month's last day: absences
  with their days up to it, HR's adjustments dated up to it, parts expired by
  then, the payout at the exit as `paidOut`, not taken; later years left out);
  `exit` (`payrollExit`) the figures at the end of
  an employment, which HR Offboarding draws the DE leave certificate and the PL
  work certificate from (OD22, OP24): in Poland also leave in whole days and
  hours, parental leave per child and in parts (a paternity, parental or
  childcare leave names which child, `child`), occasional remote work days and
  the art. 92 sick-pay days; sickness figures only with the sick details;
  `previousEmployer` (`savePreviousEmployer`) records, from HR Onboarding's step
  at hire, what the previous employer's certificate says for the start year
  (`leaveGranted`, `onDemandUsed`, `childcare188Used`, in days; OD16, LD3,
  PL6, PL13): HR people only, never an app as itself; `protection`
  (`payrollProtection`) answers HR Offboarding's stop check before a dismissal
  (OD20): whether maternity (a recorded pregnancy, then until the protection
  after the birth ends; only with the sick details) or parental leave (a
  requested or approved parental absence running or starting within the dated
  window: DE 8 weeks, 8–14 weeks answered null by the child's age; PL 21 days)
  protects on a day, and until when, never the birth or the leave; HR only. People with "HR (leave)" read them; an app only once HR
  names it for a legal entity (or every one) under Settings → Other apps → Payroll apps
  (`allowPayrollApp`, kept in `payrollReaders`, the contract's records). The
  sick details (the certificate's kind and state, the follow-up illness, the
  pack's counters on the absence's last day in the month with the day each
  runs out: continued pay per illness in Germany, employer-paid days per year
  in Poland) go only to "HR (leave, health)" and to apps that role lets have
  them; without them every kind of sickness reads as `sick`. Nothing is
  copied: `monthExport` and `exitFigures` compute the same way
  (`server/payroll.ts`).
- **`leave-return@1`** (CE27, Till 2026-12-11), HR-only, for HR
  Compensation's joint pay assessment: one record per return from maternity,
  paternity, parental or carers' leave (the categories maternity, parental and
  care), with the employment, its legal entity and the day the person came
  back, never which leave. That is exactly what Art. 10(2)(e) of Directive
  2023/970 needs: the share of women and men with a pay rise after such a
  return. The day after an unbroken stretch of such approved leave counts
  (leave following on the next day joins it), once the day has come and not at
  or after the employment's end. Leave keeps the records every night with the
  other duties (`server/returns.ts`); people with "HR (leave)" and Leave itself
  read them, another app only in such a person's call, and they go with the
  employment's other leave records. A return is written once: a second one for
  the same employment and day is refused by the unique key and left as it is
  (OPEN-305).

Built-in types every country has: vacation, sick, unpaid, special,
business trip, training, the home-office day (off until HR switches it
on, never an absence; L26), company leave (L22: `bookCompanyLeave` books it
for everyone of a legal entity in Germany a shutdown covers, resting on a
named works agreement, and refuses every other country: Polish law sets
leave per person and pays a stoppage; it takes annual leave; leave a person already asked for on those
days gives way, so the days count once: it is shortened, split in two or
withdrawn, and the person is told) and time off in lieu (L27, off until HR switches
it on): its hours come from HR Time's overtime account (`overtime-account@1`),
checked against the balance when asked, drawn as the app when approved and
released when taken back; HR Time must allow HR Leave on its account page. Packs add their statutory types; companies add
their own (`c-…`).

## API

Other programs reach HR Leave with an API key, as the key's person with their
access (`packages/reference/guide/api.md`): the account, listing and getting
absences as the caller may read them (`listAbsences`, `getAbsence`), asking
for, withdrawing, deciding and cancelling absences, who is absent, the types,
HR's adjustments, month and balance exports, the absences of a legal entity's
month for payroll, findings, exit figures, the legal entities, marking sick notes and the person sending theirs.
Setup actions stay in the app. The absences and the month and balance exports
name each person by their account (`person`) and display name (`personName`),
read once per call, so an agent or the assistant needs no second lookup to say
who it is.

## Country rule packs

The law comes from packs in `rules/`, never from the core:

| Folder | What |
|---|---|
| `rules/core/` | The part HR Leave and HR Time share: types, dated values (`createValues`, `tableProblems`), rooms for company settings (`checkSetting`, `clampSetting`), pack selection (`packFor`, `rulesState`), dated settings, and the checks of obligations and scenarios. **Identical in HR Leave and HR Time**: `scripts/essentials/rules-core.mjs` fails CI when the copies differ, so a change goes into both apps in one pull request. |
| `rules/leave.ts` | What HR Leave asks a pack: `unit`, `entitlement`, `reductions`, `afterYear`, `sickness`, `yearChecks`, `exitFigures`, `retention`, `maternity` and `permitBreaks` where a country has them, and its statutory types. |
| `rules/neutral.ts` | The neutral pack for a country without rules: days, no statutory grants or types, no expiry. HR sees that nothing is checked against the law. |
| `rules/registry.ts` | The countries with packs. A new country is a new folder and a line here. |
| `rules/de/` | Germany (LD1–LD20, L9, L24; job search during notice, § 629 BGB, OD21): `values.json` (dated values and the rooms of company settings), `pack.ts` (the functions), `obligations.json` (each obligation and where it is carried) and `scenarios/` (one case or more per obligation the pack carries). Checked against sources, as of 2026-12-10 (the pack's `asOf`, CP1). |
| `rules/pl/` | Poland (PL1–PL44, PQ1–PQ16): leave in hours, 20 or 26 days by leave seniority and FTE, supplementary leave planned from the start of the year and taken from the day the 10 years are reached, the first job's monthly twelfths, pro rata with started months and days rounded up, no expiry with notices before 30 September, on-demand leave, job search during a notice the employer gave (art. 37 KP, OP22: 2 days, 3 with a 3-month notice, after HR records the flags `employer-notice` and `notice-3-months`), the statutory reductions (a month or more of unpaid leave; childcare leave only when it began before the year's leave was acquired; the year's days rounded up once, never below leave already used), limitation counted from 1 October and paused during childcare leave, the leave plan, e-ZLA, retention by the day the employment began (from 2019 ten years after the exit year and nothing before HR Core's first day of destruction in `employment@1` `polishRetention`; before 2019 three years from the exit; HR's flag `records-50-years` keeps them 50 years from the exit), and HR asked to check whether the voivode must be told when a person who needs a work permit (HR Core's `employment@1` `workPermit`) has been away from work longer than 2 months, with the 7-day deadline; HR decides whether vacation and sickness count (OP15, values from `obligations-pl.md`, not checked in the act). Leave seniority comes from HR Core's `employment@1.leaveSeniorityFrom` (PQ3), read as 0 years on that day and moved later by recorded unpaid leave (art. 174 § 2 KP); HR's interim figure `leaveSeniorityYears` in HR Leave applies only when HR Core has no day, and without either it counts from the start. Checked against sources, as of 2026-12-08 (the pack's `asOf`, PQ16). |

A pack's legal values are dated rows (`values.json`, one row per key and
validity span, each with its source); a calculation reads the row valid on
the day it concerns, and a law change is a new row. Company settings
(`settings`) apply per legal entity from a day on and may only move a value
inside the pack's room.

## Daily duties

Every night, and when HR recalculates an account, HR Leave as the app brings each
account in line, sends the notices a pack schedules (kept in `notices` as
evidence), expects sick notes from the pack's day and asks the person once
for one that is due, gives back the days of approved leave a sickness with a
received sick note covers (also when the sickness's last day moves into the
leave later; days HR took back stay taken), tells HR once a leave year when a balance is further below
zero than the policy allows (L20), withdraws and cancels absences after the
last day HR Core records (one running over it is a finding), proposes the
statutory reductions HR declares or dismisses, counts absences from today on
again from HR Core's `personDays` (holidays, company days and working time HR
Core records later; past days stay as booked) and books the difference with
the reason, telling HR, runs open-ended absences a week ahead, and deletes
absences, sick notes, births, the notices it sent (LD6 and the others) and the
reductions of a leave year past the pack's retention date unless HR keeps them
(L24, PQ8); a leave year past it gets no new notice or reduction. In Germany the
continued-pay counter (LD13) runs on across a follow-up illness HR links to an
earlier sick period (`followsIllness`), and starts again after six months free
of it or twelve months from the first. HR's desk (`/hr`) shows what
to look at, the sick notes to mark, the reductions to decide and the month's
export for payroll.

The night run (`daily`) reads HR Core's employments a page at a time
(`nightStep`, each page queuing the next first) and brings each account in line
in a run of its own (`syncTimer`, the same run as HR's recalculation). An
account that fails shows as a failed run and stops none of the others
(OPEN-305).

## Tests

`tests/rules-core.test.ts` tests the shared core with plain data;
`tests/packs.test.ts` runs every pack's scenarios, checks that each carried
obligation has one, sweeps every function over the months from the pack's
first day to two years ahead, checks the tables and rooms and that every rule
code and type has a string in every language. The app's own tests run as for
every Essential (`scripts/essentials/test.ts leave`).

It speaks English, German, Polish and Norwegian.
