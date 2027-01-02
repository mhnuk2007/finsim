# ADR 0012: Commerce module boundaries, transaction management and repair

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-04 at 11:48:29 UTC, seven full days after [PR #461](https://github.com/mhnuk2007/finsim/pull/461) opened on 2026-12-28 at 11:48:29 UTC.
- **Target:** M3B–M3E, subject to [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A worker captures USD 50. The engine commits and the worker crashes before updating the merchant's payment intent. A second worker sees an expired lease and a store still waiting for payment. What can it safely do?

[Proposed ADR 0010](https://github.com/mhnuk2007/finsim/pull/459) defines the durable financial identity and evidence needed to answer the question. [Proposed ADR 0011](https://github.com/mhnuk2007/finsim/pull/460) defines which intent and attempt transitions that evidence permits. This proposal decides which module writes each fact, where transactions end and how progress resumes after interruption. Acceptance depends on reconciling both proposals with their adopted versions.

At [19b8fbe](https://github.com/mhnuk2007/finsim/tree/19b8fbe939f88604b1fdecdcbf3c49be09a7de62), the API already coordinates financial operations, simulation runs and ledger effects. Participant calls can have durable effects beyond a local rollback. Existing rules remain in force under [ADR 0001](0001-resolving-unknown-transfers.md), [ADR 0004](0004-card-authorization-lifecycle.md), [ADR 0005](0005-simulation-snapshot-reset-restore.md) and [ADR 0006](0006-ledger-read-api.md).

All commerce types, tables and tests below are proposed. This document changes no endpoint, engine state machine, snapshot format or deployment default. Examples use synthetic data.

## Decision

### 1. Preserve the modular monolith

Use Spring Modulith boundaries in the existing API process. Allow a single PostgreSQL transaction across commerce-owned tables. Keep authority over an engine operation inside its owning module even when both modules use the same database. A shared connection cannot roll back a remote debit.

### 2. Add one commerce application module

Place `io.github.mhnuk2007.finsim.commerce` in `finsim-api`. Give it responsibility for merchant objectives, attempts, command receipts, bindings, work, confirmed collections, return reservations and merchant-facing evidence. Introduce no new Gradle service, message broker or shared entity package.

```mermaid
flowchart TD
    S["Independent store"] -->|HTTP| C["Commerce"]
    P["Python client"] -->|HTTP| C
    S --> D["Store database"]
    C --> A["Authorization API"]
    C --> T["Transfer API"]
    C --> Q["Published evidence queries"]
    C --> R["Run coordination"]
    A --> T
    Q --> L["Engine-owned evidence"]
```

Arrows describe permitted calls for this design. They do not require every module to depend directly on each engine. Keep existing module checks authoritative.

### 3. Keep the example store independent

Run the Spring Boot store separately with its own database, migrations and credentials. Exercise the same HTTP contract from Python. Neither client may import API implementation classes or inspect FinSim tables. The store owns order price, inventory, command identity before HTTP, inbox, fulfilment decisions and shipping references.

A merchant event is a reason to inspect current state. Under the M3 design's Option A, the store observes PAID at version v outside its database locks, then commits its local decision and shipping job together after checking known newer information. A known disqualifying update blocks shipment. A later refund or dispute cancels an unsent job where possible, suspends uncertain dispatch or sends completed dispatch to review. Inspect a lost shipping reply before retry. One local decision cannot guarantee one external delivery.

### 4. Preserve engine and lifecycle ownership

| Owner | Authority | Commerce boundary |
| --- | --- | --- |
| Authorization | Hold, expiry, capture and void | Request operations and inspect original evidence |
| Transfer | Participant effects, UNKNOWN, resolution and compensation | Use the original transfer and its supported recovery path |
| Ledger | Balanced journal, postings and balances | Read published evidence without posting or editing entries |
| Simulation | Active run, lifecycle admission, reset and restore | Obtain permitted context and reject stale work |
| Registry and participant infrastructure | Routing and participant interaction | Preserve original targets through engine APIs |
| Commerce | Merchant state and progress | Translate evidence and record local consequences |

Never call a participant directly, retarget an uncertain operation, access another module's repository or add a reverse engine dependency on commerce. If evidence is missing, add a narrow query in the owner. Put lifecycle coordination in a permitted boundary or a separately reviewed neutral interface. Moving an import into a web subpackage does not remove a module cycle.

### 5. Publish small application interfaces

Expose immutable commands, results and opaque IDs from the module root or explicit named interfaces. Resolve authenticated application, merchant, environment, run and generation from trusted context. Check resource ownership before lookup, including retries and operator inspection. Never accept a caller's assertion of scope as authority.

```java
public interface CommerceService {
    Receipt create(CreateIntent command);
    Receipt confirm(ConfirmIntent command);
    IntentView inspect(IntentId id);
    Receipt cancel(CancelIntent command);
    AttemptPage listAttempts(IntentId id, PageRequest page);
}
```

Expose refund admission and inspection through `RefundService`. Restrict `CommerceRecoveryService` to authorized inspection, observed recovery and auditable review. No caller can force PAID, clear a reservation or supply a replacement engine key. These are illustrative Java interfaces. OpenAPI governs the wire contract.

### 6. Hide persistence and orchestration details

| Package below commerce | Responsibility |
| --- | --- |
| `web` | HTTP validation, authentication context and error translation |
| `internal.intent`, `internal.attempt`, `internal.collection` | Lifecycle rules and exact collection evidence |
| `internal.command`, `internal.operation` | Receipts, fingerprints and engine bindings |
| `internal.execution`, `internal.recovery` | Dispatch, leases, inspection and repair |
| `internal.claim`, `internal.refund`, `internal.dispute` | Shared capacity, return operations and cases |
| `internal.reconciliation`, `internal.event` | Independent matching, outbox and stream ordering |
| `internal.security`, `internal.config` | Policy, configuration and activation |

Keep JPA entities, repositories, lazy collections and locking methods private to the module. Exchange immutable snapshots across transaction boundaries. Use exact decimal values and currency with the agreed precision and scale. Reject lossy conversions. Preserve transfer-only fixtures for statement and dispute work.

### 7. Separate admission, claim, execution and completion

```mermaid
sequenceDiagram
    participant S as Store
    participant C as Commerce
    participant D as Commerce tables
    participant W as Worker
    participant E as Engine
    S->>C: Confirm with stable command key
    C->>D: TX-A admit and commit work
    C-->>S: Receipt and inspection reference
    W->>D: TX-B claim due work and commit
    W->>D: Check and commit dispatch authority
    W->>E: Execute or inspect original operation
    alt Matching evidence
        E-->>W: Result and identifiers
        W->>D: TX-C commit transition and next work
    else Reply missing or ambiguous
        W->>D: Record recovery if still owner
    end
```

**TX-A — admission.** Validate syntax, scope and canonical payload. Coordinate the scoped command key with a database uniqueness constraint. For an identical retry return the original receipt and current inspection reference. Reject incompatible reuse. Serialize competing business commands under the aggregate lock. Enforce ADR 0011 eligibility and independent business uniqueness. Commit the receipt, attempt where required, stable operation binding, work, applicable reservation and required events together. Respond only after commit. A lost HTTP response never justifies another attempt.

**TX-B — claim.** Select a bounded, deterministically ordered batch of due rows using PostgreSQL `FOR UPDATE SKIP LOCKED`. Assign ownership, epoch and deadline, preserve execution or observation mode and commit. Return detached tickets. Do not acquire aggregate locks in this transaction.

**Dispatch check.** In a short separate transaction revalidate the ticket, lifecycle, operation and business authority under the locks in decision 14. Record permission and possible dispatch durably before leaving the transaction. A crash after this commit requires inspection even if the call may never have started.

**Execution.** Invoke the published engine operation or lookup using the committed original identity. The engine controls its own transactions.

**TX-C — completion.** Recheck owner, epoch, lease, versions, scope, generation, binding, expected step and evidence. Apply only a legal transition. Commit merchant state, evidence references, required event, successor work and disposition of current work together. A failed guard rolls back the entire transaction. Reload fresh evidence before another completion attempt.

### 8. Keep engine calls outside commerce transactions

Hold no commerce transaction, persistence context with pending writes, row lock or borrowed commerce connection across engine execution, HTTP, backoff or participant waits. Fetch evidence outside locks and compare it with the expected operation and local version at commit. Reobserve mutable or incompatible evidence. Never assume a local intent lock freezes the engine. Bound timeouts, worker concurrency and batch size independently of pool size.

### 9. Enforce Spring transaction boundaries explicitly

Use separate Spring beans for short transactional methods with REQUIRED propagation, or explicit `TransactionTemplate` blocks. Call through proxies. Place a NEVER guard on the externally invoked worker entry point. Avoid self-invocation, implicit outer test transactions and routine REQUIRES_NEW nesting. Configure rollback for all failures that invalidate a write, including checked exceptions where applicable.

```java
@Service
class CommerceWorker {
    // Constructor-injected collaborators omitted.
    @Transactional(propagation = Propagation.NEVER)
    public void process(WorkTicket ticket) {
        try (var permit = runs.acquireFor(ticket.scope())) {
            DispatchPlan plan = dispatch.prepare(ticket, permit.scope());
            Evidence evidence = gateway.executeOrObserve(plan);
            completion.apply(plan.currentTicket(), plan, evidence);
        }
    }
}
```

The collaborators and permit adapter are sketches. The scheduler invokes the worker after claim commit. A separate coordinator classifies failures after rollback and permit release. It can record deferred work only under a valid context and ownership fence. Otherwise durable lease recovery takes over. Never swallow a failed conditional update inside TX-C.

### 10. Persist work independently of commands and events

| Logical record | Durable purpose |
| --- | --- |
| Command | Original request fingerprint and replayable acceptance |
| Engine binding | Immutable operation identity, target and canonical request evidence plus assigned references |
| Work | Next action, mode, due time, attempts, lease, epoch, version and last safe diagnostic |
| Commerce event | Immutable fact for downstream observation |
| Event stream | Scoped ordering and cursor coordination |

A Spring scheduler polls indexed due work and expired leases. In-memory wakeups may reduce latency. A restart must make progress with wakeups disabled. Enforce unique logical work per binding and step, including successors. A scheduled delivery retry must never initiate a charge.

```mermaid
stateDiagram-v2
    [*] --> READY
    READY --> CLAIMED: Claim execution
    CLAIMED --> COMPLETED: Commit result
    CLAIMED --> RECOVERY_PENDING: Uncertain or expired
    RECOVERY_PENDING --> CLAIMED: Claim observation
    CLAIMED --> BLOCKED: Unsafe to proceed
    BLOCKED --> RECOVERY_PENDING: Authorized reinspection
    READY --> CANCELLED: Proven undispatched
    CLAIMED --> CANCELLED: Dispatch safely excluded
    COMPLETED --> [*]
    CANCELLED --> [*]
```

These are internal work states. COMPLETED can mean a step ended in rejection. CANCELLED describes a task and cannot by itself prove that an intent was cancelled.

### 11. Fence every writer

Use an opaque claim token, increasing epoch, optimistic version, run and generation, operation identity and operational lease deadline. Include the expected phase and ownership in renewal, takeover, completion and repair. Use database time consistently. For example, the final guard inside TX-C may look like this.

```sql
UPDATE commerce_work
   SET state = 'COMPLETED', version = version + 1,
       owner_token = NULL, lease_until = NULL
 WHERE id = :work_id AND state = 'CLAIMED'
   AND owner_token = :token AND claim_epoch = :epoch
   AND version = :expected_version AND step = :step
   AND run_id = :run_id AND generation = :generation
   AND operation_id = :operation_id
   AND lease_until > clock_timestamp()
```

Require exactly one affected row or throw a rollback-triggering exception. Check aggregate versions separately in the same transaction. Return the new version after any renewal or preparation write. Never reuse a stale ticket version. A local fence prevents stale local writes. Only the engine's atomic identity protection can prevent duplicate remote effects.

### 12. Observe first after interruption

Expiry transfers responsibility for investigation. It says nothing about whether an earlier call arrived. Persist observation mode during takeover and preserve it across subsequent crashes.

```mermaid
flowchart TD
    E["Expired or interrupted work"] --> L["Inspect original identity"]
    L -->|Found| F{"Evidence sufficient?"}
    F -->|Yes| C["Fenced local completion"]
    F -->|Pending or UNKNOWN| R["Observe or use owner recovery"]
    F -->|Contradictory| B["Block for review"]
    L -->|Unavailable| R
    L -->|Conflict| B
    L -->|NotFound| G{"All ADR 0010 safeguards proven?"}
    G -->|Yes| D["Recheck authority and use same identity"]
    G -->|No| B
    R -->|Budget exhausted| B
```

After NotFound require the original run, generation, provider, target, key and payload to remain valid. Require atomic engine recognition before any participant effect, stable leg identities and participant deduplication covering the entire retry interval. Exclude bypass of any unresolved effect. A delayed first request must converge or be refused. Without proof, block even if repeated reads return nothing. Never interpret an unavailable lookup as absence.

### 13. Commit consequences together

On authorization success, persist the reference and transition with stable capture work only when eligible. If cancellation has been admitted, continue safe release instead. A successor whose target was previously unknown receives its binding only once that target is proven.

For PAID, require a matching order, merchant, parties, currency, exact full amount and consistent authorization, transfer and collection evidence. Enforce one successful collection per objective. A hold, isolated posting, HTTP status or old receipt is insufficient. Preserve collection history through subsequent refunds and disputes.

Write the transition, collection where applicable, logical event, stream position, next work and completion in one local commit. A failed event insert rolls back all those writes. Deliver after commit. Reprocessing a committed step observes its existing outcome without appending another logical event. Preserve duplicate delivery tolerance at the store.

### 14. Serialize competing decisions in a consistent order

Acquire the lifecycle permit before transactional locks. Then use the following order for the subset needed, sorting multiple rows of each kind by stable ID.

1. Scoped command coordination when applicable.
2. Intent, then attempt.
3. Collection, then capacity claim or case.
4. Operation binding, then work.
5. Event stream coordination last.

Never escalate from a work-only claim into aggregate locking in TX-B. Avoid virtual clock locks beneath database locks. On deadlock or serialization failure retry only the rolled-back local phase with fresh reads within budget. Never wrap the engine call in that retry.

**Capture versus cancellation.** TX-B only allocates work. In dispatch preparation, lock the intent and recheck the claim. If cancellation wins, commit CANCELLING, exclude new capture and preserve the cancellation objective through recovery. Prove dispatch exclusion and hold release before CANCELLED. If the business capture claim wins, persist CAPTURING on the attempt and block competing cancellation under ADR 0011. Losing a lease never reopens cancellation by itself.

**Refund versus dispute.** Serialize both under the source collection. Count confirmed returns and outstanding reservations once each. Enforce the scoped refund businessRef independently of the transport key. Keep uncertain reservations until the owning operation proves their disposition.

### 15. Separate financial and operational time

Use the simulation clock for financial timestamps and eligibility such as authorization expiry. Use operational time for lease expiry, scheduling, backoff, timeouts and credential validity. Pausing a fixture must allow recovery. Advancing virtual time cannot steal a lease, expire credentials or clear an unresolved capture. Capture the necessary time evidence outside conflicting locks and let the engine arbitrate financial expiry.

### 16. Respect run isolation and nested permit interruption

`SimulationRunContext` is thread-local. A scheduler thread must acquire its own work permit, verify the persisted run and generation and release context in a finally path. Do not inherit request context, recompute the target from today's active run or assume a restarted process resumes its predecessor's fixture.

```mermaid
sequenceDiagram
    participant W as Worker
    participant R as Simulation coordinator
    participant E as Engine
    W->>R: Acquire outer work permit
    R-->>W: Original run admitted
    R->>R: Begin draining for reset
    W->>E: Invoke published service
    E->>R: Request nested work permit
    R-->>E: Busy
    E-->>W: Admission interrupted
    W->>R: Release outer permit
    R->>R: Drain can finish
    W->>R: Later request fresh admission
```

The engine can acquire its own permit. If draining starts between acquisitions, never wait or loop under the outer permit. Unwind immediately. Record deferral only if safe under a valid fence, otherwise leave the durable work recoverable. A busy response cannot exclude an earlier effect. Reinspect under the original scope when permitted or quarantine the work.

Reject execution during drain, RESTORE_PENDING and FAILED_RESTORE. Fence stale completions and old deliveries. Block unsupported active commerce fixture reset, snapshot or restore until a coordinated lifecycle protocol covers commerce, participants, the store and delayed delivery. Preserve existing non-commerce behavior. A changed generation is never permission to replay an old charge.

### 17. Own repair inside commerce

Run bounded sweeps over expired claims, due recovery, unfinished bindings and inconsistent progress. Use indexed scans, fair batches, capped operational backoff with jitter and explicit attempt or elapsed-time limits. Multiple schedulers use the same claim and completion protocol. A manual repair request joins that protocol and records actor, reason, evidence and outcome.

| Observation | Permitted repair |
| --- | --- |
| Engine committed, local completion absent | Verify original binding and execute TX-C only |
| Healthy in-flight work | Observe without taking over a valid lease |
| UNKNOWN transfer or pending capture | Preserve holds and use owner-supported recovery |
| Missing binding, contradictory outcome or impossible partial local commit | Quarantine as an integrity incident and preserve evidence |
| Exhausted observation budget | Retain reservations, expose review and permit audited reinspection |
| Old generation or unavailable original environment | Isolate and investigate against the original fixture |

A missing local projection after an independent engine commit is recoverable. A committed PAID transition missing its required atomic event indicates a broken invariant. Do not silently synthesize history, patch a journal, delete a receipt or bypass an unresolved operation to clear a queue.

## Worked examples

### Capture commits before commerce

For order O-7, worker A owns epoch 10. The engine captures USD 50 and A stops before TX-C. Worker B takes epoch 11 after expiry and finds the exact capture. Its first TX-C fails during event insertion. No commerce collection, PAID transition or successor survives that rollback. After fresh observation, the current owner completes once. A's delayed completion affects zero guarded rows and rolls back. Expect one capture, one collection and one logical payment event.

If the original crash followed authorization instead, recover the authorization reference first. Under the intent lock either enable one bound capture step or continue admitted cancellation. Never infer a collection from the hold.

### Competing returns

Collect USD 50 and confirm a refund of 15. With 35 remaining, race requests for 25 and 20. If 25 reserves first, only 10 remains and 20 cannot proceed. A lost reply preserves that reservation. A repeat with the same businessRef and a different command key cannot reserve another 25. Proven failure releases the reservation and restores 35. Proven success leaves 10 available.

### Scenario F — lost reversal reply

Start with buyer USD 100 and merchant USD 20. Hold 50. Apply the debit and definitively reject the credit. Apply the source reversal but lose the reply and suppress status lookup. Participant balances have returned to 100 and 20. Keep the transfer UNKNOWN at REVERSE_DEBIT and preserve the full 50 hold.

Restart the worker. Retry the original confirmation and then use another key on the same order. Neither creates replacement work. Restore lookup and resolve the original transfer twice. Both readings must show REJECTED with one applied debit, zero applied credits and one applied reversal. Verify zero net movement per account, no successful capture, collection, fulfilment decision or shipping job. Inspect the authorization separately, release any eligible remainder and prove zero reserved before admitting a fresh attempt. Retain the failed attempt and reversal links.

## Alternatives considered

| Alternative | Reason for declining |
| --- | --- |
| Separate commerce microservice now | Adds deployment and distributed coordination before a stable boundary exists |
| One transaction around checkout and participants | Retains locks during waits and cannot undo remote effects |
| In-memory tasks or after-commit callbacks alone | A process can stop between commit and task submission |
| Blind retry after lease expiry | The earlier worker or its participant request may still complete |
| Direct repository joins and corrective ledger writes | Bypass ownership, recovery rules and modularity checks |
| Mandatory broker or distributed commit | Adds infrastructure while participant deduplication and independent repair remain necessary |

## Consequences

The store can inspect durable progress during failures. Operators can distinguish a delayed projection from an unknown financial result. Costs include extra commits, polling, queue maintenance, temporary divergence and cases that require investigation. Prefer visible uncertainty over automatic replacement.

Track queue depth and oldest due age by step, claim expiry, stale completions, lookup outcomes, blocked work, reservation age, repair latency, outbox lag and pool pressure. Keep high-cardinality IDs out of metric labels. Restrict diagnostics to authorized scope, correlate through redacted references and exclude secrets, raw keys and sensitive payloads. Investigate sustained backlog or integrity violations before increasing concurrency.

### Migration and rollback

1. **3A** — Preserve existing clients, record baseline tests and prove independent HTTP and database boundaries. Keep commerce disabled.
2. **3B** — Verify ADR 0010 guarantees per enabled engine family and ADR 0011 transitions. Add reviewed, additive Flyway migrations using the next available versions. Validate uniqueness, indexes and constraints on fresh and upgraded databases. Run observation alone before enabling admission and workers together for isolated fixtures.
3. **3C** — Require atomic event persistence for every enabled transition that promises events. Enable delivery and independent store recovery only after duplicate, order and crash tests pass.
4. **3D–3E** — Gate returns, cases, statement matching, decisions and replay separately. Preserve independent transfer fixtures. Never replay live effects during evidence inspection.

For rollback, close new admission, stop new claims, drain or fence owners and inventory unresolved effects. Keep compatible inspection and safe recovery available. Preserve bindings, events, pending work and reservations. Downgrade only to a reader that understands persisted states, otherwise keep the feature isolated and fix forward. Never rewind one database while participants or the store retain later effects. Verify baseline behavior and reconcile the original fixture before reactivation.

Detailed delivery and inbox semantics, coordinated lifecycle, refund capacity, statements, disputes and recorded replay remain separate decisions. This ADR fixes ownership, atomic boundaries and repair obligations for those designs.

## Verification

These are proposed acceptance checks. Run ModularityTests and ArchitectureRulesTests, real PostgreSQL integration tests with separate committed connections, controlled participant doubles and independent store tests. Use barriers and injected crash points instead of timing assumptions. Inspect engine, participant, ledger, commerce and store records independently.

| ID | Required proof |
| --- | --- |
| CM-001 | Modulith remains acyclic with commerce enabled. |
| CM-002 | Architecture rules forbid private engine repository access. |
| CM-003 | Engine modules have no reverse commerce imports. |
| CM-004 | Store and Python client depend only on HTTP. |
| CM-005 | Public DTOs expose no managed entity or lazy proxy. |
| CM-006 | Exact monetary inputs survive persistence and lossy values fail. |
| CM-007 | Admission commits receipt, binding and work before response. |
| CM-008 | Admission rollback leaves no dispatchable remnants. |
| CM-009 | Lost admission reply replays the original receipt. |
| CM-010 | Claim rollback makes work available without execution. |
| CM-011 | An outer transaction fails the worker guard before dispatch. |
| CM-012 | Delayed participant calls retain no commerce locks or connections. |
| CM-013 | Recover a committed authorization with one eligible successor. |
| CM-014 | Completion failure leaves the engine outcome intact and local writes rolled back. |
| CM-015 | Successor insertion failure rolls back its parent transition. |
| CM-016 | Event insertion failure leaves no partial collection or stream advance. |
| CM-017 | Concurrent claimers cannot both own one live epoch. |
| CM-018 | A vanished worker leads to observation after expiry. |
| CM-019 | Late epoch 10 cannot complete after epoch 11 takes over. |
| CM-020 | Manual and scheduled repair converge on one transition. |
| CM-021 | Duplicate commands and incompatible payloads preserve the original binding. |
| CM-022 | Force both capture and cancellation winners after queue claim. |
| CM-023 | Concurrent refund and dispute reservations respect the shared cap. |
| CM-024 | NotFound with a delayed original request cannot duplicate an effect. |
| CM-025 | Unavailable lookup preserves reservations and exhausts into review. |
| CM-026 | Conflict or impossible atomic gaps block automatic repair. |
| CM-027 | An old response cannot regress a newer aggregate version. |
| CM-028 | Restart with wakeups disabled finds unfinished work. |
| CM-029 | A reused worker thread carries no previous run context. |
| CM-030 | Drain between outer and inner permits releases the outer permit without spinning. |
| CM-031 | Old generation completion and prior-boot work stay isolated. |
| CM-032 | RESTORE_PENDING and FAILED_RESTORE prevent dispatch. |
| CM-033 | Virtual pause and advance leave operational leases independent. |
| CM-034 | Prior-run delivery cannot mutate the new store fixture. |
| CM-035 | A — Lost credit reply resolves to one debit, credit, capture journal and fulfilment. |
| CM-036 | B — Suppress notification, inspect, deliver twice and deliver an older version last. Assert one decision. Pause after PAID v4, commit disqualifying v5, resume before delivery and verify Option A handling. |
| CM-037 | C — Race 25 and 20 against 35, repeat business identity and verify both recovery outcomes. |
| CM-038 | D — Contest 20 of 50, reject refund 35, return 30 and award 20 once. Separately reject the case and verify release. |
| CM-039 | E — Classify matching, duplicate, wrong amount, ambiguous, missing and unmatched rows. Reimport without movement or duplicate cases. |
| CM-040 | F — Run FC-024 through restart, both confirmation retries, repeated resolution and independent hold release. |
| CM-041 | Combined interruption (CM-018/022/024/030): worker A commits dispatch prep, lifecycle drain interrupts nested permit and A releases outer permit then loses its lease; once admission resumes on the original run/generation, worker B acquires recovery ownership while a cancellation arrives; verify nested permit failure cannot prove absence of effects, lease expiry does not reopen cancellation, B observes original binding first, and resuming stale worker A cannot commit TX-C, publish an event or start a second operation. |

### Review and traceability

Map these local checks into T1 (FR-01–03), T2 (FR-04–08), T3 (FR-09–13), T4 (FR-14–18), T5 (FR-19–21) and T6 (FR-22–24). Retain the SRS quality gates, including NFR-01–06, NFR-07 and NFR-09. Passing a module test alone cannot establish financial correctness.

The following references point to proposals under review so readers can inspect them before adoption.

- Foundations — [glossary #445](https://github.com/mhnuk2007/finsim/pull/445), [product vision #446](https://github.com/mhnuk2007/finsim/pull/446), [domain model #447](https://github.com/mhnuk2007/finsim/pull/447), [sandbox architecture #448](https://github.com/mhnuk2007/finsim/pull/448).
- Requirements and design — [M3 SRS #451](https://github.com/mhnuk2007/finsim/pull/451), [M3 SDD #452](https://github.com/mhnuk2007/finsim/pull/452).
- Verification and rollout — [financial correctness matrix #455](https://github.com/mhnuk2007/finsim/pull/455), [transition plan #456](https://github.com/mhnuk2007/finsim/pull/456), [test strategy #457](https://github.com/mhnuk2007/finsim/pull/457), [traceability #458](https://github.com/mhnuk2007/finsim/pull/458).
