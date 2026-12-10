# HR Analytics

Headcount, FTE, hires, exits and turnover of the company on any day and over
any timeframe, base pay for those who may read it, and every change of team,
manager, location, job title, cost centre, work mode, legal entity,
relationship, working time and base pay. The first
reader app of the HR suite ([ADR 0007](../../docs/adr/0007-hr-core-contracts.md)):
it defines nothing and keeps no copy of HR data. Every figure is worked out
from what [HR Core](../hr-core/README.md) shares, as the person asking may
read it there, so HR sees the whole company and a manager their reports.

HR Analytics is an official OpenBase.one app, marked experimental in the App
Store. `design.json` holds its collection, actions, rules and scenarios.

## Contracts it reads

| Contract | For |
|---|---|
| `employee@1` | Names of the people and their managers. |
| `employment@1` | Start, last day, legal entity, relationship, seniority date and exit type: headcount, hires, exits, tenure. |
| `org-assignment@1` | Team, manager, location, job title, cost centre and work mode from a date on: the values of a past day, and each change. Defined by HR Core with this app as its first reader. |
| `working-time@1` | FTE and weekly hours from a date on. |
| `compensation@1` | Base pay from a date on: amount, month, year or hour, salaries a year, reason. Defined by HR Core with this app as its first reader. Only the person themself, HR with the pay right and the managers the legal entity lets read it; anyone else gets no records, so pay is simply absent for them. |
| `birthday@1` | Day and month of the people who agreed that colleagues see them, never the year. |
| `gender-figures@1` | HR Core's counts and full-time base pay by gender per group, with the small counts and those they could be worked out from left empty. No person's gender. |
| `team@1`, `location@1`, `legal-entity@1` | Names, and the teams inside a team. `timeZone` and `isDefault` of the legal entities name the company's zone: "today", the default timeframes and the birthdays window count in the default legal entity's zone (Europe/Berlin when HR Core names none); the screens read it from `dayZones`. |

It reads them through the change feed (`ctx.formats.changes`), which has no
depth limit, on every call. A hire is a start without another employment of
the person the day before, an exit an end without one the day after, so a
move to another legal entity of the group is a change, not a hire and an exit.
Turnover is the exits over the average headcount (on the first day and at
every month's end); voluntary turnover counts resignations and retirements.
An exit type HR Core does not show the reader counts as unknown.

Pay a year follows HR Core's rule: a monthly salary times the salaries a year
(12 if none are recorded), a yearly salary as it is, an hourly wage times the
weekly hours of that day times 52. Pay for full time divides it by the FTE of
that day, so part-timers compare with full-timers. A group gets the median of
its full-time figures when everyone in it is paid in one currency and is
marked as mixed otherwise; the summary has median, average and count per
currency, never converted. A group's pay figures (median, the summary per currency, a cost centre's
pay) show only when the group has at least HR Core's minimum group size of
people whose pay the reader may read, not counting the reader; otherwise
they stay empty with a note why. With one other person you could subtract
your own pay, and the median of an odd group is one real person's pay. Each
person's own row keeps their pay. A pay change is a
later entry whose amount, interval, currency or salaries a year differ from
the one before, with the percent (same interval and currency only) and the
reason; the first entry of an employment is not a change.

## What it shows

- **Overview**: headcount, FTE, hires, exits and turnover over the last 12
  months, average tenure, who joins or leaves in the next 90 days, the
  months as charts, people by team and relationship. Filters by team (with
  the teams inside it), location, legal entity and relationship; any day.
- **Reports**: one day (`headcountOn`, grouped by team, location, legal
  entity, relationship, job title, cost centre, work mode or manager, with
  one row per employment), over time (`turnoverOver`, month by month) and
  changes (`changeReport`, before and after, by kind), the next birthdays
  people share (`birthdaysAhead`) and HR Core's figures by gender
  (`genderFigures`). Sixteen templates, among them "Pay by team", "Pay
  changes" (the last 12 months) and "Gender pay gap"; saved reports and
  templates are one table each. Saved reports keep their settings only,
  with relative timeframes, and can be shared with members, who see the
  figures their own rights allow. CSV export in the reader's language
  (months in words, amounts with their currency), named after the report
  and the day it counts.
- **Pay**: only in a report that asks for it ("Show base pay", `showPay`,
  saved with the report): "Pay by team" and "Gender pay gap" do, the
  headcount templates don't, so a headcount someone shares shows no pay.
  The checkbox is offered only to readers who may read pay (`payReadable`).
  Then, where the reader may read base pay, a day shows each person's pay
  a year and for full time, the full-time median per group and a summary per
  currency, and the change list shows pay changes with before, after, percent
  and reason, each amount formatted in the reader's language. A pay template
  without pay the reader may read says so instead of showing an empty table.
- **API**: the read actions are callable with an API key, as the key's
  person (`runReport` runs a saved report or a template).
- **In-app help**: each page and section starts with a sentence on what it
  shows, and a labelled button, "How are these figures counted?", says how
  its figures are counted (`src/help.tsx`, strings `term_<figure>` and
  `termText_<figure>`). Every chart names its axes. Values HR Core shares
  (relationship, work mode, exit type, pay reason) carry HR Core's names.
- **In HR Core**: its pages show as the section "Analytics" in HR Core's
  navigation (ADR 0040).

## Not yet

Children (HR Payroll data's; no contract shares them with HR Analytics).

## Tests

`tests/helpers.ts` sets up a small group as fake holders of HR Core's
contracts (`fakeHolder`), with fixed days. The local runner installs HR
Core's manifest beside the app so the contracts resolve, as they do in the
Essentials workspace.

It speaks English, German, Polish and Norwegian.
