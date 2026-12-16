# Domain

Design version 0, status: confirmed.

Time records the working time of every employment HR Core holds and checks it against the law of the legal entity's country: Germany and Poland as country packs of dated values and rules, none elsewhere, which HR sees. People clock in and out or add time on a timesheet, always with start and end (T2); one clock per person; an entry counts for the employment HR Core names and for the workday it starts on in the employment's time zone (the location's, else the legal entity's, else the company's), or the one before when it follows within the workday split (T4). Own changes within the edit window count at once; older ones need a reason and an approval; HR changes anyone's time with a reason (T3). Entries are withdrawn, never deleted, and kept two years at least. Overlaps are refused. Each workday is computed by the app with the pack: worked and break minutes, warnings that never block (T9), a break deducted only where allowed (T8, PQ11), hours per premium window (T16). HR sets dated flags such as under 18, never the reason; their warnings reach the person and HR only (T7). Settings per legal entity hold company choices and the values the pack lets a company set, checked against the law; beyond the company's room only with a named agreement (CP2). Exceptions (late changes, rule breaks, work on a day off) are asked about once per person and week through Approvals (approval@1), else the manager or HR decides; approved late changes count, rejected ones do not (T10). Trust-based time is never approved and has no account (T6). The overtime account is a journal per employment (T11): opening balance, corrections, payouts with factor, closed periods, time off in lieu; the open period's overtime is computed live by the pack against HR Core's target hours (T12, T14), with deficits counted or not and hours covered by the salary. Time holds overtime-account@1: a leave app HR allows draws time off in lieu, refused below the floor, and releases it (T13). The person, their manager and HR read time, workdays, weeks and balances; a running clock only under live presence (T18). Reminders for a missing workday and a long clock (T5). Each month closes by itself on the legal entity's close day of the next month (T3): the overtime of a period ending with it is booked on the account and the totals are kept; then nobody changes it until HR reopens it with a reason (T14). HR exports a legal entity's month as a CSV for payroll with hours per premium window (T15, T16). Entries past the country's retention are deleted for good unless HR holds them (T17, PQ8). Clock, timesheet and entries are also an API for other programs (§21); a person's timesheet exports as CSV for an inspection or their request (G9, PL31); My time and Settings show what Time records and who sees it (G11). Policies for groups inside a legal entity set the clock, an own or read-only timesheet, an overtime account or none, and whether managers correct time; HR assigns them from a day, until a day or for good.

## Rules

- **R1** Only Time admins and workspace admins change Time's settings; every member reads them.
  - Enforced by: saveSettings, settings.access
- **R2** A setting stays within its limits (close day 1 to 28, edit window 0 to 62 days, workday split 2 to 14 hours) and names a legal entity HR Core shares; anything else is refused with what to fix.
  - Enforced by: saveSettings, settings.closeDay, settings.editDays, settings.splitHours
- **R3** A legal entity has one settings row per day it takes effect; saving again for that day replaces the row, and each row applies from its day until the next one, with the defaults before the first.
  - Enforced by: saveSettings
- **R4** Time lists the legal entities HR Core shares with the caller, with name and country, so HR sees which country rules apply.
  - Enforced by: legalEntityList
- **R5** Every entry has a start and an end (T2): the end after the start, at most 24 hours later, neither in the future, and a break shorter than the entry; anything else is refused with what to fix.
  - Enforced by: saveEntry, clockOut, entries.end
- **R6** One clock runs per person: clocking in while a clock runs is refused, also when two clock-ins arrive at once. Clocking out turns the clock into an entry of the person's running employment in HR Core, with that employment's time zone.
  - Enforced by: clockIn, clockOut, clocks.unique
- **R7** People add, change and withdraw their own time within the edit window at once (T3). An older day needs a reason and waits for an approval; withdrawing one is for HR. HR records and changes anyone's time with a reason, and the entry shows who changed it; history keeps every old and new value.
  - Enforced by: saveEntry, withdrawEntry
- **R8** An entry counts for the day it starts on in its employment's time zone, or for the workday of the entry before when it starts less than the workday split after that one ended (T4). The zone is the one HR Core names: the location's, else the legal entity's, else the company's (the default legal entity's); the device's only where HR Core names none, and Europe/Berlin where nothing does. A person's today (edit window, reminders, balances) counts in the same zone, a legal entity's months and settings in the legal entity's, and the screens show the server's day.
  - Enforced by: saveEntry, clockOut, dayZones
- **R9** Time of one person never overlaps: an entry overlapping another counting entry is refused.
  - Enforced by: saveEntry, clockOut
- **R10** An entry is read by the person, the workspace manager of the person and HR (Time admins); colleagues do not read it (T18). A withdrawn or rejected entry stays readable but counts for nothing; entries are kept at least two years.
  - Enforced by: entries.access
- **R11** A running clock is read by the person and HR; a manager reads it only while the legal entity allows live presence (T18), through the clock's visibleTo. Where the law asks for monitoring to be announced ahead (Poland: two weeks, PL40), live presence starts that many days after the announcement at the earliest.
  - Enforced by: clocks.access, clockIn, saveSettings
- **R12** A person sees their running employments in HR Core with the legal entity, so the clock asks which one only when there are several.
  - Enforced by: myEmployments
- **R13** Time computes every workday with the country rules of the employment's legal entity, as the app: worked and break minutes, limits and missing breaks as warnings that never block saving (T9), and the hours per premium window (T16). A legal entity in a country without rules gets none, and HR sees it. Entries saved at the same moment (an import, a seed, several clocks) are computed again until their days agree; none is lost and no run fails.
  - Enforced by: days.access, saveEntry
- **R14** In Germany a missing break warns and asks for a reason, unless the legal entity turned on automatic deduction: then the system adds it, marked, and the person may correct the entry (T8). In Poland the statutory breaks are paid and never deducted; only an unpaid break the work regulations set is (PQ11).
  - Enforced by: saveSettings, days.deductedMinutes
- **R15** HR sets dated flags of the kinds the country rules read (T7), never the reason; the person and HR read them, managers never; others cannot set one. Young workers need no flag: HR Core's age bands (employment@1, never the birth date) count as under-18 and under-16 by themselves; HR's flag stays for people whose birth date HR Core does not know (G13).
  - Enforced by: setFlag, endFlag, flags.access, days.hrFindings
- **R16** A workday is read by the person, their manager and HR; warnings that follow from a flag only by the person and HR, so a manager never learns why someone is protected. Such a warning reaches the person and HR as a notification the first time a day shows it, once per day and rule; the entry is never blocked, because the hours were worked and are recorded as they were (art. 178 KP, § 4 MuSchG).
  - Enforced by: days.access, days.hrFindings
- **R17** A legal entity sets only the values its country rules offer, each inside the room the law leaves on the day it applies; a value beyond the company's room needs the agreement it rests on, named with its date (CP2).
  - Enforced by: saveSettings, settings.values
- **R18** Exceptions are collected per person and week and asked about once (T10): changes after the edit window at once, rule breaks, work on a day without target hours and work on an absence day when the week is over, through Approvals as the app (kind time-week, the subject's employment, the manager when no policy says otherwise). Without Approvals, or when it refuses, the manager or HR decides in Time. With the request Time passes the week's facts a policy condition compares: the exception counts, hours worked and target, the longest day, earliest start and latest end, weekend days, time off, breaks, edited and manual entries, and hours per premium window (§10).
  - Enforced by: weeks.ask, decideWeek, weeks.lifecycle
- **R19** An approved week's changes after the edit window count; a rejected week's count for nothing; rule breaks stay recorded either way. A request withdrawn in Approvals leaves the week to HR. A week nobody decides within the legal entity's days (30 unless set; 0 never) expires: Time withdraws the request, its late changes count for nothing and the person is told (§10).
  - Enforced by: weeks.approve, weeks.reject, weeks.withdraw, weeks.expire, saveSettings
- **R20** A new exception after a decision, also a second change on a day already decided, opens the week again; a week whose exceptions are gone before anyone was asked has nothing to approve.
  - Enforced by: weeks.reopen, weeks.clear
- **R21** A week is read by the person, their manager and HR; only the manager and HR decide it in Time, never the person; Time's own steps (ask, withdraw, reopen, clear) run only as the app.
  - Enforced by: weeks.access, weeks.approve, weeks.reject
- **R22** Trust-based working time is recorded like all time but never approved: a change after the edit window counts at once with its reason, and no week is asked about (T6).
  - Enforced by: saveEntry
- **R23** Each employment has one overtime account: a journal whose bookings are never changed; HR books one opening balance, corrections and payouts with their factor, always with a note, and reverses a wrong booking, which stays in the history (T11, T13).
  - Enforced by: bookAccount, reverseBooking, account.journal
- **R24** The balance is the standing bookings plus the open overtime since the last closed period, computed by the country pack against HR Core's target hours; time off already drawn for a later day counts at once and is shown apart as time off ahead; without target hours nothing is invented. The account page shows the person's last twelve months with target, worked and overtime (§11).
  - Enforced by: myBalances, accountBalance, monthHistory
- **R25** A leave app HR allows draws time off in lieu as itself (overtime-account@1), once per absence, refused when the account would go below its floor, and releases it by reversal when the absence is cancelled (T13). Before it asks, the app may ask what hours off would cost: the balance answers the same price draw would book.
  - Enforced by: accountBalance, allowApp, drawTimeOff, releaseTimeOff
- **R26** An account is read by the person, their manager, HR and the app that drew time off from it; colleagues never.
  - Enforced by: account.access, myBalances, monthHistory
- **R27** A month's overtime counts below target too unless the legal entity says otherwise, and the hours a month the salary covers come off a positive month (T11). A legal entity may count it per week instead: a week's days offset each other and the week's result is booked on its last day (§11).
  - Enforced by: saveSettings, myBalances
- **R28** A month closes by itself on the legal entity's close day of the following month, or by HR before it: the overtime of a period ending with the month is booked on the account once, and the month's totals are kept (T3).
  - Enforced by: closeMonth, months.close
- **R29** Nobody changes time in a closed month, not even HR; HR reopens it with a reason, which reverses its period booking until it closes again (T3, T14).
  - Enforced by: saveEntry, withdrawEntry, clockOut, reopenMonth, months.reopen
- **R30** A month is read by the person, their manager and HR; colleagues never (T18).
  - Enforced by: months.access
- **R31** HR exports a legal entity's month for payroll as a CSV file: personnel number, cost centre, target, worked and absent hours, overtime change and balance, hours paid out with factor, time off in lieu, warnings and hours per premium window, whether closed; headers in the exporter's language; only HR reads month exports (T15, T16).
  - Enforced by: exportMonth
- **R32** Entries, workdays (those without an entry too, such as days marked missing) and weeks past the country's retention are deleted for good every night, and a closed month's totals with its record for payroll once its last day is past it, unless HR holds the person's records for a dispute; without country rules nothing is deleted; only HR sets and reads holds (T17, PQ8). In Poland records of an employment begun from 2019 go ten years after the end of the year it ended, never before HR Core's first day of destruction (employment@1 polishRetention, OP34); of one begun before 2019, three years from the day it ended, as the ministry recommended (PL32); HR's flag records-50-years keeps them 50 years from that day.
  - Enforced by: holdRecords, holds.access
- **R33** Other programs record and read time through the API, as the person whose key they use: clock in and out, add, change and withdraw entries, and list a person's entries over at most a year, all or those in one state; only the person, their manager and HR read them (§21).
  - Enforced by: listEntries, clockIn, saveEntry
- **R34** A person's timesheet over at most a year exports as a CSV file with every entry, its change and reason, for an inspection or the person's request (G9, PL31): by the person, their manager or HR; the file is read by the person and HR only.
  - Enforced by: exportTimesheet, exports.access
- **R35** The written terms and documents get an employment's working-time rules from its country pack: breaks, paid or deducted, daily maximum and rest, the overtime model and its period (G15); for the person, their manager and HR.
  - Enforced by: workingTimeRules
- **R36** Work on a Sunday or holiday owes what the country's law says (G5, PL38): the workday keeps each day off owed with its span; it is given on a free weekday in Germany, or a day off from Leave or a company day in Poland, and becomes overdue when its span ends without one; the person and the manager see open and overdue ones, and the month export counts those not given.
  - Enforced by: days.owed, saveEntry
- **R37** People whose hours the country rules only offer (senior executives in Germany, the exempt in Poland) are not reminded to record them, and ArbZG warns nothing for senior executives (§ 18 ArbZG, PQ14). In Poland only HR's flag exempts someone, and the dialog says who qualifies under art. 149 § 2 KP: leading a team or a department is not enough (PL31).
  - Enforced by: setFlag, days.access
- **R38** The balance shows what the country rules and the account find: the legal caps, the Saturday holiday, the highest and lowest balance, and account hours older than the law allows for those flagged (G10, PL30, PL36); findings for HR reach the person and HR only. Where the country caps overtime a year (Poland 150 hours, art. 151 § 3 KP), the balance shows the hours used against the cap from the first hour. A closed month keeps them and its overtime by supplement, which the export shows (PL36).
  - Enforced by: myBalances, closeMonth, exportMonth
- **R39** Time off in lieu costs the account its hours divided by the time-off factor: the law's where it sets one (Poland 1 at the person's request, 1.5 set by the employer), else the legal entity's factor (T13).
  - Enforced by: drawTimeOff, saveSettings
- **R40** In Poland an absence is reported by its second day (PL22, agreed with Leave): the morning reminder of the second planned workday in a row without time or absence names that duty, once per run of missing days, and the manager sees it on that missing day; the run's later days fall under the weekly reminder, and nobody is told per case (T5, OPEN-237).
  - Enforced by: days.access, days.findings
- **R41** HR keeps policies for groups inside a legal entity and assigns them to people from a day, until a day or for good; a policy's empty fields keep the legal entity's settings, and after an assignment ends the legal entity's settings apply again (§1).
  - Enforced by: savePolicy, assignPolicy, endAssignment, assignments.access
- **R42** A policy decides how its people record (§3, §7): without the clock they cannot clock in; with a read-only timesheet they change none of their time; where it lets managers correct, the person's manager adds and changes their time with a reason, like HR; nobody else does.
  - Enforced by: clockIn, saveEntry, withdrawEntry, entries.access
- **R43** People whose policy has no overtime account (the hourly paid) have no balance, no period bookings and no time off in lieu (§11).
  - Enforced by: myBalances, drawTimeOff, closeMonth
- **R44** Changing one's own time while the clock runs stops the clock first and records it as an entry until now (§4).
  - Enforced by: saveEntry
- **R45** Open time follows every change (T12, T14): an absence approved, changed or cancelled in Leave computes its days again at once; every night the open days of the last weeks are computed again for changes of working time, holidays and company days; for months closed in the last three months HR sees what a change would alter, and reopening clears it.
  - Enforced by: months.drift, reopenMonth
- **R46** Rights are separate (§17): Time admins do everything; the role Time setup keeps the settings and policies and reads no one's time; the role Time payroll closes and reopens months, books on accounts and runs the exports.
  - Enforced by: saveSettings, savePolicy, exportMonth, bookAccount, months.close
- **R47** Time admins make someone HR for some legal entities only: they read and correct the time, workdays, weeks, months and accounts of those legal entities' people, as Time admins do for everyone, and nothing of other legal entities; ending it takes the access away (§17).
  - Enforced by: saveHrScope, entries.access, entries.hrTeam
- **R48** The timesheet shows each day with its target from HR Core, the hours worked, time off from Leave and the hours per premium window, on the web and the phone; a timesheet exports as CSV and as PDF, collected once drawn (§12, §15, §19); for the person, their manager and HR. On a phone, where a table row is one card, people show by name and figures with their label, and side-by-side fields and buttons fall below each other.
  - Enforced by: timesheetDays, exportTimesheet, collectPdf
- **R49** Each employment's month is held for payroll as time-month@1 (T15): open while people change it, closed with its hours on the close day (target, worked, absent, overtime change and balance, paid out with factor, time off in lieu, hours per premium window, Polish overtime by 50 and 100 %, Sunday and holiday hours without a day off, the settlement norm), emptied when HR reopens it. Only HR reads it: Time admins, Time payroll, HR for the legal entity, and the apps HR names, never the person or their manager there and no app by default. HR and a named app ask which month of a legal entity closed last (P8). Bringing every payroll record in step works for any number of months.
  - Enforced by: payrollMonths.access, payrollMonths.lifecycle, allowMonthReader, closedThrough
- **R50** A person must record time under MiLoG § 17 when HR flags them or Payroll data says records are required (payroll-facts@1): a mini or short-term job, or a legal entity in a § 2a SchwarzArbG sector, unless the MiLoDokV pay exception applies; without Payroll data's answer the flag alone decides, and the flag overrides a no. Such a person is reminded of a planned workday six days back still without time.
  - Enforced by: flags.access
- **R51** A legal entity's working-time values are held for other papers as time-settings@1: its night window and, in Poland, its settlement period with the span holding the day, or in Germany the weeks hours average over, as Time counts with them on that day. Each says where it comes from: the law, Time's default while the company set none, or the company's setting from its day with the agreement it rests on. Only HR asks: Time admins, Time setup, Time payroll, HR for the legal entity, and the apps HR names for it, never the person or their manager and no app by default. Naming an app for these values lets it read nothing else.
  - Enforced by: legalEntityValues, allowSettingsReader
- **R54** Settings shows HR a setup checklist in order (rules per legal entity, opening balances, policies, flags, HR for some legal entities, connections), each step with when it is needed and when to skip it, until HR marks the setup done; HR can show it again. Only Time admins mark it (Till, 2026-12-09).
  - Enforced by: finishSetup

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1)

- Given a German legal entity in HR Core
- When HR saves a close day of 5 from 1 January
- Then the row is kept and every member reads it
- Covers: saveSettings

### S2 (R1) - refused

- Given a German legal entity in HR Core
- When an employee saves settings for it
- Then it is refused: only Time admins change settings
- Covers: saveSettings

### S3 (R2) - refused

- Given a German legal entity
- When HR saves a close day of 31
- Then it is refused, naming the close day's limits
- Covers: saveSettings

### S4 (R2) - refused

- Given no legal entity of that ref in HR Core
- When HR saves settings for it
- Then it is refused: not a legal entity HR Core shares
- Covers: saveSettings

### S5 (R3)

- Given settings of a legal entity from 1 January
- When HR saves again for 1 January with another edit window
- Then the one row now holds the new edit window
- Covers: saveSettings

### S6 (R3)

- Given settings from 1 January and from 1 July
- When Time asks which apply on a day in March, in August and in the year before
- Then March gets January's, August July's, the year before the defaults
- Covers: saveSettings

### S7 (R4)

- Given a German and a Polish legal entity in HR Core
- When HR opens Time's settings
- Then both are listed with their countries
- Covers: legalEntityList

### S8 (R6)

- Given an employee of the German GmbH in Berlin
- When they clock in and clock out
- Then an entry with start and end counts for their employment, in Berlin's time zone, and no clock runs any more
- Covers: clockIn, clockOut

### S9 (R5) - refused

- Given an employee
- When they add time ending before it starts, or without an end
- Then it is refused, naming the end
- Covers: saveEntry

### S10 (R6) - refused

- Given a person whose clock runs
- When they clock in again, or two clock-ins arrive at once
- Then the second is refused as a conflict
- Covers: clockIn

### S11 (R7)

- Given an employee with a 14-day edit window
- When they add yesterday's time with a break
- Then it counts at once for yesterday
- Covers: saveEntry

### S12 (R7)

- Given an employee with a 14-day edit window
- When they add time 30 days back, first without a reason, then with one
- Then without a reason it is refused; with one it waits for approval
- Covers: saveEntry

### S13 (R7)

- Given an employee's entry of two days ago
- When HR changes its end, first without a reason, then with one
- Then without a reason it is refused; with one it counts, names HR as the last to change it, and history keeps both versions
- Covers: saveEntry

### S14 (R7)

- Given an employee's entry of three days ago and one of 40 days ago
- When they withdraw both
- Then the recent one is withdrawn and still listed; the old one is refused, and HR withdraws it with a reason
- Covers: withdrawEntry, saveEntry

### S15 (R8)

- Given an employee with the default four-hour workday split
- When they record a night shift until 4:00, an hour from 5:00 and two hours from 11:00
- Then the first two count for the day the shift started, the last for the next day
- Covers: saveEntry

### S16 (R9) - refused

- Given an employee's entry from 8:00 to 12:00
- When they add 11:00 to 13:00 the same day
- Then it is refused as a conflict
- Covers: saveEntry

### S17 (R10)

- Given an employee's entry
- When their manager and HR list the employee's entries of that day
- Then both read it
- Covers: saveEntry

### S18 (R10) - refused

- Given an employee's entry
- When a colleague lists the employee's entries of that day
- Then they see nothing

### S19 (R11) - refused

- Given a legal entity without live presence and a colleague clocked in
- When their manager lists running clocks
- Then the manager sees none, HR sees the clock
- Covers: clockIn

### S20 (R11)

- Given HR allowed live presence for the German GmbH under a works agreement
- When an employee of it clocks in
- Then their manager sees the running clock
- Covers: saveSettings, clockIn

### S21 (R12)

- Given an employee of the German GmbH and a member without an employment in HR Core
- When each asks for their employments
- Then the employee gets the GmbH employment, the member none
- Covers: myEmployments

### S22 (R13)

- Given an employee of the German GmbH
- When they record eleven hours without a break
- Then the entry counts, and their workday warns of the daily maximum and the missing break
- Covers: saveEntry

### S23 (R14)

- Given HR turned on automatic breaks for the German GmbH
- When an employee records seven and a half hours without a break
- Then 30 minutes are deducted and marked, and there is no break warning
- Covers: saveSettings, saveEntry

### S24 (R14)

- Given a colleague of the Polish company
- When they record ten hours without a break
- Then nothing is deducted and nothing warns: the breaks are paid
- Covers: saveEntry

### S25 (R15)

- Given a member
- When HR flags them as under 18 from January and ends it in June
- Then the member reads the flag, which ends on 30 June
- Covers: setFlag, endFlag

### S26 (R15) - refused

- Given a colleague flagged as pregnant
- When their manager reads the flag, an employee sets one, and HR sets an unknown kind
- Then the manager sees nothing and both settings are refused
- Covers: setFlag

### S27 (R13)

- Given an employee of the German GmbH
- When they record a night shift from 22:00 to 6:00
- Then their workday shows 8 hours in the night window and 4 in the window from midnight to 4:00
- Covers: saveEntry

### S28 (R16) - refused

- Given an employee flagged as under 18 who worked nine hours
- When their manager reads the workday
- Then the protected warnings are masked

### S29 (R16)

- Given an employee flagged as under 18 who worked nine hours
- When they read their workday
- Then it warns that someone under 18 works at most 8 hours
- Covers: setFlag, saveEntry

### S30 (R16)

- Given an employee's workday
- When their manager reads it
- Then they get it with its warnings

### S31 (R16) - refused

- Given an employee's workday
- When a colleague reads it
- Then they see nothing

### S32 (R17)

- Given the Polish company
- When HR sets a six-month settlement period, first alone, then on a collective agreement without its name, then with it
- Then the first two are refused, the third is saved
- Covers: saveSettings

### S33 (R17) - refused

- Given the German and the Polish company
- When HR sets automatic breaks in Poland, a 12-hour daily limit in Germany and a night window outside 21–7 in Poland
- Then each is refused, naming the value and the law
- Covers: saveSettings

### S34 (R18)

- Given an employee's change 33 days back with a reason, and Approvals installed
- When the morning run asks about open weeks
- Then Approvals is asked once about that week, kind time-week, with one late change and the employment
- Covers: saveEntry, weeks.ask

### S35 (R19)

- Given the week asked about in Approvals
- When Approvals approves it
- Then the week is approved and the change counts
- Covers: weeks.approve

### S36 (R19)

- Given a week with a late change asked about in Approvals
- When Approvals rejects it
- Then the change counts for nothing
- Covers: weeks.reject

### S37 (R19)

- Given a week asked about in Approvals
- When the request is withdrawn there
- Then the week is withdrawn and waits for HR
- Covers: weeks.withdraw

### S38 (R18)

- Given a week with a late change while Approvals refuses Time
- When the manager approves it in Time, after a rejection without a reason was refused
- Then the change counts and the week names the manager
- Covers: decideWeek, weeks.approve

### S39 (R20)

- Given an approved week
- When the employee changes the same day again after the edit window
- Then the week is open again
- Covers: weeks.reopen

### S40 (R20)

- Given a week whose only exception is a late change not yet asked about
- When HR withdraws that entry
- Then the week has nothing to approve
- Covers: weeks.clear, withdrawEntry

### S41 (R21)

- Given an employee's week with a late change
- When their manager reads it
- Then they get it

### S42 (R21) - refused

- Given an employee's week with a late change
- When a colleague reads it
- Then they see nothing

### S43 (R22)

- Given a colleague on trust-based working time
- When they add time 31 days back with a reason
- Then it counts at once and no week is asked about
- Covers: saveEntry

### S44 (R21) - refused

- Given an employee's week waiting for a decision in Time
- When the employee approves their own week and a colleague approves it
- Then both are refused
- Covers: decideWeek, weeks.approve

### S45 (R21) - refused

- Given an employee's week
- When HR runs Time's own steps by hand, a colleague rejects it and the employee approves it
- Then every one is refused
- Covers: weeks.ask, weeks.clear, weeks.withdraw, weeks.reopen, weeks.reject, weeks.approve

### S46 (R26)

- Given an employee at go-live
- When HR books an opening balance of 12 hours
- Then the employee and their manager read 12 hours
- Covers: bookAccount, myBalances

### S47 (R26) - refused

- Given an employee's account
- When a colleague asks for the balance or lists the bookings
- Then they get nothing
- Covers: myBalances

### S48 (R23)

- Given an account with an opening balance
- When HR books a second opening, a payout without factor, a payout of 4 hours at 1.25, and the employee books for themselves
- Then the second opening, the factorless payout and the employee's booking are refused; the balance is 8
- Covers: bookAccount

### S49 (R25)

- Given 8 hours on the account and Leave not yet allowed
- When Leave draws 5 hours, HR allows it, Leave draws 5 again for the same absence and 10 for another
- Then the first is refused, then 5 are booked once and the balance is 3; the 10 hours are refused as an overdraw
- Covers: drawTimeOff, allowApp, accountBalance

### S50 (R25)

- Given 5 hours of time off drawn for an absence
- When Leave releases them twice
- Then the first gives them back, the second has nothing to release
- Covers: releaseTimeOff

### S51 (R23)

- Given a correction of 100 hours booked by mistake
- When HR reverses it
- Then the balance is back and both bookings stay in the history
- Covers: reverseBooking

### S52 (R25) - refused

- Given Leave allowed to draw
- When HR stops it and Leave asks for a balance
- Then it is refused
- Covers: drawingApps, allowApp

### S53 (R27)

- Given a March with 2 hours above and 1.5 below target and an April with 6 above
- When the account credits them with and without deficits, and with 4 hours covered by the salary
- Then 6.5, 8 and 2 hours

### S54 (R24)

- Given 8 hours on the account
- When Leave draws 5 hours for an absence three days from now and asks for today's balance
- Then the balance is 3 at once
- Covers: drawTimeOff, accountBalance

### S55 (R28)

- Given a legal entity with the close day 10, or 1
- When Time asks when November 2026 and December 2026 close
- Then on 10 December 2026 and on 1 January 2027

### S56 (R29)

- Given a member's month long past with four hours HR recorded
- When the member tries to close it, HR closes it, then HR adds an hour
- Then the member is refused, the month closes with 4 hours worked, and HR's hour is refused
- Covers: closeMonth, months.close, saveEntry

### S57 (R29)

- Given the closed month
- When HR reopens it without a reason, the member tries, HR reopens with a reason, adds the hour and closes again
- Then the first two are refused; the month closes again with 5 hours; only HR and Time run its transitions
- Covers: reopenMonth, months.reopen, closeMonth

### S58 (R30)

- Given a member's month
- When the member lists their months
- Then they get it

### S59 (R30) - refused

- Given a member's month
- When a colleague lists it
- Then they see nothing

### S60 (R31)

- Given an employee's month of the German GmbH
- When HR exports it, and the employee tries to export or read it
- Then the CSV names the personnel number under the header in HR's language; the employee is refused and reads nothing
- Covers: exportMonth

### S61 (R32) - refused

- Given an employee in a dispute
- When HR holds their records without a reason and with one, and the employee holds their own
- Then only HR's hold with a reason is kept, and the employee does not read it
- Covers: holdRecords

### S62 (R29) - refused

- Given a member's month
- When the member closes it or reopens it themselves
- Then both are refused: only HR and Time do
- Covers: months.close, months.reopen

### S63 (R33)

- Given an employee's entry with a note
- When the employee and their manager list it through the API, a colleague tries, and the employee asks for a span past a year
- Then the employee and the manager get it; the colleague and the long span are refused
- Covers: listEntries

### S64 (R34)

- Given an employee's entry
- When the employee exports their timesheet for that day, and HR does too
- Then the file holds the entry and the employee reads it
- Covers: exportTimesheet

### S65 (R34) - refused

- Given an employee's timesheet export
- When a colleague reads it or exports the employee's timesheet
- Then they see nothing and are refused
- Covers: exportTimesheet

### S66 (R35)

- Given an employee of the German GmbH and a colleague of the Polish company
- When HR asks for their working-time rules, and a colleague asks for the employee's
- Then Germany: unpaid breaks of 30 and 45 minutes, 10 hours, 11 hours of rest, a running account; Poland: paid breaks, 8 hours, a settlement period; the colleague is refused
- Covers: workingTimeRules

### S67 (R32)

- Given an employee in a dispute
- When HR holds their records with a reason
- Then HR reads the hold
- Covers: holdRecords

### S68 (R24)

- Given an employee of the German GmbH with two planned days of 8 hours in HR Core
- When HR records 10 and 7 hours on them
- Then the balance is 1 hour, all of it open overtime
- Covers: myBalances, saveEntry

### S69 (R28)

- Given that employee's month with 1 hour of overtime
- When HR closes it, then reopens it
- Then closing keeps 16 target, 17 worked and 1 overtime hours and books 1 hour once, the balance staying 1; reopening reverses the booking and the hour is open again
- Covers: closeMonth, reopenMonth

### S70 (R36)

- Given an employee of the German GmbH
- When HR records four hours of their work on a Sunday four weeks ago
- Then the workday owes a rest day, given on the first free weekday of its fortnight
- Covers: saveEntry

### S71 (R36)

- Given a Sunday's rest day with every weekday of its fortnight worked, and a Polish day off
- When Time checks them during the span, after it, and with a day off from Leave
- Then open, then overdue; the Polish one overdue without the day off, given with it

### S72 (R37)

- Given two people with a planned workday yesterday and no time, one exempt from hour records
- When the morning reminder runs
- Then only the other one is reminded and gets a missing day
- Covers: setFlag

### S73 (R38)

- Given a colleague of the Polish company with a highest balance of 1 hour
- When HR records 10 and 8 hours on two planned days
- Then the balance is 2 hours and warns that it is above the highest balance
- Covers: saveSettings, myBalances

### S74 (R38)

- Given that month
- When HR closes and exports it
- Then its overtime is 2 hours at 50 %, a column of the export
- Covers: closeMonth, exportMonth

### S75 (R39)

- Given 2 hours on a Polish account
- When the employer sets 3 hours off
- Then the account gives up 2 hours, at the factor 1.5
- Covers: drawTimeOff, releaseTimeOff

### S76 (R38)

- Given 5 account hours from January and 4 from June, 5 taken out in August
- When Time asks since when hours are open
- Then since June; with only January's 5 and 5 taken out, none

### S77 (R40)

- Given a colleague of the Polish company with a planned workday yesterday and no time
- When the morning reminder runs
- Then they are reminded with the duty to report an absence by its second day, and their manager sees it on that missing day

### S78 (R42)

- Given a member under a policy without the clock, with a read-only timesheet and managers who correct
- When the member clocks in and adds time, the manager adds time without and with a reason, and a colleague adds time
- Then the member and the colleague are refused, the manager's time without a reason is refused, with one it counts and names the manager
- Covers: savePolicy, assignPolicy, endAssignment, saveEntry, clockIn

### S79 (R42) - refused

- Given a member under a policy where managers do not correct
- When their manager adds time for them with a reason
- Then it is refused: only HR does
- Covers: saveEntry

### S80 (R43)

- Given a member with 5 hours on the account
- When they come under a policy without an overtime account
- Then no balance is shown and time off in lieu is refused
- Covers: bookAccount, myBalances, drawTimeOff

### S81 (R44)

- Given a member whose clock runs
- When they add time for an earlier day
- Then the clock has stopped
- Covers: clockIn, saveEntry

### S82 (R41)

- Given an assignment from January to March 2027 to a policy with a 3-day edit window and no clock
- When Time asks for the policy on days before, in and after it
- Then none, the policy, none; the policy's values win, the rest stays the legal entity's

### S83 (R41)

- Given a member under a policy
- When their manager lists the member's policy assignments
- Then they read them

### S84 (R41) - refused

- Given a member under a policy
- When a colleague lists the member's policy assignments
- Then they see nothing

### S85 (R45)

- Given a member with two hours recorded on a day
- When Leave approves an absence on that day
- Then the work on it becomes an exception of the week

### S86 (R45)

- Given a closed month whose planned day had 8 hours
- When HR Core lowers that day to 6 hours, the nightly run passes, and HR reopens the month
- Then the month shows the target 8 → 6 and 2 more hours of overtime; reopening clears it
- Covers: closeMonth, reopenMonth, months.reopen

### S87 (R45)

- Given a closed month's totals
- When Time compares them with the same figures, and with 1 hour more worked
- Then nothing; then worked and overtime

### S88 (R46) - refused

- Given a colleague with the role Time setup
- When they save settings and a policy, export a month and book on an account
- Then settings and policy are saved; the export and the booking are refused
- Covers: saveSettings, savePolicy, exportMonth, bookAccount

### S89 (R46)

- Given a colleague with the role Time payroll
- When they book on an account, export a month and save settings
- Then the booking and the export work; the settings are refused
- Covers: bookAccount, exportMonth, saveSettings

### S90 (R47)

- Given a colleague made HR for the German GmbH
- When they read and correct an employee's entry of the GmbH with a reason
- Then they read it, the correction counts and names them
- Covers: saveHrScope, saveEntry

### S91 (R47) - refused

- Given the colleague HR for the German GmbH, then no longer
- When they read an entry outside the GmbH, and the GmbH's entry after the scope ended
- Then they see nothing
- Covers: saveHrScope

### S92 (R48)

- Given an employee's four hours on a day
- When they open the day, a colleague tries, and they export it as PDF
- Then the day shows 4 hours; the colleague is refused; the PDF is collected
- Covers: timesheetDays, exportTimesheet, collectPdf

### S93 (R19)

- Given a late change on a week asked about in Approvals
- When its timer runs before anyone decided
- Then the request is withdrawn, the week and the change are expired; a second run changes nothing
- Covers: weeks.expire

### S94 (R27)

- Given a legal entity counting per week: +2 h on Monday, -2 h on Tuesday, +1.5 h the week after
- When the account is computed
- Then the first week books nothing, the second 1.5 h on its Sunday
- Covers: myBalances

### S95 (R33)

- Given an employee's confirmed entries on a day
- When a program lists the day's entries in state confirmed
- Then it gets only confirmed entries
- Covers: listEntries

### S96 (R11) - refused

- Given a Polish legal entity turning on live presence from 1 March
- When HR saves it without an announcement day, or announced on 20 February
- Then both are refused; announced on 10 February it saves; a German one needs no announcement
- Covers: saveSettings

### S100 (R19) - refused

- Given a week asked about in Approvals
- When HR, the manager or the person tries to expire it by hand
- Then each is refused; only Time expires a week, when its days ran out
- Covers: weeks.expire

### S97 (R18)

- Given a week with 10 hours on Friday from 06:30 by the clock and 4 hours on Saturday until 01:30, changed by HR
- When Time asks Approvals
- Then the request carries 14 hours worked, target 8, longest day 10, earliest start 6.5, latest end 25.5, one weekend day, one edited and one manual entry
- Covers: weeks.ask

### S98 (R24)

- Given Leave drew 5 hours of time off for a day next week
- When the person opens their balance
- Then the balance already counts it and shows 5 hours of time off ahead
- Covers: myBalances

### S99 (R26) - refused

- Given an employee's recorded months
- When the employee, HR and a colleague open the month-by-month view
- Then the employee and HR see the same months newest first; the colleague is refused
- Covers: monthHistory

### S101 (R15)

- Given HR Core's age bands: under 18 until 9 May, then adult; or under 16 until 1 March, then under 18
- When Time reads them
- Then they become under-18 until 9 May; or under-16 until 1 March and under-18 from then on, with no flag set by HR
- Covers: setFlag

### S102 (R15)

- Given a colleague in Poland HR Core places under 16, with no flag in Time
- When they record seven hours on a day
- Then the day carries the young workers' daily limit for HR and the person
- Covers: saveEntry

### S103 (R48)

- Given a table of months with a person, a state and figures
- When it is drawn on a phone, where a row is one card
- Then the person shows by name and every figure with its label
- Covers: timesheetDays

### S104 (R25)

- Given Leave may draw; a German account at factor 1 and a Polish one where the employer's time off counts 1.5 per hour
- When Leave asks the balance what 2 and 3 hours off would cost
- Then 2 hours cost 2 in Germany; in Poland 3 hours cost 2 set by the employer and 3 at the person's request; without hours no cost comes back
- Covers: accountBalance

### S105 (R49)

- Given time recorded for an employment in a month
- When the month record is made
- Then its payroll record exists, open, without hours
- Covers: saveEntry

### S106 (R49)

- Given a Polish month with four hours on a Sunday without a day off and ten hours on a Tuesday
- When HR closes the month
- Then the payroll record is closed with target and worked hours, two hours of overtime at 50 %, four Sunday hours without a day off and the month's and settlement period's norm
- Covers: closeMonth, payrollMonths.close

### S107 (R49) - refused

- Given a closed payroll record
- When the person, their manager or a colleague read it
- Then they see nothing, while the person still reads their month in Time

### S108 (R49)

- Given someone made HR for the Polish company only
- When they read its payroll records, and the scope ends
- Then they read them while the scope lasts, and not after
- Covers: saveHrScope

### S109 (R49)

- Given a payroll app HR has not named
- When HR names it, then takes it back
- Then it reads nothing before, the months as itself while named, and nothing after
- Covers: allowMonthReader, monthReaderApps, closedThrough

### S110 (R49)

- Given a closed month
- When HR reopens it, adds an hour and closes it again
- Then the payroll record opens without hours, then closes with the new ones
- Covers: reopenMonth, closeMonth, payrollMonths.reopen

### S111 (R49)

- Given time recorded for someone HR Core has no employment for
- When the month is made
- Then no payroll record exists: nothing to pay
- Covers: saveEntry

### S112 (R49)

- Given a close day on the 10th
- When it is the 9th or the 10th of December
- Then the last closed month is October, then November
- Covers: closedThrough

### S113 (R49)

- Given a legal entity's months
- When HR, the person and a named payroll app ask which month closed
- Then HR and the named app get the month, its closed and open counts and the next close day; the person is refused
- Covers: closedThrough

### S114 (R49)

- Given an open month, and a closed one of trust-based time
- When its hours for payroll are read
- Then the open one has none; the trust-based one has no overtime or balance

### S115 (R49) - refused

- Given a payroll record
- When HR closes or reopens it directly instead of the month
- Then it is refused: only Time moves it, following the month
- Covers: payrollMonths.close, payrollMonths.reopen

### S116 (R50)

- Given Payroll data answers for two employments, one of them a mini job
- When Time asks whether records are required, also with an unknown, a refused and no answer
- Then records are required for the mini job; otherwise HR's flag decides

### S117 (R51)

- Given a Polish legal entity that set no working-time values
- When HR asks its values on a day
- Then the night window is 22:00–06:00 and the settlement period one month, both Time's default with the provision they follow
- Covers: legalEntityValues

### S118 (R51)

- Given a Polish legal entity that set a night window of 21:00–05:00 and a three-month settlement period from February, in its work regulations, from a day
- When HR asks its values before and after that day
- Then before it the defaults; after it the company's values, the period's span holding the day, the day they apply from and the agreement
- Covers: legalEntityValues

### S119 (R51)

- Given a German legal entity
- When HR asks its values
- Then the night time of § 2 (3) ArbZG and the 24 weeks of § 3 ArbZG, both the law; no settlement period
- Covers: legalEntityValues

### S120 (R51) - refused

- Given a legal entity's working-time values
- When an employee, a manager, or HR for another legal entity ask them
- Then they are refused; HR for that legal entity gets them until its scope ends
- Covers: legalEntityValues

### S121 (R51)

- Given an app such as HR Core that HR has not named
- When HR names it, then takes it back
- Then it is refused before, gets HR's answer as itself while named, and is refused after
- Covers: allowSettingsReader, settingsReaderApps, legalEntityValues

### S122 (R51) - refused

- Given an app HR named to ask the working-time values
- When it asks which month closed for payroll
- Then it is refused: the values let it read nothing else
- Covers: closedThrough

### S123 (R50)

- Given Payroll data answers for a legal entity in a § 2a sector, once for pay below and once above the MiLoDokV threshold
- When Time asks whether records are required
- Then they are required below the threshold and not above it; another employment that needs them still counts

### S124 (R32)

- Given Polish employments begun in 2019 (ended June 2020) and in 2010 (ended June 2015), an entry each
- When HR Core answers nothing, 10 years with 1 February 2031, or 50 years; and HR set the 50-year flag
- Then begun in 2019: kept until 31 December 2030, or 31 January 2031; begun in 2010: until 30 June 2018 whatever HR Core answers, and until 30 June 2065 with the flag

### S125 (R8)

- Given an employee at a location in New York, a colleague at a location without a zone of a legal entity in Tokyo, and a manager of a legal entity without a zone, in a company whose default legal entity is in São Paulo
- When HR records half an hour for each at 03:07, 20:07 and 01:07 UTC, and the device says Asia/Kolkata
- Then they count on New York's day before, Tokyo's day after and São Paulo's day before, each entry with that zone; the device's zone is not used
- Covers: saveEntry

### S126 (R8)

- Given the same company, and a member without an employment in HR Core
- When the employee and the member open Time, and HR lists the legal entities
- Then the employee's today counts in New York, the member's and the company's in São Paulo; each legal entity shows its zone, one without its own the company's
- Covers: dayZones, legalEntityList

### S127 (R13)

- Given an employee of the German GmbH
- When HR saves a dozen entries on neighbouring days at the same moment
- Then every workday is counted with its hours and no trigger run fails
- Covers: saveEntry

### S128 (R49)

- Given more than 50 months of employments, German and Polish
- When the nightly sync of the months for payroll runs
- Then it ends without failing and every month has its record for payroll

### S129 (R16)

- Given an employee of the Polish company flagged as pregnant for one day with eight target hours
- When HR records ten hours on that day
- Then the entry counts, the day warns that overtime during pregnancy is not allowed, the person and HR are notified once in their language, the manager is not
- Covers: setFlag, saveEntry

### S130 (R16)

- Given the same day with its warning already told
- When HR adds half an hour to it
- Then nobody is notified a second time
- Covers: saveEntry

### S131 (R38)

- Given the same Polish employee with overtime this year
- When HR reads the balance
- Then it shows the hours used this year against the cap of 150
- Covers: myBalances

### S132 (R13)

- Given a reminder of a day
- When it is written in English, German and Polish
- Then each writes the day in its own format and none as 2026-12-08

### S133 (R13)

- Given a text that counts changes
- When it is written for one, three and five
- Then it takes the singular for one and the right plural in German and Polish

### S134 (R32)

- Given closed German months of May 2023 of two people, one of them held by HR
- When the nightly retention runs
- Then the month of the person not held is deleted with its record for payroll; the held person's month stays
- Covers: closeMonth, holdRecords

### S135 (R45)

- Given an employee's open day with eight target hours in HR Core
- When HR Core lowers the target to six and the nightly run computes open days again
- Then the day shows six target hours, computed in a run of its own for the employment
- Covers: saveEntry

### S142 (R54)

- Given a workspace whose HR has not finished setting up Time
- When HR marks the setup done, and later shows the checklist again
- Then the setup records when; showing it again clears that
- Covers: finishSetup

### S143 (R54) - refused

- Given a workspace whose HR has not finished setting up Time
- When an employee or a manager marks the setup done
- Then it is refused: only Time admins mark it
- Covers: finishSetup

## Shared data

- Holds **overtime-account@1** in account, for Leave: its hour-based time off in lieu draws on Time's overtime account and is refused when it would overdraw (T13, L27)
- Holds **time-month@1** in payrollMonths, for Payroll data: closes a legal entity's month with Time's last closed month and maps the hours to wage types (T15, P3, P8); HR Analytics later
- Holds **time-settings@1** in settings, for HR Core: states the night window and settlement period on the Polish statement of terms (art. 29 § 3 KP); Onboarding (OP17). Both read them from Time instead of HR typing them twice
- Asks for **employee@1**: finding a person's employee record by their Openbase account
- Asks for **employment@1**: the employments a person records time for, with legal entity, location, manager and personnel number
- Asks for **legal-entity@1**: the legal entities settings belong to, the country that picks the country rule pack, and the time zone their days count in (the default legal entity's for the company)
- Asks for **location@1**: the time zone a person's workday is counted in
- Asks for **working-time@1**: target hours per day (plannedHours, personDays) and the working-time kind, e.g. trust-based
- Asks for **absence@1**: absent hours per day, which lower the target and mark work on an absence day as an exception (T12)
- Asks for **approval@1**: asking once per person and week about exceptions; the decision arrives as its events (T10)
- Asks for **payroll-facts@1**: whether minimum-wage records (MiLoG § 17) are required because an employment is a mini or short-term job, from its payroll category (T7); HR’s flag still counts where Payroll data does not answer
