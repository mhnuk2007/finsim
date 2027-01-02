# ADR 0011: Merchant payment intent and attempt lifecycle

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-04 at 11:34:20 UTC, seven full days after [PR #460](https://github.com/mhnuk2007/finsim/pull/460) opened on 2026-12-28 at 11:34:20 UTC.
- **Target:** M3B–M3C, subject to [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A buyer tries to pay USD 50 for one order. The first funding alias is declined. A second attempt succeeds but the store loses its response. Which request may create another attempt? When may the store ship? What happens if cancellation races with capture?

The merchant needs a stable collection objective across attempts, while the financial engine must preserve the original execution identity through a retry. [Proposed ADR 0010](https://github.com/mhnuk2007/finsim/pull/459) defines the identity and recovery guarantees this decision depends on. Resolve any changes to that proposal before activating merchant writes.

At [7019a35](https://github.com/mhnuk2007/finsim/tree/7019a352901173aba62fccc0671511d2a7ea4099), platform clients can authorize, capture, void, transfer, inspect and resolve. Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for uncertain transfers, [ADR 0004](0004-card-authorization-lifecycle.md) for reservations and capture, and [ADR 0005](0005-simulation-snapshot-reset-restore.md) for run isolation. [ADR 0006](0006-ledger-read-api.md) describes supporting ledger evidence.

### Review inputs

- [Glossary #445](https://github.com/mhnuk2007/finsim/pull/445), [vision #446](https://github.com/mhnuk2007/finsim/pull/446), [domain model #447](https://github.com/mhnuk2007/finsim/pull/447) and [sandbox architecture #448](https://github.com/mhnuk2007/finsim/pull/448) establish separate merchant and financial responsibilities.
- [SRS #451](https://github.com/mhnuk2007/finsim/pull/451) §§4–7 and [SDD #452](https://github.com/mhnuk2007/finsim/pull/452) §§5–8 describe the initial flow. This proposal maps conceptual Created to REQUIRES_PAYMENT_METHOD and Review to REVIEW_REQUIRED. It adds explicit CANCELLING and read-only attempt history.
- [Correctness matrix #455](https://github.com/mhnuk2007/finsim/pull/455), [transition plan #456](https://github.com/mhnuk2007/finsim/pull/456), [test strategy #457](https://github.com/mhnuk2007/finsim/pull/457) and [traceability #458](https://github.com/mhnuk2007/finsim/pull/458) supply the evidence and release gates.

## Decision

**Keep one immutable collection objective per scoped merchant order. Permit sequential attempts, at most one active or unresolved attempt and at most one successful collection.** A transport retry recovers existing work. Only an explicit new confirmation after a cleared rejection can start another attempt.

### 1. Ownership and identity

| Record | Owner and invariant |
|---|---|
| Order | The store owns price, inventory, business cancellation and shipping. It persists its command identity before HTTP |
| Payment intent | Commerce owns one objective per environment, merchant, original simulation run and order reference. Its identity survives rejected attempts |
| Payment attempt | Commerce assigns an opaque ID and increasing number under the intent. Pin the funding alias and its resolved instrument for that attempt |
| Financial operation | The engine owns the authorization, transfer, leg outcomes and postings. Commerce retains durable references and stable operation keys under ADR 0010 |
| Collection | One successful attempt establishes the exact full collection. Preserve its parties, amount, currency, time and financial evidence |
| Return or dispute | Each subsequent operation has its own identity and links to the source collection. Neither reopens the objective |

```mermaid
erDiagram
    MERCHANT ||--o{ PAYMENT_INTENT : owns
    PAYMENT_INTENT ||--o{ PAYMENT_ATTEMPT : tracks
    PAYMENT_ATTEMPT ||--o{ OPERATION_BINDING : coordinates
    PAYMENT_ATTEMPT ||--o| COLLECTION : establishes
    PAYMENT_INTENT ||--o| COLLECTION : satisfies
    COLLECTION ||--o{ REFUND : supports
    COLLECTION ||--o{ DISPUTE : supports
    DISPUTE ||--o{ ADJUSTMENT : produces
```

Derive scope and destination from trusted configuration. A lifecycle generation fences workers without expanding order uniqueness. Keep order reference, scoped ownership, amount, currency and capture mode immutable. For a changed price, safely close the old objective where eligible and use a distinct order revision. A revised reference must never bypass unresolved work on the original order.

M3 accepts a synthetic funding alias at confirmation and supports only AUTOMATIC full collection. Defer instrument attachment, manual merchant capture, split tender and automatic intent expiry. Platform clients retain existing partial capture functionality.

### 2. States and invariants

The intent describes the objective. The attempt describes one execution. The following mapping applies to the current attempt. Earlier terminal attempts remain unchanged.

| Intent | Attempt | Meaning |
|---|---|---|
| REQUIRES_PAYMENT_METHOD | None | Ready for the first confirmation |
| PROCESSING | CREATED or AUTHORIZING | Work admitted or authorization underway |
| AUTHORIZED | AUTHORIZED | An eligible hold exists. Fulfilment remains blocked |
| COLLECTING | CAPTURING | Final capture has been claimed or dispatched |
| CANCELLING | CANCELLING if an active attempt exists | Cancellation admitted. Exclusion of dispatch or release of a hold remains to be proven |
| UNCERTAIN | UNCERTAIN | A financial outcome is unknown, including an uncertain void |
| REVIEW_REQUIRED | REVIEW_REQUIRED | Automatic progression is unsafe |
| REJECTED | REJECTED | The latest attempt failed definitively and its effects are cleared. An explicit retry may be eligible |
| PAID | SUCCEEDED | Full collection is proven. Terminal for the collection objective |
| CANCELLED | None, CANCELLED or a previously REJECTED attempt | Objective closed with no collection, outstanding operation or hold. Terminal |

CREATED, AUTHORIZING, AUTHORIZED, CAPTURING, CANCELLING, UNCERTAIN and REVIEW_REQUIRED all occupy the active attempt slot. SUCCEEDED, REJECTED and CANCELLED are terminal **attempt** states. A rejected intent can accept a new attempt without reopening its previous one. Do not create an artificial attempt to cancel an unused intent.

### 3. Permitted transitions

```mermaid
stateDiagram-v2
    [*] --> REQUIRES_PAYMENT_METHOD
    REQUIRES_PAYMENT_METHOD --> PROCESSING: Confirm
    REQUIRES_PAYMENT_METHOD --> CANCELLED: No work to release
    PROCESSING --> AUTHORIZED: Hold proven
    PROCESSING --> REJECTED: Failure cleared
    PROCESSING --> CANCELLING: Stop eligible work
    PROCESSING --> UNCERTAIN: Outcome unknown
    PROCESSING --> REVIEW_REQUIRED: Evidence conflict
    AUTHORIZED --> COLLECTING: Claim final capture
    AUTHORIZED --> CANCELLING: Claim cancellation
    AUTHORIZED --> REJECTED: Expiry cleared
    AUTHORIZED --> UNCERTAIN: Outcome unknown
    AUTHORIZED --> REVIEW_REQUIRED: Evidence conflict
    COLLECTING --> PAID: Full collection proven
    COLLECTING --> REJECTED: Failure cleared
    COLLECTING --> UNCERTAIN: Outcome unknown
    COLLECTING --> REVIEW_REQUIRED: Partial or conflicting
    CANCELLING --> CANCELLED: Exclusion and release proven
    CANCELLING --> UNCERTAIN: Outcome unknown
    CANCELLING --> REVIEW_REQUIRED: Evidence conflict
    UNCERTAIN --> REVIEW_REQUIRED: Recovery blocked
    UNCERTAIN --> AUTHORIZED: Eligible unused hold
    UNCERTAIN --> CANCELLING: Resume cancellation
    UNCERTAIN --> PAID: Collection proven
    UNCERTAIN --> REJECTED: Failure cleared
    REVIEW_REQUIRED --> PAID: Collection proven
    REVIEW_REQUIRED --> REJECTED: Failure cleared
    REVIEW_REQUIRED --> CANCELLING: Safe cancellation recovery
    REJECTED --> PROCESSING: New attempt
    REJECTED --> CANCELLED: Abandon order
    PAID --> [*]
    CANCELLED --> [*]
```

The diagram lists allowed intent edges. Re-observing the same state is permitted without duplicating its effects. When recovering missed transitions, record the intervening evidence in order. Do not invent an execution that did not occur.

For each permitted intent edge, apply the corresponding attempt state from section 2 in the same commerce transaction. Within PROCESSING, CREATED may advance to AUTHORIZING. Moving from REJECTED to PROCESSING creates a new CREATED attempt. Closing an already rejected intent preserves the previous REJECTED attempt. No terminal attempt changes state.

```mermaid
flowchart TD
    A["Attempt created"] --> B["Authorizing"]
    B --> H["Authorized"]
    H --> D{"Which claim wins?"}
    D -->|Cancellation| C["Cancelling"]
    D -->|Capture| P["Capturing"]
    C -->|Release proven| X["Cancelled"]
    P -->|Full collection| Y["Succeeded"]
    P -->|Failure cleared| Z["Rejected"]
    C -->|Lost reply| U["Uncertain"]
    P -->|Lost reply| U
    U --> R["Recover original operation"]
```

This attempt diagram illustrates the capture and cancellation race. The intent transition rules and mapping above govern all paths. An authorization rejection before capture also requires proof of cleared effects.

### 4. Admission and retry

1. Validate trusted scope, current run and generation. Require a positive exact amount in a permitted currency. Reject unsupported precision before normalization. Preserve synthetic provenance.
2. Check the scoped command key, target and canonical payload before evaluating a **new** action. Equivalent replay returns the original receipt even if current state has advanced. Changed use of the same key conflicts. An earlier receipt never overwrites current state.
3. On creation with another key, return the existing intent for the same scoped order and equivalent objective. Reject a changed objective. Never create a second intent for a paid or cancelled order.
4. Serialize new confirmation against cancellation and other confirmations. Only REQUIRES_PAYMENT_METHOD and a cleared REJECTED objective can admit a new attempt. For a cleared REJECTED intent, require a matching `expectedVersion` or `replacesAttemptId` precondition **after** step 2's command-receipt check so delayed pre-rejection confirmations are rejected while equivalent replays still return their original receipt. Verify no collection, outstanding effect, pending cancellation or competing attempt. Reject invalid aliases before financial execution.
5. Persist the attempt, original command receipt, required binding and durable work before dispatch. Concurrent different-key confirmations during active work receive a conflict with a permitted inspection reference. A new funding alias requires a new eligible attempt. Never change an uncertain attempt's funding source or provider.

The first attempt starts at 1. Sequence numbers increase under the same intent. Never recycle an attempt number or reuse an engine key to start another business attempt.

### 5. Collection and recovery

Request the entire amount as a final capture against the original eligible authorization. The worker must win the capture claim before sending it. A pending hold is insufficient to mark PAID. Verify matching scope, order, parties, attempt, authorization, transfer, currency, exact amount and consistent financial posting evidence. Preserve the successful collection and publish its logical transition once. Commerce never posts a second financial journal.

| Observation | Required response |
|---|---|
| Lost authorization, capture or void reply | Inspect the original binding. Preserve restrictions while evidence is inconclusive |
| Debit confirmed, credit inconclusive | Keep UNCERTAIN and the protected reservation. Resolve the original transfer |
| Credit definitively refused after debit | Follow ADR 0001 compensation. While reversal evidence is missing, retain UNKNOWN / REVERSE_DEBIT in the engine and UNCERTAIN in commerce |
| Reversal refused, conflicting identity or unsafe recovery | Block automatic action in REVIEW_REQUIRED. Preserve diagnostic evidence |
| Unexpected partial capture, for example 30 of 50 | Record the actual 30, block fulfilment and any replacement full charge. Do not automatically collect the difference |
| Engine succeeded before commerce committed | Repair the original collection and event once. Never repeat the capture |
| Authorization expired before capture | Verify absence of pending work and release of the hold before REJECTED or completion of an admitted cancellation |
| Expiry during unresolved capture | Preserve the reservation under ADR 0004. Resolve first, then account for any unused remainder |

A new attempt requires positive proof of failure, completed compensation where applicable, zero remaining reservation and exclusion of late execution. Never convert a timeout into REJECTED. An unavailable lookup and an empty lookup alone cannot establish absence of effects. Retry observation within bounds. Escalate when automatic recovery cannot safely progress.

### 6. Cancellation is asynchronous when work remains

Accept cancellation of an untouched or cleared rejected intent directly as CANCELLED. For eligible processing or authorized work, persist the cancellation command and CANCELLING transition together. Block new confirmation and capture claims immediately. Retain the cancellation objective across uncertainty, process restarts and review. Never resume automatic capture on an intent with an admitted cancellation.

```mermaid
sequenceDiagram
    participant S as Store
    participant C as Commerce
    participant E as Engine
    S->>C: Cancel authorized intent
    alt Cancellation claim wins
        C->>C: Fence capture and commit CANCELLING
        C-->>S: 202 accepted
        C->>E: Void eligible hold with stable key
        E--xC: Release reply lost
        C->>C: UNCERTAIN with cancellation retained
        C->>E: Inspect original authorization and work
        E-->>C: Released, no capture outstanding
        C->>C: Resume CANCELLING and commit CANCELLED
    else Capture claim wins
        C-->>S: 409 cancellation blocked
        C->>E: Inspect original capture
        E-->>C: Current financial evidence
    end
```

| Current situation | New cancellation command |
|---|---|
| No attempt or definitively cleared rejection | Close without dispatch |
| Processing or unused authorization | Admit only if competing collection can be fenced. Inspect any in-flight authorization and release an eligible hold |
| Capture already claimed, UNCERTAIN or REVIEW_REQUIRED | Decline new cancellation until the original outcome is known. Continue recovery of any previously admitted cancellation |
| Already CANCELLING | Return existing progress without creating another void |
| PAID | Reject cancellation. Return value only through an eligible linked refund |
| CANCELLED | Return existing outcome without further effects |

Commit CANCELLED only after proving no collection, outstanding financial operation, remaining hold or earlier worker capable of late dispatch. A local lock cannot recall an HTTP request. If full collection is discovered during cancellation, preserve the financial evidence, enter review and reconcile to PAID when verified. Never report successful cancellation in that case.

### 7. Proposed merchant HTTP surface

Base path `/api/v1/commerce`. Require `Idempotency-Key` on mutations. Existing platform and participant routes remain unchanged. The following contract requires OpenAPI review before implementation.

| Method and path | Result |
|---|---|
| POST `/payment-intents` | 201 for creation, 200 for equivalent existing objective under another key |
| POST `/payment-intents/{id}/confirm` | 202 with durable command and attempt references |
| POST `/payment-intents/{id}/cancel` | 202 for pending cancellation, 200 for immediate or already completed cancellation |
| GET `/payment-intents/{id}` | 200 with current state, recovery restrictions and authorized evidence references |
| GET `/payment-intents/{id}/attempts` | 200 with scoped, read-only attempt history |

Creation example:

```json
{
  "orderReference": "ORDER-1001",
  "money": {"amount": "50.00000000", "currency": "USD"},
  "captureMode": "AUTOMATIC"
}
```

Confirm with a distinct command key and `{"fundingAlias":"buyer-a"}`. Acceptance proves admission. The authoritative inspection response must distinguish confirmed amounts from unknown participant effects.

```json
{
  "id": "pi_1001",
  "merchantId": "store-a",
  "simulationRunId": "run-a",
  "orderReference": "ORDER-1001",
  "status": "UNCERTAIN",
  "version": 4,
  "money": {"amount": "50.00000000", "currency": "USD"},
  "attemptId": "pa_1001_1",
  "attemptNumber": 1,
  "authorizationId": "auth_1001",
  "transactionId": "tx_1001",
  "collectedAmount": "0.00000000",
  "returnedAmount": "0.00000000",
  "recoveryRequired": true,
  "pendingAction": "REVERSE_DEBIT",
  "evidence": "/api/v1/commerce/payment-intents/pi_1001/evidence",
  "provenance": "SYNTHETIC"
}
```

Zero confirmed collection here does not prove the bank applied no debit. Expose only permitted evidence. Include the collection ID when confirmed, cancellation progress when relevant and subsequent return or dispute summaries when available.

### 8. Read-only attempt history

Scope every page to the authorized merchant, environment, run and intent. Use ascending attempt number, immutable attempt ID as tie-breaker, an opaque cursor and a bounded page size. Proposed defaults are 25 items and a maximum of 100. An unused intent returns an empty page.

Capture the highest admitted attempt number at the first page. Bind the cursor to that boundary, scope, generation and last returned position. Exclude newly admitted attempts until a fresh traversal. Report each attempt's current observed state and version. The cursor stabilizes membership, not a historical snapshot of mutable state.

```json
{
  "paymentIntentId": "pi_1001",
  "items": [
    {
      "attemptId": "pa_1001_1",
      "attemptNumber": 1,
      "status": "REJECTED",
      "version": 3,
      "reasonCode": "INSUFFICIENT_FUNDS",
      "provenance": "SYNTHETIC"
    },
    {
      "attemptId": "pa_1001_2",
      "attemptNumber": 2,
      "status": "SUCCEEDED",
      "version": 5,
      "transactionId": "tx_1002",
      "provenance": "SYNTHETIC"
    }
  ],
  "nextCursor": null,
  "provenance": "SYNTHETIC"
}
```

History reads must never dispatch, resolve, release, refund or fulfil. Exclude raw credentials, engine keys and private diagnostics. Reject invalid limits and malformed cursors with 400, expired cursors with 410 and invisible resources with 404. Never use a cursor as authorization.

### 9. Errors, versions and downstream actions

Use 400 for invalid inputs or missing keys, 401 for absent or invalid credentials, 403 for prohibited operations and 404 for invisible resources. Use 409 for conflicting command reuse, changed order objectives, competing attempts, blocked cancellation, review or reconciliation requirements. Include a stable error code and permitted next action. A timeout or 5xx leaves the caller responsible for recovering the original command. A current GET can return 200 with a financially REJECTED intent.

Advance the resource version monotonically for each externally visible durable change. A repeated receipt cannot regress a newer observation. PAID closes the original collection objective even when later summaries change. A full refund of 50 leaves a confirmed collection of 50 and a linked return of 50. No confirmation becomes eligible. A dispute reserves contested capacity without reopening the objective.

The store owns fulfilment. Only a verified full collection makes an order eligible for evaluation. Block known disqualifying conditions. If PAID v4 was observed before a delayed refund or dispute v5, cancel queued shipping where possible, investigate uncertain dispatch and apply business review after shipment. Never claim that a local order lock serializes remote financial changes.

### 10. Persistence, deployment and compatibility

Use durable uniqueness for scoped orders, attempt numbers, one active slot including CANCELLING and one collection per intent. Protect admission and completion with conditional versions, lifecycle generation and ownership checks. Keep external calls outside commerce row locks. Quarantine stale work and suspend financial dispatch during FAILED_RESTORE.

```java
public enum PaymentIntentStatus {
    REQUIRES_PAYMENT_METHOD, PROCESSING, AUTHORIZED, COLLECTING,
    CANCELLING, UNCERTAIN, REVIEW_REQUIRED, REJECTED, PAID, CANCELLED
}
```

```java
public enum PaymentAttemptStatus {
    CREATED, AUTHORIZING, AUTHORIZED, CAPTURING, CANCELLING,
    UNCERTAIN, REVIEW_REQUIRED, SUCCEEDED, REJECTED, CANCELLED
}
```

These Java 21 types belong to commerce. No existing transfer, authorization, ATM or participant state machine changes. Preserve ledger ownership, append-only history, exact money, synthetic provenance and existing key scopes. No new mandatory participant capability is required.

## Alternatives considered

| Option | Reason for rejection |
|---|---|
| Use a transfer as the merchant objective | Loses the distinction between a business order and multiple attempts |
| Create a new intent on every retry | Permits accidental duplicate collections |
| Mutate the amount on an existing objective | Makes prior authorization and command equivalence ambiguous |
| Treat authorization as payment or timeout as rejection | Permits premature fulfilment or a second charge |
| Collapse uncertainty into FAILED | Hides whether a new attempt is safe |
| Treat accepted cancellation as final | Can conceal an in-flight capture or unreleased hold |
| Replace PAID with refund and dispute states | Loses independent financial dimensions and risks recollection |
| Add automatic intent expiry and manual capture immediately | Introduces business deadlines and collection rules beyond the initial experiment |

## Consequences

Developers can retain one business objective across retries and inspect every attempt. The cost is additional state, concurrency checks, read models and recovery diagnostics. A blocked order may require investigation instead of automatic progress.

Run 3A experiments on the existing platform. In 3B introduce additive persistence, identity lookup and inspection before enabling merchant commands. In 3C activate automatic capture and cancellation only after both race outcomes and interruption recovery are proven. Do not manufacture merchant intents for historical transfers.

On rollback stop admissions, fence workers and preserve compatible readers and recovery capability. A binary downgrade cannot reverse a bank effect. Update the SRS, SDD, API examples, test strategy and traceability for CANCELLING and history before implementation. Subsequent decisions own transaction wiring, delivery, lifecycle coordination, return capacity, dispute policy and replay.

## Verification

The following proposed checks extend SRS T2 and T3. Require real commit boundaries, deterministic barriers, independent participant and ledger observations, store evidence and explicit reporting of unavailable evidence.

| Checks | Stimulus and expected result |
|---|---|
| PI-001–005 | Valid creation, duplicate creation, changed amount, invalid money and invalid alias. One scoped objective and zero unauthorized dispatches |
| PI-006–010 | Confirm, race keys, replay, authorize and collect. One attempt, no fulfilment on hold alone, one collection |
| PI-011–014 | Lose authorization, debit, credit and capture replies separately. Recover original references without new execution |
| PI-015–018 | Clear rejection, lose reversal reply, retry with another key while uncertain, delayed Confirmation B arrives *after* A clears to `REJECTED` without referencing the rejected attempt/version and is rejected, and explicit retry after clearance carrying a replacement precondition (`expectedVersion` or `replacesAttemptId`, checked *after* replaying any already-admitted key receipt). Only the explicit retry creates another attempt |
| PI-019–022 | Cancel untouched intent, release unused hold, race confirmation and cancel after collection. Force both winners. No false CANCELLED outcome |
| PI-023–025 | Expiry before and during capture, then unexpected partial capture. Preserve protected funds and block unsafe progression |
| PI-026–029 | Refund, dispute, duplicate notification and stale response. PAID remains terminal and no duplicate fulfilment occurs |
| PI-030–032 | Restart, unsafe reset and cross-merchant access. Recover the original run or quarantine. Deny disclosure |
| PI-033–035 | Interrupt CANCELLING before void, lose the void reply and resume a stale capture worker. Preserve cancellation intent, resolve the original release and prevent late capture |
| PI-036–038 | Empty history, paginated traversal with concurrent insertion and expired or foreign cursors. Verify ordering, bounded membership, access control and zero financial side effects |

### Worked acceptance cases

1. **Sequential attempts.** Decline the first alias and prove clearance. Confirm a second alias with a fresh key and a matching `expectedVersion` or `replacesAttemptId` (after the receipt check). Expect one intent, two terminal attempts in order, one successful collection and no residual hold. Replaying the first command must return its original receipt and must not create a third attempt.
2. **A and B — success despite lost replies.** Start at USD 100/20. Hold 50. With credit inconclusive retain UNCERTAIN and zero fulfilments. Once both legs and full capture are proven, verify 50/70 and one capture journal. Suppress notification, inspect the payment and deliver the same event twice. Expect one eligible decision and one shipping job.
3. **F — unsuccessful checkout.** Start at USD 100/20 and hold 50. Debit succeeds, merchant credit is refused and the applied reversal reply is lost. Keep status unavailable across worker restart. Despite balances of 100/20, preserve UNKNOWN / REVERSE_DEBIT, the full hold and UNCERTAIN. Retry under both original and different keys. Neither creates work. Restore lookup and resolve twice. Expect engine REJECTED both times, one debit, one reversal, zero successful merchant credits and no capture journal, collection, fulfilment or shipping job. Clear the remaining hold before merchant REJECTED and retry eligibility.
4. **Cancellation race.** Pause after authorization. Let cancellation win, lose the release response and restart. Recover the original void, prove zero held and exclude late capture before CANCELLED. Repeat with capture winning. A confirmed collection must produce PAID and reject cancellation.

Generate legal and illegal command sequences. After every committed transition assert at most one live attempt and one successful collection, immutable terminal attempts, exact full collection for PAID, no outstanding effect for CANCELLED and no replacement during uncertainty, cancellation or review.

Trace FR-04–10 directly, FR-03, FR-11–15, FR-19–21 and FR-24 at integration boundaries, and NFR-01–06 and NFR-09. Include FC-009a–c, FC-011a–d, FC-013, FC-022 and FC-024. Link execution evidence to each applicable revision. Missing required observations remain INCOMPLETE. Only PASS closes a mandatory check.
