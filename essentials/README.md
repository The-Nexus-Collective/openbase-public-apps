# Essentials

First-party apps built like any builder's app: against the public SDK
(`@openbase/app-sdk`), with tests through `createTestClient`, published
through the builder pipeline into the App Store. They live here so CI checks
them against the SDK of the same commit.

| App | What it is |
|---|---|
| [`brain`](brain/README.md) | Brain: the memory of the company and its agents, sorted onto pages per subject with their sources; defines and holds `knowledge@1` |
| [`openpages`](openpages/README.md) | OpenPages: pages in spaces, written together in a block editor, linked, commented, shared with people, teams or a link; works without Brain; experimental |
| [`pdf`](pdf/README.md) | OpenPDF: PDFs of the workspace on the web, the phone and the computer (a native program); fork of PdfCraft |
| [`docs`](docs/README.md) | OpenDocs: Word documents in Drive (`.docx`) on the web, the phone and the computer; built on BetterOffice; in the Office bundle |
| [`sheets`](sheets/README.md) | OpenSheets: Excel workbooks in Drive (`.xlsx`) on the web, the phone and the computer; built on BetterOffice; in the Office bundle |
| [`slides`](slides/README.md) | OpenSlides: PowerPoint presentations in Drive (`.pptx`) on the web, the phone and the computer; built on BetterOffice; in the Office bundle |
| [`events`](events/README.md) | OpenEvents: events with a public page designed by talking to an agent, reservations with tickets and waiting list, confirmation and reminder mails, guest list and check-in |
| [`karten`](karten/README.md) | Karten: personal greeting cards painted by AI from an idea or a photo, versions, print files, secret links, address book and occasion reminders; after karten.ai; experimental |
| [`mail`](mail/README.md) | The mail of a person's own and shared mailboxes, writing with attachments, invitations; experimental |
| [`calendar`](calendar/README.md) | A person's calendars and those of shared accounts, planning with guests and video meetings, free times; experimental |
| [`booking`](booking/README.md) | Booking: public booking pages on a person's lent calendars, live free slots, instant calendar invitations, confirmation and reminder mails, self-service cancel and reschedule; experimental |
| [`contacts`](contacts/README.md) | OpenContacts: a person's address books, those of shared accounts and the workspace directory, vCard import and export; experimental |
| [`meet`](meet/README.md) | Meet: video meetings with waiting room, guests, phone dial-in, recording, speaker-labelled transcripts and plugin hooks on `meeting@1`; experimental |
| [`notetaker`](notetaker/README.md) | Notetaker: plugin for Meet (`meeting@1`) turning speaker-labelled transcripts into notes with summary, decisions, action items with owners and open questions; experimental |
| [`openteams`](openteams/README.md) | Teams: chat for the workspace with channels, direct messages, threads, reactions, files and search, meetings through Meet; on the web, the phone and the computer (a native program in Rust); experimental |
| [`openbuild`](openbuild/README.md) | OpenBuild: OpenCode's desktop app as a program that builds the workspace's apps on the person's computer, with the model through the workspace's credit and a browser to study existing web applications; experimental |
| [`dictation`](dictation/README.md) | OpenDictate: dictation into any program on the computer, a native program for macOS and Windows, with clean-up, personal and team words, and snippets; through OpenBase.one or with a model on the computer; fork of Handy; experimental, held back while we try it |
| [`signature`](signature/README.md) | OpenSignature: PDFs signed in order or in parallel by members and guests by mail, templates, reminders, audit trail, completion certificate and digitally signed PDFs; built on OpenSign; experimental |
| [`vault`](vault/README.md) | Vault: personal and shared vaults for logins, one-time codes and secure notes, encrypted on the device; sharing with fingerprint check, revocation with key rotation, 1Password import; experimental |
| [`project`](project/README.md) | Project: tasks and issues in spaces with their own stages, keys such as `DESK-12`, lists with filters, my tasks, subtasks, labels, comments and files; experimental |
| [`crm`](crm/README.md) | OpenCRM: organizations, people and their dated roles, deals in admin-defined pipelines with a board, one activity timeline, consent and objections, merge and erasure; defines and holds `organization@1`, `person@1`, `affiliation@1`, `deal@2`, `activity@1` (ADR 0095); the base of the OpenGTM bundle; experimental |
| [`pipeline`](pipeline/README.md) | Pipeline: the outbound engine: target accounts and leads per market, suppressions, approvals, Deal Rooms and calls; holds `target-account@1` and `lead@2`, and until its retirement `account@1`, `lead@1`, `deal@1` with a move into OpenCRM; in the OpenGTM bundle; experimental |
| [`playbooks`](playbooks/README.md), [`outreach`](outreach/README.md), [`signals`](signals/README.md), [`rankings`](rankings/README.md), [`ads`](ads/README.md), [`creators`](creators/README.md) | The other OpenGTM apps: markets and messaging, 1:1 mail, intent signals, SEO, ad audiences and creator partners, on OpenCRM's and Pipeline's contracts (identical `shared/` contract copies, checked by `scripts/essentials/contract-copies.mjs`); their navigation hangs under OpenCRM; experimental |
| [`openpost`](openpost/README.md) | OpenPost: plans and publishes posts on ten social networks with a version per channel, reels, stories, shorts and pins, a calendar, posting times and approvals; holds `social-post@1`; in the OpenGTM bundle; experimental |
| [`trends`](trends/README.md) | OpenTrends: listens to YouTube Shorts, Instagram Reels and TikTok for a team's topics, scores posts against each creator's usual views and writes content ideas that reviewers hand to OpenPost; in the OpenGTM bundle; experimental |
| [`hr-core`](hr-core/README.md) | HR Core: people, their employments with dated changes, teams, locations with public holidays, working time and personal details; defines and holds `employee@1`, `employment@1`, `legal-entity@1`, `team@1`, `location@1`, `working-time@1`, `org-assignment@1`, `compensation@1`; in the HR bundle; experimental |
| [`hr-analytics`](hr-analytics/README.md) | HR Analytics: headcount, FTE and turnover on any day and over time, change reports, templates, saved and shared reports, from HR Core's contracts, pay included; experimental |
| [`payroll-data`](payroll-data/README.md) | HR Payroll data: payroll preparation for Germany and Poland, settings per legal entity and country rules with dated values; never computes payroll; in the HR bundle; experimental |
| [`approvals`](approvals/README.md) | Approvals: requests other apps send for approval, steps per app and kind with managers and team leads from HR Core, roles, delegations, reminders and escalation on working days, one inbox and a revision-safe trail; defines and holds `approval@1` (ADR 0009); in the HR bundle; experimental |
| [`leave`](leave/README.md) | HR Leave: leave, sickness and other absences with the law of each legal entity's country from country rule packs (Germany and Poland first); will hold `absence@1`; being built (OPEN-187); in the HR bundle; experimental |
| [`time`](time/README.md) | HR Time: working time per employment by the law of the legal entity's country (country packs for Germany and Poland, dated values and scenarios): clock and timesheet with start and end, warnings that never block, approvals of exceptions through Approvals, the overtime account with time off in lieu for Leave (holds `overtime-account@1`), the month close and the payroll export, retention by country; in the HR bundle; experimental |
| [`offboarding`](offboarding/README.md) | HR Offboarding: the people HR Core records an exit for, confidential until HR shows the run to the person; shares HR Onboarding's step engine (identical `engine/`, checked by `scripts/essentials/shared-copies.mjs`); being built (OPEN-204); experimental |
| [`onboarding`](onboarding/README.md) | HR Onboarding: the people HR Core hires, from the hire to their first weeks; a step engine shared with HR Offboarding (`engine/`, identical copies checked by `scripts/essentials/shared-copies.mjs`); being built (OPEN-203); experimental |
| [`references`](references/README.md) | HR References: German job references, final and interim, drafted from text modules by the manager's assessment, printed for a handwritten signature and filed in the personnel file; holds `reference@1` for Offboarding; being built (OPEN-204); experimental |
| [`compensation`](compensation/README.md) | HR Compensation: salary bands per job of HR Core's catalog, positions in band with the compa-ratio at full time, and the job evaluation into pay categories of equal value (Directive 2023/970); reads pay from HR Core as the HR person using it; being built (OPEN-281); experimental |
| [`app-store-admin`](app-store-admin/README.md) | App Store Admin: the publisher's back office (ADR 0094): the workspace's apps with their state here and in the App Store, and the requests people send about them; holds the publisher service and `publisher-request@1`; experimental, held back while we try it |
| [`sales-inbox`](sales-inbox/README.md) | Private OpenBase.one inbox for service and order entry consultations, held out of the store |

The HR apps follow the UI rules in [`docs/designs/hr-bundle/ui-rules.md`](../docs/designs/hr-bundle/ui-rules.md), with a UI review before a pull request is ready; `node scripts/essentials/ui-rules.mjs [app...]` checks part of them, run by hand.

`bundles/<slug>.json` are App Store bundles: one store page for several
essential apps, e.g. `office` for Docs, Sheets and Slides and `hr-suite` for HR Core,
HR Leave, HR Time, HR Payroll data and Approvals (the format is in
`openbase_guide("store")`). The apps stay separate listings.

An app folder has the template's layout (`openbase.app.ts`, `server/`, `src/`,
`tests/`, `store/`); an app with a desktop program keeps it in `desktop/`
(`openbase_guide("desktop")`). Its `package.json` depends on the SDK and CLI with
`file:../../packages/...`; publishing replaces these with the tarballs the
platform serves, as in every builder's app.

## Test

```bash
scripts/essentials/test.sh [app...]
```

`scripts/essentials/test.sh` needs only Docker: it starts an empty Postgres of
its own on a free port (the image CI uses), builds the SDK, migrates, runs the
tests of the named apps (all of them when none is named) and removes the
database again, also after a failed or interrupted run. Nothing outside the
machine is reached. It passes `ESSENTIALS_*` settings on to the runner. Against
a database of your own, run the steps yourself:

```bash
npm run build -w @openbase/app-sdk
node --experimental-strip-types packages/db/scripts/migrate.ts
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts [app...]
```

`scripts/essentials/test.ts` bundles each app's backend as the builder does,
serves it in place of the runtime, and sends its platform calls to the
platform's own capability code against fresh test environments in Postgres,
with scripted model answers and the fixture embedder. As on the platform,
every test file gets an empty environment of its own, served at its own
address and named in `OPENBASE_TEST_FILES`, so an app's upkeep over its records
sees only that file's; trigger runs go to the environment they belong to. Then it runs the app's
`tests/` with vitest, as `openbase test` does. CI runs it in the
`Essential apps (Postgres)` job, after typechecking every app.

While an app's tests run, the runner dispatches its trigger runs in the
background as the platform does (the platform's dispatcher, polling every
second), so a trigger can run between two steps of a test, not only at
`client.triggers.settle()`. A test that only passes because a trigger ran
later fails here, not in a publish. `ESSENTIALS_DISPATCH=off` turns the
background dispatcher off, for debugging only.

In CI the test files of every changed app are split across up to four jobs,
one for every 40 files: `ESSENTIALS_SHARD=2/4` runs every fourth file of each
app, starting with the second, and an app with no file in a job is skipped.

Before the tests it runs two checks on the code, which CI also runs on every
pull request: `scripts/essentials/loop-calls.mjs` fails a platform call inside
a loop in an app's `server/` (a `for`, a `while`, or a callback of `map`,
`forEach` and the like; a loop that steps by a page or walks a cursor is
fine), and `scripts/tests/test-rules.mjs` fails a test of more than 30 lines,
15 awaited steps, 2 settles or fired triggers, or more than one `[S…]`
scenario, and a test file that waits on real time (`docs/guide/11-codebase.md`,
"Tests").

While the tests run it measures three things, locally as in CI:

| What | Warns over | Fails over, when not listed | List |
|---|---|---|---|
| A test's time | 1 s | 3 s | `slow-tests.json` |
| A test's platform calls: its own steps and the app code and triggers they run | 100 | 200 | `test-calls.json` |
| The platform calls of one action call or trigger run | 40 | 60 | `call-budgets.json` |

The calls of a file's `beforeAll` and `afterAll` count as one test,
`<file> (setup)`, and the runner settles the trigger runs of a test that
called the platform before it closes the test, so a trigger counts for the
test that caused it. Calls are the main
measure: times on CI vary up to threefold, calls much less. A listed entry
fails above twice its listed value, and never below the limit.

The lists hold only what was over the warning before these rules, and they only
go down. The run warns when a test or action now measures under half its
listed value, and fails, in a run of all of an app's test files, when a listed
action or trigger did not run. Lower them from a CI run's measurements: every test job
uploads them as `essentials-measured-<job>`, and

```bash
gh run download <run> --pattern "essentials-measured-*" --dir /tmp/measured
npx tsx scripts/essentials/lower-lists.ts /tmp/measured
```

lowers every entry to what was measured and removes the ones back under the
warning. It never raises an entry or adds one: a new or slower test or action is
made smaller, never listed. The same holds for `loop-calls.json` and
`scripts/tests/test-rules.json`: `--write` on either check lowers its list.
With `ESSENTIALS_LATENCY_MS` set nothing fails on time. The platform's test run
is about five times slower, so a test of 10 s here is over the platform's 60 s
there and stops the publish. The rules for tests are in
`packages/reference/guide/sdk.md` ("Fast and easy to keep") and for calls in
`packages/reference/guide/performance.md`.

The mail service does not run here. For mailboxes, calendars and contacts a
stand-in (`scripts/essentials/no-mailbox.ts`) answers as the service does for
people without a mail account: their lists are empty and whatever they name is
not found. So every app's tests run on its pull request. A test that needs a
real mailbox is written so that it also passes without one; the rest shows in
the platform's test run, which a publish has to pass.

## Publish

```bash
npx tsx scripts/essentials/publish.ts --dry-run [app...]
OPENBASE_URL=... DATABASE_URL=... npx tsx scripts/essentials/publish.ts [app...]
```

`--dry-run` needs no platform: it stages the app's tracked files with locally
packed SDK and CLI, installs them, runs the builder's build script
(`services/app-builder/assets/ob-build.mjs`) and checks (`runChecks`), and
reads the store page. It also runs the platform's design check on
`design.json` and looks, by name, for a test that calls each action and
transition and a test named `[S…]` for each scenario, and fails on what the
publish gate would refuse. CI runs it too.

A real publish, per app:

1. Creates the app in the OpenBase.one workspace if it is not there and submits its `design.json`; stops unless the platform answers it `confirmed`. Then clones its repository, replaces its contents with the staged files and pushes. A Craft program's staged files include `desktop/sdk-files.txt`, the listing of the Craft builder (`desktop/craft-*`, `scripts/essentials/sources.sh`), so a change to the builder publishes it again. When nothing staged changed, it stops here: no new version.
2. Waits for the builder's build and checks.
3. Starts a test run of that build on the platform and waits for it to pass.
4. Publishes the build into the App Store.
5. Marks the listing official (publisher OpenBase.one, listed under Essentials). Workspaces install it from the App Store or a bundle when they want it; nothing is preinstalled. Which official apps are free apps (`library_listings.free_tier`, ADR 0104), the ones a workspace on the free plan picks from in onboarding or the store, is chosen on the "Free apps" page of the admin portal; publishing does not change it.
6. Marks the listing experimental when OpenBase.one's `scripts/essentials/experimental.json` names the app, else clears the mark. The store shows an "Experimental" badge on it and never features it.
7. Hides the listing when OpenBase.one's `scripts/essentials/held.json` names the app, else shows it. A held app runs in the OpenBase.one workspace, where we try it live, and the contracts it defines are registered, so apps reading them can follow it there. No other workspace sees or installs it. A held app cannot be in a bundle. To release one, take it off the list and publish it (run the Essential apps workflow for it); leaving the list alone changes no files of the app, so nothing republishes it by itself. A held app enters the store hidden (`hidden: true` on the publish), so not even its first version shows; the last step only catches up with a list change for an app that did not need a new version.

**Publish order.** The automatic publish runs changed apps side by side, and
the gate refuses a copy of a contract that differs from its owner's published
version. When a pull request changes a contract, publish its owner alone
first, then the apps that copy it. For the OpenGTM move (ADR 0095 §11):
`crm` first, then `pipeline`, then the other OpenGTM apps; Pipeline stops
holding `account@1`, `lead@1` and `deal@1` only in a later release.

Then every bundle in `bundles/` is shared from the same workspace and marked
official; `--dry-run` checks that each names only essential apps and has its
texts in every language.

| Variable | What |
|---|---|
| `OPENBASE_URL` | The platform (app-platform) base URL |
| `OPENBASE_ESSENTIALS_KEY` | Optional: a workspace-wide builder key of the OpenBase.one workspace, allowed to create, push, test and publish apps. Without it the run makes a key of its own for a day and revokes it at the end. Git reads it from the environment through a credential helper; it never appears in a command line or config file |
| `DATABASE_URL` | The system database, for the operator switches (official, experimental, hidden) |

## Store previews

Commit a first image in every `store/<locale>/` folder. Publishing checks
the tracked images alongside the listing. Use a screenshot or illustrate a
specific task with fictional data in that language. Keep the key content
towards the top left because the featured banner crops the right and bottom.

For apps with examples in `scripts/essentials/store-shots/examples-copy.ts`, run
`npx tsx scripts/essentials/store-shots/examples.mts openbuild crm` to refresh
those apps’ `1.webp` files in all languages. Omit the names to render all
examples. Set `CHROME_PATH` if Chrome is outside `/usr/local/bin/google-chrome`.
Remove an app from the examples when replacing its illustration with a screenshot.

The OpenGTM galleries use the listing subtitle and the examples in
`scripts/essentials/store-shots/opengtm-copy.ts`. After changing either, run
`npx tsx scripts/essentials/store-shots/opengtm.mts --app=pipeline,signals`
with the affected app names.

Write subtitles, descriptions and release notes for the person choosing the
app. Lead with a task they recognize. Keep setup requirements and limits clear.
Leave internal contract names, version tags and implementation details out.

## Open-source notices

Docs, Sheets, Slides and PDF ship open-source packages. Each has
`THIRD-PARTY-NOTICES.md` and `src/licenses.ts` (the data of its Open-source
licenses page), generated from the dependencies it ships by `openbase notices`
(`openbase notices --check` fails when they are stale), run in the app's
folder after changing its dependencies. The dry run fails, and a real publish
refuses, while the files of an app with a licenses page are stale.

## Editor translations

The BetterOffice editors take their strings from `@betteroffice/*-i18n`,
whose German and Polish leave strings out and which has no Norwegian. Each
office app therefore ships complete translations in
`src/canvas/locales/<lang>.ts` (German and Polish start from BetterOffice's
own, Apache-2.0); its `tests/editor-locales.test.ts` checks them against the
English strings of the installed editor: every string, nothing extra, the
same placeholders.

## Store images of the office apps

```bash
npx tsx scripts/essentials/store-shots/make.mts [docs|sheets|slides...] [--locale=de,en]
```

renders each app's own canvas editor on localized sample files in headless
Chrome (`CHROME_PATH`, default `/usr/local/bin/google-chrome`) and writes
`store/<locale>/1.webp` (the editor), `2.webp` (a feature) and `3.webp` (the
open-source software inside, from the same notices). Rerun it when the
editor, the store copy (`store-shots/copy.ts`) or the dependencies change.

## Store images of the HR apps

The images of HR Core, HR Leave, HR Time, HR Payroll data and Approvals are
their real pages on a local stack with the HR test bed's demo company
(`scripts/hr-testbed/README.md`), framed with the words of
`scripts/essentials/store-shots/hr-copy.ts`. Every name on them is invented.
With the test bed seeded, once:

```bash
npx tsx --env-file=.local/hr-testbed.env scripts/essentials/store-shots/hr.mts --seed
```

adds what the images show (leave over Christmas, a late time correction,
deputies, approval policies, payroll files) and moves the test workspace's
clock on two nights. Then, with the same environment as the seed
(`OPENBASE_LOCAL_ENV`, `OPENBASE_WEB_URL`, `OPENBASE_URL`, `OPENBASE_WORKSPACE`):

```bash
npx tsx --env-file=.local/hr-testbed.env scripts/essentials/store-shots/hr.mts [hr-core|leave|time|payroll-data|approvals...] [--locale=de,en]
```

writes `store/<locale>/1.webp`, `2.webp` and `3.webp` of each app. English,
German and Norwegian images show the German company, Polish ones the Polish
company. Rerun it when one of these pages or the copy changes, and look at
every image in its language.
