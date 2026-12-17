# HR Core

The people of a company and the base of the HR suite ([ADR 0007](../../docs/adr/0007-hr-core-contracts.md)):
persons, their employments with legal entities, dated org changes, teams,
locations with their public holidays, working time and personal details.
Add-on apps (HR Leave, Time tracking, Payroll preparation, Analytics, …) read
these through shared contracts instead of copying them.

HR Core is an official OpenBase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios.

## Contracts it defines and holds

| Contract | Collection | What |
|---|---|---|
| `employee@1` | `employees` | The person: legal name, called name, academic title, Openbase account, work email. `accountGuest`: the guest the person is before the start (named through `guestInvited`), read like `account`; cleared once the account is linked, so apps match a person by `account ?? accountGuest`. States joining → active → departing → former, derived from the employments, then reduced once HR reduces a former person to the small record, and erased once HR deletes them for good or removes a hire entered by mistake: everything else goes at once, the record keeps only the name until the next daily run deletes it, so apps can still read whom the event names (the platform passes a contract event only for a record the app may read). Events `reduced` and `erased` name the person and carry no field: apps that keep copies erase theirs; a rehire makes a former person joining again. Action `file`: another app files a document into the person's file (a file grant, a system category, title, date), as the person running it, with the rights of filing in HR Core; HR Core keeps a copy and its SHA-256. Action `invite`: HR of the person invites the account from another app (HR Onboarding's welcome step), in an action they run; never an app as itself. Action `privateEmail`: the private email for a guest invite before the start, only to HR with the personal-details right. Action `guestInvited`: the app that invited the person as a guest before the start (HR Onboarding) names that guest, as HR of the person; the account status reads guest until the person has an account. |
| `employment@1` | `employments` | One working relationship with one legal entity; the values of the org entry valid today, and the exit type (sensitive: only HR with the exits right reads it). `executive`: in Germany, the person is an executive under § 5(3) BetrVG, whom the works council does not represent; HR sets it on the person page, with an explanation of who counts as one, and only the person and their HR read it. States hired → active → leaving → left (final), from the start and exit dates. Action `hire`; without a legal entity it takes the one running the location, else the default one. Action `payManagers(employments)`: for up to 100 employments the caller reads, the accounts of the managers who read each one's pay as its legal entity's `payForManagers` says (none, line, chain; nobody once it ended), so another app's pay documents (Compensation's reward letters) reach exactly them. Action `ageBands(employment, from, to)`: age bands (under 15, 16, 17, 18 or none), never the date of birth (a band boundary still shows a young worker's birthday); a birthday on 29 February counts as 28 February for a Polish legal entity, 1 March otherwise; apps call it as themselves for employments HR lets them read. Actions `workPermit(employment, on)` (needed, valid that day; apps as themselves too) and `severeDisability(employment, on)` (yes or no, only HR with the personal-details right), never the values behind them. `noticeReceivedOn`, the day the notice was received (read like the exit type). For Poland: `exitMode` and `exitLegalBasis` (read like the exit type), `contractKind` (indefinite, fixed-term, trial) and `fixedTerms(employment)` (fixed-term contracts with the same legal entity as art. 25¹ KP counts them, and their days). Action `jobFacts(employment)`: from the job title list, whether the job is food work (§ 42 IfSG, the Polish sanitary-epidemiological certificate) and its occupational check-ups (ArbMedVV), never anything about the person; `foodWork` null and `checkupsSet` false when the title is not in the list or HR left the value open, so the pack leaves the step to HR; apps as themselves too. `leaveSeniorityFrom`: the day leave seniority counts from, entered by HR from proofs (Poland, PQ3); read by the person, HR and reader apps such as HR Leave, not by managers. `job`: the job of the catalog the job title names (`job@1`), from the org entry valid today. `polishRetention`: how long a Polish employment's documentation is kept (10 or 50 years, PL32) and, once it ended, the first day it may go (1 February after the period and the collection month, art. 94⁷ KP); null outside Poland; for HR Leave, HR Time and HR Payroll data's own records, apps as themselves too. `extraLeave`: whether the person is owed extra leave for a disability on a day, and from when (Germany a degree of 50 or more, not equal status alone; Poland moderate or severe, one year after recognition), never the degree or class; apps as themselves only once HR also names them under "Apps that ask facts from health data". |
| `legal-entity@1` | `legalEntities` | The companies of the group; a default one is created with the first person. `undeclaredWorkSector` (a German § 2a SchwarzArbG sector) and `worksCouncil` for the packs of HR Onboarding and HR Offboarding; `monitoring` and `monitoringTerms` (Polish monitoring or sobriety checks, art. 22² ff. KP, and what new hires are told) and `postings` (the German statutory postings that apply: `agg`, `arbzg`, `muschg`, `jarbschg`) with `postingsUrl` (https only) for HR Onboarding's. Not set: HR decides. `collectiveBinding` (none, bound, applying) and `collectiveAgreement` (its name). Once HR enters works councils, `worksCouncil` is true exactly while one is in effect, kept by HR Core. |
| `team@1` | `teams` | Nested teams with lead and cost centre. |
| `location@1` | `locations` | Address (street, postal code, city, country), the legal entity running it (`legal-entity@1`, none for a shared office), public holiday calendar of the OS (`DE`, `DE-BY`, `GB-SCT`, …) and time zone; `establishment`, the establishment it belongs to (`establishment@1`). Like `legal-entity@1`, apps HR lets read people read it as themselves. |
| `establishment@1` | `establishments` | An establishment (Betrieb) of a legal entity, dated: a group of its locations (`location@1.establishment`, one at a time). A legal entity without establishments counts as one, and locations in none count as the rest. Labour law counts by it (BetrVG, the 200-person test of § 12 EntgTranspG). Read like `location@1`. |
| `works-council@1` | `worksCouncils` | A works council (Poland: rada pracowników) of an establishment, or of the legal entity when `establishment` is empty, with its term (`validFrom`, `validTo`) and `members` (accounts of people employed by the legal entity; one whose employment ends drops out that day). Every member reads who sits on it and nothing else about them; HR keeps it under Settings → Establishments and works councils. |
| `working-time@1` | `workingTimes` | Dated working time per employment: hours per weekday (`hoursMon` … `hoursSun`), kind, weekly hours, leave days. Actions `plannedHours(employment, date)` and `personDays(employment, from, to)`; `statutoryLeave` is Germany’s minimum, a hint for German legal entities only. |
| `org-assignment@1` | `orgAssignments` | Dated org entries per employment: team, manager, location, job title with its `job` of the catalog when the title is one of the list, cost centre (the largest share), work mode and dotted-line manager from `validFrom`. Defined with its first reader, HR Analytics (ADR 0007 §4). Action `changeJob(employment, validFrom, job, key)`: another job from a date with the other values as they are (a promotion from Compensation), only as HR of the person in an action they run, refused before a later entry; the same `key` writes once. |
| `job@1` | `jobTitles` | The job catalog (Compensation C2): a job title naming its family (`job-family@1`, `jobFamilies`) and its level (`job-level@1`, `jobLevels`: career track, level, order in the track, grade). Everyone in the workspace reads them; bands, the job evaluation and pay categories are Compensation's. |
| `compensation@1` | `payEntries` | Dated base pay per employment: amount (money), per month, year or hour, salaries a year, reason, from `validFrom`. Only the person, HR with the pay right, the managers the legal entity lets read it and the apps HR names among the apps that read pay (`readerGrants.payApps`, none by default). Defined with its first reader, HR Analytics. Action `adjust(employment, validFrom, amount, interval, …, key)` (ADR 0007 §7, Compensation C5): base pay from a date as `setPay`, only as HR of the person with the pay right in an action they run, never an app as itself; refused before a later entry; the same `key` writes once. |
| `pay-component@1` | `payComponents` | Pay beyond the base pay per employment: kind (allowance, benefit, company car, bonus, commission, special payment, target bonus, other; a target bonus is an agreed term, not a payment), name, gross amount (or a `percent` of a month of base pay, with the amount kept current), paid monthly, quarterly, half-yearly, yearly (in the month of `validFrom` and every 3, 6 or 12 months after) or once on `validFrom`, until `validTo`. Read like `compensation@1`. Defined with its first reader, HR Payroll data. Action `add(employment, kind, amount, recurrence, validFrom, …, replaces, key)` (Compensation C5): a component as HR of the person with the pay right, optionally ending the one it `replaces` the day before; the same `key` writes once. |
| `personal-details@1` | `personalDetails` | What payroll needs of a person's private details: birth name, name prefix and suffix (DATEV's von and Freiherr), date, place and country of birth, gender, nationality, national identifier (type and value, PESEL for Poland), private address (`street`, `postalCode`, `city`, `country`) and disability (degree, equal status as a boolean, valid until). Every field sensitive, the disability as health data; read only by the person and HR with the personal-details right, never by an app as itself; every read logged. Defined with its first reader, HR Payroll data. `disabilitySince` (the day the degree was recognised) and `disabilityClassPl` (Poland's mild, moderate or severe) are health data like the degree. |

Fields naming another contract are `{ type: 'ref', ref: '<key>' }`, held as
`f.ref()` to the collection holding that contract (ADR 0016).

Every contract whose fields take a fixed list of values (relationship, exit
type and mode, kind of contract, work mode, kinds of working time, teams and
pay components, pay interval and reason, recurrence, gender, PESEL, the
Polish degree of disability) has the action `names` (OPEN-267 #32): HR
Core's own names for each value in en, de, pl and nb, `{ fields: { [field]:
{ [value]: { en, de, pl, nb } } } }`, the same for every caller and apps as
themselves too. They live in `shared/value-names.ts`, which HR Core's own
screens read as well, so a reader shows HR Core's word instead of translating
the value again; it keeps its own word only for a value HR Core does not name.

## Inside HR Core only

- `jobFamilies` and `jobLevels`: the job catalog behind `job@1` (Compensation C2, 2026-12-10). Families group job titles; a career track is the name its levels share, each level with its order and grade. A job title names its family and level. Settings → Job families and levels.
- `orgAssignments` (shared as `org-assignment@1`): dated team, manager, location, job title and cost centre.
  The one valid today is copied onto the employment. `costShares` split an
  entry's costs across cost centres in percent.
- `personalDetails`: date of birth, private address, email and phone,
  emergency contact. Only the person and HR read them; what payroll needs is
  shared as `personal-details@1` with the same readers, the rest (private
  email and phone, emergency contact, work permit) is in no contract.
- `companyDays` (closed, half or working days, per location or all, once or
  every year by date, weekday or Easter rule) and `workingTimeTemplates`,
  for every legal entity or one (`legalEntity`), each with its own default:
  a hire gets its legal entity's default, else the one for all;
  `templateWeeks` and `workingTimeWeeks` hold week 2 and on of a model that
  repeats over several weeks.
- `reminders`: what HR wants to be reminded of about a person, or everyone.
- `chartPlaceholders` (open positions and placeholders in the org chart) and
  `teamChanges` (a restructuring planned from a date).

## How it keeps itself current

States are never set by hand: only the app runs the transitions. Record
triggers on employments move an employment and its person as soon as dates
change, and give it its personnel number. What follows for the whole
workspace runs once per slot of 10 seconds, at the slot's end, in the timer
trigger `orgRefresh` (R36): each person's `managers` (everyone above them in
the reporting lines, which lets managers read their reports), who reads each
employment, HR teams' reach, the directory and the workspace's departments.
Person changes ask for the directory alone (`directoryRefresh`), half a slot
later, so the two never run at once. A change
asks for its slot's timer (`slot:<start>`, `shared/org-refresh.ts`), so many
changes at once, as an import makes them, share one refresh instead of each
rewriting the workspace, and a long import never postpones it: it runs every
slot while changes come in. It reads what hangs off a person (details, notes,
documents, signings, pay) only for those whose reporting line, HR teams' reach
or account changed; the daily run and HR team changes go over everything. In
tests, `settle()` fires the waiting refreshes at once; `settleChanges()` leaves
them waiting. A daily schedule
(00:15 in the platform's schedule zone, Europe/Berlin) applies org entries
that take effect, starts and ends employments on their dates and derives the
persons' states. It also applies planned team changes and sends the
reminders that are due, with dates in each reader's language.

Retention runs there too (`followRetention`, OPEN-234, Art. 5 (1) e and
Art. 17 GDPR, R39). HR takes the steps: once a former person may be reduced
to the small record, or later deleted, HR with the deletion right hears of
it in one notice, and again every Monday while any step waits. HR of the
whole company may switch on Settings → Retention → "Take the steps
automatically" (`saveRetentionSettings`, off by default); then the daily run
takes a step 30 days after HR first heard of it. Proceedings holding the file
and documents kept beyond their period stop it, and HR hears so.

Apps HR lets read people as themselves (`readerGrants.apps`) are named on
people, employments, teams, legal entities and locations (`readerApps`), so
an app reading an employment in a trigger or schedule also resolves the
country of its legal entity and location (OPEN-224, OPEN-225).

Every "today" is counted in a time zone (`shared/zones.ts`, OPEN-209): a
person's day in their work location's zone, else their legal entity's; a
legal entity's day in its main location's (the oldest of its locations with
a zone); the company's day in the default legal entity's (the oldest). Only
when no location names a zone does Europe/Berlin count. Where a location's
day turns at another hour than the daily run's, an hourly check
(`zoneMidnight`) applies the dates for it. HR Core writes each legal
entity's zone and which one is the default onto `legal-entity@1`
(`timeZone`, `isDefault`), so the other HR apps count the same days.

HR Core can keep the workspace's departments (ADR 0045, `keepsTeams`).
After every change of a team, an employment's team or manager, or an
account, and once a day, `server/workspace-teams.ts` sends every team with
the accounts of the people working in it or in a team inside it, its leads,
and each person's line manager (`shared/kept-teams.ts`). Until a workspace
admin chooses HR Core under Manage → Departments the OS refuses, and HR sees
that in Settings. An unchanged set is sent only by the daily run.

HR Core can also manage the workspace's members next to the admins (ADR 0063,
`keepsMembers: { confirmsHeldEnds: 'hr' }`). HR of a person invites their
Openbase account by the work email, in the language HR picks, with the hire
(`inviteLanguage`) or for the people chosen on the list (`inviteAccounts`,
`server/accounts.ts`). The open invitation is kept on the person
(`accountInvite`); when the person signs in, the `{ members: 'joined' }`
trigger links their account and sends the teams. Until a workspace admin lets
HR Core manage members under Manage → Team the OS refuses, and HR is told.

The end of a person's access follows their last employment (`server/access.ts`,
R2): the start of the day after its last day in Berlin time, plus the delay
in Settings (0 to 30 days). HR Core hands it to the OS with `ctx.members.end`
from the actions that record, change or take back an exit, move a contract
end, hire or change the delay (the OS refuses it from triggers as the app); the
OS keeps the date. The exit dialog may hand records and own files over to the
line manager. An end the OS holds shows on the person page, where another HR
person confirms it (`confirmAccessEnds`); `{ members: 'ended' }` and
`'restored'` keep the person page true when an admin acts in Admin.

People without a work email get an account without mail (`server/phone-access.ts`,
R12): HR creates it on the person page and hands over a sheet with a one-time
activation code and its QR code (`openbase://activate?code=…`) in the
person's language, drawn with `qrcode` (`src/components/activation-code.tsx`).
The code is shown once and kept nowhere in HR Core. HR signs a lost phone out
and gives a new code.

Public holidays come from the OS calendar (ADR 0042, `server/holidays.ts`):
a location's calendar is a country (`DE`) or a country and region
(`DE-BY`, `GB-SCT`) of the OS catalog, asked once per year for a range of
days. HR Core keeps only what a location makes of them: holidays it switches
off by English name, and company days. Assumption Day, which the OS keeps
only for Bavarian municipalities, comes to a Bavarian location as a yearly
closed company day (Q29). A company day wins over a public holiday; one
for the location wins over one for all, and a day for one date over a yearly
one, so a single year can differ.

## Screens

A person's page shows everything about their only employment in the
overview; the Employments tab appears from the second one on (a rehire, a
move to another legal entity). People show with the picture of their linked
Openbase account, which the OS keeps; HR Core stores no photos. The org chart
is drawn in a canvas (`src/canvas/chart.tsx`): by people or teams, with a
spotlight on one line, saved as a picture; its address keeps the view. Its
cards show the same account pictures, which the canvas reads from the shell
with the viewer's rights (`readMemberPicture`), and initials for everyone
without one.
Other apps of the suite add their own tabs to the person page (ADR 0010);
HR Core draws them after its own and learns nothing about them. The same
apps add their navigation under HR Core's pages (ADR 0040), so the suite
reads as one app.

## Access

The `hr` role (workspace admins hold it by default) reads and changes
everything, through described actions only. A person reads their own records
through their account; managers read their reports' person records,
employments, org entries and working time through `managers`.

## Personnel file

Each person has a file of documents (`personnelDocuments`) in categories
(`documentCategories`). The category decides who besides HR reads a document:
the person (not at all, read, or also upload their own), their managers, and
for health data only HR with the personal-details right. HR Core writes those
readers onto each document (`readers`, `hr`) and rewrites them when the
category, the account, the managers or the HR teams change. Each document
keeps the SHA-256 of its file; the collection is revision-safe, so changes and
deletions stay provable. HR may ask the person to confirm reading. A category
may keep its documents for a period of its own, counted from the exit year or
the document's year; HR with the deletion right deletes what is due, and a
document kept for a legal dispute holds back the deletion of the person. The
person and HR download a whole file as one ZIP.

Other apps file into it through `employee@1` `file` (`fileFromApp`): HR Payroll
data its payslips, HR Onboarding signed contracts and certificates,
HR References the reference. The calling app hands over a file grant for the person running
it; HR Core copies the bytes, so the document stays whatever the other app
does later, and files it under a system category with `source: 'app'`. The
rights are those of filing in HR Core (HR of the person, health data only
with the personal-details right, or the person where the category lets them
upload, then HR reviews it). An app acting as itself files nothing. Polish file parts A–E (PL41): a document of someone employed in Poland goes into
part A to E, by default its category's (contracts B, references C, ID,
qualifications and health A; pay and others outside the parts); HR changes a
category's or a document's part, `file` takes `part`, and the file shows and
downloads in its parts, with an index of every document and its SHA-256. Each
document there also has its kind as the regulation on employee documentation
codes it (`kind`: the letter of § 3 in parts B, C and E, a sub-part number,
or a § 6 code outside the parts; by default A, D1 or the system category's,
e.g. Bb for a contract). HR with the personal-details right exports the file
or some parts for a copy or a move (`dokExport`, §§ 13–14 and § 18 ust. 2):
each document in its own file with an XML file of its metadata, valid
against the ministry's `aktaPracownicze.xsd` 6.0, all in one ZIP that HR
seals outside HR Core.

A document may carry a valid-until date (a work permit, a first-aid
certificate). Its readers are reminded the category's notice days before it
(60 by default) and the day after it, unless a later document of the same
person and category is valid longer. A document the person adds to their own
file waits for HR's review: HR is told, accepts it (then only HR changes or
deletes it) or deletes it with a reason the person reads. Changing, deleting,
confirming and reviewing documents are API actions; adding and downloading
are not, because API keys reach no files.

HR sends documents to sign from a person's file through the signing app
(`signature-request@1`, ADR 0015): a template of that app, which HR Core fills
from the keys it knows (`employee.*`, `employment.*`, `legalEntity.*`,
`location.*`, `workingTime.*`, `compensation.*`, `personalDetails.*`) with
what the sender may read, in the template's language. HR adds what is missing,
names a member or someone by email for each role and the category the signed
PDF goes to. The request runs as the sender, who owns it in the signing app.
Once everyone signed, a trigger `as: 'creator'` runs as the sender, opens the
signed PDF (a `document` grant) and files a copy into the personnel file
(`signings` keeps which request belongs to which person and category). If the
PDF does not reach HR Core, the signing shows as signed for HR to file by
hand; declined, withdrawn and expired requests keep their reason.

The fields the workspace added to people, employments and personal details
fill a template by their key like HR Core's own (`employee.forkliftLicence`):
a choice by its label in the template's language, a person by name, yes or no
in words; files stay out, and a value the sender may not read (`masked`) never
reaches the document. HR Core also sends the person's gender as
`employee.gender`, only where the sender may read it, for the gender variants
of Word templates. The send dialogs list every key HR Core fills, so whoever
writes a template knows what to type.

From the people list HR sends one template to up to 50 people at once
(`sendToSignMany`): one request per person with that person's values, the
person themself as a signer by account or work email, and values given once
for whoever HR Core has none. `signingPlan` shows first, per person, what is
filled, what is missing and who cannot get it. Each person is checked as a
single send is; who cannot get it is named with the reason, the others get it.

Before sending, HR looks at the document of one person as it would go out
(`previewSigning`, from both send dialogs). The signing app makes it with the
values the sender may read (`signature-request@1` `preview`); HR Core copies
the PDF into `signingPreviews`, which only the sender reads, and shows it with
`FilePreview`, so the shell opens it in the app the workspace opens PDFs with.
A Word template's PDF takes a moment: the dialog asks again
(`refreshSigningPreview`) until it is there. A new preview of the same person
and template replaces the old one; it is deleted once that is sent, with the
person (the app deletes every preview of a deleted person, whoever made it),
and once older than an hour: by the sender's next preview, at the latest in
the daily run. HR Core has no trigger left for an hourly timer (20 at most).

## Polish files

A person employed by a legal entity in Poland has a file in parts A–E (see the
personnel file) and keeps it 10 years after the end of the exit year, 50 years
from the exit for an employment begun before 1999, or 1999–2018 unless HR marks
that the ZUS OSW statement and RIA reports were filed (`zusReported`, PL32);
with the day the RIA report was filed (`zusReportedOn`, also after the exit)
the 10 years count from the end of that year. Until then the
person is neither reduced nor deleted and the file loses no document. Proceedings
HR records for the file (`saveFileHold`) keep all of it until 12 months after
they ended and HR told the former employee they may collect it within 30
days; the daily run reminds HR when to tell, and to destroy a Polish file
within the 12 months after the collection month. HR
records requests for a copy of the file, in full or of some parts, from the
person, a former employee or their family (`saveCopyRequest`, § 18 ust. 3 of the regulation on employee documentation, OP34): each is
due 30 days after it came in, and HR of the person hears a week before and
once it is late, until they mark it given and how. Exits
carry the Polish mode and legal basis, employments the kind of contract, and
`employment@1` `fixedTerms` counts fixed-term contracts as art. 25¹ KP does.
HR Core decides these periods per person itself, not with the platform's
`guarantees.retention`: that guarantee holds one period for a whole
collection, counted from when each record was made, and can never be
shortened, so it would keep German and Norwegian files 50 years too and could
not give one person 10 years and another 50.

## Statement of the essential terms

HR writes the statement of the essential terms from the person page: § 2
NachwG for a German legal entity, art. 29 § 3 KP for a Polish one
(`essentialTerms`). When a term changes after the start (pay and pay
components, working time and leave, job title and description, place and
work mode, contract end, probation, the agreement named), HR Core notes a
statement owed for the employment, due on the day the change takes effect
(§ 3 NachwG, art. 29 § 3² KP; `termChanges`). A pay-scale raise under the
agreement the employment names and a correction note none; neither does the
first day. Changes still ahead gather in one statement owed, due on the
first of them. A change whose day has come, typically entered after the
fact while a company is set up, stays a statement owed of its own with its
own day, shown and reminded as overdue; it never takes another change's
earlier day. A new
name or note of a pay component is no change; a new amount of one that runs
is owed from today. Someone employed in Germany before 1 August 2022 who
asks gets it within seven days (`recordStatementRequest`, § 5 NachwG). The
person page shows what is owed; filing the statement, or
`markStatementGiven`, closes it, and the daily run reminds HR of the person
a week before and once late.

Nothing owed closes by itself (Till, 2026-12-07, OPEN-217). HR of the person
may record a statement as given outside Openbase, for example on paper
before the company used it: one change or request at a time
(`markStatementGivenOutside`, from the person page), or for setting up and
after an import every change of up to 200 employments that took effect up to
a date (`markStatementsGivenOutside`, from the person page or the people
list's selection), with the day it was given when HR knows it. Such
statements are no longer owed or reminded, stay marked `givenOutside`, apart
from those given in Openbase, and keep who marked them and when (`closedBy`,
`closedAt`), as a statement given in Openbase does. Changes entered after
the step are owed again; the step can be repeated. A test bed or import
seed can call it once the history is in.

## Turn into employee

Before the start a future employee may be a guest at their private email
(HR Onboarding's run, ADR 0021). On or before day one HR of the person with the
personal-details right presses "Turn into employee" (`turnIntoEmployee`, O3,
ADR 0079): the guest becomes a member who signs in with the work email, under
the same account, and the private email no longer signs in. The code for the
first sign-in is shown once to HR or mailed to the private email. On the
workspace's own domain it happens at once; otherwise the OS mails a code to
the work email first, HR Core keeps the guest in `accountGuest`, and
`members: joined` links the account once the person confirms.

## Pay

Base pay is a dated entry per employment (`payEntries`, shared as
`compensation@1`): a monthly salary with 12 to 15 salaries a year, a yearly
salary or an hourly wage, gross, with a reason. A year of it is a monthly
salary times its salaries, a yearly one as it is, or an hourly wage times the
weekly hours of that day times 52. When HR Compensation shares salary bands
(`pay-range@1`, which HR Core asks for and does without), HR changing base pay
sees the band of the person's job and place (location, else legal entity, else
everywhere) and where the new pay sits in it at full time. Pay components (`payComponents`, shared as
`pay-component@1`) are allowances, benefits in kind and a company car paid
monthly, quarterly, half-yearly or yearly, or a bonus, commission or special
payment paid once. A target bonus is the bonus agreed for full target
achievement: a term with its frequency, shown with the pay but never added up
as money paid, and Payroll data skips it (Compensation C10). A quarterly, half-yearly or yearly one is paid in the month
of its first day and every three, six or twelve months after; a year of them
counts 12, 4, 2 or 1 payments. Import → Pay components brings them from a
list, one row each, through `savePayComponent`; a row with the kind, name and
day of an existing one changes it. A component may be a percent of a month of
base pay instead of an amount (a holiday allowance of 50 %): a monthly salary,
a yearly one divided by 12, an hourly wage times weekly hours times 52 divided
by 12, on the day it is due. HR Core keeps its amount current when base pay
changes and in its daily run, and refuses one without base pay on that day. The pay page also lists the newest documents of the
payroll category the reader may read (the payslips HR Payroll data files) and
leads to the personnel file. Only the person, HR of the
workspace and HR teams with the pay right read pay. An app reads it as itself
only once HR of the workspace names it among the apps that read pay
(settings, `savePayApps`, kept in `readerGrants.payApps`; none by default, and
naming an app that reads people does not count): e.g. HR Payroll data checking pay
at night. HR Core writes those apps onto every pay record (`payApps`) as it
does the apps that read people, and an app taken away is never written back. Each legal entity decides whether managers read the pay of its people
too (`payForManagers`): nobody (the default), the line manager, or everyone
above in the reporting line, read only and while the employment runs. HR Core
writes the readers onto each record (`account`, `payHr`, `payManagers`) and deletes pay with the small record and with the
person itself, since HR who reduces or deletes may not read it. The person
page shows a Pay tab and base pay changes in the timeline. Salary bands and
raise rounds belong to a later planning app, which will write through an
`adjust` action (ADR 0007 §7).

## Proposed changes

A person changes how they are called and their work phone, their personal
details and their own working time as each legal entity sets it
(`selfContact`, `selfDetails`, `selfWorkingTime`): at once, with approval, or
only through HR. By default contact and personal details change at once and
working time needs approval; with several employments the strictest setting
holds. A legal entity can also have HR's org changes approved
(`approveOrgChanges`, off by default). Such a change becomes a record of
`proposals`, and HR Core asks the Approvals app (`approval@1`) as itself. While
the workspace set no steps for HR Core, HR with the personal-details right
decides contact and personal details, and the manager decides working time and
org changes. Approvers read the change before and after in the proposer's
language; personal-details lines are confidential and health values never
leave HR Core. Once approved, HR Core applies the change as the app with the
checks HR's own change has; rejected, nothing changes and the reason stays.
Without the Approvals app a person's change waits for HR and HR's own change
goes ahead. A person may not write their record, so even changes that apply at
once are recorded as a proposal HR Core applies. The person page lists what
waits and what was decided last; whoever proposed it, or HR, withdraws it.

## Next

Bulk import (ADR 0014), Word templates for signing (ADR 0015, decision 6),
`personal-details@1` with its first reader,
and a history right
for HR teams (needs a platform piece).

It speaks English, German, Polish and Norwegian.
