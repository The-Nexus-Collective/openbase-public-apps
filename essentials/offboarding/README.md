# Offboarding

Offboarding takes the people [HR Core](../hr-core/README.md) records an exit
for, from the recorded exit to the last papers. It reacts to HR Core's
`employment@1` and `employee@1` events and never writes HR Core's data
(ADR 0007).

It is built for M3 in steps (OpenProject OPEN-204) and stays experimental and
held back (`../experimental.json`, `../held.json`) until Till releases it.
What it does and why is in `docs/designs/hr-bundle/onboarding/` (checklist
Parts A and C, decisions O1–O27) and `docs/designs/hr-bundle/country-rule-packs.md`.

## The step engine (`engine/`)

Offboarding shares its step engine with [Onboarding](../onboarding/README.md)
(O1). The folder `engine/` and `tests/engine.test.ts` are **identical copies**
of Onboarding's: `scripts/essentials/engine-copies.mjs` fails CI when they
differ, so a change to the engine goes into both apps in one pull request.
What each file does is in Onboarding's README. Offboarding passes its own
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
  with a CSV export.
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
  an employment with an exit. Offboarding is also a section of HR Core's
  navigation (`nav:employee@1`, ADR 0040).
- **Setup** (`/setup`, HR (offboarding)): templates with rules, steps in order
  with responsible people, deadline and blocking; the step library; groups;
  every text per language; copy, archive, apply to open runs; the setup check.

## How it works

- **A run starts** on HR Core's `employment@1` `leaving` with the first
  template whose rules match (legal entity, country, relationship, location,
  team; O7), or by hand, from the tab or in bulk, for an employment with an
  exit date. It copies the template's steps (O9) with their due days and the
  people their roles stand for. One open run per employment.
- **Who sees what** (O1, O19): exits are confidential. HR (offboarding) sees
  every run; members see none by default. The leaver sees their run only once
  HR shows it to them (`releaseRun`), after the exit was told to them; until
  then the steps given to them sit with HR, and a mail that names them waits
  whole, so nobody hears of the exit through Offboarding before the person.
  Managers and anyone else see only the steps that name them, as responsible
  people or as recipients of a mail step, with the values the step copied
  (O5). The run is never hidden again. Only HR closes or cancels a run.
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
  before a deadline and every few days while overdue; every Monday a digest
  per responsible person. Overdue steps leave both after three months, legal
  steps never.

Coming in the next steps of OPEN-204: the stop checks before "Dismissal sent"
(OD19, OD20), the exit documents (DE leave certificate, PL work certificate
and retention notice), the German and Polish packs, and the reference step.

## Roles

- **HR (offboarding)** (`hr`, workspace admins by default; assignable to a
  group HR Core keeps per legal entity, ADR 0062): the setup, every run,
  showing a run to the leaver, legal steps.

It speaks English, German, Polish and Norwegian.
