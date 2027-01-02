# ADR 0018: Recorded scenario replay, determinism and compatibility

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-05 18:25:50 UTC, seven full days after [PR #489](https://github.com/mhnuk2007/finsim/pull/489) opened on 2026-12-29 at 18:25:50 UTC.
- **Reviewed baseline:** [04e1737](https://github.com/mhnuk2007/finsim/tree/04e17379d7cc3c0aa1eb0cc49fa5e5f86693ad5a)
- **Delivery gate:** M3E / T6, with observation requirements identified during M3A–D
- **Traceability:** FR-22–24, FC-023, NFR-01–07 and NFR-09
- **Roadmap consultation:** [#450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A buyer starts with USD 100 and a merchant with USD 20. The buyer's bank debits 50. The merchant's bank rejects the credit. The buyer's bank reverses the debit, but the reply disappears. Both balances have returned to their opening values. FinSim must still protect the reservation until it can establish the reversal outcome. A store that ships, releases the hold or starts another collection at this point has made a consequential error that a final-balance comparison would miss.

A useful recording lets another developer reproduce the failure, locate the first disagreement and decide whether the observed effects satisfy a financial requirement. A repeatable defect can produce identical results on every run. The design therefore asks three separate questions.

1. Did the execution reproduce the specified history?
2. Did the effects satisfy the independently approved financial expectations?
3. Which observations support those conclusions, and which are missing?

### Current implementation

| Existing component | Behaviour to preserve |
|---|---|
| [ScenarioRunner](../../finsim-sim/src/main/java/io/github/mhnuk2007/finsim/sim/ScenarioRunner.java) | Spring-independent execution of a declarative scenario. The default verification path runs it twice in fresh in-memory environments. |
| [ReplayComparator](../../finsim-sim/src/main/java/io/github/mhnuk2007/finsim/sim/ReplayComparator.java) | Compares normalized traces and exact final participant balances. |
| [ScenarioCommand](../../finsim-cli/src/main/java/io/github/mhnuk2007/finsim/cli/ScenarioCommand.java) | Supports isolated verification and single-pass Live runs. Rejects combining the two. |
| [DeterministicRandom](../../finsim-sim/src/main/java/io/github/mhnuk2007/finsim/sim/DeterministicRandom.java) | [#488](https://github.com/mhnuk2007/finsim/pull/488) preserves an exact, versioned Java generator cursor through mixed calls. |
| [Simulation lifecycle](../architecture/simulation-lifecycle.md) and [virtual clock](../architecture/virtual-clock.md) | Run isolation and boot-scoped callbacks. A platform restore cannot rewind independent applications or banks. |
| [Known limitations](../known-limitations.md) | Demo has separate generator semantics. Overlapping rule precedence remains open in [#322](https://github.com/mhnuk2007/finsim/issues/322). |

The [roadmap](../roadmap.md) includes recorded replay in M3. Expanded merchant checkout remains subject to #450. If deferred, keep transfer-based experiments, independent statements and applicable disputes. Bind financial cases to verified original transfers and parties. Leave merchant-only evidence requirements explicitly deferred. A transfer experiment cannot prove store behaviour.

### Related decisions

Accepted ADRs constrain the design. The following proposed dependencies describe the reviewed design, with revisions pinned for reviewers. Reconcile any changes before enabling the corresponding work.

| Decision | Constraint |
|---|---|
| [0001](0001-resolving-unknown-transfers.md), [0002](0002-atm-participant-and-partial-dispense.md) | Preserve original leg identities, uncertainty, dispense evidence and compensation. |
| [0003](0003-virtual-clock-api-and-control-guard.md), [0004](0004-card-authorization-lifecycle.md) | Keep operational time separate from business deadlines. Protect holds and pending captures. |
| [0005](0005-simulation-snapshot-reset-restore.md), [0006](0006-ledger-read-api.md) | Respect run and boot boundaries. Compare exact signed accounting observations. |
| [0007](0007-registry-lifecycle-api.md), [0008](0008-paginated-transfer-history-api.md) | Preserve capability routing and run-scoped history. |
| [0009 proposed](https://github.com/mhnuk2007/finsim/pull/341) | Optional inquiry supplies observations. It cannot resolve an uncertain leg. |
| [0010 · e1a35de5](https://github.com/mhnuk2007/finsim/pull/459), [0011 · cbacd9bd](https://github.com/mhnuk2007/finsim/pull/460) | Preserve operation binding, intent, attempt and collection objective. |
| [0012 · cd35289f](https://github.com/mhnuk2007/finsim/pull/461), [0013 · c9992c91](https://github.com/mhnuk2007/finsim/pull/464) | Preserve ownership, repair, event order, receipts and local fulfilment decisions. |
| [0014 · a12ab8f2](https://github.com/mhnuk2007/finsim/pull/467), [0015 · 76c648fb](https://github.com/mhnuk2007/finsim/pull/470) | Isolate fixtures and generations. Preserve business claims and shared return capacity. |
| [0016 · 26be708a](https://github.com/mhnuk2007/finsim/pull/471), [0017 · c15ff6d3](https://github.com/mhnuk2007/finsim/pull/472) | Preserve independent statement evidence, dispute deadlines, awards and linked adjustments. |

### Scope and exclusions

This proposal covers authorized synthetic recordings, portable export, compatibility checks, fresh execution, comparison, diagnostics and verification evidence. It adds no implementation, migration or change to the four mandatory `finsim/v1` participant operations. It proposes separate operator lifecycles and interfaces.

Exclude production traffic and data, real payment destinations, arbitrary uploaded code, full operating-system or thread-schedule reconstruction, byte-identical network traffic, cross-organization snapshot coordination and institutional settlement finality. The proposed M6 owns institutional clearing and finality.

## Decision

### 1. Establish replay as an independent verification capability

An operator-controlled harness coordinates experiments through approved interfaces. Domain owners execute financial operations. A read-only collector records available evidence. A separate evaluator can review the bundle offline using a trusted definition.

```mermaid
flowchart TD
    O["Operator, CLI or CI"] --> H["Replay harness"]
    H --> V["Validate and provision"]
    V --> D["Scenario driver"]
    D --> S["Reference store"]
    D --> P["FinSim platform"]
    S --> P
    P --> B["Synthetic participants"]
    S --> C["Read-only collector"]
    P --> C
    B --> C
    C --> E["Independent evaluator"]
    T["Trusted definition"] --> E
    E --> R["Verdict and diagnostics"]
```

The harness cannot post journals, directly change balances, authorize shipping or repair a payment on behalf of a domain owner. A driver may request an approved domain action. An observer cannot issue that action to obtain a desired result.

### 2. Preserve the scenario DSL and offline runner

Keep `finsim/scenario/v1` YAML and JSON, current CLI behaviour and the existing two-run verification path.

```bash
finsim scenario run scenario.yaml
finsim scenario run scenario.yaml --verify-replay
finsim scenario run scenario.yaml --live
```

Continue to reject `--live` with `--verify-replay`. A declarative file may supply inputs to a recording. The recording has a separate format with observed evidence, scheduling constraints and compatibility metadata. Do not silently interpret either format as the other. The three-execution requirement in §25 applies to the new verification suite.

### 3. Separate recording, replay, recovery and verification

| Operation | What it does |
|---|---|
| Recording | Captures a scoped execution, including failures and observation gaps. |
| Command replay | Reuses the same financial request identity within the original scope. |
| Isolated replay | Repeats a declarative scenario in a fresh isolated environment. |
| Recorded replay | Reconstructs recorded inputs on fresh resources and observes new effects. |
| Original-operation recovery | Resolves or resumes the original durable work under its original identity. |
| Snapshot restoration | Reconstructs supported platform state under ADR 0005. |
| Verification | Evaluates facts against an independently approved definition. |
| Playback | Presents historical artifacts without executing the workflow. |

```mermaid
flowchart TD
    Q{"Which guarantee?"}
    Q -->|Request safety| A["Same scoped command"]
    Q -->|Restart continuity| B["Original operation and stores"]
    Q -->|Repeatability| C["Fresh isolated fixtures"]
    Q -->|Inspection| D["Historical playback"]
    A --> E["Compare applied counts"]
    B --> F["Verify process and record continuity"]
    C --> G["Compare new independent observations"]
    D --> I["No execution claim"]
```

### 4. Declare execution profiles

| Proposed profile | Components | Permitted conclusion |
|---|---|---|
| `OFFLINE_ISOLATED` | Local simulation engine | Repeatability within that engine |
| `RECORDED_STUB` | Fresh platform and scripted doubles | Platform response to the declared script |
| `RECORDED_PARTICIPANT` | Fresh platform and executing synthetic institutions | Financial behaviour of the specified participants and platform |
| `RECORDED_APPLICATION` | Fresh platform, participants, independent store and selected application client | End-to-end application behaviour within the declared topology |
| `PLAYBACK_ONLY` | Authorized historical viewer | Inspection only |

Freeze component identities and revisions, initiator and responder roles, systems under test, process and storage groups, capability requirements, doubles, reset policies, probes, barriers and failure mechanisms. A separate process does not establish independent storage. Verify the deployed topology against the plan.

Reject an unsupported profile before dispatch. Never substitute a controlled double for an independent bank. An operator may explicitly choose another approved experiment with a separate definition. These profiles do not extend financial evidence v1 enums.

### 5. Introduce a versioned recording manifest

Use `finsim/recording/v1` as the recording discriminator. Propose a separate JSON Schema at `contract/replay/recording-v1.schema.json` before implementation. A sealed bundle contains one root manifest and immutable artifacts.

| Section | Required information |
|---|---|
| Identity | Recording, revision, format, synthetic provenance and any parent revision |
| Source | Engine, application, participant and client builds, contract revisions and sanitized origin binding |
| Definition | Scenario, controlled branch, profile, approved ruleset and independent expectation reference |
| Fixture and topology | Initial state, account roles, currencies, virtual origin, component roles and isolation requirements |
| Randomness and rules | Engine profile, streams, state versions, seed, rule ordering, consumption rules and decisions |
| Stimuli and schedule | Commands, clock actions, dependencies, delivery attempts, fault injections and release barriers |
| Observations | Original outcomes, errors, checkpoints, failed reads, causal links and source artifacts |
| Compatibility | Required capabilities, schema versions, normalization and comparison policies |
| Reproduction | Approved operation vocabulary, bounded procedure, prerequisites and expected observations |
| Inventory | Unique IDs, relative paths, media types, producers, byte counts and immutable revisions |

Abbreviated example for the financial sequence of Case F. This fragment omits component and artifact inventories and cannot be used as an executable bundle.

```json
{
  "format": "finsim/recording/v1",
  "recordingId": "recording-f-001",
  "revision": "revision-1",
  "provenance": "SYNTHETIC",
  "scenario": {
    "id": "FC-023",
    "branch": "case-f-lost-reversal-reply",
    "definitionRef": "definition-f-v1"
  },
  "profile": "RECORDED_APPLICATION",
  "fixture": {
    "ref": "checkout-usd-v1",
    "currency": "USD",
    "virtualStart": "2027-01-01T00:00:00Z",
    "accounts": [
      { "alias": "buyer", "openingBalance": "100.00000000" },
      { "alias": "merchant", "openingBalance": "20.00000000" }
    ]
  },
  "randomness": {
    "engine": "JAVA_RANDOM",
    "stateVersion": 2,
    "seed": "42",
    "drawIndex": "0",
    "cursor": "25214903879"
  },
  "rulesRef": "fault-rules-v1",
  "commandsRef": "commands-v1",
  "scheduleRef": "schedule-v1",
  "observationsRef": "observations-v1",
  "expectationsRef": "trusted-case-f-v1",
  "normalizationProfile": "financial-v1",
  "comparisonProfile": "causal-v1"
}
```

The initial Java cursor corresponds to seed `42`. The evaluator resolves the trusted definition outside the submitted bundle. FC-024 additionally requires an actual restart exercise.

### 6. Separate stimuli, observations and trusted expectations

| Category | Example | Authority |
|---|---|---|
| Stimulus | Request a USD 50 collection | Approved driver |
| Observation | The bank reports two applied debits | Authorized independent probe |
| Expectation | Exactly one debit may apply | Frozen verification plan |

Retain defects in the source recording. Never copy observed results into the trusted plan as a shortcut. Freeze the plan, approved historical comparison, candidate, tests, fixtures and admissible sources before executing. Recompute both historical agreement and financial correctness, and report coverage separately.

A repeated double debit can match the recording and fail financially. A corrected build may differ from the recording and satisfy the financial requirement. A reviewed regression profile must identify intentional differences in advance. Preserve the original failing record.

### 7. Give recordings an explicit lifecycle

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> RECORDING
    CREATED --> CANCELLED
    RECORDING --> SEALING
    RECORDING --> INTERRUPTED
    RECORDING --> CANCELLED
    SEALING --> SEALED
    SEALING --> INTERRUPTED
    SEALING --> INVALID
    INTERRUPTED --> SEALING
    INTERRUPTED --> INVALID
    SEALED --> [*]
    INVALID --> [*]
    CANCELLED --> [*]
```

Allocate identity and scope in `CREATED`. Capture only authorized facts in `RECORDING`. Stop intake at a declared boundary, drain committed observations and freeze the inventory in `SEALING`. Verify references, sizes, sanitization, immutable revisions and the completeness assessment before publishing `SEALED`.

Seal an interrupted recording only when its boundary and gaps are known. An untrustworthy boundary or contradictory inventory makes it `INVALID`. A `CANCELLED` session is ineligible for execution. Stopping collection does not cancel financial work.

A sealed recording may explicitly lack observations. Missing required execution inputs block reconstruction. Missing proof constrains the claims an evaluator can make. Publish changes as a derived revision, preserving the original.

### 8. Record causal order and scheduling barriers

Model the execution as a directed acyclic graph. Each action has a stable `actionId`, component reference, component-local sequence, typed input and required predecessors. Include applicable operation and physical delivery references, barrier identity, virtual instant and observation references. Record commit evidence from the owner.

```mermaid
flowchart TD
    C["Confirm order"] --> D["Apply debit"]
    D --> R["Reject credit"]
    R --> V["Apply reversal"]
    V --> L["Lose reply and hide status"]
    L --> U["Observe UNKNOWN and hold"]
    U --> A["Retry original key"]
    U --> B["Submit another key"]
    A --> I["Inspect one original attempt"]
    B --> I
    I --> S["Restore status lookup"]
    S --> F["Resolve twice and verify release"]
```

Validate unique identities, scoped references, required actions, local ordering, predecessor existence, barrier pairing and reachability before execution. Reject cycles, mutually impossible releases and dependencies on absent branches. Pin the ordering of retries where a branch requires it. Leave independent actions unordered.

Use observable commit markers, authorized probes or controlled acknowledgements. Wall-clock order, array position and an elapsed delay cannot independently establish causation. Record when a barrier is reached and released, which conditions satisfied it and which actions were held. Bound waits using operational time. Unblock controlled resources during cleanup without dispatching replacement work.

If a required marker cannot be established, preserve the gap and stop dependent dispatch. A verified violation of a required order fails even when later observations are missing.

### 9. Separate financial time from operational time

| Virtual financial time | Operational time |
|---|---|
| Authorization expiry, simulated booking, dispute deadlines, synthetic cutoffs and business timers | Leases, process lifecycle, timeouts, retry backoff, credentials and test safety limits |

Record the initial UTC instant, permitted precision and each advance at its causal position. Reject conversions that would round a decision boundary. Preserve the sequence of due work, admissions and commits at equal virtual instants.

```json
{
  "actionId": "advance-003",
  "type": "ADVANCE_TIME",
  "from": "2027-01-01T00:00:00Z",
  "to": "2027-01-08T00:00:00Z",
  "dependsOn": ["dispute-opened"]
}
```

Under ADR 0017, sequence procedural admission and deadline processing through the same authority. At equality the deadline wins. Record the virtual admission instant and sequence, including overdue processing after restart.

Never advance real leases or credential validity through financial time. Preserve relevant operational durations and enforce their causal conditions and budgets. Keep absolute wall-clock values out of financial equality unless the profile explicitly tests a wall-clock condition.

### 10. Preserve exact generator semantics

Record the algorithm, implementation revision, engine profile, stream or rule identity, lossless original seed, state version, public draw index and starting cursor when continuing a stream. Preserve ordered call types, bounds, checkpoint cursors and the selected draws. Capture exact result bits when verifying generator parity.

The Java state after #488 has this shape.

```java
public record State(long seed, long drawIndex, int version, long cursor) {}
```

State version 2 stores a 48-bit cursor. A double consumes two generator steps. A bounded integer may consume several due to rejection sampling. The draw index counts public calls. Preserve the effective seed even when generated at runtime. Encode full-range seeds and counters as canonical decimal strings in the recording where an interoperable JSON number would lose precision. Parse to the exact declared type and reject invalid signs, leading zeros, overflow and unsupported versions.

| Input | Policy |
|---|---|
| Java v2 state | Validate the state version, nonnegative draw index and cursor range. Restore the exact cursor for the declared stream. |
| Proven legacy double-only evaluator snapshot | Apply the existing logarithmic upgrade in [ADR 0005 D5](0005-simulation-snapshot-reset-restore.md), recording lineage. |
| Legacy mixed draws | Reject exact continuation from seed and count alone. A separately reviewed reconstruction may start at the original seed with the complete ordered call history and bounds. |
| Demo | Pin its independent 32-bit generator and effective seed. Account for narrowing explicitly. |
| Unknown engine or version | Reject exact execution. Historical inspection may remain available. |

For example, with Java seed `42`, the next double after `nextInt(10)` is `0.05466526274716077`. After one preceding double it is `0.6832234717598454`. Both histories have one public call. Preserve this regression vector.

Within an engine, recompute and compare required random decisions. For a cross-engine experiment use a prescribed failure schedule when exact draws differ. Label that experiment as financial behaviour under fixed faults. It supplies no evidence of identical generator sequences. Never replay a recorded decision as both the stimulus and proof of correct random selection.

### 11. Record fault selection and consumption

For each evaluation preserve the versioned ordered candidates, targets, operation, stage, wildcard handling, eligibility, precedence, fault type, behaviour, probability, stream, draw, decision and consumption counters before and after evaluation. Record logical application and each physical delivery separately. Capture what the caller observed. Use a distinct participant observation for any assertion about an applied effect.

| Fault | Evidence to preserve |
|---|---|
| Timeout before processing | Injected suppression and evidence of zero applications from this delivery |
| Lost reply after processing | Applied effect or other actual participant outcome and lost acknowledgement |
| Duplicate delivery | Distinct delivery attempts linked to one logical leg and independent applied counts |
| Delayed reply | Dispatch, business commit, timeout, late reply and the decision that used or discarded it |

Until [#322](https://github.com/mhnuk2007/finsim/issues/322) establishes deterministic precedence, reject execution that depends on unresolved overlapping-rule selection. Retain such recordings for inspection. A compatible policy must define ties, inactive rules, stage wildcards, replacement, ordering and consumption. Verify restored and uninterrupted histories under the same ordered inputs. Never sort an ambiguous recording into an apparent success.

### 12. Preserve identity relationships across executions

Map physical identities to typed logical identities within each execution. Preserve the graph of references rather than comparing generated identifiers literally.

```mermaid
flowchart TD
    O["Order O1"] --> I["Intent I1"]
    I --> A["Attempt A1"]
    A --> H["Authorization H1"]
    A --> T["Transfer T1"]
    T --> D["Debit L1"]
    T --> C["Credit L2"]
    T --> J["Capture journal J1"]
    I --> E["Paid event E1"]
    E --> R["Inbox receipt R1"]
    R --> F["Fulfilment decision F1"]
    T --> RF["Refund RF1"]
    RF --> RT["Return transfer T2"]
```

| Logical identity | Execution A | Execution B |
|---|---|---|
| Order O1 | `order-104` | `order-918` |
| Attempt A1 | `attempt-302` | `attempt-771` |
| Transfer T1 | `tx-451` | `tx-609` |
| Debit L1 | `leg-101` | `leg-992` |

Bind identities at a declared creation action, scoped command or independently verified parent and role. Verify a one-to-one mapping in each typed scope. Multiple references to one object resolve to that same object. Keep distinct physical deliveries, receipts, attempts, effects, adjustments and business claims distinct. Reject dangling or ambiguous input bindings. Flag observed alias collisions, missing or extra objects and broken links. Never match by amount, timestamp or a favourable sort order.

Preserve equality and conflict relationships among scoped idempotency keys, payloads and business references through safe aliases. Rebuild replay-local references. Do not copy a source cursor, credential or worker token into the new run. Maintain ADR 0010 scope `(environmentId, merchantId, originalSimulationRunId)`. An attempt, lease takeover, generation or boot must not bypass order or command uniqueness.

### 13. Provision fresh isolated resources

```mermaid
flowchart TD
    R["Sealed recording"] --> V["Validate plan and compatibility"]
    V --> A["New fixture A"]
    V --> B["New fixture B"]
    V --> C["New fixture C"]
    A --> EA["Evidence A"]
    B --> EB["Evidence B"]
    C --> EC["Evidence C"]
    EA --> X["Compare against plan and peers"]
    EB --> X
    EC --> X
    P["Frozen expectations"] --> X
    X --> Y["Verdicts and first differences"]
```

Require fresh platform, run, PostgreSQL data, synthetic bank state, idempotency records, clocks and faults for the selected profile. For checkout also provision fresh store storage, event streams, inboxes, recovery workers and shipping receivers. Assign separate destinations, volumes and process groups as required. Verify opening facts at their owners before the first financial command.

Bind execution to `(environmentId, fixtureId, simulationRunId, generation)` under ADR 0014. The trusted provisioner checks the source exclusion, current generation and independent destination bindings before use. Recheck admission at each effect boundary. Reject a missing or ambiguous isolation proof. A different URL alone cannot establish isolation. Deny dispatch into the source, including delayed work after cancellation.

For attached commerce fixtures block platform snapshot, reset and restore throughout provisioning, execution, draining and quarantine. Never bypass the block to prepare a repetition. Test stale deliveries after a permitted platform transition or fixture replacement. Quarantine old work without moving the new checkpoint. Suspend financial dispatch during `FAILED_RESTORE` and respect pending activation. Use lifecycle recovery procedures before resuming. Keep earlier unresolved resources isolated until verified detachment.

### 14. Restrict participant interaction

Start approved synthetic implementations through the provisioner and call their declared interfaces. Keep participant storage under participant ownership. Collect authorized observations through the declared probes. An operator must not edit an institution's balances or idempotency records to fit a recording.

Scripted responses belong to a declared double. Match each response to its expected request identity, delivery and causal position. Reject ambiguous matches, unexpected requests and unused required responses. Confirm a stub cannot fall through to a real endpoint.

An independently executing participant decides its own outcome. Preserve failed reads. If advertised and implemented, optional account inquiry can support balance verification. Only the applicable status and recovery contract can establish the outcome of an uncertain leg.

### 15. Preserve financial uncertainty and original operations

A transfer that goes through `UNKNOWN` and then completes differs from an immediately successful transfer, even when both close at the same balances.

| Checkpoint | Compare |
|---|---|
| Before admission | Scope, original request and opening positions |
| After admission | Durable operation, intent, attempt and binding |
| After dispatch | Physical deliveries, actual applications, replies and missing replies |
| During uncertainty | Transfer state, pending action, review flag, hold and protected capacity |
| Before repair | Original binding, owner epoch and eligibility to observe or act |
| After resolution | Current transfer, authorization, account effects and journal |
| After repeated resolution and command replay | Stable operation identity, immutable receipt and no additional effects |

A receipt may precede the current state. Observe both. Preserve ADR 0010 typed lookup outcomes and dispatch safeguards. A missing lookup result alone cannot authorize redispatch of a possibly delayed original request. Observe first after interruption. If identity or safe progress is uncertain, block and retain diagnostic evidence. Never repair by creating a replacement payment.

### 16. Verify exact money and accounting

Validate the original lexical representation under the input contract before normalization. Preserve deliberate invalid-input probes as separately typed test data, including the original `1.0000000000000001` token. Never round such a probe into a valid command. Use exact decimal arithmetic such as Java `BigDecimal`.

In verification evidence use separate uppercase currency and exact scale-eight strings, at most 14 integer digits, including signed fractions such as `-0.00000001`. Normalize computed zero to `0.00000000`. Reject negative zero, leading zeros, numeric JSON money, exponents or rounding in canonical evidence.

```json
{
  "currency": "USD",
  "opening": "100.00000000",
  "debit": "-50.00000000",
  "reversal": "50.00000000",
  "closing": "100.00000000",
  "netChange": "0.00000000"
}
```

Verify each financial boundary independently. For each journal and currency, require equal debit and credit totals. For each account, opening plus signed movements must equal closing. For accounts with reservations, available plus reserved must equal total. Compare identities, cardinality, direction, owners, currency, movement amounts, remaining holds and links to operations, adjustments and corrections.

A balanced duplicate journal still fails. Separate fixture opening entries from operation-specific deltas. A platform ledger and participant bank may have different openings. Verify each source against its own baseline.

### 17. Compare commerce, delivery and fulfilment

Follow order, intent, command, attempt, authorization, capture, transfer and application outcome. Compare aggregate versions within the same resource and stream positions within the same authorized stream. Preserve the distinction between event creation, delivery, receipt, checkpoint, pending work, local decision, shipping job and receiver-side application.

Under ADR 0013, require at most one eligible fulfilment decision per scoped order. Reconstruct the last confirmed observation and all locally known adverse evidence at the store's commit, including pending receipts. Distinguish a remote adverse change after the last inspection from one already known to the store. Record what happened before shipment dispatch and what reached the receiver. A job alone cannot prove delivery.

Exercise duplicate and out-of-order delivery, delayed adverse evidence, restart after receipt and checkpoint commit with no redelivery, and independent discovery of pending work. A missed event cannot trigger recollection. A replay of the observable sequence cannot prove the separate restart guarantee.

### 18. Compare returns, reconciliation and disputes

**Returns.** Preserve collection, currency, refund `businessRef`, payload equivalence and command identity. Compare reserved and posted claims without double counting a posted claim. For a collection of 50, a posted refund of 15 leaves 35. Reserving 25 leaves 10. Losing its reply preserves 10. Confirming it still leaves 10. Definitive failure releases that reservation and restores 35. Track merchant liquidity independently.

**Statements.** Preserve independent profile, source and revisions, account perspective, complete half-open booking windows, rows, candidates, links and investigation history. Compare `MATCHED`, `MISSING_INTERNAL`, `MISSING_EXTERNAL`, `DUPLICATE`, `CONFLICTING` and `AMBIGUOUS` under ADR 0016. An unavailable source cannot prove a missing movement. Verify inert reimport, atomic malformed-row rejection and immutable review history.

**Disputes.** Preserve original financial eligibility, simulated actor and authorized action, synthetic rule version, evidence, sequence, deadlines, representment, arbitration, decision and adjustment. Compare awarded principal separately from proven posting. Failed or uncertain execution leaves obligations visible. A chargeback correction is a distinct linked operation. Preserve the original journal and protective restriction. Withhold authoritative return availability until an approved entitlement policy permits release.

### 19. Normalize deterministically

Version the normalization policy and keep an authorized link to the underlying evidence.

| Value | Comparison |
|---|---|
| Generated IDs and correlation values | Map typed identities and preserve all references under §12. |
| Event and delivery IDs | Map independently. Retain repeated attempts and original event identity. |
| Processes and stores | Compare planned roles, process groups, persistence relationships and incarnation transitions. |
| Virtual time | Compare exact instants and sequence at the agreed precision. |
| Operational time | Preserve causal facts, clock category and required timing bounds. Exclude incidental wall-clock differences. |
| Money and currency | Apply §16 per source, account and currency. |
| Unordered sets | Use stable semantic keys. Preserve cardinality and duplicate evidence before sorting. |
| Ordered streams and case histories | Preserve sequence, versions, causal edges and required retry counts. |
| Errors | Compare stable codes and material fields. Keep sanitized prose for diagnostics. |

Never discard extra financial objects, wrong accounts, changed currencies, missed holds, altered deadlines, unresolved references or missing evidence.

**Alternative legal outcomes.** In FC-026, send 50 and 30 from one funded account of 70 to recipients holding 20 each. No overdraft, unrelated activity or injected fault applies.

| Completed transfer | Sender | Recipient A | Recipient B |
|---|---:|---:|---:|
| A for 50 | 20 | 70 | 20 |
| B for 30 | 40 | 20 | 50 |

Exactly one succeeds and the other is definitively rejected. Freeze the entire permitted tuple, including states, journals, applied counts, residual holds and account identities. Reject mixtures of individually legal values. Force each controlled branch through barriers and compare three repetitions within that branch. For an unordered race, apply a reviewed group predicate to the whole tuple and report the actual winner. Never retrospectively declare different controlled outcomes equivalent.

### 20. Report the first causal divergence

Validate the approved definition and evidence bindings first. Align the two histories at the declared checkpoints and compare facts using the scoped mappings. Locate disagreements with no earlier proven disagreement among their causal predecessors. Report every incomparable earliest difference in stable logical display order. Preserve downstream differences and any earlier observation gaps. The earliest observable mismatch may be downstream of the underlying defect.

| Class | Examples |
|---|---|
| Setup and command | `FIXTURE_MISMATCH`, `IDENTITY_MISMATCH`, `COMMAND_MISMATCH` |
| Timing and execution | `FAULT_DECISION_MISMATCH`, `CLOCK_MISMATCH`, `STATE_MISMATCH` |
| Financial | `DUPLICATE_EFFECT`, `MISSING_EFFECT`, `AMOUNT_MISMATCH`, `ACCOUNT_MISMATCH`, `JOURNAL_MISMATCH` |
| Protection | `RESERVATION_MISMATCH`, `CAPACITY_MISMATCH` |
| Application | `EVENT_ORDER_MISMATCH`, `FULFILMENT_MISMATCH`, `CASE_MISMATCH` |

Assert `MISSING_EFFECT` only from authoritative evidence of absence. Record unavailable observations with a reason. Stop unsafe follow-on dispatch, retain the original evidence and collect remaining safe observations.

Illustrative diagnostic sidecar, separate from the v1 report schema.

```json
{
  "classification": "DUPLICATE_EFFECT",
  "scenario": "FC-023",
  "branch": "case-f-lost-reversal-reply",
  "checkpoint": "after-repeated-resolution",
  "component": "source-bank",
  "logicalOperation": "collection-1",
  "metric": "appliedDebitCount",
  "expected": 1,
  "observed": 2,
  "expectedRef": "trusted-check-f-01",
  "observedRef": "source-probe-008",
  "firstDivergence": true
}
```

### 21. Require explicit compatibility decisions

Version the manifest, DSL, fixture, generator, fault rules, participants, financial model, events, statement format, dispute profile, normalization, comparison and evidence schemas independently. Pin the approved compatibility matrix and reader revisions. A version prefix or a successful parse is insufficient.

| Condition | Result |
|---|---|
| Supported exact version | Proceed after validation and isolation checks. |
| Reviewed compatible combination | Apply only the named compatibility policy. |
| Explicit migration exists | Produce an independently validated derived revision before execution. |
| Unrecognized field in a strict schema, unsupported version, generator state or policy | Reject the corresponding operation. |
| Missing required capability or reconstruction input | Block execution before dispatch. |
| Declared observation artifact unavailable after execution | Preserve the evidence gap under §25. |
| Changed financial semantics | Require an approved evolution plan and applicable ADR review. |

Support same-revision reproduction, regression against unchanged guarantees, reviewed evolution and historical inspection. Bind any approved expectation change to a reviewed scope, reason, old and new definitions and required unchanged invariants. Never relax checks after seeing a result.

Validate source bytes, retain original identity and revision, run only an approved migration, preserve logical relationships and exact values, record the transformation revision and diagnostics, validate the derived artifact and retain both inventories. Refuse a lossy transformation. A migration cannot supply an observation that was never captured.

### 22. Protect integrity and synthetic data

Export only approved synthetic fields. Exclude credentials, cookies, keys, real financial instruments, personal data, operational connection strings, live destinations and unrelated history. Use recording-local aliases preserving the relationships in §12. Keep the restricted source binding under operator control. Test sanitization with synthetic secret markers in payloads, errors, traces and exports.

For every artifact bind a unique ID, relative path, media type, producer, byte size and immutable revision or content digest. Resolve inventory entries inside the authorized bundle. Reject absolute paths, traversal, symlinks, duplicate or aliased destinations, invalid references and mismatched content. Revalidate immutable inputs at use. Verify producer authority against the approved plan separately from content integrity.

Validate original UTF-8 bytes, reject duplicate keys at every depth, invalid JSON constants, unsupported fields and lossy numbers. Apply per-contract lexical rules before conversion. Bound input and expanded size, file count, nesting, graph size, events, steps, virtual advance, time, concurrency and retries. Validate before provisioning or dispatch. Never fetch recording-supplied URLs.

Use an allowlist of declarative actions. Reject uploaded scripts, classes, expressions, SQL, shell commands, arbitrary callbacks and executable content. The harness selects reviewed adapters and comparison predicates from trusted configuration. A recording cannot grant permissions.

### 23. Introduce private operator interfaces

Propose these relative paths under `/api/v1/sandbox-ops`. No route is enabled by this ADR. Complete an OpenAPI review of schemas, errors, limits and examples before implementation.

| Method | Path | Purpose |
|---|---|---|
| POST | `/recordings` | Admit a scoped recording session |
| GET | `/recordings/{id}` | Inspect state, boundaries and gaps |
| POST | `/recordings/{id}/seal` | Stop intake and finalize immutable evidence |
| POST | `/recordings/{id}/export` | Produce an authorized sanitized export |
| POST | `/recordings/import` | Validate and register a bundle without execution |
| POST | `/replays` | Admit isolated execution |
| GET | `/replays/{id}` | Read progress, disposition and report references |
| GET | `/replays/{id}/divergences` | Inspect scoped differences |
| POST | `/replays/{id}/cancel` | Stop further admission and request safe cleanup |

Distinguish recording, import, export, execution, cancellation and evidence-read permissions. Verify the authenticated operator independently of any simulated actor. Deny merchant credentials access to controls. Enforce scope on reads, writes and equivalent request recovery.

Require a durable `Idempotency-Key` on mutations. Bind it to authorized scope, operation, resource and equivalent canonical payload. Commit the receipt and admitted work together. Equivalent retries recover the original job or receipt. Changed payloads conflict without scheduling a second job. Read current job state separately. A cancelled or blocked job cannot be restarted by replaying its original admission command.

```http
POST /api/v1/sandbox-ops/replays
Content-Type: application/json
Idempotency-Key: replay-request-001

{
  "recordingId": "recording-f-001",
  "recordingRevision": "revision-1",
  "profileId": "application-replay-v1",
  "definitionId": "trusted-case-f-v1",
  "fixtureProfileId": "isolated-checkout-v1",
  "repetitions": 3
}
```

Return `202 Accepted` for new asynchronous replay work. Admission does not imply execution or success.

```json
{
  "replayId": "replay-001",
  "status": "QUEUED",
  "requestedExecutions": 3,
  "completedExecutions": 0
}
```

| Status | Proposed meaning |
|---|---|
| 400 | Malformed request or recording |
| 401 / 403 | Missing authentication or insufficient authority |
| 404 | Resource unavailable in the authorized scope |
| 409 | Key conflict, invalid transition or lifecycle restriction |
| 413 | Configured size limit exceeded |
| 422 | Unsupported recording, profile or required capability |
| 429 | Admission limit reached |
| 503 | Execution infrastructure unavailable |

Reject known invalid input at admission. For incompatibility discovered asynchronously, preserve the job identity, report `REJECTED` with a structured reason and prove zero financial dispatch. Never convert a later financial failure into a request validation error.

### 24. Preserve module and transaction boundaries

Retain Spring Modulith, PostgreSQL and the modular monolith. Keep cross-system orchestration in the operator harness. Keep pure models and comparison logic independent of Spring and persistence.

```mermaid
flowchart TD
    CLI["CLI"] --> API["Private operator API"]
    UI["Cockpit"] --> API
    API --> C["Replay coordinator"]
    C --> R["Recording and job repository"]
    C --> H["External operator harness"]
    H --> S["Store HTTP client"]
    H --> P["Financial engine APIs"]
    H --> B["Authorized participant probes"]
    H --> F["Collected facts"]
    F --> E["Pure evaluator"]
    T["Approved plan and policies"] --> E
```

| Owner | Responsibility |
|---|---|
| `finsim-sim` | Pure recording values, compatibility, schedule abstractions and comparison. No import of commerce persistence. |
| `finsim-api` | Scoped admission, recording metadata, observations through public module interfaces and durable job coordination. |
| `finsim-cli` and Cockpit | Deliberate import, preview, execution requests and diagnostics. No implicit Live calls. |
| Operator harness | Approved provisioning, scheduling, process supervision, collection and teardown. |
| Commerce and financial engine | Authoritative commands, observations, financial execution and repair within their own boundaries. |
| Banks, reference store and receiver | Independent application effects, inbox, local decision and receiver evidence. |

Keep lifecycle free of a reverse commerce dependency. Verify Spring Modulith and ArchUnit boundaries. Never query another module's repositories. Request narrow read interfaces from the owner where needed.

Use short local transactions for command admission, step claims, observation persistence, publication of sealed metadata and evaluation results. Do not hold a database transaction or connection across HTTP calls, barriers, provisioning, artifact transfer or scenario execution.

Capture a required atomic fact within the owner's existing commit boundary. Stage external artifacts separately and publish references only after verification. A crash between storage and publication must allow safe cleanup or idempotent completion. A recording gap after a financial commit cannot justify repeating the effect. Preserve the committed state and expose the gap.

#### Java design sketches

These are illustrative boundaries. Require validated identifiers, immutable nested values and approved execution context at construction.

```java
public enum ReplayProfile {
    OFFLINE_ISOLATED, RECORDED_STUB, RECORDED_PARTICIPANT,
    RECORDED_APPLICATION, PLAYBACK_ONLY
}

public record RecordingManifest(
        String format, String recordingId, String revision, String provenance,
        ScenarioReference scenario, ReplayProfile profile,
        FixtureDescriptor fixture, RandomnessDescriptor randomness,
        List<ComponentDescriptor> components, List<ArtifactReference> artifacts,
        CompatibilityRequirements compatibility) {
    public RecordingManifest {
        components = List.copyOf(components);
        artifacts = List.copyOf(artifacts);
    }
}

public record ExecutionBinding(
        String environmentId, String fixtureId,
        String simulationRunId, long generation) {}

public record ScheduledAction(
        String actionId, String componentRef, long localSequence,
        Instant virtualAt, List<String> dependsOn, ActionType type,
        String inputArtifactRef) {
    public ScheduledAction {
        dependsOn = List.copyOf(dependsOn);
    }
}
```

```java
public interface RecordingValidator {
    ValidationResult validate(RecordingManifest manifest,
            ArtifactInventory artifacts, SupportedCapabilities capabilities);
}

public interface FixtureProvisioner {
    ProvisionedFixture provision(ApprovedFixtureProfile profile,
            ReplayExecutionId executionId);
    IsolationAssessment verifyIsolation(ProvisionedFixture fixture);
    void quarantine(ProvisionedFixture fixture, String reason);
}

public interface ReplayScheduler {
    ExecutionObservation execute(ApprovedSchedule schedule,
            ExecutionBinding binding, ScenarioDriver driver);
}

public interface FinancialEvidenceCollector {
    Observation collect(ObservationRequirement requirement,
            ObservationContext context);
}

public interface ReplayEvaluator {
    ReplayEvaluation evaluate(TrustedVerificationPlan plan,
            CollectedEvidence evidence, NormalizationPolicy normalization);
}

public record Divergence(
        String checkpointId, String componentRef, String logicalSubject,
        DivergenceType type, String expectedEvidenceRef,
        String observedEvidenceRef, List<String> causalPredecessors) {
    public Divergence {
        causalPredecessors = List.copyOf(causalPredecessors);
    }
}
```

The driver and collector have separate authority. The evaluator receives validated inputs and has no HTTP client, repository, mutable clock or financial command interface.

### 25. Integrate financial evidence reporting

Use the [financial evidence report](../testing/financial-evidence-report.md) and its [v1 schema](../../contract/testing/financial-evidence-report-v1.schema.json) unchanged. Keep replay diagnostics, identity graphs and cross-run comparisons in linked immutable artifacts when the existing report cannot express them. Require a separate contract revision for schema changes.

| Artifact | Authority |
|---|---|
| Recording | Reconstruction inputs and captured history |
| Trusted definition | Independently frozen expectations, source policy and permitted group outcomes |
| Execution bundle | Actual observations, provenance, checkpoints, workflow and proof |
| Financial report | Typed checks and evaluator-derived verdict for one attempt |
| Divergence artifact | Earliest supported differences and consequences |
| Release register | Attempts, selections, investigations and promotion decisions |

Use `ISOLATED_REPLAY` for declarative isolated replay, `RECORDED_REPLAY` for recorded reconstruction, `ORIGINAL_OPERATION` for original work and `NONE` when no recovery is involved. V1 permits `NONE` or `SIMULATED_FAILURE` as the interruption for a replay. Require a distinct `PROCESS_TERMINATION` and `ORIGINAL_OPERATION` report for real recovery. Prove exit, new incarnation and continuity of protected operations, run, generation and stores. An unavailable record read differs from authoritative proof of loss.

Validate original report bytes, schema, case, component, check, predicate and artifact bindings. Resolve evidence through the authorized manifest. Unsupported versions, substituted expectations, undeclared references, wrong source identities, duplicate checks and inconsistent submitted verdicts are invalid inputs outside the verdict set. Preserve rejected submissions for investigation. A declared but unavailable proof leaves the claim incomplete unless another verified contradiction establishes failure.

For executed reports include every required check using `OBSERVED`, `UNAVAILABLE` or `NOT_COLLECTED` with a reason for missing data. Compare MONEY, COUNT, STATE and FLAG under the frozen plan. An observed `UNKNOWN` at the required interim barrier can pass. A missing final observation is incomplete. An authoritative `UNKNOWN` at a required terminal barrier fails.

| Verdict | Rule |
|---|---|
| `UNRUN` | Valid definition without eligible execution. No fabricated attempt or checks. |
| `FAIL` | At least one verified contradiction, even with other missing evidence. |
| `INCOMPLETE` | Execution occurred and a required proof is missing without a proven contradiction. |
| `PASS` | Every required check and applicable group relationship is satisfied. |

Freeze three distinct required repetition slots per reference case, controlled branch, client, candidate and topology. Bind each slot through the trusted definition and evidence register, without adding report fields. Provision three fresh fixtures. Compare each against the plan and compare normalized evidence across all three. A single execution cannot fill two slots. A retry belongs to its own slot. Keep consecutive attempt numbers, unique IDs and predecessor links with consistent revisions.

Preserve all attempts. Designate one eligible execution per slot under a predeclared policy with rationale. Never select the best result, merge favourable observations or discard a prior failure. Invalid, empty or disputed selections cannot pass. For a valid nonempty selection, any FAIL yields FAIL. All UNRUN yields UNRUN. PASS requires every selected execution and every mandatory cross-run check to pass. Other mixtures yield INCOMPLETE. Record any cross-run failure separately without rewriting immutable attempt verdicts.

Only `EXECUTION_EVIDENCE` can substantiate an execution claim. Exclude `ILLUSTRATIVE` reports from aggregation. Require explicit review and disposition of earlier failures and gaps before promotion.

### 26. Persist jobs, fence recovery and govern retention

Use durable recording metadata and immutable artifact references. The following illustrative tables describe responsibilities. Finalize ownership, constraints and indexes with the implementation.

| Proposed storage | Responsibility |
|---|---|
| `scenario_recordings`, `scenario_recording_revisions` | Scoped sessions and immutable sealed revisions |
| `scenario_recording_artifacts`, `scenario_recording_actions` | Inventory, stimuli, dependencies and boundaries |
| `scenario_replay_jobs`, `scenario_replay_executions` | Idempotent requests, repetitions and fixture bindings |
| `scenario_replay_steps` | Claims, checkpoints, original operation references and outcomes |
| `scenario_identity_mappings` | Typed, bidirectionally unique references per execution |
| `scenario_replay_divergences`, `scenario_replay_evidence` | Immutable diagnostics and report references |

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> VALIDATING
    VALIDATING --> PROVISIONING
    VALIDATING --> REJECTED
    PROVISIONING --> RUNNING
    PROVISIONING --> BLOCKED
    RUNNING --> EVALUATING
    RUNNING --> BLOCKED
    EVALUATING --> FINISHED
    EVALUATING --> BLOCKED
    BLOCKED --> PROVISIONING
    BLOCKED --> RUNNING
    BLOCKED --> EVALUATING
    QUEUED --> CANCELLING
    VALIDATING --> CANCELLING
    PROVISIONING --> CANCELLING
    RUNNING --> CANCELLING
    BLOCKED --> CANCELLING
    CANCELLING --> CANCELLED
    CANCELLING --> BLOCKED
    REJECTED --> [*]
    FINISHED --> [*]
    CANCELLED --> [*]
```

`FINISHED` means evaluation completed. Retain its separate verdict. `REJECTED` applies before execution. After dispatch retain attempted work and failed observations even when technical problems prevent completion.

Persist the job, execution binding, phase, step, ownership token, lease epoch, version, last checkpoint, original operation identity, cancellation intent and recovery route. Resume only the recorded blocked phase after validating continuity. A blocked cancellation may resume cleanup only. Never reprovision an execution that might already have dispatched. Fence every claim, dispatch permit and completion against stale ownership and generation.

After a crash between dispatch and result persistence, inspect the original operation under ADRs 0010–0012. Do not blindly reissue a command. Block and quarantine when safety cannot be proven. New independent execution requires a fresh identity and fixture.

On cancellation stop new admissions, drain or quarantine work, preserve evidence and record disposition before releasing resources. Once evaluation begins allow the read-only evaluation to finish. A retry of cancellation cannot erase uncertainty or undo financial effects.

Set explicit retention policies for manifests, raw synthetic artifacts, failed attempts, diagnostics, release evidence and quarantined resources. Pin the only evidence of unresolved discrepancies. Record expiration, authorized deletion and resulting proof limitations. Never change an immutable verdict to conceal an expired artifact.

### 27. Measure overhead and expose diagnostics

Measure baseline and instrumented runs under equivalent candidate, hardware, data volume, warm-up, duration, concurrency, worker and fault configuration. Capture throughput, p50/p95/p99, recording overhead, artifact bytes, validation and provisioning times, replay duration, evaluation time, first-divergence latency, backlog age, drain time, blocked executions, incomplete evidence and quarantined fixtures.

Recording may change timing-sensitive behaviour. Use causal barriers and compare instrumented and uninstrumented runs. Establish reference budgets after 3A and freeze them before release evaluation. Use bounded metric labels. Keep individual identifiers in scoped diagnostics.

Expose execution progress, source limitations, observed financial outcome, comparison status and independent verdict separately. Give keyboard users access to mismatch details and report status in text. Preserve a local and CI path without paid services, cloud accounts or mandatory SDKs.

### 28. Introduce replay incrementally

| Stage | Deliverable and acceptance gate |
|---|---|
| M2 foundation | Preserve offline replay, generator state and financial regression fixtures. Resolve #322 before enabling dependent cases. |
| M3A | Identify observations, controlled doubles and gaps through the Spring Boot store and Python HTTP experiment under approved scope. |
| M3B | Prove original identity lookup and repair without unsafe redispatch. |
| M3C | Prove event order, independent inbox progress and one eligible fulfilment. |
| M3D | Record capacity, statement provenance and dispute admission. |
| M3E-1 | Publish the separately reviewed manifest contract, positive and negative fixtures and compatibility policy. |
| M3E-2 | Demonstrate scoped provisioning, scheduling and source exclusion. |
| M3E-3 | Compare independent effects and detect deliberate defects. |
| M3E-4 | Rehearse interruption, migration, retention and rollback. |
| M3E-5 | Verify CLI and Cockpit workflows, reference repetitions, accessibility, performance and release evidence. |

An earlier unresolved dependency blocks its affected capability. Approval of this ADR alone does not pass a delivery gate.

## Worked examples

These examples define expected observations. No execution results are claimed. Dollar amounts in prose use USD. Executable evidence uses §16 precision.

### 1. Lost credit acknowledgement

Use FC-003b from the [four-case ADR 0001 fixture](../../contract/fixtures/adr0001-unknown-recovery-cases.json). Send 100.

| Checkpoint | Source | Destination | Observation |
|---|---:|---:|---|
| Opening | 1,000 | 500 | Ready |
| Debit applied | 900 | 500 | In progress |
| Credit applied, acknowledgement lost | 900 | 600 | `UNKNOWN` with `RETRY_CREDIT` |
| Resolve original transfer | 900 | 600 | `COMPLETED` |
| Resolve again | 900 | 600 | `COMPLETED` |
| Replay original command | 900 | 600 | Original completed transfer |

Verify one debit, one credit, zero reversals and one applicable settlement. Status lookup must find the original credit without sending a new one. Immediate success without the required uncertainty fails this branch.

### 2. Case F, unsuccessful checkout after a lost reversal reply

```mermaid
sequenceDiagram
    participant S as Store
    participant F as FinSim
    participant A as Buyer bank
    participant B as Merchant bank
    S->>F: Confirm order for USD 50
    F->>A: Debit 50
    A-->>F: Applied
    F->>B: Credit 50
    B-->>F: Rejected
    F->>A: Reverse original debit
    A--xF: Applied, reply lost
    Note over F,A: Reversal status unavailable
    F-->>S: Uncertain outcome
    S->>F: Retry original confirmation
    F-->>S: Original receipt
    S->>F: Confirm with different key
    F-->>S: Existing attempt or conflict
    Note over F,A: Restore status lookup
    F->>A: Query original reversal
    A-->>F: Confirmed
    S->>F: Inspect after repeated resolution and release
    F-->>S: Rejected attempt, zero reserved
```

| Checkpoint | Buyer bank | Merchant bank | Platform reservation |
|---|---:|---:|---:|
| Opening | 100 | 20 | 0 |
| Authorization | 100 | 20 | 50 |
| Debit applied | 50 | 20 | 50 |
| Credit rejected | 50 | 20 | 50 |
| Reversal applied, reply lost | 100 | 20 | 50 |
| Confirmation retried while unresolved | 100 | 20 | 50 |
| Reversal confirmed and safe release completed | 100 | 20 | 0 |

Preserve `UNKNOWN` with `REVERSE_DEBIT`, the original operation and the full hold while evidence is inconclusive. Retry once with the original confirmation key and once with a different key for the same order. Neither admits replacement work. Restore status lookup and resolve twice. Both resolutions return `REJECTED`. Inspect authorization separately until the protected remainder is safely released. Stop before another purchase.

Verify one applied debit, zero applied merchant credits, one reversal and zero net change on each account. Require zero successful capture journals, successful collections, `PAID` events, fulfilment decisions and shipping jobs across the order.

For FC-023 repeat the controlled financial sequence on fresh fixtures. For FC-024 interrupt the actual recovery worker after the lost reply, retain the original work, restart before the retries and verify continuity separately for each required client. A recorded restart marker supplies no termination proof.

### 3. Identical balances conceal duplicate effects

| Observation | Expected | Defective |
|---|---:|---:|
| Opening buyer balance | 100 | 100 |
| Applied debits | 1 | 2 |
| Applied reversals | 1 | 2 |
| Applied merchant credits | 0 | 0 |
| Closing buyer balance | 100 | 100 |
| Closing merchant balance | 20 | 20 |

The second debit is the earliest divergence when observed at its application barrier. Reproducing this history three times leaves the financial verdict `FAIL`. If the probe supplies only final counts, identify the first supported checkpoint and do not invent a timestamp.

### 4. Case B, missed notification and duplicate delivery

Collect 50 successfully. Suppress first delivery. Let the store inspect confirmed version 4 and commit one eligible decision. Deliver the same logical success event twice with distinct delivery IDs. Then deliver version 3.

Require one collection, one logical success event, two observed deliveries in the duplicate sequence, one decision, one shipping job, zero recollections and zero regressions. Verify the receiver separately where required. In the linked refund variant return 15 once. Verify balances 65 and 55, with signed deltas −35 and +35.

### 5. Case C, competing refunds

Collect 50 and complete a return of 15. Release independent requests for 25 and 20 against capacity 35.

```mermaid
flowchart TD
    C["Capacity 35"] --> W{"Controlled winner"}
    W -->|25| A["Reserve 25, remaining 10"]
    W -->|20| B["Reserve 20, remaining 15"]
    A --> AR["Reject competing 20"]
    B --> BR["Reject competing 25"]
    AR --> V["Verify one new claim and no excess return"]
    BR --> V
```

Force both branches separately. When the 25 reply disappears, keep 10 available until the outcome is known. Also start from a fresh collection and submit a 15 refund with the same `businessRef` and a new key. Recover the original refund for equivalent input, conflict on changed input and preserve capacity 35. Two distinct references for 15 each can succeed, leaving 20.

### 6. Case D, deadline and adjustment boundaries

Open a dispute on January 1 at 00:00 UTC with the seven-day response profile. Execute separate branches one supported tick before January 8 at 00:00 UTC, at equality and one tick after. Only the first response is timely. Exercise overdue timer restart separately. Verify one applicable decision with actor, sequence, rule, reason and evidence.

In the capacity branch collect 50, contest 20, reject a refund of 35 and return 30. Award the claim. Hold the 20 while adjustment status is uncertain. Posting once returns balances to 100 and 20 with zero remaining capacity. Repeat the decision under equivalent and different keys without duplicate movement. In the alternative rejection branch release 20. Correct a proven chargeback with a new linked record and retain the entitlement restriction.

### 7. Incompatible recording

A legacy recording contains a seed and draw count for a mixed stream, without the exact cursor or complete ordered operations and bounds. The requested profile requires exact continuation. Reject before dispatch.

```json
{
  "status": "REJECTED",
  "reason": "INCOMPATIBLE_RANDOM_STATE",
  "financialCommandsDispatched": 0,
  "diagnostic": "Exact generator continuation cannot be established."
}
```

Allow authorized historical inspection if the artifact is safe to read. Do not approximate the missing state.

## Alternatives considered

| Approach | Benefit | Decision and trade-off |
|---|---|---|
| Seed alone | Compact input | Reject for general replay. Draw history, participant behaviour and scheduling remain unknown. |
| Compare closing balances only | Cheap verification | Reject. Duplicate compensated effects and unsafe releases can be invisible. |
| Restore the platform database | Convenient local restart | Reject for end-to-end replay. Independent banks, callbacks and store state remain outside the restore. |
| Raw HTTP playback | Useful protocol diagnostics | Restrict to explicitly controlled profiles. It cannot establish independent applications. |
| Event sourcing throughout | Rich internal history | Defer. Requires broad redesign and still needs external evidence. |
| Complete thread-schedule capture | Detailed reconstruction | Reject for M3. Cost and implementation coupling exceed the required causal guarantees. |
| Kafka recording infrastructure | Distributed collection | Defer until measurements justify new operational dependencies. |
| Executable scenario scripts | Flexible scenarios | Reject. Untrusted inputs must not gain execution authority. |
| Versioned recordings, independent fixtures and evaluation | Portable reproduction, explicit limits and diagnosable financial failures | Adopt. Requires provisioning, compatibility and evidence management. |

## Consequences

Developers can share a synthetic failure, distinguish the source defect from a regression and inspect where a replay diverged. The same verification approach applies to merchant applications, independent banks, conformance exercises and teaching fixtures. Reports can communicate incomplete evidence without claiming unsupported guarantees.

Costs include fresh environments, three required repetitions, larger immutable artifacts, instrumentation overhead and maintaining compatible readers. Some participants lack independent observations. Sanitization may remove data essential to reconstruction. Such limitations must constrain the allowed profile and verdict.

### Migration and rollback

1. Preserve `finsim/scenario/v1`, legacy CLI behaviour, the four participant operations and current financial evidence v1.
2. Publish the recording schema and compatibility corpus separately. Introduce additive Flyway migrations using the next available versions. Test clean installation, populated upgrades, old clients and startup with writers disabled.
3. Deploy compatible readers before writers. Enable inspection, bounded recording, stub replay, independent participant execution and finally eligible application profiles under separate controls.
4. Verify release evidence and performance before broad enablement. On rollback stop new admission, drain or quarantine active work and retain original bindings, unresolved obligations and failed evidence.
5. Keep compatible recovery readers and workers until active work is complete or explicitly quarantined. Reverting a binary cannot reverse a participant effect. Never roll back financial history by restoring only one database.

### Locked rules

Preserve all twelve [roadmap rules](../roadmap.md). Use adapters and declared capabilities. Keep mutations idempotent, reconcile uncertainty before another effect, balance every journal and conserve value. Preserve monotonic finality, append corrections and keep disputes separate from original payments. Label synthetic provenance, version deterministic decisions, disclose fidelity changes and prevent uploaded code execution. No rule is relaxed.

## Verification

Each RP identifier defines an obligation. All start as **UNRUN** for each candidate until supported by eligible evidence. Several obligations may share a parameterized test. Preserve independent reports for different guarantees.

### Recording and integrity

| ID | Required observation |
|---|---|
| RP-001 | Existing scenario YAML parses and executes unchanged. |
| RP-002 | Existing scenario JSON parses and executes unchanged. |
| RP-003 | Offline verification retains two isolated runs and its existing comparison. |
| RP-004 | Combined legacy `--live` and `--verify-replay` is rejected before dispatch. |
| RP-005 | A supported sealed bundle survives export and import without automatic execution. |
| RP-006 | Duplicate keys at any JSON depth are rejected before binding. |
| RP-007 | Unsupported format versions are refused. |
| RP-008 | Missing required input artifacts prevent execution. |
| RP-009 | Altered artifact contents fail integrity checks. |
| RP-010 | Conflicting artifact identities or bindings are invalid. |
| RP-011 | Traversal, absolute paths, symlinks and alias collisions are refused. |
| RP-012 | Executable content and arbitrary destinations are refused. |
| RP-013 | Every exported simulated entity preserves synthetic provenance. |
| RP-014 | Interrupted capture seals only with a verified boundary and explicit gaps. |
| RP-015 | A derived revision cannot overwrite sealed content or its lineage. |

### Determinism and ordering

| ID | Required observation |
|---|---|
| RP-016 | Ordered Java draws match the pinned reference stream. |
| RP-017 | Mixed bounded integer and double calls preserve bounds and rejection sampling. |
| RP-018 | Multiple snapshots and zero-draw checkpoints restore exact cursors. |
| RP-019 | A proven double-only legacy stream upgrades with matching suffix. |
| RP-020 | Unverifiable mixed state is refused before financial work. |
| RP-021 | Demo and Java report their actual engines and effective seeds. |
| RP-022 | Stage-specific loss before and after processing gives the intended distinct effects. |
| RP-023 | Consumption and draw counts agree before and after each evaluation. |
| RP-024 | Undefined overlapping precedence prevents dependent execution. |
| RP-025 | Once #322 lands, equal timestamps, wildcards and replacement survive repeated restore. |
| RP-026 | Cycles, missing predecessors and impossible barrier releases are rejected. |
| RP-027 | Unrelated concurrent work retains its partial order. |
| RP-028 | Commit markers prove required progress before release, including FC-025a–c. |
| RP-029 | UTC instants and deadline ticks survive serialization without loss. |
| RP-030 | Virtual advances cannot expire operational leases or credentials. |

### Identity and financial effects

| ID | Required observation |
|---|---|
| RP-031 | Scoped identities remain bijective and retain their parents. |
| RP-032 | Equivalent key reuse preserves identity. Payload or operation conflicts add no effect. |
| RP-033 | A new key cannot hide replacement work during uncertainty. |
| RP-034 | A duplicate applied debit fails at the financial check. |
| RP-035 | A duplicate applied credit fails. |
| RP-036 | An extra reversal fails even when closing balances agree. |
| RP-037 | A second balanced journal for the same effect fails. |
| RP-038 | A posting to a different account fails despite conserved totals. |
| RP-039 | Preserve signed fractions down to `-0.00000001` and canonical zero. |
| RP-040 | Reject unsupported precision without client rounding or movement. |
| RP-041 | Compare each currency separately and reject currency substitution. |
| RP-042 | Detect an early release while a hold remains protected. |
| RP-043 | Preserve required intermediate uncertainty, pending action and review flag. |
| RP-044 | Repeated resolution adds no movement or journal. |
| RP-045 | Order-wide observations expose new operations outside the original key. |

### Commerce, delivery and cases

| ID | Required observation |
|---|---|
| RP-046 | Case A loses the credit reply. Verify one debit, credit, capture journal and eligible fulfilment after resolution. |
| RP-047 | Case B tolerates missed, duplicated and older deliveries without regression. |
| RP-048 | Duplicate local fulfilment decisions fail independently of receiver state. |
| RP-049 | A pending adverse receipt blocks unsafe shipment. Exercise the remote-change race separately. |
| RP-050 | A committed checkpoint and pending receipt survive the no-redelivery branch. |
| RP-051 | Case C forces each winner in a separate controlled branch. |
| RP-052 | Same, conflicting and distinct refund references preserve business identity. |
| RP-053 | Competing refunds and disputes never exceed shared principal. |
| RP-054 | Case D preserves earlier claims in either admission order. |
| RP-055 | Test before, at and after a deadline, plus overdue recovery. |
| RP-056 | An awarded but uncertain adjustment keeps its obligation and protection. |
| RP-057 | A single linked correction preserves history and blocks unsafe capacity reuse. |
| RP-058 | Case E uses an independent complete half-open window. Repeat, change and corrupt an import. |
| RP-059 | Verify all six statement classifications, ambiguous candidates, review history and no resulting movement. |
| RP-060 | Case F preserves the hold, both retry identities, two resolutions and zero order-wide success effects. |

### Isolation and operations

| ID | Required observation |
|---|---|
| RP-061 | No command can reach the originating environment. |
| RP-062 | Each required branch has three independently provisioned repetitions. |
| RP-063 | Two parallel jobs safely reuse business references and keys. |
| RP-064 | Stores, clocks, bank state, cursors, faults and inboxes stay isolated. |
| RP-065 | A stale generation or superseded worker cannot dispatch or complete. |
| RP-066 | Prior-run events are quarantined without checkpoint movement or shipment. |
| RP-067 | Attached commerce blocks snapshot, reset and restore. Failed activation blocks dispatch. |
| RP-068 | Missing recovery identity blocks unsafe continuation and preserves evidence. |
| RP-069 | Cancellation prevents new admission and preserves uncertain work. |
| RP-070 | Worker takeover after dispatch observes the original effect before progressing. |
| RP-091 | Combined cancellation and worker takeover (§26): after dispatching an operation with a lost response, requesting cancellation, and letting cleanup enter `BLOCKED` because the original outcome is unavailable, a second worker takes over after lease expiry and `POST /replays` is retried with the original admission key and payload — assert the retry returns the original job ID, resumes cancellation cleanup only (no new fixture or financial dispatch), keeps the uncertain outcome visible until reconciled, and returns `409` if the key is reused with a changed payload. |
| RP-071 | A simulated interruption cannot satisfy process termination. |
| RP-072 | Original-operation recovery proves continuity separately from recorded replay. |
| RP-073 | A populated upgrade retains compatible recordings and work. |
| RP-074 | Rollback preserves a compatible path for an active execution. |
| RP-075 | Quarantine and retention preserve unresolved evidence and expose expired proof. |

### Evaluation and compatibility

| ID | Required observation |
|---|---|
| RP-076 | Report the first supported causal divergence with expected and observed references. |
| RP-077 | Retain all incomparable earliest disagreements in stable display order. |
| RP-078 | Substitution of trusted expectations is invalid before financial evaluation. |
| RP-079 | Missing required proof without contradiction yields INCOMPLETE. |
| RP-080 | A proven financial contradiction overrides unrelated missing evidence. |
| RP-081 | A valid plan without execution remains UNRUN. |
| RP-082 | An illustrative report cannot count as execution evidence. |
| RP-083 | Equivalent regenerated IDs pass. Broken references and alias collapse fail. |
| RP-084 | FC-026 accepts complete legal tuples and rejects mixed outcomes. |
| RP-085 | Failed attempts survive reruns. Selection cannot hide a prior failure. |
| RP-086 | A compatible migration preserves original content, meaning and revision history. |
| RP-087 | Deny unauthorized operators, wrong scopes and merchant control access. |
| RP-088 | Synthetic secret markers are absent from exports, diagnostics and traces. |
| RP-089 | Measure baseline, recording and evaluation overhead under matched workloads. |
| RP-090 | Verify both HTTP clients, existing CLI, participant contract and module boundaries. |

### Test approach

Use JUnit and property-based tests for manifest parsing, compatibility, generator suffixes, scheduling graphs, identity mapping and evaluator rules. Use PostgreSQL Testcontainers for durable claims, fencing, transaction boundaries, migrations and rollback. Use controlled Spring Boot integration fixtures for fault injection and independent supervisors for process death. Preserve the Java, Python, Node.js and Go participant profiles and report stubs separately.

Run the four ADR 0001 fixtures independently of the USD 100/20 checkout cases. Keep the 16 directed rotation experiments inside the 48 cross-language combinations. Count same-language variants, repetitions, restart and application profiles separately. The schedule is a proposed coverage plan, not an assertion that every PR must run the full matrix.

For RP-034, RP-037 and RP-038 introduce one defect per synthetic run under a fixed trusted plan. Preserve valid observation artifacts so each reaches its intended financial assertion and fails there. For RP-078 tamper only with the submitted expectation. Require rejection before financial comparison. Exercise the browser separately for Demo preview, deliberate execution, inaccessible prior sessions, keyboard use and exact diagnostics.

### Requirements traceability

| Requirement | Decisions | Verification |
|---|---|---|
| FR-22 recording | 5–12, 22 | RP-005–030 |
| FR-23 comparison | 13–21, 25 | RP-031–060, RP-076–086 |
| FR-24 run boundaries | 13, 15, 26 | RP-061–075 |
| NFR-01 correctness | 15–18 | RP-031–060 |
| NFR-02 recovery | 15, 26 | RP-065–075 |
| NFR-03 repeatability | 8–12, 19–21, 25 | RP-016–030, RP-062, RP-076–086 |
| NFR-04 isolation | 13–14 | RP-061–067 |
| NFR-05 data and access | 22–23 | RP-006–013, RP-087–088 |
| NFR-06 compatibility | 2, 21 | RP-001–004, RP-073–074, RP-086, RP-090 |
| NFR-07 performance | 27 | RP-089 |
| NFR-09 operation history | 20, 25–27 | RP-068–085 |
| FC-023 | 5–28 | Required recorded replay profiles, deliberate divergence and isolation |
| FC-024 | 15–18, 25 | RP-060, RP-071–072 and a separate restart report |
| FC-025a–c | 8, 13, 19 | RP-028 with route, shared institution and outage barriers |
| FC-026 | 8, 19, 25 | RP-084 |
| ADR 0014 LC-046–049, LC-056–064 | 13, 15, 20, 25 | RP-061–067, RP-071–072, RP-076–081 |

### Documentation alignment

Before enablement reconcile the [vision](../product-vision.md), [glossary](../glossary.md), [financial domain model](../financial-domain-model.md), [sandbox architecture](../architecture/application-sandbox.md), [requirements](../requirements/m3-application-sandbox.md), [design](../design/m3-application-sandbox.md) and [transition plan](../architecture/transition-plan.md).

Link the accepted decision to the [financial correctness matrix](../testing/financial-correctness-matrix.md), [test strategy](../testing/m3-test-strategy.md), [traceability register](../requirements/m3-traceability.md) and [evidence specification](../testing/financial-evidence-report.md). The [competitive review](../research/competitive-architecture-review-2026-12.md) motivates independent verification. It grants no implementation authority.

Coordinate deliberate Cockpit import with [#201](https://github.com/mhnuk2007/finsim/issues/201), sanitized Demo export with [#317](https://github.com/mhnuk2007/finsim/issues/317) and rule precedence with [#322](https://github.com/mhnuk2007/finsim/issues/322). Preserve their M2 scopes. Publish approved contracts, runbooks, client examples, performance results and limitations before release.

## Decision requested

Adopt the 28 decisions above for recorded replay. Require fresh isolated execution, independent financial expectations, explicit compatibility and reproducible first-divergence diagnostics. Retain separate evidence for process continuity. Review the domain dependencies, authority boundaries and evidence gaps before approval. This proposal does not adopt the broader roadmap or authorize runtime changes.
