# HR Onboarding

HR Onboarding takes the people [HR Core](../hr-core/README.md) hires from the
hire to their first weeks. It reacts to HR Core's `employment@1` and
`employee@1` events and never writes HR Core's data (ADR 0007).

It is built for M3 in steps (OpenProject OPEN-203) and is experimental
(`../experimental.json`) and visible in the App Store since 2026-12-14.
What it does and why is in `docs/designs/hr-bundle/onboarding/` (checklist
Parts A and B, decisions O1–O27) and `docs/designs/hr-bundle/country-rule-packs.md`.

## The step engine (`engine/`)

HR Onboarding and HR Offboarding are two apps that share one step engine (O1):
templates, steps, groups, responsible people, deadlines, reminders, the
digest, the setup check and the engine's collections. An Essential publishes
only its own folder, so each app carries a copy. **The copies are identical**:
`scripts/essentials/shared-copies.mjs` fails CI when they differ, so a change
to the engine goes into both apps in one pull request. Direction words come
from the app: its step kinds, the anchors deadlines count from, and its own
roles on a run.

| File | What |
|---|---|
| `types.ts` | Steps, items, responsible people, deadlines, templates, runs' copied steps, statuses |
| `deadlines.ts` | Due days from an anchor in days, weeks, months or working days, or a fixed day; moving open steps when an anchor moves (O8) |
| `status.ts` | Late, on time, skipped, done; answers a step still needs; progress; blocking and legal steps still open (O10) |
| `templates.ts` | Choosing a template by rules, first match wins (O7); copying it into a run; what applying a new revision changes (O9); the setup check (§1.1) |
| `history.ts` | A run's history of changes the law cares about; a legal step stops blocking only with a reason (O10) |
| `responsible.ts` | Relative roles (the person, manager, dotted-line manager, HR, the app's own roles), teams, groups, named people; HR when nobody is left |
| `notices.ts` | Reminders before and after the deadline per template, overdue steps leaving after three months except legal ones, the Monday digest (O14) |
| `texts.ts` | Texts per language, placeholders, and the answers of other steps a mail may name (`{{step.item}}`) |
| `parse.ts` | Checks of what HR sends for steps, groups and templates |
| `collections.ts` | The engine's collections: step library with its documents (`libraryFiles`), templates, groups, runs, their steps and uploads, with access the app decides (O19); a closed run expires only for the app, to be purged when the person's retention ends (O20) |

`tests/engine.test.ts` tests the engine with plain data; HR Offboarding carries
the same file.

## What people do

- **Onboardings** (`/`, `/runs`, HR (onboarding) and managers; not in a
  guest's navigation, and Start onboardings, Reports and Setup only in HR's):
  the runs the
  reader may see with progress and late steps, by state, with a CSV export
  (a file with every row, only its maker reads it, removed after a day).
- **An onboarding** (`/runs/:id`): its steps with due day, status and who is
  responsible, whether it is ready to start (blocking steps still open), the
  buddy and mentor (HR and the manager name them, O6), and closing it (HR;
  open legal steps need a reason, O10).
- **A step** (`/steps/:id`): what it shows of the new hire (copied values,
  O5) and its items to answer: checkboxes, text, URLs, dates, choices,
  uploads, HR Core details to confirm. Saved any number of times, completed
  once every required item is answered; a manual mail is sent from here.
- **My tasks** (`/tasks`): the reader's open steps, and their own onboarding.
- **The tab on HR Core's person page** (`record:employee@1`, ADR 0010): the
  person's runs the reader may see; HR starts one there. HR Onboarding is also a
  section of HR Core's navigation (`nav:employee@1`, ADR 0040).
- **Setup** (`/setup`, HR (onboarding)): templates with rules, steps in order
  with responsible people, deadline and blocking; the step library; groups;
  every text per language; copy, archive, apply to open runs; the setup check.

## Setup in a workspace

HR names HR Onboarding among HR Core's apps that read people (HR Core's
settings). HR Onboarding's triggers run as the app, and the platform passes
them HR Core's events only for people the app may read. Without that, no
run starts on a hire, HR Core's changes do not reach open runs, and a
person's onboardings are not removed when HR Core reduces or erases them
(O20). An admin also gives HR Onboarding a shared mailbox (Admin, Mail) for
its mails.

## How it works

- **A run starts** on HR Core's `employment@1` `hired` with the first template
  whose rules match (legal entity, country, relationship, location, team; O7),
  or by hand, from the tab or in bulk. It copies the template's steps (O9)
  with their due days from the start, the first working day (weekends
  skipped) or the hire, and the people their roles stand for. One open run
  per employment; a rehire is a new employment and a new run.
- **A run that does not start** never ends silently (OPEN-224): when HR Core
  does not give the employment or its legal entity, no run starts on a
  guessed country; the app asks again after 5, 30 and 120 minutes
  (`startTimer`), then keeps the reason in `starts` and tells HR once. No
  fitting template is kept and told the same way. Start onboardings shows the
  reason; it goes once a run starts.
- **Staff taken over** (OPEN-246): a hire whose agreed start lies more than
  the country pack's `past-start-days` in the past (30 by default; 30 for a
  country without a pack) starts no run on its own and tells nobody. HR can
  still start one by hand.
- **HR per legal entity** (OPEN-242): the role is company-wide, but HR can
  limit a holder to some legal entities (Setup, `saveHrScope`). Reminders,
  notices and HR's steps of a run then go to the holders named for its legal
  entity; a legal entity nobody is named for goes to the holders named for
  none, or to every holder when there are none. A limited holder's run list,
  export and Start onboardings show only what they are HR for (besides runs
  they read as manager, buddy or mentor); the store still lets every holder
  read every run. When the scopes change, HR's open steps follow.
- **A document to sign before the start** (OPEN-245): with a signing app
  installed, the German pack adds the employment contract and the Polish pack
  the new hire's confirmations (the Polish contract stays on paper, OP1). HR
  picks the template in the library; HR sends it, the new hire sees the step
  and signs from the signing app's mail. A fixed-term contract is never
  e-signed: its step is skipped.
- **Payroll data before the first payroll** (OPEN-245): in a step that hands
  payroll data to HR Payroll data (a detail item for `payroll-data`, as the
  packs' hand-over steps have), the new hire, also as a guest, enters the tax,
  insurance and bank fields Payroll data keeps for the country
  (`payroll-proposal@1` `fields`; never the national ID or tax number, which
  HR Core keeps). Onboarding hands them in as the app (`propose`), one
  proposal per area for the run's person; payroll confirms them in HR Payroll
  data. The values sit in `payrollEntries` only until then. Once taken the
  step is done; a refusal shows Payroll data's reason. Without HR Payroll
  data, or until a payroll admin lets HR Onboarding in, the step stays a
  checkbox with a hint; the night or HR (`refreshPayrollForm`) asks again.
- **Who sees what** (O5, O19): HR (onboarding) everything; the new hire (as
  a guest before the start), their manager, buddy and mentor the run (`readers`); responsible people
  their steps with the copied values they need; the new hire never HR's own
  steps; nobody else anything. Only HR closes or cancels a run.
- **Changes** (O8): HR Core's `changed` moves open deadlines and gives the
  manager's steps to a new manager; an account found makes the person
  responsible for their own steps; `left` cancels an open run. A template
  change reaches open runs only when HR applies it, and never done steps or
  steps changed for one person (O9).
- **A legal step that stops blocking** (`editRunStep`, O10): HR may let one
  person's run go on without a legal step that blocks "Ready to start" only
  with a reason. Every change of blocking goes into the run's history (when,
  who, why), which only HR reads and the run page shows under "Changes for
  this person".
- **Mails** (§3): on the due day (a timer), when earlier steps are finished,
  or by hand. The new hire gets a mail at the work email HR Core holds; the
  app sends it from a shared mailbox an admin gave it (Admin, Mail), and HR
  is told when there is none. Everyone else named gets the mail as a
  notification in their language: the app never learns members' addresses.
- **Reminders** (O14): every morning, once from the template's lead days
  before a deadline (7 by default) and every few days while overdue (7),
  never more than once a week per step (OPEN-237). A day's reminders go as
  one message per responsible person and per responsible team, a guest's as
  one mail; the app notes each message (`reminders`) and takes it back once
  each step it named is done, skipped or its run ended, or a later message
  named it again. Every Monday a digest per responsible person; a new digest
  withdraws the earlier ones, so only the current one stays unread. Overdue
  steps leave both after three months, legal steps never.

## Country rule packs (O10)

The law comes from packs in `rules/`, as in HR Leave, HR Time and HR Payroll data:

| Folder | What |
|---|---|
| `rules/core/` | The shared core, **identical in HR Leave, HR Time, HR Payroll data, HR Onboarding and HR Offboarding** (`scripts/essentials/rules-core.mjs`): dated values, pack selection, scenarios. |
| `rules/onboarding.ts` | What HR Onboarding asks a pack: its legal steps (code, obligation, items, responsible, deadline from a dated value, whether it blocks "Ready to start", the form the law asks for, the condition), `deadlineOf` and `applies`. |
| `rules/de/` | Germany, OD1–OD17 of `docs/designs/hr-bundle/onboarding/obligations-de.md`: `values.json`, `pack.ts`, `obligations.json`, `scenarios/`. |
| `rules/pl/` | Poland, OP1–OP18 of `obligations-pl.md`; the steps before admission to work block "Ready to start". |
| `rules/neutral.ts` | Any other country: no legal steps. |

HR creates a country's template under Settings, "Template for a country"
(`seedCountryPack`): the legal steps, the hand-overs to HR Payroll data and,
with a signing app, the document to sign join the library, named in every
language, and the template holds all of them. The table shows each country's
template, how many steps it holds, its documents to sign and the day the legal
steps were last checked against their sources (`countryRules`), with the
standard sentence that the country rules are not legal advice for an
individual case. The step library
never shows a legal step's internal code: it shows the legal basis in words
(`basis_<code>` strings, every language, checked by `tests/help.test.ts`) and
a "Legal · DE" badge. A legal step is read-only; pressing it says why and
offers a copy as an own step. Once
they are in the library, a template for that country keeps every legal step
that applies to everyone, or names a reason for leaving it out. When a run
starts, a step whose fact rules it out is kept as skipped with the reason.
The facts are HR Core's yes-or-no answers, never the values behind them: a
fixed term (a contract end or `contractKind`), under 18 on the start
(`ageBands`), a work or residence permit needed (`workPermit`), the legal
entity in a § 2a sector (`undeclaredWorkSector`, which also asks for the
statement on paper, OD2), and for Poland a fixed term beyond 33 months or
three contracts with the same employer (`fixedTerms`, counted against the
pack's dated limits; then the labour inspector notice applies, OP2). The job
title list (`jobFacts`) says whether the job is food work (OD11, OP4) and has
check-ups (OD9, its occasions fill the reason); the legal entity whether it
uses monitoring (OP9, its information shown in the step) and which statutory
postings apply and where (OD14). A step whose fact HR Core does not give
(leading others, a job not in the list, or no answer) stays open and HR
decides. Uploads into a Polish file name their
part where it is not the category's default (BHP certificates in part B).
Checked against sources, as of the pack's `asOf` date, which HR sees (CP1).

Some legal steps are never in a template; the app adds them when they fall
due (`added` in the pack, `server/added.ts`):

- **A changed term** (OD3) is HR Core's: HR Core records a statement owed
  whenever an essential term changes after the start, due the day it takes
  effect, and the § 5 request; its person page shows it. HR Onboarding keeps
  nothing of the terms; its first statement step tells HR where to look.
- **Repeats** (OD8 yearly, OD11 every two years): when the step is done, a
  timer counts the interval from the day it was given. Thirty days before
  the repeat is due, it joins the employment's open run, or a run of its own
  (`repeat`, shown as "repeat") that closes once its step is done; doing it
  sets the next one. Repeats stop when the employment ends or the person's
  records go.

## Hand-offs

- **Personnel file** (O11): when HR completes a step, its uploads go into the
  person's personnel file through HR Core's `employee@1` `file`, in the
  category the item names (contract, identity, health, qualification…), titled
  in the person's language; the upload keeps HR Core's id. Uploads of others
  wait until HR files them (`fileUploads`): only an HR person may file.
- **HR Leave** (OD16): when HR Leave refuses the figures, HR hears its reason
  (no account yet, no HR Leave HR role, HR Leave not taking them) and what to
  do, never "someone changed this" (OPEN-228). Completing the German leave-certificate step with its days,
  or `recordPreviousLeave` (also Polish on-demand and art. 188 days), records
  the previous employer's figures through HR Leave's `absence-payroll@1`
  `previousEmployer`, as the HR person.
- **HR Time** (OP17): the Polish information on conditions states the night
  time and the settlement period HR Time counts with on the start day, and where
  each comes from, through HR Time's `time-settings@1` `settings`. HR Time answers
  only once an HR Time admin ticks HR Onboarding under Settings, "Apps that ask the
  working-time values"; until then the step says so.
- **HR Payroll data** (O4, OD6, OD15, OP16): each pack adds two hand-over steps:
  the new hire enters their payroll data in HR Payroll data itself, as its own
  proposals, and confirms it here; HR confirms the registrations.

## Steps for other apps (O21)

HR Onboarding defines and holds `onboarding-step@1` (`contract.ts`): each step of
a run as another app sees it, e.g. an Equipment app hearing that the laptop
step was given or done. The record carries the employee and employment refs,
the template key, the library step, the kind, the legal code, the due day and
the responsible people, never the answers or what the step shows of the
person (O5). Events: `assigned`, `overdue` (the night after the due day),
`completed`, `skipped`, `changed`.

It is held on `stepEvents`, a collection of its own kept in step by triggers
(a step created or changed, and the night), so only HR and the apps HR names
under Setup (`allowStepReader`) read it; none by default. The states move
only by the app. A held step goes with its step and with the person (O20).

## The example template

`seedExamples` adds an office onboarding to start from, in every language:
the guest invite, the welcome, the personnel file, the person's own details
in HR Core, accounts, laptop with a mail to the manager naming its serial
number, the workplace, the first day, the buddy and feedback after 30 days.
It has no rules, so it starts no run by itself; legal steps come with a
country's pack. Adding it again brings it up to date.

## HR's screens

- **Start page**: tiles count the onboardings the reader may see (`overview`):
  running and on track, with late steps, before the start and starting within
  14 days, in the first weeks, finished in 30 days; then the list.
- **Start onboardings** (`/start`): HR Core's new hires without an onboarding
  (`hiresWithoutRun`), picked in a list and started with a template or the
  first that matches (`startOnboardings`).
- **Reports** (`/reports`, HR only): per template step how often it ran, is
  late now, was done late and the days to done; the late steps by group and
  by person (`stepReport`).
- **Reminders**: the template editor sets the first reminder and the repeat
  per template (O14).

## Items and mails

- **Document for download**: HR adds the file of a document item to the
  library step (`attachLibraryFile`, the engine's `libraryFiles`). Each new
  run copies it into its own step's uploads, so the people the step names
  open it there, and it goes with the step.
- **Detail items** name the personal details they wait for
  (`personal-details:street,postalCode,city`). HR Onboarding asks HR Core's
  `missingPersonalDetails` which are still empty, never the values: when a
  run starts, on HR Core's changes and every night. Once none is, the item is
  answered and a step without other open required items is done. Without
  names, the person or HR ticks it.
- **Answers in mails**: a mail names the answers of the run's other steps as
  `{{step key.item key}}` (text, URL, date, choice), e.g. the laptop's serial
  number in a mail to IT.
- **Sender**: a mail or welcome names the shared mailbox it is sent from
  (`mailSenders` lists them for HR); its signature is the mailbox's.

## The welcome (§12.2, O2)

A welcome is a library step of kind `welcome`: a mail with sections.

- **Sections**: "Create your account" is always first and cannot be switched
  off. HR switches the workplace (`location@1` with a map link, no outbound
  call), "Meet your team" (the manager, `team@1` and up to ten peers of the
  same team) and the buddy on or off, and adds own sections with a heading,
  a text and a contact person (manager, buddy or mentor). Every text is kept
  per language; the setup check names a missing one.
- **Preview**: in the editor with example values, on a run's step with what
  HR Core and the run give, in any platform language (`previewWelcome`).
- **Sending** (`sendWelcome`): HR sends it now or on a day and time they
  pick. A scheduled welcome is a timer that runs as that HR person, because
  the account invitation is HR Core's `employee@1` `invite`, which the OS
  runs only for a person. HR picks the invitation's language; until the
  person has an account the mail uses it too. A guest gets no invitation
  (Turn into employee gives the account), someone with an account neither.
  The mail goes to the work email, or a guest's private email (O22), from
  HR's mailbox; the step is done once it went out, with what the invite
  answered.

## Before the start: the guest (O3)

- **The invite** (`inviteAsGuest`): HR presses "Invite as a guest" on the
  run, the tab or a guest-invitation step. HR Onboarding reads the private email
  from HR Core's `employee@1` `privateEmail` as that HR person (O22) and
  invites them with `ctx.people.inviteGuest` on the run; the OS's guest
  record holds it as the sign-in email. The guest becomes the run's
  person (`guest` on the run), HR Core hears who it is (`guestInvited`), and
  open guest-invitation steps are done. Only for someone without an account.
- **What the guest sees**: their run and the steps they are responsible for,
  with their uploads; nothing else of the workspace. Data for HR Core waits
  until they join (O4).
- **Joining**: when HR Core names the person's account (its Turn into
  employee), `employee@1` `changed` makes that account the run's person and
  the guest loses access.
- **Mails to the guest** (O22, Till, 2026-12-05): while the person is a
  guest, HR Onboarding keeps a copy of the private email in `guestAddresses`:
  a `sensitive: 'personal'` field only HR (onboarding) and the app read,
  every read logged (`reads: 'logged'`). Step mails, mails on the due day and
  the morning reminders go there through `ctx.mail.send`, in the person's
  language; a guest gets no notifications (ADR 0021). A manual mail to the
  person that someone other than HR sends goes out as the app, since only HR
  reads the address. The copy is erased when HR Core names the account or
  the run closes or is cancelled, whichever comes first. `personAddress` in
  `server/notices.ts` is the one place the address is read. The Monday
  digest stays a notification.
- **When a run closes or is cancelled** (O5), the access it gave ends first
  (runs are final once closed): the guest, buddy, mentor and the people and
  teams of its steps lose it; the member new hire and the manager keep the
  run, HR everything.

## Retention (O20)

HR Onboarding keeps no second personnel file. When HR Core reduces a former
person after the retention period (`employee@1` `reduced`) or erases a person
(`erased`, also a hire entered by mistake), HR Onboarding purges everything it
keeps for them: runs, steps with their uploads and copied values, the
guest's address, the payroll forms with what the person entered, the step
timers and the reminders naming their steps (OPEN-263). What was handed on
(a payroll proposal in HR Payroll data) is that app's, with its own period. A closed or cancelled run is final, so the app first moves
it to `expired` (a transition only the app may run), then deletes and purges
it. Documents the law asks to keep were filed in HR Core with their own
period (O11).

## Roles

- **HR (onboarding)** (`hr`, workspace admins by default): the setup, every
  run, legal steps.

It speaks English, German, Polish and Norwegian.
