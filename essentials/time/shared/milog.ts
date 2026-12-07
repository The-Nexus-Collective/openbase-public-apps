/** What Time calls at Payroll data (payroll-facts@1); `ctx.formats` has this shape. */
export type PayrollFacts = {
  call(format: 'payroll-facts@1', action: 'minimumWageRecords', input: { employment: string; on: string }): Promise<{ status: 'ok'; result: Record<string, unknown> } | { status: 'none' }>
}

/**
 * Whether Payroll data says MiLoG § 17 records are required for any of the employments on a day (T7, G9):
 * a mini or short-term job, or a legal entity in a § 2a SchwarzArbG sector, unless the MiLoDokV pay exception
 * applies (`above-threshold`, `above-threshold-year`); pay it cannot read counts as required. False where it
 * does not answer, does not know or refuses: HR's flag decides then. HR's flag also overrides a `false`, e.g.
 * for a month without pay or a case Payroll data does not see.
 */
export async function recordsRequired(formats: PayrollFacts, employments: readonly string[], on: string): Promise<boolean> {
  for (const employment of employments) {
    try {
      const res = await formats.call('payroll-facts@1', 'minimumWageRecords', { employment, on })
      if (res.status === 'ok' && res.result.known === true && res.result.required === true) return true
    } catch {
      // A holder that refuses (Time not allowed yet) answers nothing.
    }
  }
  return false
}
