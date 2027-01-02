# ADR 0015: Refund and return capacity

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-05 at 04:42:36 UTC, seven full days after [PR #470](https://github.com/mhnuk2007/finsim/pull/470) opened on 2026-12-29 at 04:42:36 UTC.
- **Target:** M3D–M3E, subject to [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A merchant collects USD 50 and refunds USD 15. Two customer-service agents see USD 35 remaining. One requests USD 25 and the other requests USD 20. Both requests have valid, different idempotency keys. If both execute, the merchant returns USD 60 against a USD 50 collection.

The same problem arises when a dispute competes with a refund. A lost acknowledgement adds another risk. A bank may have credited the buyer while commerce still sees an unresolved return. Releasing capacity on timeout would let the store spend that entitlement twice.

At [48cb312](https://github.com/mhnuk2007/finsim/tree/48cb312b8eaca5ad71e496610865df7fde48f5c6), [TransferService](../../finsim-api/src/main/java/io/github/mhnuk2007/finsim/transfer/TransferService.java) coordinates run-scoped transfer keys, request comparison and restrictions on retries of uncertain operations. [ADR 0004](0004-card-authorization-lifecycle.md) uses a separate transfer referencing the captured transfer for a refund. The [current contract](../../contract/finsim-v1.openapi.yaml) has no merchant refund resource or shared refund and dispute capacity.

This proposal defines the merchant-facing business operation and the guard on total returns. It changes no running endpoint, existing authorization or transfer state machine, participant protocol or ledger ownership.

### Dependencies and scope

Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for transfer uncertainty, ADR 0004 for capture and sibling transfers, [ADR 0005](0005-simulation-snapshot-reset-restore.md) for lifecycle and [ADR 0006](0006-ledger-read-api.md) for inspection. Reconcile the following proposals with their adopted revisions before acceptance.

| Proposed decision | Constraint |
|---|---|
| [ADR 0010 #459](https://github.com/mhnuk2007/finsim/pull/459) | Persist the logical return and its original financial binding. Observe before re-execution |
| [ADR 0011 #460](https://github.com/mhnuk2007/finsim/pull/460) | Preserve the confirmed collection and terminal paid objective |
| [ADR 0012 #461](https://github.com/mhnuk2007/finsim/pull/461) | Serialize competing claims. Separate admission, ownership, execution and fenced completion |
| [ADR 0013 #464](https://github.com/mhnuk2007/finsim/pull/464) | Append events atomically. Serialize adverse receipt ingestion with store fulfilment |
| [ADR 0014 #467](https://github.com/mhnuk2007/finsim/pull/467) | Pin original fixture authority and prove recovery independently of replay |

| Published document | Application to this decision |
|---|---|
| [Product vision](../product-vision.md), [glossary](../glossary.md), [financial domain model](../financial-domain-model.md), [sandbox architecture](../architecture/application-sandbox.md) | Synthetic store experiments, ownership, return terminology and independent operations |
| [M3 SRS](../requirements/m3-application-sandbox.md), [M3 SDD](../design/m3-application-sandbox.md) | FR-14–15, FR-19–21 and FR-24. Design §§5–10 |
| [Correctness matrix](../testing/financial-correctness-matrix.md), [transition plan](../architecture/transition-plan.md) | FC-012, FC-013, FC-014a, staged enablement and rollback |
| [Test strategy](../testing/m3-test-strategy.md), [traceability](../requirements/m3-traceability.md) | T4 and T5, recovery and lifecycle integration |
| [Evidence specification](../testing/financial-evidence-report.md), [competitive review](../research/competitive-architecture-review-2026-12.md) | Independent observations, recovery and reproducibility. Competitive research is advisory |

## Decision

Commerce owns the right to return value against a confirmed collection. Serialize refunds and disputes on that collection, reserve before dispatch, retain the reservation through uncertainty and convert it once on proven completion. The existing transfer engine owns money movement. The merchant owns its return policy and physical fulfilment.

### 1. Give each refund an independent financial identity

A refund returns a positive amount to the original payer. Preserve the original order, successful attempt, authorization, capture, collection amount, currency and journal. Each refund has its own ID, logical merchant reference, claim, financial operation, independent engine key, transfer evidence and resource version.

```mermaid
flowchart TD
    Intent["Paid intent"] --> Attempt["Successful attempt"]
    Attempt --> Capture["Captured transfer"]
    Capture --> Collection["Confirmed collection"]
    Collection --> A["Refund A"]
    Collection --> B["Refund B"]
    Collection --> D["Dispute"]
    A --> TA["Return transfer A"]
    B --> TB["Return transfer B"]
    D --> Adj["Authorized adjustment"]
    TA --> Evidence["Linked financial evidence"]
    TB --> Evidence
    Adj --> Evidence
```

M3 starts with a confirmed full collection under ADR 0011. An authorization, pending capture, isolated posting or arbitrary historical transfer cannot establish eligibility. Partial refunds against the confirmed principal are supported. A full refund leaves the intent `PAID`. It cannot enable another confirmation, void the original authorization or erase a shipment.

### 2. Share one return limit per collection and currency

| Symbol | Amount |
|---|---|
| `C` | Original confirmed principal |
| `Pr` | Posted refunds |
| `Rr` | Outstanding refund reservations |
| `Pc` | Posted chargeback principal |
| `Rd` | Outstanding dispute reservations, including awards awaiting financial confirmation |
| `A` | Available return capacity |

Compute `A = C - (Pr + Rr + Pc + Rd)`. All inputs are nonnegative, `0 <= A <= C` and `A + Pr + Rr + Pc + Rd = C`.

Reserving `x` reduces `A` by `x`. Posting a reserved refund changes `Rr` by `-x` and `Pr` by `+x`, leaving `A` unchanged. The same conversion applies from `Rd` to `Pc`. Releasing an eligible reservation increases `A` by exactly its amount. Never clamp a negative result to zero. Block and investigate inconsistent evidence. After a posted-effect correction, apply §20 before claiming any available entitlement.

| ID | Invariant |
|---|---|
| RC-01 | Available capacity never falls below zero. |
| RC-02 | Available capacity never exceeds the original collection. |
| RC-03 | Original amount and currency remain immutable. |
| RC-04 | Each live claim occupies exactly one applicable bucket. |
| RC-05 | Count each protected or posted amount once. A released claim consumes zero. |
| RC-06 | Posting a reservation consumes no additional capacity. |
| RC-07 | Uncertainty preserves the full reservation. |
| RC-08 | Release requires definitive financial evidence or proven safe cancellation. |
| RC-09 | One logical refund cannot acquire a second reservation. |
| RC-10 | Refunds and disputes share the same limit. |
| RC-11 | Repeated completion cannot create another financial effect. |
| RC-12 | Use exact amounts in the original currency. |
| RC-13 | Financial history is append-only. |
| RC-14 | Lifecycle or ownership changes cannot expand capacity. |
| RC-15 | Reconciliation cannot silently change capacity or postings. |
| RC-16 | Missing or contradictory required evidence blocks unsafe admission. |

### 3. Separate return capacity from merchant liquidity

A return claim limits how much principal the merchant may return. It neither holds funds at a bank nor changes a ledger balance. A financial account hold belongs to the engine and protects account availability. The bank determines whether a debit can be funded.

```mermaid
flowchart TD
    Request["Refund request"] --> Room{"Capacity sufficient?"}
    Room -->|No| Refuse["Refuse admission"]
    Room -->|Yes| Reserve["Reserve claim"]
    Reserve --> Engine["Submit original transfer"]
    Engine --> Debit{"Merchant debit?"}
    Debit -->|Applied| Credit["Continue buyer credit"]
    Debit -->|Rejected| Proof["Verify definitive rejection"]
    Debit -->|Unknown| Protect["Retain and observe"]
    Proof --> Release["Release eligible reservation"]
```

USD 80 of capacity and USD 10 of merchant funds can coexist. A USD 20 request may pass admission and fail financially. Do not grant overdrafts, supply platform funds, change funding source or assume a successful balance inquiry guarantees a later debit.

### 4. Store durable claims under commerce ownership

```mermaid
erDiagram
    PAYMENT_INTENT ||--o| COLLECTION : establishes
    COLLECTION ||--o{ RETURN_CLAIM : limits
    RETURN_CLAIM ||--o| REFUND : protects
    RETURN_CLAIM ||--o| DISPUTE : protects
    REFUND ||--|| ENGINE_BINDING : identifies
    ENGINE_BINDING ||--o{ COMMERCE_WORK : schedules
    REFUND ||--|{ REFUND_COMMAND : receives
    REFUND ||--o{ COMMERCE_EVENT : emits
    DISPUTE ||--o{ DISPUTE_ACTION : records
    DISPUTE ||--o{ ADJUSTMENT : authorizes
```

Each claim protects exactly one refund or dispute in the initial model. Enforce this exclusive relationship even though the diagram shows both optional links. A refusal receipt has no admitted refund.

| Owner | Required durable facts |
|---|---|
| Collection | Trusted scope, intent, successful attempt, capture transaction, parties, network, immutable principal, currency, capacity version and review restriction |
| Return claim | Claim and collection IDs, kind, business reference, protected amount, currency, bucket state, version, timestamps and linked operation and effect when applicable |
| Refund | Refund and claim IDs, source collection, business reference, status, stable operation ID, transfer ID when known, resource version, review flag and sanitized reason |
| Command | Scoped command identity, canonical request revision, immutable response and applicable refund association |
| Binding and work | Original execution context, stable engine key, pinned target, request evidence, ownership fence, possible dispatch, observation mode and recovery history |
| Claim history | Prior and resulting state, version, cause, actor, occurrence and recording times, evidence references |

Avoid redundant fields where immutable joins suffice. Enforce equivalence where duplication is necessary. Keep store and platform databases independent.

### 5. Define the refund lifecycle

| Financial status | Meaning |
|---|---|
| `PENDING` | Admitted and reserved. Execution or confirmation remains outstanding |
| `UNCERTAIN` | An effect may have occurred and requires resolution |
| `SUCCEEDED` | The entire requested return is confirmed |
| `REJECTED` | Definitive evidence proves no remaining refund effect, or execution was safely excluded |

```mermaid
stateDiagram-v2
    [*] --> PENDING: Admit and reserve
    PENDING --> SUCCEEDED: Confirm original return
    PENDING --> REJECTED: Prove no remaining effect
    PENDING --> UNCERTAIN: Lose financial evidence
    UNCERTAIN --> SUCCEEDED: Confirm original return
    UNCERTAIN --> REJECTED: Prove no remaining effect
    SUCCEEDED --> [*]
    REJECTED --> [*]
```

Admission conflict creates no refund. A partial refund is an explicit amount smaller than the collection. Partial execution of that requested amount cannot establish success. Keep automation restrictions in `reviewRequired`, independently of the financial state. Preserve uncertainty through temporary evidence gaps. Do not regress to `PENDING` because a worker restarted.

Both terminal statuses close that refund identity. Further conflicting evidence opens investigation and preserves historical results. Resource versions increase on merchant-visible changes. A receipt cannot overwrite newer state.

### 6. Define the claim lifecycle separately

```mermaid
stateDiagram-v2
    [*] --> RESERVED: Admit claim
    RESERVED --> POSTED: Confirm effect
    RESERVED --> RELEASED: Prove safe release
    POSTED --> [*]
    RELEASED --> [*]
```

| Refund status | Claim status | Amount consumed |
|---|---|---|
| `PENDING` | `RESERVED` | Entire request |
| `UNCERTAIN` | `RESERVED` | Entire request |
| `SUCCEEDED` | `POSTED` | Entire request |
| `REJECTED` | `RELEASED` | Zero |

Transition the refund and claim together locally. A posted claim cannot be released. A released claim cannot be reactivated. Record a correction separately. Never reduce the original reservation because only one transfer leg has been observed.

### 7. Recognize business identity independently of transport retries

Let `S = (environmentId, merchantId, originalSimulationRunId)` as in ADR 0010. Derive ownership from trusted configuration and authenticated identity.

| Identity | Uniqueness |
|---|---|
| Command | S, command type and caller `Idempotency-Key` |
| Logical refund | S, original collection and `businessRef` |
| Claim and refund | Stable IDs linked one to one for refund claims |
| Financial operation | One server-generated operation ID per refund |
| Transfer execution | Stable independent key in the engine's native run-scoped namespace |
| Event transition | Stream, resource type, resource ID, version and transition |

Persist the business reference and caller key in the store before HTTP. Keep generation, worker and lease epoch out of business uniqueness. Propose a case-sensitive ASCII `businessRef` matching `[A-Za-z0-9._:-]{1,128}` in full. Reject surrounding whitespace. Never silently trim or fold case.

Compare validated financial meaning using a versioned canonical form. Include original collection, business reference, exact amount, currency, merchant, pinned parties, network and applicable instructions. Exclude transport metadata, field order and worker identity. Reuse originally resolved targets for comparisons. If old evidence cannot be interpreted safely, block and investigate.

| Input after authorization and lifecycle checks | Result |
|---|---|
| Same command key and equivalent input | Replay that command's original response, including a durable refusal |
| Same key, changed amount, reference or collection | Conflict |
| New key, same collection and equivalent admitted reference | Associate the command with the original refund and return its identity, even at zero capacity |
| New key, same admitted reference and changed amount | Conflict without mutation |
| New key and distinct legitimate reference | Evaluate new eligibility and capacity, even if the amount matches another refund |
| Same reference on a different authorized collection with a new key | Separate logical return |
| Earlier admitted refund now rejected | Recover its terminal outcome. Never execute that identity again |
| Stale authorized context | Apply ADR 0014 before revealing or replaying a receipt |

If both the transport key and business reference change, the system cannot identify the same real-world return from amount alone. The store must preserve the logical reference. The collection limit still applies.

### 8. Validate exact original-currency amounts before normalization

Use Java 21 `BigDecimal` and PostgreSQL `NUMERIC(22,8)`. Require a strictly positive decimal string with 1–14 integer digits and at most eight fractional digits. Validate the original lexeme before binding or database coercion. Require the permitted collection currency. Reject numeric JSON tokens, exponent notation, signs, whitespace, implicit rounding and currency conversion.

```java
public final class ReturnAmounts {
    private static final Pattern AMOUNT =
            Pattern.compile("[0-9]{1,14}([.][0-9]{1,8})?");

    private ReturnAmounts() {}

    public static BigDecimal parsePositive(String raw) {
        if (raw == null || !AMOUNT.matcher(raw).matches()) {
            throw new IllegalArgumentException("Invalid refund amount");
        }
        BigDecimal value = new BigDecimal(raw);
        if (value.signum() <= 0) {
            throw new IllegalArgumentException("Refund amount must be positive");
        }
        return value.setScale(8, RoundingMode.UNNECESSARY);
    }
}
```

Compare numerically with `compareTo` and serialize normalized values with `toPlainString()`. Accept `15`, `15.00` and `15.00000000` as equivalent strings. Test `0.00000001` and the upper boundary `99999999999999.99999999`. Reject `0`, `-15`, `1e2`, `1.000000000`, `1.0000000000000001` and `100000000000000`. A USD refund against PKR is invalid.

### 9. Introduce provider-neutral merchant refund operations

These are proposed contracts under `/api/v1/commerce`. Require an authorized, current fixture binding. Reuse the 8–128 character idempotency-key convention on mutations. Publish the final schemas and examples through OpenAPI review before enablement.

| Method and relative path | Semantics |
|---|---|
| POST `/refunds` | 202 for new durable admission, 200 for an equivalent existing refund recovered under a different key. Equivalent same-key replay preserves its original status and receipt |
| GET `/refunds/{refundId}` | 200 with current outcome, original collection, claim, amount and permitted financial references |
| GET `/payment-intents/{id}` | Extend the proposed inspection view with confirmed collection and return summaries |

```http
POST /api/v1/commerce/refunds
Content-Type: application/json
Idempotency-Key: refund-order-1001-01
```

```json
{
  "collectionId": "col-1001",
  "businessRef": "RETURN-1001",
  "money": {"amount": "15.00000000", "currency": "USD"}
}
```

Derive both accounts, network and provider from the original collection. Reject attempts to redirect funds or supply an engine key.

**New admission.** Return `202 Accepted` and `Location: /api/v1/commerce/refunds/rf-1001` only after TX-A commits.

```json
{
  "commandId": "cmd-2001",
  "refundId": "rf-1001",
  "collectionId": "col-1001",
  "businessRef": "RETURN-1001",
  "acceptedStatus": "PENDING",
  "money": {"amount": "15.00000000", "currency": "USD"},
  "inspectionUrl": "/api/v1/commerce/refunds/rf-1001",
  "provenance": "SYNTHETIC"
}
```

**Existing logical return.** Under a new key persist a distinct command receipt referring to the same refund. Report the outcome observed at recovery and provide the current-state URL. Replay of that receipt preserves that observation. The client reads the resource for subsequent changes.

**Uncertain inspection.** Show `pendingAction` only when supported by engine evidence. A missing transfer ID cannot establish non-execution. The public operation reference is opaque and confers no access.

```json
{
  "id": "rf-1001",
  "collectionId": "col-1001",
  "paymentIntentId": "pi-1001",
  "businessRef": "RETURN-1001",
  "status": "UNCERTAIN",
  "version": 2,
  "money": {"amount": "15.00000000", "currency": "USD"},
  "claimStatus": "RESERVED",
  "operationId": "op-2001",
  "originalTransactionId": "tx-1001",
  "transactionId": "tx-2001",
  "recoveryRequired": true,
  "reviewRequired": false,
  "pendingAction": "RETRY_CREDIT",
  "provenance": "SYNTHETIC"
}
```

**Confirmed inspection.** The same financial identity survives resolution.

```json
{
  "id": "rf-1001",
  "collectionId": "col-1001",
  "paymentIntentId": "pi-1001",
  "businessRef": "RETURN-1001",
  "status": "SUCCEEDED",
  "version": 3,
  "money": {"amount": "15.00000000", "currency": "USD"},
  "claimStatus": "POSTED",
  "operationId": "op-2001",
  "originalTransactionId": "tx-1001",
  "transactionId": "tx-2001",
  "recoveryRequired": false,
  "reviewRequired": false,
  "provenance": "SYNTHETIC"
}
```

**Collection summary.** After a further USD 20 dispute reservation, return all components from one consistent committed database view.

```json
{
  "collectionId": "col-1001",
  "currency": "USD",
  "collectedAmount": "50.00000000",
  "postedRefundAmount": "15.00000000",
  "reservedRefundAmount": "0.00000000",
  "postedChargebackAmount": "0.00000000",
  "reservedDisputeAmount": "20.00000000",
  "availableReturnAmount": "15.00000000",
  "capacityVersion": 4,
  "capacityReviewRequired": false,
  "provenance": "SYNTHETIC"
}
```

A summary is an observation. Recheck capacity under lock. If evidence is inconsistent, expose the review condition and withhold any misleading available amount. GET must never dispatch, resolve or release a claim.

| HTTP | Proposed classification | Meaning |
|---|---|---|
| 400 | `INVALID_REQUEST`, `INVALID_REFUND_AMOUNT`, `CURRENCY_MISMATCH` | Invalid syntax, missing key, invalid money or wrong currency |
| 401 / 403 | Adopted authentication and authorization errors | Missing or invalid credentials, or forbidden operation |
| 404 | `NOT_FOUND` | Unknown or invisible collection or refund |
| 409 | `IDEMPOTENCY_CONFLICT` | Changed command under a bound key |
| 409 | `REFUND_REFERENCE_CONFLICT` | Changed meaning for an admitted business reference |
| 409 | `COLLECTION_NOT_ELIGIBLE` | No eligible confirmed collection |
| 409 | `RETURN_CAPACITY_EXCEEDED` | Insufficient unclaimed principal |
| 409 | `RETURN_CAPACITY_REVIEW_REQUIRED` | Unsafe or incomplete capacity evidence |
| 409 | `STALE_GENERATION`, `RECOVERY_CONTEXT_UNAVAILABLE` | Original authority unavailable under ADR 0014 |

Preserve ADR 0014's other lifecycle classifications. Authorize before disclosing financial details. Use the adopted error envelope with correlation ID and permitted recovery action. Illustrative refusal fields follow.

```json
{
  "code": "RETURN_CAPACITY_EXCEEDED",
  "message": "The requested refund exceeds available return capacity.",
  "details": {
    "collectionId": "col-1001",
    "requestedAmount": "20.00000000",
    "availableReturnAmount": "10.00000000",
    "currency": "USD"
  }
}
```

A GET may return 200 with `REJECTED` after a financial failure. A timeout or 5xx leaves the store responsible for recovering the original command. Defer additional history endpoints to merchant contract review.

### 10. Serialize admission on the original collection

```mermaid
flowchart TD
    Validate["Authorize and validate"] --> Key{"Existing command?"}
    Key -->|Equivalent| Replay["Replay response"]
    Key -->|Changed| Conflict["Conflict"]
    Key -->|New| Lock["Lock original collection"]
    Lock --> Ref{"Admitted business reference?"}
    Ref -->|Equivalent| Recover["Bind receipt to original refund"]
    Ref -->|Changed| Conflict
    Ref -->|New| Eligible{"Eligible and within capacity?"}
    Eligible -->|No| Deny["Refuse without a claim"]
    Eligible -->|Yes| Commit["Commit reservation, work and event"]
    Commit --> Receipt["Return accepted receipt"]
```

1. Acquire trusted lifecycle authority. Validate ownership, syntax, exact money and canonical request. Coordinate the scoped command key before evaluating a new action.
2. Replay an existing equivalent response or reject changed reuse. Do not replace a bound key on conflict.
3. Lock required aggregates. Recheck the authorized source and compare any admitted logical reference. Recover an equivalent return before checking current capacity.
4. For a new refund, require consistent confirmed capture and collection evidence, eligible parties, supported currency and no capacity review block. Recompute available principal after acquiring the collection lock.
5. For a definitive business refusal such as insufficient capacity, commit only the scoped refusal receipt. Store the original response including capacity at the time of refusal. Never create a refund, claim, binding, work item or event for that refusal.
6. Otherwise create the claim, refund, original financial binding, durable work, command association and logical event in one transaction. Return after commit.

An identical delayed retry of a definitive refusal remains refused, even if capacity later increases or a later command admits the same business reference — step 2 (command receipt) must run before step 3 (business-reference lookup). A new explicit key can request a fresh evaluation if the reference was never admitted; if a later command has admitted it, §7 recovers or conflicts with that refund. An old refusal receipt remains historical. Never persist malformed input, unauthorized access, temporary lifecycle denial, a transient infrastructure failure or an unknown commit as a definitive capacity refusal.

Apply ADR 0012 lock ordering for the subset needed. Acquire the lifecycle permit first, then scoped command coordination, intent and attempt, collection, claim or case and its refund, operation binding, work, and stream coordination last. Sort multiple rows of each kind by stable ID. All claim writers, including dispute and repair paths, must participate. Never escalate a work-only lease transaction to an aggregate lock.

### 11. Enforce durable constraints in PostgreSQL

Derive capacity from immutable principal and current durable claims. Keep an append-only transition history. An illustrative schema assumes globally unique collection IDs, trusted immutable scope and a unique parent key on `(id, currency)`.

```sql
CREATE TABLE return_claim (
    claim_id UUID PRIMARY KEY,
    collection_id UUID NOT NULL,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('REFUND', 'DISPUTE')),
    business_ref VARCHAR(128) COLLATE "C" NOT NULL,
    amount NUMERIC(22,8) NOT NULL
        CHECK (amount > 0 AND amount < 100000000000000),
    currency CHAR(3) NOT NULL,
    status VARCHAR(16) NOT NULL
        CHECK (status IN ('RESERVED', 'POSTED', 'RELEASED')),
    operation_id UUID,
    effect_reference VARCHAR(128),
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    FOREIGN KEY (collection_id, currency)
        REFERENCES collection (id, currency),
    UNIQUE (collection_id, kind, business_ref),
    CHECK (kind <> 'REFUND' OR operation_id IS NOT NULL),
    CHECK (status <> 'POSTED' OR effect_reference IS NOT NULL)
);

CREATE INDEX ix_return_claim_capacity
    ON return_claim (collection_id, kind, status);
```

For scoped collection IDs include scope in every corresponding key and relationship. Enforce exactly one matching resource per claim, one refund claim per refund, unique scoped commands, unique operation and engine bindings, immutable original context and validated posting evidence. Dispute identity belongs to the case rules. Database numeric coercion cannot replace input precision checks.

A row-level check alone cannot enforce a cross-row sum. Lock the authorized parent first.

```sql
SELECT id, collected_amount, currency, capacity_version
FROM collection
WHERE id = :collection_id
  AND environment_id = :environment_id
  AND merchant_id = :merchant_id
  AND simulation_run_id = :run_id
FOR UPDATE;
```

Under PostgreSQL `READ COMMITTED`, read current claims in a **new statement after the lock returns**. A snapshot taken before waiting can miss a preceding writer. Avoid a stale ORM persistence-context or cached capacity view.

```sql
SELECT kind, status, SUM(amount) AS total_amount
FROM return_claim
WHERE collection_id = :collection_id
  AND status IN ('RESERVED', 'POSTED')
GROUP BY kind, status;
```

An absent bucket in a complete, authorized result is zero. An unavailable read is not a zero. Verify related claims, review flags and currency. Increment `capacityVersion` once per applied reservation, posting or release, even when conversion leaves the available amount unchanged. No-op replays do not increment it. On serialization failure or deadlock retry only a rolled-back local phase with fresh reads within budget.

Introduce materialized counters only after measurement. Any counters must be updated atomically and checked independently against history.

### 12. Separate admission, execution and financial completion

```mermaid
sequenceDiagram
    participant M as Merchant
    participant C as Commerce
    participant D as PostgreSQL
    participant W as Worker
    participant E as Transfer engine
    M->>C: Submit logical refund
    C->>D: TX-A reserve and create work
    D-->>C: Commit
    C-->>M: Accepted receipt
    W->>D: TX-B claim work
    D-->>W: Ownership ticket
    W->>D: Prepare possible dispatch
    D-->>W: Commit authority
    W->>E: Execute or observe original transfer
    E-->>W: Financial evidence
    W->>D: TX-C apply fenced result and event
    D-->>W: Commit
    M->>C: Inspect current outcome
```

| Phase | Responsibilities |
|---|---|
| TX-A | Coordinate the command and commit the admission, equivalent association or definitive refusal |
| TX-B | Claim only eligible work with bounded `FOR UPDATE SKIP LOCKED`, owner token, epoch and lease. Commit before aggregate access |
| Dispatch preparation | In a separate short transaction validate authority and persist possible dispatch before leaving the transaction |
| Execution | Invoke or observe the original engine operation outside commerce database transactions |
| TX-C | Compare scoped, current evidence and versions. Atomically apply the permitted claim and refund changes, completion or successor work and required event |
| Repair | Discover unfinished work from storage without relying on in-memory wakeups. Observe original identity first after interruption |

Use separate Spring transactional collaborators or explicit transaction templates. Guard the worker entry with `Propagation.NEVER`. Do not hold commerce locks, borrowed commerce connections or pending writes across engine calls, participant waits or backoff. On ambiguous commit, inspect the original durable identity before doing anything else.

Illustrative Java 21 ports and arithmetic follow. The application boundary supplies authorized scope separately. Validate nonnegative exact same-currency components and evidence integrity before constructing the capacity view.

```java
public interface RefundService {
    RefundReceipt create(CreateRefund command);
    RefundView inspect(RefundQuery query);
}
```

```java
public record CreateRefund(
        String collectionId, String businessRef,
        String idempotencyKey, String amount, String currency) {}
```

```java
record ReturnCapacity(
        BigDecimal collected,
        BigDecimal postedRefunds,
        BigDecimal reservedRefunds,
        BigDecimal postedChargebacks,
        BigDecimal reservedDisputes) {

    BigDecimal available() {
        var result = collected.subtract(postedRefunds)
                .subtract(reservedRefunds)
                .subtract(postedChargebacks)
                .subtract(reservedDisputes);
        if (result.signum() < 0 || result.compareTo(collected) > 0) {
            throw new ReturnCapacityIntegrityException();
        }
        return result;
    }
}
```

The following service method assumes a held permit, immutable validated request and command coordination backed by a unique constraint. A refusal is a normal transactional result. Map it to HTTP 409 after commit. A conflicting uniqueness race that aborts a transaction requires a fresh transaction to read and compare the winner.

```java
@Transactional(rollbackFor = Exception.class)
public RefundReceipt admit(ValidatedRefund request, ExecutionContext context) {
    var command = commands.coordinateOrConflict(request, context);
    if (command.isReplay()) {
        return command.original();
    }

    var source = collections.lockAuthorized(request.collectionId(), context);
    var prior = claims.findRefundClaim(source.id(), request.businessRef());
    if (prior.isPresent()) {
        return refunds.recoverOrConflict(prior.get(), request, command);
    }

    source.requireReturnEligibility();
    var available = claims.capacityOf(source).available();
    if (request.amount().compareTo(available) > 0) {
        return commands.recordCapacityRefusal(command, available);
    }
    return refunds.reserveAndSchedule(source, request, command, context);
}
```

For completion, acquire locks in §10 order. Compare immutable evidence and current versions. A repeated committed step validates the prior result without changing history. Only confirmed success may post. A definitive failure must also prove no outstanding effect.

```java
@Transactional(rollbackFor = Exception.class)
public void complete(RefundTicket ticket, RefundEvidence observed) {
    var rows = completion.lockInOrder(ticket);
    if (rows.verifiedAlreadyCommitted(ticket, observed)) {
        return;
    }
    rows.requireCurrentAuthorityAndMatchingEvidence(ticket, observed);
    switch (observed.outcome()) {
        case CONFIRMED_SUCCESS -> rows.postAndSucceed(observed);
        case DEFINITIVE_FAILURE -> {
            observed.requireNoRemainingEffect();
            rows.releaseAndReject(observed);
        }
        case UNCERTAIN -> rows.preserveAndMarkUncertain(observed);
        case PROCESSING -> rows.retainForObservation(observed);
    }
    rows.verifyCapacityAndAdvanceIfChanged();
    work.requireOneFencedUpdateOrThrow(ticket, observed);
    events.appendRequiredTransitions(rows);
}
```

These are design sketches. The final conditional write must verify token, epoch, unexpired database-time lease, step, operation, expected work version, run and generation. Check aggregate versions separately. Any failed required update or event append rolls back TX-C. A failed TX-C cannot undo a remote effect. Recover from verified engine evidence.

### 13. Move funds through the existing engine

| Attribute | Collection | Refund |
|---|---|---|
| Source | Original buyer | Original merchant account |
| Destination | Merchant | Original buyer account |
| Money | Confirmed principal | Explicit eligible amount in the same currency |
| Identity | Original capture transfer | Independent operation, transfer and engine key |
| Reference | Original payment reference | Captured transfer ID |

```mermaid
sequenceDiagram
    participant C as Commerce
    participant E as Transfer engine
    participant M as Merchant bank
    participant B as Buyer bank
    participant L as Ledger
    C->>E: Execute original refund binding
    E->>M: Debit merchant
    M-->>E: Debit confirmed
    E->>B: Credit buyer
    B-->>E: Credit confirmed
    E->>L: Record balanced return transfer
    L-->>E: Posting confirmed
    E-->>C: Verified return evidence
```

Persist structured links in commerce and carry the captured transaction ID within the existing transfer reference limit of 140 characters. Use an independent stable engine key within its supported length. Never reuse a merchant key verbatim as the engine key.

```java
public record RefundExecution(
        String operationId,
        String engineKey,
        String originalCaptureTransactionId,
        String networkId,
        AccountRef merchantAccount,
        AccountRef originalBuyerAccount,
        Money money) {}
```

Expose a narrow published engine operation or lookup where necessary. Commerce never calls a bank directly, edits an engine-owned transfer, accesses private engine repositories or posts a second journal. Preserve existing participant operations. Introduce no `/finsim/v1/refunds` route.

A generic legacy transfer with matching reference text does not establish a managed refund. Restrict merchant access to commerce routes. Keep unrestricted platform controls outside merchant credentials and declare any external bypass in the fixture. The limit covers managed returns and coordinated dispute effects. Unmanaged activity requires separate reconciliation and can invalidate a claim of comprehensive protection.

### 14. Observe uncertain refunds before release

| Evidence | Refund and capacity treatment |
|---|---|
| Admitted, undispatched or still processing | Keep `PENDING` and reserve the full request |
| Lost debit or credit reply, status unavailable after possible dispatch | Mark `UNCERTAIN` and retain the claim |
| Merchant debit definitively rejected with no outstanding effect | Reject and release once |
| Buyer credit rejected, merchant reversal still outstanding | Keep `UNCERTAIN` and reserve |
| Merchant reversal confirmed and no remaining effect | Reject and release once |
| Reversal rejected or contradictory evidence | Preserve protected state, require review |
| Matching original transfer completed with consistent financial evidence | Succeed and convert reservation to posted |
| Conflict discovered after terminal completion | Preserve terminal history and block unsafe new capacity use |

```mermaid
flowchart TD
    Interrupted["Interrupted refund"] --> Lookup{"Original binding lookup"}
    Lookup -->|Found| Outcome{"Financial evidence?"}
    Lookup -->|Unavailable| Wait["Preserve and retry observation"]
    Lookup -->|Conflict| Block["Require review"]
    Lookup -->|NotFound| Safe{"All safeguards proven?"}
    Safe -->|Yes| Original["Use original execution identity"]
    Safe -->|No| Block
    Outcome -->|Completed| Post["Verify and post once"]
    Outcome -->|Rejected| Clear{"No remaining effect?"}
    Clear -->|Yes| Release["Release once"]
    Clear -->|No| Block
    Outcome -->|Unknown| Resolve["Use engine recovery"]
    Resolve --> Lookup
    Original --> Lookup
```

Under ADR 0010, `Found` requires inspection. `Unavailable` permits bounded observation retries. `Conflict` blocks automation. An internal `NotFound` alone never establishes absence. After interrupted dispatch automatic execution requires all four safeguards:

1. Original run, generation, provider, destination, key and payload remain valid.
2. The engine atomically recognizes the same identity before effects, including a delayed original request.
3. Stable downstream leg identities and deduplication cover the entire retry interval.
4. No earlier or unresolved effect is bypassed.

Use ADR 0001 for participant-leg observations and resolution of the owning transfer. Do not confuse engine binding absence with a participant's leg status. In particular, an unconfirmed reversal stays `UNKNOWN / REVERSE_DEBIT`. Retry exhaustion can require review but cannot release value, generate a replacement key or turn uncertainty into rejection.

### 15. Restrict cancellation and replacement

Offer no public refund cancellation endpoint initially. Safe internal abandonment requires proof that no effect exists, no dispatch can still arrive, no owner can initiate it, and no unresolved binding or contradictory evidence remains. Record the terminal reason and release atomically. A work item marked `CANCELLED` cannot establish that proof.

After possible dispatch inspect the original operation. After definitive rejection a legitimate replacement requires explicit merchant action, a new business reference and key, preserved linkage to the failed return where applicable, and fresh eligibility and capacity checks. Never switch provider, beneficiary or funding account as a recovery tactic.

### 16. Give refunds and disputes equal access to the same capacity

Use first successfully committed reservation priority. Neither kind preempts the other. This is a synthetic M3 rule. It makes no claim about real scheme priorities.

```mermaid
flowchart TD
    Refund["Refund"] --> Lock["Lock source collection"]
    Dispute["Dispute"] --> Lock
    Lock --> Check{"Enough unclaimed principal?"}
    Check -->|No| Reject["Refuse excess"]
    Check -->|Yes| Kind{"Claim kind?"}
    Kind -->|Refund| Reserve["Reserve refund"]
    Reserve --> Transfer["Execute return transfer"]
    Kind -->|Dispute| Contest["Reserve contested amount"]
    Contest --> Decision{"Decision?"}
    Decision -->|Rejected| Release["Release eligible amount"]
    Decision -->|Awarded| Keep["Protect until adjustment posts"]
```

| Case condition | Treatment |
|---|---|
| Opening | Reserve principal once with reason, evidence, actor, rule and deadline. Move no money |
| Evidence, response, representment, escalation or arbitration | Preserve contested value |
| Definitive rejection | Release eligible reservation exactly once |
| Award | Establish obligation and retain reservation pending proof of adjustment |
| Uncertain adjustment or failed execution with obligation outstanding | Preserve reservation, observe or review |
| Adjustment confirmed | Convert the reservation into posted chargeback principal once |
| Posted adjustment corrected | Apply §20 |

Repeated decisions under identical or different keys converge on one authorized effect. Preserve case identity and version and distinguish operator identity from the simulated actor. Keep deadline behavior under the versioned case rule. The proposed M3 deadline treats equality as late.

Initially protect one principal allocation per claim. Defer partial awards and multiple adjustment components to ADR 0017 until exact awarded, released and unresolved allocations can be proven. Item eligibility, taxes, shipping costs and physical returns belong to store policy. The shared limit protects aggregate principal and cannot detect two distinct references for the same merchandise item.

### 17. Preserve immutable accounting lineage

For a USD 50 capture and USD 15 return, buyer deltas are −50 and +15, merchant deltas +50 and −15. Net changes are −35 and +35. Verify each account against its own opening position.

```mermaid
flowchart TB
    Collection["Collection USD 50"] --> Capture["Original capture journal"]
    Collection --> Refund["Refund USD 15"]
    Refund --> Transfer["Independent return transfer"]
    Transfer --> Journal["Balanced transfer journal"]
    Capture --> Evidence["Linked financial history"]
    Journal --> Evidence
```

Keep the original `HOLD_CAPTURE` journal. The ordinary refund creates no new authorization hold. A successful return has one permitted settlement effect with buyer delta `+x` and merchant delta `-x`. A failed compensated return has no successful refund settlement. Preserve applied legs and any compensating effects separately. Every posted journal balances per currency under the [ledger architecture](../architecture/ledger.md).

Verify participant effects independently from platform postings. They can diverge during recovery. Never fabricate balancing entries to hide an unresolved effect. A return claim creates no journal. Customer and merchant postings establish no institutional settlement finality. Preserve links for later M6 clearing and settlement.

### 18. Publish refund transitions through the transactional outbox

| Event | Durable transition |
|---|---|
| `refund.created` | Successful admission and reservation |
| `refund.uncertain` | Entry into unresolved financial state |
| `refund.succeeded` | Verified financial success and posted claim |
| `refund.rejected` | Proven terminal failure or safe exclusion with release |

Under ADR 0013 commit each required logical event with its business transition. Acquire stream coordination last and enforce unique event ID, position and resource-version transition. No new event for a receipt alias, polling, lease renewal or repeat observation. Keep review restrictions inspectable. Event append failure rolls back the corresponding local writes. Retry through original evidence.

```json
{
  "eventId": "evt-3001",
  "eventType": "refund.succeeded",
  "schemaVersion": 1,
  "position": "1048",
  "occurredAt": "2026-12-29T10:15:30Z",
  "recordedAt": "2026-12-29T10:15:31Z",
  "scope": {
    "applicationId": "app-store-01",
    "merchantId": "merchant-01",
    "environmentId": "sandbox",
    "simulationRunId": "run-001",
    "generation": 7
  },
  "resource": {"type": "refund", "id": "rf-1001", "version": 3},
  "data": {
    "paymentIntentId": "pi-1001",
    "collectionId": "col-1001",
    "businessRef": "RETURN-1001",
    "transactionId": "tx-2001",
    "amount": "15.00000000",
    "currency": "USD",
    "status": "SUCCEEDED"
  },
  "provenance": "SYNTHETIC"
}
```

Validate against the adopted envelope before implementation. Keep refund and intent versions independent. Delivery attempts may repeat a logical event. The store commits receipts with checkpoints and discovers pending work after restart without requiring redelivery.

Apply Option A from ADR 0013. Serialize adverse receipt insertion and fulfilment decisions on the same scoped order. A locally committed `PENDING` adverse receipt blocks shipment even before the projection changes. When the decision wins the race, cancel a queued shipment where possible, investigate uncertain dispatch by original shipping reference and review an already dispatched order. Conservatively route known adverse partial returns to store review. Never recollect or create a second fulfilment decision.

### 19. Preserve lifecycle isolation and ownership fences

Bind environment, fixture, original run, generation, merchant, collection, operation and work authority. Every mutation requires current lifecycle authority. A stale completion rolls back all related writes. A local fence cannot recall a transmitted request. Preserve the original target, stable engine identities and destination isolation.

| Interruption | Required result |
|---|---|
| Lease expires or worker exits | Protect claim and inspect original execution under valid ownership |
| Engine commits before TX-C | Repair from verified evidence without another transfer |
| Nested permit refused during drain | Release outer permit immediately, retain preparation and follow CM-041 |
| Store restarts | Recover original receipt, business reference and pending inbox work |
| Platform starts a fresh run | Quarantine previous work, never migrate reservations silently |
| Pending or failed activation | Suspend unsafe financial dispatch |
| Earlier-generation completion or delivery | Reject completion or quarantine receipt without affecting a new fixture |

Refuse unsupported snapshot, reset and restore while commerce is attached. Use operational time for leases, credentials and backoff. Use virtual time for financial occurrence and deadlines. Virtual advance cannot expire a claim. Virtual pause cannot block eligible observation or takeover. Distinguish same-run restart proof from fresh-platform quarantine and isolated replay.

### 20. Reconcile evidence and restrict corrections

Match independently sourced statement rows using source, account, direction, amount, currency, booking window, original collection, refund and transfer identities and any reversal or adjustment links. Do not force an ambiguous match.

| Evidence | Treatment |
|---|---|
| Consistent posting | Record match and retained evidence |
| Merchant debit with buyer credit unknown | Preserve original recovery |
| Statement-only return or duplicate movement | Open discrepancy and block affected unsafe new claims |
| Conflicting amount or currency | Record conflict and investigate |
| Multiple plausible candidates | Record ambiguity |
| Repeated import | Preserve results without another effect |
| Required participant evidence unavailable | Preserve uncertainty |

A statement, match or reviewer comment cannot create a refund, release a claim, rewrite a journal or independently establish financial success. Corrections require new authorized linked operations or accounting entries under the owning rules. Preserve the original posting and claim, record the correction and mark capacity under review. Withhold authoritative available capacity and block new reservations. Allow safe observation and recovery of existing obligations. Restore automatic admission only under a separately approved entitlement rule.

A corrected chargeback does not automatically restore the customer's return entitlement. ADR 0016 will address statements and matching. ADR 0017 will address adjustments, awards and corrections.

### 21. Require independent financial evidence

Apply [financial evidence v1](../testing/financial-evidence-report.md) and its [JSON Schema](../../contract/testing/financial-evidence-report-v1.schema.json). Freeze the case branch, rule and fixture revisions, candidate, client, topology, objective, interruption, recovery profile and expected effects before dispatch. Produce a report per case branch, candidate, client, topology and attempt.

| Source | Observation |
|---|---|
| Store | Persisted command, logical reference, order decision and shipment history |
| Collection and claims | Immutable principal, individual claim transitions, versions and current restrictions |
| Financial engine | Original transfer, legs, pending action, rejection and compensation evidence |
| Buyer institution | Actual credits and signed account deltas |
| Merchant institution | Applied debits, reversals and signed account deltas |
| Ledger | Balanced entries, effect counts and links to original operations |
| Outbox and independent inbox | Logical transitions, duplicate deliveries, receipts and checkpoint behavior |
| Supervisor and lifecycle | Original operation, retained stores, process incarnations, run and generation |

Reconstruct capacity independently from raw claims and transition evidence. Do not call the production capacity calculator as the sole oracle. Verify collection-wide and participant-wide counts to detect a replacement with a different operation key.

| Proposed scalar metrics | Kind |
|---|---|
| `collectedAmount`, `postedRefundAmount`, `reservedRefundAmount`, `postedChargebackAmount`, `reservedDisputeAmount`, `availableReturnAmount` | `MONEY` |
| `logicalRefundCount`, `appliedRefundDebitCount`, `appliedRefundCreditCount`, `appliedRefundReversalCount`, `successfulRefundSettlementCount`, `refundSucceededEventCount` | `COUNT` |
| `refundStatus` | `STATE` |
| `originalCollectionPreserved`, `capacityInvariantSatisfied` | `FLAG` |

Bind each check to a checkpoint, subject, source and immutable evidence reference. Force separate legal race branches where possible. For nondeterminism, freeze complete permitted tuples and independently verify their relationships. Never combine a winner from one branch with the balances from another. Propose a versioned predicate through evidence review if existing checks cannot express the relationship. Do not repurpose the FC-026 shared-account predicate for refunds.

For process termination require supervisor proof of old exit and new incarnation, unchanged original run, generation, operation and stores, and no destructive reset. Freeze a `recordPresent` check for every protected record. Preserve partial evidence. Confirmed loss fails the check. Separate replay and process recovery.

Definitions start `UNRUN`. Any proven contradiction yields `FAIL`. Missing mandatory evidence otherwise yields `INCOMPLETE`. Only independently verified `PASS` closes the corresponding gate. Illustrations are never execution evidence.

### 22. Stage implementation and rollback

| Gate | Required outcome |
|---|---|
| Before M3D | Reconcile preceding ADRs. Establish durable identity, confirmed collection inspection, receipt rules, engine lookup and safe execution, ownership and generation fences, outbox atomicity, lifecycle admission and recovery evidence |
| M3D | Introduce shared claims and business uniqueness. Enable admission, inspection, execution, repair and event publication progressively. Prove FC-012, FC-013, FC-021 and opening of FC-014a, including prior refund protection |
| M3E | Integrate dispute decisions and financial adjustments, uncertain awards, correction restrictions, deadline boundaries, full FC-014a/b, replay and cross-client isolation evidence |

Use additive Flyway migrations after checking the latest applied migration at implementation time. Test clean install, populated upgrade, disabled writers, restartable backfill and rollback. Preserve generic transfers and all ledger history. Populate only proven collection and refund relationships. Quarantine ambiguous mappings. Never infer a refund solely from amount, timestamp, account balance or reference text.

On rollback close admissions and unsafe new dispatch, drain or fence owners and preserve all existing claims, deadlines, keys, commands, bindings, event history and receipts. Keep compatible readers and recovery workers. Quarantine incompatible work. Pause an old worker after dispatch preparation, transfer recovery ownership and confirm the old worker cannot resume execution or completion. Independently verify capacity and financial effects before reopening.

Do not let an older binary bypass claim checks. A downgrade cannot undo a bank effect. Never delete a refund or restore one database to erase an operation.

## Worked examples

All examples use isolated synthetic USD fixtures without fees or unrelated movements unless stated. Opening buyer and merchant balances are 100 and 20. Distinguish participant observations from local projections during uncertainty.

### A. Partial return after checkout

| Step | Buyer settled | Buyer reserved | Merchant settled | Available return capacity |
|---|---:|---:|---:|---:|
| Opening | 100 | 0 | 20 | — |
| Authorize 50 | 100 | 50 | 20 | — |
| Capture 50 | 50 | 0 | 70 | 50 |
| Reserve refund 15 | 50 | 0 | 70 | 35 |
| Post refund 15 | 65 | 0 | 55 | 35 |

Verify one collection, one capture journal, one independent return settlement, one applied merchant debit, one buyer credit and zero refund reversals. The intent remains `PAID`. Net movement is −35/+35.

### B. Full return

After collection the participants show 50/70. Reserving 50 leaves zero capacity. Posting it restores 100/20 and leaves zero capacity. Reject a further 0.00000001. Recover the existing refund even at zero capacity. Preserve both original postings and refuse another confirmation.

### C. Duplicate under a new key

Collect 50. Admit 15 under `RETURN-1001`, lose the HTTP response and retry equivalent input under a new key. Verify two accepted command associations, one refund, one claim, one operation, one debit, one credit, 65/55 and capacity 35. A change to 20 under that reference conflicts. A distinct `RETURN-1002` for 15 may succeed. Verify two refunds, posted total 30, balances 80/40 and capacity 20. This is FC-013.

### D. Competing refunds

Collect 50 and post 15, leaving 35. Release A for 25 and B for 20 together. Force both lock orders in separate fresh executions. Hold the winning reservation until the losing admission has completed.

```mermaid
sequenceDiagram
    participant A as Refund A
    participant C as Collection
    participant B as Refund B
    participant E as Engine
    A->>C: Lock and request 25
    B->>C: Request 20 and wait
    C->>C: Reserve 25 from 35
    C-->>A: Commit and accept
    C->>C: Recompute available 10
    C-->>B: Refuse excessive claim
    A->>E: Execute original return
    E-->>A: Outcome or uncertainty
```

| Winner | Refused | Available after reservation and success | Buyer after success | Merchant after success |
|---|---|---:|---:|---:|
| A for 25 | B for 20 | 10 | 90 | 30 |
| B for 20 | A for 25 | 15 | 85 | 35 |

If A wins and loses its reply, retain 10 available. In a separate definitive failure branch restore 35 after proving no remaining effect. Replaying B's refused command must still yield its original refusal. A deliberate new key for B can re-evaluate an unadmitted reference. This is FC-012.

### E. Lost buyer credit acknowledgement

| Step | Buyer | Merchant | Reserved return | Available |
|---|---:|---:|---:|---:|
| Before return | 50 | 70 | 0 | 50 |
| Admit 15 | 50 | 70 | 15 | 35 |
| Merchant debit applied | 50 | 55 | 15 | 35 |
| Buyer credit applied, reply lost | 65 | 55 | 15 | 35 |
| Status unavailable | 65 | 55 | 15 | 35 |
| Confirm original credit | 65 | 55 | 0 | 35 |

While platform evidence is uncertain recover both equivalent command forms, reject changed input and a competing 40, and allow unrelated eligible work to progress. After proof verify one debit, one credit, one posted claim and one logical success event. Do not infer success from final balances alone.

### F. Lost acknowledgement during refund compensation

This is the refund counterpart of checkout Scenario F. Keep FC-024's checkout hold and fulfilment assertions separate.

| Step | Buyer | Merchant | Return claim | Available |
|---|---:|---:|---|---:|
| Original collection posted | 50 | 70 | — | 50 |
| Admit refund | 50 | 70 | Reserved 15 | 35 |
| Merchant debit applied | 50 | 55 | Reserved 15 | 35 |
| Buyer credit rejected | 50 | 55 | Reserved 15 | 35 |
| Merchant reversal applied, reply lost | 50 | 70 | Reserved 15 | 35 |
| Lookup unavailable, recovery worker restarted | 50 | 70 | Reserved 15 | 35 |
| Original reversal confirmed | 50 | 70 | Released | 50 |

Protect `UNCERTAIN` while the engine reports `UNKNOWN / REVERSE_DEBIT`. Restore lookup and resolve twice. Require applied refund debit/credit/reversal counts 1/0/1, no successful refund settlement, no posted or reserved refund amount and terminal `REJECTED`. No new authorization hold exists. No duplicate reversal or release is allowed.

### G. Dispute overlap

| Step | Posted refunds | Reserved disputes | Posted chargebacks | Available |
|---|---:|---:|---:|---:|
| Collect 50 | 0 | 0 | 0 | 50 |
| Contest 20 | 0 | 20 | 0 | 30 |
| Refuse refund 35 | 0 | 20 | 0 | 30 |
| Post refund 30 | 30 | 20 | 0 | 0 |
| Award 20, posting uncertain | 30 | 20 | 0 | 0 |
| Confirm adjustment | 30 | 0 | 20 | 0 |

Repeat the award under identical and different keys. Verify one adjustment, balances 100/20 and zero capacity. Separately reject the dispute after refund 30 and require 80/40 and capacity 20. Reverse admission order to protect an earlier refund reservation. This covers the capacity branch of FC-014a.

### H. Insufficient merchant funds

After collection, separate recorded activity leaves merchant liquidity 10 and capacity 50. Admit 20. Observe definitive merchant debit rejection and no residual effect. Release 20 once. Capacity returns to 50. Keep the liquidity failure distinct from a capacity refusal.

### I. Engine commits before commerce crashes

```mermaid
sequenceDiagram
    participant W as Worker A
    participant E as Engine
    participant D as Commerce database
    participant R as Worker B
    W->>D: Observe committed reservation of 15
    W->>E: Execute original transfer
    E->>E: Commit financial effect
    E-->>W: Completed
    W->>W: Terminate before TX-C
    R->>D: Claim observation authority
    R->>E: Inspect original identity
    E-->>R: Matching completion evidence
    R->>D: Post claim and append event once
```

Available capacity stays 35 before and after repair. Verify one applied effect and one logical success event. The positive restart experiment requires original-run continuity. A fresh platform boot must demonstrate quarantine separately.

### J. Full refund after shipment

Preserve the order, original decision and shipping record. Record the linked return, prevent another fulfilment and route any customer or shipment issue through store policy. Financial success cannot establish receipt of physical goods.

### K. Corrected chargeback

For a collection of 50 with posted refunds 15 and posted chargebacks 20, 15 remains before correction. If a later entry changes the chargeback's economic effect, preserve both records. Withhold authoritative available entitlement and refuse automatic new returns pending the correction policy. A positive account credit alone grants no additional principal.

## Module boundaries, access and operations

```mermaid
flowchart TB
    Merchant["Merchant HTTP API"] --> Refund["Refund service"]
    Operator["Operator API"] --> Dispute["Dispute service"]
    Refund --> Capacity["Shared return capacity"]
    Dispute --> Capacity
    Capacity --> Collection["Collection ownership"]
    Refund --> Binding["Operation binding"]
    Dispute --> Binding
    Binding --> Worker["Durable worker"]
    Worker --> Engine["Published engine API"]
    Refund --> Outbox["Commerce outbox"]
    Dispute --> Outbox
```

Keep `RefundService`, `RefundView`, `CreateRefund` and `RefundQuery` at the approved commerce API boundary under `io.github.mhnuk2007.finsim.commerce`. Use `internal.collection`, `internal.claim`, `internal.refund`, `internal.dispute`, `internal.command`, `internal.operation`, `internal.work` and `internal.event` behind it. Keep financial engines and ledger independent of commerce internals. Require `ModularityTests` and `ArchitectureRulesTests`.

Authorize every lookup and mutation. Separate merchant, operator and simulated actor roles. Prevent cross-merchant inspection, beneficiary changes, forced payment outcomes, claim overrides and privileged lifecycle access. Use synthetic data exclusively. Label exposed simulated entities `SYNTHETIC`. Keep raw keys, credentials and sensitive diagnostics out of merchant responses and exports.

Measure accepted, replayed, conflicting and excessive commands, claim counts by state, age of uncertainty, blocked repair, lock waits, transaction retries, pool pressure, event lag, stale owners, reconciliation discrepancies and evidence verdicts. Use bounded metric labels and currency-specific amounts. Keep individual IDs in restricted traces.

Operators must be able to trace collection, business reference, claim, available capacity, engine operation, participant legs, compensation, journal, event, receipt and recovery ownership. Explain why a claim was retained or released, which evidence is missing and which actions are safe.

## Alternatives considered

| Alternative | Assessment |
|---|---|
| Mutate the original capture or send a negative payment | Violates immutable lineage and positive transfer semantics |
| Depend only on command keys | Different keys can repeat a logical return |
| Depend only on business references | Distinct legitimate operations can still exceed principal |
| Keep only a mutable balance or read capacity without locking | Loses reconstruction evidence or permits oversubscription |
| Give refunds and disputes separate limits | Allows the same principal to be returned twice |
| Automatically reserve bank funds | Adds a separate liquidity and hold policy outside M3 |
| Release on timeout or retry through a fresh identity | Can duplicate unresolved financial effects |
| Automatically restore entitlement after correction | Assumes the accounting change grants a new customer right |
| Add a refund microservice or distributed two-phase commit | Adds boundaries without evidence of need and assumes unsupported coordination across independent HTTP participants |
| Shared durable claims and existing transfer engine | Recommended. Preserves ownership and financial recovery at the cost of collection-level serialization |

## Consequences

Developers can test full and partial returns, independent business retries, races with disputes, compensation and incomplete projections. The approach preserves existing transfer and participant contracts and supports independent financial proof.

Highly contested collections serialize. Unresolved claims may remain protected for a long time. Some discrepancies and corrections require review. Merchants can lack liquidity. Uncontrolled external activity limits the guarantee. Retain original keys, bindings, command and claim history throughout the recoverable run. Do not automatically expire unresolved obligations or treat archival as permission to reuse identity.

Preserve [locked rules](../roadmap.md) including deterministic synthetic simulation, exact amounts, financial idempotency, uncertainty before replacement, append-only finality, balanced journals, conservation, independent ownership, separate clocks and lifecycle isolation. No new mandatory service, broker or shared cross-database entity model follows from this decision.

## Verification

These 100 proposed ADR checks supplement the published matrix. They are unexecuted. They allocate no new FC identifiers.

### Eligibility and money

| ID | Required observation |
|---|---|
| RF-001 | Accept an eligible full refund |
| RF-002 | Accept an eligible partial refund |
| RF-003 | Reject zero |
| RF-004 | Reject negative amounts |
| RF-005 | Reject excess fractional digits, including trailing zeros |
| RF-006 | Reject out-of-range amounts |
| RF-007 | Reject currency mismatch |
| RF-008 | Reject a hold without a collection |
| RF-009 | Reject uncertain or rejected collection evidence |
| RF-010 | Reject cross-merchant access |
| RF-011 | Reject caller-directed beneficiaries |
| RF-012 | Admit the smallest eligible positive amount exactly |

### Business and command identity

| ID | Required observation |
|---|---|
| RF-013 | Same key and equivalent request replay the original receipt |
| RF-014 | Same key and changed amount conflict |
| RF-015 | Same key and different collection conflict |
| RF-016 | Same reference and new key recover the original refund |
| RF-017 | Same reference and changed amount conflict |
| RF-018 | Equal amounts under independent references can both succeed |
| RF-019 | Equivalent decimal representations compare equally |
| RF-020 | Concurrent equivalent commands create one logical refund |
| RF-021 | Concurrent incompatible requests preserve the winning binding |
| RF-022 | Existing refund remains recoverable at zero capacity |
| RF-023 | Terminal rejection cannot execute again under the same reference |
| RF-024 | Replay definitive capacity refusal after release, then admit the same business reference under a fresh key (`K2`) and replay the original refused key (`K1`): in example D, `K1` received `409` with USD 10 available; after `A` definitively fails and releases, `K2` admits `B` for USD 20 (leaving USD 15); replaying `K1` still returns the original `409` receipt with USD 10 while a fresh key `K3` for the equivalent reference recovers `K2`'s refund. Assert one `B` reservation, one work item and no second admission event |

### Capacity and contention

| ID | Required observation |
|---|---|
| RF-025 | Start with the confirmed principal |
| RF-026 | Reservation reduces capacity once |
| RF-027 | Posting preserves available capacity |
| RF-028 | Eligible release restores capacity once |
| RF-029 | Repeated release has no further effect |
| RF-030 | Force 25 to beat 20 against 35, leaving 10 |
| RF-031 | Force 20 to beat 25, leaving 15 |
| RF-032 | Eligible claims totaling exactly the remainder can both succeed |
| RF-033 | Reject any excess |
| RF-034 | Refuse new returns after full refund |
| RF-035 | Read the preceding writer's committed claims after waiting for the collection lock |
| RF-036 | Independent collections progress concurrently |
| RF-037 | Rolled-back admission leaves no dispatchable work or reservation |
| RF-038 | Inconsistent capacity blocks admission |
| RF-039 | Keep currencies isolated |
| RF-040 | Same reference on separate collections with new keys remains isolated |

### Execution and recovery

| ID | Required observation |
|---|---|
| RF-041 | One independent reverse-direction transfer |
| RF-042 | Preserve original capture |
| RF-043 | Prove liquidity rejection before release |
| RF-044 | Lost merchant debit response preserves reservation |
| RF-045 | Lost buyer credit response preserves reservation |
| RF-046 | Unavailable status cannot become definitive rejection |
| RF-047 | Late confirmed credit posts original claim |
| RF-048 | Rejected credit invokes engine compensation |
| RF-049 | Lost reversal response retains reservation |
| RF-050 | Confirmed reversal releases once |
| RF-051 | Rejected reversal requires investigation |
| RF-052 | Restart before dispatch discovers durable work |
| RF-053 | Restart after possible dispatch observes original binding |
| RF-054 | Restart after engine commit repairs the local projection |
| RF-055 | Stable engine key survives takeover |
| RF-056 | Delayed original request cannot create a second effect |
| RF-057 | Stale owner cannot post or release |
| RF-058 | Retry exhaustion preserves uncertainty |
| RF-059 | Unsafe execution after NotFound is blocked |
| RF-060 | Identity conflict prevents automatic recovery |

### Disputes and adjustments

| ID | Required observation |
|---|---|
| RF-061 | Contest reduces capacity |
| RF-062 | Earlier refund survives later dispute |
| RF-063 | Earlier dispute survives later refund |
| RF-064 | Reject refund exceeding undisputed capacity |
| RF-065 | Opening a dispute moves no funds |
| RF-066 | Definitive dispute rejection restores eligible capacity |
| RF-067 | Outstanding award retains reservation even after failed adjustment execution |
| RF-068 | Uncertain adjustment protects full claim |
| RF-069 | Repeated award creates one adjustment |
| RF-070 | Posted chargeback consumes no additional capacity |
| RF-071 | Correction cannot automatically restore entitlement |
| RF-072 | Concurrent refund and dispute respect the shared limit |

### Delivery and store behavior

| ID | Required observation |
|---|---|
| RF-073 | One logical created event per admitted refund |
| RF-074 | One event per defined financial transition |
| RF-075 | Repeated observations emit no duplicate |
| RF-076 | Event insertion failure rolls back local completion |
| RF-077 | Store recovers after missed refund event |
| RF-078 | Duplicate receipt cannot repeat a store action |
| RF-079 | Locally committed pending adverse receipt blocks shipment |
| RF-080 | Force both order-lock outcomes and test queued, uncertain and dispatched shipping |
| RF-081 | Refund never reopens the paid objective |
| RF-082 | Refund never creates another fulfilment decision |

### Lifecycle, transition and evidence

| ID | Required observation |
|---|---|
| RF-083 | Preserve original execution context |
| RF-084 | Reject unsafe snapshot, reset and restore |
| RF-085 | Quarantine previous-run work |
| RF-086 | Failed restoration suspends financial dispatch |
| RF-087 | Virtual time cannot release uncertain claims |
| RF-088 | Lease expiry cannot release uncertain claims |
| RF-089 | Parallel fixtures reuse business references independently |
| RF-090 | Preserve existing transfers during migration |
| RF-091 | Refuse ambiguous historical backfill |
| RF-092 | Rollback preserves reservations and identity |
| RF-093 | Compatible worker resumes after upgrade |
| RF-094 | Independent capacity reconstruction matches authoritative evidence |
| RF-095 | Missing mandatory observations yield incomplete evidence absent contradiction |
| RF-096 | Contradictory financial observations fail verification |
| RF-097 | Compare three fresh executions and report first divergence |
| RF-098 | Genuine same-run restart preserves required records |
| RF-099 | Known unmanaged return discrepancy blocks unsafe admission |
| RF-100 | Repeat statement import without another financial effect |

### Traceability

| Requirement or proposal | Coverage in this decision |
|---|---|
| FR-03, FR-04–10 | RF-008–011, RF-041–042, RF-055–060, RF-081 |
| FR-11–13 | RF-073–082 |
| FR-14 | RF-001–024 |
| FR-15 | RF-025–072 |
| FR-16–18 | RF-094–096, RF-099–100 plus statement tests in T4 |
| FR-19 | RF-061–066, RF-072 |
| FR-20–21 | RF-066–071 plus case and deadline tests in T5 |
| FR-22–24 | RF-083–089, RF-097–098 |
| NFR-01, NFR-02 | RF-025–060, RF-092–096, RF-098 |
| NFR-03, NFR-04 | RF-083–089, RF-097 |
| NFR-05, NFR-06 | RF-010–011, RF-083–086, client, architecture and participant suites |
| NFR-07, NFR-09 | Contention measurements, restricted diagnostics and financial lineage |
| ADR 0010 ID-012–014 | RF-013–024 |
| ADR 0011 PI-026–029 | RF-073–082 |
| ADR 0012 CM-023, CM-038 | RF-030–040, RF-061–072 |
| ADR 0013 EV-046–048 | RF-079–080 |
| ADR 0014 LC-054 | RF-083–093 |
| FC-011d | RF-079–080 |
| FC-012 | RF-025–038, RF-044–050 |
| FC-013 | RF-013–024, RF-093 |
| FC-014a | RF-061–072 |
| FC-021 | RF-094–096, RF-099–100 |

### Execution plan

Use Java 21, Spring Boot, Gradle and PostgreSQL Testcontainers with separate committed connections and deterministic concurrency barriers. Use independent participants, the Spring Boot reference store and the Python HTTP client. Exercise PostgreSQL visibility, lease takeover, real process termination and independent probes. Mocks alone cannot establish these guarantees.

Suggested focused suites include `RefundAdmissionIntegrationTests`, `RefundBusinessIdentityTests`, `ReturnCapacityInvariantTests`, `ReturnCapacityConcurrencyIntegrationTests`, `RefundTransferIntegrationTests`, `RefundUnknownRecoveryIntegrationTests`, `RefundCompensationIntegrationTests`, `RefundDisputeContentionTests`, `RefundOutboxIntegrationTests`, `RefundMerchantInboxIntegrationTests`, `RefundLifecycleIsolationTests`, `RefundProcessRestartIntegrationTests`, `RefundMigrationIntegrationTests` and `RefundFinancialEvidenceTests`.

Generate bounded sequences of admissions, repeats, competing references, disputes, uncertainty, delayed arrivals, success, compensation, release, worker interruption, adjustment and stale delivery. Maintain an independent exact reference model. After each commit verify RC-01–16, the capacity equation, per-claim allocation, collection integrity and effect counts. A balanced equation alone cannot disprove a duplicate replacement.

Measure hot-collection and independent-collection throughput, claim aggregation cost, lock wait, pool pressure, transaction retries, recovery latency, event append and notification delays, and age of uncertain reservations. Publish hardware, configuration, dataset, concurrency, errors and p50/p95/p99. Agree budgets through NFR-07. Keep safety gates mandatory.

## Follow-up and decision requested

Review the 22 decisions together, especially durable refusal replay, first-committed reservation priority, proof before release and the restriction after a posted correction. Acceptance establishes constraints for subsequent implementation PRs.

Before enablement reconcile the glossary, domain model, architecture, SRS, SDD, matrix, transition plan, strategy, traceability, evidence profiles, OpenAPI, merchant examples, operator runbooks and CLI and Cockpit diagnostics. Consider dedicated matrix branches for lost refund credit, lost compensation acknowledgement, engine-commit interruption, insufficient liquidity, concurrent dispute admission and corrected chargebacks. Allocate IDs only through separate matrix review.

Leave detailed statement matching to ADR 0016, dispute decisions and adjustments to ADR 0017 and recorded replay compatibility to ADR 0018. This proposal does not authorize production funds movement or claim that any acceptance test has passed.
