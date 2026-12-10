export const LEASE_MS = 30_000
export const TICK_CLAIM_MS = 45_000
export const REPORT_LEASE_MS = 5 * 60_000
export const MAX_TICKS_PER_MINUTE = 6
export const RATE_WINDOW_MS = 60_000
export const COOLDOWN_MS = 45_000
export const COOLDOWN_LINES = 4

export type WriterLease = {
  writer: string | null | undefined
  writerUntil: string | null | undefined
}

export type TickClaim = {
  tickClaim: string | null | undefined
  tickUntil: string | null | undefined
}

export type ReportLease = {
  reportClaim: string | null | undefined
  reportUntil: string | null | undefined
}

function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

export function isLeaseActive(lease: WriterLease, nowMs: number): boolean {
  if (!lease.writer) return false
  const until = parseMs(lease.writerUntil)
  return until !== null && until > nowMs
}

export function canWrite(lease: WriterLease, writer: string, nowMs: number): boolean {
  if (!writer) return false
  return lease.writer === writer && isLeaseActive(lease, nowMs)
}

export function canClaimWriter(lease: WriterLease, nowMs: number): boolean {
  return !isLeaseActive(lease, nowMs)
}

export function nextLeaseUntil(nowMs: number): string {
  return new Date(nowMs + LEASE_MS).toISOString()
}

export function isTickClaimed(claim: TickClaim, nowMs: number): boolean {
  if (!claim.tickClaim) return false
  const until = parseMs(claim.tickUntil)
  return until !== null && until > nowMs
}

export function nextTickUntil(nowMs: number): string {
  return new Date(nowMs + TICK_CLAIM_MS).toISOString()
}

export function isReportLeaseActive(lease: ReportLease, nowMs: number): boolean {
  if (!lease.reportClaim) return false
  const until = parseMs(lease.reportUntil)
  return until !== null && until > nowMs
}

export function canClaimReport(lease: ReportLease, nowMs: number): boolean {
  return !isReportLeaseActive(lease, nowMs)
}

export function nextReportLeaseUntil(nowMs: number): string {
  return new Date(nowMs + REPORT_LEASE_MS).toISOString()
}

export function pruneTickWindow(ticks: readonly number[] | null | undefined, nowMs: number): number[] {
  if (!Array.isArray(ticks)) return []
  const cutoff = nowMs - RATE_WINDOW_MS
  return ticks.filter((t) => typeof t === 'number' && Number.isFinite(t) && t > cutoff)
}

export function checkRateLimit(
  ticks: readonly number[] | null | undefined,
  nowMs: number,
): { allowed: boolean; nextTicks: number[] } {
  const recent = pruneTickWindow(ticks, nowMs)
  if (recent.length >= MAX_TICKS_PER_MINUTE) {
    return { allowed: false, nextTicks: recent }
  }
  return { allowed: true, nextTicks: [...recent, nowMs] }
}

/**
 * Automatic ticks wait until BOTH 45 s and 4 new lines have passed since the last shown card.
 * Manual requests ("Next question") skip the cool-down.
 */
export function checkCooldown(params: {
  manual: boolean
  lastCardAt: string | null | undefined
  lastCardSeq: number | null | undefined
  currentSeq: number
  nowMs: number
}): boolean {
  if (params.manual) return true
  const lastAtMs = parseMs(params.lastCardAt)
  if (lastAtMs === null || params.lastCardSeq == null) return true
  const elapsedOk = params.nowMs - lastAtMs >= COOLDOWN_MS
  const linesOk = params.currentSeq - params.lastCardSeq >= COOLDOWN_LINES
  return elapsedOk && linesOk
}
