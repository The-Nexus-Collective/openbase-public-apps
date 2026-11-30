// The search vocabulary of the people-search provider (Apollo): its seniority
// values, the LinkedIn industry taxonomy it files companies under and its
// employee ranges. Lists, labels and the plain-words description are shared
// by the server and the screens.

export const SENIORITIES = ['owner', 'founder', 'c_suite', 'partner', 'vp', 'head', 'director', 'manager', 'senior', 'entry', 'intern'] as const
export type Seniority = (typeof SENIORITIES)[number]

export const SENIORITY_LABELS: Record<Seniority, string> = {
  owner: 'Owners',
  founder: 'Founders',
  c_suite: 'Executives (C-level)',
  partner: 'Partners',
  vp: 'Vice presidents',
  head: 'Heads of department',
  director: 'Directors',
  manager: 'Managers',
  senior: 'Senior specialists',
  entry: 'Entry level',
  intern: 'Interns',
}

export const COMPANY_SIZES = ['s1_10', 's11_50', 's51_200', 's201_500', 's501_1000', 's1001_5000', 's5001_10000', 's10001_plus'] as const
export type CompanySize = (typeof COMPANY_SIZES)[number]

export const COMPANY_SIZE_LABELS: Record<CompanySize, string> = {
  s1_10: '1–10',
  s11_50: '11–50',
  s51_200: '51–200',
  s201_500: '201–500',
  s501_1000: '501–1,000',
  s1001_5000: '1,001–5,000',
  s5001_10000: '5,001–10,000',
  s10001_plus: 'over 10,000',
}

const EMPLOYEE_RANGES: Record<CompanySize, string> = {
  s1_10: '1,10',
  s11_50: '11,50',
  s51_200: '51,200',
  s201_500: '201,500',
  s501_1000: '501,1000',
  s1001_5000: '1001,5000',
  s5001_10000: '5001,10000',
  s10001_plus: '10001,1000000',
}

export function employeeRange(size: CompanySize): string {
  return EMPLOYEE_RANGES[size]
}

export function companySizeOf(employees: number | null | undefined): CompanySize | null {
  if (typeof employees !== 'number' || !Number.isFinite(employees) || employees < 1) return null
  for (const size of COMPANY_SIZES) {
    const [min, max] = EMPLOYEE_RANGES[size].split(',').map(Number)
    if (employees >= min! && employees <= max!) return size
  }
  return 's10001_plus'
}

export const INDUSTRIES = [
  'Accounting',
  'Airlines/Aviation',
  'Alternative Dispute Resolution',
  'Alternative Medicine',
  'Animation',
  'Apparel & Fashion',
  'Architecture & Planning',
  'Arts and Crafts',
  'Automotive',
  'Aviation & Aerospace',
  'Banking',
  'Biotechnology',
  'Broadcast Media',
  'Building Materials',
  'Business Supplies and Equipment',
  'Capital Markets',
  'Chemicals',
  'Civic & Social Organization',
  'Civil Engineering',
  'Commercial Real Estate',
  'Computer & Network Security',
  'Computer Games',
  'Computer Hardware',
  'Computer Networking',
  'Computer Software',
  'Construction',
  'Consumer Electronics',
  'Consumer Goods',
  'Consumer Services',
  'Cosmetics',
  'Dairy',
  'Defense & Space',
  'Design',
  'E-Learning',
  'Education Management',
  'Electrical/Electronic Manufacturing',
  'Entertainment',
  'Environmental Services',
  'Events Services',
  'Executive Office',
  'Facilities Services',
  'Farming',
  'Financial Services',
  'Fine Art',
  'Fishery',
  'Food & Beverages',
  'Food Production',
  'Fund-Raising',
  'Furniture',
  'Gambling & Casinos',
  'Glass, Ceramics & Concrete',
  'Government Administration',
  'Government Relations',
  'Graphic Design',
  'Health, Wellness and Fitness',
  'Higher Education',
  'Hospital & Health Care',
  'Hospitality',
  'Human Resources',
  'Import and Export',
  'Individual & Family Services',
  'Industrial Automation',
  'Information Services',
  'Information Technology and Services',
  'Insurance',
  'International Affairs',
  'International Trade and Development',
  'Internet',
  'Investment Banking',
  'Investment Management',
  'Judiciary',
  'Law Enforcement',
  'Law Practice',
  'Legal Services',
  'Legislative Office',
  'Leisure, Travel & Tourism',
  'Libraries',
  'Logistics and Supply Chain',
  'Luxury Goods & Jewelry',
  'Machinery',
  'Management Consulting',
  'Maritime',
  'Market Research',
  'Marketing and Advertising',
  'Mechanical or Industrial Engineering',
  'Media Production',
  'Medical Devices',
  'Medical Practice',
  'Mental Health Care',
  'Military',
  'Mining & Metals',
  'Motion Pictures and Film',
  'Museums and Institutions',
  'Music',
  'Nanotechnology',
  'Newspapers',
  'Non-Profit Organization Management',
  'Oil & Energy',
  'Online Media',
  'Outsourcing/Offshoring',
  'Package/Freight Delivery',
  'Packaging and Containers',
  'Paper & Forest Products',
  'Performing Arts',
  'Pharmaceuticals',
  'Philanthropy',
  'Photography',
  'Plastics',
  'Political Organization',
  'Primary/Secondary Education',
  'Printing',
  'Professional Training & Coaching',
  'Program Development',
  'Public Policy',
  'Public Relations and Communications',
  'Public Safety',
  'Publishing',
  'Railroad Manufacture',
  'Ranching',
  'Real Estate',
  'Recreational Facilities and Services',
  'Religious Institutions',
  'Renewables & Environment',
  'Research',
  'Restaurants',
  'Retail',
  'Security and Investigations',
  'Semiconductors',
  'Shipbuilding',
  'Sporting Goods',
  'Sports',
  'Staffing and Recruiting',
  'Supermarkets',
  'Telecommunications',
  'Textiles',
  'Think Tanks',
  'Tobacco',
  'Translation and Localization',
  'Transportation/Trucking/Railroad',
  'Utilities',
  'Venture Capital & Private Equity',
  'Veterinary',
  'Warehousing',
  'Wholesale',
  'Wine and Spirits',
  'Wireless',
  'Writing and Editing',
] as const

const INDUSTRY_BY_NAME = new Map<string, string>(INDUSTRIES.map((label) => [industryKey(label), label]))

const INDUSTRY_ALIASES: Record<string, string> = {
  'it services': 'Information Technology and Services',
  'information technology': 'Information Technology and Services',
  it: 'Information Technology and Services',
  software: 'Computer Software',
  saas: 'Computer Software',
  cybersecurity: 'Computer & Network Security',
  finance: 'Financial Services',
  fintech: 'Financial Services',
  'asset management': 'Investment Management',
  'private equity': 'Venture Capital & Private Equity',
  'venture capital': 'Venture Capital & Private Equity',
  healthcare: 'Hospital & Health Care',
  'health care': 'Hospital & Health Care',
  manufacturing: 'Mechanical or Industrial Engineering',
  advertising: 'Marketing and Advertising',
  marketing: 'Marketing and Advertising',
  logistics: 'Logistics and Supply Chain',
  'supply chain': 'Logistics and Supply Chain',
  energy: 'Oil & Energy',
  consulting: 'Management Consulting',
  recruiting: 'Staffing and Recruiting',
  staffing: 'Staffing and Recruiting',
  legal: 'Legal Services',
  pharma: 'Pharmaceuticals',
  biotech: 'Biotechnology',
  medtech: 'Medical Devices',
  telecom: 'Telecommunications',
  ecommerce: 'Internet',
  'e-commerce': 'Internet',
}

// Apollo writes some industries with "&" where LinkedIn writes "and"; both
// spellings name the same industry.
function industryKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ')
}

/** The industry as listed in `INDUSTRIES`, or null for a name outside the taxonomy. Unknown names are dropped, never guessed. */
export function normalizeIndustry(input: unknown): string | null {
  if (typeof input !== 'string' || !input.trim()) return null
  const key = industryKey(input)
  return INDUSTRY_BY_NAME.get(key) ?? INDUSTRY_ALIASES[key] ?? null
}

/** The spellings the provider may file an industry under, for its exact-match filter, which matches any of them. */
export function industrySpellings(label: string): string[] {
  const lower = label.toLowerCase()
  return [...new Set([lower, lower.replace(/ and /g, ' & '), lower.replace(/ & /g, ' and ')])]
}

export function matchesAnyIndustry(companyIndustry: string | null | undefined, wanted: readonly string[]): boolean {
  if (wanted.length === 0 || !companyIndustry) return true
  const key = industryKey(companyIndustry)
  return wanted.some((label) => industryKey(label) === key)
}

export function normalizeSeniority(input: unknown): Seniority | null {
  if (typeof input !== 'string') return null
  const key = input.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if ((SENIORITIES as readonly string[]).includes(key)) return key as Seniority
  const aliases: Record<string, Seniority> = { c_level: 'c_suite', executive: 'c_suite', chief: 'c_suite', vice_president: 'vp', head_of: 'head', junior: 'entry' }
  return aliases[key] ?? null
}

// Apollo's title filter is a loose keyword search ("CFO" also finds "C-Suite
// Office Manager"). Results are kept only when a requested title matches on
// whole words, with common executive abbreviations expanded both ways.
const TITLE_ABBREVIATIONS: ReadonlyArray<readonly [string, string]> = [
  ['ceo', 'chief executive officer'],
  ['cfo', 'chief financial officer'],
  ['coo', 'chief operating officer'],
  ['cto', 'chief technology officer'],
  ['cmo', 'chief marketing officer'],
  ['cio', 'chief information officer'],
  ['cro', 'chief revenue officer'],
  ['cso', 'chief sales officer'],
  ['chro', 'chief human resources officer'],
  ['cpo', 'chief product officer'],
  ['cdo', 'chief data officer'],
  ['ciso', 'chief information security officer'],
  ['cco', 'chief customer officer'],
  ['vp', 'vice president'],
  ['svp', 'senior vice president'],
  ['evp', 'executive vice president'],
  ['md', 'managing director'],
  ['gm', 'general manager'],
  ['hr', 'human resources'],
  ['it', 'information technology'],
]

const TITLE_STOPWORDS = new Set(['a', 'an', 'and', 'at', 'for', 'in', 'of', 'or', 'the', 'to'])

function titleWords(raw: string): string {
  return ` ${raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
}

function titleVariants(raw: string): string[] {
  const base = titleWords(raw)
  const variants = new Set([base])
  for (const [abbr, long] of TITLE_ABBREVIATIONS) {
    if (base.includes(` ${abbr} `)) variants.add(base.split(` ${abbr} `).join(` ${long} `))
    if (base.includes(` ${long} `)) variants.add(base.split(` ${long} `).join(` ${abbr} `))
  }
  return [...variants]
}

function meaningful(words: string): string[] {
  return words.trim().split(' ').filter((w) => w && !TITLE_STOPWORDS.has(w))
}

function allWordsIn(a: string, b: string): boolean {
  const wanted = meaningful(a)
  if (wanted.length === 0) return false
  const have = new Set(meaningful(b))
  return wanted.every((w) => have.has(w))
}

export function matchesAnyTitle(personTitle: string | null | undefined, wanted: readonly string[]): boolean {
  if (wanted.length === 0) return true
  if (!personTitle?.trim()) return false
  const person = titleVariants(personTitle)
  return wanted.some((title) =>
    titleVariants(title).some((w) => person.some((p) => p.includes(w) || allWordsIn(w, p) || allWordsIn(p, w))),
  )
}

export type SearchCriteria = {
  titles: string[]
  seniorities: Seniority[]
  industries: string[]
  locations: string[]
  companySizes: CompanySize[]
}

export const CRITERIA_LIMITS = { titles: 25, locations: 20, industries: 20 } as const

function texts(raw: unknown, max: number, maxLength: number): string[] {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\n]/) : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (typeof item !== 'string') continue
    const value = item.trim().replace(/\s+/g, ' ').slice(0, maxLength)
    const key = value.toLowerCase()
    if (!value || seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= max) break
  }
  return out
}

/** Criteria from untrusted input (a form, a model's answer): unknown seniorities, industries and sizes are dropped, lists are capped. */
export function normalizeCriteria(raw: {
  titles?: unknown
  seniorities?: unknown
  industries?: unknown
  locations?: unknown
  companySizes?: unknown
}): SearchCriteria {
  const seniorities = [...new Set((Array.isArray(raw.seniorities) ? raw.seniorities : []).map(normalizeSeniority).filter((s): s is Seniority => s !== null))]
  const industries = [...new Set(texts(raw.industries, 60, 120).map(normalizeIndustry).filter((i): i is string => i !== null))].slice(0, CRITERIA_LIMITS.industries)
  const companySizes = COMPANY_SIZES.filter((s) => Array.isArray(raw.companySizes) && raw.companySizes.includes(s))
  return {
    titles: texts(raw.titles, CRITERIA_LIMITS.titles, 100),
    seniorities,
    industries,
    locations: texts(raw.locations, CRITERIA_LIMITS.locations, 100),
    companySizes,
  }
}

export function hasCriteria(c: SearchCriteria): boolean {
  return c.titles.length > 0 || c.seniorities.length > 0
}

function joinOr(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

/** What the search looks for, in one plain sentence. */
export function describeSearch(c: SearchCriteria): string {
  const who = c.titles.length > 0 ? `People working as ${joinOr(c.titles)}` : c.seniorities.length > 0 ? joinOr(c.seniorities.map((s) => SENIORITY_LABELS[s])) : 'People'
  const level = c.titles.length > 0 && c.seniorities.length > 0 ? ` (${joinOr(c.seniorities.map((s) => SENIORITY_LABELS[s].toLowerCase()))})` : ''
  const size = c.companySizes.length > 0 ? ` at companies with ${joinOr(c.companySizes.map((s) => COMPANY_SIZE_LABELS[s]))} employees` : ' at companies of any size'
  const industry = c.industries.length > 0 ? ` in ${joinOr(c.industries)}` : ''
  const place = c.locations.length > 0 ? `, based in ${joinOr(c.locations)}` : ''
  return `${who}${level}${size}${industry}${place}, with a business email address.`
}
