# HR Compensation

HR Compensation is the app of the HR suite for pay structures. It has three parts:

- **Salary bands** per job of [HR Core](../hr-core/README.md)'s job catalog.
- **Positions in band**: where each person's pay sits in the band of their job.
- **Job evaluation**: jobs are rated on four gender-neutral criteria and grouped into pay categories of equal value, as the EU pay transparency rules require (Directive 2023/970).

It is the first app of M4. The decisions behind it are C1–C18 in [`docs/designs/hr-bundle/compensation/checklist.md`](../../docs/designs/hr-bundle/compensation/checklist.md), all taken as recommended by Till on 2026-12-10. It is being built in three steps:

1. Bands and evaluation (OPEN-281): this step.
2. Review cycles with write-back (OPEN-282).
3. Statements and pay transparency (OPEN-283).

The app is experimental and visible in the App Store since 2026-12-14.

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

HR can fill a band's minimum and maximum from a midpoint and a range spread: how far the maximum lies above the minimum, in percent of the minimum.

## Positions in band

Pay is compared as a year at full time (C17):

- a yearly salary is divided by the FTE;
- a monthly salary is multiplied by its salaries a year and divided by the FTE;
- an hourly wage is multiplied by the full-time week and by 52.

From that, Compensation shows:

- the **position**: 0 % at the minimum, 100 % at the maximum;
- the **compa-ratio**: pay against the midpoint;
- whether the pay is below, within or above the band.

HR **exports pay** from the same page: per person FTE, base pay a year as paid and at full time, the hourly rate at full time, recurring components a year, one-time payments and bonuses this year, the target bonus, on-target earnings, the total payout, and the band with position and compa-ratio. Overtime payouts are Time's and not in it.

Under the list, **Outside the band** shows per job who is below or above their band, and the cost to lift everyone below to the minimum, a year at full time, per currency.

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

The legal reading behind this is checked against sources, as of 2026-12-10.

## Review cycles

A review cycle collects proposals from the managers, up HR Core's reporting line, within a budget (C6, OPEN-282).

A cycle is a **review** (raises, promotions, target bonuses, one-time payments) or a **bonus round**: one-time payments only, within a budget, written back to HR Core as bonus components that Payroll data picks up.

1. **Draft.** HR sets up:
   - a unique name;
   - the legal entities (none means all), and optionally who else takes part: employment types, a team, a location, a start day, no raise since a day;
   - the cycle's currency, with a rate HR types for every other currency (C9; nothing is fetched). A new cycle proposes the currency of the HR person's own legal entity, else the one currency all legal entities pay in; where they pay in several, the field stays empty and names them (OPEN-294);
   - the budget, in percent of base pay, counted at full time or as paid, or as a total amount shared out to each worksheet by base pay;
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

   Before completing, HR checks **equal pay**: whether the proposals widen the gap between women and men in base pay at full time in a pay category (§ 7 EntgTranspG). Gender is read as HR and kept nowhere; managers never see it.

   The worksheet sorts, searches and filters (without a decision, decided, below or above the band, with a promotion) and shows amounts per year or per month. HR or a cycle manager picks the columns everyone sees: besides pay, position and the proposal, the budget impact, FTE, band, compa-ratio, last change and on-target earnings with the base share. A worksheet is submitted only once every row has a proposal or *No change*.

   Each row shows where the proposal puts the person in today's band (the new position). HR and cycle managers see each manager's share of the budget, what they proposed and what is left, over budget first.

   A proposal never lowers base pay. Each manager sees the budget for the people below them and what the proposals spend of it. **Submitting** hands the manager's rows to the next manager up; from the top of the chain they go to HR.
4. **Close** (HR or a cycle manager). Rows not yet submitted go to HR, and the managers no longer read the cycle's pay (C7). Their notification that the worksheet is open is taken back (OPEN-294).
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

It names the rating imported for the cycle and, where a target bonus is agreed, on-target earnings a year with the fixed and variable share. It also says that everything else stays as it is. The letter carries the day it was made under the company name.

**Managers read the letters** (Till, 2026-12-11: they follow the pay setting). Once a letter is made, exactly the managers who read the person's pay in HR Core read it: none, the line manager or everyone above, as the legal entity's "Managers see pay" setting says. Compensation asks HR Core who they are (`employment@1 payManagers`), so the rule lives in one place. They see the person's row in the completed cycle, read only, and open the letter from it. When the employment ends, the manager changes or the setting changes, Compensation follows: at once for the person's own employment, and every night for changes further up the line. Every read of a row is logged. There is no separate setting.

**Letters from your own template** (Till, 2026-12-10). In Settings, under Reward letters, HR picks a template for each legal entity, for one language or for every language. The template comes from the workspace's template app: whichever app holds `signature-request@1`, found through the contract and not by its name. Today that is OpenSignature, with a Word file or PDF on the company's letterhead.

Compensation fills these values, each written in the person's language. Settings lists them with their meaning in every language.

| Key | Value |
|---|---|
| `person.name` | the person's name |
| `employer.name` | the legal entity's name |
| `cycle.name` | the cycle's name |
| `letter.date` | the day the letter is made |
| `effective.date` | the day the change applies from |
| `pay.before`, `pay.after` | base pay before and after |
| `pay.raisePercent`, `pay.raiseAmount` | the raise in percent and as an amount |
| `job.new` | the new job |
| `bonus.target` | the new target bonus |
| `bonus.oneTime` | the one-time payment |
| `rating` | the rating imported for the cycle |
| `pay.currency` | the pay's currency |
| `ote.before`, `ote.after` | on-target earnings a year, base pay and target bonus, before and after |
| `split.base`, `split.bonus` | the fixed and variable share of on-target earnings, in percent |

How it works:
- **Preview.** HR previews one letter first, filled through the contract's `preview`. Nothing is sent. The preview shows which values the template needs but this letter leaves empty.
- **Making letters.** Each letter is the filled PDF, kept on the person's row. A Word template takes a moment to become a PDF; those rows say so and are finished by making letters again.
- **Signing for receipt.** Where the template has a signer and HR asks for it, the person signs for receipt. Once signed, the signed copy is filed instead of the unsigned one.
- **Filing.** Letters go into the personnel-file category HR chose.
- **Fallback.** With no template, a template that has since been removed, or no template app, the base letter is made as before, and the cycle says why.

The letter does not replace the statement of changed terms that the law requires (§ 3 NachwG, art. 29 § 3 Kodeks pracy). The cycle writes to HR Core through its keyed actions `changeJob`, `adjust` and `add`. Like a change made in HR Core, these record the change of terms, and HR Core reminds HR of the statement that is owed. The letter is written in the person's own language; failing that, in their legal entity's language; failing that, in English. It is a PDF on the person's row. HR then files the letters into HR Core's personnel files (`employee@1 file`, category correspondence), and each person is told. A letter made again replaces the one on the row and is filed again.

## Pay transparency

The page Pay transparency is our reading of the law, checked against sources, as of 10 December 2026: each duty shows its source and that date, and the page says once that the country rules are not legal advice for an individual case.

Compensation keeps its own country packs in `rules/`, built like HR Time's (`docs/designs/hr-bundle/country-rule-packs.md`). Its `rules/core` is the shared copy, checked by `scripts/essentials/rules-core.mjs`. There are three packs:

- `eu`: the values of Directive 2023/970. Each row has the basis `directive` and the note "Directive, not national law", because the Directive binds employers only once their country transposes it.
- `de`: today's EntgTranspG (§ 10–15).
- `pl`: today's Kodeks pracy, Art. 18³ᶜᵃ and Art. 77².

Polish UC127 values come in once they are law. A law change is a new row with its day, not a release.

For each legal entity, HR sees which duties apply on the company's day, worked out from its country and the headcount of running employments. Each duty shows its source and whether it is law or only the Directive:

- the pay criteria;
- the progression criteria (a country may exempt employers under 50 from them);
- the yearly notice of the right to information;
- answering requests for pay information (Germany: more than 200, three months, the median of at least six of the other sex);
- the gap report (yearly from 250; every three years from 150, and later from 100);
- the joint assessment at a 5 % gap;
- in Poland, the pay regulation and pay information for applicants.

**Establishments and collective agreements** (Germany). For the information right, people count per establishment (§ 12(1) EntgTranspG), not per company. HR keeps the establishments, each legal entity's collective agreement binding and its works council once in HR Core (Settings → Establishments and works councils; `establishment@1`, `works-council@1`, `legal-entity@1`). Compensation reads them: the duties table says whether requests go through the works council (§ 14) and whether its committee may inspect the pay list (§ 13). Locations in no establishment, and people without a location, count as one more establishment; a legal entity without establishments counts as one.

**Works council route** (Germany). Where a legal entity is bound by or applies a collective agreement and the person's establishment has a works council in office (both kept in HR Core), requests go to the works council (§ 14). It is required where the person's establishment has more than 200 people; elsewhere the person may choose it. HR never sees these requests. A council member passes each one on without the name, giving the comparison job and the sex of the person asking. HR answers without the person's own pay, and a council member passes the answer back. An executive (§ 5(3) BetrVG, marked on the person page in HR Core) always asks HR directly, and the works council is not told (§ 13(4)).

**Employer answers** (Germany, § 14(2)). HR may let the employer answer requests itself (Settings → Who answers pay information requests, for a German legal entity bound by or applying a collective agreement). Requests then go to HR. The works council's members see each request's day, comparison job and law, and the day it was answered, never who asked.

**Pay list.** For a legal entity with a works council, HR sees the gross pay list for the committee (§ 13): one row per employment without names, by job and sex, with every component. HR exports it as a spreadsheet and hands it over.

HR writes the **pay criteria** once per legal entity (Art. 6 of the Directive, or Poland's regulamin wynagradzania). A draft only HR reads. Once published, every member of the workspace reads it on the same page.

Each legal entity has **two band settings**, both off by default (C12). The pay criteria are always visible once published.

- **People see all ranges.** Every member reads the bands of that legal entity.
- **People see their own band.** Each person sees the band of their own job and where their pay sits in it, and nobody else's. Compensation keeps this as a copy per person, decided by Till on 2026-12-10:
  - The copy is written by the app itself and read by that person only. HR and colleagues never read it.
  - It holds only the band of the person's job and place on that day: job, minimum, midpoint, maximum and the day it applies from.
  - It is updated when HR Core reports a start, a change of job, legal entity or location, leaving, reduction or erasure. It is also updated on every band change and when the setting is switched.
  - Each night every copy is rebuilt, so a missed event cannot leave a wrong band showing.
  - It needs HR Core to let HR Compensation read people.
  - The person's position in their band uses their own pay, read with their own rights.

**Pay information requests** (C14).

- **Who asks.** Everyone with an account and a running employment asks on the same page. HR can also record a request that a representative, the equality body or the works council passes on with the person's consent.
- **What they name.** A comparison job of HR Core's catalog (else their own job) and up to two pay components, such as an allowance or a bonus (§ 10(1) EntgTranspG).
- **Due day.** It is the shortest answer period of the country packs that may apply: two months under the Directive, three under the EntgTranspG. In Germany, a new request within two years of an answered one needs a reason from HR. HR is reminded once, two weeks before the due day, of every request not yet answered. When the due day is at risk under the EntgTranspG, HR tells the person why (§ 15(3)); the due day stays and the answer follows without further delay. Under the Directive the two months have no extension (Art. 7(4)), so there is no such notice.
- **Follow-ups.** The person asks HR to clarify an answer (Art. 7(2)). The follow-up is linked to the answered request and has no two-year lock.
- **Drafting the answer.** HR drafts it as themselves, from pay and gender HR Core shows them. Gender is never stored, only the figures (C4). The draft contains:
  - the person's pay, as a year at full time and per hour;
  - the group they are compared with: the job's confirmed pay category, else its grade, else the job, naming the job that brought them into it;
  - for each sex: the mean under the Directive, of pay a year at full time and per hour. Under the EntgTranspG (more than 200 people) it is the median of the other sex, of the average monthly gross pay of the last calendar year at full time (§ 11(3));
  - each named component the same way, among the people of the group who receive it, not everyone with zero (Till, 2026-12-11);
  - under the EntgTranspG, whether the comparison job is done mainly by the other sex (§ 15(4));
  - when the named job is not comparable, HR answers for another job and the answer says why;
  - a sex with fewer people than the pack's minimum gets no figure (Germany: 6; elsewhere our default: 5);
  - the published criteria and the use restriction.

  The text is written in the person's language.
- **Sending.** HR checks the draft, edits it and sends it. The person is told, and the day is kept as proof.

**The yearly notice** (Art. 7(3)). Once a year, HR tells everyone of a legal entity that they may ask. The day and the number of people told are kept for each legal entity and year.

Not yet built:
- a PDF of the answer.

**Gender pay gap report** (C15, page Entgeltgefälle). HR sees which legal entities must report and when, according to the country packs.

- **Computing.** HR computes a report for a legal entity and a year, as themselves:
  - Who counts: everyone employed on the last day of the year (or today, while the year runs) whose pay HR reads in HR Core, in the legal entity's currency.
  - What counts: base pay for a year at full time, plus other pay of the year. Other pay is recurring components counted for a year and one-time payments made in the year, without the target bonus, scaled to full time.
  - Gender is read from HR Core and never kept (C4).
- **Indicators.** (a)–(f), and (g) per category: the confirmed pay category, else the grade, else the job. A group with fewer women or men than the pack's minimum shows no figure.
- **Method.** HR makes the method of the report as a PDF for the representatives (Art. 9(6)): who was counted, what counts as pay, the hourly basis, how a gap and the groups are formed, the smallest group and the threshold. It is written in the language of the legal entity's country.
- **Confirming.** HR asks for the report to be confirmed after consulting the representatives. Management signs it off in the Approvals app; rejected, it is a draft again. Without the Approvals app it is confirmed at once. Confirmed, it stays as it is. Every category whose gap reaches 5 % must be justified with an objective, gender-neutral reason (never "negotiated better") or remedied by a date.
- **Joint assessment.** The day the report goes to the monitoring body starts a six-month clock for open gaps. After that, HR records the joint pay assessment with the representatives, and the day it went to the monitoring body (Art. 10(3)). For the share of women and men with a raise after maternity, paternity, parental or carers' leave (Art. 10(2)(e)), HR presses *Count from HR Leave*: Compensation reads the days people came back in the report's year from HR Leave (`leave-return@1`, only the day, never which leave; HR needs HR Leave's HR right) and counts who got a raise of base pay at full time within a year of coming back. The text keeps only the counts; HR can change it.
- **Sharing.** Once HR shares the report, every member reads it, including (g). Reports export as CSV.
- **Analysis.** HR compares a legal entity and year beyond the report: all pay, base pay, other pay or one component kind, per pay category, job family, level, years in the company, location or team. Segments with too few women or men show no figure; nothing is kept. HR also makes the report as a PDF to hand over.
- **Pair comparison** (BAG 23 October 2025, 8 AZR 300/24). HR sees, per legal entity, each woman and man who has a colleague of the other sex in the same category paid more, with how many and the largest difference. One such colleague is enough for the presumption, whatever the group size. Computed as HR, kept nowhere.
- **Questions** (Art. 9(10)). Whoever reads a confirmed report asks HR to clarify it, including the reasons for a difference, and may say they ask as a workers' representative. Only they and HR read the question and the answer. HR is told of each question, and the person is told of the answer.

The national submission format is not built yet, nor a check of proposals during a cycle.

**Yearly total compensation statement** (C11). On Pay transparency, HR enters what each legal entity adds on top of pay: a label, plus a percent of pay or a yearly amount. Nothing is computed the way payroll would.

Once a year, HR makes the statements for a legal entity. Each person with an account gets a PDF in their language, showing:
- base pay of the year as paid;
- recurring components counted for a year, and one-time payments made in the year;
- the target bonus, listed apart;
- the employer contributions and the total;
- the notice of their right to pay information, so the year's notice counts as sent.

Each person is told, and opens their own statement on the same page.

**Accessible PDFs** (Art. 8). The PDF service tags every PDF for screen readers. Compensation's documents (statements, reward letters, the report's method) name their language and title, read in headings, and give each amount its row header.

Compensation defines and holds **`pay-range@1`** (`contract.ts`, C13): the job, the legal entity or location, the minimum, the maximum and the first day of each band, with no person's data. HR names, in Settings, the apps that may read it as themselves, for example Recruiting for job postings.

## When HR Core reduces or erases a person

Once HR Core reduces a former person to the small record or erases them (`employee@1` `reduced`, `erased`), Compensation holds nothing more of them (OPEN-295). It deletes for good, with history and files:

- their rows in review cycles (name, pay, band position, letters);
- their pay changes;
- their own-band copies, also those already deleted;
- their statements;
- their pay information requests and requests through the works council;
- their questions on gap reports.

What the law asks to keep was filed in HR Core's personnel file, reward letters among it. A request the works council passed on without the name names no one and stays. A record the platform still retains goes on the day it names. A long erasure goes on in further runs.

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

HR (compensation), which defaults to workspace admins, does everything else. Every member reads the published pay criteria, and, where a legal entity shows them, the bands and their own position.

## Tests

The tests run against fake HR Core holders (`tests/helpers.ts`):

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts compensation
```
