# HR References

HR References drafts German job references (Arbeitszeugnisse) for the people
[HR Core](../hr-core/README.md) employs: final at an exit, interim without one,
simple or qualified, for employees, trainees (§ 16 BBiG) and interns. It is an
optional app of the HR suite (O12): HR Offboarding's reference step asks for one
through `reference@1` when HR References is installed.

It is built for M3 (OpenProject OPEN-204) and stays experimental and held back
until Till releases it. What it does and why is in
`docs/designs/hr-bundle/onboarding/` (checklist §18, decisions O12, O19,
O23–O27, case law Z1–Z8).

## How a reference goes

1. **Asked for** (`requestReference`, `reference@1` `request`): by HR, by the
   person for their own interim reference and, once HR Core records the end,
   their final one (§ 109 GewO; also on References' start page, since a leaver
   no longer opens HR Core), or by HR Offboarding at an exit. A new
   manager makes HR References suggest an interim one (O26). One open reference
   of each kind per employment; a final one starts from the last interim one
   (Z5). HR is told.
2. **Set up** (`updateReference`, HR): simple or qualified, the template
   (chosen by the relationship: an apprentice a trainee's), the text's
   language (German or English, O23), the manager who assesses, who signs and
   their position (senior to the person, Z4), the tasks. `signerChoices`
   offers HR the people above the person in HR Core's reporting line, nearest
   first, with their job titles; a new signer brings their job title from
   `employment@1` as the position unless HR types one. HR may pick anyone
   else, or sign as HR.
3. **Assessed** (`saveAssessment`, the manager or HR): a grade 1–5 per
   category (expertise, way of working, results, conduct, leadership for
   people who lead, the optional closing, Z3); a grade below satisfactory needs
   its reason (Z2). Never shown to the person.
4. **Drafted** (`draftReference`, `saveDraft`): from the modules for the grades
   (`rules/de/modules.json`, dated version, HR's own modules per legal entity
   win, `saveModule`); the manager's wording waits for HR's check (Z1).
5. **Final** (`finalizeReference`, HR, with a signer), **printed**
   (`printReference`: the legal entity's name as letterhead, the date of
   issue, the signer), signed by hand on paper (O25: never e-signing).
6. **Issued** (`issueReference`): with the scan, its date and delivery; the
   scan is filed in the personnel file under "reference" (OD31); the person
   reads the text; the draft and the assessment are deleted (O20).
7. **Corrected** (`correctReference`, the person or HR): a new reference from
   the issued text that keeps its date (Z7).

When HR Core reduces or erases the person (`employee@1` `reduced`, `erased`),
their references go for good.

## Who sees what (O19)

HR (references) every reference; the manager the ones they assess while they
are drafted; the person their issued references' text. The assessment and the
draft only HR and the manager drafting.

The module texts are not reviewed by a lawyer yet (CP1); HR sees that on the
modules page. Screens speak English, German, Polish and Norwegian; the
reference's own text is German or English.
