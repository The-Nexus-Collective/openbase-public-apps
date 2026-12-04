# Onboarding

Onboarding takes the people [HR Core](../hr-core/README.md) hires from the
hire to their first weeks. It reacts to HR Core's `employment@1` and
`employee@1` events and never writes HR Core's data (ADR 0007).

It is built for M3 in steps (OpenProject OPEN-203) and stays experimental and
held back (`../experimental.json`, `../held.json`) until Till releases it.
What it does and why is in `docs/designs/hr-bundle/onboarding/` (checklist
Parts A and B, decisions O1–O27) and `docs/designs/hr-bundle/country-rule-packs.md`.

## The step engine (`engine/`)

Onboarding and Offboarding are two apps that share one step engine (O1):
templates, steps, groups, responsible people, deadlines, reminders, the
digest, the setup check and the engine's collections. An Essential publishes
only its own folder, so each app carries a copy. **The copies are identical**:
`scripts/essentials/engine-copies.mjs` fails CI when they differ, so a change
to the engine goes into both apps in one pull request. Direction words come
from the app: its step kinds, the anchors deadlines count from, and its own
roles on a run.

| File | What |
|---|---|
| `types.ts` | Steps, items, responsible people, deadlines, templates, runs' copied steps, statuses |
| `deadlines.ts` | Due days from an anchor in days, weeks, months or working days, or a fixed day; moving open steps when an anchor moves (O8) |
| `status.ts` | Late, on time, skipped, done; answers a step still needs; progress; blocking and legal steps still open (O10) |
| `templates.ts` | Choosing a template by rules, first match wins (O7); copying it into a run; what applying a new revision changes (O9); the setup check (§1.1) |
| `responsible.ts` | Relative roles (the person, manager, dotted-line manager, HR, the app's own roles), teams, groups, named people; HR when nobody is left |
| `notices.ts` | Reminders before and after the deadline per template, overdue steps leaving after three months except legal ones, the Monday digest (O14) |
| `texts.ts` | Texts per language, placeholders |
| `parse.ts` | Checks of what HR sends for steps, groups and templates |
| `collections.ts` | The engine's collections: step library, templates, groups, runs, their steps and uploads, with access the app decides (O19) |

`tests/engine.test.ts` tests the engine with plain data; Offboarding carries
the same file.

## What HR does

- **Setup** (`/`, HR (onboarding)): the templates in order with their rules
  and revision, the step library and the groups, and the setup check: texts
  missing in a platform language, steps without items, mails without
  recipients, unknown placeholders, empty groups, archived steps in use.
- Steps, groups and templates are saved through actions (`saveStep`,
  `saveGroup`, `saveTemplate`, `copyTemplate`, `archiveTemplate`,
  `archiveStep`, `deleteGroup`), also by the assistant. A template is refused
  when a step it names is missing, a key is used twice, it waits for a step
  it does not have, or it leaves out a pack's legal step without a reason.

Coming in the next steps of OPEN-203: runs on HR Core's `hired`, the person's
and the responsible people's views, mails, reminders and the digest, the tab
on HR Core's person page and the list; the time before the start as a guest
(O3); the German and Polish packs; the hand-offs to Payroll data, HR Core's
personnel file and Leave.

## Roles

- **HR (onboarding)** (`hr`, workspace admins by default): the setup, every
  run, legal steps.

It speaks English, German, Polish and Norwegian.
