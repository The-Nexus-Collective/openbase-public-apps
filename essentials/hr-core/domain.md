# Domain

Status: confirmed.

HR Core keeps the people of a company and shares them with the HR apps built on it. A person (employee@1) and each of their working relationships with a legal entity (employment@1) are separate records, so rehires, moves within the group and changes of relationship keep their history. Team, manager, location, job title and cost centre, and working time are dated entries; the employment shows the values valid today and a daily schedule moves dates and states on time. It also holds legal entities, teams, locations with holiday calendars and answers planned hours. Private details are seen only by the person and HR, also as personal-details@1. HR teams are HR for some legal entities, locations or the whole company, with rights given one by one. Exits record how and why someone leaves, can be taken back, end fixed terms by themselves and remind ahead of contract and probation ends. Legal entities set the full-time week (FTE) and can number personnel automatically; cost centres and job titles form lists; personal details include gender, nationality, work permit and disability, and names and addresses change from a date. Managers see only running employments; HR sees the history of every change; an org chart shows everyone the reporting lines of the whole company; colleagues see birthdays only with consent; gender leaves only as counts above a minimum. Working time carries the statutory leave part; HR exports the people list and reduces or deletes former people after the retention period; the main actions take an API key. Org changes may be temporary, entities dissolved; HR lists severely disabled people. The people list has saved views; company days repeat by rules. Workspace admins add fields of their own to people, employments and personal details, which HR Core shows, filters, exports and clears with the small record. HR sets up reminders, changes several people at once and splits costs; the org chart shows people or teams, open positions and planned restructurings; working-time models repeat over several weeks; holidays come from the OS; HR teams cover teams, relationships or each member’s own place. The person page carries the tabs other apps add; HR lets other apps such as Approvals read people, and apps such as Payroll data read pay. Chosen by an admin, HR Core keeps the workspace’s departments; other HR apps add their navigation to it. A personnel file, filled by apps too, keeps documents in categories that decide who sees them, with read confirmations, expiry reminders, HR review of own uploads and retention. Base pay and pay components (monthly to yearly, or once) are dated and shared as compensation@1 and pay-component@1; the person, HR with the pay right and, if the company allows, managers see them. People change their contact, personal details and working time at once or through Approvals, as their legal entity says, which can also have HR’s org changes approved. HR sends filled signing templates and files the signed PDF. Imports files.

## Rules

- **R1** A person and each of their employments are separate records. A rehire, a move to another legal entity of the group or a change of relationship after the start is a new employment of the same person, linked to the one before.
  - Enforced by: hire, updateEmployment
- **R2** An employment's state follows its dates: hired until the start date, active from it, leaving once an exit is recorded, left the day after its end. An exit taken back before its end makes it active again. Only HR Core moves it, on the day, through its record triggers and daily schedule; nobody sets a state by hand. The person's Openbase access ends at the start of the day after the last day of their last employment, in the person's time zone, plus a delay HR of the whole company sets (0 to 30 days, default 0; Q19, ADR 0063). HR Core hands that instant to the workspace whenever HR records, changes or takes back an exit, moves a contract end, hires or changes the delay; the workspace keeps it and ends access on time even when HR Core is down. Records and own files stay for an admin unless HR hands them over to the line manager in the exit dialog. An end the workspace holds (many at once, or an admin's) waits for a second HR person with the exits right, never the one who handed it over.
  - Enforced by: employments.lifecycle, endEmployment, takeBackExit, updateEmployment, hire, saveAccessSettings, confirmAccessEnds
- **R3** A person's state is derived from all their employments: joining while only future ones exist, active while one runs, departing while every running one is leaving, former when none is left. A move within the group keeps the person active; a rehire makes a former person joining again.
  - Enforced by: employees.lifecycle
- **R4** The end, the last working day, the contract end and the probation end are never before the start; the last working day is not after the end, and notice is not received after it.
  - Enforced by: hire, updateEmployment, endEmployment
- **R5** Team, manager, location, job title and cost centre are dated entries. The employment shows the entry valid today; a future entry takes effect on its day; an entry from the same date corrects the earlier one; nobody is their own manager. Each day counts in the time zone of the person's work location, else of their legal entity's main location, else of the default legal entity's (OPEN-209); an hourly check applies a day that turns at another hour than the daily run.
  - Enforced by: assign
- **R6** Working time is a dated entry per employment with hours per weekday, its kind and the leave days a year. The planned hours of a day are the hours of that weekday, none before the start or after the exit. A new working time without leave days of HR's takes the template's, else the days before scaled to the new days a week, rounded like the statutory minimum: 30 days at five days a week are 24 at four. A figure HR gives stays.
  - Enforced by: setWorkingTime, plannedHours
- **R7** Company days change a day for one location or all: a share of 0 closes it, 0.5 is a half day such as 24 December, 1 a normal working day, also on a public holiday that does not apply at the location. A company day wins over a public holiday; one per date and locations. For a legal entity in Poland that employs someone, HR of the whole company and the HR teams covering it are told once, from two months ahead, of each public holiday on a Saturday: everyone is owed another day off in the same settlement period (art. 130 § 2 KP), which HR sets as a company day.
  - Enforced by: saveCompanyDay, plannedHours
- **R8** HR, which is the workspace admins and the people with the HR role, reads and changes all master data. Nobody else changes any, except what a person proposes about themself (R93), which HR Core applies.
  - Enforced by: employees.access, employments.access, hire, assign
- **R9** A person reads their own person record, employments, org entries and working time, and reads and changes their own personal details.
  - Enforced by: employees.access, personalDetails.access, savePersonalDetails
- **R10** A manager reads the person records of everyone who reports to them, directly or further down, and the employments of theirs that run, with their org entries and working time, through the managers HR Core keeps; never earlier employments, never their personal details.
  - Enforced by: employees.managers, employees.access, employments.viewers, employments.access, personalDetails.access, orgAssignments.access, workingTimes.access, workingTimeWeeks.access, costShares.access
- **R11** Personal details (date of birth, private address, email and phone, emergency contact, national identifier) are visible only to the person and HR, also when another app reads what payroll needs of them through personal-details@1 (R102). The national identifier is a type and a value: the type follows the country of the person's legal entities (PESEL for Poland), a country without one shows none, and each type checks its value (PESEL: eleven digits, a real date of birth, the check digit). Apart from personal-details@1 it never reaches a contract, a count or an approval request, which only says it changed. Tax, social security, bank and pension numbers are Payroll data.
  - Enforced by: personalDetails.access, personalChanges.access, savePersonalDetails, personalDetails.nationalId
- **R12** An Openbase account belongs to at most one person record. HR of the person invites their account (ADR 0063) by the work email, in the language HR picks, with the role member, at the hire or for several people at once; people with an account, without a work email or who have left are left out, and asking twice sends one mail. Once they sign in, HR Core links the account, with their personal details and waiting changes, and sends the teams. It needs a workspace admin to let HR Core manage members (Admin → Team); until then HR is told so. Someone without a work email gets an account without mail and a one-time activation code on a sheet with a QR code, in their language, for their own phone, never a password; the code is shown once to the HR person who asked and kept nowhere in HR Core, a new code stops the open one, and HR signs a lost phone out. HR can later give such an account a mail address, which the person confirms with a mailed code on their phone; it becomes the work email.
  - Enforced by: employees.unique(account), hire, inviteAccounts, createAccountWithoutMail, issueActivationCode, signOutPhones, addMailAddress, updatePerson
- **R13** A personnel number is unique within its legal entity. A legal entity that numbers automatically gives each hire without a personnel number the next free one from its counter; numbers typed by hand are skipped and no number is given twice.
  - Enforced by: employments.unique(legalEntity,personnelNumber), hire, legalEntities.nextPersonnelNumber
- **R14** Every employment belongs to a legal entity. When none is named, it belongs to the one running its location, otherwise to the default one, which HR Core creates when the workspace has none.
  - Enforced by: hire, employments.legalEntity
- **R15** Teams, locations and legal entities still named by an employment, a planned change, a company day, a location or another team are not deleted, and a team never sits inside itself.
  - Enforced by: deleteTeam, deleteLocation, deleteLegalEntity, saveTeam
- **R16** A location's public holidays come from the OS calendar (ADR 0042) for its calendar: a country (DE) or a country and region (DE-BY, GB-SCT, …), with substitute days where the country moves a holiday off the weekend; the calendar belongs to the location's country. Without a location the legal entity's country counts.
  - Enforced by: saveLocation, publicHolidays, holidayRegions, plannedHours
- **R17** Entries that took effect stay; they are corrected by a new entry from the same date. Only planned entries, starting after today, can be removed.
  - Enforced by: removeAssignment, removeWorkingTime
- **R18** Working-time templates prefill working time; changing or deleting a template leaves working time already set as it is.
  - Enforced by: saveTemplate, deleteTemplate, setWorkingTime
- **R19** Other apps hire through employment@1 with refs of the contracts HR Core holds; a ref that names no record here is refused.
  - Enforced by: hire
- **R20** A company day can repeat every year on the same date, from the year of its date on. One for the location wins over one for all locations, so a local holiday stays; within each, a day for that one date wins over a yearly one, so a single year can differ. One yearly day per day of the year and locations.
  - Enforced by: saveCompanyDay, plannedHours
- **R21** A location has an address and may name the legal entity that runs it (a shared office names none) and its coordinates, so apps that check where people clock in can find it.
  - Enforced by: saveLocation, deleteLegalEntity, orgData
- **R22** Two employments of one person with one legal entity never run on the same day: a change of relationship within the same legal entity ends the old employment before the new one starts.
  - Enforced by: hire, updateEmployment, endEmployment
- **R23** An exit records how the employment ends: resignation, dismissal by the employer, mutual agreement, end of fixed term, retirement, death or a move to a new employment. Only HR sees the exit type, when notice was received, the reason and whether it is regretted; managers and the person see the end and the last working day. After the last working day and until the end, the planned hours are zero. For a legal entity in Poland the exit also names the mode and legal basis the work certificate states (agreement, notice by either side, without notice, expiry of the term or in law, transfer; e.g. art. 30 § 1 pkt 2 KP), proposed from the exit type and changed by HR; taking the exit back clears them.
  - Enforced by: endEmployment, employments.exitType, employments.access, plannedHours, employments.exitMode
- **R24** An exit can be taken back until its end has passed; then it is a rehire. The end of a fixed term is taken back by moving the contract end (an extension) or clearing it (a permanent contract).
  - Enforced by: takeBackExit, updateEmployment, employments.stay
- **R25** A fixed-term contract ends by itself: two weeks before its end HR Core records the exit, unless another exit is recorded. Moving the end later while the employment runs is an extension: it counts, and the recorded exit goes. HR and the manager are told eight weeks and two weeks before the end, and four weeks before probation ends.
  - Enforced by: updateEmployment, employments.contractExtensions
- **R26** Probation is passed once it is over without an exit inside it, and ended when the employment ends on or before its last day. HR may correct the outcome.
  - Enforced by: endEmployment, updateEmployment, employments.probationOutcome
- **R27** A fixed term without an objective reason is checked, not refused: HR is warned when it runs over two years in all, is extended more than three times, or follows an earlier employment with the same legal entity (§ 14 (2) TzBfG). When notice is given, HR sees the earliest end as a hint: under § 622 BGB for a German legal entity, under art. 34 and 36 KP for a Polish one (the time with the employer, earlier employments included; weeks end on a Saturday, months on a month’s last day, a threshold reached during the notice gives the longer period). An employment names its kind of contract (open-ended, fixed-term, or Poland’s trial contract), and other apps read the fixed-term contracts with one employer as art. 25¹ KP counts them (each extension another, trial contracts not) and their total days; the limits are the packs’.
  - Enforced by: hire, updateEmployment, employments.fixedTermWithReason, fixedTermsFor, employments.contractKind
- **R28** FTE is the weekly hours of a working-time entry against the full-time week that applied when it was set: the location's, else the legal entity's, else 40.
  - Enforced by: setWorkingTime, hire, workingTimes.fte, legalEntities.fullTimeHours, locations.fullTimeHours
- **R30** Each legal entity may keep a list of cost centres, plus cost centres for every legal entity. Once the list that applies has entries, a cost centre given there must be one of them; while it is empty, any text goes. Job titles form a list HR picks from; other titles stay possible.
  - Enforced by: hire, assign, saveTeam, saveCostCenter, saveJobTitle
- **R31** A dotted-line manager sees the person like the line manager, but not the people below them, and approves nothing by default. Teams can be departments or teams.
  - Enforced by: assign, hire, employees.managers
- **R32** An employment keeps the job description and the collective agreement that apply, the data the written statement of terms needs (NachwG). HR of the person writes it from what HR Core holds, in the order of the law, with the legal entity's further terms for what is the same for everyone: § 2 NachwG, or for a Polish legal entity art. 29 § 3 KP with the working-time norm, the part of full time and the notice period of art. 34 or 36 § 1 KP, counting earlier employments with the same employer. What HR Core lacks or the reader may not read is named missing. A change of these terms after the start owes the statement of the change by the day it takes effect (§ 3 NachwG, art. 29 § 3² KP), not the agreement’s own pay scale or a correction; someone employed before August 2022 who asks gets items 1–10 within seven days, the rest within a month (§ 5 NachwG). Nothing owed closes by itself: HR marks it given in Openbase or, per change or up to a date, outside it, and who did so is kept.
  - Enforced by: hire, updateEmployment, essentialTerms, legalEntities.statementTerms, termChangeList, recordStatementRequest, markStatementGiven, markStatementGivenOutside, markStatementsGivenOutside, termChanges.access
- **R33** Personal details also hold gender, nationality, a structured private address, a work permit with its end and a disability (degree, equal status, valid until), as health data; only the person and HR see them. HR, and only HR, is told three months and 30 days before a work permit runs out and on its last day, and the person page shows it ran out until a later date is entered. Gender leaves HR Core only as counts per group (company, team, location, legal entity, relationship) counted once a day as the app: a count below the workspace’s minimum group size (default 5, the usual small-cell threshold of statistics offices; HR of the workspace sets 3 to 50), every count of a group of one gender, and any count the headcount or the company’s count would give away stay empty. Pay by gender (mean, median, gap) only where every gender paid reaches it, read by whoever may read every pay counted (gender-figures@1).
  - Enforced by: savePersonalDetails, personalDetails.access, personalDetails.disabilityDegree, saveFigureSettings, genderFigures.access, figureSettings.access
- **R34** A new name or private address can take effect from a date: it is kept as a change, applied on its day, and stays in the history; a planned one can be cancelled. Without a date it is a correction.
  - Enforced by: updatePerson, savePersonalDetails, removePersonalChange, personalChanges.applied
- **R35** Colleagues see day and month of a person's birthday only while the person agrees and still works here; only the person turns it on, HR may turn it off. The year and the date of birth stay with the person and HR. Other apps read the shared ones as birthday@1: the account and MM-DD, nothing else.
  - Enforced by: savePersonalDetails, birthdays.access, personalDetails.shareBirthday
- **R36** The org chart shows the reporting lines of the whole company to everyone in the workspace, from a directory HR Core keeps: name, job title, team and manager of each person who works here, nothing more; people who left drop out. A person's page opens only for those the viewer may see. HR sees every change of a person and their employments, who made it and when. Beside it, HR of the person reads every change proposed about them: what it changes, who proposed it and when, and who approved, declined or withdrew it and when. Reporting lines, who reads each employment, HR teams’ reach and this directory follow employment and person changes in one refresh at the end of a slot of 10 seconds, so the changes of an import take effect together within seconds.
  - Enforced by: directory.access, updatePerson, listPeople, proposalHistory, hire
- **R37** Each working-time entry carries Germany's statutory minimum of leave for the days it works a week (§ 3 BUrlG: 24 working days for six, 20 for five), so Leave can treat that part by its own rules in Germany; the person page shows it, labelled as Germany's, only for German legal entities (PQ2). An employment can carry the day from which the person's leave seniority counts as one unbroken stretch, entered by HR of the person from proofs (earlier jobs, school, periods proved through ZUS) and never after the start. The person, their HR and the apps HR lets read employments read it through employment@1, so Leave works out when a number of years is reached (PQ3); managers do not, and the proofs never leave HR Core. The person page asks for it only for Polish legal entities.
  - Enforced by: setWorkingTime, hire, workingTimes.statutoryLeave, updateEmployment, employments.leaveSeniorityFrom
- **R38** A location can switch off holidays of its calendar that do not apply there, by their English name; its planned hours count those days as working days. Assumption Day, a holiday of most Bavarian municipalities but not of the state, comes to a location that takes the Bavarian calendar as a yearly closed company day, which HR deletes where the municipality does not keep it (Q29).
  - Enforced by: saveLocation, plannedHours, publicHolidays, locations.holidayExceptions
- **R39** After the retention period of the legal entity (default 3 years after the end of the exit year) HR reduces a former person to name, employment periods and personnel number, and ten years after the exit year deletes them, never earlier, each step confirmed by HR (Art. 5 (1) e, Art. 17 GDPR). HR with the deletion right hears when a step falls due, in one notice, and each Monday while any waits. Only HR of the whole company may let HR Core take the steps (off by default): then the daily run takes one 30 days after HR first heard of it. Proceedings holding the file and kept documents stop it. A person employed in Poland keeps the whole file 10 years after the exit year (begun 1999–2018 with ZUS OSW and RIA filed: after the RIA filing year), 50 years from the exit if begun earlier or without them (PL32), and through the month after (art. 94⁷ § 1 KP). Apps keeping copies hear employee@1 reduced and erased and erase theirs; the record keeps only the name until the next daily run deletes it.
  - Enforced by: retentionOverview, reducePerson, deletePerson, legalEntities.retentionYears, employments.zusReported, removeHire, employees.lifecycle, employees.retentionStep, saveRetentionSettings, retentionSettings.takeSteps
- **R40** Managers see how a report works here (dates, team, job, working time), not the terms of the contract: seniority date, objective reason and extensions of a fixed term, and the collective agreement are for the person and HR only, on every way of reading.
  - Enforced by: employments.seniorityDate, employments.fixedTermWithReason, employments.contractExtensions, employments.collectiveAgreement
- **R41** Besides HR of the workspace, HR teams are HR for part of the company: the legal entities and locations they cover, or all of it. Their people read and change only the people, employments, working time and notes of those, hire only there, and lose access as soon as they leave the team or a person leaves what it covers; settings stay with HR of the workspace.
  - Enforced by: hrTeams.people, employments.teamHr, employees.teamHr, hire, updateEmployment, saveHrTeam
- **R42** A move to another legal entity or relationship without a day in between keeps the seniority date, unless HR gives another one; after a gap seniority starts again.
  - Enforced by: hire
- **R43** HR sees which running employments still miss working time, personnel number, location or manager (not needed for a managing director); nobody else sees it. The people list also shows where each person’s Openbase account stands: not invited, a guest before the start, invited or joined. Until HR of the workspace marks the setup done, Settings shows HR a setup checklist in order (legal entities, locations, teams, job titles, working-time templates, company days, HR teams, own fields, people, app access), each step done or open, with when it is needed and when to skip it; HR can show it again (Till, 2026-12-09).
  - Enforced by: listPeople, finishSetup, setup.access
- **R44** HR notes about a person are read and written only by HR of that person, never by the person or their managers, and go when the record is reduced or deleted.
  - Enforced by: addNote, removeNote, notes.access, reducePerson
- **R45** A person is told when HR changes their name, employment, org entry, working time or personal details; not when they change something themself. The notice names the kind of change, never a value.
  - Enforced by: updatePerson, updateEmployment, assign, setWorkingTime, savePersonalDetails
- **R46** The person and their HR get a copy of everything HR Core keeps about the person (GDPR Art. 15); HR's notes only for HR.
  - Enforced by: personData
- **R47** A person entered by mistake can be deleted only while none of their employments has started; afterwards the retention period decides.
  - Enforced by: removeHire
- **R48** At most one working-time template is the default for every legal entity, and one per legal entity among its own templates; a hire without a template gets its legal entity’s default, else the one for every legal entity, and HR picks among the templates of that legal entity and those for all. The org chart names a relationship other than employee, such as managing director.
  - Enforced by: saveTemplate, hire, directory.relationship, workingTimeTemplates.legalEntity
- **R49** Workspace admins add fields of their own to people, employments and personal details without changing HR Core. HR Core shows them where the admin placed them, HR and the person change them where they change the record, and each field keeps its own readers and writers.
  - Enforced by: personOverview, listPeople
- **R50** Values of added fields are part of a person’s data: the copy under GDPR Art. 15 carries them, and reducing a former person to the small record clears them, sensitive ones from the history too.
  - Enforced by: personData, reducePerson
- **R51** Exits, personal details and deletion are rights of their own. Only HR with the exits right records or takes back an exit and reads why and how someone left; only HR with the personal-details right reads and changes private details, health data and address changes; only HR with the deletion right deletes a hire or reduces and deletes former people, and that right needs the personal-details right.
  - Enforced by: employments.exitHr, personalDetails.privateHr, endEmployment, takeBackExit, savePersonalDetails, removeHire, reducePerson, deletePerson, saveHrTeam
- **R52** A work email names one person and is kept in lower case; phone numbers are kept in international format, so other apps can reach the person by them.
  - Enforced by: employees.unique(workEmail), hire, updatePerson, savePersonalDetails
- **R53** An org change may be temporary: with an end date, the values it changed go back the day after, the rest stays as planned. Where someone works (at the location, hybrid, remote) is part of the dated entry.
  - Enforced by: assign, orgAssignments.workMode, employments.workMode
- **R54** A dissolved legal entity hires nobody from the day it is dissolved; its people and their history stay. Legal entities and locations carry a currency as its ISO code. A legal entity also says whether it is in a German § 2a SchwarzArbG sector and has a works council, for the packs of Onboarding and Offboarding.
  - Enforced by: hire, saveLegalEntity, saveLocation
- **R55** A team has a code, a description and up to three leads, all people of HR Core: the lead, a co-lead and a deputy lead. Looking for the people of a team finds those of the teams inside it too.
  - Enforced by: saveTeam, listPeople, orgData
- **R56** Working time names the days worked a week, and other apps read a person’s target hours day by day over a range, with public holidays and company days applied, through working-time@1 (plannedHours for a day, personDays for a range in one call), and the person’s age bands over a range through employment@1 (ageBands: under 15, 16, 17 or 18, or none from 18; never the date of birth). An app acting as itself, such as Leave's or Time's schedules, calls personDays (one day: from equal to to) and ageBands, and only for employments HR lets it read. Among people, age bands are for the person and HR with the personal-details right, never for managers. Someone born on 29 February reaches an age on the day the country of their legal entity gives: 28 February in Poland, 1 March in Germany and for a legal entity without a country.
  - Enforced by: workingTimes.daysPerWeek, personDays, setWorkingTime, ageBands
- **R57** The person page shows who reports to the person and who shares their manager; every member reads the organisation; HR with the personal-details right gets the list of severely disabled people for the yearly notice. From 1 March until 31 March the HR teams of each such legal entity with the personal-details and export rights, or HR of the whole company where it has none, are told which German legal entities with 20 or more employments in the past year may have to report it to the Federal Employment Agency (§ 163 (2) SGB IX, dated values), and before April the list covers that past year.
  - Enforced by: personOverview, orgData, disabilityList
- **R58** Everyone keeps their own views of the people list (filters, sort, list or table, columns) and of the documents across people (which documents, category, title, timeframe); only who made a view, and HR, change or delete it; only HR shares a view with everyone, and at most one per list is the default. A view stays with its list.
  - Enforced by: saveView, deleteView, peopleViews.list
- **R59** A yearly company day repeats on the same date, on the nth weekday of a month or a number of days from Easter Sunday, from the year of its date up to its last year.
  - Enforced by: saveCompanyDay, personDays
- **R61** A reminder HR set up reaches whom HR chose once per date, on its day before or after the date it counts from, a week late at most when the daily run missed days; birthdays and work anniversaries come every year. Only HR of the whole company sets up reminders for everyone; they count from a date of each person who works here.
  - Enforced by: saveReminder, listReminders, deleteReminder
- **R62** Reminders about a birthday or a work permit are set up and seen only by HR with the personal-details right; the manager and people named hear of a birthday only once the person shares it, of a work permit never.
  - Enforced by: saveReminder, listReminders, reminders.hr, reminders.access
- **R64** A change of several people at once is checked for everyone first: when one of them cannot be changed (outside the employment, ended, not covered by the HR team), nobody is.
  - Enforced by: bulkAssign, bulkWorkingTime
- **R65** Costs split across two to ten different cost centres with shares in percent that add up to 100; the largest share is the cost centre. The org entry shares the whole split with the entry's readers (org-assignment@1 costShares, "code=share", largest first), written with the split and caught up nightly for older entries.
  - Enforced by: assign, bulkAssign, costShares.share, orgAssignments.costShares, removeAssignment
- **R66** Everyone sees the org chart of today; people HR takes out of it leave it, their reports show under the next manager up; only HR adds open positions and placeholders. Its cards show the picture of the account linked to a person, read with the viewer's rights like the shell's own avatars; people without one, open positions and placeholders keep their initials or mark, team cards their colour bar.
  - Enforced by: orgChart, savePlaceholder, deletePlaceholder, employees.hiddenInOrgChart
- **R67** HR plans changes of teams from a day after today; they take effect on that day and never put a team inside itself. Only HR of the whole company sees the org chart of another day.
  - Enforced by: planTeamChange, cancelTeamChange, orgChart
- **R68** A working-time model may repeat over up to eight weeks, counted from the week its working time starts; hours a week, days a week, FTE and statutory leave follow the average week.
  - Enforced by: setWorkingTime, saveTemplate, personDays, workingTimeWeeks.week
- **R69** A location in any country the OS calendar knows gets that country’s public holidays and, where it has them, its region’s; a calendar belongs to the location’s country, and a country the OS does not know has no holidays: they are entered as company days.
  - Enforced by: saveLocation, publicHolidays, holidayRegions
- **R70** An HR team may cover teams with the teams inside them, and may be only for some relationships, e.g. apprentices; a team made inside one it covers comes under it at once.
  - Enforced by: saveHrTeam, saveTeam, hrTeams.teamsCovered
- **R71** Notes and exports are rights of an HR team of their own: without the notes right a team neither reads nor writes HR’s notes, without the export right it exports no list. Imports are one too (ADR 0014): HR imports people with their employments, history, pay, documents, teams and locations from CSV or Excel through HR Core’s own rules, after a dry run that writes nothing, in steps as the person, with a report per row. A person is found by work email, else by personnel number within the legal entity, and updated or left as HR chose; someone new needs one of the two and is not invited. Teams, locations, job titles and cost centres nobody has are created only when HR of the whole company ticks them, legal entities never. HR teams with the import right import only the people they cover; teams and locations stay HR’s of the whole company. Within 7 days HR with the deletion right undoes a run, newest first, except what someone changed since.
  - Enforced by: addNote, disabilityList, notes.teamHr, importStart, importCheck, importRun, importUndo, importRuns.access, saveHrTeam, importChunks.access
- **R72** An HR team may cover each member’s own legal entity, location or team, as their own running employment has it; a member who moves covers their new place and leaves the old one.
  - Enforced by: saveHrTeam, hrTeams.own, employees.teamHr
- **R74** A dated org or working-time entry on a day that already has one corrects it when the day is today or before; a second one on a day ahead is refused, and HR cancels the planned one first (Q30).
  - Enforced by: assign, bulkAssign, setWorkingTime, bulkWorkingTime
- **R75** Only HR of the workspace lets other apps read people, employments, teams, legal entities and locations as themselves; HR Core names those apps on every such record, so an app reading an employment in a trigger or schedule also reads the country of its legal entity and location. They read only what the contracts share, never sensitive fields or the contract terms.
  - Enforced by: saveReaderApps, readerApps, employees.readerApps, employments.readerApps, teams.readerApps, legalEntities.readerApps, locations.readerApps
- **R76** HR Core keeps the workspace’s departments once a workspace admin chooses it: after every change of a team, an employment’s team or line manager, or an account, and once a day, it sends every team with the accounts of the people working in it or in a team inside it, its lead, co-lead and deputy lead, and each person’s line manager, never the dotted line. People without an account, who do not work here today, or who are no members of the workspace stay out. HR sees whether the departments follow, wait for an admin or are not chosen yet. HR Core keeps groups in the workspace the same way once an admin lets it (ADR 0062): HR names each group and narrows who is in it by legal entity, location, team with the teams inside it, job title and relationship, an empty choice meaning any; everyone working here today whose employment matches every choice is in it. Which app roles a group holds, workspace admins decide; members can neither define nor send groups.
  - Enforced by: sendTeamsToWorkspace, workspaceTeams, importWorkspaceTeams, teamKeeping.writes, saveWorkspaceGroup, deleteWorkspaceGroup, sendGroupsToWorkspace, workspaceGroupKeeping, workspaceGroups.writes, groupKeeping.writes
- **R77** Every workspace starts with the system categories of the personnel file (contracts, references, payroll and tax, ID and work permit, qualifications, health, letters and agreements, other); HR of the whole company renames, changes and archives them and adds its own. A category with documents and a system category are archived, never deleted; an archived one takes no new documents. A file of someone employed in Poland keeps its documents in parts A to E (art. 94 pkt 9a KP): by default the part of their category (contracts B, references C, ID, qualifications and health A), outside the parts for pay and other categories without one; HR sets a category’s part and moves a document to another part, also when another app files it. Each document there has the kind the regulation on employee documentation codes, by default its part’s or category’s; HR with the personal-details right exports it or parts: each document with XML metadata after the ministry’s specification, in one ZIP (§§ 13–14).
  - Enforced by: saveDocumentCategory, deleteDocumentCategory, documentCategoryList, documentCategories.access, personnelDocuments.part, documentCategories.part, updateDocument, personnelDocuments.kind, dokExport
- **R78** A document is read by HR of the person and, as its category says, by the person and by their managers; a health category only by HR with the personal-details right and never by managers. HR Core names them on the document and renames them when the category, the person’s account, their managers or the HR teams change, so the platform enforces it.
  - Enforced by: personnelDocuments.access, personnelDocuments.readers, personnelDocuments.hr, personnelFile
- **R79** HR of the person files documents; the person adds documents only to categories that let them upload, and deletes those they added only until HR has reviewed them. Each document keeps the SHA-256 of its file, and the file never changes: a new file is a new document. Every change and deletion stays in the revision-safe history.
  - Enforced by: addDocument, updateDocument, removeDocument, personnelDocuments.sha256
- **R80** The person is told when a document they can see is added, unless HR says not to; never its title. HR may ask the person to confirm reading it; only the person confirms, and HR sees who has not yet.
  - Enforced by: addDocument, updateDocument, acknowledgeDocument, documentList
- **R81** A category may keep its documents for a period of its own, counted from the end of the year the person left or of the document’s year. HR with the deletion right sees which documents are due and deletes them; a document marked keep (e.g. for a legal dispute) is never due and is not deleted. Proceedings HR records for a Polish file keep all of it until 12 months after they ended and HR told the former employee they may collect it within 30 days (art. 94⁵ § 2 KP); HR is reminded when to tell, and when a Polish file may be destroyed, a month before the 12 months after the collection month close, and once they closed.
  - Enforced by: documentsDue, deleteDueDocuments, removeDocument, saveFileHold, fileHoldList, fileHolds.access
- **R82** When HR reduces a former person to the small record, their documents go unless kept or still within a longer period of their category; a person with a kept document is not deleted for good.
  - Enforced by: reducePerson, deletePerson
- **R83** HR sees the documents of every file they manage in one list, filtered by category, title and timeframe, and those waiting for confirmation, for review or expiring; the person and HR download a whole file at once. For a Polish file HR of the person records requests for a copy, in full or of some parts, from the person, a former employee or their family: due 30 days after they came in, HR is reminded a week before and once late, until marked given with how (§ 18 ust. 3 of the regulation on employee documentation, OP34).
  - Enforced by: documentList, personnelFile, saveCopyRequest, copyRequestList, copyRequests.access
- **R84** The copy of a person’s data lists the documents of their file the caller reads, with title, category, date, file name and SHA-256, not the files.
  - Enforced by: personData
- **R85** A document may carry a valid-until date, never before its own date. Its readers (HR who see it, and the person and managers when the category shows it to them) are reminded once the category’s notice days before it (60 unless the category says otherwise) and once the day after it. A later document of the same person and category that is valid longer renews it: it reminds nobody and is not listed as expiring. People who left are not reminded.
  - Enforced by: addDocument, updateDocument, documentList, personnelDocuments.validUntil, documentCategories.expiryNoticeDays
- **R86** HR of the person is told when the person adds a document to their own file and reviews it: accepted, it can then be changed or deleted only by HR; not accepted, it is deleted and the person reads HR’s reason. Only documents the person added are reviewed, each once.
  - Enforced by: addDocument, reviewDocument, removeDocument, documentList, personnelDocuments.reviewedAt
- **R87** Base pay is dated per employment: a monthly salary (12 to 15 salaries a year), a yearly salary or an hourly wage, gross, from its day until the next entry. The first entry is the hire. An entry on the same day today or before corrects it; a second one ahead is refused; only entries that have not started are cancelled. A year of base pay is a monthly salary times its salaries a year, a yearly salary as it is, or an hourly wage times the weekly hours of that day times 52; a change in percent is shown only against an entry with the same interval and currency.
  - Enforced by: setPay, removePay, payEntries.validFrom, personPay, payEntries.interval
- **R89** Only the person, HR of the workspace, HR teams with the pay right and the managers their legal entity lets read pay, also through compensation@1, pay-component@1 and the timeline; an app as itself only as R101 says. Only HR with the pay right changes it. HR Core keeps the readers on each record as accounts, HR teams, managers and the setting change. The pay page also lists the newest documents of the payroll category the reader may read (payslips), leading to the personnel file.
  - Enforced by: personPay, personOverview, setPay, hrTeams.pay, payEntries.payHr, payComponents.payHr, payEntries.payManagers, payEntries.access, payComponents.access
- **R90** Pay components are paid monthly, quarterly, half-yearly or yearly from a day until an end, or once on the day paid, within the employment; a one-time payment has no end. A quarterly, half-yearly or yearly one is paid in the month of its first day and every three, six or twelve months after. The recurring ones running today are added up for a year (12, 4, 2 or 1 payments) when they share one currency. Other apps read them as pay-component@1. A component may be a percent of a month of base pay instead of an amount (a holiday allowance of 50 %): a monthly salary, a yearly one divided by 12, an hourly wage times weekly hours times 52 divided by 12, on the day it is due; HR Core keeps its amount current as base pay changes, and refuses it without base pay on that day. HR imports components from a list, one row each, through the same checks; a row with the kind, name and day of an existing one changes it.
  - Enforced by: savePayComponent, removePayComponent, personPay, payComponents.recurrence, setPay, payComponents.percent
- **R91** Pay goes with the small record and with the person, also when HR who reduces or deletes them may not read pay: HR Core itself deletes it.
  - Enforced by: reducePerson, removeHire, deletePerson, payEntries.employment
- **R92** Each legal entity decides which managers read the pay of its people: none (the default), the line manager, or everyone above in the reporting line. They read only, and only while the employment runs.
  - Enforced by: saveLegalEntity, legalEntities.payForManagers, personPay, payEntries.payManagers
- **R93** A person changes how they are called and their work phone, their personal details and their own working time as their legal entity says: at once, through the Approvals app, or only through HR. With several employments the strictest setting holds. Without one, contact and personal details change at once and working time through approval. Their work email, account and everything else stay HR's.
  - Enforced by: updatePerson, savePersonalDetails, proposeWorkingTime, saveLegalEntity, legalEntities.selfWorkingTime
- **R94** A proposal waits until the Approvals app decides. Approved, HR Core applies it with the checks HR's own change has; a change that no longer fits fails with the reason. Rejected, nothing changes and the reason stays. Whoever proposed it, or HR, withdraws it, and the request with it. One proposal per person, area and employment waits at a time. Without the Approvals app a person's proposal waits for HR, and HR's own change goes ahead.
  - Enforced by: proposeWorkingTime, withdrawProposal, proposals.lifecycle, assign
- **R95** A proposal is read by the person, whoever proposed it, the HR who would make the change (for personal details only those with that right) and HR of the workspace; nobody else. Approvers read it in the proposer's language, each changed field before and after. Lines about personal details are confidential, and health values never leave HR Core. While the workspace set no steps, HR with the personal-details right decides contact and personal details, the manager working time and org changes.
  - Enforced by: savePersonalDetails, proposeWorkingTime, assign, proposals.access, personProposals
- **R96** One change of an employment from one date may carry its base pay along with team, manager, location, job title or cost centre, or the pay alone; the pay part needs the pay right and is never temporary. Where a legal entity wants org changes approved, HR's change waits for the Approvals app and takes effect as a whole; a bulk change of its people is refused. A proposal carrying pay is read only by HR with the pay right, its pay lines reach only those asked, and the Approvals app's policies may compare `pay` and `payChange`.
  - Enforced by: assign, bulkAssign, legalEntities.approveOrgChanges, proposals.lifecycle, proposals.readers
- **R98** HR of a person sends a template of the signing app to sign for one of their employments as themself, or one template to up to 50 people, one request each. HR Core fills the value keys from what the sender may read, in the template's language: its own values, the fields the workspace added (employee.forkliftLicence; a choice by its label, a person by name, yes or no in words, no files) and the gender as employee.gender for gender variants. A value the sender may not read, the gender included, never reaches the document; a gender variant then reads its form for everyone else. The sender adds what is missing (for many people once, for whoever HR Core has no value) and names one signer per role, for many people also the person themself by account or work email. Each person is checked as a single send is; who cannot get it is named with the reason and gets nothing, the others get it. Without a signing app nothing is sent.
  - Enforced by: signingTemplates, sendToSign, signingPlan, sendToSignMany
- **R99** Once everyone signed, HR Core files a copy of the signed PDF into the person's file under the category chosen, as the person who sent it. If the PDF does not reach HR Core, the signing stays completed for HR to file by hand. A request that ends without signature (declined, withdrawn, expired) shows so with its reason, read from the signing app, and nothing is filed.
  - Enforced by: sendToSign, signings.document
- **R100** What was sent to sign is read by HR of the person and whoever sent it; only the sender withdraws it. Before sending, HR of the person looks at the document as it would go out: the signing app makes it with the values the sender may read, and HR Core keeps a copy only the sender reads, opened by the app the workspace opens PDFs with. A new preview of the same person and template replaces it; it is deleted once that is sent, with the person whoever made it, and once older than an hour, at the latest the next night. Nothing is sent and nobody is told.
  - Enforced by: cancelSigning, personSignings, previewSigning, refreshSigningPreview, signingPreviews.access, signings.access
- **R101** Only HR of the workspace lets other apps read pay (base pay and pay components) as themselves, e.g. Payroll data checking pay at night outside a person’s session; no app reads pay until HR names it, and naming an app that reads people does not. HR Core names those apps on every pay record, new ones included; an app HR takes away is never written back, also when upkeep that read the list before runs later. The apps read only what the pay contracts share, never notes. Likewise only HR of the workspace names the apps that ask yes-or-no facts drawn from health data as themselves, e.g. Leave asking whether someone is owed extra leave for a disability (employment@1 extraLeave: Germany a degree of 50 or more, never equal status alone; Poland moderate or severe one year after recognition): never the degree, the class or other health data, and only for people they may read.
  - Enforced by: savePayApps, readerApps, readerGrants.payApps, payEntries.payApps, payComponents.payApps, payEntries.access, payComponents.access, saveHealthApps, readerGrants.healthApps, extraLeaveFor
- **R102** Other apps, Payroll data first, read birth name, the name prefix and suffix kept apart as DATEV asks (von, Freiherr), birth data, gender, nationality, the national identifier, the private address and the disability (degree, equal status, valid until) through personal-details@1, and names with the title through employee@1. Only as the person or HR with the personal-details right: an app reading as itself gets none of it, and an HR team without the right gets nothing. Every read of personal details is logged, never a value. Apps checking on their own ask only narrow questions that carry no value: which named fields are missing (never the disability), and whether an age is reached on the first day of whole calendar months or within them. For packs they also ask whether a work permit is needed and valid on a day; only HR with that right asks whether the person counts as severely disabled on a day.
  - Enforced by: personalDetails.access, personalDetails.nationalId, personalDetails.disabilityEqualStatus, employees.title, savePersonalDetails, missingPersonalDetails, reachesAge, workPermitOn, severeDisabilityOn
- **R103** Other apps file documents into a person’s file through employee@1 (a signed contract, a payslip, a certificate, a reference), always as the person who runs them, under a system category, with the same rights as filing in HR Core: HR of the person (health data only with the personal-details right), or the person themself where the category lets them upload, and then HR is asked to review it. HR Core keeps a copy of the bytes with their SHA-256, so the file stays whatever the other app does later. An app acting as itself files nothing.
  - Enforced by: fileFromApp, personnelDocuments.source, personnelDocuments.sha256
- **R104** Onboarding and other apps reach a new person through employee@1 without holding their data: HR of the person invites the person’s account from the app, in an action they run (the OS manages members only for a signed-in person, so never an app acting as itself), and HR with the personal-details right hands the app the private email for a guest invite before the start, which the app keeps no copy of; never the person, managers or an app acting as itself. The app that invited the person as a guest before the start tells HR Core which guest it is, as HR of the person; the people list then shows guest.
  - Enforced by: inviteFromApp, privateEmailOf, guestInvitedFor
- **R105** Before the start a future employee is a guest at their private email (O3); on or before day one HR of the person with the personal-details right turns them into an employee, finding the guest the inviting app named or else by the private email: the guest becomes a member who signs in with the work email under the same account, so everything shared with the guest stays theirs, and the private email no longer signs in. HR gets the code for the first sign-in once or has it mailed to the private email. On the workspace’s own domain it happens at once; otherwise once the person confirms a code sent to the work email, and then HR Core links the account.
  - Enforced by: turnIntoEmployee, employees.accountGuest
- **R106** Onboarding’s legal packs read facts of the job and the employer, never of the person: per job title whether it is food work (§ 42 IfSG, the Polish sanitary-epidemiological certificate) and its occupational check-ups (ArbMedVV), through employment@1 for an employment whose title is in the list; per legal entity Polish monitoring or sobriety checks with what new hires are told, and which German statutory postings apply with a https link to them, through legal-entity@1. A value HR left open stays open, so the pack leaves that step to HR instead of skipping it. Apps keeping their own records of a Polish employment (working time, leave, pay) read how long it is kept, 10 or 50 years, and from when it may go (employment@1 polishRetention, PL32), for employments HR lets them read.
  - Enforced by: jobFactsFor, saveJobTitle, saveLegalEntity, jobTitles.foodWork, jobTitles.checkups, legalEntities.monitoring, legalEntities.postings, polishRetentionFor

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R14)

- Given a workspace without people or legal entities
- When HR adds Ada, who started last month
- Then Ada, her employment and a default legal entity exist, both Ada and the employment are active, and her job title is the first org entry
- Covers: hire, employments.start, employees.activate

### S2 (R2)

- Given Grace signed to start next month
- When HR hires her
- Then the employment is hired and Grace is joining until her first day
- Covers: hire

### S3 (R2)

- Given Alan works since spring
- When HR records his last day next month, then moves it into the past
- Then the employment is leaving and Alan departing, then left and former, and the ended employment no longer changes
- Covers: endEmployment, employments.leave, employments.end, employees.depart, employees.release

### S4 (R3)

- Given Edsger left last year
- When HR hires him again from next week
- Then a new employment follows the old one and Edsger is joining again
- Covers: hire, employees.rehire, personOverview

### S5 (R3)

- Given Barbara works for Acme and moves to Acme Services GmbH at the end of the month
- When HR records her last day at Acme and hires her at the GmbH from the next day
- Then Barbara stays active throughout; only her employments change
- Covers: hire, endEmployment, saveLegalEntity

### S6 (R4) - refused

- Given Kurt starts in ten days
- When HR enters a last day, a probation end or an exit before that, or hires without naming anyone
- Then each is refused with what does not fit
- Covers: hire, endEmployment, updateEmployment

### S7 (R5)

- Given Linus works as a developer
- When HR moves him to the Platform team as lead developer from today, plans him as architect in ten days, then cancels that and corrects an entry from the same date
- Then the employment shows lead developer at once, the planned change shows as planned until it is cancelled, and a same-day entry replaces the earlier one
- Covers: assign, removeAssignment, personOverview

### S8 (R2) - refused

- Given an employment that starts next month
- When HR tries to start, end or otherwise move it, or its person, by hand
- Then every transition is refused; only HR Core moves states from the dates
- Covers: employments.start, employments.leave, employments.end, employments.stay, employees.activate, employees.depart, employees.release, employees.rehire

### S9 (R12) - refused

- Given Margaret's person record has her Openbase account
- When HR hires someone else with the same account
- Then it is refused
- Covers: hire

### S10 (R13) - refused

- Given Ken has personnel number P-17 at the default legal entity
- When HR hires Dennis with P-17 at the same entity, and then at another one
- Then the first is refused, the second goes through
- Covers: hire, saveLegalEntity

### S11 (R6)

- Given Anita works part time, four hours Monday to Friday, flexitime
- When HR asks for her planned hours on a Tuesday and a Saturday, then raises Mondays to eight hours from July
- Then four and none, and from July eight on Mondays; the earlier entry ends the day before
- Covers: setWorkingTime, plannedHours

### S288 (R6)

- Given Dora works five days a week with 30 leave days a year
- When HR drops Fridays, adds them back, sets two and a half days a week on average without leave days, then four days with 28
- Then She has 24 days at four days a week, 30 at five and 15 at two and a half; the 28 HR gave stay, also when HR later changes only hours
- Covers: setWorkingTime

### S12 (R16)

- Given Konrad works in Munich (DE-BY), Melitta in Berlin (DE-BE), both eight hours a day
- When they ask for Corpus Christi and Good Friday
- Then Konrad has no planned hours on Corpus Christi, Melitta eight; both have none on Good Friday; a move to Berlin counts from its date
- Covers: plannedHours, publicHolidays, saveLocation, assign

### S13 (R7)

- Given Lise works eight hours a day in Munich
- When HR makes 24 December a half day, 31 December a closed day and a Bavarian holiday a working day in Munich, changes and deletes one
- Then she has four, none and eight planned hours; a second company day on the same date for all locations is refused; changes count at once
- Covers: saveCompanyDay, deleteCompanyDay, plannedHours

### S14 (R6)

- Given Emmy is employed from March to June
- When planned hours are asked before any working time is set, before the start and after the exit
- Then none, with the reasons no-working-time and not-employed
- Covers: plannedHours, setWorkingTime

### S15 (R18)

- Given a template Full time 40 h with 30 leave days
- When HR hires Carl with it, shortens Fridays in the template and deletes it later
- Then Carl's first working time has 40 hours and 30 days and stays so; a new entry from the changed template has 36 hours
- Covers: saveTemplate, deleteTemplate, hire, setWorkingTime

### S290 (R18)

- Given A default template for every legal entity and one of a Polish legal entity
- When HR hires into the Polish and into a German legal entity without naming a template
- Then The Polish hire gets the Polish default, the German one the default for every legal entity, and the dialog proposes the same
- Covers: hire, saveTemplate

### S16 (R17)

- Given Sophie has a working time and one planned from next month
- When HR cancels the planned one
- Then only the running working time is left, open-ended again
- Covers: removeWorkingTime

### S17 (R17) - refused

- Given an org entry and a working time that took effect
- When HR tries to remove them
- Then both are refused; they are corrected with a new entry from the same date
- Covers: removeWorkingTime, removeAssignment

### S18 (R9)

- Given the employee has a person record with their account
- When they open HR Core, their own record and add their private address
- Then they see themself with employments and working time, their personal details, and their address is saved
- Covers: listPeople, personOverview, savePersonalDetails, plannedHours

### S19 (R10)

- Given the colleague reports to the employee, who reports to the manager
- When the manager opens HR Core and the colleague's record
- Then the manager sees all three, the colleague's employment and working time, but no personal details; the employee sees the colleague but not the manager
- Covers: listPeople, personOverview, plannedHours

### S20 (R11) - refused

- Given the employee's private phone is stored
- When the manager reads or changes their personal details, the colleague opens the manager's record, a member lists people
- Then the manager sees none and may not change them, the colleague is refused, the member sees nobody else
- Covers: personOverview, savePersonalDetails, plannedHours, listPeople

### S136 (R11)

- Given the employee plans a move to a new address next month
- When they and HR look at the planned change
- Then both see it with the new address

### S137 (R11) - refused

- Given the employee plans a move to a new address next month
- When their manager looks for it
- Then the manager sees no planned change

### S21 (R8) - refused

- Given people without the HR role
- When they hire, plan changes, change people, record exits, set working time, create teams or write records directly
- Then everything is refused
- Covers: hire, assign, updatePerson, endEmployment, setWorkingTime, saveTeam

### S22 (R1)

- Given Fran starts in five days
- When HR corrects her name, work email, personnel number, relationship and start
- Then the changes are saved, the first org entry moves with the start, and an invalid email is refused
- Covers: updatePerson, updateEmployment

### S23 (R15)

- Given HR sets up its teams
- When HR creates Engineering with a cost centre, Mobile inside it with a lead, renames Mobile and deletes an unused team
- Then the teams nest, members read them but cannot change them, and the unused team is gone
- Covers: saveTeam, deleteTeam

### S24 (R15) - refused

- Given a team inside another, used by an employment with its location and legal entity, and a legal entity running a location
- When HR puts the top team inside the lower one, or deletes the team, location or either legal entity
- Then each is refused
- Covers: saveTeam, deleteTeam, deleteLocation, deleteLegalEntity

### S25 (R21)

- Given HR adds a location in Leipzig with the Saxon calendar and a Polish legal entity
- When HR renames it, gives it an address and the Polish entity as the one running it, then makes it a shared office, and deletes both
- Then calendar, country and address are kept, a location without a time zone counts in its legal entity’s, the running entity is set and cleared again, an unknown entity is refused, and unused ones are deleted
- Covers: saveLocation, deleteLocation, saveLegalEntity, deleteLegalEntity

### S26 (R16) - refused

- Given HR enters a location
- When the calendar is unknown, belongs to another country, the time zone is unknown or a country is no code
- Then it is refused
- Covers: saveLocation, saveLegalEntity

### S28 (R2)

- Given an employment starting on 1 March, one with a planned change on that day and one whose last day is 28 February
- When the daily schedule runs on 28 February and on 1 March
- Then nothing moves on 28 February; on 1 March the first starts with its new manager, the change takes effect, the third has left and its person is former; a second run changes nothing
- Covers: employments.start, employments.end, employees.activate, employees.release

### S30 (R1) - refused

- Given Radia started as a working student
- When HR changes her relationship to employee or moves her start into the future
- Then both are refused; a new employment as employee goes through
- Covers: updateEmployment, hire

### S31 (R8)

- Given a member without the HR role
- When an admin gives them the HR role and they hire Joan, and the role is taken back
- Then the hire goes through while they hold the role and is refused afterwards
- Covers: hire, listPeople

### S32 (R19)

- Given Applicant management hires through employment@1 and passes refs of a team and a legal entity
- When HR Core runs the hire
- Then the employment names that team and legal entity; a malformed ref is refused
- Covers: hire

### S33 (R20)

- Given Emmy works eight hours a day in Nuremberg
- When HR makes 24 December a half day there every year from 2026, closes 24 December 2027 there, closes 24 December 2031 for all locations, tries a second yearly 24 December, then makes the first one a one-off
- Then Emmy has eight hours on 24 December 2025, four from 2026 on, none in 2027, four in 2031; the second yearly day is refused; after the change only 2026 keeps four
- Covers: saveCompanyDay, plannedHours

### S34 (R14)

- Given Vienna is run by Acme Austria GmbH and a coworking space by no legal entity
- When HR hires Lise in Vienna, Fritz in Vienna at Acme Deutschland GmbH and Otto in the coworking space, naming no legal entity for Lise and Otto
- Then Lise belongs to Acme Austria, Fritz to Acme Deutschland, Otto to the default legal entity
- Covers: hire, saveLocation, saveLegalEntity

### S35 (R22)

- Given Hedy works for the main company with a fixed term ending in 100 days
- When HR hires her again at the same company from day 50, then from day 101, then moves the first contract's end to day 150
- Then the hire from day 50 is refused, the one from day 101 is made, the later contract end is refused
- Covers: hire, updateEmployment

### S36 (R23)

- Given Katherine reports to a manager and resigns: she ends in 60 days, works her last day in 20 days, and HR notes the reason and that it is regretted
- When HR records the exit
- Then HR sees every detail; her planned hours after the last working day are zero, released
- Covers: endEmployment, plannedHours

### S130 (R23) - refused

- Given HR recorded that Katherine, who reports to a manager, resigns, with the reason and that it is regretted
- When the manager opens her employment
- Then the manager sees the end and the last working day but not the type, notice date, reason or regretted

### S37 (R24)

- Given Mary resigned with an end in 30 days
- When HR takes the exit back, then tries again, and tries the same for Dorothy, whose employment ended
- Then Mary's employment is active again and her exit details are gone; the second try and Dorothy's are refused
- Covers: takeBackExit, endEmployment, employments.stay

### S38 (R25)

- Given Annie's fixed term ends in 10 days; Christine's in 100 days
- When HR Core runs, then HR moves Annie's contract end out by 200 days
- Then Annie's employment is leaving with the end of her fixed term as exit, which cannot be taken back as an exit; after the extension it is active again with one extension; Christine's has no exit yet
- Covers: hire, updateEmployment, takeBackExit

### S39 (R26)

- Given Margaret's probation ended 20 days ago; Frances is in probation for another 80 days
- When HR Core runs, HR records Frances' dismissal in 20 days, then takes it back
- Then Margaret passed probation; Frances' probation ended, and is open again after the exit is taken back
- Covers: endEmployment, takeBackExit

### S40 (R27)

- Given Radia gets a fixed term over two years without objective reason, Shafi the same with one, and Adele, who worked here before, a new fixed term
- When HR hires them
- Then Radia's hire warns about the two years, Shafi's warns about nothing, Adele's warns about the earlier employment and her page shows it
- Covers: hire, personOverview

### S41 (R25)

- Given Jean reports to a manager; her fixed term ends in 10 days and her probation in 5
- When the daily run goes, twice
- Then HR and the manager each get one reminder about the contract end and one about probation, and no more on the second run
- Covers: hire, employments.leave

### S43 (R27)

- Given Notice is received on several days by people with different lengths of service, some in probation
- When HR records the exit
- Then the earliest end shown follows § 622 BGB: two weeks in probation, four weeks to the 15th or month end, one to seven months to month end for notice by the employer after two to twenty years
- Covers: endEmployment

### S44 (R28)

- Given A legal entity has a 40-hour week, its Munich location a 38-hour week
- When HR hires Lise in Munich half time, then sets her to 40 hours, and sets Emmy at the entity to 30 hours
- Then Lise's FTE is 0.53, then 1.05; Emmy's is 0.75
- Covers: setWorkingTime, hire, saveLocation, saveLegalEntity

### S45 (R13)

- Given A legal entity numbers from 1001
- When HR hires Ada without a number, Bea with 1002 by hand, then Cid without a number, and Dan at an entity that numbers by hand
- Then Ada gets 1001, Bea 1002, Cid 1003, the counter is at 1004; Dan has no number
- Covers: hire, saveLegalEntity

### S46 (R30)

- Given A legal entity keeps one cost centre, another legal entity a different one
- When HR hires Hedy with the first, plans changes to an unknown and to the other entity's cost centre, and hires someone at an entity without a list with any text
- Then Hedy's cost centre is kept, both changes are refused, any text goes where there is no list; a cost centre is in the list once; once removed from the list the cost centre can no longer be chosen there
- Covers: hire, assign, saveCostCenter, deleteCostCenter

### S47 (R30)

- Given HR keeps a list of job titles
- When HR adds a title, adds it again, renames it and removes it
- Then the second is refused, the rename sticks, the title is gone
- Covers: saveJobTitle, deleteJobTitle

### S48 (R31)

- Given Finance is a department; Mary works there with a dotted-line manager, a collective agreement and a job description
- When the dotted-line manager looks her up, then HR removes the dotted line
- Then the dotted-line manager sees her, and no longer after the change; her employment keeps agreement and description
- Covers: saveTeam, hire, assign

### S49 (R33)

- Given An employee keeps their gender, nationality, a structured address, a work permit and a disability
- When they save them, their manager looks, and they give a nationality that is no country code
- Then they see their details, the manager sees none, the bad nationality is refused
- Covers: savePersonalDetails

### S50 (R34)

- Given Marie marries: Curie from yesterday, a double name next month, and a move to Paris in ten days
- When HR enters the changes, cancels the move and tries to cancel the applied name
- Then her name is Curie now, the double name and the move wait; the move is cancelled, the applied change stays
- Covers: updatePerson, savePersonalDetails, removePersonalChange

### S51 (R33)

- Given Chien-Shiung's work permit runs out in 60 days and she reports to a manager
- When the daily run goes
- Then HR is told once, the manager is not
- Covers: savePersonalDetails

### S289 (R33)

- Given Work permits that run out in 20 days, today, three days ago and eight days ago
- When the daily run goes, twice
- Then HR is told once each: 30 days ahead for the first, that it runs out and the person may not work after that day for today's and the missed one, in every language; nothing for the one long gone, nothing to the manager
- Covers: savePersonalDetails

### S52 (R32)

- Given Mary works under a collective agreement with a job description
- When HR changes the agreement and clears the description
- Then the employment keeps the new agreement and no description
- Covers: updateEmployment

### S53 (R10)

- Given Rosalind left a year ago and is back under the same manager
- When the manager and HR look at her
- Then the manager sees the employment that runs now with its org entries, HR sees both
- Covers: personOverview, hire

### S135 (R10) - refused

- Given Rosalind left a year ago and is back under the same manager
- When the manager looks for her earlier employment and its org entries
- Then the manager gets neither

### S54 (R35)

- Given An employee agrees to show their birthday, later withdraws, and HR tries to agree for them
- When a colleague looks at the birthdays
- Then the colleague sees day and month while the consent lasts, then nothing; HR's attempt is refused
- Covers: savePersonalDetails

### S55 (R36)

- Given A CEO, a CTO below, a developer below the CTO, someone whose manager is hidden, and two people who name each other
- When the org chart is drawn
- Then the developer sits under the CTO under the CEO, the one with a hidden manager starts a branch, the loop is cut
- Covers: listPeople

### S56 (R36)

- Given Barbara works in Research under a manager
- When a colleague without any HR rights looks at the directory, HR changes how she is called, then she leaves
- Then the colleague sees her name, job title, team and manager but not her person record; the new name shows; after she left her entry is gone
- Covers: hire, updatePerson, endEmployment

### S57 (R37)

- Given Ida works four days a week
- When HR sets her working time
- Then the entry carries 16 statutory leave days; six days give 24, five 20
- Covers: setWorkingTime

### S58 (R38)

- Given Erlangen switched off Epiphany; Passau took the Bavarian calendar, Erlangen changed to it later and deleted Assumption Day
- When planned hours are asked for 6 January and 15 August 2025 and HR tries to switch off a holiday the calendar does not have
- Then Erlangen works eight hours on both days, Passau has a holiday and a closed company day; each location got Assumption Day once; the unknown holiday is refused; the holiday list marks Epiphany as off in Erlangen
- Covers: saveLocation, plannedHours, publicHolidays

### S59 (R39)

- Given Someone left on 30 June 2025
- When the dates are checked against the retention period
- Then the record is kept until the end of 2028, may be reduced from 2029, deleted from 2036; a five-year period moves the first step
- Covers: retentionOverview

### S60 (R39)

- Given Jo left ten days ago, Mia five years ago, Olga twelve years ago
- When HR reduces and deletes
- Then Jo is refused; Mia keeps name and employment periods without personal details or exit reason; Olga is gone with her employments
- Covers: reducePerson, deletePerson, retentionOverview

### S61 (R40)

- Given Dev's employment counts from an earlier date and falls under TV-L
- When Dev opens the employment
- Then Dev sees the seniority date and the collective agreement
- Covers: updateEmployment, personOverview

### S129 (R40) - refused

- Given Dev's employment counts from an earlier date and falls under TV-L
- When Dev's manager opens the employment and tries to change the collective agreement
- Then the manager sees it without seniority date and collective agreement and cannot set them

### S62 (R41)

- Given The HR team “HR Tochter” of Mo covers Tochter GmbH, which numbers hires from 7001; Schwester GmbH has no team
- When Mo lists people, changes Ida of Tochter GmbH, hires Nia there and tries Otto, a hire at Schwester GmbH and widening the team
- Then Mo sees and changes Ida, Nia gets 7002, Otto stays invisible and the other hire and the change of the team are refused
- Covers: hire, updateEmployment, listPeople, saveHrTeam

### S63 (R41)

- Given Mo is in the HR team of Kurz GmbH, which employs Kai
- When HR of the workspace takes Mo out of the team and then deletes the team
- Then Mo no longer reads Kai or Kai’s employment and cannot change it
- Covers: saveHrTeam, deleteHrTeam, updateEmployment

### S64 (R42)

- Given Sina worked at the main GmbH from two years ago until yesterday; Ole left a month ago
- When both start at the subsidiary today
- Then Sina counts from two years ago, Ole from today
- Covers: hire

### S65 (R48)

- Given Gesa is hired as managing director with the job title CEO
- When a member opens the org chart
- Then Gesa shows as CEO and managing director
- Covers: hire

### S66 (R43)

- Given Ida was hired without working time, number, location or manager
- When HR and then a manager list people
- Then HR sees all four gaps until filled; the manager sees none
- Covers: listPeople, setWorkingTime, updateEmployment

### S67 (R44)

- Given HR notes that Dev asked for a bike lease
- When HR opens Dev's page and deletes the note
- Then HR sees it on Dev's page, and then it is gone
- Covers: addNote, removeNote, personOverview

### S131 (R44) - refused

- Given HR notes that Dev asked for a bike lease
- When Dev and Dev's manager look for it, and Dev tries to add a note
- Then neither reads it, and Dev is refused

### S68 (R45)

- Given Dev has an Openbase account
- When HR plans new working time for Dev, then Dev changes their phone number
- Then Dev is told once, about the working time
- Covers: setWorkingTime, savePersonalDetails

### S69 (R46)

- Given HR keeps a note about Dev
- When Dev, HR and Dev's manager ask for a copy of Dev's data
- Then Dev gets everything but the note, HR everything, the manager is refused
- Covers: personData, addNote

### S70 (R47)

- Given a hire was entered twice, starting in three weeks; another started yesterday
- When HR deletes both
- Then the first is gone, also from the directory; the second is refused
- Covers: removeHire

### S71 (R48)

- Given Full time 40 h is the default template and Sitz GmbH has its registered office
- When HR hires Dora on 15 January with six months probation and no template
- Then Dora gets 40 h and probation until 14 July; making another template the default clears the first
- Covers: hire, saveTemplate, saveLegalEntity

### S72 (R49)

- Given The admin added a forklift licence to people, a pay scale group to employments and a T-shirt size to personal details
- When HR enters B, E9 and L for Kai
- Then Kai’s page and the people list show them, a filter on licence B finds Kai, and a value outside the choices is refused
- Covers: personOverview, listPeople

### S73 (R49)

- Given Only HR reads the pay scale group
- When The colleague opens their own employment and fills in their T-shirt size
- Then The pay group stays hidden from them, the size is saved, and their forklift licence stays HR’s to change
- Covers: savePersonalDetails

### S74 (R50)

- Given Ole left years ago with a forklift licence, allergies (health) and a pay group
- When HR makes a copy of his data and then reduces him to the small record
- Then The copy has all three; after reducing none is left, and the allergies are gone from the history too
- Covers: personData, reducePerson

### S75 (R41)

- Given Mo’s HR team covers the München location; Hein works in Hamburg
- When Mo lists people, changes Mia in München, hires there and in Hamburg, and Mia moves to Hamburg
- Then Mo sees and changes Mia, hires in München only, never sees Hein, and loses Mia once she moved
- Covers: listPeople, hire, assign

### S76 (R51)

- Given Mo’s HR team covers Rechte GmbH without the exits and personal-details rights
- When Mo opens Rita, tries her personal details and records her exit
- Then Mo sees no private details and cannot record the exit or read its reason; once the team has both rights Mo reads both and takes the exit back
- Covers: personOverview, savePersonalDetails, endEmployment, takeBackExit

### S77 (R51)

- Given Dora was hired twice at Lösch GmbH by mistake; Mo’s HR team covers it without the deletion right
- When HR asks for deletion without personal details, Mo deletes Dora, then the team gets both rights
- Then The team without personal details is refused, Mo is refused at first and then deletes Dora
- Covers: saveHrTeam, removeHire

### S78 (R52) - refused

- Given Ada is hired with ADA.LOVELACE@EXAMPLE.COM and a London phone
- When HR hires someone else with the same address, enters a work phone without country code and adds her title and birth name
- Then Her address is kept in lower case, the second hire and the phone are refused, title and birth details are saved
- Covers: hire, updatePerson, savePersonalDetails

### S79 (R53)

- Given Tom works as a developer at the location
- When HR makes him acting team lead, working hybrid, until a date
- Then The employment shows the acting role now and the day after the end he is a developer at the location again
- Covers: assign

### S80 (R54)

- Given Alt GmbH is dissolved from today
- When HR hires into it from tomorrow and enters currencies
- Then The hire is refused, one before the day works, and currencies are kept as EUR and CHF; Euro is refused
- Covers: hire, saveLegalEntity, saveLocation

### S81 (R55)

- Given Finanzen (FIN) has Lea as lead, Dirk as deputy and Buchhaltung inside it
- When HR looks for the people of Finanzen
- Then Bea of Buchhaltung is found
- Covers: saveTeam, listPeople

### S82 (R56)

- Given Tara works five days of 8 hours in München
- When An app asks for her days from 21 to 27 December
- Then Christmas is a holiday with 0 hours, Sunday a day off, the working days 8 hours; more than a year is refused
- Covers: setWorkingTime, personDays

### S83 (R57)

- Given Ein and Zwei report to Bo
- When HR opens Bo’s and Ein’s pages and a member reads the organisation
- Then Bo’s page lists both reports, Ein’s names Zwei as peer, and the member gets the legal entities
- Covers: personOverview, orgData

### S84 (R57)

- Given Sven has a degree of disability of 60
- When HR and a member ask for the list of severely disabled people
- Then HR gets Sven with degree 60, the member is refused
- Covers: disabilityList

### S85 (R58)

- Given The colleague saved a table view “Remote”
- When Another person tries to change or delete it, the colleague tries to share it, and HR makes two views the default one after the other
- Then Only the colleague and HR change it, sharing is refused for the colleague, and only the second view stays the default
- Covers: saveView, deleteView

### S86 (R59)

- Given The Christmas party closes München on the first Friday of December, in 2026 and 2027
- When An app asks for Rega’s days in early December 2026
- Then Friday 4 December is a company day with no hours, Thursday a working day; the rule without month and weekday is refused
- Covers: saveCompanyDay, personDays

### S87 (R21)

- Given The Marienplatz office is at 48.1374, 11.5755
- When HR saves it and a member reads the organisation
- Then The member gets the coordinates; a latitude of 123 is refused
- Covers: saveLocation, orgData

### S88 (R61)

- Given Rhea’s manager is Bert; HR sets up “Prepare the extension” two days before a date
- When The daily run comes twice
- Then Bert and HR are told once; a reminder to nobody is refused; HR marks it done
- Covers: saveReminder, listReminders, deleteReminder

### S89 (R62)

- Given Bea’s birthday is in three days and she does not share it; an HR team covers her without the personal-details right
- When HR sets up a birthday reminder to HR and the manager, and the team one for her start
- Then HR is told of the birthday; the team sees the reminder it set up
- Covers: saveReminder, listReminders

### S132 (R62) - refused

- Given Bea’s birthday is in three days and she does not share it; an HR team covers her without the personal-details right
- When The team sets up a birthday reminder and looks for the one HR set up to HR and the manager
- Then The team is refused and does not see HR’s reminder; the manager is not told

### S90 (R61)

- Given Jo started three years ago today
- When An HR team tries a reminder for everyone, HR sets one on each work anniversary to the manager
- Then The team is refused; Jo’s manager hears of three years at the company
- Covers: saveReminder, listReminders

### S91 (R64)

- Given Ada and Bo work here, Cy starts in a month
- When HR moves all three into Platform from today, then only Ada and Bo
- Then The first is refused and changes nobody; the second gives both the team and the job title
- Covers: bulkAssign

### S92 (R64)

- Given Dee and Eli started on different days
- When HR gives both a cost centre and a 30-hour template from each start, and an HR team includes someone it does not cover
- Then Both have them from their own start; the team is refused and changes nobody
- Covers: bulkAssign, bulkWorkingTime

### S93 (R65)

- Given Gil works for two cost centres
- When HR splits 60 and 30, then 40 and 60, then gives one cost centre
- Then The first is refused; the second makes the 60 % one the cost centre; the third ends the split
- Covers: assign

### S94 (R66)

- Given The CFO reports to a board member HR took out of the chart; a controller position is open under the CFO
- When The chart is drawn by people and by teams
- Then The CFO shows under the CEO with the developer and the open position below; Finance counts its people
- Covers: orgChart

### S95 (R66)

- Given Bert is taken out of the chart and a Senior Developer position is open under him
- When A member reads the chart and tries to add a card or see another day
- Then They see the location, Bert marked hidden and the position; adding and the other day are refused
- Covers: orgChart, savePlaceholder, deletePlaceholder, updatePerson

### S96 (R67)

- Given Field Sales moves under Sales in ten days and Mo joins it in twenty
- When HR plans it, tries a change for today and a loop, cancels another plan and looks at today and day 25
- Then Today is unchanged, day 25 shows the new tree and Mo in it; today and the loop are refused; the daily run applies what is due and leaves a loop waiting
- Covers: planTeamChange, cancelTeamChange, orgChart

### S97 (R68)

- Given An early and late shift template: 40 hours, then 24
- When Sina is hired with it on Monday 3 March 2025
- Then Her working time is 32 hours a week; Wednesday the 5th has 8 hours, the 12th 4.8; a week of 30-hour days is refused
- Covers: saveTemplate, hire, personDays

### S98 (R69)

- Given Offices in Vienna and elsewhere in Europe
- When HR saves Vienna with the Austrian calendar without 8 December, and a German office with it
- Then Vienna has Austria’s holidays with 8 December off; the German one is refused; Christmas 2021 in England has its substitute days on 27 and 28 December; the regions of Great Britain are listed
- Covers: saveLocation, publicHolidays, holidayRegions

### S99 (R70)

- Given An HR team covers the department Werk for apprentices
- When An apprentice and a worker join its sub-team, the team tries to hire a worker there, HR makes a team inside
- Then The team sees the apprentice, not the worker; hiring the worker is refused; the new team is covered at once
- Covers: saveHrTeam, saveTeam, hire

### S100 (R71)

- Given An HR team with the personal-details right but neither notes nor export
- When It tries to write a note and export the disability list; then HR gives it both rights
- Then First refused and the note unseen; then it reads and writes notes and exports
- Covers: addNote, personOverview, disabilityList, listPeople

### S101 (R72)

- Given The member works at Nord; an HR team covers each member’s own location
- When Nele joins at Nord and Sven at Süd, the member tries to hire at Süd, then moves to Süd
- Then The member sees and changes Nele, not Sven, and may not hire at Süd; after the move they see Sven and no longer Nele
- Covers: saveHrTeam, assign, hire, updateEmployment

### S102 (R55)

- Given Lea, Cora and Dirk work here
- When HR makes them lead, co-lead and deputy lead of a team
- Then Every member reads all three in the organisation
- Covers: saveTeam, orgData

### S103 (R74)

- Given Quin has an org entry five days ago and one planned in ten days
- When HR enters the past day again, and the planned day again for org values and working time
- Then The past entry is corrected in place; the planned day is refused, also in a bulk change
- Covers: assign, bulkAssign, setWorkingTime

### S104 (R75)

- Given The Test App asks for people of the company
- When A member tries to grant it, HR names an app that is not in the workspace, then HR grants the Test App
- Then The member and the unknown app are refused; the person, employment and team HR makes next name the Test App
- Covers: saveReaderApps, readerApps, hire, saveTeam

### S105 (R76)

- Given Finance has the team Accounting inside it; Ada works in Accounting under Bo, who leads Finance with a dotted line to Cy; Dee has no account, Eli left and Fay’s account is no member
- When HR Core works out the workspace’s teams
- Then Finance holds Ada and Bo, Accounting holds Ada, Bo leads Finance, Ada reports to Bo only, and Dee, Eli and Fay appear nowhere
- Covers: sendTeamsToWorkspace

### S106 (R76)

- Given A department with a team inside it, led by the manager
- When A member tries to send the teams or read how they stand, then HR sends them
- Then The member is refused; HR sees what became of the write (applied in an Essential’s test workspace, not chosen where the OS does not count the app as one) with the teams and the lead among the people
- Covers: sendTeamsToWorkspace, workspaceTeams, saveTeam

### S107 (R76)

- Given The workspace lists a department HR Core sent, a retired one, one of its own named like an HR Core team, and one HR Core does not have
- When A member tries to take them over, and HR Core works out what to take over
- Then The member is refused; only the department HR Core does not have is taken over, once, by name
- Covers: importWorkspaceTeams, workspaceTeams

### S108 (R77)

- Given A workspace with people and no document yet
- When HR opens a person’s file and files a contract
- Then The system categories exist; the document keeps the SHA-256 of its bytes
- Covers: personnelFile, addDocument

### S109 (R78)

- Given A person, their manager and documents in a category the person sees, one only managers see and one only HR sees
- When Each reads, then HR shows the hidden category to the person and moves a document to the managers’ category
- Then Each reads exactly what the category allows, and the change applies at once
- Covers: personnelFile, saveDocumentCategory, updateDocument

### S110 (R79)

- Given Categories that let the person upload and one that does not
- When The person adds documents and deletes one of their own and one HR added
- Then Only the upload category takes theirs; they delete only their own
- Covers: addDocument, removeDocument

### S111 (R78)

- Given An HR team for one legal entity without the personal-details right, a manager, and a health category that would let managers see
- When The team reads a sick note and a letter, then gets the right
- Then The team reads the letter, and the sick note once it has the right
- Covers: addDocument, personnelFile

### S133 (R78) - refused

- Given An HR team for one legal entity without the personal-details right, a manager, and a health category that would let managers see
- When The manager and the team look for a sick note, and the team tries to file one
- Then Neither reads it, and the team is refused

### S112 (R80)

- Given A person and a document they see
- When HR files it asking to confirm reading, the person confirms, HR files another without telling them
- Then The person is told once; HR sees them waiting until they confirm; nobody else confirms; the second sends no notice
- Covers: addDocument, acknowledgeDocument, documentList

### S113 (R81)

- Given A category keeping documents one year from the document’s year, with an old, a kept and a new document
- When HR with the deletion right lists and deletes what is due
- Then Only the old one is due and deleted; the kept one is refused deletion
- Covers: documentsDue, deleteDueDocuments, removeDocument

### S114 (R82)

- Given A former person past the retention period with a plain, a longer-kept and a kept document, and one ten years gone with a kept document
- When HR reduces the first and tries to delete the second
- Then The plain document goes, the others stay; the deletion is refused until the document is no longer kept
- Covers: reducePerson, deletePerson

### S115 (R77)

- Given Categories in use, unused, a system one and a health one
- When A member and HR try to add, delete, archive and let managers see health data
- Then Only HR changes them; one in use and a system one are archived, not deleted; an archived one takes nothing new; health data never goes to managers
- Covers: saveDocumentCategory, deleteDocumentCategory, documentCategoryList

### S116 (R84)

- Given A person with documents they see and one only HR sees
- When The person and HR get a copy of the person’s data
- Then The person’s copy lists only what they see; HR’s lists more
- Covers: personData

### S117 (R83)

- Given Documents of two people in two categories
- When HR lists documents by category and by a word of the title
- Then Each list holds exactly the matching documents with the person’s name; a member who is not HR is refused
- Covers: documentList

### S118 (R85)

- Given Documents of a person in a category shown to them: one valid until in 60 days, one that expired yesterday, and one that expired yesterday but was renewed by a later document of the same category
- When The daily run goes twice, and HR lists the expiring documents
- Then The person is reminded once about the first two and not about the renewed one; the list holds the first two; a valid-until date before the document’s date is refused
- Covers: addDocument, documentList, documentCategoryList

### S119 (R85)

- Given A category that reminds 10 days ahead and a document in it valid until in 60 days
- When The daily run goes and HR changes the date to in 5 days
- Then First no reminder and not expiring; after the change it is listed as expiring
- Covers: saveDocumentCategory, updateDocument

### S120 (R86)

- Given A person adds a document to a category that lets them upload
- When HR lists the documents to review and accepts it
- Then It is listed to review until accepted; afterwards the person can no longer delete it, and a second review or the review of a document HR filed is refused
- Covers: addDocument, reviewDocument, personnelFile, removeDocument

### S121 (R86)

- Given A person adds a document HR does not accept
- When HR rejects it without a reason, then with one
- Then Without a reason it is refused; with one the document is deleted and the person is told, with the reason
- Covers: reviewDocument

### S122 (R87)

- Given A person hired with a monthly salary of 13 salaries a year
- When HR enters a raise, corrects it on the same day, plans another and cancels it
- Then The first entry ends the day before the raise, the correction replaces the raise, a second planned entry on one day is refused, a started entry cannot be cancelled
- Covers: setPay, removePay

### S123 (R87)

- Given A part-timer of 20 hours a week paid by the hour
- When HR reads their pay, then changes it to a yearly salary in another currency
- Then The year is the wage times 20 times 52; the yearly salary counts as it is and shows no change in percent; wrong amounts, dates and salaries a year are refused
- Covers: personPay, setPay

### S124 (R89)

- Given A person with pay, their manager, and an HR team without the pay right
- When The person reads their pay, then the HR team gets the pay right
- Then The person reads their own pay and its change in the timeline but cannot change it; with the right the HR team reads and changes it
- Covers: personPay, personOverview, saveHrTeam

### S134 (R89) - refused

- Given A person with pay, their manager, and an HR team without the pay right
- When The manager and the HR team read the pay and try to change it
- Then They read nothing and change nothing

### S125 (R90)

- Given A job ticket every month, an allowance every year, one that ended and a bonus
- When HR reads the pay, changes the ticket and removes the bonus
- Then Recurring ones running today add up for a year; a one-time payment with an end or a day outside the employment is refused
- Covers: savePayComponent, removePayComponent

### S126 (R91)

- Given A hire entered by mistake with base pay and a component
- When HR with the deletion right but without the pay right deletes the hire
- Then The pay is gone too
- Covers: removeHire

### S127 (R91)

- Given A former person with pay, past the retention period
- When HR reduces them to the small record
- Then Their base pay and components are deleted; the employment stays
- Covers: reducePerson

### S128 (R92)

- Given A legal entity whose people report to a manager, two levels deep
- When HR sets it to the line manager, then everyone above, then none
- Then First the line manager reads the pay of the level below only, then of both levels including entries added later, then of nobody; a manager never changes pay
- Covers: saveLegalEntity, personPay

### S138 (R94)

- Given A workspace without the Approvals app
- When A person proposes their working time, and HR plans an org change where the legal entity wants approval
- Then The person's proposal waits for HR, closed as not possible without Approvals; HR's change goes ahead
- Covers: proposeWorkingTime, assign

### S139 (R93)

- Given A person whose legal entity keeps the default
- When They propose fewer hours from next month, in German, and the manager approves
- Then Approvals is asked with the manager as the fallback step and German lines before and after; nothing changes until the approval, then the working time is written
- Covers: proposeWorkingTime, proposals.apply

### S140 (R94) - refused

- Given A proposal of working time that waits
- When The person proposes another, and then the manager rejects the first with a reason
- Then The second is refused while the first waits; after the rejection nothing changed and the reason stays
- Covers: proposeWorkingTime, proposals.decline

### S141 (R95)

- Given A legal entity that wants personal details approved
- When A person changes their city and degree of disability and agrees to show their birthday
- Then The birthday shows at once; the request carries only confidential lines and says the disability changed without its value; once approved both values are written
- Covers: savePersonalDetails, saveLegalEntity

### S142 (R93) - refused

- Given A person whose legal entity keeps the default
- When They change their work phone, then their work email, then HR sets contact to HR only and they change how they are called
- Then The phone changes at once; the work email and, once HR only, the name they are called by are refused
- Covers: updatePerson, saveLegalEntity

### S143 (R94)

- Given A proposal that waits
- When A colleague and then the person who proposed it withdraw it
- Then The colleague is refused; the person's withdrawal closes it with their note and withdraws the request in Approvals
- Covers: withdrawProposal, proposals.withdraw

### S144 (R95)

- Given A proposal of working time that waits
- When The person and HR read it
- Then Both read it, and the person finds it among their open proposals
- Covers: personProposals

### S145 (R96)

- Given A legal entity that wants org changes approved
- When HR plans a new job title, tries a bulk change, and Approvals approves the single one
- Then Nothing changes until the approval, the bulk change is refused, then the org entry is written
- Covers: assign, bulkAssign, saveLegalEntity

### S146 (R93) - refused

- Given Someone else's employment
- When A person without HR rights proposes working time or a work phone for it
- Then Both are refused; they cannot even see it
- Covers: proposeWorkingTime, updatePerson

### S147 (R95) - refused

- Given A proposal of working time that waits
- When A colleague reads it or the person's proposals
- Then They get neither
- Covers: personProposals

### S148 (R94) - refused

- Given A proposal of working time that waits
- When The person tries to apply, decline or fail it themself, and a colleague tries to withdraw it
- Then Every one is refused; only HR Core moves a proposal on the decision of Approvals
- Covers: proposals.apply, proposals.decline, proposals.fail, proposals.withdraw

### S149 (R94)

- Given A proposal of working time from a day ahead
- When HR plans another working time from that same day, and then the manager approves the proposal
- Then The proposal fails with the reason and HR's plan stays
- Covers: proposals.fail

### S150 (R98)

- Given A workspace without a signing app
- When HR opens the templates for a new hire
- Then HR Core says there is no signing app, and nothing can be sent
- Covers: signingTemplates

### S151 (R98)

- Given A German template with the hire's first name, start date, private city and a notice period
- When HR opens it for a hire
- Then HR Core fills the name, the start date written out in German and the city, and leaves the notice period to HR
- Covers: signingTemplates

### S152 (R98)

- Given A template that needs a notice period HR Core does not know
- When HR sends it without it, then with it and a signer per role
- Then The first is refused; the second reaches the signing app with HR Core's values, the added one and the signers, and its reference is the signing
- Covers: sendToSign

### S153 (R99)

- Given A request out for signing
- When It completes but its signed PDF does not reach HR Core
- Then The signing shows as completed for HR to file by hand, and nothing is filed
- Covers: sendToSign

### S154 (R99)

- Given A request out for signing
- When It ends without signature, with a reason
- Then HR reads that it ended and why, and nothing is filed
- Covers: personSignings

### S155 (R100) - refused

- Given A hire someone is not HR of
- When They open templates, send, withdraw HR's request or read it
- Then Each is refused or finds nothing; HR, who sent it, withdraws it
- Covers: signingTemplates, sendToSign, cancelSigning

### S156 (R100)

- Given A document HR sent to sign
- When HR reads it and the person's signings
- Then HR reads it, and it is the one signing of that person
- Covers: personSignings

### S157 (R98)

- Given A choice and a yes-or-no field the workspace added to people, filled for a person
- When HR lists the templates for the person
- Then The template's keys for those fields hold the option's label and Ja in German; the added field is listed among the keys by its name
- Covers: signingTemplates

### S158 (R98) - refused

- Given An employment field only role HR reads, and a person with a gender, in a legal entity an HR team covers without the personal-details right
- When The team member lists the templates and sends one
- Then Full HR sees both values; the team member sees neither, and the request carries neither
- Covers: signingTemplates, sendToSign

### S159 (R98)

- Given Two people, one with a work email, one with neither account nor work email
- When HR checks a template for both, then with a value for everyone; a colleague tries
- Then HR sees per person the filled values, the missing required key until it is given for everyone, and how each signs; the colleague is refused
- Covers: signingPlan

### S160 (R98)

- Given An HR team of one legal entity; two of its people, one without a way to sign, and one person of another entity
- When The team member sends one template to all three, with the person themself and a member as signers and a value for everyone
- Then One request goes out, with the person's own values over the shared ones and their work email; the other two are named as not sent with a reason and nothing is kept for them
- Covers: sendToSignMany

### S161 (R100)

- Given A Word template of the signing app and a person HR may send to
- When HR previews it with a value for everyone, a colleague tries, HR previews again and then sends it
- Then The signing app gets the person's own values over the shared ones and HR Core keeps the PDF only HR reads; the colleague is refused, the second preview replaces the first and sending deletes it
- Covers: previewSigning, sendToSign

### S162 (R100)

- Given A preview whose PDF the signing app is still making
- When HR asks again once it is made, and a colleague asks
- Then The preview turns ready with the copy; the colleague finds nothing
- Covers: previewSigning, refreshSigningPreview

### S163 (R100)

- Given A person due for deletion with a preview by full HR and one by an HR team
- When HR deletes the person
- Then Both previews are gone, also the one HR could not read
- Covers: previewSigning, deletePerson

### S170 (R96)

- Given An employment with a monthly salary
- When HR plans a new job title and team from a date with a raise, then a pay change alone
- Then Both the org entry and the base pay start on that date; the pay alone leaves the org entries as they are
- Covers: assign

### S171 (R96)

- Given A legal entity whose org changes need approval and an HR team there without the pay right
- When HR plans a job title with a raise
- Then One proposal waits that the HR team cannot read; approvers read the pay confidentially with the change in percent; approved, title and pay take effect from the date
- Covers: assign, proposals.apply

### S172 (R96) - refused

- Given An employment
- When HR without the pay right adds pay to an org change, or HR adds pay to a temporary change, pay details without an amount or a date before the start
- Then Each is refused and no pay is written; the org change without pay goes ahead
- Covers: assign

### S173 (R58)

- Given Saved views of the people list and of the documents
- When HR makes a documents view the default twice and tries to move one to the people list
- Then Only the latest documents view is the default, the people default stays, the move is refused, and nobody else changes someone's view
- Covers: saveView, deleteView

### S174 (R36)

- Given A person's working time proposal the manager approved
- When HR, the person and a colleague open the history
- Then HR reads who proposed it, who approved it and when, and the changed hours; the others are refused
- Covers: proposalHistory

### S175 (R32)

- Given A fixed-term hire with address, location, probation, working time, leave, pay, an allowance, private address and the legal entity's further terms
- When HR opens the statement
- Then Every item is there and nothing is missing; the document lists them in the order of the law, escapes the text and carries the further terms
- Covers: essentialTerms

### S176 (R32) - refused

- Given A hire with pay and a private address, and an HR team without the pay or personal-details right
- When The HR team opens the statement, and a colleague tries
- Then Pay and the address stay out and are named missing; the colleague is refused
- Covers: essentialTerms

### S180 (R92)

- Given A legal entity that lets the whole reporting line read pay, and a manager with two running employments, the newer one reporting elsewhere
- When The manager above the older employment reads the pay of someone below that manager
- Then They read it: the walk up follows every running employment, as the reporting line does
- Covers: personPay

### S190 (R33)

- Given A team of ten women and ten men, all reporting to one manager, next to two smaller teams
- When The daily run counts by gender; HR, the manager and a member who reads none of them look
- Then HR and the manager read women 10 and men 10, no one’s gender; the member reads no row and no personal details

### S191 (R33)

- Given A team of three women and one man, and a team of seven women
- When The daily run counts by gender
- Then Both rows show only the headcount: every count by gender is empty

### S192 (R33)

- Given A team of six women, seven men and one diverse person
- When The daily run counts by gender
- Then Diverse is hidden, and with it the women, so the headcount gives no count away; men show 7

### S193 (R33) - refused

- Given The minimum group size is 5
- When A member sets it, HR sets 2 or 51, then HR sets 3 and back to 5
- Then The member is refused, 2 and 51 are invalid, HR’s change counts again at once with the new minimum
- Covers: saveFigureSettings

### S194 (R33)

- Given A team of five women and five men with pay, in a legal entity that keeps pay from managers
- When HR and the manager read the figures
- Then HR reads the means, medians and the gap of 10.5 % in EUR; the manager reads the counts but no pay row

### S195 (R33)

- Given A team of five women, five men and one diverse person, all paid, in a legal entity whose managers read pay
- When The daily run counts
- Then The pay row in EUR holds no figures, since the diverse person’s pay would be given away; the manager reads that empty row

### S196 (R35)

- Given A person shares their birthday, then stops sharing
- When Another member reads the birthdays
- Then First the account and 04-09 without the year, then nothing
- Covers: savePersonalDetails

### S197 (R33)

- Given Three teams and the company, one team with two diverse people
- When HR Core decides which counts show
- Then No row and no gender across teams has exactly one hidden count that is not zero; whatever shows is a true count of at least the minimum

### S198 (R33)

- Given Five women and five men paid in EUR, then one diverse person paid too
- When HR Core works out pay by gender
- Then First the means 42,000 and 47,000 with a gap of 10.6 %; with the diverse person below the minimum, no pay figures

### S200 (R66)

- Given A chart with a CEO and someone else sharing the CEO's account, a hidden CFO with an account, a developer without one and an open position
- When The chart is drawn by people and by teams
- Then Only the CEO's account is asked for a picture; the developer and the position keep their marks and team cards ask for none
- Covers: orgChart

### S201 (R66)

- Given A colleague whose account is linked to their person, and Nora without an account
- When A member reads the chart
- Then The colleague's card names their account, so the canvas asks for that picture; Nora's names none and shows initials
- Covers: orgChart

### S202 (R76)

- Given Ada and Bo work at Acme in Platform, inside Engineering, Ada as an apprentice; Cy works at Beta; Dee at Acme has no account; Eli left; Fay’s account is no member
- When HR Core works out the groups “Acme”, “Engineering apprentices” and “Everyone”
- Then Acme holds Ada and Bo, Engineering apprentices holds Ada, Everyone holds Ada, Bo and Cy, and Dee, Eli and Fay appear nowhere
- Covers: sendGroupsToWorkspace

### S203 (R76)

- Given A legal entity of the company
- When A member tries to save, send or read the groups, then HR saves a group for the legal entity, tries a second one with the same name, sends the groups and deletes the group
- Then The member is refused; the second name is refused; HR sees what became of the write (applied in an Essential’s test workspace, not chosen where the OS does not count the app as one) and the group is gone
- Covers: saveWorkspaceGroup, sendGroupsToWorkspace, workspaceGroupKeeping, deleteWorkspaceGroup

### S204 (R65)

- Given Kim works for two cost centres
- When HR splits 40 and 60, plans a later change, then gives one cost centre
- Then The entry shares both as code=share with the 60 % first, the later entry carries the split over, the single cost centre clears it; a member reads none of it
- Covers: assign

### S205 (R65)

- Given A planned entry with a split, and an older entry split before its copy existed
- When HR cancels the planned entry, and the nightly run passes
- Then The planned entry and its shares are gone; the older entry gets its copy, an entry already right is left alone
- Covers: removeAssignment

### S206 (R75)

- Given HR lets an app read people, and HR Core’s upkeep has read the workspace with the app still granted
- When HR takes the app away before that upkeep writes the apps onto the records, also while other upkeep writes the same records, and while a team is added
- Then No person, employment or team names the app again; the upkeep still writes what else changed, and the revocation’s own upkeep takes the app away from every record
- Covers: saveReaderApps, saveTeam

### S207 (R12)

- Given HR hires Mia with a work email and no account, inviting her in German
- When Mia signs in with the invitation
- Then The hire answers invited; afterwards her person carries her account and no open invitation
- Covers: hire

### S208 (R12)

- Given Ola has a work email, Per none, Rut has left, Sam has an account
- When HR invites all four in Norwegian, then Ola again
- Then Ola is invited, Per without a work email, Rut gone and Sam with an account are left out; the second time Ola keeps the same invitation
- Covers: inviteAccounts

### S209 (R12)

- Given A person with a work email
- When A member who is not HR invites them, and HR asks for a language HR Core does not speak
- Then The member is refused, the language is refused, and nobody is invited
- Covers: inviteAccounts

### S210 (R2)

- Given One employment ending on 31 March and another on 30 June, and one without an end
- When HR Core works out when access ends, in winter and in summer time
- Then The last day is 30 June, none while one employment runs on, and access ends at midnight Berlin time of the day after
- Covers: endEmployment

### S211 (R2)

- Given Uma has no Openbase account
- When HR records her exit with the handover to the line manager, a member tries to set the delay, and HR sets 31 then 2 days
- Then Uma keeps no end of access and the exit stands; the member is refused, 31 days is refused, 2 days is saved
- Covers: endEmployment, saveAccessSettings

### S212 (R2)

- Given Vera, without a held end
- When A member and then HR confirm her end of access
- Then The member is refused; HR gets nothing to confirm
- Covers: confirmAccessEnds

### S213 (R12)

- Given A person with an account
- When HR asks for a new code valid for 3 days, a member asks too, and HR asks for 31 days
- Then HR gets a code that works for a while; the member is refused, and 31 days is refused
- Covers: issueActivationCode

### S214 (R12)

- Given Wil has a work email, a colleague an account, Xia neither
- When HR creates an account without mail for Wil and the colleague, a member for Xia, and HR asks a code for Xia
- Then Wil and the colleague are refused (invite, or already linked); the member is refused; Xia has no account to give a code to yet
- Covers: createAccountWithoutMail, issueActivationCode

### S215 (R12)

- Given Yan without an account, a colleague with one
- When HR signs their phones out, and a member tries
- Then No phone is signed in for either; the member is refused
- Covers: signOutPhones

### S216 (R71)

- Given A spreadsheet with German column names: Ada and Bo in a team nobody has yet, Bo reporting to Ada, Cy without a work email or personnel number, Dee with a start on 31 February
- When HR checks it, ticks the team and runs it
- Then The dry run writes nothing, lists the team and fails Cy and Dee with the reason; the run creates the team, Ada and Bo with Ada as his manager, and keeps a report
- Covers: importStart, importCheck, importRun, importStatus

### S217 (R71)

- Given Eve imported with her work email, Finn with only a personnel number and legal entity
- When HR imports a second file naming both, once leaving existing people and once updating them, with Eve twice
- Then Leaving skips both; updating changes Eve’s name and corrects her job title in today’s org entry, leaves Finn as he is, and fails the second Eve row as the same as the first
- Covers: importCheck, importRun

### S218 (R71)

- Given Gil and Hal imported with starts long past, Hal renamed by HR since
- When HR undoes the import
- Then Gil is gone, Hal stays as changed, the run is undone and cannot be undone twice; removing Hal as a hire entered by mistake stays refused
- Covers: importUndo, importStatus

### S219 (R71) - refused

- Given An HR team covering one legal entity, first without the import right
- When A member of it imports, then gets the right and imports people of its own entity, of another one, of an unknown one and with a new team
- Then Without the right the import is refused; with it only the person of its own entity is created, the others fail with the reason, teams stay HR’s of the whole company, and a colleague cannot read the run
- Covers: importDescribe, importStart, importCheck, importRun, importStatus, saveHrTeam

### S220 (R71)

- Given A file of a team and the department it belongs to, listed after it, and a file of a location of a legal entity
- When HR imports both, then a second file with the location’s new city
- Then The department is created first and the team inside it; the location carries address, legal entity and holiday calendar; the second file updates the city
- Covers: importCheck, importRun

### S221 (R71)

- Given An Excel workbook of 60 people with their starts as dates
- When HR starts the run, stops it right away and continues it
- Then It halts at the end of a step with only that step’s people written, then runs on in steps of at most 50 rows, fewer when a step’s minute runs out first, every person gets the start the workbook shows, a hire row finishes well inside a step’s time, and an undo takes the 60 people out again in steps
- Covers: importStart, importRun, importStop, importContinue, importUndo

### S222 (R71)

- Given Ina hired 400 days ago, two teams
- When HR imports her org history valid since her start, 200 and 30 days ago and a day before her start, then undoes it
- Then The entry of her start is corrected, two entries are added and today’s values follow the latest; the day before her start fails; the undo removes the two added entries and today’s values go back
- Covers: importCheck, importRun, importUndo, assign

### S223 (R71) - refused

- Given Jo of a legal entity an HR team covers with the import right but not the pay right
- When The HR team imports Jo’s working time valid since two dates and a row without hours, then pay valid since two dates; HR imports the same pay
- Then The working time is added and the row without hours fails; the HR team’s pay rows fail for the pay right; HR’s pay becomes two entries with amount, interval and reason
- Covers: importCheck, importRun, setWorkingTime, setPay

### S224 (R71) - refused

- Given Kim’s personnel file, a health category, two files uploaded with a list naming a third that is missing
- When An HR team without the personal-details right checks the list, then HR imports it and undoes it
- Then The HR team’s health row fails; HR files the contract under the system category by its German name and the certificate titled by its file name, nobody is told, the missing file fails; the undo removes both
- Covers: importStart, importCheck, importRun, importUndo, addDocument

### S225 (R71)

- Given A shoe size the workspace added to people and a grade with options added to employments
- When HR imports someone with both, then a second file with a new shoe size
- Then The import offers both as columns with their German labels, the person and employment carry them, and the second file updates the shoe size
- Covers: importDescribe, importRun

### S226 (R12)

- Given Zoe has an account without a mail address, a colleague has a work email, Ada has no account
- When HR gives Zoe a mail address, gives Zoe the colleague's address, a member tries, and HR tries for Ada
- Then Zoe's code is sent and the address is her work email; the colleague's address is refused; the member is refused; Ada has no account to give an address to yet
- Covers: addMailAddress

### S227 (R56)

- Given Ola works Monday to Friday 8 hours in Warszawa
- When An app asks working-time@1 for her days in December 2026
- Then 21 working days and 168 hours come back as the contract describes them; 24, 25 and 26 December are holidays, the Saturday one with no scheduled hours
- Covers: personDays, setWorkingTime

### S228 (R37)

- Given Jan works five days a week for a Polish legal entity
- When HR opens his working time
- Then the statutory leave part is not shown: it is Germany's minimum, shown only for German legal entities
- Covers: personOverview, setWorkingTime

### S233 (R56)

- Given Ana works five days of 8 hours, and HR has let no app read people
- When An app acting as itself asks for her planned hours and her days, then HR lets it read people
- Then before the grant both are refused; after it the app gets her seven days and 8 hours on Tuesday
- Covers: personDays, plannedHours

### S229 (R37)

- Given Kasia's proofs credit seven years and three months before her start
- When HR enters the day her leave seniority counts from, then clears it
- Then HR and Kasia read the day; once cleared it is empty; only Poland asks for it
- Covers: updateEmployment

### S230 (R37) - refused

- Given Ewa works for a Polish legal entity under a manager, with her leave seniority entered
- When Her manager opens her employment, a member tries to set the day, and HR sets it after the start or moves the start before it
- Then the manager sees it hidden, the member is refused, and both dates are refused
- Covers: updateEmployment

### S231 (R11)

- Given Zofia works for a Polish legal entity
- When HR enters her PESEL with spaces and a dash, opens her details, then clears it
- Then it is kept as eleven digits of type PESEL, HR reads it, and clearing removes value and type
- Covers: savePersonalDetails, personOverview

### S232 (R11) - refused

- Given Greta works for a German legal entity, Piotr for a Polish one
- When HR enters a PESEL for Greta, a PESEL with a wrong check digit for Piotr, and a member reads or changes Piotr's details
- Then each is refused; Greta's page has no identifier field; the member sees nothing and Piotr's PESEL stays
- Covers: savePersonalDetails

### S234 (R56)

- Given Ana, born on 15 June 2009, works for a legal entity, and HR lets an app read people
- When The app, acting as itself, asks for her age bands in 2026
- Then it gets under 17 until 14 June and under 18 from 15 June, and no date of birth
- Covers: ageBands

### S235 (R56) - refused

- Given Ana's employment does not list an app among those that read people
- When The app, acting as itself, asks for her age bands
- Then it is refused
- Covers: ageBands

### S236 (R56) - refused

- Given Mia works under a manager; HR has not entered her date of birth yet
- When HR asks for her age bands, enters the date of birth and asks again, her manager asks, and HR asks for more than a year
- Then HR gets no bands, then under 16 and under 17 split at her birthday; the manager and the long range are refused
- Covers: ageBands, savePersonalDetails

### S237 (R7)

- Given A Polish and a German legal entity each employ someone; 26 December 2026 is a Saturday
- When The daily run goes twice in the two months before a Polish public holiday on a Saturday
- Then HR is told once per such holiday for the Polish legal entity, naming the holiday, its date and the day off owed; the German one gets nothing
- Covers: saveLegalEntity, publicHolidays

### S238 (R56)

- Given Ola, born on 29 February 2008, works for a Polish legal entity
- When HR asks for her age bands in 2026, a year without 29 February
- Then she is under 18 until 27 February and 18 from 28 February, as Polish law counts it
- Covers: ageBands

### S239 (R56)

- Given Lena, born on 29 February 2008, works for a German legal entity, Tom, born the same day, for one without a country
- When HR asks for their age bands in 2026
- Then both are under 18 until 28 February and 18 from 1 March, as German law counts it
- Covers: ageBands

### S241 (R101)

- Given An app of the workspace asks for pay, and a person has base pay and a pay component
- When HR lets the app read people, then names it among the apps that read pay, then takes it away again
- Then The app reads no pay while it only reads people; once named it reads the base pay and the component, new pay included; once taken away it reads none
- Covers: savePayApps, readerApps, setPay, savePayComponent

### S242 (R101) - refused

- Given An app of the workspace and a member who is not HR
- When The member names the app among the apps that read pay, and HR names an app that is not in the workspace
- Then Both are refused and no pay record names an app
- Covers: savePayApps

### S243 (R101)

- Given A round of upkeep read the apps that read pay before HR took an app away
- When The round writes the readers onto the pay records after the change
- Then It writes the other readers but never the app HR took away

### S240 (R90)

- Given An allowance paid every quarter and a bonus paid every half year, both running today
- When HR reads the pay, then turns the quarterly one into a one-time payment
- Then They add four and two payments to the year; a recurrence other than monthly, quarterly, half-yearly, yearly or once is refused; pay-component@1 carries the same recurrences
- Covers: savePayComponent, personPay

### S244 (R102)

- Given A person in Poland with a PESEL, a private address and a disability with equal status
- When HR with the personal-details right reads them as personal-details@1 shares them
- Then HR reads every field, the equal status as yes; every field is sensitive, the disability as health data, the readers are only the person and HR, and reads are logged
- Covers: savePersonalDetails

### S245 (R102) - refused

- Given The same person and an HR team covering them without the personal-details right
- When The team member reads the personal details
- Then They read nothing

### S246 (R102)

- Given A person with a date of birth and a city but no street or nationality
- When HR asks which of date of birth, city, street and nationality are missing, and asks about the disability
- Then The answer names street and nationality, no value; asking about the disability is refused
- Covers: missingPersonalDetails

### S247 (R102)

- Given A person born on 15 June 2000 and one without a date of birth
- When HR asks whether they reach 26 in June 2026, in July 2026 and from January to May 2026, and with a range that is not whole months
- Then June: not reached at its start, reached within; July: reached; January to May: neither; without a date of birth both unknown; the partial range is refused
- Covers: reachesAge

### S248 (R102) - refused

- Given The same person, their manager and an app HR has not let read people
- When The manager and the app ask both questions, then HR lets the app read people
- Then Both are refused until HR lets the app read people; then the app gets the same answers, never the date of birth

### S249 (R103)

- Given Another app holds a payslip and a first-aid certificate for a person
- When HR files the payslip under payroll, and the person files the certificate under qualification and tries a contract
- Then Both are in the file as filed by an app, with the SHA-256 of their bytes; the person sees the payslip, HR is asked to review the certificate, and the contract is refused
- Covers: fileFromApp

### S250 (R103) - refused

- Given A person, their manager, a colleague and an app acting as itself
- When Each tries to file a document into the person’s file, and HR names a category that does not exist
- Then All are refused and the file stays empty

### S258 (R43)

- Given A new person, one HR invited and one whose account is linked
- When HR lists the people
- Then They show as not invited, invited and joined
- Covers: listPeople, inviteAccounts

### S256 (R102)

- Given A person with a permit valid until the end of 2026 and a disability of 40 with equal status, and a German legal entity
- When HR sets the entity’s sector and works council flags and asks the permit and disability facts on days before and after their ends
- Then The flags are kept and shared; the facts answer yes or no on each day, never the kind, the end or the degree
- Covers: workPermitOn, severeDisabilityOn, saveLegalEntity

### S257 (R102) - refused

- Given The same person, their manager and an app HR lets read people
- When The manager asks both facts and the app asks the disability
- Then They are refused; the app gets only the permit fact

### S255 (R104)

- Given A future employee with a work and a private email, and an app HR has not let read people yet
- When HR reads the private email, a member and the app ask for it, the app and a member try to invite the person, HR invites them and someone without a work email
- Then HR gets the private email and sends the invite; the member and the app get nothing and invite nobody; without a work email nothing is sent
- Covers: inviteFromApp, privateEmailOf

### S254 (R89)

- Given A person with base pay, two payslips and a contract in their file
- When The person and HR open the pay page
- Then It lists the payslips newest first, not the contract, and leads to the personnel file
- Covers: personPay

### S251 (R102)

- Given A person whose name carries a prefix and a suffix
- When HR saves von and Freiin with spaces around, a prefix longer than 20 characters, then clears the prefix
- Then Both are kept trimmed and shared through personal-details@1; the long one is refused; the cleared prefix is empty
- Covers: savePersonalDetails

### S252 (R90)

- Given A person with a monthly salary of 4,000 and a holiday allowance of 50 % paid yearly
- When HR raises the salary to 4,400, gives both an amount and a percent, a percent with three decimals, then turns the allowance into a fixed 2,100
- Then The allowance is 2,000, then 2,200; both refusals hold; a percent without base pay is refused; the fixed amount drops the percent
- Covers: savePayComponent, setPay

### S253 (R90)

- Given A person with base pay and a list of a job ticket, a holiday allowance of 50 %, a bonus and a row with both an amount and a percent
- When HR imports the list, imports the job ticket again with a new amount, then undoes the first import
- Then Three components are created (the allowance 2,000), the row with both is refused, the second list changes the ticket, and the undo takes back the two nobody changed since
- Covers: importStart, importRun, importUndo

### S261 (R77)

- Given A person employed in Poland and one in Germany
- When HR files a contract, a contract in part A, a payslip, another app files a reference, HR takes it out of the parts and files into a category of its own with part D
- Then The Polish file shows parts: B, A, none, C, none and D; the German file has no parts
- Covers: addDocument, fileFromApp, updateDocument, saveDocumentCategory, personnelFile

### S262 (R23)

- Given A person employed in Poland and one in Germany
- When HR records a dismissal, then one without notice with its own basis, takes it back, records a retirement, and records a German dismissal
- Then The first proposes notice by the employer under art. 30 § 1 pkt 2 KP, the second keeps HR’s choice, the take-back clears both, retirement leaves the mode to HR, and the German exit has none
- Covers: endEmployment, takeBackExit

### S263 (R27)

- Given A person in Poland with a trial contract, then a fixed-term one extended once
- When HR asks the fixed-term facts of both employments and a manager tries
- Then Two contracts and 401 days, the trial not counted; the kind of each contract; the manager gets nothing
- Covers: fixedTermsFor, updateEmployment

### S264 (R39)

- Given Two people who left a Polish legal entity about twelve years ago, one of them with ZUS OSW and RIA filed
- When HR looks at the retention and tries to reduce and delete the first
- Then The first is kept until 50 years after the exit and is neither reduced nor deleted; the second is due ten years after the exit year, from 1 February, once the collection month has passed
- Covers: retentionOverview, reducePerson, deletePerson, updateEmployment

### S265 (R104)

- Given A future employee whom Onboarding invited as a guest at the private email
- When HR notes the guest through the app, names a member instead, and an app and a member try
- Then The list shows guest; a member is no guest, and the app and the member are refused
- Covers: guestInvitedFor, listPeople

### S266 (R12)

- Given A person in a legal entity an HR team covers
- When A member of that HR team links an Openbase account on the person’s page and later clears it
- Then The account is saved and cleared; the directory and who reads the employment follow each time
- Covers: updatePerson

### S267 (R39)

- Given A former person past the retention period, and another app that follows employee@1 reduced and erased
- When HR reduces the person to the small record and later deletes them for good
- Then The person is reduced; deleted, everything goes but the name, which the next daily run deletes; the app hears reduced and then erased, each naming the person and carrying no field
- Covers: reducePerson, deletePerson, listPeople, employees.reduce, employees.erase

### S268 (R51) - refused

- Given A former person past both retention periods
- When Someone who is not HR with the deletion right tries to reduce or delete them
- Then Both are refused and the person stays former
- Covers: reducePerson, deletePerson, employees.reduce, employees.erase

### S269 (R106)

- Given A job title with food work and two check-ups, one left open, and a legal entity with monitoring and two postings
- When HR saves them, and an app HR lets read people asks the job facts of employments with each title, a title in other case and a title not in the list
- Then The app gets the flag and the check-ups for the listed titles in any case, open values for the open and the unlisted one; the entity's facts are kept and shared through legal-entity@1
- Covers: jobFactsFor, saveJobTitle, saveLegalEntity

### S270 (R106) - refused

- Given The same job title and legal entity, a member and an app HR does not let read people
- When HR saves 21 check-ups and a link that is not https, the member saves a job title, and the app asks the job facts
- Then All are refused

### S271 (R32)

- Given A Polish legal entity with further terms, a person employed there before for two and a half years and again from a later day part time, and a trial contract of three months
- When HR reads the statement of terms of each employment and writes the document in Polish
- Then It follows art. 29 § 3 KP: the norm of 8 and 40 hours, the part of full time, pay at least monthly, leave, a notice period of one month rising to three months on the day three years of service are reached, and two weeks for the trial contract; start, place and probation are left to the contract
- Covers: essentialTerms

### S259 (R105)

- Given A future employee with a work email who is a guest, named by the app that invited them or found by their private email
- When HR turns them into an employee and asks for the code
- Then The guest becomes a member under the same account, HR sees the code once, and HR Core links the account
- Covers: turnIntoEmployee

### S260 (R105) - refused

- Given The same person before and after, a member and an app
- When HR tries without a private email and again once the account is linked, the member and the app try
- Then All are refused

### S272 (R27)

- Given Notices received on different weekdays and days of the month at a Polish legal entity, one shortly before six months of employment, one under a trial contract
- When HR records the exit
- Then the earliest end shown follows art. 30 § 2¹, 34 and 36 KP: two weeks end on a Saturday, a month on a month’s last day, three working days count Monday to Friday, and the month applies when six months are reached during the two weeks
- Covers: endEmployment

### S273 (R83)

- Given A former employee of a Polish legal entity asks for parts B and C of their file, later their son for the whole file; someone at a German legal entity too
- When HR records the requests, marks one given and lists them
- Then Each is due 30 days after it came in; HR hears a week before and once it is late, nothing once given; giving needs how and a day after the request; the German file takes none
- Covers: saveCopyRequest, copyRequestList

### S274 (R83) - refused

- Given A copy request for a Polish file
- When A member, the person and a colleague try to read or record one
- Then All are refused and read nothing
- Covers: saveCopyRequest, copyRequestList

### S275 (R77)

- Given A Polish file with an employment contract and a letter about remote work in part B, the person’s PESEL, later none
- When HR sets the letter’s kind, moves it to part C and exports the file and part C, once with a passport instead
- Then The contract is Bb by default; the export names the letter until it has a kind and refuses one of another part; each document comes with XML metadata of the ministry’s specification (namespace, PESEL or the identity document, id, date, kind); a German file is not exported this way
- Covers: dokExport, updateDocument, addDocument

### S276 (R77) - refused

- Given A Polish file
- When A member, the person and a colleague try to export it
- Then All are refused
- Covers: dokExport

### S277 (R106)

- Given Employments at a Polish legal entity begun in 2010 (ended in March 2026) and in 2020, one at a German one, and an app HR does or does not let read people
- When The app and HR ask how long each employment’s documentation is kept, before and after HR marks ZUS OSW and RIA filed
- Then 50 years from the exit until it is marked, then 10 from the end of the exit year, with the first day after the collection month as the first day it may go once ended; null outside Poland; the app gets an answer only once HR lets it read people
- Covers: polishRetentionFor

### S278 (R101)

- Given Someone at a Polish legal entity with a moderate degree recognised on 1 June 2025, someone at a German one with a degree of 30 and equal status, later 50, and an app
- When HR and the app ask whether they are owed extra leave on 1 July 2026, the app before and after HR names it for facts from health data
- Then Poland yes from 1 June 2026, Germany no with equal status alone and yes from the recognition at 50; never the degree or class; the app gets an answer only once HR lets it read people and names it
- Covers: extraLeaveFor, saveHealthApps, savePersonalDetails

### S279 (R101) - refused

- Given Someone at a Polish legal entity
- When A member, the person, a colleague and a manager ask about extra leave, and a member names an app
- Then All are refused
- Covers: extraLeaveFor, saveHealthApps

### S280 (R32)

- Given Someone at a German legal entity under TV-L since 100 days, someone employed since 2020 and since 2023, someone in Poland and in Norway
- When HR changes pay, working time with leave, the job title and the contract end, raises pay by the pay scale and corrects it, and records requests
- Then One statement owed gathers the changes still ahead, due on the earliest day they take effect, while a raise and an allowance entered after their day each stay owed from their own day, overdue, and a new name of a component asks for none; the pay scale, the correction, the first day and Norway ask for none; a request is due in seven days, the rest in a month, only for the German employment begun before August 2022
- Covers: termChangeList, recordStatementRequest, markStatementGiven, setPay, setWorkingTime, assign, updateEmployment, savePayComponent

### S281 (R32) - refused

- Given Someone at a German legal entity
- When A member, the person, a colleague and a manager read, record or close the statements owed
- Then All are refused
- Covers: termChangeList, recordStatementRequest, markStatementGiven

### S282 (R57)

- Given German legal entities with 23 and 19 employments running in 2026, some begun in November or ended in 2025, and a Polish one with 30
- When The days from February to April 2027 pass, and HR exports the list in March and in April
- Then HR hears from 1 March until 31 March 2027 about the German entity with 20 or more for 2026 only, never before the dated rule applies; the list covers 2026 until 31 March and 2027 from April
- Covers: disabilityList

### S283 (R81)

- Given A former employee of a Polish legal entity whose file is due for deletion, and someone at a German one
- When HR records proceedings, their end 13 months ago, and telling the person 40 days ago
- Then While they run, after they ended and until the person was told, the file is neither reduced nor deleted; after that it is due again; the destruction window closes 12 months after it opened; a German file takes no hold
- Covers: saveFileHold, fileHoldList, deletePerson, reducePerson, retentionOverview

### S284 (R81) - refused

- Given A Polish file
- When A member, the person and a colleague read or record proceedings
- Then All are refused
- Covers: fileHoldList, saveFileHold

### S285 (R32)

- Given Someone at a German legal entity since 2015 with a raise, an allowance and a working-time change entered after their day, and a change still ahead
- When HR records one of them as given outside Openbase on a day, then everything up to a date for the employment, and another statement as given in Openbase
- Then Each is no longer owed or reminded; those given outside Openbase say so, apart from the one given in Openbase, and each keeps who marked it and when; the change after the date stays owed, and only HR of the person may mark them
- Covers: markStatementGivenOutside, markStatementsGivenOutside, markStatementGiven, termChangeList

### S286 (R39)

- Given Two people who left in 2026, past the retention period in 2030, and a third with a kept document
- When the daily run passes their due day, every Monday after, and HR then lets HR Core take the steps
- Then HR hears once on the due day and every Monday while the steps wait, and nothing goes; only once HR switched it on are they reduced, 30 days after HR first heard, later deleted, and HR hears that the kept document stopped the deletion
- Covers: saveRetentionSettings, retentionOverview

### S287 (R75)

- Given HR lets the Test App read people, and a member without the HR role is in the HR team of a Polish legal entity
- When The member hires someone into that legal entity, then HR takes the app away and the member hires again
- Then The first person and employment name the Test App as they are written, before HR Core's upkeep runs; the second name none
- Covers: hire, saveReaderApps

### S292 (R43)

- Given A workspace whose HR has not finished setting up HR Core
- When HR marks the setup done, and later shows the checklist again
- Then The setup records when; showing it again clears that
- Covers: finishSetup

### S293 (R43)

- Given A workspace whose HR has not finished setting up HR Core
- When A member, an employee or a manager marks the setup done
- Then It is refused: only HR of the workspace marks it, and only HR reads it
- Covers: finishSetup

### S314 (R39)

- Given An employment at a Polish legal entity begun in 2012 that ended in April 2026
- When HR enters 15 March 2028 as the day the ZUS RIA report was filed, then unmarks the reports
- Then The file may go from 1 February 2039, ten years after the end of 2028; unmarked, 50 years from the exit and the collection month, from 31 May 2076
- Covers: updateEmployment, polishRetentionFor

### S315 (R36)

- Given A manager in the workspace and a new hire who reports to them
- When The hire’s own follow-up has run, and then the refresh at the end of its slot
- Then The manager does not read the new employment until the refresh ran, then does; the HR team covering the legal entity reaches it
- Covers: hire

### S316 (R36)

- Given A manager and an HR team covering a legal entity
- When HR makes more hires at once than a page, as an import does, and the refresh runs
- Then Every new person has the manager in their reporting line, every new employment is read by the manager and reached by the HR team, and each is in the directory
- Covers: hire

## Shared data

- Holds **employee@1** in employees, for IT, onboarding, accounts and news apps that react to people joining and leaving, and erase their copies when a person is reduced or erased; Payroll data for names and the title
- Holds **employment@1** in employments, for Payroll preparation, Leave and Time (dates, the day leave seniority counts from, age bands), benefits, HR Analytics (hires, exits and their type) and Applicant management, which hires through it
- Holds **legal-entity@1** in legalEntities, for Payroll preparation and Analytics, per company of the group
- Holds **team@1** in teams, for Analytics, Approvals and org charts
- Holds **location@1** in locations, for Leave, Time tracking and Shift planning, for the public holidays of a place
- Holds **working-time@1** in workingTimes, for Leave, Time tracking, Shift planning and Analytics (FTE, past months included)
- Holds **org-assignment@1** in orgAssignments, for HR Analytics: who was in which team, location and job on a past day, what changed in a timeframe, and figures by cost centre share
- Holds **compensation@1** in payEntries, for HR Analytics (pay figures and pay changes), later Payroll preparation and Compensation planning
- Holds **personal-details@1** in personalDetails, for Payroll data: birth name, birth data, gender, nationality, national identifier, private address and disability for registrations and exports, read only as the person or HR with the personal-details right
- Holds **pay-component@1** in payComponents, for Payroll data: allowances, benefits in kind, company cars, bonuses and one-time payments of a month, with the base pay of compensation@1
- Holds **birthday@1** in birthdays, for HR Analytics (upcoming birthdays), later intranet and team apps: day and month of the people who agreed, never the year
- Holds **gender-figures@1** in genderFigures, for HR Analytics: headcount by gender and the gender pay gap (EU pay transparency), as counts per group above the minimum, never a person’s gender
