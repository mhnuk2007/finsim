# ADR 0010: Durable financial operation identity and recovery

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-04 at 10:44:21 UTC, seven days after [PR #459](https://github.com/mhnuk2007/finsim/pull/459) opened on 2026-12-28 at 10:44:21 UTC.
- **Target:** M3B, subject to [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A store asks FinSim to collect USD 50. The engine commits, but the commerce worker stops before recording the transaction ID. The store knows its order and command key. A replacement worker must determine which operation ran, which effects occurred and whether any further financial action is safe.

Two failures can look identical to the caller. The first worker may have stopped before dispatch, or its request may still be in flight. Even an empty lookup cannot distinguish them. Conversely, finding a transaction proves identity but does not prove successful collection.

At [7019a35](https://github.com/mhnuk2007/finsim/tree/7019a352901173aba62fccc0671511d2a7ea4099), transfers already use run-scoped keys and compare request and operation identity. Authorization creation and subsequent capture or void commands use their own scopes and request fingerprints. A capture can already have a durable attempt and transfer ID before participant calls. Its original response can outlive the uncertainty it reported.

Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for original-leg resolution, [ADR 0004](0004-card-authorization-lifecycle.md) for holds and capture, and [ADR 0005](0005-simulation-snapshot-reset-restore.md) for run isolation. [ADR 0006](0006-ledger-read-api.md) describes supporting ledger evidence. A balance or journal alone cannot establish the caller's command identity.

### Review inputs

- [Glossary #445](https://github.com/mhnuk2007/finsim/pull/445), [vision #446](https://github.com/mhnuk2007/finsim/pull/446), [domain model #447](https://github.com/mhnuk2007/finsim/pull/447) and [sandbox architecture #448](https://github.com/mhnuk2007/finsim/pull/448) define terminology, financial relationships and application boundaries.
- [SRS #451](https://github.com/mhnuk2007/finsim/pull/451) FR-04–09 and [SDD #452](https://github.com/mhnuk2007/finsim/pull/452) §§5–7 define the immediate recovery problem. This ADR refines the illustrative optional lookup into a typed result.
- [Matrix #455](https://github.com/mhnuk2007/finsim/pull/455), [transition plan #456](https://github.com/mhnuk2007/finsim/pull/456), [test strategy #457](https://github.com/mhnuk2007/finsim/pull/457) and [traceability #458](https://github.com/mhnuk2007/finsim/pull/458) define evidence and promotion gates. These proposals do not establish runtime support.

## Decision

**Persist the intended financial operation before dispatch. Recover through the owning engine using the original identity and authoritative evidence. Block replacement work whenever safety cannot be established.**

Apply this decision to commerce-initiated financial mutations, starting with the M3 checkout. Each engine module retains its own execution records, uniqueness constraints and recovery rules. Do not introduce a global financial transaction entity or replace the existing idempotency mechanisms.

### 1. Separate the business objective, request and execution

Let S be the trusted environment, merchant and original simulation run. Derive ownership from server-side configuration or authenticated credentials. An identifier grants no access. A lifecycle generation fences stale work and does not expand the uniqueness scope.

| Identity | Owner and invariant |
|---|---|
| Order reference | The store persists its order and command key before HTTP. One collection objective per S and order reference |
| Intent and attempt | Commerce permits at most one active, uncertain or review attempt and one successful collection per objective. A new eligible attempt has a new identity |
| Command | Unique by S, command type and caller key. Compare the target and canonical payload on reuse. Replay the original accepted receipt for equivalent input and reject changed input |
| Business operation | A logical refund is unique by S, source collection and `businessRef`. Different command keys cannot create a second execution for that return |
| Financial operation | Commerce assigns a server-generated opaque ID to each intended mutation. Several receipts may point to one operation. A single confirmation can require distinct authorization and capture operations |
| Engine key | Allocate and durably bind a stable key for each mutation within the target engine's existing namespace. Preserve it across retries, owners and restarts |
| Financial evidence | The engine owns authorization, transfer and participant leg identities. Retain original references and link later reversals, refunds, adjustments and corrections |
| Delivery and fulfilment | A logical event may have several deliveries. The store owns the independent fulfilment decision and shipping reference |

Use opaque identifiers, for example UUID-backed values, without changing existing ID formats. Never use a worker ID, current time, order total or raw merchant key as an engine execution identity. Generate keys within the engine's allowed length. Validate origin, target and ownership before adopting any existing binding, even when amounts match. A collision with unrelated work is a conflict.

A rejected attempt may be replaced only after its effects are resolved and outstanding holds are cleared. Replacement is a new explicit business action. Recovery must not switch providers, orders, instruments or keys.

### 2. Persist enough evidence to compare and recover

Before each operation can be dispatched, commit its command association, scope, generation, operation kind and ID, original target, engine key, canonical request evidence and durable work record. Include the order, attempt or source collection as applicable. Persist assigned authorization and transaction references when available. A later step whose target depends on an earlier result must wait for that binding.

Use a versioned comparison of the validated financial meaning. Include applicable network, source, resolved destination and funding identity, currency, amount, business reference, capture instructions and original resource. Pin resolved references so changed configuration cannot silently reroute a retry. Exclude transport metadata, JSON field order and worker ownership.

Validate precision before normalization. Where the contract permits them, `50` and `50.00` mean the same amount. Reject `50.000000001` before effects. Retain sufficient evidence to interpret old canonicalization versions. If safe comparison is impossible, block and investigate. Never treat an unreadable historical request as a new command.

Enforce uniqueness in durable storage. A losing concurrent admission must reread the winner and check equivalence. An in-memory check, a pre-insert lookup or a worker lease alone cannot establish exclusivity.

### 3. Require an engine-owned typed lookup

Expose an internal Java application interface in the owning operation family. Commerce must not read another module's private repositories. Resolve trusted scope and authorize the caller before revealing whether a binding exists.

The Java 21 sketch defines result semantics. Domain-specific types and implementations remain with their owning modules.

```java
public sealed interface LookupResult
        permits LookupResult.Found, LookupResult.NotFound,
                LookupResult.Conflict, LookupResult.Unavailable {
    record Found(OperationBinding binding) implements LookupResult {}
    record NotFound() implements LookupResult {}
    record Conflict(String reasonCode) implements LookupResult {}
    record Unavailable(String reasonCode) implements LookupResult {}
}
```

```java
public interface FinancialOperationLookup {
    LookupResult lookup(OperationIdentity identity);
}
```

The request includes the pinned run, operation kind, stable engine key, target and canonical evidence. The returned binding identifies the owner operation, references assigned so far, current processing state and version. Version protects concurrency. Confirm financial outcomes separately.

| Result | Meaning | Permitted response |
|---|---|---|
| Found | A matching operation exists | Inspect that operation. Observe healthy work, resolve uncertainty or repair a proven outcome |
| NotFound | No binding is currently visible | Use the safe execution rule below or block. Never infer that no earlier request can arrive |
| Conflict | Identity or payload is incompatible | Stop execution and investigate. Never attach another customer's operation |
| Unavailable | The read could not establish an answer | Preserve reservations and retry observation within bounds. Never downgrade this to NotFound |

These outcomes belong to the internal lookup. No new public lookup endpoint, participant status, transfer state or authorization state is introduced.

### 4. Permit execution only under a demonstrated safety guarantee

A new operation needs a committed binding and an eligible owner. After interrupted dispatch, automatic execution following NotFound additionally requires all of the following:

1. The original run, generation, provider, target, key and payload remain valid.
2. The owning engine atomically claims or recognizes the same execution identity before any participant effect. A delayed earlier request must converge on that identity or be refused.
3. Stable downstream leg identities and applicable participant deduplication guarantees remain valid through the retry interval.
4. No unresolved effect is bypassed. Existing pending or UNKNOWN operations follow the owning recovery protocol.

If any condition lacks evidence, retain the binding and block. Enable automatic execution separately for each operation family after the concurrency and recovery tests pass. An elapsed timeout, empty result or expired claim is never sufficient.

```mermaid
sequenceDiagram
    participant A as Original worker
    participant B as Recovery worker
    participant E as Owning engine
    A->>A: Persist operation and pause before dispatch
    B->>E: Look up original key
    E-->>B: NotFound
    alt Atomic same-identity execution proven
        B->>E: Claim or recognize original key
        E->>E: Persist execution identity
        A->>E: Delayed request with same key
        E-->>A: Existing execution or refusal
    else Safety unproven
        B->>B: Block and preserve evidence
    end
```

The delayed request represents work already outside the replacement worker's control. Fencing a database writer cannot recall an HTTP request.

### 5. Separate admission, execution and completion

- **Admission.** Pin the run and verify scope, command, business identity and eligibility. Commit the accepted receipt, required binding and work atomically. If an admitted command lacks its required binding, investigate before dispatch.
- **Execution.** Under lifecycle coordination, claim eligible work using an owner token and expected version. Commit the claim before engine calls. Keep commerce row locks out of bank I/O. A superseding owner starts with inspection.
- **Completion.** Recheck run, generation, owner and version in a short transaction. Apply proven financial evidence once. Commit the commerce transition and required logical event together. A stale worker must not overwrite newer evidence.
- **Repair.** Revisit unfinished bindings after interruption. If the engine already committed, reconstruct the missing local transition and event without repeating the financial mutation. Bound retries and expose unresolved cases to the operator.

```mermaid
flowchart TD
    Load["Read original binding"] --> Valid{"Scope and generation valid?"}
    Valid -->|No| Hold["Block or quarantine"]
    Valid -->|Yes| Lookup{"Engine lookup"}
    Lookup -->|Conflict| Hold
    Lookup -->|Unavailable| Wait["Retry observation within budget"]
    Lookup -->|NotFound| Safe{"Same-identity execution proven safe?"}
    Safe -->|No| Hold
    Safe -->|Yes| Execute["Use original identity"]
    Lookup -->|Found| Read["Inspect current operation"]
    Read -->|Processing| Wait
    Read -->|Uncertain| Resolve["Use original recovery protocol"]
    Read -->|Completed| Repair["Repair proven local effects"]
    Read -->|Rejected| Check["Verify compensation and hold release"]
```

### 6. Preserve current financial evidence

A command receipt records admission or the original response. A current read reports the latest evidence. Replaying an original UNKNOWN capture response after resolution must never regress a confirmed collection. Preserve existing transfer retry restrictions.

| Evidence | Rule |
|---|---|
| Debit confirmed, credit inconclusive | Retain UNKNOWN and applicable reservation. No fulfilment |
| Debit confirmed, destination authoritatively reports original credit absent | Only the engine may follow ADR 0001 forward recovery with the original credit identity |
| Destination definitively refuses credit after debit | Continue original compensation. Do not initiate another merchant payment |
| Reversal acknowledgement missing | Keep UNKNOWN with REVERSE_DEBIT. Resolve the original transfer using its linked reversal identity |
| Reversal itself rejected | Preserve uncertainty and manual review. Do not release work as a clean failure |
| Engine confirms full capture | Validate parties, order, currency and exact amount before local completion. One leg alone cannot establish collection |
| Evidence missing or contradictory | Preserve holds and block unsafe progression. Record what must be inspected next |

A reservation for an unresolved capture remains protected through expiry under ADR 0004. After definitive rejection, verify release of any eligible remainder before allowing another attempt.

### 7. Fence lifecycle changes and retain identity

Keep original command, business and engine identities, request evidence, bindings, observations and financial lineage for the recoverable lifetime of the run. Do not automatically delete them in M3. Cursor expiry or archival does not authorize key reuse. Distinguish archived evidence from absence. If earlier identities or downstream guarantees have expired, require proof before any further action.

A store or worker restart with the original run intact may recover pending work. If platform startup establishes another run, quarantine earlier work. Reject stale completions and deliveries. Keep dispatch suspended during FAILED_RESTORE. Until safe cross-system lifecycle coordination exists, prohibit reset and restore on active commerce fixtures. A platform snapshot cannot reverse bank or store effects.

Record the redacted key reference, scope, attempt, original operation, last durable step, known financial IDs, missing observations and permitted investigation procedure. An operator must inspect original participant, engine and store evidence. If proof remains unavailable, keep the case blocked. Never delete the original, edit a posting or issue a replacement to clear a backlog.

### 8. Contract and decision boundaries

Preserve the four mandatory participant operations, optional ATM capabilities, existing platform APIs and all current engine key scopes. No changes to `finsim/v1`, existing HTTP status codes, transfer transitions or authorization transitions are proposed here. Scoped merchant receipts and internal lookup outcomes are prospective application behaviour.

Subsequent decisions cover merchant wire contracts and state transitions, module wiring and repair scheduling, event delivery and shipping policy, lifecycle coordination, refund capacity, statement matching, dispute adjustments and replay formats. This ADR establishes only the identity and recovery constraints those decisions must preserve. It does not promise exactly-once external shipment.

## Alternatives considered

| Alternative | Reason for rejection |
|---|---|
| Caller key alone | A different key can repeat a logical refund or order |
| Transaction ID alone | The first response containing it may be lost |
| Match by timestamp, amount, history or balance | Several operations may match. An applied reversal can also restore the opening balance |
| Retry after timeout or lease expiry | The original request can still commit |
| Global idempotency table replacing domain records | Discards established operation-specific scopes and increases migration risk |
| Optional-only lookup without a separate error channel | Cannot distinguish absence from conflict or a failed observation |
| Direct repository access or a transaction spanning remote calls | Breaks module ownership or holds resources without resolving remote uncertainty |
| Broker delivery or a distributed lock as financial proof | Neither proves an independent participant applied a leg exactly once |

## Consequences

Recovery can establish original intent even when the caller never received the transaction ID. The cost is additional durable state, versioned comparison rules, ownership checks and occasional operator intervention. Some operations may stay blocked indefinitely when independent evidence cannot be obtained.

Preserve the [locked rules](../roadmap.md#7-locked-rules) on idempotency, UNKNOWN resolution, participant ownership, balanced append-only postings, conservation, synthetic provenance and deterministic replay. Record opaque IDs and compare relationships during replay. Do not infer merchant associations for historic transfers. Keep original collections linked to later effects without asserting institutional settlement.

**Migration.** Inventory engine scopes and constraints. Add lookup and additive persistence first. Validate existing clients, populated upgrades and read-only recovery. Activate writers separately by operation family only after the safety tests pass. Preserve the old reader path through rollout.

**Rollback.** Stop admissions and dispatch, fence workers and retain compatible recovery readers. Reconcile binding, bank, ledger and store evidence before reopening. Revert a binary only when schema and outstanding work remain compatible. Never restore one database to erase an external effect.

## Verification

These are proposed acceptance checks. A reference to an existing suite is a starting point, not a passing result.

| Checks | Stimulus | Required evidence |
|---|---|---|
| ID-001–004 | Equivalent replay, changed payload, simultaneous identical admission, different keys for one active order | Original receipt or safe conflict, one execution and no duplicate collection. FC-007a/b, FC-008, FC-022 |
| ID-005–008 | Lose authorization ID, lose capture ID, interrupt after engine commit, delay the original worker past an empty lookup | Original identity recovered or safely blocked. No second execution. Repair one missing transition |
| ID-009–011 | Lookup unavailable, expired ownership, old worker returns late | No blind dispatch, stale completion refused, newer evidence retained. FC-010a/b |
| ID-012–014 | Equivalent new-key refund, changed amount, independent equal refunds | Verify the business-reference example below. FC-013 |
| ID-015–018 | Lost reversal reply, repeated resolution, expiry during capture, run changed | Original leg evidence, protected hold, no duplicate posting, stale work quarantined. FC-005a, FC-006b, FC-009a, FC-015a/b, FC-024 |
| ID-019–022 | Incompatible canonicalization, archived evidence, foreign merchant lookup, provider replacement during uncertainty, and alias configuration drift (admit on alias → account A, interrupt before reply, repoint alias → account B, recover and replay same alias/key) | Compatible recovery or safe denial. No disclosure or rerouting: original operation stays pinned to A with zero effects on B; if the original binding or deduplication guarantee cannot be established, hold for investigation without dispatch |
| ID-023–024 | Replay old response and redeliver one logical event | Current state preserved and one eligible local decision. FC-011a–d |

Use deterministic barriers before and after each commit and participant effect. Run both ownership orderings with independent database connections. Kill and restart a worker with preserved storage. Exercise each lookup outcome and check the actual applied counts, including when downstream evidence is unavailable. Compare exact signed deltas, holds, journals and store records independently.

### Worked acceptance cases

- **Successful recovery (A).** Begin at USD 100/20. Collect 50 and lose the credit reply. Block fulfilment while inconclusive. Prove both legs and resolve twice. Expect 50/70, one applied debit, one applied credit, one capture journal, zero remaining hold and one eligible fulfilment.
- **Logical refund (C).** After collecting 50, return 15 under `RETURN-1001`. A different key with equivalent evidence recovers that refund and leaves capacity 35. A changed amount conflicts. A distinct legitimate `RETURN-1002` for 15 leaves capacity 20. Preserve the original collection.
- **Lost reversal reply (F).** Begin at USD 100/20 and hold 50. Apply one debit, reject merchant credit and apply the source reversal using the original transfer ID suffixed with `-rev`. Lose the reply and withhold status. Despite bank balances of 100/20, keep UNKNOWN / REVERSE_DEBIT and 50 reserved. Restart the worker and retry under both original and new command keys. Neither creates replacement work. Restore evidence and resolve twice. Expect REJECTED both times, one applied reversal, zero merchant credits, zero net movement, no successful capture journal, collection, fulfilment or shipping job. Separately prove zero reserved before another attempt.

Start with `TransferWorkflowTests`, `Adr0001StubBankRecoveryIntegrationTests`, `AuthorizationLifecycleIntegrationTests`, `StaleInProgressRecoveryIntegrationTests` and `SimulationLifecyclePersistenceIntegrationTests`. Extend them with operation-family lookup, process interruption, canonicalization and stale-owner cases. Preserve ledger, ATM, module-boundary and participant conformance regressions.

Record evidence against FR-04–09 and NFR-01–06, NFR-09. Carry the relevant guarantees into FR-11–15 and FR-21–24. Link each implementation issue, test revision and sanitized run through the traceability matrix. Mark missing required observations INCOMPLETE. Only PASS establishes the corresponding guarantee for that operation family.
