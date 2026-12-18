# HR Payroll data

Payroll preparation for every employment HR Core holds: the payroll master
data no other app keeps, each month's figures from HR Core, HR Leave and HR Time,
a close per legal entity and month, and the files for the tax advisor or the
accounting office. HR Payroll data never computes pay, tax or contributions
(P1): the advisor's software does. Built for M3 of the HR bundle
(OPEN-197); experimental and visible in the App Store since 2026-12-14.

The design is in `docs/designs/hr-bundle/payroll-data/` (the checklist with
Till's decisions P1–P10, the German obligations PD1–PD56 and the Polish
PL45–PL92) and `docs/designs/hr-bundle/country-rule-packs.md` (CP1–CP4).

## What is there

The navigation shows everyone **My payroll data**; the payroll roles also see
People, Proposed changes, Month close, Exports and Settings together under
"Payroll" (in the order of a month's work, as HR Leave and HR Time group HR's
pages), and the tax advisor or accounting office sees Exports there. Every
section starts with a sentence on what it is for, and a "What do these words
mean?" button explains its words (`src/help.tsx`, strings `term_<word>` and
`termText_<word>`): what it is, when you need it, when not, an example. Pages
with a legal entity picker start on the legal entity of the person's payroll
team. Steps that close, reopen, take back, pass a warning or decide a change
open a dialog that says what happens (`src/confirm.tsx`); a row action that
does not fit its row says why instead of failing (OPEN-267 #19).

- **My payroll data** (`/`, everyone, also at `/me` for notifications; an advisor
  without payroll data of their own lands on Exports): the person's own payroll master data per employment, what
  is still missing, and changes they propose (P10). Only the fields their
  country opens to them; the payroll roles confirm through the Approvals app
  (`approval@1`, kind `payroll-master-data`), or in HR Payroll data while none is
  installed or a request was withdrawn there. Nobody confirms their own change.
- **People** (`/people`, payroll roles): everyone a legal entity pays through
  payroll (leavers three months after their exit), with category, masked
  IBAN and what is missing; each person's master data per area (category,
  tax, insurance, bank, family) with its history, edited from a day on.
- **Proposed changes** (`/proposals`, payroll roles): changes waiting, one
  table with the person, legal entity, area, day and fields; confirm or
  decline in a dialog with a note. A change waiting in the Approvals app, or
  the person's own, says where it is decided.
- **Month close** (`/months`, payroll roles): the month close per legal entity
  (P8). Thirteen months with their state; one month lists everyone on
  payroll with base pay, the pro rata hint (for checking, P7), HR Leave's
  absences (`absence-payroll@1`), HR Time's month (`time-month@1`; the month
  before unless the legal entity takes variable items from the same month),
  the checklist and corrections to earlier closed months. Errors (missing
  master data, no base pay, a DATEV number that does not fit) hold a person
  back from the export; warnings may be passed with a reason; HR answers the
  pack's payroll questions on an absence, sets hours instead of HR Time's with a
  reason, and keeps a note. For a leaver's exit month payroll also notes
  garnishments (bailiff or court, case number, amounts deducted) and dues
  acknowledged but unpaid, for the exit documents. Closing freezes everyone's figures (`figures`);
  with four eyes the month waits for approval: a trigger asks the Approvals app
  as the app (kind `payroll-close`, with the title and lines in every language
  so each approver reads their own), and the month never closes without the
  second person: the legal entity's payroll team, or the payroll roles where it
  has none; when Approvals cannot be asked, the month keeps waiting, HR is
  told why and may take the close back (`withdrawClose`). A month reopens with a reason while the next one is open. A change dated
  into a closed month (up to three back) goes into the next close as a
  correction marked with its month, reported once. HR Core's personal
  details (`personal-details@1`: birth data, address, PESEL, disability) and
  the names and title of `employee@1` are read while an HR person with the
  personal-details right opens or closes the month, never by the app itself,
  and frozen with it; the pack warns about what its reports need and is
  missing. On the reminder day payroll of each legal entity (its payroll team,
  else the payroll roles) is told the month before
  is not closed, how many people lack personal details and, in Poland, how
  many turn 26 in it (HR Core's `employment@1` questions
  `missingPersonalDetails` and `reachesAge`, which never give a value).
- **Exports** (`/exports`, payroll roles): the files of a legal entity's
  month (P9). A draft before the close, final from the frozen figures after
  it, updated when made again; corrections carry the month they belong to;
  every file is kept with the month (`exports`), listed in one table. A file
  is named in the reader's language, e.g. "Lindenhof Demo GmbH, November
  2026, Personen (Entwurf).csv". Kinds:
  - `readable`: one row per value with its source (the app it came from),
    every part, field and source named in the reader's language
    (`shared/export-words.ts`), never a key or a contract name; the parts and their order per legal entity
    (`exportColumns`). The absences part ends with HR Leave's balance at the
    month's last day (`absence-payroll@1` `balance`: available, taken, left).
  - `month-file`: one HTML page per legal entity and month, per person
    master data, pay, absences with the leave left, hours, corrections and the checklist's
    warnings, for the accounting office or the tax advisor to read and print.
  - `people`, `absences`, `hours`, `pay`: the documented CSV per area (see
    below), for Poland's accounting office and any country without a
    program file.
  - `datev-lodas` (Germany): the LODAS ASCII import with master data,
    bookings under the advisor's wage types, absences under absence keys,
    and a report (CSV) of who was sent, who not and why, and what was left
    out. Needs the advisor's and client numbers in the employer numbers.
  The advisor's numbers are mapped per legal entity (`saveMapping`): wage
  types for `base`, `hours`, `component:<kind>[:<name>]`, `time:<field>`;
  absence keys (DATEV Ausfallschlüssel, Polish RSA codes) for
  `absence:<category or type key>`; cost centres for `cost:<HR Core cost
  centre>`; ZUS exit codes for `exit:<exit type>`; DATEV nationality keys
  for `nationality:<ISO code>` (e.g. `DE` → `000`). Options per component
  carry the Polish flags (`inBase`, `countsMinimum`, `variable`,
  `creative`). No catalogue is shipped.
- **Payslips**: HR files the advisor's PDF per person and month with a
  release day (People); the person reads it under My payroll data from that
  day and is told. From that day it also goes into HR Core's personnel file
  (`employee@1` `file`, category `payroll`, titled in the person's
  language), as does the proof behind a master data change (PD40). Filing
  needs a payroll person's action, since an app calling as itself sends no
  documents: a payslip released later, or a proof that came through an
  approval, is filed by the next upload for the employment or by
  `fileDocuments` (the button under the payslip). HR Payroll data keeps its
  copies.
- **Country rules**: information, so no page of its own: a dialog opened from
  Settings and Month close. The values of the law in force on a day, each
  with its unit and source, the day the pack was last checked against its
  sources ("as of", CP1), the payroll categories of the country, and once
  the standard sentence that the rules are not legal advice for an
  individual case.
- **Import** (`/import`): set-up work, reached from Settings' checklist and
  from People, not from the navigation.
- **Settings** (`/settings/entities` and `/settings/connections`, payroll
  roles read, payroll admins change): first a set-up checklist as in HR Time
  (people in HR Core, legal entities in HR Core, payroll settings, employer
  numbers, export settings, payroll team and advisors, import, connections),
  each step done or to do, with when you need it and when to skip it, and an
  "Open" button to its place (for the people step, a dialog saying what to do
  in HR Core, since an app cannot open another app; `peopleReady`); it shows until a payroll admin presses "Setup is done"
  (`finishSetup`, collection `setup`), for everyone, and can be shown again.
  Then one table of the legal entities with a column
  per choice (country rules, payday, four eyes, variable items, pro rata,
  employer numbers complete or not, payroll team, advisors) and a dialog
  per group: payroll settings, employer numbers, payroll team and advisors,
  export settings (the advisor's numbers and the parts of the readable
  file). Connections to other apps come last, in their own area: one table, one row per app,
  one column per permission (payroll facts, the exit, handing in data).
  Per legal entity from a day on
  (CP3), the relationships not paid through payroll, where variable items
  come from (the month before by default, P8), payday, the day of the close
  reminder and how the pro rata hint divides pay (P7), and the employer
  numbers (DE company number, tax number, DATEV advisor and client numbers,
  establishments with their own company number; PL NIP, REGON, payer kind,
  tax office, accident rate). A value the law sets is never a setting.
  Payroll admins also tick the apps that read what payroll holds about an
  exit (`payroll-exit@1`, e.g. HR Offboarding for the Polish work
  certificate): pay from the closed exit month, the garnishments and unpaid
  dues noted for it, the children with names. It is a list of its own
  (`connections.exitReaders`, `allowExitReader`): an app allowed the narrow
  `payroll-facts@1` gets nothing of it, and no app reads it by default.
  People read it only as payroll of the legal entity.
  A third list (`connections.proposers`, `allowProposer`) names the apps that
  hand in payroll data a person entered there (`payroll-proposal@1`, e.g. HR
  Onboarding for a new hire who is a guest before the first day, OPEN-245):
  `propose` makes it the person's own proposal, only for the person the
  employment belongs to (its account, or before the start the guest HR Core
  names in `employee@1` `accountGuest`) and only fields that person may propose, checked as
  the country keeps them; payroll confirms it like any proposal, nothing
  applies before. `fields` gives the calling app the person's fields with
  labels and options in every language, never a value.
- **Master data** (`records`): one row per employment, area and day, holding
  the area's fields as the country pack names them (`rules/fields.ts` checks
  IBAN, German tax ID and social security number, NIP, REGON, the PESEL of family members and the ZUS
  title by their check digits). A change merges into the row in force that
  day; the same day replaces its row. Values are sensitive, every read is
  logged (`reads: 'logged'`), managers never read them. Not `revision: true`:
  sealed values need the platform key, which the essential apps' test run
  does not have; HR Leave and HR Core keep their sensitive data the same way.
- **Country rules** (`rules/`): a pack per country picked by the legal
  entity's country (`legal-entity@1.country`): Germany and Poland, the
  neutral pack for any other or none. Dated legal values with sources
  (`values.json`, money as `{ amount, currency }`), the obligations each
  pack carries (`obligations.json`, from the checklist's sections 15 and 16)
  and a scenario per obligation the pack carries (`scenarios/*.json`,
  readable without code). The pack functions: `minimumWage` (DE per hour,
  PL per month by FTE and per hour for mandate contracts), `payBand` (DE
  mini-job limit and transition zone against the person's category),
  `suggest` (DE person and contribution group keys from category and
  insurance, for HR to confirm), `questions` (payroll questions on an
  absence), `monthChecks` (DE short-term limits, the insurance threshold,
  mini-job sickness, letter U, continued pay of the hourly paid, the
  declaration on other jobs of a mini or short-term job; PL PPK
  re-enrolment, the FP, FGŚP and FS exemption after leave or when it ended),
  `timeRecords` and `timeRecordsExempt` (DE: who must record working time
  under § 17 (1) MiLoG, from the category and the legal entity's § 2a
  SchwarzArbG sector, less the MiLoDokV pay exception; HR Time asks through
  `payroll-facts@1` `minimumWageRecords` and learns the reason, never the
  pay) and `retention` per record class (master data, statements, closes,
  exports).
  `rules/core` is shared with HR Leave and HR Time and kept identical by CI
  (`scripts/essentials/rules-core.mjs`); keys two apps read (the continued
  pay weeks, the Polish employer sick days and retention years) have the
  same rows.
  The checks read every legal number from the pack's table through
  `lawValue` (`rules/payroll.ts`), never a number of their own, so the rules
  dialog (`lawValues`) shows what they use; `tests/pack-values.test.ts`
  changes each row and sees its check follow.
- **Retention** (`server/retention.ts`, section 13): every night each record
  class is kept as the pack says and then deleted for good (`delete`, then
  `purge`; where the platform refuses, the record stays for a later night):
  master data, statements and payslips after the exit; a month's figures,
  `reviews` and `answers` (health data) from the month; exports as tax
  vouchers, a close with them once none of its figures is left; an ended hold
  once nothing of its employment is left. Never under a hold, never without
  country rules. `leavers` keeps an ended employment's legal entity, days and
  HR Core's Polish answer, so the period still runs out after HR Core erased
  it. On `employee@1` `reduced` or `erased` what is past goes at once,
  proposals never applied go, and `leavers` stops naming the person.

## The documented CSV files

`;`-separated, UTF-8 with a byte order mark, dates `YYYY-MM-DD`, numbers with
a dot. Column names never change; new columns come at the end.

- `people`: personnel_number, name, employment, start_date, exit_date,
  relationship, cost_center, category, held_back, exit_type, exit_code,
  cost_shares (`code=percent` separated by spaces, e.g. `4100=60 4200=40`), then
  every master data field as `<area>.<field>` (e.g. `tax.taxOffice`,
  `insurance.zusTitle`, `bank.iban`) and every personal detail as
  `personal.<field>`, sorted.
- `absences`: personnel_number, name, for_month, absence, type, category,
  start_date, end_date, half, from, to, calendar_days, days, hours, unit,
  certificate, answers, correction, mapped_key.
- `hours`: personnel_number, name, for_month, time_state, field, hours,
  source; one row per field of HR Time's month (`workedHours`,
  `overtime50Hours`, `nightHours` …), holiday hours and hours set by HR.
- `pay`: personnel_number, name, for_month, item (base, prorated-hint,
  component, correction), kind, label, amount, currency, interval,
  recurrence, before, after, mapped_number, flags.

## Roles

- **Payroll admin** (workspace admins by default): sets up payroll per
  legal entity and does everything the payroll role does.
- **Payroll**: keeps master data, closes months and makes exports.

## Tests

`npx tsx scripts/essentials/test.ts payroll-data` from the repository root,
with `DATABASE_URL` pointing at a migrated test database. Scenarios of the
country packs run as tests too; each test names the design scenario it
proves (`[S1]`).
