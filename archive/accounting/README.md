# Accounting

Archived source for the withdrawn OpenBase.one PLN ledger. Accounting is outside the Essentials publication pipeline. See the [domain rules](domain.md) and [confirmed design](design.json). Use synthetic data for the pilot. Accounting does not initiate transfers, submit invoices to KSeF or file tax returns.

## Using this increment

1. A workspace administrator creates books and becomes their owner. In **Manage access**, assign accountants and read-only reviewers per company. Use the app's reviewer list for company-specific access. The platform auditor grant applies across the app.
2. An accountant opens a calendar month. In **Journal**, use **New journal entry** for opening balances or general postings. Enter 2 to 20 lines with equal debits and credits. When monthly numbering is enabled, the limit is 19 lines. The original document reference identifies a manual posting within the month.
3. In **Supplier documents**, enter an invoice, its net and VAT amounts and an optional file. Open the document to approve it. Open it again to post. Use the posted invoice's row menu for a credit note in the same month.
4. In **Customer invoices**, choose **New customer invoice** and enter the customer, reference, date, net and VAT. The accountant opens the draft to approve it and opens the approved invoice to post it. Posting records receivables, revenue and any output VAT in a single balanced journal entry.
5. For a posted invoice, choose **Record payment** to record money already received. Supply a payment reference unique to the company and month. Accept the full remaining amount or enter a smaller one. The invoice shows the amount paid and the remaining balance from the journal. This action never initiates a bank transfer.
6. Review the **Trial balance** for opening amounts, period movements and closing balances. To correct a posting, use a journal row's menu and provide a reason. The entire posting is reversed. Reverse linked supplier credits before reversing a purchase. Reverse receipts before reversing a sale. Reversing a receipt restores the amount due.
7. Close a month only when finished. Closing is permanent. An approval racing with a close can leave a frozen draft without an approval receipt. It cannot be posted. If the month remains open, refresh and retry approval.

## Document identity and scope

When an organization is selected, the app remembers the name shown on the document and identifies the organization by its shared reference. Renaming an organization leaves existing documents unchanged. Each company checks document numbers separately for purchases and sales. A linked supplier's old name-based keys are checked without rewriting them. Manually entered parties retain name-based matching.

The customer workflow uses one PLN total for net and one for VAT. An invoice and its receipts belong to the same month. Customer invoice numbering is manual. Payment terms, aging, printed invoices, customer credit notes and automated supplier settlement are outside this increment.

Automatic sales and purchase postings still use the built-in accounts. Opening balances are manual for each month. Supplier purchases assume an expense and fully deductible input VAT entered by the operator. This increment does not file taxes, send documents, import bank statements or implement automatic reconciliation.

## Company accounts

In **Chart of accounts**, paste a CSV with the header `id,code,name` and an optional `name@pl` column. Leave the comparison field blank to check against the company’s saved accounts. A pasted comparison is for preview only.

Choose **Check accounts**. Resolve every blocked row before saving. Codes keep leading zeroes, and a repeated import of unchanged accounts adds nothing. Duplicate codes or external IDs, changed names and conflicting settings block the whole import.

With an open month selected, choose **Save new accounts** to add accounts to the company’s chart. Choose **Use for this month** to make the latest saved version available for manual journal entries and opening balances. Each month retains its own version. Closed months keep their original accounts and labels.

### Groups and account changes

Choose **Account groups** to create a group with a stable code or to rename or move a group. Select a parent or keep the group at the top level. **Edit accounts** lets you assign a group, change the display name and its optional Polish translation, or mark an account inactive. Neither a code nor its source ID can be changed this way. Reimporting the original source preserves the edits.

Each save creates a company version when the settings change. Select **Use for this month** to adopt it. The journal keeps each posting’s original name and group path, including on reversal. The trial balance groups amounts by stable account code and shows the month’s selected name, group path and inactive status. Inactive accounts retain their balances and support corrections. Reactivate an account in a new version to use it for new entries.

### Monthly numbering

Under **Journal numbers**, enter a prefix and save it, then apply that version to the open month. Opening and general entries share a series per company and month. For example, the first number with prefix `GJ` in January 2026 is `GJ/2026-01/0001`. Every line of the entry carries the same number in the journal. Keep the document reference on a retry. Changing the prefix continues the series, and earlier numbers stay intact. The sequence starts again in a new month. Invoices and bank receipts retain their separate references.

The platform assigns one number in the same transaction as the journal lines. This uses one of the 20 available records, leaving up to 19 financial lines. Reversing a numbered entry issues a new number with the original prefix. Entries posted without numbering remain unnumbered on reversal. A new numbered entry cannot be made from an outdated chart selection.

## Incoming bank receipts

If a manual receipt resembles an existing movement, **Record payment** shows the movement amount, the amount applied to this invoice and any cash still in clearing. **Use this movement** saves the new reference and preserves the allocations. **Confirm a separate payment** records another receipt. A change to the journal invalidates an outstanding choice.

For manual calls to `allocatePayment`, use `resolution: "review"`. If the result has `requiresResolution: true`, keep the input unchanged and pass its `version` as `reviewVersion`. Send `resolution: "existing"` with the selected candidate’s `movementId` in `selectedMovement`, or `resolution: "separate"` after an explicit confirmation. A matching request that omits the choice is refused with HTTP 409.

The native ledger accepts incoming PLN matches through `reconcileReceipt({ book, period, bankAccount, line, matches })`. Supply the original statement line and its decisions from the banking component’s `delta.history`. Send one line at a time with up to six decisions. The first allocation can use two entries for the movement itself, leaving room for six decisions of three entries each in a single 20-entry transition. Skip empty batches.

- Reuse the provider’s line ID within the company and bank account. Each match has its own ID, invoice ID in `documentId`, and positive PLN amount. The invoice, customer, account scope, day and open month are checked against the native records.
- To link a receipt already posted by `allocatePayment`, use the returned `allocationId` as `receiptId`. The native action also accepts the prior `receiptOperation`. Older manual receipts belong to the primary account, identified as `primary`. Matching date, party and amount requires explicit selection. An existing receipt keeps its cash and invoice entries.
- A new movement posts the full bank debit once. Remaining funds stay in clearing until assigned. A retry sends the same IDs and values. The response includes the original movement ID and the amount still unallocated. A key reservation may survive interruption before posting. It carries no amount and can be reused in the same month.
- The book owner can use an `undo` decision with a new ID, the original `matchId` and a reason. The receipt stays in the bank and the corrected amount returns to clearing. Use a fresh match ID to assign it again. `receiptHistory` returns the ordered decisions for the company, month, bank account and statement line, including corrections.

This is a ledger interface. Statement import, transfers, supplier-side matching and foreign exchange are separate. No bank service is contacted.

## Verification

Run `npm run typecheck` and `npm run build` in the app directory. The scenarios in `tests/` use SDK test identities and require an isolated Openbase test gateway and database. A standalone Vite build exercises compilation only.

- `tests/app.test.ts` covers supplier documents, posting retries, reversals, credits, the month-end race and the OPEN-386 synthetic month. The sale and collection use customer invoice actions. The supplier payment and refund use manual entries. The 17-line fixture has PLN 787.20 in movements and PLN 1,246.00 in closing balances on each side.
- `tests/linked-suppliers.test.ts` covers renamed suppliers, namesakes, manual names, duplicate references and company boundaries.
- `tests/sales.test.ts` covers approval, posting, collections, access, concurrent retries, remaining balances and reversals. The native worker bundles an unchanged copy of the independently maintained receivables module in `server/receivables.ts`.
- `tests/access.test.ts` covers company boundaries, protected actions and direct transitions, approval after closing, and revocation including the source file.
- `tests/statement-first.test.ts` covers ambiguous manual receipts, explicit choices, corrections and simultaneous actions.
- `tests/account-charts.test.ts` covers company charts, exact codes, conflicting imports, month selection and preserved closed reports.
- `tests/chart-settings.test.ts` and `tests/journal-numbers.test.ts` cover hierarchy, historical labels, inactive accounts, monthly numbering, concurrent changes and corrections.
- `tests/limits.test.ts` covers the atomic limit, an oversized posting, bad accounts and a one-grosz imbalance.

For a local regression run, copy this directory to `essentials/accounting` in a disposable checkout, then run `bash scripts/essentials/test.sh accounting` from its root. Keep the copy out of commits. The [Essentials guide](../../essentials/README.md) describes the test environment.
