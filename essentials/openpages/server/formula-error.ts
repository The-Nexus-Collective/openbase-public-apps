import { formulaProblemKey, formulaProblemText, formulaWords, type FormulaErrorCode, type FormulaParams, type FormulaProblem } from '../shared/formula-words'

export class FormulaError extends Error {
  constructor(
    readonly code: FormulaErrorCode,
    readonly params: FormulaParams = {},
  ) {
    super(formulaProblemText(formulaWords.en, { code, params }))
  }

  problem(where?: string): FormulaProblem {
    return { code: this.code, params: this.params, ...(where ? { where } : {}) }
  }

  key(where?: string): string {
    return formulaProblemKey(this.problem(where))
  }
}
