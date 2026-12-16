# HR Offboarding

HR Offboarding takes the people [HR Core](../hr-core/README.md) records an exit
for, from the recorded exit to the last papers. It reacts to HR Core's
`employment@1` and `employee@1` events and never writes HR Core's data
(ADR 0007).

It is built for M3 in steps (OpenProject OPEN-204) and is experimental
(`../experimental.json`) and visible in the App Store since 2026-12-14.
What it does and why is in `docs/designs/hr-bundle/onboarding/` (checklist
Parts A and C, decisions O1–O27) and `docs/designs/hr-bundle/country-rule-packs.md`.

## The step engine (`engine/`)

HR Offboarding shares its step engine with [HR Onboarding](../onboarding/README.md)
(O1). The folder `engine/` and `tests/engine.test.ts` are **identical copies**
of HR Onboarding's: `scripts/essentials/shared-copies.mjs` fails CI when they
differ, so a change to the engine goes into both apps in one pull request.
What each file does is in HR Onboarding's README. HR Offboarding passes its own
direction words (`shared/offboarding.ts`):

- **Kinds**: the engine's (general, mail, sign, legal), plus `document` (the
  exit documents the app draws, O12) and `reference` (the step that opens a
  reference, O27). HR creates general, mail and sign steps; the others come
  from the app.
- **Anchors**: `exit` (`employment@1.exitDate`), `lastWorkingDay` (the exit
  when none is recorded) and `notice`, the day HR records on the run that the
  notice or agreement was handed over (HR Core keeps its own notice date
  inside HR Core, not on the contract).
- **Roles**: none of its own.
- **Access** (O19): see "Who sees what".

## What people do

- **Offboardings** (`/`, `/runs`, HR (offboarding)): every run with its exit
  date, whether it is shown to the person, progress and late steps, by state,
  with a CSV export: a file with every run the reader may see, which only
  they read and which goes a day later (`exports`).
- **An offboarding** (`/runs/:id`): its steps with due day, status and who is
  responsible; whether the dismissal may be sent (blocking steps still open);
  showing it to the person; the day of the notice; closing (open legal steps
  need a reason, O10) and cancelling it with a reason.
- **A step** (`/steps/:id`): what it shows of the person (copied values, O5)
  and its items to answer. A manual mail is sent from here.
- **My tasks** (`/tasks`): the reader's open steps, and their own offboarding
  once HR showed it to them.
- **The tab on HR Core's person page** (`record:employee@1`, ADR 0010): the
  person's runs, for HR and the released leaver only; HR starts one there for
  an employment with an exit. HR Offboarding is also a section of HR Core's
  navigation (`nav:employee@1`, ADR 0040).
- **Setup** (`/setup`, HR (offboarding)): templates with rules, steps in order
  with responsible people, deadline and blocking; the step library; groups;
  every text per language; copy, archive, apply to open runs; the setup check.
  A group member whose every HR Core `employee@1` record is `former` or
  `erased` has left: a group gives them no steps, a group of only leavers
  gives its steps to HR, and the setup check names it. Someone HR Core holds
  no record of (an outside IT partner) stays.

## How it works

- **A run starts** on HR Core's `employment@1` `leaving` with the first
  template whose rules match (legal entity, country, relationship, location,
  team; O7), or by hand, from the tab or in bulk, for an employment with an
  exit date. It copies the template's steps (O9) with their due days and the
  people their roles stand for. One open run per employment. HR Core's
  notice-received day is the run's notice day; a day HR records wins. HR Core
  shares that day only with HR, not with the app reading as itself, so the run
  takes it over when HR opens the run or the run list, and its notice
  deadlines follow (OPEN-233).
- **Sensitive content** (OPEN-233): an exit document's content and the run's
  consents and dismissal record are read by HR (offboarding), not only by
  workspace admins (`sensitive` access of `documents` and `runs`).
- **A run that does not start** never ends silently (OPEN-224): as in HR
  Onboarding, an unread legal entity is asked for again after 5, 30 and 120
  minutes (`startTimer`), then HR is told; no fitting template is told at once.
  An exit whose day already passed when HR Core records it (a former employee
  taken over, OPEN-246) starts nothing on its own and tells nobody; HR can
  still start one by hand.
- **HR per legal entity** (OPEN-242): HR can limit a holder of HR
  (offboarding) to some legal entities (Setup, `saveHrScope`). Reminders,
  notices and HR's steps of a run then go to the holders named for its legal
  entity; a legal entity nobody is named for goes to the holders named for
  none, or to every holder when there are none. A limited holder's run list
  and export show only what they are HR for. When the scopes change, HR's open
  steps follow.
- **Who sees what** (O1, O19): exits are confidential. HR (offboarding) sees
  every run; members see none by default. The leaver sees their run only once
  HR shows it to them (`releaseRun`), after the exit was told to them; until
  then the steps given to them sit with HR, and a mail that names them waits
  whole, so nobody hears of the exit through HR Offboarding before the person.
  Managers and anyone else see only the steps that name them, as responsible
  people or as recipients of a mail step, with the values the step copied
  (O5). The run is never hidden again. Only HR closes or cancels a run.
- **Steps finished at the same moment**: each step's trigger counts the run
  again, may send a mail that waits for earlier steps and may close the run;
  HR may close or cancel the run in that moment too. On a version conflict
  each reads the record again (`again` and `endRun` in `server/runs.ts`), so
  the mail is marked done once and the run ends once, with no failed trigger
  run (S45, S47–S49). A run that ended meanwhile is final and left as it is.
  Another template's steps are written before the old open steps go, so the
  run never looks finished in between (S50).
- **Changes** (O8): HR Core's `changed` moves open deadlines when the exit or
  the last working day moves and gives the manager's steps to a new manager.
  When HR Core no longer records the exit, the run is marked withdrawn and HR
  is told; HR cancels it with a reason (`cancelRun`). On `left` the run goes
  on (papers come after the exit), but the leaver's open steps return to HR
  and mails to them stop (§15.3). HR records the day of the notice
  (`setNotice`); steps counted from it follow.
- **Mails** (§3): on the due day, when earlier steps are finished, or by hand.
  The leaver gets a mail at the work email HR Core holds, from a shared
  mailbox an admin gave the app (Admin, Mail); everyone else named gets it as
  a notification in their language. HR is told when a mail could not go out.
- **Reminders** (O14): every morning, once from the template's lead days
  before a deadline and every few days while overdue, never more than once a
  week per step (OPEN-237). A day's reminders go as one message per
  responsible person and per responsible team; the app notes each message
  (`reminders`) and takes it back once each step it named is done, skipped
  or its run closed or cancelled, or a later message named it again. Every
  Monday a digest per responsible person; a new digest withdraws the earlier
  ones, so only the current one stays unread. Overdue steps leave both after
  three months, legal steps never.

## Before a dismissal is sent (OD18–OD20)

When the employer gives notice (HR Core's `exitType` dismissal, or a Polish
exit mode of notice or termination by the employer), the run's page shows HR
the stop checks of the legal entity's country pack (`stopChecks`):

The pack says who is heard (`representation`: the works council in Germany,
the company union in Poland) and which signatures meet the written form
(`dismissalForms`), and the card speaks accordingly.

- **Works council** (OD19, § 102 BetrVG): where HR Core's legal entity has
  one, HR records the hearing (`recordHearing`: the day, ordinary or
  extraordinary, the answer). The dismissal may go once the council answered
  or its period passed (one week, three days for an extraordinary
  dismissal, dated values); an objection goes with the notice.
- **Special protection** (OD20): severe disability from HR Core's
  `severeDisability`, asked in HR's own call (only HR with HR Core's
  personal-details right gets an answer); maternity and parental leave
  protection from HR Leave's `absence-payroll@1`. Where it applies, HR records
  the day the authority consented (`recordConsent`).
- **Poland** (OP19): the union is told before a notice of an indefinite
  contract (art. 38 KP, 5 days). No notice goes during pregnancy, maternity or
  parental leave as HR Leave reports it (art. 177, 186⁸ KP); no authority can
  allow it, so HR records the day an exception applies (the employer's
  bankruptcy or liquidation, or the union's consent to a dismissal for fault).
- A fact nobody can tell (no answer from HR Core or HR Leave) is **unknown**:
  HR states why the dismissal may go, and the reason is kept.

`recordDismissal` records the notice as sent: signed by hand on paper
(Germany only so, § 623 BGB) or, in Poland, with a qualified electronic
signature (art. 78¹ KC), never a simple e-signature; how it was handed over and when it was
received. It is refused while a blocking step or a stop check is open. The
day of receipt becomes the run's notice day, so steps counted from the
notice follow, and the three weeks to sue (§ 4 KSchG) are shown. The facts
behind the checks are never stored; the consents and the dismissal record
are readable by HR (offboarding) only, also once the run is shown to the
leaver.

The law comes from `rules/` as in HR Leave, HR Time, HR Payroll data and HR Onboarding:
`rules/core/` is the shared core (identical in all five, checked by
`scripts/essentials/rules-core.mjs`), `rules/offboarding.ts` what
HR Offboarding asks a pack, `rules/de/` Germany and `rules/pl/` Poland (values,
obligations, scenarios), `rules/neutral.ts` any other country. Checked against sources, as of
the pack's `asOf` date (CP1).

## Exit documents (O12)

HR adds a country's document steps under Setup (`seedDocuments`) and puts
them into templates: Germany the leave certificate (OD22, § 6 (2) BUrlG),
Poland the work certificate (OP23, OP24) and the notice of the retention
period (OP26). The work certificate also asks HR for what HR Core does not
keep: the employer's NIP or REGON-PKD (required, as the model of the
regulation carries it), the user employers of a temporary work agency
(§ 2 ust. 2) and the period of protection under art. 186⁸ § 1 pkt 2 KP. Each document is a record of its own (`documents`, HR only):

- **Draft** (`draftDocument`): filled from HR Core (person, employment,
  legal entity), the working time (share of full time on the last day),
  HR Leave's `absence-payroll@1` `exit` figures and HR Payroll data's
  `payroll-exit@1` `exit` (garnishments and unpaid dues payroll noted for the
  exit month, the children with names and birth dates, pay from the closed
  exit month), asked in HR's own call; the sickness figures (carer's leave,
  art. 92 days) only when HR Leave shares its sick details. HR needs HR
  Payroll data's role Payroll for the legal entity to get its part. While
  the exit month is not closed, pay on request comes from HR Core and the
  draft says so (`payrollOpen`); a garnishment order on file without details
  is named too (`payrollGarnishment`). What HR Core no longer gives comes from what the run kept at
  its start, and the draft names each app that gave nothing (`unanswered`).
  The pack computes what it must (the Polish retention period:
  10 years from the end of the exit year for hires from 2019, 50 before
  1999; HR decides for 1999–2018). In the country's language unless HR picks
  another; every label and text exists in every language.
- **Complete** (`saveDocument`): HR fills what no app holds (in Poland the
  date of birth, a shortened notice), what an app did not give, and pay on
  request, and may correct any value; the draft shows what the apps gave.
  Germany's leave certificate (§ 6 (2) BUrlG) carries only leave figures, so
  it reads nothing from HR Payroll data.
- **Issue** (`issueDocument`): refused while a required field is empty. The
  PDF is drawn (`ctx.files.renderPdf`); its trigger runs as the HR person
  who issued it, files the PDF in the personnel file through HR Core's
  `employee@1` `file` (the pack's category; Poland part C) and marks the
  step done. An issued document never changes; `fileExitDocument` files it
  again when HR Core refused.
- **Delivery** (`recordDelivery`): in person, by post, to someone the person
  authorised, or electronically with proof.

A document step is done only by its document (or skipped by HR with a
reason), and nothing else holds it back: the Polish certificate is issued on
the last day whatever is still open (art. 97 § 1³ KP).

## Legal steps of the country packs (O10, §16, §17)

A legal step that blocks "Dismissal sent" stops blocking for one person
(`editRunStep`) only with HR's reason. Every change of blocking goes into the
run's history (when, who, why), which only HR reads and the run page shows
under "Changes for this person".

HR creates a country's template under Settings, "Template for a country"
(`seedCountryPack`): its legal steps, the hand-over to HR Payroll data, the
steps every exit has and the exit documents join the library, named in every
language, and the template holds all of them. The table shows each country's
template, how many steps it holds, its exit documents and the day the legal
steps were last checked against their sources (`countryRules`), with the
standard sentence that the country rules are not legal advice for an
individual case. Once they are in the
library, a template for that country keeps every legal step that applies to
every exit, or names a reason for leaving it out (the setup check).

The step library never shows a legal step's internal code: it shows the legal
basis in words (`basis_<code>` strings, every language, checked by
`tests/help.test.ts`) and a "Legal · DE" badge. A legal step is read-only; pressing
it says why and offers a copy as an own step.

- **Germany**: the three weeks to sue after the notice (OD18, § 4 KSchG), the
  job-seeking notice (OD21, § 2 SGB III), the immigration authority within
  four weeks where a permit is needed (OD27), the check-up register (OD28),
  papers and property back with any damage (OD29), the hand-over of
  deregistration, BEA and tax certificate (OD24–OD26).
- **Poland**: the employer's notice on paper with reason and appeal
  instruction (OP19), the foreigner notice within 7 days (OP15), the
  correction of the work certificate (OP25), the non-compete (OP28),
  property back, never a condition of the certificate (OP29), the hand-over
  of ZUS deregistration and final pay (OP27, OP32). Before an employer's
  notice of an indefinite contract the union is consulted (5 days, a stop
  check), and HR sees the notice period and its end (OP20: art. 34, 36 KP,
  from HR Core's contract kind and seniority date; weeks end on a Saturday,
  months on the month's last day).
- **Every country**: the final meeting (manager), accounts in other systems
  (HR, or an IT group HR names), the exit interview with a note only HR reads,
  and the leaver's own steps: their work handed over and company property
  given back, theirs once HR releases the run.

When a run starts, a legal step whose fact rules it out (the employer gives
no notice, no notice at all, no permit needed per HR Core's `workPermit`) is
kept as skipped with the reason; a step whose fact is not known stays open
for HR. Deadlines come from the dated values of the pack's `values.json`.

## The reference step (O12, O27)

Every country template has a reference step. Where the optional
[HR References](../references/README.md) app is installed, HR asks it for the
final reference (`askReference`, `reference@1` `request`, in HR's own call):
HR References drafts, prints and files it, and the step is done when its
`issued` event arrives; a `cancelled` one is forgotten and HR is told.
Without HR References HR writes the text into the step. Poland has no
statutory reference (OP31): a Polish run never asks HR References (the call
is refused, and HR References takes German legal entities only), and its step
takes the optional *opinia* as text.

## Retention (O20)

HR Offboarding keeps no second personnel file. When HR Core reduces a former
person to the small record, or erases them (`employee@1` `reduced`, `erased`),
their runs, steps, uploads, copied values, exit documents, timers and the
reminders naming their steps are purged (OPEN-263); a closed run expires first (an app-only transition of the engine).
What the law asks to keep was filed in HR Core with its own period.
Erasures overlap: HR Core's `reduced` and `erased` at once, several people's
runs named in one reminder, the nightly sweep. The platform refuses to purge a
record that is gone; here that means another erasure removed it first, so it
counts as done and the erasure finishes without an error (OPEN-295).

## Roles

- **HR (offboarding)** (`hr`, workspace admins by default; assignable to a
  group HR Core keeps per legal entity, ADR 0062): the setup, every run,
  showing a run to the leaver, the stop checks and the dismissal record, legal steps.

It speaks English, German, Polish and Norwegian.
