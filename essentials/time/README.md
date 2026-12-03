# Time

Working time for every employment HR Core holds, checked against the law of
the legal entity's country. Built for M2 of the HR bundle (OPEN-188); held
back and experimental until the whole M2 scope is in.

The design is in `docs/designs/hr-bundle/time/checklist.md` (T1–T18, §22
Germany, §23 Poland), `docs/designs/hr-bundle/country-rule-packs.md`
(CP1–CP4) and `docs/designs/hr-bundle/obligations-pl.md` (PQ1–PQ16).

## What is there

- **Settings** (`/settings`, Time admins): per legal entity from a day on,
  the day a month closes by itself (T3, default the 10th), how many days
  back people change their own entries (T3, default 14), the break after
  which an entry starts a new workday (T4, default 4 hours) and whether
  managers see who is clocked in (T18, off). A value the law sets is never
  a setting: it comes from the country pack.

## What Time reads

From HR Core: `employee@1`, `employment@1`, `legal-entity@1` (the country
picks the pack), `location@1` (time zone) and `working-time@1` (target hours
through `plannedHours` and `personDays`). In a workspace, HR names Time under
"apps that read people" in HR Core so Time's schedules read as the app.

## Test

```bash
DATABASE_URL=postgres://… npx tsx scripts/essentials/test.ts time
```
