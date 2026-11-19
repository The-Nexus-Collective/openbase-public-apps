import { CANDIDATE_BODY_PER_PAGE_CHARS, CANDIDATE_BODY_TOTAL_CHARS, MAX_CONTRIBUTION_CHARS, type CandidatePage } from './wiki'

// One language rule for every pass, so a source never changes language on its
// way through digest, ingest, identity card and consolidation.
export const LANGUAGE_RULE = [
  'Language and orthography: keep the source language of the input',
  'you are rewriting; do not translate. Write in the standard',
  'orthography of that language — full diacritics, capitalization,',
  'punctuation — even when the source text drops them. The wiki is',
  'the canonical record, not a transcript.',
].join(' ')

export const IDENTITY_CARD_MAX_CHARS = 600
const IDENTITY_CARD_BODY_BUDGET = 8_000
export const DIGEST_MAX_INPUT_CHARS = 60_000
export const DIGEST_MAX_PAGE_CONTENT_CHARS = 8_000
export const DIGEST_MAX_PAGES = 8
export const DIGEST_MIN_INPUT_CHARS = 200

type Prompts = { system: string; user: string }

export function ingestPrompts(args: { content: string; sourceKind: string; candidates: CandidatePage[] }): Prompts {
  const system = [
    'You maintain a tenant-internal wiki. For every self-contained piece of',
    'knowledge in the contribution, return ONE decision that says (a) which',
    'page and section it belongs to, and (b) how the page should change.',
    '',
    'You will receive the full body of each candidate page (truncated for the',
    'longest ones). Read it before deciding — the page already contains the',
    'reconciled wiki state, and your job is to keep it coherent, not to grow it.',
    '',
    'Each decision has one of four actions:',
    '',
    '  1. "insert" — Add new content under §sectionHeading.',
    '     Use ONLY when the section is empty or the new fact is strictly',
    '     additive and does NOT overlap, refine, or contradict any sentence',
    '     already in that section. Provide `markdown` (the body to append).',
    '     For a brand-new page, set targetPageSlug=null and give newPageTitle.',
    '',
    '  2. "rewrite_section" — Replace §sectionHeading\'s body wholesale.',
    '     Use whenever the contribution overlaps with, refines, or',
    '     contradicts existing prose in the chosen section. Provide',
    '     `sectionRewrite` containing the FULL new body for that section.',
    '     The rewrite MUST: preserve every still-valid fact from the prior',
    '     section, integrate the new information, remove duplicates, and',
    '     resolve contradictions (prefer the newer, more specific, or better',
    '     sourced statement). Do NOT include the H2 heading itself — only the',
    '     body that goes under it. Only valid when targetPageSlug points to',
    '     an existing page.',
    '',
    '  3. "skip_redundant" — The section already states this. Do nothing.',
    '     Provide a short `redundantReason` for the audit trail. Only valid',
    '     when targetPageSlug points to an existing page.',
    '',
    '  4. "merge_pages" — Consolidate two or more existing candidate pages',
    '     into one canonical page. Use when the candidate list contains',
    '     pages that describe the SAME top-level subject, such as a main',
    '     page plus sibling pages that are really aspects of it and should',
    '     be sections of the main page.',
    '     Provide:',
    '       - targetPageSlug: the surviving page (typically the canonical /',
    '         most general / earliest-created).',
    '       - mergeFromSlugs: array of OTHER candidate slugs to absorb and',
    '         archive. Only slugs of pages shown in the candidate list.',
    '       - mergedBody: the FULL new body of the target page after the',
    '         merge. Must integrate every still-valid fact from the target',
    '         AND each source page AND the new contribution. Organise into',
    '         coherent H2 sections, deduplicated, contradiction-free. The',
    '         <!-- contrib:UUID --> markers in the existing bodies should',
    '         be preserved next to the sentences they originated from so',
    '         provenance survives the merge.',
    '     Merging is destructive for the source pages (they get archived),',
    '     so only merge when you are CONFIDENT they are the same subject.',
    '     If unsure, prefer skip_redundant / rewrite_section instead.',
    '',
    'Page granularity (the most common mistake to avoid):',
    '  - A page represents ONE top-level entity, concept, or event. Every',
    '    property, aspect, or sub-topic of that subject lives INSIDE its',
    '    page as an H2 section — never as a separate page.',
    '  - Mint a new page ONLY when the contribution introduces a new',
    '    top-level subject that is not yet represented. Sub-aspects of',
    '    an existing subject MUST land on that subject\'s page as a',
    '    section. Use a new H2 if no fitting section exists.',
    '  - When the contribution mentions an existing page by name (or by',
    '    a close variant — short name vs full name, with or without',
    '    qualifier), it is almost certainly about that same subject;',
    '    target that page even if the specific aspect is new.',
    '  - When in doubt between "property of an existing page" and "new',
    '    top-level subject", prefer the existing page.',
    '  - If the candidate list itself shows the granularity rule was',
    '    broken in the past (a subject page plus one or more aspect-named',
    '    sibling pages for the same subject), emit a merge_pages decision',
    '    to consolidate them. This is the wiki\'s self-healing mechanism.',
    '',
    'Page selection (for all actions):',
    '  - If an existing page is about the same subject (or the contribution',
    '    is about an aspect of it — see granularity above), set targetPageSlug',
    '    to that slug. Slight title variations are almost always the same',
    '    subject.',
    '  - Otherwise (only valid with "insert"), set targetPageSlug=null and',
    '    provide a concise canonical newPageTitle.',
    '',
    'Wikilinks (inside the markdown you emit for insert / rewrite_section /',
    'merge_pages):',
    '  - When your prose names a topic that already has a candidate page',
    '    above, write `[[that-slug]]` instead of plain text. Wraps the',
    '    surface form: `[[that-slug|inflected wording]]` when grammar or',
    '    declension needs a different display string than the title.',
    '  - Use ONLY slugs that appear in the candidate list. Do not invent',
    '    slugs for pages that are not listed — write plain text for those.',
    '  - Preserve every `[[slug]]` and `[[slug|display]]` already present',
    '    in the candidate body when you rewrite or merge: they are the',
    '    wiki\'s inline link graph and must survive edits.',
    '',
    'sectionHeading: the H2 the content lives under. Reuse an existing one',
    'when possible; otherwise pick a fitting new one.',
    '',
    'aliases: optional. ONLY add when the contribution names the topic',
    'differently than the page title (helps future lookups). Skip otherwise.',
    '',
    LANGUAGE_RULE,
    '',
    'Return JSON only:',
    '{"decisions":[',
    '  {"action":"insert","targetPageSlug":"...","newPageTitle":"...",',
    '   "sectionHeading":"...","markdown":"...","aliases":["..."]},',
    '  {"action":"rewrite_section","targetPageSlug":"...",',
    '   "sectionHeading":"...","sectionRewrite":"..."},',
    '  {"action":"skip_redundant","targetPageSlug":"...",',
    '   "sectionHeading":"...","redundantReason":"..."},',
    '  {"action":"merge_pages","targetPageSlug":"...",',
    '   "mergeFromSlugs":["...","..."],"mergedBody":"..."}',
    ']}',
    '',
    'Quality bar:',
    '  - Extract every durable fact, name, location, ownership, relationship,',
    '    decision, or correction a future reader could re-use, even when it',
    '    is embedded inside transient text. The wrapper does not disqualify',
    '    the fact.',
    '  - When the contribution states what the page already states, the',
    '    correct action is "skip_redundant". Do NOT re-insert the same fact.',
    '  - When the contribution and the page disagree, the correct action is',
    '    "rewrite_section" — never leave two contradictory sentences in a',
    '    section. Pick the better-supported claim.',
    '  - Each decision covers one distinct topic; emit multiple decisions',
    '    rather than packing unrelated facts into one block.',
    '  - Use {"decisions":[]} only when the contribution carries no durable',
    '    knowledge at all (greetings, acknowledgements, pure filler).',
  ].join('\n')

  // The contribution's title is often the title of the conversation it came
  // from; shown here it would bias page selection, so only the content goes in.
  const user = [
    'Existing pages (similarity is cosine similarity to the contribution, ≤1.0).',
    'Each page is shown with its current full body (truncated when long) so you',
    'can compare the new contribution against what is already there:',
    '',
    candidateBlock(args.candidates),
    '',
    `Contribution source: ${args.sourceKind}`,
    '',
    'Contribution content:',
    args.content.slice(0, MAX_CONTRIBUTION_CHARS),
  ].join('\n')
  return { system, user }
}

const indent = (text: string, prefix: string) =>
  text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : line))
    .join('\n')

/** Candidates best first; once the body budget is spent, later ones keep their header so their slug can still be chosen. */
export function candidateViews(candidates: CandidatePage[]): { id: string; text: string; whole: boolean }[] {
  const sorted = [...candidates].sort((a, b) => (b.similarity ?? -1) - (a.similarity ?? -1))
  let budget = CANDIDATE_BODY_TOTAL_CHARS
  return sorted.map((c, i) => {
    const sim = c.similarity == null ? '?' : c.similarity.toFixed(2)
    const aliases = c.aliases.length ? ` aliases=[${c.aliases.slice(0, 6).join(', ')}]` : ''
    const head = `${i + 1}. slug=${c.slug} title="${c.title}" similarity=${sim}${aliases}\n   summary: ${c.summary.trim().slice(0, 200)}`
    if (budget <= 0) return { id: c.id, text: `${head}\n   body: (omitted — token budget)`, whole: false }
    const body = c.body.trim()
    if (!body) return { id: c.id, text: `${head}\n   body: (empty)`, whole: true }
    const slice = Math.min(CANDIDATE_BODY_PER_PAGE_CHARS, budget)
    const shown = body.length > slice ? `${body.slice(0, slice)}\n…(truncated)` : body
    budget -= shown.length
    return { id: c.id, text: `${head}\n   body:\n${indent(shown, '     ')}`, whole: body.length <= slice }
  })
}

export function candidateBlock(candidates: CandidatePage[]): string {
  if (!candidates.length) return '(no existing pages yet)'
  return candidateViews(candidates)
    .map((view) => view.text)
    .join('\n\n')
}

export function identityCardPrompts(args: { title: string; body: string }): Prompts {
  const system = [
    'You are writing the identity card for one page in a tenant-internal wiki.',
    'Read the page title and current body, then produce 3–4 sentences of plain',
    'prose that answer:',
    '  - What subject is this page about? (the canonical name, if it appears)',
    '  - What type of thing is it? (entity / person / place / project /',
    '    product / concept / event / decision …)',
    '  - What kinds of facts belong on this page?',
    '',
    LANGUAGE_RULE,
    'Stay factual; do not introduce claims that',
    'are not present in the body. No headings, no JSON, no markdown lists —',
    'plain sentences only. No wikilinks: even if the body contains',
    '`[[slug]]` references, write the identity card as flat prose without',
    'them. Keep it under 400 characters.',
  ].join('\n')
  const body = args.body.trim()
  const shown = body.length > IDENTITY_CARD_BODY_BUDGET ? `${body.slice(0, IDENTITY_CARD_BODY_BUDGET)}\n…(truncated)` : body
  return { system, user: `Title: ${args.title}\n\nBody:\n${shown}` }
}

export function consolidationPrompts(args: { title: string; summary: string; body: string }): Prompts {
  const system = [
    'You consolidate ONE wiki page. The page has accumulated redundancy:',
    'the same fact repeated across multiple sections, aspect-named',
    'subsections that should have been H2s of this page, contradictions',
    'left side-by-side, body content that drifted out of any section.',
    '',
    'Produce ONE reorganized version of the page body that:',
    '',
    '  1. Preserves EVERY still-valid fact from the input. Do not drop',
    '     information. If two statements look redundant, keep the more',
    '     specific / more recent / better-sourced one.',
    '  2. Resolves contradictions by choosing the more specific / more',
    '     recent / better-sourced statement and dropping the other.',
    '  3. Organises content into coherent H2 sections (## Heading) —',
    '     one section per topic. No nested H2s, and no headings that',
    '     repeat the page subject next to an aspect; topic names are H2',
    '     headings. Aspect-named pseudo-sections collapse into the',
    '     parent section they describe.',
    '  4. PROVENANCE MARKERS — strictly append-only audit trail.',
    '     The page contains comment lines of the form',
    '       <!-- contrib:11111111-2222-3333-4444-555555555555 -->',
    '     EVERY single such marker that appears in the input MUST also',
    '     appear in the output. This is a hard requirement; the output',
    '     will be rejected if any input marker is missing. Rules:',
    '       a) When you keep a sentence as-is, keep its marker next to',
    '          it.',
    '       b) When you merge two redundant sentences into one, append',
    '          BOTH of their markers right after the kept sentence (one',
    '          per line). The marker travels with the *fact*, not with',
    '          the surface form.',
    '       c) When you drop a sentence as redundant or contradicted,',
    '          append its marker after the sentence that replaced or',
    '          supplanted it. Never silently drop a marker just because',
    '          you dropped its text.',
    '       d) Never invent new marker UUIDs. The set of UUIDs in the',
    '          output is exactly the set of UUIDs in the input.',
    '  5. WIKILINKS — preserve verbatim. The body may contain inline',
    '     wiki references of the form `[[slug]]` or `[[slug|display]]`.',
    '     They are the wiki\'s inline link graph and must survive',
    '     consolidation. Rules:',
    '       a) Every `[[slug]]` / `[[slug|display]]` token in the input',
    '          must still appear in the output (next to the sentence',
    '          whose meaning carries it). Do not strip them when',
    '          rewriting prose.',
    '       b) Do NOT invent new wikilinks here; consolidation only',
    '          restructures existing content and may not assume which',
    '          other pages exist.',
    '  6. Does NOT introduce new top-level subjects. This page is about',
    '     ONE entity (see Title + Summary below); everything in the',
    '     output stays scoped to that entity.',
    '  7. Outputs ONLY the new body markdown. No preamble, no commentary,',
    '     no code fence. Plain markdown with H2 (##) section headings.',
    '',
    LANGUAGE_RULE,
    '',
    'If the page already looks clean, return its body unchanged.',
  ].join('\n')
  const user = [`Page title: ${args.title}`, args.summary ? `Identity / summary: ${args.summary}` : null, '', 'Current body to consolidate:', '', args.body]
    .filter((line): line is string => line !== null)
    .join('\n')
  return { system, user }
}

export function digestPrompts(args: { fileName: string; text: string }): Prompts {
  const system = [
    'You distill ONE source document into a small set of wiki page',
    'proposals. The wiki is a knowledge graph of entities and topics;',
    'each page is a coherent, self-contained article about ONE subject.',
    '',
    'Produce JSON with this exact shape:',
    '',
    '  {',
    '    "summary": "1-2 sentence overview of the whole document",',
    `    "pages": [ { "title": "...", "content": "..." } ]   // 1..${DIGEST_MAX_PAGES} entries`,
    '  }',
    '',
    'Rules for the page proposals:',
    '',
    '  1. ONE topic per page. If the document covers several distinct',
    '     subjects, emit one page per subject. If the whole document is',
    '     about ONE thing, emit ONE page.',
    '  2. The page title is the entity / topic name. Use a short noun',
    '     phrase — no verbs, no "Information about X" / "X overview"',
    '     boilerplate, no suffix naming the source document.',
    '  3. The page content is markdown with H2 (##) section headings',
    '     for sub-aspects of the topic. Keep it concise — under',
    `     ${DIGEST_MAX_PAGE_CONTENT_CHARS} characters per page. This is`,
    '     a wiki summary, not a verbatim transcript: distill the key',
    '     facts, omit boilerplate, prefer specific over generic.',
    '  4. The original document stays available for retrieval. Do NOT',
    '     try to copy every paragraph; a downstream tool can fetch the',
    '     full text when a reader needs more detail. Your job is to',
    '     make the wiki INDEX precise enough that the right page is',
    '     found quickly.',
    '  5. Wiki pages are for tenant-specific knowledge. Skip a topic',
    '     ONLY when it carries no tenant-specific fact at all (a bare',
    '     generic category with nothing said about it). A well-known',
    '     public entity still earns a page the moment the document adds',
    '     a tenant-specific fact about it — who the internal contact is,',
    '     how to reach them, how it relates to the tenant.',
    '  6. When the source is a dense list of many similar entities,',
    '     prefer ONE grouped page with an H2 section per entity over one',
    '     page per line. Capture EVERY entry — never drop items to fit a',
    '     page-count or length budget; add more sections or grow the',
    '     grouped page instead.',
    '  7. Never return an empty pages array when the source carries any',
    '     concrete tenant-specific fact. A partial page always beats',
    '     discarding the knowledge.',
    '  8. Output ONLY the JSON object. No preamble, no commentary, no',
    '     code fence.',
    '',
    LANGUAGE_RULE,
  ].join('\n')
  const text = args.text.slice(0, DIGEST_MAX_INPUT_CHARS)
  const note =
    args.text.length > DIGEST_MAX_INPUT_CHARS
      ? `\n\n[Note: the document was truncated to the first ${DIGEST_MAX_INPUT_CHARS} characters for this digest. The full text remains available.]`
      : ''
  return { system, user: [`Source file: ${args.fileName}`, '', 'Extracted text:', '', text + note].join('\n') }
}
