# Leave

Leave, sickness and other absences of a company's people, with the law of
each legal entity's country. Leave will hold `absence@1`
([ADR 0007](../../docs/adr/0007-hr-core-contracts.md) §5) and reads people,
employments and working time from [HR Core](../hr-core/README.md).

It is being built for M2 in steps (OpenProject OPEN-187) and stays
experimental and held back (`../experimental.json`, `../held.json`) until
Till releases it. What it does and why is in
`docs/designs/hr-bundle/leave/checklist.md` (L1–L28, PQ1–PQ16) and
`docs/designs/hr-bundle/country-rule-packs.md` (CP1–CP4).

## Country rule packs

The law comes from packs in `rules/`, never from the core:

| Folder | What |
|---|---|
| `rules/core/` | The part Leave and Time share: types, dated values (`createValues`, `tableProblems`), rooms for company settings (`checkSetting`, `clampSetting`), pack selection (`packFor`, `rulesState`), dated settings, and the checks of obligations and scenarios. **Identical in Leave and Time**: `scripts/essentials/rules-core.mjs` fails CI when the copies differ, so a change goes into both apps in one pull request. |
| `rules/leave.ts` | What Leave asks a pack: `unit`, `entitlement`, `reductions`, `afterYear`, `sickness`, `yearChecks`, `exitFigures`, `retention`, and its statutory types. |
| `rules/neutral.ts` | The neutral pack for a country without rules: days, no statutory grants or types, no expiry. HR sees that nothing is checked against the law. |
| `rules/registry.ts` | The countries with packs. A new country is a new folder and a line here. |

A pack's legal values are dated rows (`values.json`, one row per key and
validity span, each with its source); a calculation reads the row valid on
the day it concerns, and a law change is a new row. Company settings
(`settings`) apply per legal entity from a day on and may only move a value
inside the pack's room.

## Tests

`tests/rules-core.test.ts` tests the shared core with plain data; the app's
own tests run as for every Essential (`scripts/essentials/test.ts leave`).

It speaks English, German, Polish and Norwegian.
