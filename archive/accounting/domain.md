# Domain

Design version 7, status: confirmed.

Company books in PLN for Poland. Accountants register and approve supplier and customer invoices, post balanced entries, apply receipts, reverse postings and close a month. Assigned reviewers can read the journal and trial balance. No payments, tax filings or invoices are sent.

## Rules

- **R1** Only an administrator creates books. The owner names operators and read-only reviewers. A removed person loses access.
  - Enforced by: createBook, setAccess, books.access
- **R2** Only book operators can open or close a month. Once closed, that period rejects every new posting.
  - Enforced by: openPeriod, periods.close, periods.lifecycle
- **R3** Each journal posting balances exactly in PLN and has 2 to 20 financial lines, or 2 to 19 for a numbered entry. The whole posting or nothing is recorded.
  - Enforced by: postEntry, periods.book, ledger.journal
- **R4** An approved supplier document is immutable. Within a book a supplier's document number is unique by organization reference, or by the recorded name for manual suppliers. A credit must use the same supplier identity. Renaming a linked organization preserves the original invoice. A credit must refer to a posted original in this month and cannot exceed its remaining net or VAT. Reverse any credits before reversing the invoice. A lock freezes the source file. Only an approval receipt committed while the period is open authorizes posting.
  - Enforced by: registerBill, bills.unique(book,identity), bills.lifecycle, postBill, reversePosting, approveBill, periods.approve, approvals.journal
- **R5** Posting and reversal use a stable operation ID inside the period version check. Each correction reverses an entire posting only once.
  - Enforced by: postBill, reversePosting, periods.book
- **R6** Only assigned readers can read the journal and balances. Direct manipulation of lines or the period is forbidden.
  - Enforced by: report, ledger.access, periods.access, bills.access
- **R7** Totals use signed decimal journal lines. Opening balances are separate from period movements.
  - Enforced by: report, ledger.amount
- **R8** Customer invoices belong to one company and month. Only accountants for those books may register, approve or post them. Each customer and document number is unique in the book. Only an approved invoice posts and its original values remain unchanged.
  - Enforced by: registerInvoice, invoices.unique(book,identity), invoices.access, approveInvoice, periods.approve, invoiceApprovals.journal, postInvoice, salesReport
- **R9** An unlinked manual payment uses a unique reference within the company and month. Identified bank receipts use the company, account and movement ID. The journal determines the amount due. Reverse payments before reversing an invoice. Closed months reject new entries.
  - Enforced by: allocatePayment, periods.book, ledger.journal, reversePosting, salesReport
- **R10** One bank movement belongs to a company and bank account across all months. Allocation decisions have separate IDs. A prior receipt requires an explicit link without reposting cash. New movements put the full receipt in clearing and release only the allocated amounts. Corrections by the book owner restore clearing and preserve history. The open month version protects the entire posting.
  - Enforced by: bankKeys.unique(book,bankAccount,movementId), bankDecisions.journal, reconcileReceipt, receiptHistory, periods.book, ledger.journal
- **R11** When a manual receipt may describe cash already posted, an operator must select the existing movement or confirm a separate payment against the current month version. Selection leaves balances unchanged. Closed months reject new choices.
  - Enforced by: allocatePayment, paymentReferences.journal, periods.book
- **R12** An accountant may add accounts with unique codes and source IDs to a company chart. Conflicting rows block the entire import. A month can adopt the saved chart only while open. Manual entries can use only built-in accounts and that month’s selected codes.
  - Enforced by: saveChart, accountCharts.unique(book,revision), periods.configure, applyChart, postEntry
- **R13** An accountant may reorganize groups, change display names and deactivate or reactivate accounts through new company versions. Groups require valid acyclic parent relationships. Inactive accounts reject new postings. Prior labels, balances, retries and reversals remain available.
  - Enforced by: setAccountGroup, changeAccount, applyChart, postEntry, ledger.journal
- **R14** A configured prefix enables one sequence per company and month for manual opening and general journal entries. A numbered posting or reversal and its sequence record commit together. Document references remain the retry keys.
  - Enforced by: setJournalPrefix, postEntry, reversePosting, journalNumbers.serial, journalNumbers.journal, periods.book

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1)

- Given an administrator
- When they open books and select a reviewer
- Then only named people can open those books
- Covers: createBook, setAccess, periodList

### S2 (R1) - refused

- Given a regular member
- When they try to create books
- Then creation is refused
- Covers: createBook

### S3 (R2)

- Given an open month
- When the operator closes it
- Then the month becomes permanently closed
- Covers: openPeriod, closePeriod, periods.close

### S4 (R2) - refused

- Given a closed period and a reviewer
- When a reviewer closes or an operator posts late
- Then both changes are denied
- Covers: periods.close, closePeriod, periods.book, postEntry

### S5 (R3)

- Given a balanced entry of twenty lines
- When an operator posts it
- Then all twenty are recorded together
- Covers: postEntry, periods.book

### S6 (R3) - refused

- Given a 21-line posting
- When an operator attempts it
- Then no line or version change is committed
- Covers: postEntry, periods.book

### S7 (R3) - refused

- Given a difference of one grosz
- When an operator posts
- Then nothing is written
- Covers: postEntry

### S8 (R4)

- Given a PLN 100 net and PLN 23 VAT invoice
- When it is registered, approved and posted
- Then three lines balance and its source is preserved
- Covers: registerBill, postBill, bills.lock, periods.approve, approveBill

### S9 (R4) - refused

- Given the same bill number and supplier in one book
- When two callers register it together
- Then one registration succeeds and one is refused
- Covers: registerBill

### S10 (R5)

- Given an approved invoice
- When two users post it and a caller retries
- Then one posting is visible
- Covers: postBill, periods.book

### S11 (R5)

- Given a posted bill
- When the operator reverses it twice
- Then each original line has one linked opposite line
- Covers: reversePosting

### S12 (R6)

- Given two companies with postings
- When a reviewer opens their assigned company
- Then only that company is returned
- Covers: report

### S13 (R6) - refused

- Given a reviewer and an unrelated company
- When the reviewer requests other records or tries direct changes
- Then access and writes are refused
- Covers: report, periods.book, periods.close, bills.lock, periods.approve, approveBill

### S14 (R7)

- Given seven illustrative events including a linked supplier credit, an approved customer invoice and its payment
- When the month is summarized
- Then 17 journal lines record PLN 787.20 in movements on each side and closing balances total PLN 1246 per side
- Covers: report, postEntry, postBill, registerBill, registerInvoice, approveInvoice, postInvoice, allocatePayment

### S15 (R1)

- Given no contract holder
- When someone looks up a supplier
- Then manual entry remains available
- Covers: partners

### S16 (R2)

- Given a posting and a close in flight
- When the operations race
- Then the journal reflects only a complete posting before close or none
- Covers: postEntry, closePeriod

### S17 (R4) - refused

- Given a credit without a posted source
- When a caller tries to post it
- Then the credit cannot be posted
- Covers: postBill

### S18 (R6) - refused

- Given a reviewer
- When the owner removes the reviewer
- Then both the report and the attachment are denied
- Covers: setAccess, report

### S19 (R4) - refused

- Given an invoice with a posted credit
- When someone reverses the invoice or credits too much
- Then the correction is refused
- Covers: reversePosting, postBill

### S20 (R4) - refused

- Given a draft visible to a reviewer
- When the reviewer tries to lock or approve it
- Then the draft and period stay unchanged
- Covers: approveBill, bills.lock, periods.approve

### S21 (R2) - refused

- Given a draft in a closed period
- When an operator requests approval
- Then the document remains unapproved and no posting is made
- Covers: approveBill, periods.approve

### S22 (R4)

- Given a renamed linked supplier
- When the accountant posts its own credit
- Then the original keeps the historical name
- Covers: registerBill, postBill

### S23 (R4) - refused

- Given an invoice issued by a linked supplier
- When someone submits a credit under another organization with the same name
- Then the credit is refused
- Covers: registerBill

### S24 (R4) - refused

- Given the same supplier changes name
- When the same document number is submitted again
- Then registration is refused
- Covers: registerBill

### S25 (R8)

- Given an operator and a customer sale of PLN 200 plus 46 VAT
- When the invoice is registered, approved and posted
- Then receivables are 246 and the posting is balanced
- Covers: registerInvoice, approveInvoice, postInvoice, salesReport

### S26 (R8) - refused

- Given an unapproved invoice
- When an operator attempts posting
- Then the journal remains unchanged
- Covers: registerInvoice, postInvoice

### S27 (R8) - refused

- Given an assigned reviewer
- When the reviewer reads the invoices and attempts any write
- Then read succeeds and changes are refused
- Covers: registerInvoice, approveInvoice, postInvoice, allocatePayment, salesReport

### S28 (R9)

- Given a posted invoice for 246
- When payments of 100.01 and 145.99 are recorded
- Then the balance moves from 145.99 to zero and retries do not post again
- Covers: allocatePayment, salesReport

### S29 (R9) - refused

- Given an invoice with a partial payment
- When a payment exceeds the remaining amount by one grosz
- Then nothing posts
- Covers: allocatePayment

### S30 (R9)

- Given a paid invoice
- When the operator reverses the payment and then the sale
- Then the original remains with a reversed status and no open balance
- Covers: reversePosting, salesReport

### S31 (R8) - refused

- Given a customer invoice in another book
- When an operator tries to access it from the selected book
- Then no invoice is disclosed and all writes fail
- Covers: salesReport, approveInvoice, postInvoice, allocatePayment

### S32 (R9) - refused

- Given two concurrent payments that together exceed the balance
- When both attempt to post
- Then only one payment is accepted
- Covers: allocatePayment

### S33 (R10)

- Given a PLN 100.01 receipt already posted
- When an accountant selects its allocation ID and retries the link
- Then the bank balance stays at 100.01 and 145.99 is still due
- Covers: allocatePayment, reconcileReceipt

### S34 (R10)

- Given one incoming PLN 100 movement
- When two posted invoices receive 50 each
- Then one debit increases cash by 100 and nothing remains in clearing
- Covers: reconcileReceipt

### S35 (R10)

- Given a movement with one share already allocated
- When the complete split is submitted after an interruption
- Then only the remaining share leaves clearing
- Covers: reconcileReceipt

### S36 (R10) - refused

- Given a split one grosz above the movement
- When the batch is submitted
- Then neither cash nor allocation changes
- Covers: reconcileReceipt

### S37 (R10) - refused

- Given a month closed after a partial match
- When a new match or correction arrives
- Then new entries are refused and exact retries have no effect
- Covers: reconcileReceipt

### S38 (R10)

- Given an owner has corrected an allocation
- When a reviewer opens its history
- Then original decisions, the reasoned correction and replacement remain in sequence
- Covers: reconcileReceipt, receiptHistory

### S39 (R10) - refused

- Given a provider ID already posted in a different month
- When another month attempts to use that ID in the same book and account
- Then the second movement is refused
- Covers: reconcileReceipt

### S40 (R11) - refused

- Given a statement receipt of PLN 100.01 already applied
- When an operator enters the same payment manually without identifying it
- Then no second bank debit is posted without a choice
- Covers: allocatePayment, reconcileReceipt

### S41 (R11)

- Given a manual reference for a payment already in the bank
- When the operator selects that movement
- Then only the reference is saved and retries do not post cash
- Covers: allocatePayment, reconcileReceipt

### S42 (R11)

- Given a second real payment with the same customer, amount and day
- When the operator confirms a separate payment
- Then the additional receipt is posted exactly once
- Covers: allocatePayment, reconcileReceipt

### S43 (R12)

- Given a company chart with a leading-zero code
- When an accountant imports identical rows again
- Then the original code, source ID and labels remain in one revision
- Covers: companyChart, saveChart

### S44 (R12) - refused

- Given two source rows with code 01.000.200 and different names
- When an accountant tries to import the batch
- Then neither conflicting nor valid rows are added
- Covers: saveChart

### S45 (R12)

- Given an open month and a saved company chart
- When an accountant selects that version and posts to one of its accounts
- Then the journal and trial balance use the exact company code
- Covers: applyChart, periods.configure, postEntry

### S46 (R12) - refused

- Given a closed month and a newer company chart
- When the accountant attempts to apply the new chart to that month
- Then the original report and account names remain unchanged
- Covers: applyChart, saveChart

### S47 (R13)

- Given a posting in a nested group
- When the group moves and another posting uses the new version
- Then both journal paths are retained with one account balance
- Covers: setAccountGroup, changeAccount, applyChart, postEntry, report

### S48 (R13) - refused

- Given a parent with a child group
- When an accountant makes the child its parent
- Then the invalid hierarchy is refused without a new revision
- Covers: setAccountGroup

### S49 (R13) - refused

- Given an account deactivated after posting
- When a new entry uses the account
- Then the new entry is rejected and the existing posting can be retried or reversed
- Covers: changeAccount, applyChart, postEntry, reversePosting

### S50 (R14)

- Given an open month using a numbered chart
- When an accountant retries one entry then posts an opening balance
- Then each entry has one number and the retry consumes none
- Covers: postEntry, setJournalPrefix, applyChart

### S51 (R14) - refused

- Given a numbered monthly series
- When an accountant submits a twenty-line entry
- Then the entry is refused without consuming a number and nineteen lines still fit
- Covers: postEntry

### S52 (R12) - refused

- Given a read-only reviewer of a company with an open month and a saved chart
- When the reviewer tries to apply the chart through the app or the period transition directly
- Then both requests are refused and the reviewer can still read the chart
- Covers: applyChart, periods.configure

## Shared data

- Asks for **legal-entity@1**: Optional link from a local set of books to the existing company.
- Asks for **organization@1**: Resolve the supplier or customer name at registration and keep the stable organization reference.
- Keeps **books** to itself: Accounting access and ledger names belong to this app.
- Keeps **periods** to itself: Each set of books has its own monthly posting boundary.
- Keeps **bills** to itself: Original invoice values are immutable accounting evidence.
- Keeps **ledger** to itself: A single native financial journal preserves each debit and credit.
- Keeps **approvals** to itself: One append-only approval receipt under the versioned period, separate from the financial lines.
- Keeps **invoices** to itself: An immutable invoice records the customer and amounts at issue for this book.
- Keeps **invoiceApprovals** to itself: The versioned open period controls approval decisions separately from financial lines.
- Keeps **bankKeys** to itself: A permanent identifier reserves one company and bank account movement for one month. It cannot change balances.
- Keeps **bankDecisions** to itself: The accounting journal and its reconciliation history must commit together and retain their original evidence.
- Keeps **paymentReferences** to itself: An explicit selection associates a manual reference with an existing movement without changing cash or allocations.
- Keeps **accountCharts** to itself: The company owns immutable chart revisions, including group hierarchy, display names, active status, source identities and journal prefix. Each month selects its version.
- Keeps **journalNumbers** to itself: The company journal owns one monthly sequence number per numbered manual entry and reversal. The number and financial lines commit together.
