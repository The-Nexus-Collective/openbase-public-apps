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
