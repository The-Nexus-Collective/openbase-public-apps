# Playbooks

The strategic brain of **OpenGTM**: products, target markets, messaging angles and what the market taught the team. Every other GTM app writes from it.

- **Product intelligence:** a product is a name and its website. Playbooks reads the homepage and up to eight key subpages (pricing, features, customers, product, solutions, security, integrations, comparisons, about; in English, German, Norwegian and Polish paths; legal, login and career pages skipped; at most 12,000 characters a page and 80,000 in all) with `ctx.web` and writes a profile with `ctx.ai.text`: what it is, who it is for, pains, proof points, pricing, differentiators and objections. Claims come only from the pages; what they do not say is listed as gaps. A new product, a changed website or a writer asking for a missing or 45-day-old profile is researched in the background (timer `researchInBackground`); *Refresh profile* reads the pages again now, optionally with what should be better.
- **Markets:** legal contact basis (opt-out needs a postal address), ideal customer, language, time zone, the product the market sells (`linkMarketProduct`) and how many sends an angle needs before it is judged (`minSampleSends`, default 100, at least 20).
- **Angle proposals:** `proposeAngles` writes draft angles from the product profile, the ideal customer, Company Brain (`knowledge@1` search, optional), active facts and lessons, and the angles already tried with their results and rejection notes. A person edits (`updateMessage`), accepts into testing or rejects with a note (`reviewAngleProposal`).
- **Angle evaluation:** sends, replies, interested people (the largest of positive replies, meetings and wins, so one person is not counted twice) and meetings are summed from the outcomes journal in the database. Before the minimum sample nothing is judged. After it: stop at 5 % bounces and unsubscribes, stop with no interest at all, stop below 0.5 % interest after twice the sample, scale from 3 interested and 1 %. `evaluateAngles` (button) and a daily run at 06:30 keep one open proposal per angle; it never changes an angle. A person accepts (the angle scales or stops) or dismisses it; dismissed advice returns only after another minimum sample.
- **Facts and lessons:** confirmed facts (question and answer) and numbered lessons per market. Only active ones reach writers. `proposeLessonsFromOutcomes` suggests lessons from the numbers and outcome notes; they wait as proposed until a strategist confirms them. Lessons are plain sentences: links, addresses and technical names are refused.
- **Budgets and the weekly council** as before.

## market@1 for writers

Fields added to `market@1` (optional, so `@1` stays compatible; kept up to date on every change):

| field | type | what it holds |
|---|---|---|
| `productUrl` | url | the website of the market's product |
| `productProfile` | text | the profile as Markdown: sections *What it is*, *Who it is for*, *Pains addressed*, *Proof points*, *Pricing & packaging*, *Differentiators*, *Common objections*, *Gaps (not verified on site)*, *Sources* |
| `productProfileUpdatedAt` | datetime | when the pages were read |
| `activeFacts` | text | active facts, one `- Q: … / A: …` pair each |
| `activeLessons` | text | active lessons, one `- #n text (applies to: …)` line each |

Optional action `getBriefing` (`apps: true`, held by `getMarketBriefing`), input `{ market, ensureProfile? }`, output:

```ts
{
  id, code, name, language, icpSummary,
  productName, productUrl,
  productProfileStatus: 'missing' | 'researching' | 'ready' | 'failed',
  productProfile, productProfileUpdatedAt, productProfileGaps, // null unless ready
  facts: { id, question, answer, source }[],
  lessons: { id, number, text, appliesTo, kind }[],
  factsBlock, lessonsBlock, // the same text as activeFacts and activeLessons
}
```

A missing or old profile is researched in the background unless `ensureProfile` is `false`; the answer then says `researching` and the next call has it. Apps call it only when an admin listed them as callers (*Permissions*).

Every GTM app keeps a copy of `shared/contracts.ts`. A contract name is defined exactly once: when this one is published, the other apps' copies must match it.

## Test

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts playbooks
```

`tests/intelligence.test.ts` covers research with scripted model answers, proposals with a fake Company Brain, the evaluation thresholds, facts and lessons, and the briefing.
