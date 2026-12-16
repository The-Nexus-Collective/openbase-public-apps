# HR References

HR References drafts German job references (Arbeitszeugnisse) for the people
[HR Core](../hr-core/README.md) employs: final at an exit, interim without one,
simple or qualified, for employees, trainees (§ 16 BBiG) and interns. It is an
optional app of the HR suite (O12): HR Offboarding's reference step asks for one
through `reference@1` when HR References is installed.

It is built for M3 (OpenProject OPEN-204) and is experimental and visible
in the App Store since 2026-12-14. What it does and why is in
`docs/designs/hr-bundle/onboarding/` (checklist §18, decisions O12, O19,
O23–O27, case law Z1–Z8).

## How a reference goes

1. **Asked for** (`requestReference`, `reference@1` `request`): by HR, also
   with "New reference" on the start page (`referenceCandidates` lists whom
   HR Core employs), by the
   person for their own interim reference and, once HR Core records the end,
   their final one (§ 109 GewO; also on References' start page, since a leaver
   no longer opens HR Core), or by HR Offboarding at an exit. A new
   manager makes HR References suggest an interim one (O26). One open reference
   of each kind per employment; a final one starts from the last interim one
   (Z5). HR of the person's legal entity is told (`hrScopes`, OPEN-293). A reference is simple unless whoever asks says the person
   wants a qualified one (OD23, § 109 (1) GewO).
2. **Set up** (`updateReference`, HR): simple or qualified, the template
   (chosen by the relationship: an apprentice a trainee's), the text's
   language (German or English, O23), the manager who assesses, who signs and
   their position (senior to the person, Z4). `signerChoices`
   offers HR the people above the person in HR Core's reporting line, nearest
   first, with their job titles; a new signer brings their job title from
   `employment@1` as the position unless HR types one. HR may pick anyone
   else, or sign as HR.
3. **The manager's input** (`saveAssessment`, the manager or HR): a grade 1–5
   and a note per category (expertise, way of working, results, conduct,
   leadership for people who lead); a grade below satisfactory needs its
   reason (Z2). Also the tasks and responsibilities, achievements and
   projects, and a free comment for HR. Never shown to the person.
4. **Built and drafted** (`draftSections`, `updateReference`, `draftReference`,
   `saveDraft`, OPEN-268): from sections in order: opening, tasks, the graded
   assessment, special achievements, the reason for leaving (only if the
   person wishes; an interim reference's occasion), the closing formula
   (thanks, regret, wishes; no claim to it, Z3). Only the assessment goes by
   grade; in every other section HR picks modules (`choices`), or the pack's
   default applies. HR takes the tasks and achievements from the manager's
   input, which it sees next to the draft. Modules come from
   `rules/de/modules.json` (dated version) and HR's own per legal entity; a
   draft records the version of each module it used. The manager's wording
   waits for HR's check (Z1).
5. **Final** (`finalizeReference`, HR, with a signer), **printed**
   (`printReference`: the legal entity's name as letterhead, the date of
   issue, the signer), signed by hand on paper (O25). Since 2025 § 109 (3)
   GewO also allows the electronic form with the person's consent and a
   qualified electronic signature; the app does not offer it until qualified
   signatures come, and HR's help says so.
6. **Issued** (`issueReference`): with the scan, its date and delivery; the
   scan is filed in the personnel file under "reference" (OD31); the person
   reads the text; the draft and the assessment are deleted (O20).
7. **Corrected** (`correctReference`, the person or HR): a new reference from
   the issued text that keeps its date (Z7).

## Germany only

References are a German duty (§ 109 GewO). Polish law has none (OP31), and a
German Arbeitszeugnis is not the Polish work certificate, which HR Offboarding
draws (OP24). So an employment of a legal entity in another country is never a
candidate, cannot be asked for (also not through `reference@1`; HR Offboarding's
reference step takes an optional Polish *opinia* as text instead) and gets no
suggested interim reference. A legal entity that names no country counts as
German.

## Settings (HR only)

Settings opens from the start page; the sidebar shows only HR References. It
has a setup checklist (who writes references, who signs, own modules, own
sections; nothing is required before the first reference) until HR marks it
done (`finishSetup`), HR per legal entity when HR Core shares several
(`saveHrScope`: a holder limited to some legal entities hears only of their
people's references; one nobody is named for stays with the holders named for
none), the sections in order with HR's own (`saveSection`,
after a section of HR's choice, for every legal entity or one), and the
modules per section and language (`saveModule`, `archiveModule`): in an
assessment section HR's own module for a grade wins over the pack's;
elsewhere it is one more choice.

Before OPEN-268 the closing was graded and modules had a category. Nothing is
migrated in place: an own module with a category reads as that section's, and
an assessment that graded the closing drafts the closing it used to (the
pack's `legacyClosing`) until HR picks one.

The opening takes one module, since each states the type and length of the
work; the other sections combine theirs. The final text shows on screen as it
prints, paragraph by paragraph and line by line. HR's changes on a reference's
page go one after another, so a draft asked for right after a pick has it,
and a module ticked while the one before is still being saved adds to it
instead of replacing it (OPEN-293).

When HR Core reduces or erases the person (`employee@1` `reduced`, `erased`),
their references go for good, and so does the manager References remembered
for their employments (`managers`). That row only serves suggesting an interim
reference while the employment runs, so it is no tombstone; it names the
employee, since HR Core deletes the employments before `erased`. A row from
before OPEN-295 names none and goes with the next erasure once HR Core no
longer shares its employment. An erasure that finds a record another one
removed at the same time counts it as done (OPEN-295).

## Who sees what (O19)

HR (references) every reference; the manager the ones they assess while they
are drafted; the person their issued references' text. The assessment and the
draft only HR and the manager drafting.

The module texts are checked against sources, as of 2026-12-15 (CP1); HR
sees the source and that date in Settings, under the text modules. Screens speak English, German, Polish and Norwegian; the
reference's own text is German or English.
