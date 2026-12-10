# Domain

Status: confirmed.

HR Analytics answers HR’s questions about the company over time: how many people and FTE on any day, by team, location, legal entity, relationship, job title, cost centre, work mode or manager; hires, exits by type and turnover month by month over a timeframe; base pay a year and for full time, with the median per group and per currency; and every change of team, manager, location, job title, cost centre, work mode, legal entity, relationship, working time and base pay, with the value before and after. It keeps no copy of HR data: each figure is worked out from what HR Core shares (employee@1, employment@1, org-assignment@1, working-time@1, compensation@1, team@1, location@1, legal-entity@1), as the person asking may read it there. HR sees the whole company, a manager their reports. Pay only the person themself, HR with the pay right and the managers their legal entity allows read; everyone else simply sees no pay. A hire is a start without another employment of the person the day before; an exit an end without one the day after, so a move to another legal entity of the group is neither. Turnover is exits over the average headcount. People save reports from sixteen templates or their own settings, keep timeframes relative (the last 12 months), share them with members, who see the figures their own rights allow, and export them as CSV. The figures are callable with an API key.

## Rules

- **R1** Every figure is worked out from the records HR Core lets the person asking read, at the moment they ask; HR Analytics keeps no copy of people, employments or org data, so what HR Core hides from someone never reaches them here.
  - Enforced by: headcountOn, turnoverOver, changeReport, analyticsOverview
- **R2** Someone counts on a day from their start to their last day, both included, in the team, location, job title, manager and working time of HR Core’s dated entries for that day, not today’s values.
  - Enforced by: headcountOn
- **R3** Headcount counts people, FTE sums the employments: a person with two employments on one day counts once in the headcount. An employment without working time that day counts 0 FTE and is named.
  - Enforced by: headcountOn
- **R4** A filter by team takes the teams inside it as well. Filters by location, legal entity and relationship take exactly that value.
  - Enforced by: headcountOn, turnoverOver, changeReport
- **R5** A hire is an employment that starts while the person had no other employment of the group the day before; an exit one that ends with none the day after. A move to another legal entity or relationship without a gap is neither and shows as a change.
  - Enforced by: turnoverOver, changeReport
- **R6** Turnover over a timeframe is its exits divided by its average headcount, taken over the headcount on the first day and at the end of every month. Voluntary turnover counts resignations and retirements. An exit whose type HR Core does not record or does not show the reader counts as of unknown type.
  - Enforced by: turnoverOver
- **R7** A change report lists each change of an org entry or of working time against the entry before, each hire, exit and move within the group, on the day it took effect, with the value before and after. A change shows under a filter when the person matches it before or after the change.
  - Enforced by: changeReport
- **R8** One call works out at most ten years month by month and lists at most 2000 changes, saying how many there are in all.
  - Enforced by: turnoverOver, changeReport
- **R9** Tenure runs from the seniority date, else the start, carried back over moves within the group without a gap.
  - Enforced by: headcountOn, analyticsOverview
- **R10** A saved report keeps only its settings, never figures or people. Its timeframe stays relative (the last 12 months, this year, last quarter) unless fixed days were chosen, and is counted back from the day it runs.
  - Enforced by: saveReport, runReport
- **R11** A saved report belongs to the person who saved it: only they change or delete it. They may share it with members, who see it with the figures their own rights at HR Core allow; the saver is never on that list.
  - Enforced by: saveReport, deleteReport, reports.access
- **R12** Pay comes only from compensation@1, which HR Core lets the person themself, HR with the pay right and the managers their legal entity allows read. A reader who may read no pay entry gets no pay figures, no pay columns and no pay changes, and no error; every other figure stays the same.
  - Enforced by: headcountOn, changeReport
- **R13** Pay a year on a day comes from the pay entry in effect that day: a monthly salary times its salaries a year (12 when none are recorded), a yearly salary as it is, an hourly wage times the weekly hours of that day’s working time times 52; an hourly wage without weekly hours has no yearly figure. Pay for full time is pay a year divided by the FTE of that day, so part-timers compare with full-timers; without an FTE above 0 there is none.
  - Enforced by: headcountOn
- **R14** A group’s pay is the median of its full-time figures and the number of people with one, when all of them are paid in one currency; across currencies the group is marked as mixed and gets no median. The summary gives median, average and count per currency. Currencies are never converted.
  - Enforced by: headcountOn
- **R15** Pay figures are not hidden for small groups: whoever gets a pay figure may read every pay entry under it at HR Core anyway, so a median of one person tells them nothing new.
  - Enforced by: headcountOn
- **R16** A pay change is a later pay entry of an employment whose amount, interval, currency or salaries a year differ from the entry before, shown on the day it takes effect with both entries, the change of the amount in percent when interval and currency stay the same, and HR Core’s reason. The first entry of an employment is its starting pay, not a change, and a move to another legal entity starts a new employment with its own pay.
  - Enforced by: changeReport

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R2)

- Given Ada was an engineer in Engineering until 31 May 2025 and is a senior engineer in Platform since; Cy’s last day was 30 April 2025
- When HR asks for the headcount on 15 May 2025 by team, and again for 1 July and 30 April
- Then Ada counts in Engineering as engineer on 15 May and in Platform as senior engineer on 1 July; Cy counts on 30 April but not on 15 May
- Covers: headcountOn

### S2 (R3)

- Given Ada works 80 % from March 2025 and Dee moved to the Ltd on 1 March 2025
- When HR asks for FTE on 15 February and 15 May 2025 by legal entity, and for Dee’s tenure at the end of 2025
- Then FTE is 4 in February and 2.8 in May, the GmbH has two people and the Ltd one, and Dee’s tenure counts from 2022
- Covers: headcountOn

### S3 (R4)

- Given Platform belongs to Engineering
- When HR filters the headcount by Engineering, Platform, London, the GmbH and working students
- Then Engineering counts Ada in Platform and Bo; each other filter counts only its own people
- Covers: headcountOn

### S4 (R5)

- Given in 2025 Eli was hired, Cy resigned and Dee moved from the GmbH to the Ltd
- When HR looks at 2025 month by month
- Then one hire and one exit (a resignation), Dee’s move is neither, headcount per month and turnover of 1 over an average of 3.7
- Covers: turnoverOver

### S5 (R8) - refused

- Given HR Core’s data
- When someone asks for 26 years month by month
- Then it is refused as too long
- Covers: turnoverOver

### S6 (R10)

- Given today is 27 November 2026
- When the last 12 months, this year, last year, last quarter, last month and a custom timeframe given back to front are worked out
- Then each is the timeframe it names, and the custom one is put the right way round

### S7 (R7)

- Given the changes of 2025
- When HR opens the change report for 2025
- Then it lists Ada’s working time, Dee’s location and legal entity, Cy’s exit with its type, Ada’s team and job title and Eli’s hire, by day, each with before and after
- Covers: changeReport

### S8 (R7)

- Given the changes of 2025
- When HR keeps to job titles, then filters by London, then asks for a kind of change HR Analytics does not know
- Then only Ada’s new title, then only Dee’s move, and the unknown kind is refused
- Covers: changeReport

### S9 (R9)

- Given the group at the end of 2025
- When HR opens the start page as of 31 December 2025 and as of 1 May 2026
- Then it shows 4 people, 3.3 FTE, one hire and one exit in the year, an average tenure of 4.3 years, one person joining soon, people by team and relationship; in May 2026 one person leaving soon
- Covers: analyticsOverview

### S10 (R4)

- Given HR Core’s teams, locations and legal entities
- When someone opens the filters
- Then they see the teams with the team they belong to, the locations, the legal entities and the relationships in use
- Covers: filterOptions

### S11 (R6)

- Given an exit whose type HR Core does not show the reader
- When the turnover of that year is worked out
- Then the exit counts as of unknown type and not as voluntary

### S12 (R10)

- Given the templates
- When HR runs the turnover and the exits template as of 31 December 2025, and a template that does not exist
- Then the turnover runs over 2025 with one hire and one exit, the exits list Cy, and the unknown template is refused
- Covers: runReport

### S13 (R10)

- Given the headcount template
- When HR saves it grouped by location for Sales with a setting the app does not know, runs it as of 1 October 2025, and tries to save one without a name
- Then the name is trimmed, the unknown setting dropped, the report shows Berlin and London with one person each, and the nameless one is refused
- Covers: saveReport, runReport

### S14 (R11)

- Given HR saved a report
- When a member looks for it, HR shares it with the member and with themselves, and the member tries to change and delete it
- Then the member sees it only once shared, the saver is not on the list, a manager it is not shared with does not see it, the member is refused both, and HR deletes it for everyone
- Covers: saveReport, deleteReport, runReport

### S15 (R1)

- Given Gil works in Engineering, but HR Core does not let the person asking read him
- When they ask for Engineering’s headcount, the changes since Gil started and the start page
- Then Gil is in none of them: Engineering counts two people, his hire is not listed, and the start page counts seven employments it may read
- Covers: headcountOn, changeReport, analyticsOverview

### S16 (R13)

- Given Ada earns 5,000 EUR a month 12 times a year, Bo 120,000 EUR a year, Eli 15 EUR an hour for 20 hours a week, Dee 70,000 GBP a year at the Ltd and before that 6,000 EUR a month 14 times a year at the GmbH
- When HR asks for the people on 1 October 2025 and on 15 February 2025
- Then Ada has 60,000 EUR a year, Bo 120,000 EUR, Eli 15,600 EUR and Dee 70,000 GBP; in February Dee has 84,000 EUR
- Covers: headcountOn

### S17 (R13)

- Given Ada works 0.8 FTE and Eli 0.5 FTE; someone else has no FTE, an FTE of 0, or an hourly wage without weekly hours
- When HR asks for the people on a day
- Then Ada’s full-time pay is 75,000 EUR and Eli’s 31,200 EUR; without an FTE above 0 there is pay a year but no full-time figure, and an hourly wage without weekly hours has neither
- Covers: headcountOn

### S18 (R14)

- Given on 1 October 2025 Sales has Dee paid in GBP and Eli paid in EUR, and HR Core does not let the reader read Gil in Engineering
- When HR groups the people by team and by legal entity
- Then Sales is marked mixed with two people and no median, Engineering’s median is Bo’s 120,000 EUR, the summary has a median of 75,000 EUR, an average of 75,400 EUR over three people and 70,000 GBP for one, and each legal entity has its median in its own currency
- Covers: headcountOn

### S19 (R15)

- Given Ada is the only person in Platform
- When HR runs the pay by team template as of 1 October 2025
- Then Platform shows Ada’s full-time pay of 75,000 EUR as its median, for one person
- Covers: runReport

### S20 (R16)

- Given Ada got a raise from 5,000 to 5,250 EUR a month on 1 January 2026, and Eli went from 15 EUR an hour to 1,300 EUR a month on 1 March 2026
- When HR asks for the pay changes of 2026, and runs the pay changes template as of 31 December 2026
- Then both are listed on their day with the entries before and after and their pay a year; Ada’s with plus 5 percent and the reason raise, Eli’s without a percent, as the interval changed
- Covers: changeReport, runReport

### S21 (R16)

- Given every employment has a first pay entry, Dee moved to the Ltd with new pay, and Bo has an entry in April 2026 with the same pay as before
- When HR asks for the pay changes from 2019 to 2026, and for all changes of 2025
- Then only Ada’s and Eli’s changes are listed; no first entry, not Dee’s move and not Bo’s repeated entry
- Covers: changeReport

### S22 (R12)

- Given HR Core lets the reader read the people and their working time but no pay entry
- When they ask for the people on a day grouped by team and for the changes
- Then headcount and FTE are there, every pay figure is empty, the summary has no currency, no pay change is listed, and nothing fails

## Shared data

- Asks for **employee@1**: The names of the people counted and of their managers.
- Asks for **employment@1**: Who worked here when: start and last day, legal entity, relationship, seniority date and the type of exit, for headcount, hires, exits and tenure.
- Asks for **org-assignment@1**: Team, manager, location, job title, cost centre and work mode from a date on, so a past day shows the values of that day and a change report shows each change.
- Asks for **working-time@1**: FTE and weekly hours from a date on, for FTE on any day and changes of working time.
- Asks for **compensation@1**: Base pay from a date on (amount, monthly, yearly or hourly, salaries a year, reason), for pay a year and for full time on any day and for pay changes. HR Core shares it only with the person themself, HR with the pay right and the managers their legal entity allows; for anyone else it has no records.
- Asks for **team@1**: Team names and which team a team belongs to, to group and to filter with the teams inside.
- Asks for **location@1**: Location names, to group and filter.
- Asks for **legal-entity@1**: Names of the companies of the group, to group and filter.
