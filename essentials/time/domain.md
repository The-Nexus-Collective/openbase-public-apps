# Domain

Design version 0, status: confirmed.

Time records the working time of every employment HR Core holds and checks it against the law of the legal entity's country (country rule packs, Germany and Poland first). People clock in and out, or add time on their timesheet, always with start and end (T2); one clock runs per person and becomes an entry when they clock out. An entry counts for the employment HR Core names and for the workday it starts on in the location's time zone, or for the one before when it follows within the workday split, so a night shift stays one workday (T4). People change their own days within the edit window at once; older days need a reason and wait for an approval, and HR changes anyone's time with a reason (T3). A mistaken entry is withdrawn, never deleted: entries are kept at least two years and history keeps every change. Overlapping time is refused. The person, their manager and HR read entries; a running clock only the person and HR, and the manager only where the legal entity allows live presence under a works agreement (T18). Company settings per legal entity from a day on: the month close day, the edit window, the workday split and live presence. Values the law sets come from the country pack and are never settings. Legal entities, employments, locations and working time come from HR Core's contracts.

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
- **R6** One clock runs per person: clocking in while a clock runs is refused, also when two clock-ins arrive at once. Clocking out turns the clock into an entry of the person's running employment in HR Core, with the location's time zone.
  - Enforced by: clockIn, clockOut, clocks.unique
- **R7** People add, change and withdraw their own time within the edit window at once (T3). An older day needs a reason and waits for an approval; withdrawing one is for HR. HR records and changes anyone's time with a reason, and the entry shows who changed it; history keeps every old and new value.
  - Enforced by: saveEntry, withdrawEntry
- **R8** An entry counts for the day it starts on in its time zone, or for the workday of the entry before when it starts less than the workday split after that one ended (T4).
  - Enforced by: saveEntry, clockOut
- **R9** Time of one person never overlaps: an entry overlapping another counting entry is refused.
  - Enforced by: saveEntry, clockOut
- **R10** An entry is read by the person, the workspace manager of the person and HR (Time admins); colleagues do not read it (T18). A withdrawn or rejected entry stays readable but counts for nothing; entries are kept at least two years.
  - Enforced by: entries.access
- **R11** A running clock is read by the person and HR; a manager reads it only while the legal entity allows live presence (T18), through the clock's visibleTo.
  - Enforced by: clocks.access, clockIn
- **R12** A person sees their running employments in HR Core with the legal entity, so the clock asks which one only when there are several.
  - Enforced by: myEmployments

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

## Shared data

- Asks for **employee@1**: finding a person's employee record by their Openbase account
- Asks for **employment@1**: the employments a person records time for, with legal entity, location, manager and personnel number
- Asks for **legal-entity@1**: the legal entities settings belong to, and the country that picks the country rule pack
- Asks for **location@1**: the time zone a workday is counted in
- Asks for **working-time@1**: target hours per day (plannedHours, personDays) and the working-time kind, e.g. trust-based
