export type Arg = { name: string; optional?: true; repeat?: true; also?: readonly string[] }
export type SheetFunction = { name: string; args: readonly Arg[] }

const a = (name: string): Arg => ({ name })
const opt = (name: string): Arg => ({ name, optional: true })
const more = (name: string): Arg => ({ name, repeat: true })
const pairs = (name: string, second: string): Arg => ({ name, repeat: true, also: [second] })
const fn = (name: string, ...args: Arg[]): SheetFunction => ({ name, args })

/**
 * The functions the cell editor offers. Argument names stay in the formula's
 * own language: BetterOffice reads and writes English function names only
 * (openooxml/betteroffice#3565), so a translated argument beside an English
 * name would read as a formula nobody can type.
 *
 * `tests/functions.test.ts` computes every one of them in the engine, so the
 * list never offers a function a cell would answer with #NAME?.
 */
export const FUNCTIONS: readonly SheetFunction[] = [
  fn('ABS', a('number')),
  fn('AND', more('logical')),
  fn('AVERAGE', more('number')),
  fn('AVERAGEA', more('value')),
  fn('AVERAGEIF', a('range'), a('criteria'), opt('average_range')),
  fn('AVERAGEIFS', a('average_range'), pairs('range', 'criteria')),
  fn('CEILING', a('number'), a('significance')),
  fn('CHOOSE', a('index'), more('value')),
  fn('CLEAN', a('text')),
  fn('CODE', a('text')),
  fn('COLUMN', opt('reference')),
  fn('COLUMNS', a('array')),
  fn('CONCAT', more('text')),
  fn('CONCATENATE', more('text')),
  fn('COUNT', more('value')),
  fn('COUNTA', more('value')),
  fn('COUNTBLANK', a('range')),
  fn('COUNTIF', a('range'), a('criteria')),
  fn('COUNTIFS', pairs('range', 'criteria')),
  fn('DATE', a('year'), a('month'), a('day')),
  fn('DATEDIF', a('start_date'), a('end_date'), a('unit')),
  fn('DATEVALUE', a('date_text')),
  fn('DAY', a('date')),
  fn('DAYS', a('end_date'), a('start_date')),
  fn('EDATE', a('start_date'), a('months')),
  fn('EOMONTH', a('start_date'), a('months')),
  fn('EXACT', a('text1'), a('text2')),
  fn('EXP', a('number')),
  fn('FIND', a('find_text'), a('within_text'), opt('start')),
  fn('FLOOR', a('number'), a('significance')),
  fn('FV', a('rate'), a('periods'), a('payment'), opt('present_value'), opt('type')),
  fn('HLOOKUP', a('lookup_value'), a('table'), a('row_index'), opt('match')),
  fn('HOUR', a('time')),
  fn('IF', a('test'), a('then'), opt('otherwise')),
  fn('IFERROR', a('value'), a('if_error')),
  fn('IFNA', a('value'), a('if_na')),
  fn('IFS', pairs('test', 'then')),
  fn('INDEX', a('array'), a('row'), opt('column')),
  fn('INDIRECT', a('reference')),
  fn('INT', a('number')),
  fn('ISBLANK', a('value')),
  fn('ISERR', a('value')),
  fn('ISERROR', a('value')),
  fn('ISNA', a('value')),
  fn('ISNUMBER', a('value')),
  fn('ISTEXT', a('value')),
  fn('LARGE', a('array'), a('k')),
  fn('LEFT', a('text'), opt('count')),
  fn('LEN', a('text')),
  fn('LOG', a('number'), opt('base')),
  fn('LOG10', a('number')),
  fn('LOWER', a('text')),
  fn('MATCH', a('lookup_value'), a('lookup_array'), opt('match')),
  fn('MAX', more('number')),
  fn('MEDIAN', more('number')),
  fn('MID', a('text'), a('start'), a('count')),
  fn('MIN', more('number')),
  fn('MINUTE', a('time')),
  fn('MOD', a('number'), a('divisor')),
  fn('MONTH', a('date')),
  fn('N', a('value')),
  fn('NETWORKDAYS', a('start_date'), a('end_date'), opt('holidays')),
  fn('NOT', a('logical')),
  fn('NOW'),
  fn('NPER', a('rate'), a('payment'), a('present_value'), opt('future_value'), opt('type')),
  fn('NPV', a('rate'), more('value')),
  fn('OFFSET', a('reference'), a('rows'), a('columns'), opt('height'), opt('width')),
  fn('OR', more('logical')),
  fn('PI'),
  fn('PMT', a('rate'), a('periods'), a('present_value'), opt('future_value'), opt('type')),
  fn('POWER', a('number'), a('power')),
  fn('PRODUCT', more('number')),
  fn('PROPER', a('text')),
  fn('PV', a('rate'), a('periods'), a('payment'), opt('future_value'), opt('type')),
  fn('RAND'),
  fn('RANDBETWEEN', a('bottom'), a('top')),
  fn('RANK', a('number'), a('range'), opt('order')),
  fn('REPLACE', a('old_text'), a('start'), a('count'), a('new_text')),
  fn('REPT', a('text'), a('count')),
  fn('RIGHT', a('text'), opt('count')),
  fn('ROUND', a('number'), a('digits')),
  fn('ROUNDDOWN', a('number'), a('digits')),
  fn('ROUNDUP', a('number'), a('digits')),
  fn('ROW', opt('reference')),
  fn('ROWS', a('array')),
  fn('SEARCH', a('find_text'), a('within_text'), opt('start')),
  fn('SECOND', a('time')),
  fn('SIGN', a('number')),
  fn('SMALL', a('array'), a('k')),
  fn('SQRT', a('number')),
  fn('STDEV', more('number')),
  fn('SUBSTITUTE', a('text'), a('old_text'), a('new_text'), opt('instance')),
  fn('SUBTOTAL', a('function_num'), more('range')),
  fn('SUM', more('number')),
  fn('SUMIF', a('range'), a('criteria'), opt('sum_range')),
  fn('SUMIFS', a('sum_range'), pairs('range', 'criteria')),
  fn('SUMPRODUCT', more('array')),
  fn('SWITCH', a('expression'), pairs('value', 'result')),
  fn('TEXT', a('value'), a('format')),
  fn('TEXTJOIN', a('separator'), a('ignore_empty'), more('text')),
  fn('TIME', a('hour'), a('minute'), a('second')),
  fn('TODAY'),
  fn('TRIM', a('text')),
  fn('TRUNC', a('number'), opt('digits')),
  fn('UPPER', a('text')),
  fn('VALUE', a('text')),
  fn('VAR', more('number')),
  fn('VLOOKUP', a('lookup_value'), a('table'), a('column_index'), opt('match')),
  fn('WEEKDAY', a('date'), opt('type')),
  fn('WEEKNUM', a('date'), opt('type')),
  fn('WORKDAY', a('start_date'), a('days'), opt('holidays')),
  fn('XLOOKUP', a('lookup_value'), a('lookup_array'), a('return_array'), opt('if_not_found')),
  fn('XMATCH', a('lookup_value'), a('lookup_array'), opt('match')),
  fn('YEAR', a('date')),
]

const BY_NAME = new Map(FUNCTIONS.map((f) => [f.name, f]))

export const functionNamed = (name: string): SheetFunction | null => BY_NAME.get(name.toUpperCase()) ?? null

/** An argument as both the list and the hint write it: `[sum_range]` optional, `number…` repeating, `range, criteria, …` a repeating group. */
export const argText = (arg: Arg): string => {
  if (arg.also) return `${[arg.name, ...arg.also].join(', ')}, \u2026`
  return arg.optional ? `[${arg.name}]` : arg.repeat ? `${arg.name}\u2026` : arg.name
}

/** `SUMIF(range, criteria, [sum_range])`, the way the hint and the list show it. */
export const signature = (f: SheetFunction): string => `${f.name}(${f.args.map(argText).join(', ')})`
