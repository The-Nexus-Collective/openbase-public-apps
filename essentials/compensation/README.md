# HR Compensation

HR Compensation is the app of the HR suite for pay structures. It has three parts:

- **Salary bands** per job of [HR Core](../hr-core/README.md)'s job catalog.
- **Positions in band**: where each person's pay sits in the band of their job.
- **Job evaluation**: jobs are rated on four gender-neutral criteria and grouped into pay categories of equal value, as the EU pay transparency rules require (Directive 2023/970).

It is the first app of M4. The decisions behind it are C1–C18 in [`docs/designs/hr-bundle/compensation/checklist.md`](../../docs/designs/hr-bundle/compensation/checklist.md), all taken as recommended by Till on 2026-12-10. It is being built in three steps:

1. Bands and evaluation (OPEN-281): this step.
2. Review cycles with write-back (OPEN-282).
3. Statements and pay transparency (OPEN-283).

The app stays experimental and held back until Till releases it.

## Pay is HR Core's

Compensation keeps no pay of its own. It reads base pay (`compensation@1`) and working time (`working-time@1`) from HR Core **as the person using it**. So it shows exactly the pay HR Core lets that person read: HR with the pay right, for the people they cover (C7). HR without the pay right sees "No pay you can see" instead of a position.

The review cycles will write agreed pay back through HR Core's keyed write actions (C5):

- `compensation@1 adjust`
- `pay-component@1 add`
- `org-assignment@1 changeJob`

## Bands

A band belongs to a job of HR Core's catalog (`job@1`: name, family, track, level, grade; C2). It holds a minimum, an optional midpoint (halfway when empty) and a maximum of a year's gross base pay at full time, in one currency. A band applies from a given day to one of three places:

- a location;
- a legal entity;
- everywhere.

On a given day, an employment gets the band of its location, else the band of its legal entity, else the band for everywhere. Among those, the latest band that has started applies.

## Positions in band

Pay is compared as a year at full time (C17):

- a yearly salary is divided by the FTE;
- a monthly salary is multiplied by its salaries a year and divided by the FTE;
- an hourly wage is multiplied by the full-time week and by 52.

From that, Compensation shows:

- the **position**: 0 % at the minimum, 100 % at the maximum;
- the **compa-ratio**: pay against the midpoint;
- whether the pay is below, within or above the band.

When there is no position, the page says why:

- no job of the catalog;
- no band;
- no pay the caller may read;
- pay in another currency than the band (currencies are not converted outside a cycle, C9).

The same view is a tab on HR Core's person page, for HR only. Whether people see their own band is a legal-entity setting that comes with OPEN-283 (C12).

## Job evaluation and pay categories

HR gives every job 1 to 10 points on each of the four criteria of Art. 4(4) of the Directive:

- skills;
- effort;
- responsibility;
- working conditions.

The points rate what the job asks, never the person in it. The total is the points weighted by HR's weights, in percent adding up to 100 (equal weights by default), on a scale of 10 to 100. Changing the weights recounts every total.

Compensation suggests categories but does not create them:

- evaluated jobs whose totals fall in the same range of points (10 points by default);
- jobs that are not evaluated, grouped by their grade.

HR confirms each category. A category records:

- what it rests on: the evaluation, the grade, or a collective agreement's pay group (§ 4 (5) EntgTranspG);
- who agreed to it (for example the works council) and when;
- who confirmed it and when.

Until HR confirms categories, jobs count by their grade (C3).

The legal reading behind this has not been reviewed by a lawyer.

## Review cycles

A review cycle collects proposals from the managers, up HR Core's reporting line, within a budget (C6, OPEN-282).

1. **Draft.** HR sets up:
   - a unique name;
   - the legal entities (none means all);
   - the cycle's currency, with a rate HR types for every other currency (C9; nothing is fetched);
   - the budget, in percent of base pay, counted at full time or as paid;
   - the default effective date;
   - whether a sign-off in the Approvals app is needed;
   - the cycle managers.

   HR also adds **guidelines**: a raise in percent for people who meet the conditions (legal entity, location, team, position in band). A person's suggestion is the sum of the guidelines they meet.
2. **Launch** (HR with HR Core's pay right). Compensation reads everyone running in the legal entities, as HR Core shows them to that HR person, and keeps this as the cycle's snapshot:
   - pay and hours;
   - the current target bonus;
   - the job and the band.

   Each person goes onto the worksheet of their nearest manager who has an account. Some people take no part, and the worksheet shows why:
   - no such manager;
   - no pay HR could read;
   - an hourly wage without weekly hours.

   The managers get a notification.
3. **Open.** Everyone in a person's manager chain reads the person's row, pay included. The manager holding the row, and those above them, propose (C6, C18):
   - a new base pay, as a percent or an amount;
   - a promotion to another job of the catalog;
   - a new target bonus;
   - a one-time payment;
   - the effective date;
   - a note.

   A proposal never lowers base pay. Each manager sees the budget for the people below them and what the proposals spend of it. **Submitting** hands the manager's rows to the next manager up; from the top of the chain they go to HR.
4. **Close** (HR or a cycle manager). Rows not yet submitted go to HR, and the managers no longer read the cycle's pay (C7).
5. **Complete** (HR). Every proposal is locked. If the cycle needs a sign-off, the Approvals app is asked first (`approval@1`, kind `compensation-cycle`): approval completes the cycle, rejection opens it again for changes. Without the Approvals app, the cycle completes at once.
6. **Write back** (HR with the pay right). Compensation calls HR Core's keyed actions as that HR person (C5), from the row's effective date, in this order:
   1. `org-assignment@1 changeJob` for a promotion;
   2. `compensation@1 adjust` for the new base pay, with the reason `promotion` or `raise`;
   3. `pay-component@1 add` for a new target bonus, replacing the current one;
   4. `pay-component@1 add` for a one-time payment, as a bonus paid once.

   A row is not written if HR Core's base pay changed since the snapshot; the row says so. Writing back again writes nothing twice.

Cycle **viewers** HR names (for example the management) read every row and the budget and change nothing, until HR takes them off. While a cycle is open HR pastes **performance ratings**, one line per person by personnel number or name; a guideline may name a rating. Everyone who reads a worksheet **exports** what they read as a CSV file in their language (`shared/table-csv.ts`, a copy kept identical across the HR apps by `scripts/essentials/shared-copies.mjs`).

## Pay changes outside a cycle

Between reviews, HR or a manager above a person in HR Core's reporting line asks for one person's raise, promotion, target bonus or one-time payment, from a day (C8). A manager can do so only if they read the person's pay in HR Core: the legal entity decides that. Compensation keeps today's pay as the asker reads it, and asks the Approvals app as itself (`approval@1`, kind `compensation-change`, with the raise in percent, whether it is a promotion and whether the pay is outside the band as attributes). Without the Approvals app, the change waits for a second person in HR. That person checks it by writing it to HR Core.

In both cases, whoever asked never writes their own change (four eyes). This holds even if they are HR themselves. HR writes the change into HR Core through the same keyed actions as a cycle, and never writes it twice. Whoever asked, or HR, can withdraw the change while it is open.

## Reward letters

Once a cycle is completed, HR makes a reward letter for everyone whose change it approved. The letter says what changes from which day:
- base pay, with the raise in percent;
- a new job;
- a target bonus;
- a one-time payment.

It also says that everything else stays as it is. The letter is written in the person's own language; failing that, in their legal entity's language; failing that, in English. It is a PDF on the person's row. HR then files the letters into HR Core's personnel files (`employee@1 file`, category correspondence), and each person is told. A letter made again replaces the one on the row and is filed again.

## Setup

Settings shows HR a setup checklist until HR marks it done:

1. The job catalog in HR Core.
2. The pay right in HR Core.
3. Bands.
4. Weights.
5. The evaluation.
6. Categories.

Each step says when you need it and when you can skip it. The connection to HR Core (whether the caller sees pay) is shown last.

## Roles

HR (compensation), which defaults to workspace admins, does everything. Nobody else uses the app in this step.

## Tests

The tests run against fake HR Core holders (`tests/helpers.ts`):

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts compensation
```
