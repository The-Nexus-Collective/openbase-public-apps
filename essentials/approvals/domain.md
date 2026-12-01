# Domain

Design version 0, status: confirmed.

Approvals asks people to approve records of other apps of the workspace and holds approval@1 (ADR 0009). A calling app, allowed by an approval admin, asks as itself about one of its records: who it is about, who asks, its kind, a summary and attributes. The policy for that app and kind (or every kind of it) gives up to six steps in order, each all or any of its approvers: named people, roles kept in Approvals, or the manager and team leads of the subject from HR Core (employment@1, team@1). Without HR Core those name nobody and the step goes to its escalation or the approval admins. Requester and subject never approve. Steps are resolved when asked; a step whose condition on the attributes fails is left out. Substitutes come from delegations for a period, optionally per app, and are asked next to the approver. A daily schedule reminds open approvers once per working day from a step’s reminder day and escalates at its deadline; nothing is decided by time. One rejection rejects; after the last step the request is approved, and the calling app hears it through the contract’s events. Requester, subject, those asked, the policy’s observers, approval admins and the calling app read a request; confidential summary lines only the first three. Requests and their trail are revision-safe and kept ten years. One inbox shows what to decide, one’s own requests, what one watches and, for admins, all open requests.

## Rules

- **R1** Only an app calling as itself asks for an approval (approval@1 request), and only once an approval admin allowed it; a person asking through another app is refused, with how to ask instead.
  - Enforced by: request, allowApp
- **R2** A calling app has at most one pending request per record: asking again for the same target answers the open request.
  - Enforced by: request
- **R3** The steps come from the policy for the calling app and kind, else the policy for every kind of that app, else the steps the app passes, else the subject’s manager. They are resolved to people when the request is made and kept on it; only an approver who left the workspace makes a step resolve again (R18).
  - Enforced by: request, savePolicy
- **R4** The requester and the person the request is about are never asked and never decide it; the requester owns the request.
  - Enforced by: request, decide, requests.access
- **R5** A step that names nobody goes at once to its escalation, else to the approval admins. Nothing is approved because nobody was found.
  - Enforced by: request
- **R6** Steps run in order. A step of all needs every approver, a step of any needs one; a substitute’s approval counts for the approver they stand in for, an escalation approver settles the step. After the last step the request is approved.
  - Enforced by: decide, requests.approve
- **R7** One rejection rejects the request. The requester and the person it is about are told the result.
  - Enforced by: decide, requests.reject
- **R8** Only someone asked in the current step decides it, and once.
  - Enforced by: decide, requests.approve, requests.reject
- **R9** A pending request is withdrawn by the calling app that asked, the requester or an approval admin; those asked now are told. A decided request stays as decided.
  - Enforced by: withdraw, requests.withdraw
- **R10** A request is read by the requester, the person it is about, everyone asked at any step, the policy’s observers, the observers the calling app passes (members only), approval admins and the calling app; nobody else. Confidential summary lines are read only by the requester, the person it is about and those asked.
  - Enforced by: requests.access, requests.confidential
- **R11** The trail records the request, each step asked, substitutes, reminders, escalations and decisions in order. Trail entries are only added, never changed or deleted; decided requests never change; both are kept ten years.
  - Enforced by: trail.writes, trail.access, requests.lifecycle
- **R12** A step whose condition on the request’s attributes (equals, at least, above) does not hold is left out. When no step is left, the request is approved at once only if the policy says no approval is needed; otherwise the subject’s manager decides, or the approval admins when that names nobody.
  - Enforced by: request, savePolicy
- **R13** While a delegation runs, its substitute is asked next to the approver, also when it starts after the request was made; the approver may still decide. People delegate their own approvals, approval admins also those of others; never to themselves, the requester or the subject.
  - Enforced by: saveDelegation, endDelegation
- **R14** From a step’s reminder day on, its open approvers are reminded once per working day; at its deadline, counted in working days, the step adds its escalation, who may decide. Nothing is decided by time alone.
  - Enforced by: requests.lifecycle, requests.plan
- **R15** Only approval admins (workspace admins and the role Approval admin) set up policies, roles and calling apps. A policy has one to six valid steps, names roles that exist and is the only one for its app and kind; a role a policy names cannot be deleted.
  - Enforced by: savePolicy, deletePolicy, saveRole, deleteRole, allowApp, callingApps
- **R16** The manager is the manager of the subject’s running employment (or the employment the request names) and team leads are the lead, co-lead or deputy lead of its team, each read through that employee’s Openbase account in HR Core; without a holder of those contracts they name nobody.
  - Enforced by: request
- **R17** Approval admins give the open step of a pending request to other members; approvals already given by those who stay count, the new people are told, and the step’s reminder and deadline start again. The requester and the subject are never given it.
  - Enforced by: reassignStep
- **R18** Only members of the workspace are asked. When an approver of the open step is no longer a member, the step asks its sources again, or escalates when they name nobody, so it never hangs.
  - Enforced by: request, decide

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1) - refused

- Given an employee in another app
- When they ask for an approval through approval@1 as themselves
- Then the request is refused: apps ask as themselves
- Covers: request

### S2 (R1)

- Given a policy asking the manager for an app’s kind
- When the app asks about the employee’s holiday
- Then a pending request names the app, the employee owns it, the manager is asked and told in German, and the trail shows requested and asked
- Covers: request

### S3 (R2)

- Given a pending request of an app about one absence
- When the app asks again for the same absence
- Then it gets the open request back, not a second one
- Covers: request

### S4 (R3)

- Given a policy for expenses and one for every kind of the app
- When the app asks about an expense and about another kind
- Then the expense follows its two steps, the other kind the policy for every kind
- Covers: request, savePolicy, deletePolicy

### S5 (R3)

- Given no policy for the app and kind
- When the app passes a fallback step with the manager and a colleague
- Then both are asked; a fallback naming a role is refused
- Covers: request

### S6 (R5)

- Given no policy, and no app holding HR Core’s contracts
- When the app asks about a schedule change
- Then the manager step names nobody and goes at once to the approval admins
- Covers: request

### S7 (R4) - refused

- Given a policy naming the requester, the subject and the manager
- When the requester and the subject try to approve
- Then only the manager is asked, and both are refused
- Covers: decide

### S8 (R12)

- Given a second step only when days are above 5, and two policies only for amounts of at least 500, one saying no approval is needed otherwise
- When requests of 2 and 10 days and two expenses of 20 are made
- Then the short one has one step, the long one two; the first small expense goes to the manager (the admins, without HR Core), the second is approved at once
- Covers: request, savePolicy, requests.approve

### S9 (R6)

- Given a first step of all of manager and colleague, a second of any of member and admin
- When the manager, then the colleague, then the member approve
- Then the second step starts after both, the member’s approval approves the request with the note, and the requester is told
- Covers: decide, requests.approve

### S10 (R7)

- Given a step of all of manager and colleague
- When the colleague rejects with a reason
- Then the request is rejected with the reason, the manager can no longer approve and the requester is told
- Covers: decide, requests.reject

### S11 (R8) - refused

- Given a request in its first step asking the manager
- When the colleague of step two, a member and the calling app try to decide, and the manager decides twice
- Then all but the manager’s first decision are refused
- Covers: decide, requests.approve, requests.reject

### S12 (R9)

- Given two pending requests
- When the app withdraws one and the requester the other with a reason
- Then both are withdrawn, the manager asked is told, and the reason and who withdrew are kept
- Covers: withdraw, requests.withdraw

### S13 (R9) - refused

- Given a pending request
- When the approver or an outsider tries to withdraw it
- Then both are refused
- Covers: withdraw, requests.withdraw

### S14 (R10)

- Given a policy with an HR role as observers and a request with a confidential salary line
- When the manager, the requester, the observer, an admin and a colleague read it
- Then manager and requester read the salary line, observer and admin read the request without it, the colleague does not see it
- Covers: request

### S15 (R11)

- Given a request with two steps
- When both steps are approved
- Then the trail reads requested, asked, approved, asked, approved, completed with who approved, and no entry can be deleted
- Covers: decide

### S16 (R13)

- Given the colleague delegated to a member for this week
- When a request asks all of colleague and manager and the member approves
- Then the member is asked and told as substitute, the approval counts for the colleague, and only the manager is left
- Covers: saveDelegation, endDelegation, decide

### S17 (R13)

- Given a pending request asking the manager
- When the manager delegates to the colleague from today for this app and the daily schedule runs
- Then the colleague is asked too and approves the request
- Covers: saveDelegation, endDelegation

### S18 (R13) - refused

- Given an employee and a planned delegation of the manager set by an admin
- When the employee delegates for the manager, to themselves or ending before it starts, and tries to end the manager’s
- Then all are refused; the manager removes the planned delegation
- Covers: saveDelegation, endDelegation

### S19 (R14)

- Given a step reminding after 0 working days
- When the daily schedule runs twice on one day
- Then the manager is reminded once, in German, and the request stays pending

### S20 (R14)

- Given a step escalating after 0 working days to a colleague
- When the daily schedule runs
- Then the colleague is asked next to the manager and told, and approves the request; nothing was decided by time
- Covers: decide

### S21 (R15) - refused

- Given an employee who is no approval admin
- When they save a policy or a role, allow an app or list the calling apps
- Then all are refused; members still read the policies
- Covers: savePolicy, saveRole, allowApp, callingApps

### S22 (R15)

- Given an approval admin
- When they save a policy without steps, with an unknown role, with a reminder after the deadline, and twice for one app and kind
- Then those are refused; a valid policy is saved, renamed and deleted
- Covers: savePolicy, deletePolicy

### S23 (R15)

- Given a role Finance a policy names
- When an admin deletes the role, and makes a second role of that name
- Then both are refused until the policy is gone; then the role is deleted
- Covers: saveRole, deleteRole

### S24 (R1)

- Given an app of the workspace
- When an admin allows it, stops it and allows it again, and allows an id that is no app
- Then the list of calling apps follows, and the unknown app is not found
- Covers: allowApp, callingApps

### S25 (R16)

- Given HR Core holds Ada with a running employment under a manager in a team with a lead, and an employment that ended
- When Approvals looks up the manager and the leads of Ada
- Then it finds the manager and the lead by their accounts, the earlier manager only for the ended employment the request names, and nobody without a holder or when the holder refuses

### S26 (R6)

- Given a step of all of two approvers, one with a substitute, and an escalation
- When conditions are compared and approvals counted
- Then conditions compare equals, at least and above; the substitute’s approval covers their approver; the escalation settles the step

### S27 (R10)

- Given a request whose calling app passes a colleague and a guest as observers, with a confidential line
- When the colleague reads it and tries to approve
- Then the colleague reads it without the confidential line and cannot decide; the guest is left out
- Covers: request

### S28 (R17)

- Given a step of all of manager and colleague, which the colleague approved
- When the manager and an admin naming the requester try to reassign, then an admin gives it to a member and the colleague
- Then the first two are refused; the member is asked and told, the colleague’s approval still counts, the manager no longer decides, and the member approves
- Covers: reassignStep, decide

### S29 (R18)

- Given a step whose approver is not a member of the workspace
- When the step is planned and its people are checked
- Then the non-member is dropped and the step asks its sources again, or escalates to the approval admins when nobody is left
- Covers: request

### S30 (R16)

- Given HR Core holds a member’s employment with a manager, in a team with a lead
- When an app asks about the member under a policy of the manager, then the team lead
- Then the manager is asked first, then the lead, each found through their employee’s account; without the employment named the running one is found
- Covers: request, decide

## Shared data

- Holds **approval@1** in requests, for HR Core, Leave, Expenses and On-/offboarding: every app whose records need someone’s approval
- Asks for **employee@1**: finding the subject’s person record by Openbase account, and an approver’s account from an employee ref
- Asks for **employment@1**: the manager of the subject’s running employment, or of the employment the request names
- Asks for **team@1**: the lead, co-lead and deputy lead of the subject’s team
