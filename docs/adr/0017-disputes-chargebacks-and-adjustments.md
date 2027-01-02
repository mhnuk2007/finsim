# ADR 0017: Disputes, chargebacks and adjustments

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-05 at 05:13:57 UTC, seven full days after [PR #472](https://github.com/mhnuk2007/finsim/pull/472) opened on 2026-12-29 at 05:13:57 UTC.
- **Target:** M3D–M3E, subject to the applicable decisions under [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A buyer pays USD 50 and disputes USD 20 for undelivered goods. The merchant attempts to refund USD 35, submits evidence and loses arbitration. The buyer's bank credits the awarded USD 20, but its acknowledgement disappears.

FinSim must explain how much principal remains eligible, which evidence arrived on time, who authorized the award and whether the financial effect actually occurred. It must recover the original operation without paying twice. A payment can be fully collected, a dispute awarded and its adjustment still uncertain at the same time.

The [roadmap](../roadmap.md) commits M3 to disputes, chargebacks, reconciliation and recorded replay. Expanded merchant checkout remains subject to consultation. At [48cb312](https://github.com/mhnuk2007/finsim/tree/48cb312b8eaca5ad71e496610865df7fde48f5c6), FinSim provides transfer, authorization, ledger, fault injection, virtual clock and lifecycle foundations. The [current contract](../../contract/finsim-v1.openapi.yaml) has no dispute adjudication or merchant chargeback interface.

This proposal defines synthetic application-level disputes. It changes no existing runtime endpoint, participant operation or transfer or authorization state machine.

### Existing decisions and dependencies

Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for uncertainty, [ADR 0003](0003-virtual-clock-api-and-control-guard.md) for clock controls, [ADR 0004](0004-card-authorization-lifecycle.md) for captures and linked transfers, [ADR 0005](0005-simulation-snapshot-reset-restore.md) for lifecycle and [ADR 0006](0006-ledger-read-api.md) for inspection.

Reconcile the following proposals with their adopted revisions before acceptance.

| Proposed decision | Constraint |
|---|---|
| [ADR 0010 #459](https://github.com/mhnuk2007/finsim/pull/459) | Bind each financial operation durably and observe it before re-execution |
| [ADR 0011 #460](https://github.com/mhnuk2007/finsim/pull/460) | Preserve the terminal paid objective, successful attempt and collection |
| [ADR 0012 #461](https://github.com/mhnuk2007/finsim/pull/461) | Keep commerce boundaries, short transactions and fenced repair |
| [ADR 0013 #464](https://github.com/mhnuk2007/finsim/pull/464) | Publish atomically, deduplicate delivery and protect fulfilment |
| [ADR 0014 #467](https://github.com/mhnuk2007/finsim/pull/467) | Pin original authority and fence workers across lifecycle changes |
| [ADR 0015 #470](https://github.com/mhnuk2007/finsim/pull/470) | Share principal with refunds and preserve uncertain claims |
| [ADR 0016 #471](https://github.com/mhnuk2007/finsim/pull/471) | Independently compare evidence and respect protective restrictions |

## Decision

### 1. Model disputes as independent aggregates

A dispute challenges a confirmed financial effect. Preserve the original payment, authorization, capture, transfer, journal and participant evidence. The dispute owns the contested amount, claim reference, evidence, procedure, deadlines, actor history and decision. A separate adjustment records the authorized monetary obligation and its execution. The financial engine owns movement of money.

```mermaid
erDiagram
    SOURCE ||--o{ CLAIM : protects
    CLAIM ||--o| REFUND : reserves
    CLAIM ||--o| DISPUTE : reserves
    DISPUTE ||--|{ ACTION : records
    DISPUTE ||--o| DECISION : concludes
    DECISION ||--o| ADJUSTMENT : authorizes
    ADJUSTMENT ||--o| CORRECTION : references
```

Each admitted claim belongs exclusively to one refund or one dispute. In the initial model a dispute has at most one final decision, one principal chargeback and one authorized full correction of that posted chargeback. The original collection remains historical fact throughout.

#### Financial and procedural invariants

| ID | Invariant |
|---|---|
| DI-01 | A dispute never mutates the original payment |
| DI-02 | Only an eligible confirmed source can support a dispute |
| DI-03 | Opening a dispute moves no money |
| DI-04 | An admitted dispute reserves principal exactly once |
| DI-05 | Refunds and disputes share the same return capacity |
| DI-06 | Combined managed returns cannot exceed collected principal |
| DI-07 | A logical dispute cannot be admitted twice |
| DI-08 | Each procedural action has a stable identity |
| DI-09 | Every decision identifies its actor, rules and supporting evidence |
| DI-10 | Deadline eligibility follows serialized virtual time |
| DI-11 | A final decision cannot be overwritten |
| DI-12 | An award establishes one durable financial obligation |
| DI-13 | An award alone cannot establish financial completion |
| DI-14 | Repeated decisions cannot create duplicate adjustments |
| DI-15 | Uncertain adjustments retain protected principal |
| DI-16 | Definitive claim rejection releases eligible capacity exactly once |
| DI-17 | Posting converts the existing reservation without a second deduction |
| DI-18 | Failed execution cannot extinguish an outstanding award |
| DI-19 | Corrections append new linked financial effects |
| DI-20 | A correction cannot automatically restore return entitlement |
| DI-21 | Financial evidence remains independently inspectable |
| DI-22 | Earlier-run workers and events cannot mutate a new run |
| DI-23 | Merchant notifications cannot authorize independent money movement |
| DI-24 | Each financial effect remains traceable to its original source |
| DI-25 | All dispute scenarios use synthetic data |
| DI-26 | No M3 dispute establishes institutional settlement finality |

### 2. Require a confirmed financial source

| Profile | Source |
|---|---|
| `MERCHANT_COLLECTION` | Verified collection linked to its successful payment attempt |
| `COMPLETED_TRANSFER` | Independently verified completed transfer with pinned original parties |

The transfer-only profile preserves the existing M3 commitment if checkout is deferred. Verify the original environment, run, transaction, parties, accounts, network, participants, principal, currency and financial completion. Inspect reversal and correction evidence, existing claims, applicable profile, lifecycle authority and admission restrictions.

| Condition | Outcome |
|---|---|
| Eligible confirmed source | Evaluate capacity and scheme rules |
| Authorization without capture, rejected payment or exhausted principal | Refuse admission |
| Processing or `UNKNOWN` | Preserve uncertainty and refuse admission |
| Incompatible evidence | Block and investigate |
| Required inspection unavailable | Withhold admission without asserting a financial rejection |

A caller-supplied transaction ID cannot establish ownership. Never manufacture a merchant collection from arbitrary reference text. When a completed transfer backs a managed collection, resolve both profiles to the same canonical source, owner and protected principal. Refuse an unprovable mapping. A second profile cannot grant another entitlement.

### 3. Introduce versioned synthetic scheme profiles

The initial reference profile `FINSIM_GENERIC_V1` models repeatable experiments. It makes no claim about actual schemes, regulators or jurisdictions. Freeze the profile revision and rules at admission. Later configuration changes cannot alter a case.

Each version defines eligible sources, reason codes, actors, filing and response windows, evidence requirements, permitted transitions, timeout outcomes, escalation, arbitration, award policy, adjustment direction and correction restrictions.

```json
{
  "profileId": "FINSIM_GENERIC",
  "version": 1,
  "provenance": "SYNTHETIC",
  "filingWindow": "P30D",
  "responseWindow": "P7D",
  "deadlinePolicy": "STRICTLY_BEFORE",
  "awardPolicy": "FULL_OR_REJECT",
  "provisionalCredit": false,
  "unansweredClaimOutcome": "AWARD",
  "unrepresentedContestOutcome": "AWARD",
  "correctionPolicy": "REVIEW_REQUIRED",
  "timeBasis": "VIRTUAL_FINANCIAL_TIME"
}
```

The profile uses fixed virtual durations. Seven days means seven consecutive 24-hour periods. Filing opens at the verified source completion instant and closes at that instant plus 30 virtual days. Require a trustworthy time basis for the source.

| Reason code | Allegation |
|---|---|
| `GOODS_NOT_RECEIVED` | Expected goods were not delivered |
| `SERVICE_NOT_PROVIDED` | A purchased service was not supplied |
| `DUPLICATE_PROCESSING` | A financial effect occurred more than once |
| `INCORRECT_AMOUNT` | The collected amount is challenged |
| `UNRECOGNIZED_TRANSACTION` | A synthetic transaction was unauthorized |
| `CREDIT_NOT_RECEIVED` | A promised return has not been observed |

An allegation cannot establish that a financial error occurred. Keep separate controlled vocabularies for filing, merchant responses and adjudication reasons.

### 4. Distinguish authenticated operators from simulated actors

M3 uses a private operator harness.

| Simulated actor | Permitted responsibilities |
|---|---|
| `CLAIMANT` | Submit an eligible claim and supporting evidence |
| `MERCHANT` | Concede, contest or submit representment |
| `REVIEWER` | Examine evidence and refer contested cases |
| `ARBITRATOR` | Issue the final adjudicated decision |
| `SCHEME_TIMER` | Apply deterministic deadline rules |
| `CORRECTION_AUTHORITY` | Authorize a separately justified correction |
| `RECOVERY_WORKER` | Observe and recover an existing obligation |

Record authenticated operator or service identity separately from simulated actor. An explicitly configured fixture can allow one operator to exercise several synthetic roles. Disclose that arrangement. Require distinct authorized principals when claiming independent adjudication.

Merchant credentials cannot impersonate an arbitrator, advance time or issue chargebacks. Recovery workers cannot make new decisions. A timer cannot invent evidence or replace an existing decision.

### 5. Establish durable dispute and adjustment identities

Preserve ADR 0010 scope `S = (environmentId, merchantId, originalSimulationRunId)`. For transfer-only fixtures use the corresponding trusted owner and original run. Derive authority from trusted context. Generation, boot and worker epochs never expand business uniqueness.

| Identity | Purpose and uniqueness |
|---|---|
| `businessRef` | Unique logical dispute within scope and canonical original financial source |
| `disputeId`, `claimId` | Independent case and its single protected principal allocation |
| `Idempotency-Key` | Command identity within authorized scope and command type, including the target in canonical meaning |
| `actionId`, `actionRef` | Immutable action and stable reference unique within the dispute |
| `evidenceId` | Immutable evidence item |
| `deadlineId` | Procedural deadline with schedule revision |
| `decisionId` | One final decision per dispute |
| `adjustmentId` | One principal chargeback per decision |
| `correctionId` | One authorized full correction per original posted adjustment |
| `operationId`, `engineKey` | Independent durable financial identity and key in the native engine namespace per effect |
| `transactionId` | Original engine execution reference once assigned |
| `eventId` | Immutable event with unique stream, resource, version and transition |

Use 8–128 character idempotency keys and case-sensitive dispute business references matching `^[A-Za-z0-9._:-]{1,128}$` in full. Reject surrounding whitespace. Preserve original resolved parties and compare versioned canonical meaning, including source, profile, actor authority, amount, currency, allegation and evidence. Ignore transport metadata and object field order.

| Request after authorization and lifecycle checks | Behavior |
|---|---|
| Same key and equivalent input | Replay the original receipt |
| Same key with changed input | `409 IDEMPOTENCY_CONFLICT` |
| Fresh key with an admitted equivalent claim reference | `409 DUPLICATE_DISPUTE` with an authorized existing-case reference |
| Changed meaning under an admitted business reference | `409 DISPUTE_REFERENCE_CONFLICT` |
| New reference and legitimate independent allegation | Evaluate current capacity and rules |

Equal amounts and timestamps cannot establish a duplicate allegation. Use trusted entitlement identifiers where available. Route suspected overlapping allegations to review when independence cannot be established. Aggregate capacity cannot by itself identify duplicate merchandise claims.

Recover a repeated equivalent final decision under a fresh key without another adjustment. Check authorized actor, outcome, rationale, evidence and original decision basis. Preserve the original deciding actor. Reject contradictory decisions. Check committed equivalents before applying a new-action version or deadline test. A stale command cannot authorize a different effect.

### 6. Preserve exact monetary values

Use Java 21 `BigDecimal` and PostgreSQL `NUMERIC(22,8)` under ADR 0015. Validate the original positive decimal string before conversion, with one to fourteen integer digits and up to eight fractional digits. Require the original currency. Use `setScale(8, RoundingMode.UNNECESSARY)` and `toPlainString()`.

```json
{"amount": "20.00000000", "currency": "USD"}
```

Reject zero, signed amounts, whitespace, exponents, numeric JSON tokens, `20.000000001`, `1.0000000000000001` and `100000000000000`. Never implicitly round or convert currency. Operation kind and pinned accounts define direction. A negative amount cannot express a correction.

### 7. Share return capacity with refunds

Adopt ADR 0015. For each canonical financial source and its original currency define the following exact amounts.

| Symbol | Meaning |
|---|---|
| `C` | Confirmed collected principal |
| `Pr` | Posted refund principal |
| `Rr` | Outstanding refund reservations |
| `Pc` | Posted chargeback principal |
| `Rd` | Outstanding dispute reservations including awards awaiting posting |
| `A` | Available return capacity when authoritative |

Require `A = C - Pr - Rr - Pc - Rd` and `Pr + Rr + Pc + Rd <= C`. All components are nonnegative. Never clamp an invalid result. Block and investigate. Each claim occupies one principal bucket at a time.

| Operation | Capacity transition |
|---|---|
| Open dispute of x | Increase Rd by x |
| Evidence, response, representment, escalation or arbitration | No change |
| Award, pending execution, uncertainty or failed execution with obligation outstanding | Retain Rd |
| Adjustment confirmed | Reduce Rd by x and increase Pc by x atomically |
| Definitive dispute rejection | Reduce Rd by x once |
| Correct a posted chargeback | Apply §19 |

The reservation protects business entitlement. It places no bank hold and guarantees no merchant liquidity.

| Operation | Collected | Posted refunds | Reserved refunds | Posted chargebacks | Reserved disputes | Available |
|---|---:|---:|---:|---:|---:|---:|
| Collection | 100 | 0 | 0 | 0 | 0 | 100 |
| Refund 20 | 100 | 20 | 0 | 0 | 0 | 80 |
| Dispute 30 | 100 | 20 | 0 | 0 | 30 | 50 |
| Reserve refund 15 | 100 | 20 | 15 | 0 | 30 | 35 |
| Post refund 15 | 100 | 35 | 0 | 0 | 30 | 35 |
| Reject dispute | 100 | 35 | 0 | 0 | 0 | 65 |

If the dispute is awarded and the adjustment posts instead, available capacity remains 35.

### 8. Serialize competing claims

The first successfully committed reservation wins. Neither kind preempts the other. Every admission, release, posting and repair must use the same source coordination.

1. Validate lifecycle authority, operator access and input.
2. Resolve the original source and parties.
3. Establish command and business identity.
4. Lock the shared capacity owner under §22.
5. Check protective restrictions and revalidate source evidence.
6. Recompute available principal from authoritative committed records.
7. Refuse an excessive claim.
8. Insert the dispute, claim, opening action, evidence associations, deadline and applicable outbox event.
9. Commit the command receipt with the admitted changes.
10. Return after commit.

For a definitive capacity refusal commit only its scoped receipt. Replaying that key returns the original refusal even after capacity changes. A deliberate fresh key can request another evaluation of a claim never admitted. Never persist an infrastructure failure, unknown commit or unavailable evidence as a definitive capacity rejection.

### 9. Exclude provisional credit from M3

Opening, evidence requests, representment, escalation and arbitration referral never credit the buyer, debit the merchant or post a temporary receivable. Only an authorized final award makes a chargeback eligible.

Future provisional credit requires separate decisions on funding, liability, reversal, liquidity, participant accounting and recovery.

### 10. Define a deterministic dispute state machine

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> RESPONDED: Contest
    OPEN --> AWARDED: Concede or expire
    RESPONDED --> REPRESENTED: Submit evidence
    RESPONDED --> AWARDED: Concede or expire
    REPRESENTED --> ESCALATED: Refer
    ESCALATED --> ARBITRATION: Accept referral
    ARBITRATION --> AWARDED: Uphold
    ARBITRATION --> REJECTED: Deny
    AWARDED --> [*]
    REJECTED --> [*]
```

The reference profile exercises the complete contested-case path. A merchant can contest and immediately submit evidence through two ordered actions.

| Current state | Action | Actor | Result |
|---|---|---|---|
| `OPEN` | `CONTEST` | Merchant | `RESPONDED` |
| `OPEN` | `CONCEDE` | Merchant | `AWARDED` |
| `OPEN` | `RESPONSE_EXPIRED` | Scheme timer | `AWARDED` |
| `RESPONDED` | `SUBMIT_REPRESENTMENT` | Merchant | `REPRESENTED` |
| `RESPONDED` | `CONCEDE` | Merchant | `AWARDED` |
| `RESPONDED` | `REPRESENTMENT_EXPIRED` | Scheme timer | `AWARDED` |
| `REPRESENTED` | `ESCALATE` | Reviewer | `ESCALATED` |
| `ESCALATED` | `BEGIN_ARBITRATION` | Arbitrator | `ARBITRATION` |
| `ARBITRATION` | `AWARD` | Arbitrator | `AWARDED` |
| `ARBITRATION` | `REJECT` | Arbitrator | `REJECTED` |

Validate expected version, state, rule, actor and deadline on each new mutation. Append operational observations and correction links without reopening adjudication. Invalid commands never transition a case to `REJECTED`. That state records a substantive final denial.

### 11. Preserve immutable evidence and action history

| Field | Purpose |
|---|---|
| `evidenceId`, `disputeId` | Stable item and owning case |
| `evidenceType` | Controlled classification |
| `submittedBy`, `operatorId` | Simulated actor and authenticated principal |
| `submittedAt`, `recordedAt` | Virtual admission and operational recording times |
| `sequence` | Durable causal ordering |
| `artifactRef`, `contentDigest` | Restricted synthetic artifact and immutable content verification |
| `schemaVersion` | Evidence interpretation |
| `supersedesEvidenceId` | Explicit later evidence relationship |
| `provenance` | `SYNTHETIC` |

Support `TRANSACTION_RECORD`, `ORDER_CONFIRMATION`, `DELIVERY_RECORD`, `SERVICE_COMPLETION`, `MERCHANT_RESPONSE`, `REFUND_RECORD`, `PARTICIPANT_STATUS`, `STATEMENT_ROW`, `RECONCILIATION_FINDING` and `ARBITRATION_RECORD`.

Resolve opening references against registered fixture artifacts and bind them to the case atomically. Validate later attachments against the same owner, original context and evidence policy. Correct evidence by appending a linked revision. Preserve even superseded evidence.

Freeze the exact evidence set and revisions at decision time. Later evidence may justify a correction investigation. It cannot rewrite the decision. For each action retain original input, actor, sequencing evidence, prior and resulting version, rule, rationale and outcome. Reject unrestricted URLs, unregistered artifacts, foreign-run references and real customer data.

### 12. Use virtual financial time for deadlines

Use [virtual financial time](../architecture/virtual-clock.md) for filing, response, representment and scenario adjudication. Use operational time for credentials, leases, worker health, HTTP timeouts and infrastructure retries.

In the reference profile `responseDeadline = openedAt + P7D`. A contest and its required representment share this deadline. An initial contest cannot extend it.

A deadline-controlled submission is timely only when `openedAt <= admittedAt < deadline`. At equality the deadline wins. Apply the corresponding opening instant to the filing window. Use the common supported precision of the virtual clock, persistence and replay format. Prevent lossy timestamp conversion.

```java
public record ResponseWindow(Instant openedAt, Instant deadline) {
    public ResponseWindow {
        Objects.requireNonNull(openedAt);
        Objects.requireNonNull(deadline);
        if (!deadline.isAfter(openedAt)) {
            throw new IllegalArgumentException("Deadline must follow opening");
        }
    }

    public boolean accepts(Instant admittedAt) {
        return !admittedAt.isBefore(openedAt) && admittedAt.isBefore(deadline);
    }
}
```

Only serialized simulation admission establishes timeliness. Client timestamps and HTTP arrival times cannot override it.

### 13. Serialize procedural commands and deadline actions

Provide a common scenario sequencing boundary for deadline-sensitive commands, timers and virtual advances. Record authoritative virtual admission time and sequence before acquiring the case lock. Keep a durable ordered command record for asynchronous processing.

```mermaid
sequenceDiagram
    participant M as Merchant actor
    participant S as Sequencer
    participant Q as Durable case queue
    participant W as Case worker
    participant C as Case and claim
    M->>S: Represent before D
    S->>Q: Commit action 41 at D minus one tick
    S->>Q: Record due timer 42 at D
    W->>Q: Take earliest unprocessed item
    W->>C: Apply 41 and invalidate response timer
    W->>C: Check timer 42 against current stage
    C-->>W: Obsolete timer, no decision
```

Database sequence allocation alone cannot establish committed order. Serialize acceptance and establish a durable disposition for each admitted command. Do not publish a watermark past an uncommitted predecessor. Recover an uncertain admission by original command identity before advancing past it.

1. A deadline cannot overtake an earlier admitted action for that case.
2. Rejected or interrupted admissions cannot leave unexplained gaps.
3. A handler that executes first at the exact deadline still loses to expiry.
4. Late commands remain late even when the timer worker has not run.
5. Apply the due rule only after all earlier eligible commands have durable dispositions. Recheck the resulting case version, deadline revision and stage.
6. Independent cases and ordinary payments must progress while one case is blocked.
7. A replacement worker must establish original ordering and timer identity before processing.

Do not acquire a virtual clock lock while holding commerce database locks. Never perform remote financial execution in a clock callback. Callbacks may signal work. Durable deadlines and ordered commands support recovery independently of callbacks.

A timer carries `disputeId`, `deadlineId`, `deadlineType`, `dueAt`, `ruleVersion`, `originalSimulationRunId`, `generation` and `scheduleRevision`. Record an obsolete outcome for a superseded or satisfied deadline. Repeated consumption cannot produce a second decision. A contest changes the applicable expiry action without resetting the due instant. Committing `RESPONDED` must also durably preserve the due action at `D` — either by deriving the expiry action from the current stage or by atomically replacing the timer row in the same transaction — so discarding the obsolete response callback can never leave the case reserved indefinitely (exercised by `DS-046–052`).

### 14. Model merchant response and representment explicitly

A concession authorizes a favourable decision for the claimant. A contest preserves the reservation and requires evidence. Valid representment references the case, original response, rule revision, required evidence, admitted actor, expected version and stable action reference.

Representment moves no money and releases no principal. Reject incomplete submissions explicitly. An invalid submission cannot satisfy a mandatory deadline. Distinguish invalid input from failure to inspect evidence already submitted. An unresolved infrastructure error cannot silently forfeit a timely submission.

Under `FINSIM_GENERIC_V1`, a timely contest without valid timely representment produces the configured default award after the earlier submissions are resolved.

### 15. Require reasoned escalation and arbitration

A reviewer refers a represented case for arbitration. The arbitrator inspects the frozen case context. Record the decision ID, dispute, expected version, authorized operator, simulated actor, scheme and revision, outcome, reason, evidence references, applicable awarded amount and currency, virtual decision time, operational recording time and causal sequence.

| Outcome | Required action |
|---|---|
| `AWARDED` | Establish a financial obligation for the full contested principal |
| `REJECTED` | Release the eligible reservation once |

A deadline award records `SCHEME_TIMER`, the timeout rule, deadline identity and evidence of the missing timely action. A concession identifies the merchant action and applicable scheme rule.

After valid representment the reference profile has no automatic arbitration outcome. A delayed reviewer or arbitrator leaves the case and reservation outstanding. Make overdue adjudication work visible to operators.

### 16. Restrict initial awards to full award or rejection

A claimant can dispute USD 20 of a USD 50 collection. Award all USD 20 or reject the claim and release USD 20. Reject an attempted award of USD 12 under this profile. Never rewrite the claim amount to simulate a partial award.

Future partial awards require `contested = awarded + released + unresolved`, independent adjustment components, exact allocation and conversion rules, correction limits and rounding policy.

### 17. Execute chargebacks as separate financial adjustments

A favourable final decision creates a durable obligation. The dispute becomes `AWARDED` independently of the adjustment outcome.

```mermaid
flowchart TD
    D{"Decision"} -->|Reject| R["Release reservation once"]
    D -->|Award| A["Reserve stays in place"]
    A --> B["Bind one adjustment"]
    B --> E{"Engine evidence"}
    E -->|Proven posted| P["Convert reserved to posted"]
    E -->|Unknown| O["Observe original operation"]
    O --> E
    E -->|Failed or compensated| H["Keep obligation due"]
    E -->|Conflict| X["Block and investigate"]
    P --> C["Separate correction if authorized"]
```

Use a new reverse-direction transfer through the existing financial engine. Debit the original merchant or recipient and credit the original buyer or payer for the awarded principal in the source currency. Persist structured links to the original source, dispute, decision and adjustment. Carry the original transaction reference within the existing 140-character transfer reference limit.

Generate an independent engine key. Pin network, accounts, participant bindings and operation evidence. Never reuse the original collection or refund keys.

| State | Meaning | Principal claim |
|---|---|---|
| `PENDING` | Authorized and awaiting dispatch | Reserved |
| `PROCESSING` | Financial execution has begun | Reserved |
| `UNCERTAIN` | Required financial outcomes remain unknown | Reserved |
| `REVIEW_REQUIRED` | Automatic recovery cannot safely continue | Reserved |
| `COMPLETED` | Financial effect established | Posted |

Record definitive engine rejection or compensated execution as evidence requiring review. Neither cancels the award. M3 cannot automatically create a replacement after failed award execution. Any future replacement policy must preserve obligation identity and demonstrate exclusion of overlapping effects.

Confirm completion only with matching original operation and adjustment identity, network, parties, currency, amount, merchant debit, buyer credit, completed engine state, balanced journal, compatible lifecycle authority and no outstanding incompatible reversal or compensation. Neither an HTTP status nor an isolated acknowledgement suffices.

### 18. Preserve awards through uncertainty and recovery

```mermaid
sequenceDiagram
    participant C as Commerce
    participant W as Worker
    participant E as Engine
    participant B as Participants
    C->>C: Commit award, binding, work and event
    W->>C: Claim and validate original binding
    W->>E: Execute stable operation
    E->>B: Debit merchant and credit buyer
    B-->>E: Confirm effects
    E->>E: Commit linked journal
    E--xW: Reply lost
    W->>E: Observe original operation
    E-->>W: Matching completed evidence
    W->>C: Publish posting and event atomically
```

Apply ADR 0010's typed owner lookup.

| Observation | Required behavior |
|---|---|
| `Found` with completed evidence | Verify the original effect and repair missing commerce state |
| `Found` with pending execution | Observe the original operation |
| `Found` with `UNKNOWN` | Follow the owning recovery protocol |
| `Found` with definitive failure | Retain the award and route execution to review |
| `NotFound` | Apply the same-identity execution safeguards below |
| `Conflict` | Stop and investigate |
| `Unavailable` | Preserve the reservation and retry observation within bounds |

An empty lookup cannot exclude a delayed request. After possible dispatch allow automatic execution only when the original context, provider, parties, key and payload remain valid, the engine atomically claims or recognizes that identity before any effect, downstream leg deduplication still holds and no unresolved effect is bypassed. Otherwise block.

Keep original debit, credit and compensation identities through worker death, lost acknowledgements, engine commit gaps, stale workers and participant outages. A merchant liquidity rejection leaves the obligation outstanding. Do not release principal or create a fresh transfer merely because execution failed.

### 19. Correct posted chargebacks through linked adjustments

Preserve the original dispute, decision, chargeback, journal and participant evidence. Require a separate correction authority, justification, operation identity and resulting evidence. Permit one full correction of a proven posted chargeback. Refuse pending, uncertain, failed or unverified targets. A repeated equivalent command recovers its existing receipt. A second independent correction conflicts.

| Financial operation | Source | Destination |
|---|---|---|
| Collection | Buyer | Merchant |
| Chargeback | Merchant | Buyer |
| Chargeback correction | Buyer | Merchant |

Execute the correction through the same durable financial safeguards. Do not assume sufficient buyer funds. Never edit or delete the original posting. If the correction fails or remains uncertain, retain the correction identity and protective restriction.

At correction authorization, atomically restrict the affected collection before dispatch under ADR 0015 §20 and ADR 0016 §18. Preserve historical posted chargeback principal and record the correcting effect separately. Expose historical effects alongside the capacity assessment and restriction. Withhold authoritative availability and block unsafe new reservations. Continue safe recovery of existing obligations.

A correction cannot automatically restore refundable principal. A separately approved entitlement policy must establish when capacity becomes available again.

### 20. Publish dispute and adjustment events atomically

Use ADR 0013 transactional publication, stream ordering and merchant inbox processing. Emit one logical event per authorized merchant-visible transition. A decision and its outbox record commit together. Completion and its event commit together only after proof.

| Event | Meaning |
|---|---|
| `dispute.opened` | Protected dispute admitted |
| `dispute.resolved` | Final adjudication recorded |
| `adjustment.completed` | Authorized financial adjustment confirmed |

Intermediate actions remain inspectable. Review catalogue and compatibility before exposing additional events such as `adjustment.uncertain` or `adjustment.review_required`.

An adjudicated award may still have pending execution.

```json
{
  "eventId": "evt-dispute-1001",
  "eventType": "dispute.resolved",
  "schemaVersion": 1,
  "position": "1044",
  "occurredAt": "2026-12-08T10:00:00Z",
  "recordedAt": "2026-12-29T05:00:00Z",
  "scope": {
    "applicationId": "app-store-01", "merchantId": "merchant-01",
    "environmentId": "sandbox", "simulationRunId": "run-001", "generation": 7
  },
  "resource": {"type": "dispute", "id": "dp-1001", "version": 6},
  "data": {
    "collectionId": "col-1001", "decisionId": "dec-1001",
    "outcome": "AWARDED", "adjustmentId": "adj-1001", "adjustmentStatus": "PENDING",
    "amount": "20.00000000", "currency": "USD"
  },
  "provenance": "SYNTHETIC"
}
```

The corresponding completion event follows the award in the same authorized stream.

```json
{
  "eventId": "evt-adjustment-1001",
  "eventType": "adjustment.completed",
  "schemaVersion": 1,
  "position": "1045",
  "occurredAt": "2026-12-08T10:00:01Z",
  "recordedAt": "2026-12-29T05:00:02Z",
  "scope": {
    "applicationId": "app-store-01", "merchantId": "merchant-01",
    "environmentId": "sandbox", "simulationRunId": "run-001", "generation": 7
  },
  "resource": {"type": "adjustment", "id": "adj-1001", "version": 3},
  "data": {
    "disputeId": "dp-1001", "decisionId": "dec-1001", "collectionId": "col-1001",
    "transactionId": "tx-adjustment-1001", "kind": "CHARGEBACK",
    "amount": "20.00000000", "currency": "USD"
  },
  "provenance": "SYNTHETIC"
}
```

A correction receives its own identity and completion event identifying the correction kind and original adjustment. Exclude private evidence, reviewer notes and unrelated account identifiers. Do not invent merchant streams for operator-only transfer experiments.

#### Fulfilment

Preserve the SDD's Option A. A known adverse dispute blocks a pending fulfilment decision. A locally committed `PENDING` adverse receipt also blocks fulfilment even while its processor is paused. Serialize receipt insertion and decision on the same order or equivalent atomic check. Preserve independent resource versions.

| Shipping condition after the store commits its decision | Required treatment |
|---|---|
| Queued and cancellable | Cancel where possible |
| Dispatch uncertain | Suspend and investigate |
| Already dispatched | Route to business review |
| Already completed | Apply the store's independent return policy |

A rejection never independently triggers shipment. Reevaluate the order, collection, refunds, disputes and any existing fulfilment decision. Duplicate delivery cannot authorize another execution.

### 21. Define private operator interfaces

Propose the following paths under `/api/v1/sandbox-ops`. Require scoped authorization, applicable enabled controls, current context and idempotency keys on mutations. Specify the final contract before enablement.

| Method and relative path | Purpose |
|---|---|
| `POST /disputes` | Open a dispute and reserve capacity |
| `GET /disputes` | List authorized cases |
| `GET /disputes/{id}` | Inspect current case |
| `GET /disputes/{id}/actions` | Inspect ordered procedural history |
| `POST /disputes/{id}/actions` | Submit an authorized procedural action |
| `GET /disputes/{id}/evidence` | Inspect authorized evidence |
| `POST /disputes/{id}/evidence` | Append synthetic evidence |
| `GET /disputes/{id}/adjustments` | Inspect linked financial adjustments |
| `GET /adjustments/{id}` | Inspect execution and recovery |
| `POST /adjustments/{id}/corrections` | Authorize an eligible linked correction |

Expose a restricted projection through the approved commerce interface for a merchant's own cases, deadlines, decisions, adjustments and permitted evidence summaries. Never grant operator controls through that projection.

#### Opening a dispute

```http
POST /api/v1/sandbox-ops/disputes
Idempotency-Key: dispute-order-1001-01
Content-Type: application/json
```

```json
{
  "source": {"type": "MERCHANT_COLLECTION", "id": "col-1001"},
  "businessRef": "DISPUTE-ORDER-1001-01",
  "profileId": "FINSIM_GENERIC", "profileVersion": 1,
  "reasonCode": "GOODS_NOT_RECEIVED",
  "money": {"amount": "20.00000000", "currency": "USD"},
  "evidenceRefs": ["evidence-order-1001"]
}
```

Resolve the simulated actor from the authorized role context and financial accounts from the confirmed source. Reject caller-supplied engine keys, destination redirects and deadline overrides.

Return `201 Created` after admission commits.

```json
{
  "disputeId": "dp-1001", "claimId": "claim-1001", "collectionId": "col-1001",
  "businessRef": "DISPUTE-ORDER-1001-01",
  "status": "OPEN", "version": 1, "claimStatus": "RESERVED",
  "amount": "20.00000000", "currency": "USD",
  "openedAt": "2026-12-01T10:00:00Z",
  "responseDeadline": "2026-12-08T10:00:00Z",
  "availableReturnAmount": "30.00000000",
  "provenance": "SYNTHETIC"
}
```

#### Response and representment

```json
{
  "actionRef": "RESPONSE-1001", "type": "CONTEST", "expectedVersion": 1,
  "reasonCode": "DELIVERY_CONFIRMED", "evidenceRefs": ["evidence-delivery-1001"]
}
```

```json
{
  "actionRef": "REPRESENTMENT-1001", "type": "SUBMIT_REPRESENTMENT",
  "expectedVersion": 2, "responseRef": "RESPONSE-1001",
  "evidenceRefs": ["evidence-delivery-1001", "evidence-receipt-1001"]
}
```

#### Arbitration decision

Assume timely valid representment, escalation at version 4 and arbitration at version 5. Derive the award from the contested principal under the frozen policy.

```json
{
  "actionRef": "DECISION-1001", "type": "AWARD", "expectedVersion": 5,
  "reasonCode": "INSUFFICIENT_DELIVERY_EVIDENCE",
  "evidenceRefs": ["evidence-order-1001", "evidence-delivery-1001"]
}
```

An award may commit before the adjustment executes.

```json
{
  "disputeId": "dp-1001", "status": "AWARDED", "version": 6,
  "decisionId": "dec-1001", "claimStatus": "RESERVED",
  "adjustment": {
    "adjustmentId": "adj-1001", "kind": "CHARGEBACK", "status": "PENDING",
    "amount": "20.00000000", "currency": "USD"
  },
  "provenance": "SYNTHETIC"
}
```

#### Inspection during uncertainty

In an alternative lost-reply branch, the resource can show an outstanding observation.

```json
{
  "adjustmentId": "adj-1001", "decisionId": "dec-1001", "disputeId": "dp-1001",
  "kind": "CHARGEBACK", "status": "UNCERTAIN",
  "operationId": "op-adjustment-1001", "transactionId": "tx-adjustment-1001",
  "claimStatus": "RESERVED", "financialCompletionConfirmed": false,
  "nextAction": "OBSERVE_ORIGINAL_OPERATION", "provenance": "SYNTHETIC"
}
```

Return committed results for synchronous actions. An asynchronously admitted action returns `202 Accepted` with a durable command reference and inspection URL. Make its eventual application or refusal discoverable. Scope opaque cursors to authorized context, filters, stable ordering and pinned inventory or history revision.

| HTTP | Proposed codes |
|---|---|
| 400 | `INVALID_REQUEST`, `INVALID_DISPUTE_AMOUNT`, `CURRENCY_MISMATCH`, `UNSUPPORTED_REASON_CODE` |
| 401 / 403 | `UNAUTHORIZED`, `FORBIDDEN`, `SIMULATION_CONTROL_DISABLED` |
| 404 | `NOT_FOUND` for unknown or concealed out-of-scope resources |
| 409 | `IDEMPOTENCY_CONFLICT`, `DUPLICATE_DISPUTE`, `DISPUTE_REFERENCE_CONFLICT` |
| 409 | `SOURCE_NOT_ELIGIBLE`, `RETURN_CAPACITY_EXCEEDED`, `RETURN_CAPACITY_REVIEW_REQUIRED` |
| 409 | `DISPUTE_VERSION_CONFLICT`, `INVALID_DISPUTE_TRANSITION`, `DISPUTE_DEADLINE_EXPIRED` |
| 409 | `DECISION_CONFLICT`, `ADJUSTMENT_NOT_CORRECTABLE` |
| 409 | `STALE_GENERATION`, `RECOVERY_CONTEXT_UNAVAILABLE` or applicable lifecycle refusal |
| 410 | `CURSOR_EXPIRED` in a valid authorized context |
| 413 | `PAYLOAD_TOO_LARGE` |
| 503 | `EVIDENCE_UNAVAILABLE` for a temporary required inspection failure |

Preserve applicable lifecycle and control-guard semantics. Publish OpenAPI definitions, status rules and examples for success, conflict, invalid input, recovery and missing evidence before activation.

### 22. Implement within the commerce module

Retain Java 21, Spring Boot, Spring Modulith and PostgreSQL. Expose `DisputeService`, `DisputeView`, `AdjustmentView` and immutable commands through the approved `io.github.mhnuk2007.finsim.commerce` boundary. Keep JPA entities, repositories and locks private.

| Internal package | Responsibility |
|---|---|
| `internal.dispute` | Dispute, action, decision, profile, deadline, evidence and procedural policy |
| `internal.claim` | Shared return claims and capacity service |
| `internal.adjustment` | Financial adjustment, execution, recovery and correction |
| `internal.command`, `internal.operation`, `internal.work` | Receipts, financial identities and durable work |
| `internal.event`, `internal.reconciliation` | Transactional publication and independent comparison |

These packages need no new Gradle module. Engine modules must never import commerce internals. Use permitted coordination boundaries for lifecycle and sequencing. Preserve `ModularityTests` and `ArchitectureRulesTests`.

#### Persistence

| Table | Responsibility |
|---|---|
| `dispute` | Case projection, source, profile and version |
| `dispute_action` | Immutable ordered actions |
| `dispute_evidence` | Immutable metadata and artifact references |
| `dispute_deadline` | Durable due action and schedule revision |
| `dispute_decision` | Immutable final outcome |
| `return_claim` | Shared protected principal |
| `financial_adjustment` | Authorized chargeback or correction |
| `adjustment_execution` | Operation binding and observed execution |
| `adjustment_correction` | Approved correction relationship |
| `commerce_command`, `commerce_work`, `commerce_outbox` | Reuse adopted receipt, work and event infrastructure |

Illustrative database constraints assume globally unique internal IDs. Enforce scoped foreign keys, non-null identity components, unique claim and operation bindings, compatible source relationships and exact numeric constraints. Index outstanding deadlines and due work. Uniqueness cannot enforce the cross-row capacity equation alone.

```sql
CREATE UNIQUE INDEX dispute_business_identity
    ON dispute (environment_id, original_run_id, owner_id, financial_source_id, business_ref);
CREATE UNIQUE INDEX dispute_action_identity
    ON dispute_action (dispute_id, action_ref);
CREATE UNIQUE INDEX dispute_ordered_action
    ON dispute_action (dispute_id, action_sequence);
CREATE UNIQUE INDEX dispute_final_decision
    ON dispute_decision (dispute_id);
CREATE UNIQUE INDEX dispute_principal_adjustment
    ON financial_adjustment (decision_id) WHERE kind = 'CHARGEBACK';
CREATE UNIQUE INDEX adjustment_full_correction
    ON adjustment_correction (original_adjustment_id);
CREATE UNIQUE INDEX dispute_deadline_revision
    ON dispute_deadline (dispute_id, deadline_type, schedule_revision);
```

#### Java design sketches

The following types illustrate separate source files. Resolve authority and transport identity outside caller-controlled payloads.

```java
public enum DisputeStatus {
    OPEN, RESPONDED, REPRESENTED, ESCALATED, ARBITRATION, AWARDED, REJECTED
}

public enum AdjustmentStatus {
    PENDING, PROCESSING, UNCERTAIN, REVIEW_REQUIRED, COMPLETED
}

public enum AdjustmentKind {
    CHARGEBACK, CHARGEBACK_CORRECTION
}

public record OpenDispute(
        FinancialSource source, String businessRef,
        String profileId, int profileVersion, String reasonCode,
        Money money, List<String> evidenceRefs) {
    public OpenDispute {
        evidenceRefs = List.copyOf(evidenceRefs);
    }
}

public record DisputeDecision(
        String decisionId, String disputeId, DecisionOutcome outcome,
        Money contestedAmount, String reasonCode, String ruleRevision,
        String operatorId, String simulatedActorId, Instant decidedAt,
        long sequence, List<String> evidenceRefs) {
    public DisputeDecision {
        evidenceRefs = List.copyOf(evidenceRefs);
    }
}

public record AdjustmentExecution(
        String adjustmentId, String decisionId, String operationId,
        String engineKey, String originalTransactionId, String networkId,
        AccountRef source, AccountRef destination, Money money) {}
```

#### Transaction boundaries

| Phase | Responsibilities |
|---|---|
| TX-A admission | Commit dispute, claim, opening evidence, timer, receipt and event |
| TX-S sequencing | Persist trusted order and admission time of deadline-sensitive actions |
| TX-D decision | Commit decision, claim treatment, adjustment binding, work and event |
| TX-B worker claim | Acquire a bounded work lease and new epoch only |
| Dispatch preparation | Revalidate authority, original operation and eligibility |
| External execution | Invoke the engine outside commerce write transactions |
| TX-C completion | Confirm evidence, convert the claim, persist result and publish completion |
| TX-R repair | Recover missing transitions from authoritative evidence |

Follow ADR 0012. Acquire the lifecycle permit first. For the required subset coordinate scoped command, protective admission, intent and attempt, canonical source, claim, dispute and adjustment, operation binding, work and finally event stream. Sort multiple records of a class by stable identity. Never escalate TX-B into aggregate locking.

Use separate Spring transactional beans or explicit `TransactionTemplate` boundaries. Roll back all invalidating failures. After uniqueness conflicts reread the winner in a fresh transaction. Retry only a rolled-back local phase without external effects.

#### Illustrative award transaction

```java
@Transactional
public DecisionReceipt award(AuthorizedDecision command) {
    var existing = commands.findEquivalent(command);
    if (existing.isPresent()) return existing.get();

    var source = sources.lock(command.sourceId());
    var claim = claims.lock(command.claimId());
    var dispute = disputes.lock(command.disputeId());
    policy.verifyBinding(dispute, claim, source, command);

    var previous = decisions.findByDisputeId(dispute.id());
    if (previous.isPresent()) {
        return recoverOrConflict(command, previous.get());
    }

    policy.validateAward(dispute, claim, source, command);
    var decision = decisions.recordAward(dispute, command);
    dispute.markAwarded(decision.id());
    var adjustment = adjustments.createChargeback(decision, source, claim);
    operations.bind(adjustment);
    work.enqueue(adjustment);
    outbox.appendDisputeResolved(dispute, decision, adjustment);
    return commands.record(command, decision, adjustment);
}
```

Assume authorized lifecycle admission, validated sequence, scoped key coordination, linked records and a protected claim. Persist the final action disposition with its decision. The engine call occurs after commit.

#### Illustrative principal completion

```java
@Transactional
public void completeAdjustment(
        CompletionTicket ticket, ConfirmedAdjustment evidence) {
    var source = sources.lock(ticket.sourceId());
    var claim = claims.lock(ticket.claimId());
    var adjustment = adjustments.lock(ticket.adjustmentId());
    ownership.verify(ticket, adjustment);
    if (adjustment.isCompleted()) {
        adjustment.verifySameEffect(evidence);
        return;
    }
    evidence.verifyAgainst(source, claim, adjustment);
    claim.convertToPosted(evidence.transactionId());
    adjustment.complete(evidence.transactionId());
    work.complete(ticket);
    outbox.appendAdjustmentCompleted(adjustment);
}
```

The sketches omit supporting types and wiring. Require valid scope, source relationships, current authority, epoch, versions and evidence revision at commit. Use detached evidence. Never hold a commerce lock or borrowed connection across participant I/O. Corrections have their own completion path preserving the posted claim and §19 restriction.

### 23. Reconcile adjustments independently

Use ADR 0016's `DISPUTE_ADJUSTMENT` profile. Link the source, contested principal, decision and rules, claim allocation, adjustment, engine operation, participant legs, journal, independently sourced movements and eligible merchant notifications.

| Observation | Treatment |
|---|---|
| Award and matching posted adjustment | Verify and retain the agreement |
| Award without proven movement | Preserve the outstanding obligation |
| Participant credit with missing acknowledgement | Observe the original operation |
| Duplicate applied credit | Open a discrepancy and restrict unsafe returns |
| Incorrect amount or currency | Record conflict |
| Multiple plausible adjustment references | Preserve ambiguity |
| Statement-only chargeback | Investigate unmanaged activity and protect affected scope |
| Required participant unavailable | Record incomplete evidence |
| Posted adjustment followed by correction | Preserve both effects and assess entitlement separately |

Reconciliation cannot independently issue a chargeback, reject a dispute, release a claim or rewrite a posting. A review cannot replace arbitration or establish payment finality. Respect completeness, independent provenance and admission restrictions under ADR 0016.

### 24. Preserve lifecycle isolation and recover durable deadlines

Bind execution to the original environment, fixture, simulation run and generation. Workers also carry operation identity and ownership epoch. Separate historical inspection from execution authority.

| Condition | Required behavior |
|---|---|
| Worker terminates before a deadline | Recover the original durable timer |
| Replacement starts after the deadline | Resolve earlier admitted actions and apply the due rule once |
| Lease expires | Assign a new epoch and fence the former worker |
| Virtual time pauses | Permit eligible operational inspection and recovery |
| Virtual time advances | Process eligible deadlines independently of credentials and lease expiry |
| Reset or restore requested | Enforce ADR 0014 attachment, exclusion and lifecycle restrictions |
| Platform starts a fresh run | Preserve previous history and quarantine old execution |
| `FAILED_RESTORE` | Suspend financial dispatch |
| Earlier-generation command or cursor | Refuse mutation or traversal in the new context |
| Earlier-generation event | Quarantine without affecting current business state |

The [current simulation lifecycle](../architecture/simulation-lifecycle.md) uses boot-scoped in-memory callbacks. Retain deadlines durably and reconstruct eligible timer work only under valid original authority.

| Experiment | Evidence established |
|---|---|
| Lease takeover | Ownership recovery |
| Supervised process termination and replacement with retained run and stores | Same-run process recovery when continuity is proven |
| Current platform JVM restart | Fresh-run isolation and previous-run quarantine |
| Recorded replay on fresh fixtures | Reproducibility |
| Supported snapshot restore | Reconstruction within lifecycle limits |

A current platform JVM restart creates a fresh baseline. For the overdue-timer experiment terminate a separately supervised recovery process or use another approved execution boundary while the original platform run stays active. Witness exit, new incarnation, original generation, stores, timer and ordering continuity. Quarantine if authority is unproven. No new production service is mandated.

### 25. Require independent evidence and reproducible verification

Use the [financial evidence report](../testing/financial-evidence-report.md) and [v1 schema](../../contract/testing/financial-evidence-report-v1.schema.json). Freeze the trusted verification plan before execution. Record fixture and profile revisions, source identities, participants, execution topology, process and persistence boundaries, initial principal and balances, rules, actions, deadlines, sequence, evidence references, decisions, adjustments and corrections.

Include operation bindings, participant counts, journals, capacity transitions, event causality, fulfilment and interruption evidence. Derive expectations independently of the implementation.

| Value type | Example observations |
|---|---|
| `MONEY` | Contested, reserved and posted principal, available capacity and signed eight-place deltas by currency |
| `COUNT` | Cases, decisions, applied legs, journals, adjustments, corrections, events and fulfilments |
| `STATE` | Procedural, financial, claim and deadline outcomes |
| `FLAG` | Original payment preserved, correct actor, evidence continuity, ordering and effect uniqueness |

Verify the actual recipient even when journals balance. Independently establish the credit for a posted award and claim release for a rejection. Reject invalid report structures before evaluation. Recompute each verdict.

| Verdict | Meaning |
|---|---|
| `PASS` | All mandatory evidence and applicable checks agree |
| `FAIL` | At least one proven contradiction, even with other evidence missing |
| `INCOMPLETE` | Mandatory evidence unavailable without established contradiction |
| `UNRUN` | No eligible execution |

A test explicitly expecting preserved uncertainty may pass that objective. It cannot satisfy a separate requirement for successful financial completion. Repeat each reference case three times on fresh fixtures. Normalize generated IDs by relationship, compare with frozen expectations and peers, and preserve the first divergence.

### 26. Introduce the architecture incrementally

Follow the [transition plan](../architecture/transition-plan.md).

| Stage | Required capability |
|---|---|
| Before M3D | Adopt shared capacity, identity, lifecycle, transaction and evidence prerequisites |
| M3D | Opening, eligibility, evidence and principal reservation in isolated enabled fixtures |
| M3D verification | FR-19, T5 admission, FC-014a opening branch and refund contention |
| Before M3E | Approve procedural rules, deadline ordering, adjudication and adjustment contracts |
| M3E | Representment, escalation, arbitration, award, rejection and adjustment execution |
| M3E verification | FR-20–21, FC-014a/b, correction and interruption experiments |
| M3E replay | FR-22–24, FC-023, lifecycle isolation and divergence reporting |
| Later milestones | Advanced profiles, provisional credit, partial awards, fees and institutional settlement |

Do not open unrestricted dispute admission before resolution and recovery exist. Use additive Flyway migrations. Validate scoped identities, uniqueness and existing references. Preserve all transfers, authorizations and journals. Deploy readers before writers and separately gate admission, adjudication and execution. Never infer historical disputes from ordinary transfers.

For rollback stop new admissions, retain deadlines, cases, reservations, awards and execution identities, fence incompatible workers, preserve outbox and inbox history and maintain compatible evidence readers. Restore a compatible recovery path, reconcile outstanding obligations and repeat the gates before resuming. Block incompatible downgrades and fix forward where necessary. Disabling a feature cannot release a claim. A downgrade cannot reverse a participant effect.

## Worked examples

### A. Successful chargeback after partial refund

FC-014a uses fresh synthetic USD accounts without fees or unrelated activity. Amounts in the examples use abbreviated decimal display.

| Step | Buyer | Merchant | Posted refunds | Reserved disputes | Posted chargebacks | Available |
|---|---:|---:|---:|---:|---:|---:|
| Initial | 100 | 20 | — | — | — | — |
| Collect 50 | 50 | 70 | 0 | 0 | 0 | 50 |
| Dispute 20 | 50 | 70 | 0 | 20 | 0 | 30 |
| Reject refund 35 | 50 | 70 | 0 | 20 | 0 | 30 |
| Refund 30 | 80 | 40 | 30 | 20 | 0 | 0 |
| Award 20 | 80 | 40 | 30 | 20 | 0 | 0 |
| Complete adjustment | 100 | 20 | 30 | 0 | 20 | 0 |
| Repeat decision | 100 | 20 | 30 | 0 | 20 | 0 |

Require one original collection of 50, one completed refund, one dispute, one award, one chargeback, one applied adjustment debit and credit, zero duplicate effects and zero remaining capacity.

### B. Merchant wins arbitration

Repeat A through the completed refund. The merchant supplies evidence, the reviewer escalates and the arbitrator rejects the claim.

| Step | Buyer | Merchant | Reserved disputes | Available |
|---|---:|---:|---:|---:|
| After refund 30 | 80 | 40 | 20 | 0 |
| Representment | 80 | 40 | 20 | 0 |
| Arbitration | 80 | 40 | 20 | 0 |
| Reject dispute | 80 | 40 | 0 | 20 |
| Repeat rejection | 80 | 40 | 0 | 20 |

Require one release and no chargeback.

### C. Earlier refund reservation wins

Collect 50 and reserve a refund of 35. Only 15 remains. Refuse a dispute of 20 with `RETURN_CAPACITY_EXCEEDED`. Preserve the earlier reservation. Reverse admission order and refuse the later refund of 35 instead.

### D. Exact deadline boundary

Open at `2026-12-01T10:00:00Z` with a seven-day deadline. Test each branch independently on a fixture supporting millisecond precision.

| Virtual admission | Outcome |
|---|---|
| `2026-12-08T09:59:59.999Z` | Timely |
| `2026-12-08T10:00:00.000Z` | Late |
| `2026-12-08T10:00:00.001Z` | Late |

For representment first establish a timely contest. Verify the time, sequence, actor, case version and deadline disposition in each branch.

### E. Timely submission with delayed processing

Admit valid representment one tick before expiry and pause the case worker. Advance beyond expiry. Resume processing. Apply the earlier valid representment before checking the due timer. Require an obsolete timer and no default award.

### F. Overdue timer after worker termination

Persist an open case and deadline. Terminate the supervised timer worker. Advance the original virtual clock beyond the deadline. Start a replacement with retained storage. Inspect earlier admissions, apply the eligible default and repeat the sweep. Require one decision and adjustment. Preserve termination and replacement evidence.

### G. Chargeback credit acknowledgement lost

Collect 50 and award 20. The merchant debit and buyer credit succeed, but the reply disappears. Observe balances 70/50 independently. The case is `AWARDED`, the adjustment `UNCERTAIN`, disputed principal 20 and arithmetic remainder 30. Withhold authoritative capacity if required evidence is missing. Confirm the original credit and convert the reservation once. Balances remain 70/50.

### H. Insufficient merchant liquidity

After collecting 50, separately recorded merchant activity leaves liquidity of 10. Award 20. The engine definitively rejects the debit. Require `AWARDED`, `REVIEW_REQUIRED`, zero applied adjustment debits and credits, outstanding obligation 20 and protected principal 20. Never silently retry with a new key.

### I. Repeated award under different keys

Lose the response to `AWARD-001`. Repeat the equivalent award with `AWARD-002`. Require one decision, adjustment, financial operation, execution identity, logical resolution event and eventual completion event. A later contradictory rejection conflicts.

### J. Worker crashes after engine commit

Terminate the worker after the engine commits and before commerce completion. Observe the original operation and verify its evidence. Repair the missing completion, claim conversion and eligible notification together. Do not invoke a second financial operation.

### K. Corrected chargeback

| Step | Buyer | Merchant | Available capacity |
|---|---:|---:|---|
| Collection 50 | 50 | 70 | 50 |
| Refund 15 | 65 | 55 | 35 |
| Chargeback 20 | 85 | 35 | 15 |
| Correction authorized | 85 | 35 | Under review |
| Full correction posted | 65 | 55 | Under review |

Preserve the decision, chargeback and correction. Do not automatically advertise 35 of available capacity.

### L. Dispute during fulfilment

Pause the Spring Boot store after reading PAID. Commit the dispute before the local shipment decision. Force both commit orders between adverse receipt insertion and the local decision. A committed receipt blocks shipment even with its processor paused. A committed decision invokes the queued, uncertain or dispatched policy. Verify no duplicate fulfilment.

### M. Independent payment progress

Pause uncertain adjustment recovery for order A. Complete an independent payment B before releasing A. Retain independent account observations, transaction boundaries, lock duration, connection availability, scheduling and causal order. Resume A using its original identity. This extends the FC-025a–c principle without allocating a new matrix ID.

### N. Transfer-only dispute

Verify the original parties and principal of a completed A-to-B transfer. Exercise award and rejection on fresh `COMPLETED_TRANSFER` fixtures. Require shared principal and execution safeguards without a merchant checkout, intent, shipment, store database or merchant stream. Make no merchant coverage claim from this experiment.

## Security and data protection

Require explicit operator controls, separate authorization, registered synthetic artifacts, restricted case access and sanitized exports. Exclude real cards, customer documents, arbitrary remote retrieval, credentials, caller-controlled destinations or engine identities and unrestricted correction controls. Verify ownership and original scope on every command, receipt replay and read. Use operational time for credential freshness.

| Proposed initial limit | Value |
|---|---:|
| Business or action reference | 128 characters |
| Free-text reason | 1,000 characters |
| Evidence references per action | 20 |
| Evidence items per dispute | 100 |
| Individual synthetic artifact | 1 MiB |
| Total evidence per case | 5 MiB |
| Inspection page | 100 items |

Review these limits against infrastructure and stricter contract constraints. Resource exhaustion cannot cause silent acceptance, discarded evidence, automatic release or a fabricated decision.

## Observability and operational recovery

Measure admitted and duplicate disputes, capacity refusals, disputed principal, deadline backlog, overdue actions, representment, arbitration, outcomes, pending and uncertain adjustments, failed obligations, correction restrictions, suppressed timers, worker takeovers, fenced writes, outbox lag, discrepancies and evidence verdicts. Separate money by currency and keep individual IDs out of metric labels.

Provide restricted navigation from order and collection through dispute, claim, evidence, decision, adjustment, operation, transfer, participant legs, journal, reconciliation, event and fulfilment decision. Identify the oldest obligation and permitted next action.

| Condition | Operator response |
|---|---|
| Deadline overdue | Verify ordering and timer eligibility |
| Adjustment uncertain | Observe original engine and participant evidence |
| Merchant debit rejected | Retain the award and investigate liquidity |
| Participant unavailable | Preserve uncertainty and retry observation safely |
| Original engine evidence missing | Apply ADR 0010 execution eligibility |
| Incorrect or duplicate effect | Block unsafe actions, retain evidence and open a discrepancy |
| Correction pending | Preserve history and capacity restriction |
| Previous run or missing authority | Quarantine or stop dispatch |

Never clear a backlog by deleting cases, manually releasing claims, resetting databases or changing original transfers.

## Alternatives considered

| Alternative | Reason for rejection or deferral |
|---|---|
| Add DISPUTED to the payment intent | Conflates collection success with subsequent claims |
| Rewrite the original transaction | Destroys history and replay evidence |
| Treat a chargeback as a merchant refund | Loses adjudication authority, evidence and deadlines |
| Automatically credit on opening | Introduces provisional funding, liability and reversal complexity |
| Release after execution failure | Allows another return against an outstanding award |
| Give disputes automatic priority | Preempts earlier reservations |
| Allow partial awards immediately | Requires additional allocation and correction rules |
| Use wall time or in-memory callbacks alone | Breaks determinism or durable deadline recovery |
| Order solely by case-row locking | Lets a late timer overtake earlier admission |
| Replace transfers after lost replies | Risks duplicate movement |
| Restore capacity automatically after correction | Assumes an unapproved entitlement policy |
| Let reconciliation issue chargebacks | Grants financial authority to an observation workflow |
| Deploy a dispute microservice now | Adds distributed consistency and operational cost without demonstrated need |
| Implement commercial schemes directly | Introduces unsupported fidelity and maintenance obligations |

## Consequences

Developers can test disputes from opening to proven adjustment independently of checkout. Original history remains intact, contention follows a shared principal model, and deadlines and interrupted adjustments become reproducible. The design retains the modular monolith and existing financial ownership.

Durable ordering requires coordination. Evidence retention costs storage. Uncertainty can protect principal for an extended period. Failed awards need an investigation path. Corrections may suspend returns. Explicit roles and independent probes increase fixture complexity.

Defer provisional credit, partial awards, multiple components, fees, scheme penalties, multi-stage chargebacks, appeals, reopened adjudication, FX, automated evidence scoring, real-world certification, institutional settlement and automatic entitlement restoration.

## Verification

These proposed local DS checks supplement the [financial correctness matrix](../testing/financial-correctness-matrix.md). They allocate no new FC families. All start **UNRUN**.

### Admission and identity

| ID | Required assertion |
|---|---|
| DS-001 | Open against an eligible confirmed collection |
| DS-002 | Open against a verified completed transfer |
| DS-003 | Reject an authorization without capture |
| DS-004 | Refuse an unresolved original payment |
| DS-005 | Reject a fully returned collection |
| DS-006 | Reject foreign-run sources |
| DS-007 | Reject foreign-owner references |
| DS-008 | Reject unsupported reason codes |
| DS-009 | Reject unsupported scheme revisions |
| DS-010 | Preserve the original source through configuration changes |
| DS-011 | Replay an identical admission key |
| DS-012 | Reject changed content under an existing key |
| DS-013 | Refuse duplicate logical claims under different keys |
| DS-014 | Reject changed meaning under the same dispute reference |
| DS-015 | Commit only one dispute during concurrent identical admission |
| DS-016 | Prevent duplicate principal through alternate source profiles |

### Money and shared capacity

| ID | Required assertion |
|---|---|
| DS-017 | Accept exact eight-place monetary values |
| DS-018 | Accept the smallest positive supported principal |
| DS-019 | Reject zero and negative amounts |
| DS-020 | Reject exponents and numeric JSON tokens |
| DS-021 | Reject excessive fractional precision |
| DS-022 | Reject silent normalization of 1.0000000000000001 |
| DS-023 | Reject incompatible currencies |
| DS-024 | Reserve principal without moving money |
| DS-025 | Reject claims exceeding remaining capacity |
| DS-026 | Preserve an earlier refund reservation |
| DS-027 | Preserve an earlier dispute reservation |
| DS-028 | Race refund and dispute admission with both commit orders |
| DS-029 | Preserve the original capacity refusal on key replay |
| DS-030 | Verify the USD 100 capacity example |
| DS-031 | Detect inconsistent capacity evidence |
| DS-032 | Reject partial awards under the reference profile |

### Procedure and deadlines

| ID | Required assertion |
|---|---|
| DS-033 | Record the authenticated operator and simulated actor |
| DS-034 | Reject unauthorized actor actions |
| DS-035 | Enforce permitted procedural transitions |
| DS-036 | Reject stale case versions |
| DS-037 | Accept a timely merchant contest |
| DS-038 | Accept valid representment |
| DS-039 | Reject incomplete mandatory evidence |
| DS-040 | Preserve immutable evidence revisions |
| DS-041 | Preserve the decision's original evidence set |
| DS-042 | Accept a response one tick before the deadline |
| DS-043 | Reject a response exactly at the deadline |
| DS-044 | Reject a response one tick after the deadline |
| DS-045 | Apply the same boundary to representment |
| DS-046 | Prevent a contest from extending the deadline |
| DS-047 | Preserve an earlier admitted action during delayed processing |
| DS-048 | Ignore a superseded deadline callback |
| DS-049 | Process a repeated timeout once |
| DS-050 | Recover an overdue timer after genuine worker termination, including timely contest-only recovery: admit `CONTEST` one tick before `D`, pause processing until the response timer is due, apply the contest and restart the worker before it handles expiry with no representment arriving; verify exactly one `REPRESENTMENT_EXPIRED` award for the original deadline, one adjustment binding and no effect from redelivering the old response callback |
| DS-051 | Verify default award following an unanswered claim |
| DS-052 | Verify default award following incomplete representment |
| DS-053 | Preserve a contested case awaiting arbitration |
| DS-054 | Record a reasoned arbitration award |
| DS-055 | Record a reasoned arbitration rejection |
| DS-056 | Reject contradictory final decisions |

### Adjustment and recovery

| ID | Required assertion |
|---|---|
| DS-057 | Create one adjustment per awarded dispute |
| DS-058 | Create no adjustment for a rejected dispute |
| DS-059 | Release rejected principal exactly once |
| DS-060 | Retain principal during pending execution |
| DS-061 | Convert reserved principal to posted principal atomically |
| DS-062 | Preserve the original successful payment |
| DS-063 | Complete FC-014a with balances 100/20 |
| DS-064 | Complete the rejection branch with balances 80/40 |
| DS-065 | Repeat an award under an identical command key |
| DS-066 | Repeat an award under a different command key |
| DS-067 | Lose the adjustment debit acknowledgement |
| DS-068 | Lose the adjustment credit acknowledgement |
| DS-069 | Lose compensation acknowledgement |
| DS-070 | Recover the original operation following engine commit |
| DS-071 | Reject a stale worker completion |
| DS-072 | Preserve an award after insufficient merchant liquidity |
| DS-073 | Distinguish unavailable lookup from absent evidence |
| DS-074 | Prevent delayed original execution from duplicating effects |
| DS-075 | Preserve balanced linked journals |
| DS-076 | Demonstrate independent payment progress during recovery |

### Corrections and reconciliation

| ID | Required assertion |
|---|---|
| DS-077 | Correct a proven posted chargeback through a new operation |
| DS-078 | Preserve original chargeback and correction evidence |
| DS-079 | Reject correction of an uncertain adjustment |
| DS-080 | Reject duplicate full corrections |
| DS-081 | Preserve protective restrictions following correction |
| DS-082 | Prevent review closure from restoring entitlement |
| DS-083 | Match an independently sourced chargeback statement |
| DS-084 | Detect a conflicting adjustment amount |
| DS-085 | Preserve ambiguous adjustment candidates |
| DS-086 | Detect duplicate applied adjustment effects |

### Events, lifecycle and replay

| ID | Required assertion |
|---|---|
| DS-087 | Publish one logical opening event |
| DS-088 | Publish one logical resolution event |
| DS-089 | Publish completion only after proven financial posting |
| DS-090 | Recover lost outbox delivery without duplicate execution |
| DS-091 | Block fulfilment on a committed pending adverse receipt |
| DS-092 | Exercise both shipment and dispute receipt commit orders |
| DS-093 | Reject earlier-generation actions and cursors |
| DS-094 | Fence invalid lifecycle transitions during unresolved adjustments |
| DS-095 | Preserve operational time during virtual advancement |
| DS-096 | Distinguish platform restart, worker restart and replay |
| DS-097 | Execute three fresh equivalent dispute experiments |
| DS-098 | Detect a deliberately divergent dispute decision |
| DS-099 | Validate and independently recompute financial evidence |
| DS-100 | Complete transfer-only dispute and recovery without merchant dependencies |

### Suggested Java test suites

```text
DisputeAdmissionIntegrationTests
DisputeBusinessIdentityTests
DisputeEligibilityTests
DisputeRuleProfileTests
DisputeStateMachineTests
DisputeActorAuthorizationTests
DisputeEvidenceHistoryTests
DisputeVirtualDeadlineTests
DisputeDeadlineOrderingTests
DisputeDeadlineRecoveryIntegrationTests
DisputeRepresentmentTests
DisputeArbitrationTests
DisputeReturnCapacityConcurrencyTests
ChargebackAdjustmentIntegrationTests
ChargebackUnknownRecoveryIntegrationTests
ChargebackCompensationIntegrationTests
ChargebackCorrectionIntegrationTests
DisputeOutboxIntegrationTests
DisputeMerchantInboxIntegrationTests
DisputeReconciliationIntegrationTests
DisputeLifecycleIsolationTests
DisputeProcessRestartIntegrationTests
DisputeReplayIntegrationTests
DisputeFinancialEvidenceTests
```

Use Java 21, Spring Boot, PostgreSQL Testcontainers, deterministic concurrency barriers, independent processes and participant observations. Generate property-based sequences of reservations, admissions, duplicate commands, evidence, clock advances, decisions, execution, lost replies, interruption, repeated delivery and corrections. Check the applicable invariants after every commit using an independent reference model.

Run applicable cases with the Spring Boot store and Python HTTP client. Distinguish store behavior, controlled fixtures and independent participant execution. Include filing-window boundary tests, temporary evidence outages, queued command failures, authorization isolation and resource-limit checks in the applicable suites.

### Performance verification

Measure concurrent admission, shared-source contention, independent progress, deadline backlog, evidence retrieval, adjudication latency, adjustment recovery throughput, database connection consumption, outbox latency and restart recovery. Publish hardware, dataset, process topology, concurrency, throughput, p50/p95/p99, errors and recovery backlog. Agree NFR-07 budgets after measurement without weakening correctness.

## Requirements traceability

| Requirement | Sections | Verification |
|---|---|---|
| FR-15 | §§7–8 | DS-024–032 |
| FR-16–18 | §§11, 23 | DS-077–086 plus independent statement tests |
| FR-19 | §§1–9 | DS-001–032 |
| FR-20 | §§10–15 | DS-033–056 |
| FR-21 | §§16–19 | DS-057–082 |
| FR-22 | §§11–13, 25 | DS-040–050, DS-097 |
| FR-23 | §§24–25 | DS-096–099 |
| FR-24 | §24 | DS-093–096 |
| NFR-01 | §§6–8, 17–19 | DS-017–032, DS-057–086 |
| NFR-02 | §§18, 24 | DS-067–076, DS-090, DS-096 |
| NFR-03 | §25 | DS-097–099 |
| NFR-04 | §§5, 24 | DS-006–007, DS-093–096 |
| NFR-05 | §§4, 11, 21 | DS-033–041 and security verification |
| NFR-06 | §§2, 21–22 | Shared client and transfer-only checks |
| NFR-07 | §26 | Published performance measurements |
| NFR-08 | §26 | Existing M3 onboarding evaluation |
| NFR-09 | §§18, 23–25 | Independent inspection and recovery evidence |
| NFR-10 | §21 | Existing M3 accessibility evaluation |

### Financial correctness matrix alignment

| Existing case | Relationship |
|---|---|
| FC-011d | Adverse receipt and shipment decision ordering |
| FC-012 | Concurrent capacity protection |
| FC-013 | Preserve refund business identity during dispute contention |
| FC-014a | Opening, refund overlap, award, rejection and repeated decision |
| FC-014b | Deadline boundaries and overdue timer restart |
| FC-021 | Independent statement and adjustment reconciliation |
| FC-023 | Fresh-fixture replay and deliberate divergence |
| FC-025a–c | Independent progress principle |
| FC-026 | Shared-account contention and conservation |

### Related verification

| ADR | Relevant obligations |
|---|---|
| 0010 | Stable identity and safe execution following interrupted dispatch |
| 0011 | PI-026–029 and preservation of the paid objective |
| 0012 | CM-023 and shared capacity serialization |
| 0013 | EV-046 and EV-048 adverse receipt ordering |
| 0014 | LC-041, LC-054 and LC-055 |
| 0015 | RF-062–072 and RF-094–100 |
| 0016 | SR-077–088 and SR-098–113 |

## Documentation alignment

Before enablement reconcile the [product vision](../product-vision.md), [glossary](../glossary.md), [domain model](../financial-domain-model.md), [sandbox architecture](../architecture/application-sandbox.md), [M3 SRS](../requirements/m3-application-sandbox.md), [M3 SDD](../design/m3-application-sandbox.md), correctness matrix, transition plan, [test strategy](../testing/m3-test-strategy.md), [traceability](../requirements/m3-traceability.md), financial evidence profiles and [competitive review](../research/competitive-architecture-review-2026-12.md).

Update OpenAPI, API catalogue, operator documentation, CLI, Cockpit and examples with the corresponding implementation. Preserve existing participant contracts, authorization transitions, transfer recovery and ledger ownership. Acceptance alone exposes no endpoint.

## Decision requested

Adopt the independent dispute aggregate, shared protected principal, versioned synthetic rules, immutable evidence, serialized virtual deadlines, representment and arbitration, durable decision-linked adjustments, conservative correction restrictions and independent verification.

Review the 26 decisions together, particularly deadline sequencing, duplicate claim identity, failed award execution and corrected return entitlement. Leave recorded replay format, compatibility and comparison policy to ADR 0018. Institutional clearing and settlement remain outside M3 and within proposed M6.
