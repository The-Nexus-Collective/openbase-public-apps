# Domain

Design version 0, status: confirmed.

Payroll data prepares payroll for every employment HR Core holds and hands it to the tax advisor or the accounting office; it never computes pay, tax or contributions (P1). Its rules follow the country of the employment's legal entity: Germany and Poland as country packs of dated values (the minimum wage, the mini-job limit and transition zone, deadlines, retention periods), each row with its source; any other country gets the neutral pack, and HR sees which rules apply and that they are not yet reviewed by a lawyer (CP1). Settings per legal entity are dated: who is not paid through payroll, where variable items come from (the month before by default, P8), payday, the day of the close reminder and how the pro rata hint divides pay (P7). Values the law sets are never stored per company. The roles: Payroll admin sets up legal entities; Payroll keeps master data, closes months and makes exports. Payroll master data is kept per employment and area (category, tax, insurance, bank, family), each row valid from a day, with only the fields the country pack names (German tax ID and social security keys, Polish tax office, ZUS title, PPK; bank details everywhere), each checked by its check digits. The values are sealed and every read is logged; the person and the payroll roles read them, managers never. People propose changes to their own data, which the payroll roles confirm through the Approvals app or, without it, in Payroll data; nobody confirms their own. Employer numbers per legal entity are kept dated. Later steps add narrow answers for Leave and Time, the month close, the exports, retention and the import.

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
- **R6** Payroll master data is kept per employment and area as rows valid from a day; a change merges into the row in force that day, the same day replaces its row, a later day plans a new row; history keeps every row.
  - Enforced by: saveMasterData, records.access
- **R7** Only the fields the country pack of the employment's legal entity names are kept, each checked by its form and check digit (IBAN, German tax ID and social security number, NIP, REGON, ZUS title); a field shown only under a condition goes when the condition goes.
  - Enforced by: saveMasterData, proposeChange, saveEmployer
- **R8** The person reads their own payroll master data and the payroll roles everyone's; managers and colleagues do not. Values are sealed and every read is logged; lists show the IBAN masked.
  - Enforced by: masterData, payrollPeople, records.access
- **R9** Only the payroll roles save master data directly; a person proposes changes to their own data, and only to the fields open to them.
  - Enforced by: saveMasterData, proposeChange
- **R10** A proposed change is confirmed through the Approvals app where it is installed, else by the payroll roles in Payroll data; while a request waits in Approvals it is decided there, and a request withdrawn there leaves the change to the payroll roles; nobody confirms their own change; a confirmed change that no longer fits fails with its reason.
  - Enforced by: decideProposal, proposals.apply, proposals.decline, proposals.fail, proposals.lifecycle
- **R11** The person or the payroll roles withdraw an open change; a request in the Approvals app is withdrawn with it.
  - Enforced by: withdrawProposal, proposals.withdraw
- **R12** Employer numbers are kept per legal entity from a day, checked by the country pack; only payroll admins change them.
  - Enforced by: saveEmployer, employers.access
- **R13** Other apps learn from payroll master data only narrow answers through payroll-facts@1 (insurance kind, children under an age with single parent, whether minimum-wage records are required), and only once a payroll admin allowed them; a person asking gets their own answers, anyone else learns nothing.
  - Enforced by: insuranceFact, childrenFact, minimumWageRecords, allowApp, connections.access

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

### S11 (R7)

- Given bank details
- When IBANs are checked
- Then a German and a Polish IBAN pass, a wrong check digit or length fails, lists show DE•• •••• 3000

### S12 (R7)

- Given German and Polish identifiers
- When their check digits are tested
- Then valid tax ID, social security number, NIP and REGON pass and altered ones fail

### S13 (R7)

- Given the German fields
- When values with spaces, unknown fields, HR-only fields proposed by the person and children with names are checked
- Then values are kept without spaces, unknown and HR-only fields are refused, children keep only dates

### S14 (R7)

- Given a factor for tax class 4 and an insurer for statutory insurance
- When the condition goes or a required field is empty
- Then the dependent field is dropped and the empty required ones are listed

### S15 (R7)

- Given the Polish fields
- When a ZUS title and family members are entered
- Then the title keeps six digits with valid pension and disability digits, members need a known relation

### S16 (R6)

- Given a German employment
- When HR enters tax ID, employer kind and tax class from 1 January 2026
- Then they are kept checked, from that day, by HR, and the fields still missing are listed
- Covers: saveMasterData, masterData

### S17 (R8) - refused

- Given the employee's payroll data
- When the employee, a colleague and a manager read it
- Then the employee reads the values without history; colleague and manager are refused
- Covers: masterData

### S18 (R9) - refused

- Given an employee and a manager without the payroll role
- When they save bank data directly
- Then both are refused; the manager with the payroll role may
- Covers: saveMasterData

### S19 (R7) - refused

- Given a German employment
- When HR enters a tax ID with a wrong check digit or a Polish ZUS title
- Then both are refused; the ZUS title is accepted for the Polish employment
- Covers: saveMasterData

### S20 (R6)

- Given insurance data from January
- When HR saves the same day again and private insurance from September
- Then January's row is replaced, September's is planned, both are in the history, and the insurer goes with the switch
- Covers: saveMasterData, masterData

### S21 (R8)

- Given a Dutch legal entity that keeps contractors off payroll
- When HR lists the people of the German and Dutch legal entities
- Then each row has category, masked IBAN and missing fields, the contractor is marked off payroll; an employee is refused
- Covers: payrollPeople, saveSettings

### S22 (R10)

- Given no Approvals app
- When the employee proposes a new IBAN from July and HR confirms it in Payroll data
- Then the change applies from July as the person's, decided by HR; the employee may not list open changes
- Covers: proposeChange, openProposals, decideProposal, proposals.apply

### S23 (R9) - refused

- Given the employee
- When they propose an HR-only key, a change to a colleague's employment or a wrong IBAN
- Then each is refused
- Covers: proposeChange

### S24 (R10)

- Given the Approvals app
- When the colleague proposes a Polish tax office and PIT-2
- Then Approvals is asked in Polish, a decision in Payroll data is refused while it waits, and its approval applies the change
- Covers: proposeChange, decideProposal, proposals.apply

### S25 (R10)

- Given the Approvals app
- When a request is rejected there with a reason, and another is withdrawn there
- Then the first change is declined with that reason; the second waits for the payroll roles, who confirm it in Payroll data
- Covers: proposeChange, decideProposal, proposals.decline

### S26 (R11)

- Given an open change waiting in Approvals
- When a colleague and then the person withdraw it
- Then the colleague is refused; the person's withdrawal also withdraws the request
- Covers: withdrawProposal, proposals.withdraw

### S27 (R10) - refused

- Given a person with the payroll role and an employment HR Core no longer shares
- When they confirm their own change, and HR confirms the other
- Then their own is refused; the other fails with the reason
- Covers: decideProposal, proposals.fail

### S28 (R9)

- Given the employee and a manager without employment
- When they open their payroll data
- Then the employee sees one German employment with the fields they may propose; the manager sees none
- Covers: myPayrollData

### S29 (R12)

- Given a German legal entity
- When a payroll admin enters the company number, tax number and DATEV numbers, then the last audit
- Then a short company number is refused, the rest merges into one row
- Covers: saveEmployer

### S30 (R12) - refused

- Given a Polish legal entity
- When a payroll admin enters NIP and REGON and a payroll role person changes the accident rate
- Then a wrong NIP is refused, the NIP is kept without PL and dashes, the payroll role is refused
- Covers: saveEmployer

### S31 (R10) - refused

- Given an open change the employee proposed
- When the employee applies, declines or fails it directly, and a colleague withdraws it
- Then each step is refused; only the payroll roles and the app decide, only the person and the payroll roles withdraw
- Covers: proposals.apply, proposals.decline, proposals.fail, proposals.withdraw

### S32 (R13) - refused

- Given an app not yet allowed
- When it asks the insurance kind, and an employee tries to allow it
- Then both are refused; once a payroll admin allows it, it learns private
- Covers: insuranceFact, allowApp, askingApps

### S33 (R13)

- Given children born 2015 and 2021, single parent; a Polish child and spouse
- When Leave asks children under 12 in March 2026 and on 10 March 2027, under 14 for the Polish employment, and the Polish insurance kind
- Then 2 then 1 with single parent, 1 Polish child; the Polish kind and a person without family data are unknown
- Covers: childrenFact, insuranceFact

### S34 (R13)

- Given a regular employment that becomes a mini job in July
- When Time asks in March and August
- Then records are not required in March and required in August; without a category it is unknown
- Covers: minimumWageRecords

### S35 (R13) - refused

- Given the employee, a colleague and an app allowed and then withdrawn
- When each asks
- Then the employee learns their own kind, the colleague nothing, the withdrawn app is refused
- Covers: insuranceFact, childrenFact, minimumWageRecords, askingApps

## Shared data

- Holds **payroll-facts@1** in records, for Leave: whether a person is statutorily insured (eAU or paper, P6) and how many children under an age (§ 45 SGB V, P5); Time: whether minimum-wage records are required (T7). Narrow answers, never the master data
- Asks for **employee@1**: the person behind an employment and their Openbase account
- Asks for **employment@1**: personnel number, legal entity, relationship, start, exit and cost centre of each employment paid through payroll
- Asks for **legal-entity@1**: the legal entities payroll is prepared for, and the country that picks the country rule pack
- Asks for **location@1**: the establishment an employment belongs to
- Asks for **working-time@1**: weekly hours and FTE, for the minimum-wage check and the pro rata hint
- Asks for **approval@1**: asking the payroll roles to confirm a change a person proposed to their own payroll data (P10); the decision arrives as its events
