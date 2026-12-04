# Payroll data

Payroll preparation for every employment HR Core holds: the payroll master
data no other app keeps, each month's figures from HR Core, Leave and Time,
a close per legal entity and month, and the files for the tax advisor or the
accounting office. Payroll data never computes pay, tax or contributions
(P1): the advisor's software does. Built for M3 of the HR bundle
(OPEN-197); held back and experimental until the whole M3 scope is in.

The design is in `docs/designs/hr-bundle/payroll-data/` (the checklist with
Till's decisions P1–P10, the German obligations PD1–PD56 and the Polish
PL45–PL92) and `docs/designs/hr-bundle/country-rule-packs.md` (CP1–CP4).

## What is there

- **Start** (`/`, payroll roles): the legal entities HR Core shares, each
  with its country, whether country rules apply and whether a lawyer
  reviewed them (CP1: until then a notice says so), and the payroll
  categories of its country.
- **My payroll data** (`/me`, everyone; the start page for people without a
  payroll role): the person's own payroll master data per employment, what
  is still missing, and changes they propose (P10). Only the fields their
  country opens to them; the payroll roles confirm through the Approvals app
  (`approval@1`, kind `payroll-master-data`), or in Payroll data while none is
  installed or a request was withdrawn there. Nobody confirms their own change.
- **People** (`/people`, payroll roles): everyone a legal entity pays through
  payroll (leavers three months after their exit), with category, masked
  IBAN and what is missing; each person's master data per area (category,
  tax, insurance, bank, family) with its history, edited from a day on.
- **Proposed changes** (`/proposals`, payroll roles): changes waiting.
- **Country rules** (`/rules`): the values of the law in force on a day,
  each with its unit, source and whether the source was checked.
- **Settings** (`/settings`, payroll admins): per legal entity from a day on
  (CP3), the relationships not paid through payroll, where variable items
  come from (the month before by default, P8), payday, the day of the close
  reminder and how the pro rata hint divides pay (P7), and the employer
  numbers (DE company number, tax number, DATEV advisor and client numbers,
  establishments with their own company number; PL NIP, REGON, payer kind,
  tax office, accident rate). A value the law sets is never a setting.
- **Master data** (`records`): one row per employment, area and day, holding
  the area's fields as the country pack names them (`rules/fields.ts` checks
  IBAN, German tax ID and social security number, NIP, REGON and the ZUS
  title by their check digits). A change merges into the row in force that
  day; the same day replaces its row. Values are sensitive, every read is
  logged (`reads: 'logged'`), managers never read them. Not `revision: true`:
  sealed values need the platform key, which the essential apps' test run
  does not have; Leave and HR Core keep their sensitive data the same way.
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
  insurance, for HR to confirm) and
  `retention` per record class (master data, statements, closes, exports).
  `rules/core` is shared with Leave and Time and kept identical by CI
  (`scripts/essentials/rules-core.mjs`); keys two apps read (the continued
  pay weeks, the Polish employer sick days and retention years) have the
  same rows.

## Roles

- **Payroll admin** (workspace admins by default): sets up payroll per
  legal entity and does everything the payroll role does.
- **Payroll**: keeps master data, closes months and makes exports.

## Tests

`npx tsx scripts/essentials/test.ts payroll-data` from the repository root,
with `DATABASE_URL` pointing at a migrated test database. Scenarios of the
country packs run as tests too; each test names the design scenario it
proves (`[S1]`).
