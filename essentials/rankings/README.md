# Rankings

Organic search and AI answer visibility, objection-to-page publishing (`page@1`) and interactive campaign calculators (`repos: true`) for **OpenGTM**.

## Visibility: what is measured and where it comes from

Each tracked question belongs to one market (country and language). A check asks real engines and stores what they answered. Nothing is estimated by a model.

| Engine | How it is reached | Needs | What is stored |
|---|---|---|---|
| Perplexity | `ctx.ai.text` with `perplexity/sonar` (live web search) | nothing | answer text, sources listed in the answer, brand named / linked, competitors named |
| Google positions | DataForSEO SERP API (`/v3/serp/google/organic/live/advanced`) through `ctx.http` | DataForSEO account, approved origin | position (top 20 to 100), ranking URL, top results; Google redirect links are resolved to the real site |
| Google AI Overview | same SERP call (`load_async_ai_overview`) | DataForSEO account | overview text and its references |
| ChatGPT app, Gemini app | DataForSEO LLM scraper queue (`task_post`, then `tasks_ready` / `task_get` on a timer) | DataForSEO account, "ask the apps" on | answer text and the sources the app showed |
| Built-in web search (fallback) | `ctx.web.search` | nothing | position among the returned results, labelled as a fallback in every view |

Sources from Perplexity are the URLs written in its answer (citation source `answer_text`), because `ctx.ai.text` does not return the provider's citation list. Sources from Google and the apps come from the engine itself (`engine`). The UI says which one each row is.

## Setup (admin)

1. **Settings → Search data:** pick "Google via DataForSEO" and enter the DataForSEO login and password. They are kept in `searchAccounts`, a sensitive record only admins and the app can read; no view or action returns them.
2. Approve `https://api.dataforseo.com` when the workspace asks. Until it is approved, checks use the built-in web search and say so.
3. Set the positions to check (20 to 100) and the monthly limit in USD (default 20). Spending is booked per call at DataForSEO list prices. When the limit is reached, paid calls stop for the rest of the month, the fallback takes over and the weekly summary says so.

## Schedule and limits

- Every Monday at 06:00 all active questions are checked (`scheduledVisibilitySweep`). "Check now" on a question and "Check all now" queue the same run.
- Runs go in batches of 3 questions, 20 seconds apart, well under 120 requests per minute per origin; after a rate-limit answer the next batch waits a minute (the limited question falls back for that run). At most 200 questions per run.
- App answers are collected every 2 minutes, up to 25 times; what has not arrived is recorded as missing. Runs without progress for 30 minutes are stopped.
- After a run, the weekly summary (plain language, deterministic, no model) is rewritten: named and linked rate, share of voice, position moves, new competitors, budget state.

## Data

- `visibilityPrompts`: question, market, latest position / mention / engines / competitors.
- `citationLogs` (journal): one row per engine answer, with excerpt, sources, brand named, linked, competitors, market and run.
- `rankChecks` (journal): one row per position check, with provider, depth, position, URL and top results.
- `visibilityRuns`, `answerTasks`: run progress and queued app tasks.
- `integrations`: brand identity, provider choice, depth, limit, spending, weekly summary.

## Other parts

- **Objection-to-page engine (`page@1`):** turns buyer objections, Playbooks `message@1` hypotheses and Brain (`knowledge@1`) facts into server-rendered pages with JSON-LD `FAQPage` + `Article`, `/sitemap.xml` and `/llms.txt`.
- **Live URL audit and calculators (`repos: true`):** audits a live URL for metadata, headings, schema markup and AI-crawler readiness (`ctx.web.read`), and creates a Git repository per interactive ROI calculator (`ctx.repos.create` / `connect`).

## Known limits

- Perplexity is asked without a location; its answer is not localized to the market beyond the language of the question.
- The weekly summary is written in English.
- The built-in web search is not Google and uses the workspace web budget.
