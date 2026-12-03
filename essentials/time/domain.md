# Domain

Design version 0, status: confirmed.

Time records the working time of every employment HR Core holds and checks it against the law of the legal entity's country (country rule packs, Germany and Poland first). This version holds the company settings per legal entity: the day a month closes by itself (T3, default the 10th), how many days back people change their own entries (T3, default 14), the break after which an entry starts a new workday (T4, default 4 hours) and whether managers see who is clocked in (T18, off unless a works agreement allows it). A setting applies from its day until the next one of the same legal entity; without one the defaults apply. Values the law sets come from the country pack and are never stored as settings. Legal entities, their countries and employments come from HR Core's contracts. Every member reads the settings; only Time admins (HR) and workspace admins change them.

## Rules

- **R1** Only Time admins and workspace admins change Time's settings; every member reads them.
  - Enforced by: saveSettings, settings.access
- **R2** A setting stays within its limits (close day 1 to 28, edit window 0 to 62 days, workday split 2 to 14 hours) and names a legal entity HR Core shares; anything else is refused with what to fix.
  - Enforced by: saveSettings, settings.closeDay, settings.editDays, settings.splitHours
- **R3** A legal entity has one settings row per day it takes effect; saving again for that day replaces the row, and each row applies from its day until the next one, with the defaults before the first.
  - Enforced by: saveSettings
- **R4** Time lists the legal entities HR Core shares with the caller, with name and country, so HR sees which country rules apply.
  - Enforced by: legalEntityList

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

## Shared data

- Asks for **employee@1**: finding a person's employee record by their Openbase account
- Asks for **employment@1**: the employments a person records time for, with legal entity, location, manager and personnel number
- Asks for **legal-entity@1**: the legal entities settings belong to, and the country that picks the country rule pack
- Asks for **location@1**: the time zone a workday is counted in
- Asks for **working-time@1**: target hours per day (plannedHours, personDays) and the working-time kind, e.g. trust-based
