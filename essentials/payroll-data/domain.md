# Domain

Design version 0, status: confirmed.

Payroll data prepares payroll for every employment HR Core holds and hands it to the tax advisor or the accounting office; it never computes pay, tax or contributions (P1). Its rules follow the country of the employment's legal entity: Germany and Poland as country packs of dated values (the minimum wage, the mini-job limit and transition zone, deadlines, retention periods), each row with its source; any other country gets the neutral pack, and HR sees which rules apply and that they are not yet reviewed by a lawyer (CP1). Settings per legal entity are dated: who is not paid through payroll, where variable items come from (the month before by default, P8), payday, the day of the close reminder and how the pro rata hint divides pay (P7). Values the law sets are never stored per company. The roles: Payroll admin sets up legal entities; Payroll keeps master data, closes months and makes exports. Later steps add the payroll master data with self-service, narrow answers for Leave and Time, the month close, the exports, retention and the import.

## Rules

- **R1** Only payroll admins and workspace admins change payroll settings of a legal entity; the payroll role reads them; nobody else reads them.
  - Enforced by: saveSettings, settings.access
- **R2** Settings are checked before they are kept: payday 1 to 31, reminder day 1 to 28, only HR Core's relationships, only legal entities HR Core shares.
  - Enforced by: saveSettings
- **R3** A settings row applies from its day until the next row of the same legal entity; the same day again replaces it; before the first row the defaults apply.
  - Enforced by: saveSettings
- **R4** Each legal entity shows whether country rules apply and whether a lawyer reviewed them, and the payroll categories of its country; only people with a payroll role list them.
  - Enforced by: legalEntityList
- **R5** The law's values are read from the country pack by day, each with its source and whether it was checked; never stored per company.
  - Enforced by: lawValues

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1)

- Given a German legal entity in HR Core
- When a payroll admin saves payday 28 and variable items from the same month from 1 January 2027
- Then the row is kept with the legal entity's name and people with the payroll role read it, but may not change it
- Covers: saveSettings

### S2 (R1) - refused

- Given an employee without a payroll role
- When they save settings or list them
- Then the save is refused and they read no rows
- Covers: saveSettings

### S3 (R2) - refused

- Given a Polish legal entity
- When a payroll admin saves payday 32 and the relationship freelancer
- Then the save is refused naming both
- Covers: saveSettings

### S4 (R2) - refused

- Given a legal entity HR Core does not share
- When a payroll admin saves settings for it
- Then the save is refused
- Covers: saveSettings

### S5 (R3)

- Given a row from 1 January 2028
- When a payroll admin saves the same day again
- Then that row is replaced, not doubled
- Covers: saveSettings

### S6 (R3)

- Given rows from January and July 2027
- When the settings of March, August and December 2026 are read
- Then January's row applies in March, July's in August, the defaults before January

### S7 (R4)

- Given a German, a Polish and a Dutch legal entity
- When a payroll admin lists them
- Then Germany and Poland have rules not yet reviewed with their categories, the Netherlands no rules
- Covers: legalEntityList

### S8 (R4) - refused

- Given an employee without a payroll role
- When they list legal entities or law values
- Then both are refused
- Covers: legalEntityList, lawValues

### S9 (R5)

- Given the German and Polish packs
- When a payroll admin reads the values on 1 June 2026, 1 June 2027 and 1 January 2027
- Then the German minimum wage is 13.90 then 14.60 euros with its source, the Polish monthly minimum 4,950 złoty
- Covers: lawValues

### S10 (R5)

- Given the neutral pack
- When a payroll admin reads the values of the Netherlands
- Then there are none
- Covers: lawValues

## Shared data

- Asks for **employee@1**: the person behind an employment and their Openbase account
- Asks for **employment@1**: personnel number, legal entity, relationship, start, exit and cost centre of each employment paid through payroll
- Asks for **legal-entity@1**: the legal entities payroll is prepared for, and the country that picks the country rule pack
- Asks for **location@1**: the establishment an employment belongs to
- Asks for **working-time@1**: weekly hours and FTE, for the minimum-wage check and the pro rata hint
