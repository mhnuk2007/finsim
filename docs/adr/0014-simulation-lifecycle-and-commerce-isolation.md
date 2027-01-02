# ADR 0014: Simulation lifecycle and commerce isolation

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-04 at 18:23:19 UTC, seven full days after [PR #467](https://github.com/mhnuk2007/finsim/pull/467) opened on 2026-12-28 at 18:23:19 UTC.
- **Target:** M3B–M3E, subject to [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A merchant ships an order after a USD 50 collection. An operator restores a platform snapshot taken before checkout. The buyer bank may still show the debit, the merchant database still records payment and the shipment may already be in transit. If the store retries against the new run, the same order could be collected twice.

The platform controls only part of this experiment. A successful local restore says nothing about an independent bank, a store database or a request still in transit. The application sandbox needs a precise answer to two questions. Which environment may execute this work? What evidence survives when that environment changes?

### Baseline and scope

At [c19989e](https://github.com/mhnuk2007/finsim/tree/c19989e0f80db37c06e98d7987d7b00486335713), the [simulation coordinator](../../finsim-sim/src/main/java/io/github/mhnuk2007/finsim/sim/SimulationCoordinator.java) manages shared work permits, exclusive lifecycle changes and bounded draining. [SimulationRunContext](../../finsim-api/src/main/java/io/github/mhnuk2007/finsim/simulation/SimulationRunContext.java) binds the run to a thread. [SimulationLifecycleService](../../finsim-api/src/main/java/io/github/mhnuk2007/finsim/simulation/SimulationLifecycleService.java) coordinates PostgreSQL and in-memory state.

[ADR 0005](0005-simulation-snapshot-reset-restore.md) and the [lifecycle guide](../architecture/simulation-lifecycle.md) establish fresh runs on startup, reset and restore, append-only history, boot-scoped clock snapshots and recovery after failed activation. The existing registry configuration and external institutions remain outside the rewind boundary. On the original `c19989e` review baseline, reset and restore database callbacks could persist `ACTIVE` before in-memory activation finished. [Issue #360](https://github.com/mhnuk2007/finsim/issues/360) has since been resolved by [PR #473](https://github.com/mhnuk2007/finsim/pull/473) ([`65de7e0`](https://github.com/mhnuk2007/finsim/commit/65de7e06f3e861d087a16cef4fb45a255f22f59e), Flyway `V16__interrupted_simulation_runs.sql`), which commits `RESTORE_PENDING` through participant activation, keeps the exclusive drain through finalization, records `source_run_id`, and archives interrupted transitions in `simulation_interrupted_runs`. The additional M3 commerce-isolation guarantees in this ADR (fixture states, generation fencing, external isolation proof, and attached-fixture restrictions) remain outstanding prerequisites.

This proposal adds commerce fixture states, generation checks and admission rules. It changes no running endpoint, participant contract, financial state machine or public simulation state enum. Any new wire behavior requires its own contract changes, tests and documentation before enablement.

### Decisions and proposals to reconcile before acceptance

Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for uncertain outcomes, [ADR 0004](0004-card-authorization-lifecycle.md) for authorization and capture, ADR 0005 for lifecycle and [ADR 0006](0006-ledger-read-api.md) for inspection. Preserve the [locked rules](../roadmap.md) on synthetic data, determinism, idempotency, uncertainty, balanced journals, conservation, finality and independent ownership.

| Related proposal | Responsibility here |
|---|---|
| [ADR 0010](https://github.com/mhnuk2007/finsim/pull/459) | Keep durable bindings and recover only in the original context |
| [ADR 0011](https://github.com/mhnuk2007/finsim/pull/460) | Preserve order uniqueness, attempt eligibility, cancellation and collection authority |
| [ADR 0012](https://github.com/mhnuk2007/finsim/pull/461) | Preserve module ownership, short transactions, dispatch checks and repair |
| [ADR 0013](https://github.com/mhnuk2007/finsim/pull/464) | Bind streams, inboxes and shipment decisions to their fixture |
| [Glossary #445](https://github.com/mhnuk2007/finsim/pull/445), [vision #446](https://github.com/mhnuk2007/finsim/pull/446), [domain model #447](https://github.com/mhnuk2007/finsim/pull/447), [architecture #448](https://github.com/mhnuk2007/finsim/pull/448) | Synthetic experiments, ownership and independent applications |
| [SRS #451](https://github.com/mhnuk2007/finsim/pull/451), [SDD #452](https://github.com/mhnuk2007/finsim/pull/452) | FR-22–24, original-run recovery, parallel isolation and replay |
| [Matrix #455](https://github.com/mhnuk2007/finsim/pull/455), [transition #456](https://github.com/mhnuk2007/finsim/pull/456) | Financial checks, compatibility, rollout and rollback |
| [Strategy #457](https://github.com/mhnuk2007/finsim/pull/457), [traceability #458](https://github.com/mhnuk2007/finsim/pull/458), [evidence #465](https://github.com/mhnuk2007/finsim/pull/465) | Execution topology, independent observations and release evidence |
| [Competitive review #466](https://github.com/mhnuk2007/finsim/pull/466) | Advisory research on recovery, replay and independent progress |

## Decision

Use isolated disposable commerce fixtures throughout M3. Pin every operation to its original environment, fence stale work and retain financial evidence. Refuse platform snapshot, reset and restore while a commerce fixture is attached, even when it appears idle. Provision a fresh fixture for replay. Defer coordinated recovery across independently persistent systems.

### 1. Establish lifecycle safety invariants

| ID | Invariant |
|---|---|
| LI-01 | An admitted operation belongs to one immutable original execution context. |
| LI-02 | A lifecycle change cannot authorize a second execution of an existing operation. |
| LI-03 | Preserve uncertain financial outcomes and their protected obligations across interruption. |
| LI-04 | Stale work cannot mutate a replacement fixture. |
| LI-05 | A generation change cannot expand business uniqueness. |
| LI-06 | A platform snapshot cannot establish external state. |
| LI-07 | Suspend financial dispatch during unsafe lifecycle states. |
| LI-08 | Successful restoration requires complete activation of all supported participants. |
| LI-09 | Historical financial records and recovery evidence remain inspectable under controlled access. |
| LI-10 | Independent fixtures cannot share mutable financial or execution state. |
| LI-11 | Virtual time cannot change operational ownership or credential validity. |
| LI-12 | Replay and original-operation recovery require separate evidence. |
| LI-13 | Lifecycle failure cannot establish rejection, cancellation or successful compensation. |
| LI-14 | Missing required lifecycle or participant evidence blocks unsafe execution. |

### 2. Separate business identity, lifecycle context and ownership

| Identifier | Meaning and lifetime |
|---|---|
| `environmentId` | Trusted isolation boundary assigned by provisioning |
| `fixtureId` | One installation of a specific experiment |
| `simulationRunId` | Financial run created by startup, reset or restore |
| `generation` | Durable, monotonic lifecycle fence within an environment |
| `bootId` | One platform process boot and its compatible in-memory clock images |
| `merchantId`, `applicationId` | Authorized merchant and consuming application respectively |
| `operationId` | Original durable financial operation, stable through recovery |
| `leaseEpoch` | Ownership fence advanced on takeover |
| `transitionId` | Unique identity for one lifecycle transition and its outcome |

Preserve ADR 0010 scope `S = (environmentId, merchantId, originalSimulationRunId)`. Bind execution to `(environmentId, fixtureId, simulationRunId, generation)`. Workers also carry the operation identity and relevant ownership epoch. The aggregate version controls concurrent writes separately.

A replacement run receives a fresh generation. Reserve a candidate durably when committing the transition, publish it only on activation and never recycle a committed candidate. A rejected request, snapshot capture, worker takeover or merchant restart leaves the active generation unchanged. Prevent counter regression across recovery. If continuity cannot be established after backup restoration, isolate the old resources and allocate a fresh environment identity.

Keep order, idempotency, attempt and collection constraints in their defined business scopes. Adding a generation, boot or worker epoch to evade a uniqueness constraint is forbidden. A new fixture cannot inherit an unresolved order by changing its scope.

### 3. Provision an isolated commerce fixture

```mermaid
flowchart TB
    Driver["Scenario driver"] --> Platform
    Client["Merchant client"] --> Store
    subgraph Fixture["One synthetic experiment"]
        Store["Merchant application"] --> MerchantDB[("Merchant database")]
        Store --> Platform["FinSim platform"]
        Store --> Shipping["Shipping simulator"]
        Platform --> PlatformDB[("FinSim PostgreSQL")]
        Platform --> Buyer["Buyer institution"]
        Platform --> Seller["Merchant institution"]
    end
    MerchantDB -.-> Evidence["Independent observations"]
    PlatformDB -.-> Evidence
    Buyer -.-> Evidence
    Seller -.-> Evidence
    Shipping -.-> Evidence
```

Freeze a trusted fixture manifest before dispatch. Identify the environment, fixture, run, generation, owner, builds, configuration, scenario and rule revisions, seed, clocks, expected opening positions and evidence definition. Record permitted destinations, participant capabilities and versions, application identity, credential scope, process groups, persistence groups and isolation mechanisms. Classify each role as implemented, simulated, scripted or observed and record which components actually participated.

Exclude secrets. Verify the declared resources and capabilities before readiness. A controlled stub can satisfy only a test whose frozen definition permits it. Use the independent Spring Boot store and its own database for store guarantees. Record the Python HTTP client's actual responsibilities separately.

### 4. Declare the lifecycle profile

| Capability | Platform-only | Isolated commerce in M3 | Future coordinated commerce |
|---|---|---|---|
| Existing simulation controls | Existing restrictions | Scoped operator access | To be decided |
| Merchant commands | Disabled | Authorized active fixture | To be decided |
| Platform snapshot, reset or restore | Existing behavior | Block while attached | Requires checkpoint protocol |
| Fresh provisioning | Supported | Preferred replacement | To be decided |
| End-to-end replay | Outside platform-only scope | Fresh isolated resources | To be decided |
| Cross-system restoration | Unsupported | Unsupported | Deferred |

A fixture is attached from the durable reservation of its resources until verified detachment. Provisioning, draining and quarantine all count. Persist the association before issuing usable access. Serialize attachment and detachment with lifecycle changes. Check this association at the common lifecycle boundary, including legacy controls, scripts and internal callers. Disabling a feature flag, restarting or removing a bean cannot clear it.

Use one authoritative platform instance per fixture in M3. PostgreSQL advisory transaction locks serialize database steps. They do not coordinate independent stores, other JVMs' in-memory permits or delayed network traffic. Reject concurrent platform ownership unless a separately verified protocol supports it.

### 5. Separate fixture state from simulation state

Keep `ACTIVE`, `RESTORE_PENDING` and `FAILED_RESTORE` as simulation states. Draining is an internal simulation admission phase. Track the following durable commerce fixture states separately.

```mermaid
stateDiagram-v2
    [*] --> PROVISIONING
    PROVISIONING --> READY: Isolation verified
    PROVISIONING --> QUARANTINED: Validation fails
    READY --> ACTIVE: Enable admission
    READY --> QUARANTINED: Context invalid
    ACTIVE --> DRAINING: Request retirement
    DRAINING --> ACTIVE: Safe abort
    DRAINING --> RETIRED: Closure and isolation verified
    DRAINING --> QUARANTINED: Unsafe to resume
    ACTIVE --> QUARANTINED: Authority lost
    QUARANTINED --> RETIRED: Preserve evidence and isolate
    RETIRED --> [*]
```

Provisioning validates configuration. Ready permits setup and inspection. Only an active fixture on an active simulation may admit normal commands. Draining allows bounded completion under existing permits, with no new dispatch. Quarantine permits restricted investigation. Retirement permits historical inspection.

An ordinary rejected lifecycle operation need not retire the fixture. Reopen a safe unchanged source for recovery. Quarantine when authority is lost or safety cannot be established. Retiring unresolved work requires independently verified containment of external effects and durable retention of the unresolved case. Retirement never settles it.

### 6. Require trusted admission at every effect boundary

Authenticate and authorize before exposing lifecycle information. Bind merchant commands to the original fixture through a trusted credential or an authenticated, server-validated context binding supplied with the request. Refuse a stale or missing binding even if the order reference exists in today's fixture. A caller-supplied run ID alone grants no authority.

Cover intent creation, confirmation, cancellation, authorization, capture, refunds, dispute adjustments, recovery, repair, outbox delivery, inbox decisions and fulfilment. Preserve ADR 0013's atomic event append within the owning transaction. Each external application enforces its own local gate. No JVM permit can govern another process.

```mermaid
flowchart TD
    Request["Command or work ticket"] --> Auth{"Authorized?"}
    Auth -->|No| Reject["Reject access"]
    Auth -->|Yes| Permit{"Admission open?"}
    Permit -->|No| Stop["Suspend or reject"]
    Permit -->|Yes| Check["Acquire permit and verify context"]
    Check --> Valid{"Binding and ownership valid?"}
    Valid -->|No| Stale["Release and reject stale work"]
    Valid -->|Yes| Dispatch["Check authority before dispatch"]
    Dispatch --> Commit{"Completion fence valid?"}
    Commit -->|Yes| Apply["Commit permitted facts"]
    Commit -->|No| Abort["Roll back local completion"]
```

Revalidate after acquiring authority, before sending an effect and at local commit. If a previously authorized request has already left the process, apply §14. Preserve authorized, run-scoped historical reads without granting mutation rights.

### 7. Preserve Spring Modulith boundaries

```mermaid
flowchart TB
    Web["Commerce HTTP adapter"] --> Commerce["Commerce application service"]
    Worker["Recovery scheduler"] --> Commerce
    Commerce --> Simulation["Published simulation API"]
    Commerce --> Engine["Published engine APIs"]
    Simulation --> Coordinator["Lifecycle coordinator"]
    Coordinator --> Port["Lifecycle inspection port"]
    Adapter["Commerce guard adapter"] -.->|implements| Port
    Adapter --> Reader["Commerce-owned local inspection"]
```

Simulation owns admission and lifecycle changes. Commerce owns its records and eligibility. The independent store owns orders, inbox and shipment decisions. Place the port in a permitted public boundary and inject the adapter at application composition. Keep inspection independent of the service that acquires permits. Avoid a Spring bean cycle as well as a reverse simulation dependency on commerce.

Under exclusion, inspect local durable facts and previously established external isolation evidence. Never call an external system while holding database locks or recursively acquire the permit being drained. No module reads another module's repository. Missing required inspection fails closed, including after restart with a persisted attachment.

Keep `finsim-sim` independent of Spring and JPA. Keep Spring Boot transactions in `finsim-api`. Require `ModularityTests` and `ArchitectureRulesTests`.

### 8. Extend thread-scoped permits

Illustrative Java 21 types follow. Keep construction behind trusted adapters. A value object identifies the expected context and cannot by itself authorize execution.

```java
public record ExecutionContext(
        String environmentId,
        String fixtureId,
        String simulationRunId,
        long generation
) {
    public ExecutionContext {
        if (environmentId == null || environmentId.isBlank()
                || fixtureId == null || fixtureId.isBlank()
                || simulationRunId == null || simulationRunId.isBlank()
                || generation < 1) {
            throw new IllegalArgumentException("Invalid execution context");
        }
    }
}
```

```java
public interface CommerceAdmission {
    enum WorkPurpose {
        COMMAND, FINANCIAL_DISPATCH, RECOVERY, EVENT_DELIVERY, REPAIR
    }

    WorkPermit acquire(ExecutionContext expected, WorkPurpose purpose);

    interface WorkPermit extends AutoCloseable {
        ExecutionContext context();

        @Override
        void close();
    }
}
```

```java
public void execute(WorkTicket ticket) {
    try (var permit = admission.acquire(
            ticket.context(), CommerceAdmission.WorkPurpose.RECOVERY)) {
        var plan = dispatch.prepare(ticket, permit.context());
        var result = engine.recover(plan);
        completion.apply(ticket, permit.context(), result);
    }
}
```

Follow ADR 0012. TX-A commits admission and durable work. TX-B claims work only. Dispatch preparation verifies current authority in a short transaction. Invoke the engine outside commerce transactions. TX-C conditionally commits the result and related facts. Use separate transactional collaborators. Classify failures after rollback and permit release.

Every worker acquires its own permit before taking transactional locks. Never serialize permits, transfer them across threads or treat `executeWithRunId` as admission. Restore the previous thread context on every exit, including nested denial and exceptions.

### 9. Drain work under lifecycle exclusion

For snapshot, reset, restore or fixture retirement, authorize the operator and capture the expected source. Serialize lifecycle requests. Close affected admission, pause relevant scheduling and simulated callbacks, then drain existing permits within `finsim.simulation.quiesce-timeout` using operational time. Acquire exclusive authority before inspecting blockers. Preserve lifecycle-before-clock lock order and ADR 0012's transactional lock order.

```mermaid
sequenceDiagram
    participant O as Operator
    participant L as Lifecycle
    participant W as Worker
    participant G as Guard
    participant D as PostgreSQL
    O->>L: Request lifecycle change
    L->>L: Close new admission
    L->>W: Drain in-flight work
    W-->>L: Release permit
    L->>L: Acquire exclusive authority
    L->>G: Recheck source and attachment
    G->>D: Inspect durable blockers
    D-->>G: Evidence
    G-->>L: Eligibility
    alt Unsafe change
        L->>L: Reopen safe source or quarantine
        L-->>O: Refuse change
    else Permitted replacement
        L->>D: Commit pending transition
        L->>L: Activate supported components
        L->>D: Confirm active context
        L-->>O: Report success
    end
```

Revalidate source identity, generation, attachment and external proof under exclusion. Freeze new attachment until the operation exits. Reject any unsupported change even if the inspection returns no blockers. A timeout before durable change preserves the original context. Resume paused work only if that source is still safe.

Wait for in-flight permits, never for all unresolved financial obligations to finish under closed admission. Reject the change and allow original-context recovery where safe. Do not hold exclusive coordination throughout ordinary financial recovery.

### 10. Handle nested permit denial without deadlock

```mermaid
sequenceDiagram
    participant A as Worker A
    participant L as Lifecycle
    participant E as Engine
    participant B as Worker B
    A->>L: Acquire outer permit
    L-->>A: Granted
    A->>A: Commit dispatch preparation
    L->>L: Start draining
    A->>E: Invoke original operation
    E->>L: Request nested permit
    L-->>E: SIMULATION_BUSY
    E-->>A: Admission refused
    A->>L: Release outer permit immediately
    L->>L: Reject unsafe change and reopen source
    B->>L: Obtain original context after takeover
    B->>E: Observe original binding
```

Do not spin or wait for lifecycle completion under the outer permit. Preserve dispatch preparation. A denied nested call cannot disprove an earlier effect. After a safe abort, a valid replacement worker observes the original binding before considering execution.

Apply ADR 0010 lookup semantics. Inspect `Found`, retry observation within bounds for `Unavailable` and block on `Conflict`. `NotFound` alone cannot prove absence. Automatic execution after interrupted dispatch requires all four safeguards:

1. Original run, generation, provider, target, key and payload remain valid.
2. The owning engine atomically recognizes or claims the same execution identity before any effect, including a delayed earlier request.
3. Stable downstream leg identities and participant deduplication cover the full retry interval.
4. No unresolved effect is bypassed.

Otherwise preserve the binding and block. Lease loss cannot reopen a capture decision to cancellation. Verify ADR 0012 CM-030 and CM-041.

### 11. Inspect durable blockers

| Observation | Obligation |
|---|---|
| Active attempt, pending capture, cancellation or uncertain authorization | Preserve the original attempt, capture authority and reservation |
| Unknown transfer or unconfirmed reversal | Retain the original resolution path and leg identity |
| Refund, disputed capacity or outstanding adjustment | Preserve amount, capacity and effect binding |
| Committed dispatch preparation or active recovery owner | Drain or fence the owner and establish which effects occurred |
| Uncommitted event transition | Allow atomic completion or rollback |
| Pending inbox work or a payment awaiting acknowledgement | Preserve consumer recovery obligations |
| Pending or uncertain shipment | Establish cancellation eligibility or inspect the original shipping reference |
| Delayed external request | Require destination and storage isolation |
| Unavailable external inspection | Record missing evidence and refuse unsafe progress |
| Attached fixture, including an idle one | Reject unsupported platform snapshot, reset or restore |

Inspect durable records beyond queue contents, including blocked work, obligations awaiting observation and committed effects awaiting store action. Obtain any external retirement proof before taking transactional locks. It must identify the source, prevent new external admission and stay valid through detachment. Reject stale proof. A failed guard cannot silently mean zero blockers.

### 12. Persist pending activation until completion

Track a durable transition identity, environment, source and target run IDs and generations, initiating boot, operation, phase, operational timestamps and sanitized failure reason. Preserve source history. Use the existing PostgreSQL lifecycle advisory lock for each serialized database step and condition every step on the expected transition and owner. A transaction-scoped lock ends at commit. Keep local admission closed across steps and prevent another transition from bypassing a pending one.

```mermaid
stateDiagram-v2
    [*] --> ACTIVE
    ACTIVE --> PREPARING: Exclusive replacement
    PREPARING --> ACTIVE: Proven precommit abort (from ACTIVE)
    PREPARING --> FAILED_RESTORE: Proven precommit abort (from FAILED_RESTORE)
    PREPARING --> RESTORE_PENDING: Database commit
    RESTORE_PENDING --> ACTIVATING: Activate prepared state
    ACTIVATING --> ACTIVE: Final durable confirmation
    RESTORE_PENDING --> FAILED_RESTORE: Failure
    ACTIVATING --> FAILED_RESTORE: Failure
    FAILED_RESTORE --> PREPARING: Authorized safe reset
```

`PREPARING` and `ACTIVATING` describe internal phases. A failed reset from `FAILED_RESTORE` must stay closed. Only an unchanged, previously active safe source may reopen on precommit abort.

1. **Prepare.** Validate source ownership, eligibility, checksum, participant versions, boot and in-memory clock image as applicable. Prepare supported participants without changing live state.
2. **Commit pending state.** In one transaction revalidate the source, create the target run, reserve its generation, record the transition and pending pointer, write balanced opening entries and restore supported persistent state. Persist `RESTORE_PENDING`. Do not expose the target as active to normal readers or workers.
3. **Activate.** Under exclusion complete the prepared in-memory participant changes. A process-local callback cannot commit an external bank or store.
4. **Confirm.** Conditionally persist `ACTIVE` for the exact transition, boot, target and generation after activation. Publish the matching in-memory context before releasing admission. Report success only when both agree.

| Interruption | Required response |
|---|---|
| Proven abort before commit | Abort preparations and preserve source state |
| Database commit acknowledgement lost | Keep admission closed and read authoritative state by transition identity before deciding anything |
| After commit or during activation | Enter failed recovery and preserve pending or failed durable evidence |
| After activation but before durable confirmation | Keep admission closed. Verify the exact transition or fail closed |
| Final commit confirmed but local activation view disagrees | Do not serve the target. Require reconciliation or startup recovery |
| Failure marker write also fails | Keep local dispatch disabled. Treat durable pending state as unsafe. Retain diagnostics |
| Process exits in any window | Follow ADR 0005 startup and §16 quarantine, including a previous durable `ACTIVE` |

Never repeat an uncertain transition blindly. A best-effort failure marker cannot be the only safeguard. [PR #473](https://github.com/mhnuk2007/finsim/pull/473) (`V16`) implements the serialized option for the existing simulation lifecycle: the coordinator holds the exclusive drain through activation and finalization so recovery reset B receives `SIMULATION_BUSY` while transition A is paused before its failure-marker write, and retains A's failure against its original target. Retain the regression test requirement for both designs: pause transition A before its failure-marker write and attempt recovery reset B; if B can complete, resume A and verify its stale write cannot alter B's active state, generation or transition identity; if recovery is serialized, prove B stays blocked until A releases that boundary. Either way, retain A's failure against its original target. For supported startup initialization, keep readiness closed until the fresh baseline is complete. Fail startup on baseline failure. `#360` is resolved without extending snapshot scope; preserve its regression suite alongside the remaining M3 commerce-isolation gates.

### 13. Fence durable work and completion

Retain the original context on every work record. Verify the operation, owner epoch, expected state and aggregate version in addition to current lifecycle authority. An illustrative PostgreSQL work-row check follows.

```sql
UPDATE commerce_work AS w
SET state = :next_state, version = w.version + 1
WHERE w.work_id = :work_id
  AND w.environment_id = :environment_id
  AND w.fixture_id = :fixture_id
  AND w.simulation_run_id = :run_id
  AND w.generation = :generation
  AND w.operation_id = :operation_id
  AND w.lease_epoch = :lease_epoch
  AND w.version = :expected_work_version
  AND w.state = :expected_state
  AND EXISTS (
      SELECT 1 FROM commerce_fixture AS f
      WHERE f.fixture_id = w.fixture_id
        AND f.environment_id = w.environment_id
        AND f.simulation_run_id = w.simulation_run_id
        AND f.generation = w.generation
        AND f.state = 'ACTIVE'
  );
```

This sketch assumes a valid permit, an active simulation, valid current ownership and fixture transition serialization. An `EXISTS` read alone cannot prevent a concurrent lifecycle write. Serialize the authority check and commit against retirement or generation change. Validate the separate aggregate version in TX-C. If any required conditional update affects other than one row, roll back the entire completion, including collection, event and successor work.

While closing admission, allow existing eligible local completions to finish before changing durable fixture authority or fence them and recover later. Never grant new dispatch because a local write failed. An external effect can survive rollback.

### 14. Isolate external effects at their destination

```mermaid
sequenceDiagram
    participant A as Fixture A
    participant N as Network
    participant B as Bank A
    participant X as Fixture B
    A->>N: Send original debit
    A->>A: Quarantine or retire
    X->>X: Provision isolated resources
    N->>B: Deliver delayed debit
    B-->>A: Original outcome
    Note over B,X: Separate destinations and financial state
```

A local generation cannot recall a packet. Require independent instances and storage per fixture by default. Alternatives require proven participant namespace enforcement and stale-context refusal, or an equivalent separately verified coordination protocol. Apply the same reasoning to stores, event consumers and shippers.

Bind the original provider, destination, storage identity, application namespace and credentials to trusted provisioning. Do not reuse a hostname, port, volume, queue or credential in a way that routes delayed work into the successor. Credential revocation alone cannot cancel a transmitted effect. If delayed work cannot be contained, keep the source quarantined and refuse unsafe resource reuse.

### 15. Distinguish restart, takeover, reset, restore and replay

| Operation | Context | Claim permitted with evidence |
|---|---|---|
| Store process restart with retained database | Original platform, store and run intact | Merchant recovery |
| Recovery process termination and replacement | Original run, generation, operation and stores intact | Original-operation process recovery |
| Lease takeover within a live process | Same context, different epoch | Ownership recovery |
| Current platform JVM restart | Fresh baseline | Prior-run isolation and quarantine |
| Platform reset | New run and generation | Fresh simulation with preserved history |
| Supported platform restore | New run and generation, compatible boot | Reconstruction of supported state |
| New commerce fixture | Independent execution identities | Fresh experiment |
| Recorded replay | Fresh resources, mapped causal identities | Reproducibility |

An in-process worker cannot demonstrate same-run platform recovery by killing the platform JVM under current startup behavior. Before 3C automatic capture, exercise a genuinely terminable recovery process with the original controlling run and required stores intact. A separately supervised test worker using an approved execution boundary is one option. Declare which process was interrupted and limit the claim accordingly.

No additional production service is mandated. If the topology cannot establish continuity, quarantine and report the blocked path. It cannot close the positive process-recovery requirement.

### 16. Quarantine superseded work on startup

```mermaid
flowchart TD
    Boot["Startup under lifecycle authority"] --> Inspect["Inspect prior transitions and attachments"]
    Inspect --> Prior{"Earlier commerce context?"}
    Prior -->|Yes| Preserve["Fence and preserve original work"]
    Prior -->|No| Baseline["Initialize fresh baseline"]
    Preserve --> Baseline
    Baseline --> Healthy{"Baseline complete?"}
    Healthy -->|No| Stop["Fail startup"]
    Healthy -->|Yes| Safe{"New fixture verified?"}
    Safe -->|No| Disabled["Keep commerce closed"]
    Safe -->|Yes| Admit["Admit new fixture only"]
```

Before any scheduler, consumer or recovery scanner starts, inspect prior associations and prevent old authority from attaching to the fresh baseline. Fence previous owners and deliveries, preserve unfinished transitions and keep old work discoverable under its original context. Scope all discovery queries, including repair scans. Prevent legacy mutation routes from reaching unisolated external destinations. If isolation cannot be established, keep affected execution closed.

Quarantine restricts execution. Retain confirmed outcomes, uncertainty, blocked recovery reasons and unavailable evidence as distinct facts. Never synthesize rejection, cancellation, refund, reservation release or shipment success.

### 17. Bind delivery, cursors and fulfilment to the fixture

Bind the authorized application, merchant, environment, fixture, original run, generation, stream and position. Validate at receipt, processing and commit. Preserve ADR 0013's committed stream order, atomic receipt and checkpoint transaction, and separate discovery of unfinished receipts even without redelivery.

| Observation | Required behavior |
|---|---|
| Foreign application or merchant | Reject under authorization policy before disclosing context |
| Authorized obsolete generation | Return `409 STALE_GENERATION` |
| Expired cursor in the authorized original stream | Return `410 CURSOR_EXPIRED` |
| Earlier delivery | Quarantine without advancing the replacement checkpoint |
| Matching duplicate | Deduplicate by original receipt identity |
| Contradictory receipt | Block and investigate |
| Pending receipt on valid store restart | Resume original processing |
| Draining, pending or failed restore | Suspend new unsafe processing and effects |

For expiry only, obtain a fresh high-water mark, scan stable inventory pages, reconcile open orders and consume events after the mark. Never resynchronize an obsolete cursor into a new generation. Stop checkpoint advancement if identity or page boundaries cannot be trusted. Apply context checks to attempt history, statements and dispute cursors too.

Preserve ADR 0013 Option A. Serialize known adverse evidence, including pending receipts, with the local order decision. Defer on ambiguous freshness. Bind one fulfilment decision and shipping job at local commit. Cancel queued work when still safe. Inspect the original reference for uncertain dispatch and record an exception for an already dispatched shipment. Do not promise exactly-once external shipment.

### 18. Keep financial and operational clocks independent

| Virtual financial time | Operational time |
|---|---|
| Authorization expiry and payment deadlines | Ownership leases and lifecycle drain budgets |
| Dispute response deadlines | Credential and authentication freshness |
| Simulated events and deterministic faults | HTTP timeouts, supervision and operational retry scheduling |

Use monotonic elapsed time for local timeout budgets and the approved operational time source for persisted leases and credentials. Advancing simulated time cannot steal ownership or expire credentials. A virtual pause cannot prevent eligible observation, takeover, diagnostics or resolution. Respect financial deadlines without releasing protected reservations while capture remains uncertain. A pause in financial time does not override closed lifecycle admission.

### 19. Replay only on fresh fixtures

Record sanitized fixture and rule versions, opening positions, seed, clock changes, ordered commands, causal links, injected faults, observed participant outcomes, event relationships, expected evidence and the execution procedure. Validate compatibility before dispatch. Strip live destinations and credentials.

```mermaid
flowchart TB
    Recording["Sanitized recording"] --> Validate["Check versions and isolation"]
    Validate --> A["Fresh fixture A"]
    Validate --> B["Fresh fixture B"]
    Validate --> C["Fresh fixture C"]
    A --> Compare["Compare independent evidence"]
    B --> Compare
    C --> Compare
    Compare --> Equal{"Equivalent to expectations?"}
    Equal -->|Yes| Match["Reproducibility demonstrated"]
    Equal -->|No| Difference["Report first divergence"]
```

Execute each required scenario three times on fresh platform, participant and store fixtures. Compare each with frozen expectations and with its peers. Normalize generated IDs only through a mapping that preserves relationships. Compare exact amounts, currencies, signed deltas, applied effects, journals, outcomes, reservations, return capacity, adjustments, event causality, dispute decisions and fulfilment counts.

Report the first disagreement and retain diagnostics. Replay cannot dispatch into its source environment. A recorded termination remains replay evidence. A later ADR owns recording format compatibility.

### 20. Require independent lifecycle and financial evidence

Use [financial evidence v1](https://github.com/mhnuk2007/finsim/pull/465) for applicable checks. Freeze the definition, candidate, fixture, objective, topology, interruption, recovery profile and expected effects before dispatch. Use one report per case branch, client, topology and attempt. Keep the driver separate from observers. Bind supplemental lifecycle artifacts through resolvable proof references without inventing schema fields.

| Experiment | Minimum independent proof |
|---|---|
| Same-run process restart | Witnessed commit, supervisor-confirmed exit and new incarnation, unchanged run, generation, stores and operation, no destructive reset |
| Platform restart | Fresh baseline, historical continuity and prior-work quarantine |
| Reset or restore | New identity, preserved source, supported state and completed activation |
| Failed activation | Closed financial admission even if the failure marker cannot be persisted |
| Replay | Fresh resources, mapped relationships and normalized comparisons |
| Parallel isolation | Separate mutable state, clocks, faults, streams and effects |
| Stale work | No replacement-fixture effect, even under a different key |
| Progress or contention | Independent barrier observations, participant effects and journal deltas |

Separate `PROCESS_TERMINATION` from `SIMULATED_FAILURE` and `ORIGINAL_OPERATION` from `ISOLATED_REPLAY` or `RECORDED_REPLAY`. Do not encode an intentional fresh boot as successful original-operation recovery. Where v1 cannot express a lifecycle claim, retain a separate linked lifecycle test result and scope the v1 report to supported assertions.

At the restart barrier require one independently evaluated `recordPresent` FLAG per protected record. Summarize only confirmed retained records. Preserve partial evidence and explain missing restart summaries. Confirmed required-record loss is `FAIL`. An unavailable mandatory observation yields `INCOMPLETE` unless a contradiction already requires failure. Only `PASS` closes the corresponding gate. Definitions remain `UNRUN` until executed. Illustrations cannot close a requirement.

## API and operator behavior

Preserve existing access rules and the simulation control guard `finsim.simulation.control-enabled`. Separate operator authorization from merchant credentials. Keep controls inaccessible to merchants, including through alternate routes. A fixture ID, cursor or generation is never a credential.

| HTTP | Classification | Scope |
|---|---|---|
| 409 | `SIMULATION_BUSY` | Existing temporary admission conflict |
| 422 | `SNAPSHOT_INCOMPATIBLE` | Existing incompatible participant, boot or missing clock image |
| 422 | `SNAPSHOT_INTEGRITY_FAILED` | Existing integrity failure |
| 500 | `SIMULATION_RESTORE_FAILED` | Existing failed activation |
| 409 | `STALE_GENERATION` | ADR 0013 proposal for obsolete authorized context |
| 410 | `CURSOR_EXPIRED` | ADR 0013 proposal for expiry in a valid stream |
| 409 | `COMMERCE_LIFECYCLE_BLOCKED` | Proposed refusal of unsupported attached-fixture control |
| 409 | `FIXTURE_QUARANTINED` | Proposed suspension of execution authority |
| 409 | `RECOVERY_CONTEXT_UNAVAILABLE` | Proposed inability to establish original recovery authority |
| 503 | `FIXTURE_NOT_READY` | Proposed missing provisioning dependency or capability |

Apply authorization before revealing scope. Return the existing failed-restore classification for affected mutations during failed activation, preserving the supported operator recovery path. An ordinary admission conflict can justify a later eligibility check. It never authorizes automatic financial retransmission.

Illustrative operator diagnostic fields follow. Use the adopted error envelope and update OpenAPI, error contracts, clients and documentation before exposing any additions.

```json
{
  "code": "COMMERCE_LIFECYCLE_BLOCKED",
  "message": "Reset is unavailable for an attached commerce fixture.",
  "retryable": false,
  "details": {
    "operation": "RESET",
    "fixtureState": "ACTIVE",
    "requiredAction": "PROVISION_FRESH_FIXTURE"
  }
}
```

## Worked examples

### A. Reset during an unresolved checkout

In `env-01`, `fixture-01`, `run-101`, generation 7, `ORDER-1001` authorizes USD 50. The debit applies and its response disappears. The platform records `UNKNOWN`. Close admission and drain existing permits. Under exclusion, observe the attachment and unresolved attempt. Refuse reset. Reopen the unchanged safe source for recovery. Inspect the original debit. Preserve the order and reservation without authorizing a replacement.

### B. Scenario F with uncertain compensation

Use FC-024 through both reference clients at the applicable integration stage. Participant balances below are independent observations in USD. Reservation evidence comes from the platform.

| Step | Buyer | Merchant | Platform obligation |
|---|---:|---:|---|
| Opening | 100 | 20 | No applied payment |
| Authorization | 100 | 20 | Reserve 50 |
| Debit applied | 50 | 20 | Retain original debit |
| Merchant credit rejected | 50 | 20 | Record definitive rejection |
| Reversal applies, reply lost | 100 | 20 | Preserve original reversal identity |
| Reversal status unavailable | 100 | 20 | Keep `UNKNOWN / REVERSE_DEBIT` and protected hold |
| Recovery process terminates and restarts | 100 | 20 | Establish continuity before observing the original operation |
| Lookup restored, resolve twice | 100 | 20 | Original transfer definitively rejected, reversal applied once |
| Release eligible remainder | 100 | 20 | Verify zero reserved before any eligible fresh attempt |

During uncertainty try both the original confirmation key and a new key for the same order. Neither may cause a replacement collection. Refuse unsafe controls. Verify one applied debit, zero applied merchant credits, one reversal, no successful capture journal, no collection, no paid event, no fulfilment decision and no shipping job. Verify zero net movement on both sides and links to any later attempt. Opening balances alone cannot establish these counts.

Separately terminate the platform. The fresh-run expectation is prior-work quarantine. That experiment cannot substitute for same-run recovery.

### C. Delayed paid event after replacement

Fixture A in `env-a/run-101` at generation 7 commits a paid event for `ORDER-1001`. Retire A with proven isolation. Fixture B in `env-b/run-202` at generation 1 uses the same reference for an unconfirmed order. Present A's delayed delivery to B. Quarantine the old receipt without advancing B's cursor or creating a shipment. Retain A's evidence. Comparing generation numbers alone across environments would be incorrect.

### D. Failure after the database commit

A compatible platform-only restore commits `RESTORE_PENDING`. In-memory activation fails, then the failure-marker write fails. Keep admission closed despite the second error. Preserve the transition and distinguish observed failure from durable pending state. Never infer success from the target row. Exercise authorized recovery and, separately, a fresh boot.

### E. Ownership transfer during drain

Worker A at epoch 12 commits dispatch preparation for `OP-500`. Nested admission is refused. A releases its outer permit. The unsafe transition aborts and admission reopens on the original context. After lease expiry worker B takes epoch 13 while cancellation arrives. Preserve the original capture decision independently of work ownership. B observes the original operation first. Unavailable evidence keeps it unresolved. Resume A and reject its completion, publication and any new effect. If B establishes completion, commit once.

### F. Two CI jobs reuse a business reference

Jobs A and B independently start at USD 100/20. Both use `ORDER-1001` and `confirm-001` for USD 50. Drop A's acknowledgement. B must complete at 50/70 while A is unresolved. Resolve A and prove one successful original effect per fixture. Inspect both stores and institutions, independent clocks, deterministic random state, faults, event streams, cursors, worker ownership and shipping state. Include stale delivery after an eligible platform-only reset followed by isolated reprovisioning. Never reset an attached fixture to manufacture this test.

### G. Independent progress within one fixture

For FC-025a–c, keep A unresolved while B completes on an independent route or disjoint accounts at the same institution. In the outage variant make credit status unavailable to the engine and retain an independent probe. A can already show 50/70 while the platform retains `UNKNOWN / RETRY_CREDIT`. B must finish at 70/50 before lookup returns. Resolve A once with debit/credit/reversal counts 1/1/0. Do not infer failure or reverse speculatively. These are ordinary transfers without card holds.

For FC-026 start the shared source at USD 70 and recipients at 20 each. Race 50 to A and 30 to B. Allow either complete tuple `(A wins, 20, 70, 20)` or `(B wins, 40, 20, 50)` in winner, source, A, B order. Require one definitive loser with no applied effects, one settlement, no overdraft, no orphan hold, no reversal and stable counts on retry. Preserve the matrix's independent journal and participant checks. These same-run tests cannot prove cross-fixture isolation.

## Persistence, diagnostics and retention

```mermaid
erDiagram
    ENVIRONMENT ||--o{ FIXTURE : provisions
    FIXTURE ||--o{ RUN_BINDING : records
    RUN_BINDING ||--o{ OPERATION : scopes
    OPERATION ||--o{ WORK_ITEM : schedules
    OPERATION ||--o{ FINANCIAL_BINDING : identifies
    OPERATION ||--o{ EVENT : produces
    FIXTURE ||--o{ QUARANTINE_RECORD : retains
    ENVIRONMENT ||--o{ LIFECYCLE_TRANSITION : tracks
```

These are logical associations. Keep existing engine ownership. Retain lifecycle source and target references, immutable financial bindings, idempotency receipts, attempt and collection history, returns and adjustments, work ownership, event and applicable inbox evidence, quarantine reasons and independent observations. Never expire unresolved obligations automatically. Clean up disposable resources only after containment and required evidence retention. Protect deduplication for the full possible retry and delayed-delivery interval.

Use synthetic data and label exposed simulated entities `SYNTHETIC`. Restrict participant destinations. Redact credentials and sensitive configuration from traces and replay exports. Audit operator actions. Keep high-cardinality identifiers in restricted diagnostics and use bounded metric labels.

Measure admission decisions, permit latency, drain timeouts, exclusive hold duration, transition phases, generation conflicts, recovery backlog and age, quarantined work, stale deliveries, provisioning time, resource contention, replay divergence and evidence verdicts. Publish dataset, hardware, PostgreSQL configuration, concurrency, throughput, errors and p50/p95/p99. Agree budgets through NFR-07 without weakening safety.

An authorized operator must be able to trace an order to its intent, attempt, operation, participant leg, journal, event and fulfilment, identify the original context and current owner, explain blocked execution, distinguish unavailable observations and identify safe recovery actions. Keep CLI and Cockpit diagnostics behind reviewed operator interfaces. Any reference UI must meet NFR-10.

## Migration, compatibility and rollback

| Gate | Required work and evidence |
|---|---|
| Platform hardening | `#360` resolved via [#473](https://github.com/mhnuk2007/finsim/pull/473) (`V16`, `65de7e0`). Retain regression tests for activation windows, delayed failure-marker serialization, baseline failure and advisory serialization; snapshot restrictions for attached commerce fixtures and existing controls remain required before durable commerce |
| M3A | Use disposable isolated fixtures, existing APIs and labelled store notification harness. Record real process and storage boundaries. Demonstrate the risks without claiming coordinated restoration |
| Before the first durable M3B command | Establish trusted fixture ownership, generation, lifecycle inspection, admission, immutable context and old-work quarantine. Test legacy control paths and clean installation and upgrade |
| M3B exit before M3C automatic capture | Review lifecycle exclusion and generation fencing. Require the supervised same-run termination proof, combined CM-041 race and labelled Scenario F integration fixture. A safe block cannot pass the positive recovery gate |
| M3C | Verify checkout through both clients, ordered event consumption, inbox recovery, cursor isolation, stale fulfilment refusal, full Scenario F and independent progress |
| M3D | Include refund identity and capacity, partial effects, statements, reconciliation and cursor scope. Refuse previous-run matching |
| M3E | Complete FR-22–24 and T6 with disputes, deadline boundaries, adjustment identity, three fresh executions, deliberate divergence, failed activation, parallel isolation and runbooks |

Preserve supported platform-only transfer, authorization, participant, historical inspection and simulation APIs. Existing participants need no generation capability when independently isolated. Use additive versioned contracts and migrations. Keep one Spring Boot modular monolith and PostgreSQL. No mandatory broker, distributed transaction manager or new production service follows from this ADR.

On rollback close new admission and dispatch, drain or fence owners, preserve all bindings, protected reservations, capacity, events and receipts. Keep a compatible reader and recovery path. Pause an old worker after dispatch preparation, transfer authority to a compatible owner and verify the old worker cannot act on return. A binary that cannot honor the new fences must remain unable to process these records. Quarantine incompatible work and verify invariants before reopening.

For `FAILED_RESTORE` preserve the platform-only operator reset procedure. With commerce associations first suspend effects, quarantine, prove external isolation and complete safe detachment before the supported reset. Provision a fresh fixture if required. If containment cannot be proven, stay blocked. Never restore one database to erase a financial effect. Require an isolated rehearsal or a separately verified consistent recovery point for coordinated database recovery.

## Alternatives considered

| Option | Assessment |
|---|---|
| Unrestricted platform rewind | Independent banks, receipts and shipments can survive |
| Run identity alone | Insufficient protection against stale ownership and reused destinations |
| Add generation to every business key | Could permit duplicate collection |
| Delete commerce state on reset | Destroys the evidence needed to recover |
| Migrate outstanding work to the latest run | Changes execution authority without original financial guarantees |
| Distributed two-phase commit | Independent HTTP applications and shippers cannot be assumed to participate |
| Introduce Kafka or distributed coordination immediately | Neither establishes financial identity or external isolation on its own |
| Coordinated end-to-end snapshots in M3 | Defer until checkpoints, delayed-message fencing and consistent restoration are demonstrated |
| Disposable fixtures with durable fencing | Recommended for M3. Provides explicit boundaries and reproducible parallel experiments at the cost of provisioning |

## Consequences

Developers can rerun a failure without silently reusing financial state. Operators can distinguish an unavailable recovery context from a rejected payment. Existing simulation facilities remain usable outside attached commerce environments.

Fresh provisioning consumes resources. Previous runs may need investigation. More ownership checks, diagnostic evidence and retention controls increase implementation work. Current startup limits positive recovery claims. An idle attached fixture still cannot use platform rewind.

Reconcile the lifecycle guide, sandbox architecture, SRS, SDD, matrix, transition plan, test strategy, traceability and evidence specification before corresponding implementation gates. Update API, CLI, Cockpit, provisioning and quarantine guidance when behavior changes. Future ADRs 0015–0018 are expected to address returns, statements, disputes and replay formats. Leave coordinated checkpoints, resumable platform boots, multi-instance ownership and hosted isolation to separate review. Institutional settlement remains in proposed M6.

## Verification

The following 70 proposed checks supplement existing cases. They are unexecuted obligations. They do not add FC families or prove runtime readiness.

### Identity and admission

| ID | Required observation |
|---|---|
| LC-001 | Admit only a valid trusted fixture context |
| LC-002 | Reject a foreign environment |
| LC-003 | Reject a foreign merchant |
| LC-004 | Reject a stale run |
| LC-005 | Reject a stale generation |
| LC-006 | Reject missing required context |
| LC-007 | A generation change cannot expand order uniqueness |
| LC-008 | Reused worker threads have no residual context |
| LC-009 | A missing required guard prevents commerce startup |
| LC-010 | Configuration changes cannot bypass persisted attachment |

### Lifecycle operations

| ID | Required observation |
|---|---|
| LC-011 | Preserve platform-only snapshot behavior |
| LC-012 | Reset creates a fresh run and preserves source history |
| LC-013 | Compatible restore preserves expected balances, holds and deterministic faults |
| LC-014 | Reject a foreign boot or missing clock image |
| LC-015 | Reject corrupt snapshots |
| LC-016 | Reject snapshot while attached |
| LC-017 | Reject reset while attached |
| LC-018 | Reject restore while attached |
| LC-019 | Reject unsupported operations even when idle |
| LC-020 | Drain timeout preserves the unchanged safe source |
| LC-021 | Serialize competing lifecycle requests and attachment |
| LC-022 | Recheck blockers and external proof under exclusion |

### Activation and failure windows

| ID | Required observation |
|---|---|
| LC-023 | Proven precommit abort preserves source state: from `ACTIVE` it remains `ACTIVE`; from `FAILED_RESTORE` mutations remain blocked, original failure evidence survives and no replacement run becomes active until a subsequent successful reset |
| LC-024 | Persist pending state throughout incomplete activation |
| LC-025 | Kill after database commit and before activation. Observe startup isolation |
| LC-026 | Participant activation failure closes admission |
| LC-027 | Kill after activation before final confirmation. No false success |
| LC-028 | Failure to persist the failure marker cannot reopen dispatch; pausing A before its failure-marker write while attempting recovery reset B either prevents stale A from changing B's active state, generation or transition identity or keeps B blocked until A releases, retaining A's failure against its original target |
| LC-029 | Inspect an uncertain commit before retry, including verifying whether delayed failure marker A targeted an earlier transition than B |
| LC-030 | Pending restoration refuses financial execution |
| LC-031 | Failed restoration refuses financial execution |
| LC-032 | Authorized reset recovery observes external isolation requirements; aborting an authorized reset from `FAILED_RESTORE` before commit keeps admission closed, preserves failure evidence and activates no replacement run until a subsequent successful reset |
| LC-033 | Failed baseline initialization prevents readiness |

### Workers and recovery

| ID | Required observation |
|---|---|
| LC-034 | Nested denial promptly releases the outer permit |
| LC-035 | Committed dispatch preparation survives interruption |
| LC-036 | Reject stale worker completion |
| LC-037 | Reject stale successor work |
| LC-038 | Reject stale event publication |
| LC-039 | Takeover preserves original binding |
| LC-040 | Execute combined CM-041 interruption and cancellation race |
| LC-041 | Prove genuine same-run recovery process termination and restart |
| LC-042 | Quarantine prior work on fresh platform startup |
| LC-043 | Reject silent retargeting of original operations |
| LC-044 | Preserve unresolved work when external evidence is unavailable |
| LC-045 | Virtual expiry cannot release an uncertain capture's protected hold |

### Merchant delivery and external effects

| ID | Required observation |
|---|---|
| LC-046 | Reject previous-generation cursor |
| LC-047 | Distinguish expired cursor from obsolete generation |
| LC-048 | Quarantine prior-run delivery without replacement checkpoint advancement |
| LC-049 | A delayed paid event cannot authorize a replacement shipment |
| LC-050 | Resume a pending receipt after valid store restart without redelivery |
| LC-051 | Inspect an uncertain original shipment reference |
| LC-052 | Contain a delayed participant request after replacement |
| LC-053 | Prevent unverified destination reuse |
| LC-054 | Preserve pending refund and adjustment identity |
| LC-055 | Reject previous-run statement and dispute cursors |

### Replay, isolation and evidence

| ID | Required observation |
|---|---|
| LC-056 | Parallel fixtures reuse business references safely |
| LC-057 | Verify independent clocks, faults and bank state |
| LC-058 | Verify independent streams, inboxes and recovery ownership |
| LC-059 | Execute each required scenario three times on fresh fixtures |
| LC-060 | Detect and report first replay divergence |
| LC-061 | Prevent replay dispatch into the source |
| LC-062 | Distinguish simulated interruption from process termination |
| LC-063 | Confirmed loss of a required durable record fails continuity |
| LC-064 | Missing mandatory observation is incomplete unless failure is established |
| LC-065 | Execute Scenario F under original-operation recovery |
| LC-066 | A healthy route progresses during unrelated recovery and outage |
| LC-067 | Disjoint accounts progress at the same institution |
| LC-068 | Shared-account contention produces one valid winner without overdraft |
| LC-069 | Virtual pause and advance preserve operational ownership |
| LC-070 | Rehearse upgrade, rollback and stale-owner isolation |

### Traceability and test infrastructure

| Requirement or decision | Lifecycle coverage |
|---|---|
| FR-01–03 | LC-001–010, LC-056–058 |
| FR-04–10 | LC-004–007, LC-034–045 |
| FR-11–13 | LC-046–053 |
| FR-14–21 | LC-044–045, LC-054–055 |
| FR-22–23 | LC-059–064 |
| FR-24 | LC-011–043, LC-046–053 |
| NFR-01, NFR-02 | LC-023–045, LC-062–068 |
| NFR-03, NFR-04 | LC-004–005, LC-046–061 |
| NFR-05, NFR-06 | LC-001–015, LC-053, LC-065–070 and existing compatibility suites |
| NFR-07, NFR-09 | Operational measurements, diagnostics and independent evidence |
| ADR 0010 | LC-035–045, LC-052–054 |
| ADR 0011 | LC-007, LC-040, LC-045, LC-065 |
| ADR 0012 CM-029–034 and CM-041 | LC-008–010, LC-030–045, LC-048, LC-069–070 |
| ADR 0013 EV-024, EV-027 and EV-055–060 | LC-003–005, LC-031, LC-038, LC-046–051, LC-058, LC-061, LC-069 |
| FC-015a/b | LC-011–033 |
| FC-023 | LC-046–049, LC-056–061 |
| FC-024 | LC-041–045, LC-065 |
| FC-025a–c and FC-026 | LC-066–068 |

Use Java 21, Gradle, PostgreSQL Testcontainers, deterministic barriers, independent supervisors and read-only probes. Retain original durable storage for restart tests and allocate fresh resources for replay. Exercise both clients and applicable reference institutions. Use property-based sequences to vary admission, takeover, drain, activation failure and delayed arrival. Assert LI-01–14 after each step.

Extend `SimulationLifecyclePersistenceIntegrationTests`, `AuthorizationLifecycleIntegrationTests`, `StaleInProgressRecoveryIntegrationTests` and the transfer, ATM, participant conformance, module and error-contract suites. Suggested focused suites include `CommerceLifecycleAdmissionTests`, `CommerceFixtureIsolationIntegrationTests`, `CommerceGenerationFencingTests`, `CommerceLifecycleDrainIntegrationTests`, `SimulationActivationFailureIntegrationTests`, `CommerceStartupQuarantineTests`, `CommerceWorkerRestartIntegrationTests`, `MerchantDeliveryIsolationTests`, `CommerceReplayIsolationTests`, `ParallelCommerceFixtureIntegrationTests` and `CommerceLifecycleRollbackTests`.

## Decision requested

Review all 20 decisions together, particularly the attached-fixture restriction, pending activation boundary, external isolation proof and same-run restart requirement before automatic capture. Acceptance would establish architectural constraints for subsequent implementation PRs. This proposal does not implement those guarantees or authorize a production rollout.
