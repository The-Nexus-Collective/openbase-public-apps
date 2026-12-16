# Domain

Design version 0, status: confirmed.

Payroll data prepares payroll for every employment HR Core holds and hands it to the tax advisor or the accounting office; it never computes pay, tax or contributions (P1). Its rules follow the country of the employment's legal entity: Germany and Poland as country packs of dated values (the minimum wage, the mini-job limit and transition zone, deadlines, retention periods), each row with its source; any other country gets the neutral pack, and HR sees which rules apply, as of the day they were last checked against their sources (CP1). Settings per legal entity are dated: who is not paid through payroll, where variable items come from (the month before by default, P8), payday, the day of the close reminder and how the pro rata hint divides pay (P7). Values the law sets are never stored per company. The roles: Payroll admin sets up legal entities; Payroll keeps master data, closes months and makes exports. Payroll master data is kept per employment and area (category, tax, insurance, bank, family), each row valid from a day, with only the fields the country pack names (German tax ID and social security keys, Polish tax office, ZUS title, PPK; bank details everywhere), each checked by its check digits. The values are sealed and every read is logged; the person and the payroll roles read them, managers never. People propose changes to their own data, which the payroll roles confirm through the Approvals app or, without it, in Payroll data; nobody confirms their own. Employer numbers per legal entity are kept dated. Later steps add narrow answers for Leave and Time, the month close, the exports, retention and the import.

## Rules

- **R1** Only payroll admins and workspace admins change payroll settings of a legal entity; the payroll role reads them; nobody else reads them.
  - Enforced by: saveSettings, settings.access
- **R2** Settings are checked before they are kept: payday 1 to 31, reminder day 1 to 28, only HR Core's relationships, only legal entities HR Core shares.
  - Enforced by: saveSettings
- **R3** A settings row applies from its day until the next row of the same legal entity; the same day again replaces it; before the first row the defaults apply.
  - Enforced by: saveSettings
- **R4** Each legal entity shows whether country rules apply and as of which day, and the payroll categories of its country; only people with a payroll role list them.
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
- **R14** A month of a legal entity is checked per person before it closes: missing master data, no base pay and a DATEV number that does not fit are errors that hold the person back from the export; changes in the month are notes; sources that do not answer, open Time months, sick notes not received and country checks are warnings HR may pass with a reason.
  - Enforced by: monthOverview, reviewPerson, reviews.access
- **R15** Closing freezes everyone's figures as they are then (P8); a change dated into a closed month goes into the next close as a correction marked with its month, reported once. Only the payroll roles close; the person reads what was handed over about them.
  - Enforced by: closeMonth, personMonth, closes.close, figures.access
- **R16** A closed month is reopened only with a reason and while the next month is open; closing it again marks what it froze before as superseded.
  - Enforced by: reopenMonth, closes.reopen
- **R17** Where a legal entity asks for four eyes, a close waits for a second person in the Approvals app, which Payroll data asks as itself in every language it speaks, and closes once approved; rejected, the month is open again. The second person is the legal entity's payroll team, else a payroll role. It never closes without that approval: when the Approvals app cannot be asked, the month keeps waiting, payroll of the legal entity is told why, and HR may take the close back.
  - Enforced by: closeMonth, closes.submit, closes.approve, closes.decline, withdrawClose, closes.withdraw
- **R18** HR answers the payroll questions the country asks about an absence of the month (accident and third party in Germany, the sick pay rate and controls in Poland); the answers are health data the payroll roles alone read; unanswered ones are warnings in the close.
  - Enforced by: answerAbsence, answers.access
- **R19** A month's files are made from the frozen figures once it is closed (final the first time, updated after) and as a draft from the sources before; every value of the readable file names its source; corrections carry the month they belong to; files are kept with the month. Only the payroll roles make them.
  - Enforced by: makeExport, exports.access
- **R20** The documented CSV per area (people, absences, hours, pay) keeps its column names; a new column comes at the end. The month file is one readable page per legal entity and month.
  - Enforced by: makeExport
- **R21** The DATEV LODAS file is made only for German legal entities with the advisor's and client numbers; people held back, without a number from 1 to 99999 or without an entry date are not sent; values longer than DATEV takes and items without a mapped number are left out; the report names each.
  - Enforced by: makeExport, saveMapping
- **R22** The tax advisor's numbers are mapped per legal entity by the payroll roles (wage types, absence keys, cost centres); payroll admins choose the parts of the readable file.
  - Enforced by: saveMapping, exportColumns, mappings.access
- **R23** HR files the payslip the advisor's software made per employment and month with a release day; the person reads it from that day and is told; nobody else but the payroll roles reads it.
  - Enforced by: uploadPayslip, payslips.access
- **R24** Payroll admins name people who do payroll for one legal entity only, and its tax advisor or accounting office (members, or guests invited by address); Payroll data stamps them on every record of that legal entity, so the platform lets them reach only it. Advisors read closed months, their figures and files, make files of closed months and are told when a month closes.
  - Enforced by: saveTeam, inviteAdvisor, myAccess, teams.access, records.access, closes.access, figures.access, exports.access
- **R25** Each record class is kept as long as the country pack says from the day it concerns (master data and statements after the exit, a month's figures, exports as tax vouchers) and deleted nightly after; never under a hold; never without country rules. Figures and exports are kept five years at least by the platform. In Poland HR Core's employment@1 polishRetention decides how long the employee documentation is kept: 50 years where it answers 50, and nothing goes before its first day of destruction (OP34); HR's records50Years still forces 50; exports keep the tax period.
  - Enforced by: holdRecords, holds.access, figures.access
- **R26** The reads a payroll provider or the accounting office's program needs are offered by API key, running as the key's person: legal entities, law values, master data, the people on payroll, the months, a month and a person's month, the files.
  - Enforced by: listExports, monthOverview, personMonth, closeList, masterData, payrollPeople, legalEntityList, lawValues
- **R27** At go-live payroll imports Payroll data's own master data (ADR 0014): one row per employment by personnel number or work email, every country's fields as columns with DATEV's, Personio's and Polish programs' column names; each row passes the same checks as typed in, a field the employment's country does not keep fails the row, a dry run comes first, the run can be undone within 7 days.
  - Enforced by: importStart, importCheck, importRun, importUndo, importStatus, importDescribe
- **R28** An import run and its rows are read only by who started it.
  - Enforced by: importRuns.access, importChunks.access, importStop, importContinue
- **R29** Payslips from their release day and the proofs behind payroll master data also go into HR Core's personnel file (employee@1 file, category payroll), titled in the person's language, in an action a payroll person runs; Payroll data keeps its copies, and what a write by the app itself could not file waits for fileDocuments.
  - Enforced by: uploadPayslip, saveMasterData, fileDocuments
- **R30** Time learns that minimum-wage records are required for mini and short-term jobs and in a sector of § 2a SchwarzArbG of the legal entity, unless the regular monthly pay HR Core holds lifts the duty under § 1 (1) MiLoDokV (above the threshold, or above the lower one for the last twelve full months); it learns the reason, never the pay, and unknown pay keeps the duty.
  - Enforced by: minimumWageRecords
- **R31** The exit documents get from payroll only what an employment's last month needs (OP24): pay at the exit only from a closed month, garnishments and unpaid dues as payroll noted them for the exit month, the children with names where the country keeps them; never bank, tax or insurance data. Only payroll of the legal entity reads it, and apps a payroll admin names on a list of their own, so an app allowed the narrow facts gets nothing of it.
  - Enforced by: exitMonth, allowExitReader, reviewPerson
- **R32** Another app hands in payroll data only as the person's proposal: only an app a payroll admin names on a list of its own, only for the person the employment belongs to, its account or before the start the guest HR Core names (the app names the person its own record is about, never someone a guest types), only the fields that person may propose, checked as the country keeps them (tax ID, social security number and PESEL with their check digits, IBAN, tax office). Nothing applies before payroll of the legal entity confirms it, and nobody confirms their own.
  - Enforced by: proposeFor, proposalFields, allowProposer, decideProposal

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
- Then Germany and Poland have active rules with their as-of date and categories, the Netherlands no rules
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

### S36 (R14)

- Given an entry on 16 October and base pay of 3,100 euros
- When the pro rata hint is computed by calendar days, 30 days and working days
- Then 1,600, 1,550 and 1,550 euros, for checking; a full month has none

### S37 (R14)

- Given monthly, quarterly, one-time and yearly components
- When October and December are collected
- Then each goes with the months it is due in

### S38 (R14)

- Given a German person without master data, pay or a DATEV number, starting in October in a construction company
- When the checklist is made
- Then missing data, no pay and the number are errors; the entry a note; the immediate registration a warning

### S39 (R14)

- Given Time's month open, a sick note not received, continued pay ending, Leave and Time not answering
- When the checklist is made
- Then each is a warning

### S40 (R14)

- Given sickness in the first four weeks, a whole month unpaid in Germany; a Polish start in June
- When the checklist is made
- Then no continued pay and the interruption are warnings; the Polish waiting period, PPK enrolment and the minimum wage too

### S41 (R15)

- Given figures frozen for September
- When base pay and the IBAN changed since
- Then two corrections marked September; none when nothing changed

### S42 (R14) - refused

- Given the German legal entity in August
- When HR, an employee and a wrong month ask for the overview
- Then HR sees the employee with base pay, Time answering and Leave missing; the employee and the wrong month are refused
- Covers: monthOverview

### S43 (R14) - refused

- Given a warning and an error in August
- When HR passes the warning with a reason, without one, passes the error, notes and takes the pass back, sets the month's hours with and without a reason and takes them back
- Then the warning is passed and taken back; without a reason or for an error it is refused; hours need a reason and show in the checklist until taken back
- Covers: reviewPerson

### S44 (R15) - refused

- Given August open
- When an employee closes, HR closes, closes again, and people read the figures
- Then the employee is refused, HR's close freezes the figures, a second close is refused; the person reads their own, a colleague nothing, an open month is refused to the person
- Covers: closeMonth, personMonth, closes.close

### S45 (R15)

- Given August closed
- When a raise is dated back into August and September is closed
- Then September carries one correction for August; October none
- Covers: closeMonth, monthOverview

### S46 (R16) - refused

- Given August and September closed
- When HR reopens August, September without a reason, an employee reopens, then HR reopens September with a reason and closes it again
- Then August and the empty reason and the employee are refused; September reopens and its old figures are superseded
- Covers: reopenMonth, closes.reopen, closeMonth

### S47 (R17) - refused

- Given a Polish legal entity with four eyes
- When HR closes without a second payroll person, then with one, and Approvals approves
- Then the first is refused; then the month waits and closes once approved, by the approver
- Covers: closeMonth, closes.submit, closes.approve

### S48 (R14)

- Given the German months and a reminder day of today
- When HR lists the months and the reminder runs
- Then thirteen months with September closed; the payroll roles are told
- Covers: closeList

### S49 (R18) - refused

- Given October without absences from Leave
- When HR answers questions for an absence that is not in the month, and an employee answers
- Then HR is told the absence is not in the month; the employee is refused
- Covers: answerAbsence

### S50 (R17) - refused

- Given a Polish close waiting in the Approvals app
- When an employee runs the close's steps directly, HR declines it directly, and Approvals rejects it
- Then the direct steps are refused; the rejection opens the month again with the reason
- Covers: closeMonth, closes.decline, closes.submit, closes.approve, closes.close, closes.reopen

### S51 (R19)

- Given one person's figures
- When the readable file is made with all parts, then with pay only
- Then each value names its source and month; only pay is written when chosen

### S52 (R20)

- Given a person with a correction to September
- When the four area files are made
- Then people carry every field as a column; the correction is in the pay file marked September

### S53 (R21)

- Given four people: complete, held back, a wrong number, a name too long
- When the LODAS file is made
- Then the complete one is sent with mapped wage types and the absence key; the others are not sent or their field is left out, each in the report

### S54 (R20)

- Given a person whose name holds markup
- When the month file is made
- Then the page is escaped and shows pay and corrections

### S55 (R19) - refused

- Given the German legal entity's open month
- When HR makes a readable file, an employee too, and HR a LODAS file for Poland
- Then HR gets a draft; the employee and the Polish LODAS are refused
- Covers: makeExport

### S56 (R21) - refused

- Given May closed
- When HR makes the LODAS file without and with the advisor's numbers, twice, and the Polish area files
- Then without numbers it is refused; then final, then updated, with the report; the Polish files are drafts
- Covers: makeExport, saveEmployer, saveMapping, closeMonth

### S57 (R22) - refused

- Given the German legal entity
- When HR maps a wrong source, an employee maps, HR maps and removes an absence key
- Then the wrong source and the employee are refused; the key is kept and removed
- Covers: saveMapping

### S58 (R22) - refused

- Given the readable file's parts
- When HR chooses an unknown part, a payroll person chooses, a payroll admin chooses pay and master
- Then the first two are refused; the admin's choice is kept in that order
- Covers: exportColumns

### S59 (R23)

- Given the employee with an account
- When HR files October's payslip for today and November's for a day far ahead, and the release runs
- Then the employee reads October's and is told; November's stays hidden; a colleague reads none
- Covers: uploadPayslip

### S60 (R23) - refused

- Given the employee's employment
- When the employee files a payslip, and HR files one for a wrong month
- Then both are refused
- Covers: uploadPayslip

### S61 (R24) - refused

- Given the manager without a payroll role
- When a payroll person names them, then a payroll admin names them for the German legal entity
- Then the first is refused; then they see only the German legal entity, its records, and work on it, while Poland is refused
- Covers: saveTeam, myAccess, legalEntityList, saveMasterData, monthOverview

### S62 (R24) - refused

- Given the accounting office invited as a guest for the German legal entity
- When it reads an open month, makes a file of it, then of the closed month, lists files, reads Poland and master data
- Then the open month and its file are refused; the closed month and its file work; Poland and master data are refused
- Covers: inviteAdvisor, monthOverview, makeExport, listExports, closeMonth

### S63 (R25) - refused

- Given an employment's records
- When a payroll person and an empty reason hold them, a payroll admin holds them, the purge runs
- Then the first two are refused; the records stay
- Covers: holdRecords

### S64 (R26)

- Given the app's actions
- When their API flags are read
- Then the reads carry api, the writes do not

### S65 (R25)

- Given German records of 2015 to 2026
- When the retention is checked without and with an exit, and under a hold
- Then the 2019 month and the 2015 export go; the bank data six years after the exit; nothing under a hold

### S66 (R25)

- Given Polish records and the neutral pack
- When the retention is checked
- Then exports after five years from the payment deadline's year, documentation ten years after the exit; nothing without country rules

### S67 (R27)

- Given a German and a Polish employment
- When payroll imports a file with DATEV's column names, an unknown person and a wrong tax ID
- Then the dry run writes nothing and plans two rows; the run creates them with source import; the German tax ID and the Polish ZUS title and tax office land in their areas
- Covers: importDescribe, importStart, importCheck, importRun, importStatus

### S68 (R27)

- Given the Polish employment
- When a row carries a German tax ID, another a wrong IBAN, a German row a new IBAN, then the run is undone
- Then the first two fail alone, the third adds a row from February; undo removes it
- Covers: importStart, importRun, importUndo

### S69 (R27) - refused

- Given an employee
- When they start an import
- Then it is refused
- Covers: importStart

### S70 (R28)

- Given a checked run of 60 people, more than one step takes
- When payroll continues it before it runs, runs and stops it, a colleague continues it, payroll continues it, and continues it again once done
- Then it stops after the first step with what that step wrote; continuing is refused unless it is stopped and for anyone but who started it; continued, it ends done with every row written once
- Covers: importRun, importStop, importContinue, importStatus

### S71 (R28) - refused

- Given a run HR started
- When HR and a colleague read it
- Then HR reads it; the colleague does not
- Covers: importStart, importStatus

### S72 (R18)

- Given Leave answers a German sick period of November with the sick note not received and continued pay ending on 13 November
- When HR opens November, answers the questions wrongly, then rightly, and opens the person
- Then the checklist warns of the note, the end of continued pay and the open questions; the wrong answer is refused; answered, the question goes and the figures carry the absence and the answers
- Covers: monthOverview, answerAbsence, personMonth

### S73 (R29)

- Given HR Core's personnel file takes documents
- When HR files October's payslip for today and November's for a day far ahead, and saves bank data with a proof
- Then October's payslip and the proof are in the personnel file, November's waits for its day; Payroll data keeps every copy and nothing is left waiting
- Covers: uploadPayslip, saveMasterData, fileDocuments

### S74 (R29) - refused

- Given the employee
- When they try to file their documents into the personnel file
- Then refused: only the payroll roles of the legal entity file
- Covers: fileDocuments

### S75 (R30)

- Given a regular employment in a construction company, paid 2,500 and then 3,000 a month with a monthly allowance, then 4,500
- When Time asks in September, October and November
- Then records are required in September (the sector), not in October (above the lower threshold for twelve months) nor in November (above the threshold); hourly pay keeps the duty; the answer carries the reason and never the pay
- Covers: minimumWageRecords

### S76 (R25)

- Given a Polish employment that ended in March 2015, with a month of 2019 and master data of 2019
- When HR Core answers 50 years, 10 years with 1 February 2027, or 10 years with 1 February 2026; and HR set records50Years while HR Core answers 10
- Then kept, kept, deleted, kept; exports go after the tax period whatever HR Core says

### S77 (R17) - refused

- Given a Polish legal entity with four eyes whose Approvals app refuses the request
- When HR closes June, closes it again, an employee takes it back, HR takes it back and closes it once Approvals takes requests
- Then June waits for approval with the reason and HR is told; closing again and the employee are refused; taken back, June is open with its figures superseded, and the next close asks Approvals
- Covers: closeMonth, closes.submit, withdrawClose, closes.withdraw

### S78 (R31)

- Given a Polish employment ending in October with a deduction order on file, two children with names and payroll's notes on garnishments and unpaid dues
- When payroll reads the exit before and after October is closed
- Then before the close the month is open with no pay, yet the notes, the order mark and the children are there; after the close the base pay and components frozen at the close come too
- Covers: exitMonth, reviewPerson

### S79 (R31) - refused

- Given an app allowed the narrow payroll facts and a person without a payroll role
- When they read the exit, then a payroll admin names the app for the exit
- Then both are refused until the admin names the app, who then reads it; the list of the facts is unchanged
- Covers: exitMonth, allowExitReader, exitReaderApps

### S80 (R31) - refused

- Given an employment that does not end in the month
- When payroll notes garnishments for it
- Then refused: the notes belong to the month the employment ends in
- Covers: reviewPerson

### S81 (R17)

- Given a Polish legal entity with four eyes and its own payroll team
- When HR closes September, October and November one after the other, each approved, and makes the files of each
- Then each month closes once approved and its files are final; the second pair of eyes asked is the team, not every payroll person
- Covers: closeMonth, closes.submit, closes.approve, makeExport

### S82 (R14)

- Given a German and a Polish legal entity, each with its own payroll team, and a reminder day of today
- When the reminder runs
- Then each team hears only of its own legal entity's month, in its own language
- Covers: closeList

### S83 (R17)

- Given a Polish legal entity with four eyes
- When HR closes August
- Then Approvals gets the title and the lines in English, German, Polish and Norwegian, so each approver reads them in their language
- Covers: closeMonth, closes.submit

### S84 (R32) - refused

- Given a German and a Polish new hire, a German new hire who is still a guest, and an app no payroll admin named
- When the app hands in a tax ID, is named, hands it in for someone else, with a wrong check digit, an HR-only field and the category, then for the person; payroll confirms it; in Poland a family member with a wrong and a right PESEL
- Then refused until named, for someone else and for every value that fails its check; the right ones wait as the person's proposals, applied only once payroll confirms; the PESEL with a wrong check digit is refused; the guest's data waits as the guest's proposal, and the guest's id opens no other employment
- Covers: proposeFor, allowProposer, proposerApps, decideProposal

### S85 (R32)

- Given a German and a Polish new hire and an app a payroll admin named
- When the app asks which fields the person may hand in
- Then the person's fields by area with their checks, conditions, labels and options in every language, without the HR-only fields and never a value; refused before the app is named
- Covers: proposalFields

## Shared data

- Holds **payroll-facts@1** in records, for Leave: whether a person is statutorily insured (eAU or paper, P6) and how many children under an age (§ 45 SGB V, P5); Time: whether minimum-wage records are required (T7). Narrow answers, never the master data
- Holds **payroll-exit@1** in closes, for Offboarding: what payroll holds about an employment's last month for the exit documents (OP24): pay at the exit from a closed month, garnishments and unpaid dues noted for the exit month, and the children with names. HR-only, with its own list of apps a payroll admin names
- Holds **payroll-proposal@1** in proposals, for Onboarding: tax, insurance, family and bank data a new hire enters before the first day, handed in as the person's own proposal for payroll to confirm (OPEN-245); with the fields the person may hand in and their labels. HR-only, with its own list of apps a payroll admin names
- Asks for **employee@1**: the person behind an employment and their Openbase account
- Asks for **employment@1**: personnel number, legal entity, relationship, start, exit and cost centre of each employment paid through payroll
- Asks for **legal-entity@1**: the legal entities payroll is prepared for, the country that picks the country rule pack, and the time zone a legal entity’s days count in
- Asks for **location@1**: the establishment an employment belongs to, and its time zone, in which the person’s days count
- Asks for **working-time@1**: weekly hours and FTE, for the minimum-wage check and the pro rata hint
- Asks for **approval@1**: asking the payroll roles to confirm a change a person proposed to their own payroll data (P10), and a second payroll person to approve a month close where the legal entity asks for four eyes (P8); always as the app itself, the decision arrives as its events
- Asks for **compensation@1**: base pay in force in a month, for the close, the pro rata hint and the minimum-wage check (P3, P7)
- Asks for **absence-payroll@1**: Leave’s absences of a legal entity in a month with categories, days and hours, and with HR’s consent the sick details and counters (L19, P3); the leave left at an exit
- Asks for **time-month@1**: Time’s month per employment: worked, overtime, premium hours and whether it is closed (T15, P3, P8)
- Asks for **org-assignment@1**: the cost centre and its split in force at a month’s end, for the files (section 1)
