# ADR 0016: Statements and reconciliation

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-05 at 04:59:00 UTC, seven full days after [PR #471](https://github.com/mhnuk2007/finsim/pull/471) opened on 2026-12-29 at 04:59:00 UTC.
- **Target:** M3D–M3E, subject to the applicable decisions under [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A participant reports a USD 14 credit where FinSim records USD 15. Another reference identifies two plausible payments. A statement omits a debit. The same file arrives twice. Operators need to explain each difference, establish whether both sources were complete and show exactly what changed after investigation.

An apparent difference may reflect a lost acknowledgement, a pending return, a different account perspective, a late posting or an incomplete export. A balanced journal can still credit the wrong account. Counting rows or comparing net amounts alone misses these failures.

At [48cb312](https://github.com/mhnuk2007/finsim/tree/48cb312b8eaca5ad71e496610865df7fde48f5c6), the [current contract](../../contract/finsim-v1.openapi.yaml) does not expose this statement workflow. The [ledger](../architecture/ledger.md) and [ADR 0006](0006-ledger-read-api.md) provide the inspection model. The [M3 requirements](../requirements/m3-application-sandbox.md) and [design](../design/m3-application-sandbox.md) define independent statements, atomic validation, repeatable matching and review history.

Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for uncertainty, [ADR 0004](0004-card-authorization-lifecycle.md) for capture and linked transfers, and [ADR 0005](0005-simulation-snapshot-reset-restore.md) for lifecycle. Reconcile the following proposals with their adopted revisions before acceptance.

| Dependency | Constraint |
|---|---|
| [ADR 0010 #459](https://github.com/mhnuk2007/finsim/pull/459) | Observe the original durable operation. Retain uncertainty and original identifiers |
| [ADR 0011 #460](https://github.com/mhnuk2007/finsim/pull/460) | Preserve intent, attempt, confirmed collection and fulfilment boundaries |
| [ADR 0012 #461](https://github.com/mhnuk2007/finsim/pull/461) | Use private module internals, short transactions and fenced repair |
| [ADR 0013 #464](https://github.com/mhnuk2007/finsim/pull/464) | Publish scoped events atomically and tolerate repeated delivery |
| [ADR 0014 #467](https://github.com/mhnuk2007/finsim/pull/467) | Pin original context, fence workers and isolate evidence across lifecycle changes |
| [ADR 0015 #470](https://github.com/mhnuk2007/finsim/pull/470) | Protect shared return capacity and preserve unresolved claims |

## Decision

### 1. Compare independent evidence without financial authority

Reconciliation records what two sources say about the same account over a defined interval. It owns imported evidence, comparisons, findings and reviews. The financial owner retains authority over every posting and operation.

```mermaid
flowchart TD
    A["Independent synthetic statement"] --> B["Validate and retain"]
    C["Owner exports"] --> D["Freeze eligible evidence"]
    B --> E["Compare by profile"]
    D --> E
    E --> F{"Sufficient evidence?"}
    F -->|Yes| G["Classify and explain"]
    F -->|No| H["Record gaps"]
    G --> I["Publish comparison"]
    H --> I
    I --> J["Investigate discrepancies"]
    I --> K["Independent verification"]
```

| Invariant | Required property |
|---|---|
| RI-01 | Preserve the accepted source and normalized rows immutably |
| RI-02 | One malformed row admits zero rows |
| RI-03 | Identical reimport creates no new result, case or event |
| RI-04 | Changed content under an existing statement identity conflicts |
| RI-05 | Matching and review cannot move funds |
| RI-06 | Reconciliation cannot write or edit journals |
| RI-07 | Automatic matching requires one uniquely eligible pairing |
| RI-08 | Distinct movements cannot consume the same effect in the comparison |
| RI-09 | Preserve every plausible candidate when uncertain |
| RI-10 | Missing classifications require complete coverage on both sides |
| RI-11 | Unavailable evidence never proves absence |
| RI-12 | Compare exact money from the same account perspective |
| RI-13 | Retain the rule version and rationale behind every result |
| RI-14 | Trace each case to immutable evidence and findings |
| RI-15 | Append reviews without rewriting history |
| RI-16 | A review cannot establish payment finality |
| RI-17 | A lifecycle change cannot retarget a comparison |
| RI-18 | Repeated processing cannot duplicate an investigation |
| RI-19 | Corrections retain the original evidence and decision history |
| RI-20 | Admit only authorized, scoped, synthetic evidence |

### 2. Separate profiles from checkout

| Profile | Scope and activation |
|---|---|
| `PARTICIPANT_ACCOUNT` | Required transfer-only baseline under the [roadmap](../roadmap.md). Compare eligible account movements independently of merchant checkout |
| `MERCHANT_COLLECTION` | M3D when enabled. Link an eligible movement to the confirmed collection and original attempt |
| `MERCHANT_RETURN` | M3D when enabled. Distinguish the refund, claim, sibling transfer and compensation |
| `DISPUTE_ADJUSTMENT` | M3E under the dispute decision. Link each posted adjustment and correction separately |
| `INSTITUTIONAL_SETTLEMENT` | Deferred to proposed M6. No clearing or institutional finality claim here |

Version each profile's reference namespace, account roles, eligible effect kinds, currency set, clocks, identity strength, coverage proofs and lifecycle rules. Freeze the selected revision. Reject unsupported profiles. Derive merchant ownership through trusted bindings, never from arbitrary reference text. Transfer fixtures must work without a store, merchant event stream or shipment.

### 3. Use a versioned JSON statement first

Propose `contract/reconciliation/statement-v1.schema.json` for the implementation PR. One document covers one registered source, profile, account and window, with explicit currency partitions. A later CSV adapter must produce the same typed document and diagnostics before admission.

```json
{
  "schemaVersion": 1,
  "provenance": "SYNTHETIC",
  "statementId": "ST-42",
  "sourceId": "bank-b-export",
  "profile": "PARTICIPANT_ACCOUNT",
  "account": {"institutionId": "bank-b", "accountReference": "ACC-2"},
  "window": {
    "fromInclusive": "2026-12-01T00:00:00Z",
    "toExclusive": "2026-12-02T00:00:00Z",
    "timeBasis": "VIRTUAL_FINANCIAL_TIME"
  },
  "coverage": {"status": "COMPLETE", "currencies": ["USD"]},
  "rows": [
    {
      "rowId": "R1", "sourceMovementId": "MOV-1", "reference": "T1",
      "direction": "CREDIT", "money": {"amount": "50.00000000", "currency": "USD"},
      "bookedAt": "2026-12-01T09:00:00Z"
    }
  ]
}
```

This single-row example is separate from Scenario E. Require every illustrated field except `sourceMovementId`. Permit versioned optional original transaction, collection, refund, reversal and adjustment identifiers, correction lineage and control totals. Validate all supplied fields. A source declaration of `COMPLETE` is a claim to verify. Accept `PARTIAL` with explicit limitations.

### 4. Establish provenance before matching

Register each source in the trusted fixture manifest. Bind it to an environment, original run, owner, permitted accounts, profile, producer, export method and evidence policy. Authenticate the operator separately. Record the generating component, build, persistence boundary, clock and artifact digest. A payload label alone cannot establish independence.

```mermaid
flowchart TD
    A["Operator and fixture"] --> B{"Source and account authorized?"}
    B -->|No| C["Reject"]
    B -->|Yes| D{"Origin verified?"}
    D -->|Independent export| E["Eligible for independent comparison"]
    D -->|Controlled fixture| F["Use declared test scope"]
    D -->|Self-derived| G["Diagnostic only"]
    D -->|Unknown| H["Reject untrusted source"]
```

An independently authored oracle fixture may exercise the matcher. A scripted participant cannot establish independent bank execution. A copy of the internal postings under test cannot prove agreement with an external source. Keep diagnostic inputs isolated from operational cases, merchant events and capacity decisions.

### 5. Give each identity one purpose

Define `R = (environmentId, originalSimulationRunId, sourceId)`. In this scope a registered source has one immutable owner binding. Allocate a distinct source identity when a namespace is shared across owners. Preserve the merchant scope from ADR 0010 where applicable.

| Identity | Meaning |
|---|---|
| Command | Authenticated scope, operation and idempotency key, bound to one canonical request |
| Statement | `R + statementId` identifies one immutable source document. `statementRecordId` is the opaque internal resource ID |
| Row | Statement record and `rowId`. Preserve source sequence independently |
| Movement | Source namespace, account and trusted movement identity under the profile. A row ID alone cannot prove a movement |
| Effect | Owner namespace, original run and immutable posting or movement ID, including leg where needed |
| Comparison | Statement record, frozen evidence revision and rule revision, including profile and algorithm |
| Finding | Comparison and stable finding identity, with source rows and effect links |
| Discrepancy | Scoped `findingKey` identifying the same underlying anomaly across comparisons |
| Review | Case ID, immutable review ID and scoped command key |

Use typed, length-delimited identities. Keep full components for equality checks. A digest collision must never merge distinct evidence. Include anomaly kind, perspective and proven movement or effect identity in `findingKey`. For ambiguous evidence retain the complete candidate set and row context. If continuity cannot be established, preserve distinct cases with related links. Generation, lease epoch and worker ID never expand business uniqueness.

### 6. Validate atomically

Enforce transport limits before buffering. Reject malformed encoding, duplicate JSON member names before binding, unsupported versions, unexpected fields, missing values, invalid identifiers, duplicate row IDs, invalid or out-of-window times, money errors and inconsistent declared counts or totals. Require unique supported currency partitions. Check totals per currency and direction using the declared source-row convention, preserving repeated rows.

```mermaid
flowchart TD
    A["Limit and parse"] --> B["Check envelope and scope"]
    B --> C["Validate every row and controls"]
    C --> D{"Valid document?"}
    D -->|No| E["Bounded diagnostics and zero admitted rows"]
    D -->|Yes| F["Fingerprint typed input"]
    F --> G{"Identity check"}
    G -->|New| H["Atomic admission"]
    G -->|Identical| I["Original receipt"]
    G -->|Changed| J["Conflict"]
```

Validate before TX-A and recheck mutable permissions and lifecycle inside it. Reject the whole document on any invalid row. Persist no statement, accepted rows, comparison work, case, guard or event for a rejection. A restricted rejection audit may retain safe metadata. Use zero-based row indexes and indicate diagnostic truncation.

```json
{
  "code": "INVALID_REQUEST",
  "acceptedRows": 0,
  "errors": [{"rowIndex": 1, "field": "money.amount", "reason": "EXCESS_PRECISION"}],
  "truncated": false
}
```

### 7. Make reimport inert and corrections explicit

Canonicalize validated typed data with a versioned encoder. Normalize equivalent exact decimals, offsets, object member ordering and defined sets. Preserve opaque identifiers, case, row order, optional links and coverage claims. Retain original accepted synthetic content and the canonical representation. No silent trimming or rounding.

| Input | Outcome |
|---|---|
| New key and statement | Admit once, return `202` and the original comparison reference |
| Same command, equivalent content | Replay the original receipt, including its original status |
| New key, same statement and content | `200` with existing resource and original comparison reference. Bind the new receipt only |
| Same key with changed request or same statement with changed content | `409` without mutation |
| Corrected source | Require a new statement identity and explicit supersession link to the scoped original |
| New evidence or rules | Explicit comparison command with a new frozen revision. Repeated tuple returns the existing comparison |

Resolve concurrent inserts through uniqueness and a fresh read after rollback of the losing transaction. Compare canonical content before replay. Reject cross-scope, cyclic or incompatible correction links. A correction cannot silently close a case. A retry cannot select a newer snapshot.

### 8. Preserve exact money and direction

Require a positive decimal string with one to fourteen integer digits, no redundant leading zeros and up to eight fractional digits. Reject zero, signs, exponents, JSON numbers, whitespace, excessive scale even with trailing zeros and lossy conversion. Validate currency as a supported three-letter uppercase code. Normalize to eight places with `BigDecimal` and persist individual amounts as `NUMERIC(22,8)` after validation. Use wider exact accumulators for totals.

```java
private static final Pattern AMOUNT =
    Pattern.compile("(?:0|[1-9][0-9]{0,13})(?:[.][0-9]{1,8})?");

static BigDecimal parseAmount(String raw) {
    if (raw == null || !AMOUNT.matcher(raw).matches()) {
        throw new IllegalArgumentException("Invalid statement amount");
    }
    BigDecimal value = new BigDecimal(raw);
    if (value.signum() <= 0) {
        throw new IllegalArgumentException("Expected a positive amount");
    }
    return value.setScale(8, RoundingMode.UNNECESSARY);
}
```

Require a JSON string token before invoking this illustrative Java 21 helper. For the statement account a credit adds value and a debit subtracts it. Translate ledger-side direction through the versioned account-role mapping. Reject an unknown perspective. Never invert the sign twice, convert currencies, net opposite legs or use a tolerance.

### 9. Define complete half-open windows

Use `fromInclusive <= bookedAt < toExclusive` with a strictly increasing interval, explicit UTC offset and lossless normalization to UTC. Reject unsupported timestamp precision before storage. Adjacent days share an endpoint without sharing a posting. Preserve the original timestamp and clock basis.

ADR 0006 filters `postedAt` from `journal_entries.created_at` with inclusive `to`. For that basis an adapter must exclude the exact upper endpoint after reading a stable export. For `VIRTUAL_FINANCIAL_TIME` select by `virtualTimestamp` through the owner. A wall-clock range cannot bound virtual postings. Never guess missing virtual time or subtract an arbitrary tick.

Verify source and internal coverage independently for the same scope, account, profile, currency, basis and window. Require authoritative closure or a declared complete as-of cut, verified bounds, sequence continuity where applicable and consistent controls. A complete empty export is meaningful. A missing page, expired snapshot, unavailable source, unverified declaration or open partition prevents absence claims there.

### 10. Freeze evidence before comparison

Pin the source record, owner export IDs, revision vector, rule versions, effective cut, coverage proofs, expected and observed page counts, eligibility decisions, pending operations and provenance. Capture immutable pages under a stable owner snapshot or a proven committed prefix with versioned rows. Offset pagination against live data, the largest allocated ID and the newest timestamp alone cannot certify completeness.

```mermaid
flowchart TD
    A["Pinned source"] --> E["Check comparable cuts"]
    B["Owner snapshot"] --> C["Read stable pages"]
    C --> D["Verify continuity and scope"]
    D --> E
    E --> F{"Required partition complete?"}
    F -->|Yes| G["Compare eligible postings"]
    F -->|No| H["Preserve observations and gap"]
    G --> I["Seal evidence revision"]
    H --> I
```

Admit committed posted legs defined by the profile. Exclude holds, pending commands, fixture equity and unrelated opening entries from posted movement matching unless explicitly part of the profile. Retain exclusion reasons and reversal links. Keep relevant nonterminal operations as contextual evidence. Where they can explain a gap, defer the affected absence decision. A late or backdated posting requires a new comparison. Keep earlier cuts available.

### 11. Match deterministically by scoped identity

Partition by original authority, account perspective, eligible role, reference namespace and time basis. Build candidate groups by scoped original reference and applicable strong links. Use trusted movement, transfer, refund or adjustment bindings where available. A contradictory strong identity must never fall back to a convenient weaker reference. Record link conflicts or insufficient evidence explicitly.

Compare direction, currency and exact amount **after** finding candidates. A proven same-account identity can reveal a currency conflict across declared partitions. Never consume an effect from an unrelated account, owner or run. Include all plausible candidates and the reason for excluding each rejected candidate. Preserve rule IDs, field comparisons and evidence links. Stable sorting controls presentation only.

```mermaid
flowchart TD
    A["Scoped rows and effects"] --> B["Identify proven repeats"]
    B --> C["Build candidate graph"]
    C --> D{"Competing identities?"}
    D -->|Yes| E["Preserve ambiguity"]
    D -->|No| F{"Unique pair?"}
    F -->|Yes| G{"Compared fields agree?"}
    G -->|Yes| H["Matched"]
    G -->|No| I["Conflicting"]
    F -->|No| J{"Both sides complete and closed?"}
    J -->|Yes| K["Missing on one side"]
    J -->|No| L["Evidence gap"]
```

### 12. Distinguish repeated observations from duplicate movements

Duplicate `rowId` values invalidate a document. Distinct rows repeating the same trusted business movement and consistent material facts form one group. Select the representative by source sequence then row ID. Link every additional observation to it as `DUPLICATE`. Exclude repeated observations from effect allocation. A duplicate observation does not prove a second debit occurred.

Conflicting facts under one trusted movement identity require conflict review for the group. Preserve all variants and affected effects. Equal amounts, timestamps or shared collection references alone never prove duplication. Separate refund transaction IDs may legitimately return the same amount. Across overlapping statements link repeated observations to the same movement without adding economic effects or treating overlapping coverage itself as a duplicate anomaly.

### 13. Use exactly six financial classifications

Evaluate connected components before allocating effects. Partition further only on proven independent identities. Preserve competing edges. Do not choose by arrival order, nearest timestamp, amount alone or a greedy first match.

| Classification | Evidence required |
|---|---|
| `MATCHED` | Unique eligible row and effect in both directions, with agreeing fields |
| `MISSING_INTERNAL` | External movement only, complete comparable sources and no plausible internal effect |
| `MISSING_EXTERNAL` | Internal effect only, complete comparable sources and no plausible statement row |
| `DUPLICATE` | Additional observation of a proven repeated movement under §12 |
| `CONFLICTING` | Established identity with inconsistent material facts. Preserve expected and observed values |
| `AMBIGUOUS` | Multiple plausible pairings or indistinguishable competing observations with no unique assignment |

An ambiguous T3 with two indistinguishable effects produces one finding containing both candidates. Neither effect is independently missing. A conflict also accounts for both sides. Preserve evidence links without a successful allocation. Account for every accepted row and eligible effect through a finding or documented gap. Reusing an effect across **revisions** is legitimate historical observation. Within one comparison only one distinct movement may receive its match.

### 14. Keep execution, coverage, assessment and verdict separate

| Dimension | Meaning |
|---|---|
| Execution | `QUEUED`, `RUNNING`, `COMPLETED` or `FAILED`. Failure exposes diagnostics without a partially published result |
| Coverage | Verified status per source and partition, including complete, partial, unavailable or unverified |
| Assessment | `FINAL_FOR_WINDOW` for a sufficiently evidenced cut, `PROVISIONAL` for relevant unsettled evidence, `INCOMPLETE` for missing required evidence |
| Classification | One of §13 for a supported finding. An evidence gap has a null classification and an explicit reason |
| Verification | Independently evaluated test verdict under §23 |

Incomplete takes precedence over provisional in the aggregate. Preserve individual reasons. A completed job can contain gaps. A final comparison can contain contradictions. Finality here applies only to the comparison at the stated cut. If a pending refund could account for an apparent omission, keep its affected conclusion provisional. Do not silently publish a clean result from empty or unavailable evidence.

### 15. Retain durable investigations

Persist immutable comparison inputs, candidates, reasons, differences and findings. Create or reuse a discrepancy for each actionable non-match. Keep gaps discoverable for follow-up without fabricating a financial classification. Link subsequent observations of the same anomaly to the original case. Preserve earlier results, review history and source supersession.

```mermaid
erDiagram
    STATEMENT ||--o{ SOURCE_ROW : contains
    STATEMENT ||--o{ COMPARISON : supports
    COMPARISON ||--o{ FINDING : explains
    FINDING ||--o{ CANDIDATE : retains
    FINDING ||--o{ CASE_LINK : records
    DISCREPANCY ||--|{ CASE_LINK : groups
    DISCREPANCY ||--o{ REVIEW : preserves
```

Store scoped identifiers, versions, detection and observation times, original context, evidence references, affected operation links, severity, reviewer history and the current case projection. An unchanged finding must not reopen a case merely because a comparison ran again.

### 16. Append reviews under optimistic concurrency

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> INVESTIGATING
    INVESTIGATING --> AWAITING_EVIDENCE
    AWAITING_EVIDENCE --> INVESTIGATING
    INVESTIGATING --> RESOLVED
    INVESTIGATING --> ACCEPTED_EXCEPTION
    RESOLVED --> OPEN: Material new evidence
    ACCEPTED_EXCEPTION --> OPEN: Material new evidence
```

Require authorized reviewer scope, expected case version, idempotency key, reason, outcome and scoped evidence references. Derive the actor from the authenticated synthetic identity. Record previous and new states, immutable review ID, revision and audit time. Verify key replay before checking the current version. Persist review, version advance and audit atomically. A losing concurrent reviewer receives a conflict and must reread. Correct a mistaken review by appending history.

Resolution records an explained discrepancy with supporting evidence. An accepted exception acknowledges a difference. Neither removes the finding, changes a verification verdict nor proves a payment succeeded. Reopening requires material evidence, recorded rationale and the same concurrency safeguards.

### 17. Keep correction with the financial owner

```mermaid
flowchart TD
    A["Discrepancy"] --> B{"Evidence sufficient?"}
    B -->|No| C["Request evidence"]
    C --> D["Observe original operation"]
    D --> B
    B -->|Yes| E{"Correction required?"}
    E -->|No| F["Record review"]
    E -->|Yes| G["Separate authorized owner workflow"]
    G --> H["Linked correction evidence"]
    H --> I["New comparison"]
    I --> F
```

No import, match, review or event can post money, submit a transfer, resolve `UNKNOWN`, alter a hold, consume or release a claim, authorize shipment, open a chargeback or rewrite a journal. An operator may refer evidence to an authorized owner. That owner independently validates the original operation, applies its own idempotency and correction rules and preserves linked history. A subsequent comparison observes the outcome.

### 18. Protect shared return capacity without inventing a return

Apply ADR 0015 §20 to trusted evidence of an unmanaged return, possible duplicate economic effect, incompatible amount or currency, corrected posting or other unsafe entitlement. Serialize a separate protective admission block with the collection and publish it atomically with the discrepancy. Preserve posted and reserved quantities. Withhold authoritative available capacity while protection applies.

For required return checks, record a pending admission fence **owned by each import** under the same coordination lock used by claim admission (never a single collection-level boolean). Check for any active pending check or substantive block before admitting a new claim. Retain an import's fence on interruption, missing evidence or failed comparison. On proven safe completion, clear only that import's pending check under the admission lock; reopen admission only when no other pending check or substantive block remains. A substantive block requires a separately approved entitlement rule to restore automatic admission. A review alone cannot clear it.

Restrict the block to implicated collections where proven. If attribution is uncertain, pause unsafe admissions in the smallest safely bounded owner scope and investigate. Never assign a guessed collection. A repeated export row alone does not prove excess value. Serialize admission and protection so the winner is observable. Do not recall an already committed effect. Continue safe observation and recovery of existing obligations.

### 19. Expose an operator interface

Proposed relative paths under `/api/v1/sandbox-ops` require operator authorization. Separate inspection, import, comparison and review permissions. The path ID for a statement is its internal record ID. All POST requests require an idempotency key and the bound lifecycle context. Finalize names, schemas and examples in OpenAPI before implementation.

| Method and path | Behavior |
|---|---|
| `POST /statements` | Validate and admit a synthetic document under §§3–7 |
| `GET /statements/{id}` | Inspect source metadata, coverage and comparison references |
| `GET /statements/{id}/rows` | Page authorized immutable source rows |
| `GET /statements/{id}/results` | Read findings and gaps pinned to one comparison |
| `POST /statements/{id}/comparisons` | Request a named new evidence or rule revision, return `202` or the existing resource |
| `GET /comparisons/{id}` | Inspect execution, cut, coverage, summary and failure reason |
| `GET /discrepancies` | Filter scoped cases by profile, reference, classification and review state |
| `GET /discrepancies/{id}` | Inspect candidates, linked findings and review history |
| `POST /discrepancies/{id}/reviews` | Append a version-checked review and return `201` with its identity |

Example admission receipt for Scenario E, followed by the published summary, one result and a later review request.

```json
{
  "statementRecordId": "sr-E", "statementId": "ST-E",
  "comparisonId": "cmp-E1", "execution": "QUEUED",
  "acceptedRows": 5, "provenance": "SYNTHETIC"
}
```

```json
{
  "comparisonId": "cmp-E1", "execution": "COMPLETED",
  "assessment": "FINAL_FOR_WINDOW", "coverage": {"source": "COMPLETE", "internal": "COMPLETE"},
  "rows": 5, "effects": 5, "findings": 6, "discrepancies": 5, "gaps": 0,
  "counts": {
    "MATCHED": 1, "DUPLICATE": 1, "CONFLICTING": 1,
    "AMBIGUOUS": 1, "MISSING_INTERNAL": 1, "MISSING_EXTERNAL": 1
  },
  "provenance": "SYNTHETIC"
}
```

```json
{
  "comparisonId": "cmp-E1", "discrepancyId": "case-T2",
  "classification": "CONFLICTING", "reason": "AMOUNT_MISMATCH",
  "reference": "T2", "rowIds": ["R3"], "candidateEffectIds": ["I2"],
  "internal": {"amount": "15.00000000", "currency": "USD"},
  "external": {"amount": "14.00000000", "currency": "USD"},
  "provenance": "SYNTHETIC"
}
```

```json
{
  "expectedVersion": 2, "outcome": "AWAITING_EVIDENCE",
  "reason": "Request the original booking record for T2",
  "evidenceRefs": ["cmp-E1", "R3", "I2"]
}
```

Resolve row and effect references within their linked comparison and validate the current `INVESTIGATING` state. Pin opaque cursors to authorized context, comparison or inventory revision, filters, ordering and last stable key. Use stable tie-breakers. A new comparison cannot move a reader between revisions. For mutable case inventories freeze the projection version at the cut.

| HTTP | Condition |
|---|---|
| 400 | Malformed input, invalid scope syntax, amount, time, controls or cursor |
| 401 / 403 | Missing credentials or forbidden capability |
| 404 | Unknown or concealed out-of-scope resource |
| 409 | Key or content conflict, stale case version, illegal transition, `STALE_GENERATION` or applicable lifecycle refusal |
| 410 | `CURSOR_EXPIRED` in an otherwise authorized current context. Restart from a fresh stable cut |
| 413 / 415 | Size limit or unsupported media type |
| 503 | Temporary inability to establish required admission authority or durable storage |

Return bounded machine-readable reasons. Check authorization before revealing existence or expiry. A later comparison gap belongs to the accepted resource. It does not retroactively reject a valid source.

### 20. Isolate the matcher and publish atomically

Keep `commerce.internal.reconciliation` private under Spring Modulith. Use public owner inspection ports, detached immutable values and a pure Java matcher. No cross-module repository reads, direct ledger writes, remote calls inside commerce transactions or new dependency from simulation to commerce.

```java
enum Classification {
    MATCHED, MISSING_INTERNAL, MISSING_EXTERNAL, DUPLICATE, CONFLICTING, AMBIGUOUS
}

record Window(Instant fromInclusive, Instant toExclusive) {
    Window {
        if (!fromInclusive.isBefore(toExclusive)) throw new IllegalArgumentException();
    }
    boolean contains(Instant t) {
        return !t.isBefore(fromInclusive) && t.isBefore(toExclusive);
    }
}

sealed interface EvidenceReadResult permits FrozenExport, EvidenceGap {}
record FrozenExport(String revision, List<Effect> effects, Coverage proof)
        implements EvidenceReadResult {
    FrozenExport { effects = List.copyOf(effects); }
}
record EvidenceGap(String revision, GapReason reason) implements EvidenceReadResult {}

interface StatementMatcher {
    ComparisonPlan compare(StatementSnapshot source, EvidenceReadResult evidence,
                           RuleRevision rules);
}
```

These illustrative types assume immutable nested values, validated inputs and a caller that supplies the pinned context. Represent partial coverage explicitly. An empty successful export and a failed read are distinct values.

Use PostgreSQL constraints alongside application checks. Illustrative indexes follow. Opaque internal record IDs must be globally unique, identity columns non-null, and foreign keys scoped to prevent linking another owner or run. Use separate link tables for competing candidates.

```sql
CREATE UNIQUE INDEX statement_source_identity
    ON statement_record (environment_id, original_run_id, source_id, statement_id);
CREATE UNIQUE INDEX statement_row_identity
    ON statement_row (statement_record_id, row_id);
CREATE UNIQUE INDEX comparison_revision
    ON reconciliation_comparison (statement_record_id, evidence_revision, rule_revision);
CREATE UNIQUE INDEX matched_effect
    ON reconciliation_allocation (comparison_id, effect_key)
    WHERE classification = 'MATCHED';
CREATE UNIQUE INDEX matched_movement
    ON reconciliation_allocation (comparison_id, movement_key)
    WHERE classification = 'MATCHED';
CREATE UNIQUE INDEX discrepancy_identity
    ON discrepancy (environment_id, original_run_id, owner_id, finding_key);
CREATE UNIQUE INDEX review_history
    ON discrepancy_review (discrepancy_id, resulting_version);
```

Enforce unique scoped command receipts, case links, event identities and work bindings as well. Never expose staged rows as published results.

| Phase | Transaction boundary |
|---|---|
| TX-A | Revalidate scope, coordinate command and source identity, pin requested evidence selector, persist source, rows, receipt, applicable pending fence and unique work atomically |
| TX-B | Claim due work only, assign lease and ownership epoch, commit and return detached ticket |
| Outside writes | Read the authorized immutable export, validate coverage, build candidates and compute the plan without a borrowed commerce connection |
| TX-C | Recheck context, ticket, revision and versions. Atomically publish findings, gaps, case links, protective decisions, eligible outbox events and work completion |

Bind the concrete export revision durably before relying on it. If a cut must be acquired asynchronously, use a stable request identity, a short fenced binding transaction and an idempotent owner export. Recover the same cut or report it unavailable. Uniquely coordinate identical comparison tuples before publication.

Acquire the ADR 0012 lifecycle permit first. Coordinate command and scoped admission protection before affected aggregates. Then lock intent, attempt, collection, claims and cases, reconciliation binding, work and finally event stream, using stable order within each class. All competing admissions must honor the same ordering. TX-B never escalates to aggregate locks. Revalidate the affected set before commit. Retry only the rolled-back local phase with fresh reads.

```mermaid
sequenceDiagram
    participant O as Operator
    participant C as Commerce
    participant D as PostgreSQL
    participant W as Worker
    participant E as Evidence owner
    O->>C: Import with key
    C->>D: TX-A source, receipt, fence and work
    D-->>C: Committed
    C-->>O: Receipt
    W->>D: TX-B claim epoch
    W->>E: Request pinned export
    E-->>W: Revision and coverage
    W->>W: Compare immutable inputs
    W->>D: TX-C verify epoch and publish
    alt Commit confirmed
        D-->>W: Results, cases and events visible
    else Reply lost
        W->>D: Inspect original comparison and work
        D-->>W: Committed result or fenced recovery
    end
```

Use Spring Boot transaction proxies on separate beans or explicit `TransactionTemplate` boundaries. Guard worker entry against an ambient transaction. Roll back the whole invalid phase. Bound lock waits, lease duration, batch size and retry budget. Preserve a durable failure reason and inspection path after exhaustion.

### 21. Publish minimal merchant notifications

Apply ADR 0013 only where the profile permits an event and the affected merchant and application are proven. Emit `reconciliation.discrepancy_detected` once per newly detected eligible finding and authorized stream. Coordinate by durable case, detection revision and stream. A repeated observation, import or worker retry cannot emit another detection for the same anomaly. A material reopening must have an explicit new detection revision.

```json
{
  "eventId": "evt-211",
  "eventType": "reconciliation.discrepancy_detected",
  "schemaVersion": 1,
  "position": "1043",
  "occurredAt": "2026-12-02T10:00:00Z",
  "recordedAt": "2026-12-02T10:00:01Z",
  "scope": {
    "applicationId": "app-store-01", "merchantId": "merchant-01",
    "environmentId": "sandbox", "simulationRunId": "run-001", "generation": 7
  },
  "resource": {"type": "discrepancy", "id": "case-211", "version": 1},
  "data": {"collectionId": "col-11", "classification": "CONFLICTING"},
  "provenance": "SYNTHETIC"
}
```

This separate merchant example excludes raw rows, bank account references, unrelated candidates, reviewer notes and access to operator routes. A merchant may inspect its own authorized payment or refund. An event is a notification only. Preserve the durable inbox, cursor and duplicate-delivery rules. Transfer-only findings and unresolved ownership stay operator-only.

### 22. Fence lifecycle changes and recover the original work

Bind every command, export, cursor and publication to the original environment, fixture, simulation run and generation. Validate worker epoch, operation binding and versions independently. Use operational time for leases and credential validity. Virtual time controls business scenarios. Preserve historical read authority separately from execution authority.

| Interruption | Required behavior |
|---|---|
| Before TX-A commit | Nothing admitted. Retry with the original key |
| After TX-A or TX-B | Discover durable work and recover the original cut under a valid owner |
| During TX-C | Roll back unpublished changes. Preserve required pending protection |
| After TX-C before acknowledgement | Read the committed result, links and outbox. No second publication |
| Stale ticket resumes | Reject every stale write, including a late failure marker |
| Reset, restore or fresh platform boot | Apply ADR 0014 attachment and isolation checks. Never retarget old work or cursors |
| Original authority cannot be proved | Block or quarantine recovery, preserve evidence and pending restrictions |

A worker restart within the same authorized context differs from platform startup into a fresh run. A fresh replay creates isolated resources and compares normalized relationships. It cannot resume an earlier writer. Prove actual process termination separately from lease takeover and replay.

### 23. Verify independently of the implementation

Use the [financial evidence report](../testing/financial-evidence-report.md) and [v1 schema](../../contract/testing/financial-evidence-report-v1.schema.json). Freeze the trusted plan before execution. Record source and observer independence, topology, persistence boundaries, interruptions, run identity, build, clock, profile, rules and artifact revisions. Derive expected findings independently of the matcher.

| Check type | Required observations |
|---|---|
| `STATE` | Per-identity classification, case transition, assessment and execution state |
| `COUNT` | Rows, effects, candidate cardinality, findings, cases, reviews, allocations, notifications and financial-effect counts |
| `FLAG` | Exact candidate-set equality, coverage, authorized provenance, immutability, continuity and absence of unintended effects |
| `MONEY` | Exact signed eight-place values by currency, before and after balances, postings and claim amounts |

Check exact row-to-effect relationships, reasons and candidate sets against retained artifacts. Equal totals cannot excuse swapped classifications. Compare pre/post owner observations and operation-scoped deltas, accounting for independently proven concurrent work. A protective status change must be visible without a change to reserved or posted money.

Reject invalid reports before evaluation. For executed tests a proven contradiction yields `FAIL` even with gaps. Missing mandatory observations otherwise yield `INCOMPLETE`. Require all checks for `PASS`. Record `UNRUN` when the test has not executed. A test expecting a conflict can pass when the observed conflict and all invariants agree.

### 24. Stage deployment and preserve rollback

| Stage | Gate |
|---|---|
| Before M3D | Reconcile adopted dependencies, approve statement schema, OpenAPI, coverage and trust profiles, owner exports, operator permissions and coordinated admission locks |
| M3D / T4 | Add compatible Flyway migrations, enable transfer-only fixtures, then approved merchant profiles. Verify Scenario E, protected returns, interruption recovery and review history |
| M3E / T5 | Add dispute adjustments and corrections only after the dispute decision. Retest competing capacity claims and evidence links |
| Replay / T6 | Compare three fresh runs and independently verify the actual restart path. Preserve evidence-format compatibility |

Deploy additive tables and readers before writers. Validate scope, uniqueness, foreign keys and duplicate detection on upgrade. Never synthesize historical source identity or completeness. Gate import, matching and notifications separately without disabling safety checks. For rollback stop admissions, drain or fence workers, retain receipts, cuts, reviews, guards and outbox history, restore compatible readers and reconcile before resuming. Block incompatible downgrade and fix forward when necessary.

Defer CSV, ISO 20022 statements, MT940, fuzzy suggestions and institutional settlement to separately reviewed work. This ADR adds no broker, external banking connector or hosted tenancy model.

## Worked examples

### A. Scenario E and FC-021

Use complete, independent USD exports for the same account and half-open day as §3. The fixture freezes the following internal effects. I3 and I4 are distinct postings of equal value with no stronger link available to the statement.

| Effect | Reference | Direction | USD |
|---|---|---|---:|
| I1 | T1 | CREDIT | 50 |
| I2 | T2 | CREDIT | 15 |
| I3 | T3 | CREDIT | 25 |
| I4 | T3 | CREDIT | 25 |
| I5 | T5 | DEBIT | 10 |

| Row | Movement | Reference | Direction | USD | Internal candidates | Classification |
|---|---|---|---|---:|---|---|
| R1 | MOV-1 | T1 | CREDIT | 50 | I1 | MATCHED |
| R2 | MOV-1 | T1 | CREDIT | 50 | Via R1 | DUPLICATE |
| R3 | MOV-2 | T2 | CREDIT | 14 | I2 | CONFLICTING |
| R4 | MOV-3 | T3 | CREDIT | 25 | I3, I4 | AMBIGUOUS |
| R5 | MOV-4 | T4 | CREDIT | 20 | None | MISSING_INTERNAL |
| None | None | T5 | DEBIT | 10 | I5 | MISSING_EXTERNAL |

```mermaid
flowchart TD
    R2["R2 repeats MOV-1"] -.-> R1["R1 credit 50"]
    R1 -->|Matched| I1["I1 credit 50"]
    R3["R3 credit 14"] -->|Conflict| I2["I2 credit 15"]
    R4["R4 credit 25"] --> A["Ambiguous T3"]
    A --> I3["I3 credit 25"]
    A --> I4["I4 credit 25"]
    R5["R5 credit 20"] --> X["No internal T4"]
    I5["I5 debit 10"] --> Y["No external T5"]
```

Expect five rows, five effects, six findings, one successful allocation, five discrepancy cases and zero financial writes. The raw statement totals USD 159 in credits. Removing the provable repeat leaves USD 109. The internal movement is USD 115 in credits less USD 10 in debits, or USD 105 net. The USD 4 net difference cannot identify the five anomalies.

### B. Identical import three times

Import ST-E, replay its key after a lost reply, then use a fresh key with identical content. Keep one statement, one original comparison, five cases and the same event identities. The third request may add a command receipt only.

### C. Changed source

Replace the T2 amount of 14 with 15 under ST-E. Reject it with `409` even under a fresh key. Admit ST-E2 with an explicit supersession link. Its T2 can match. Retain the original finding and require appropriate review of its case.

### D. Malformed document

Supply one valid row and a second with `15.000000001`. Return the diagnostic in §6 and admit neither. Repeat with `1.0000000000000001`. No parser may silently normalize the input to one.

### E. Incomplete export

Only 80 of 100 expected internal records arrive. Record the missing range, the observed count and an incomplete assessment. Withhold absence claims for that partition. Retain any independently established contradiction. A subsequent complete cut gets its own revision.

### F. Midnight

A booking exactly at December 1 00:00 UTC belongs to the window in §3. December 2 00:00 UTC belongs to the next one. The equivalent December 2 05:00 at UTC+05:00 must not appear twice.

### G. Uncertain refund

A USD 50 collection has a USD 15 reservation. The merchant debit is known and buyer credit remains uncertain. USD 35 is the arithmetic remainder. Preserve the USD 15 reservation and original recovery binding. Do not advertise an authoritative available amount while mandatory evidence is missing.

### H. Unmanaged return

A trusted export shows a USD 15 return against a USD 50 collection without a managed claim. Open a discrepancy and protect unsafe admission. Do not manufacture a posted refund or assume USD 35 is now safe. A separate owner decision must establish entitlement.

### I. Concurrent reviewers

Two reviewers submit different decisions against version 4. Exactly one commits version 5. The other receives a conflict. Replaying the winner's original key returns the committed review without advancing to version 6.

### J. Publication interruption

Terminate the worker after the publication commit and before acknowledgement. Inspect the original comparison and outbox after recovery. Require one result, one case per anomaly and one event per eligible detection. Repeat before commit and verify that no partial output becomes visible.

### K. Late effect

A complete cut has an external-only T4. A later backdated posting appears in a new owner revision. Compare again explicitly. Preserve the original missing finding and link the new match to the investigation. Never silently update the first result.

### L. Balanced but wrong recipient

Debit the correct payer and credit a different synthetic recipient for the same amount. The journal balances. The intended account still lacks the expected credit. Exclude the other account from matching, verify recipient identity separately and avoid exposing another owner's data.

## Security, operations and limits

Use a private synthetic operator surface with bounded requests and no arbitrary remote source URLs. Never accept real statements, credentials or customer identifiers. Use registered synthetic aliases. Reject unsupported content encodings, control characters and unexpected fields. Restrict raw evidence and reviewer access. Escape output and sanitize logs, traces and exports.

Proposed initial limits are 5 MiB of decoded input, 10,000 rows, 128 characters per opaque ID, 140 per reference, 100 returned diagnostics and 100 items per page. Honor stricter existing field limits. Bound nesting, string lengths, candidate expansion, elapsed work, concurrent imports and per-owner storage. For high-collision groups retain a shared immutable candidate set with paged inspection. If a safe limit is exceeded, report a gap or fail the comparison explicitly. Never truncate candidates into a unique match.

Retain evidence, idempotency, history and protection through the recoverable run. Require an explicit retention policy before disposal. Never purge active investigations or evidence needed for pending recovery. Measure rejection reasons, replay and conflict counts, comparison lag, incomplete partitions, candidate sizes, case age, work retries, fenced writes, protected admissions and event lag. Use bounded metric labels and restricted correlation IDs.

## Alternatives considered

| Option | Decision and trade-off |
|---|---|
| Compare net balances only | Useful control total. It loses movement identity, recipient errors and offsetting omissions |
| Rebuild statements from FinSim's own ledger | Useful diagnostic fixture. It cannot independently verify that ledger |
| Match by amount and nearest time | Risks assigning one of several equally plausible movements. Preserve ambiguity |
| Permanently reserve each effect across all imports | Prevents legitimate overlapping exports and corrected comparisons. Scope allocation to the comparison |
| Replace prior results on reimport | Simpler storage, but destroys the record of evidence available at the time |
| Generate automatic compensating transfers | Extends financial authority into an observation workflow and risks duplicate returns |
| Separate reconciliation microservice immediately | Adds another consistency boundary. Retain the private module and versioned ports until justified |

## Consequences

Operators can reproduce decisions, explain conflicting records and investigate history without rewriting financial evidence. The same matcher can serve transfer-only and merchant fixtures. Independent exports, retained history, coverage proofs and admission coordination increase implementation and storage costs. Incomplete evidence can delay automatic returns. Operators need explicit diagnostics and a recovery path for every protective restriction.

## Verification obligations

These local `SR` identifiers describe proposed checks. They allocate no new matrix IDs. All start **UNRUN**. Exercise Java property tests for canonicalization, ordering, candidate conservation and window boundaries. Use Spring Boot integration tests with real PostgreSQL through Testcontainers for transactional, uniqueness and locking behavior. Run process interruptions with independent observers outside the application transaction.

| ID | Required assertion |
|---|---|
| SR-001 | Accept a valid versioned synthetic statement |
| SR-002 | Reject an unsupported version before admission |
| SR-003 | Reject duplicate JSON members before binding |
| SR-004 | Reject unauthorized sources and account combinations |
| SR-005 | Reject missing or non-synthetic provenance |
| SR-006 | Reject duplicate row IDs atomically |
| SR-007 | Report the zero-based invalid row and field in a mixed document |
| SR-008 | Persist no work, guard, event or admitted row after rejection |
| SR-009 | Reject inconsistent declared row counts |
| SR-010 | Verify direction-specific controls by currency |
| SR-011 | Accept the maximum exact positive amount |
| SR-012 | Accept the smallest positive eight-place amount |
| SR-013 | Reject zero and negative values |
| SR-014 | Reject signs, whitespace and redundant leading zeros |
| SR-015 | Reject exponent notation and numeric JSON tokens |
| SR-016 | Reject a fifteenth integer digit |
| SR-017 | Reject a ninth fractional digit including zero |
| SR-018 | Reject silent normalization of 1.0000000000000001 |
| SR-019 | Reject unsupported currencies and directions |
| SR-020 | Enforce input limits and bounded diagnostic truncation |
| SR-021 | Replay the original receipt under the same key |
| SR-022 | Return the existing resource for identical content and a fresh key |
| SR-023 | Reject changed content under the same key |
| SR-024 | Reject changed content under the same statement identity |
| SR-025 | Preserve identity across equivalent decimal encodings |
| SR-026 | Preserve identity across equivalent offsets and object key order |
| SR-027 | Detect source row reordering under an existing identity |
| SR-028 | Race identical imports and commit one statement |
| SR-029 | Race different content under one identity and expose the conflict |
| SR-030 | Preserve both revisions of a corrected statement |
| SR-031 | Reject cyclic and cross-scope supersession |
| SR-032 | Coalesce concurrent requests for the same comparison tuple |
| SR-033 | Include the exact lower endpoint |
| SR-034 | Exclude the exact upper endpoint |
| SR-035 | Compare adjacent windows across midnight without double counting |
| SR-036 | Reject inverted, empty and offset-free windows |
| SR-037 | Reject lossy timestamp conversion |
| SR-038 | Exclude the inclusive ledger endpoint in the reconciliation adapter |
| SR-039 | Distinguish virtual booking and posting time |
| SR-040 | Accept proven complete empty exports |
| SR-041 | Withhold absence when only 80 of 100 observations arrive |
| SR-042 | Detect missing pages and noncontiguous evidence |
| SR-043 | Treat unavailable owner inspection as a gap |
| SR-044 | Compare a late posting in a new revision only |
| SR-045 | Match R1 to I1 exactly once |
| SR-046 | Link R2 to R1 without allocating I1 twice |
| SR-047 | Retain both T2 amounts and classify conflict |
| SR-048 | Retain I3 and I4 as the full T3 candidate set |
| SR-049 | Report external-only T4 as missing internally |
| SR-050 | Report internal-only T5 as missing externally |
| SR-051 | Verify Scenario E counts and exact identity mappings |
| SR-052 | Preserve ambiguity under candidate iteration permutations |
| SR-053 | Reject greedy pairing when two rows compete for one effect |
| SR-054 | Never consume another account's posting |
| SR-055 | Prevent cross-run and cross-merchant reference collisions |
| SR-056 | Detect direction mismatch after perspective mapping |
| SR-057 | Detect currency conflict on a firmly linked movement |
| SR-058 | Preserve contradictory strong identifiers without weak fallback |
| SR-059 | Distinguish legitimate equal-value returns by refund identity |
| SR-060 | Retain contradictory variants of one trusted movement |
| SR-061 | Avoid false duplicates across overlapping exports |
| SR-062 | Account for every eligible effect and accepted row |
| SR-063 | Never count ambiguous or conflicting candidates as missing |
| SR-064 | Detect the balanced wrong-recipient example |
| SR-065 | Create one case for each actionable Scenario E anomaly |
| SR-066 | Link a recurring anomaly to its original investigation |
| SR-067 | Preserve immutable source, candidate and rule history |
| SR-068 | Validate permitted case transitions |
| SR-069 | Reject invalid transitions and missing rationale |
| SR-070 | Reject out-of-scope review evidence |
| SR-071 | Record the authenticated actor and audit time |
| SR-072 | Commit only one concurrent version advance |
| SR-073 | Replay the winning review after a later version advance |
| SR-074 | Reject changed review content under an existing key |
| SR-075 | Reopen only on material new evidence |
| SR-076 | Preserve accepted exceptions and earlier findings |
| SR-077 | Observe zero unintended journal writes on import |
| SR-078 | Observe unchanged balances after comparison and review |
| SR-079 | Preserve holds and pending operation state |
| SR-080 | Preserve the unresolved USD 15 claim in example G |
| SR-081 | Prevent a review from resolving UNKNOWN |
| SR-082 | Block unsafe admission for a credible unmanaged return |
| SR-083 | Serialize concurrent protection and claim admission |
| SR-084 | Retain pending protection after interrupted verification, including overlapping required imports `A` and `B` on the same collection: pause `A` after `TX-A`, let `B` publish a clean `TX-C`, and verify new refund/dispute admission stays blocked with posted and reserved amounts unchanged; resuming `A` clean lifts the last pending restriction, whereas an unmanaged return leaves a substantive block even if `B`'s completion is retried (tracking pending-check ownership per import under the admission lock) |
| SR-085 | Bound uncertain attribution without guessing the collection |
| SR-086 | Preserve existing recovery while new admissions are blocked |
| SR-087 | Never release substantive protection through case closure |
| SR-088 | Observe a separately authorized correction through a new cut |
| SR-089 | Roll back incomplete admission on process death |
| SR-090 | Recover admitted work after a lost HTTP response |
| SR-091 | Reclaim expired work without changing the cut |
| SR-092 | Reject stale publication and stale failure markers |
| SR-093 | Roll back all partial TX-C output |
| SR-094 | Recover a lost acknowledgement after committed TX-C |
| SR-095 | Publish each eligible detection once with its case |
| SR-096 | Suppress operator-only and unowned merchant events |
| SR-097 | Redeliver the same event without duplicate inbox effects |
| SR-098 | Keep results and case pages on their original revision |
| SR-099 | Distinguish expired authorized cursors from stale generations |
| SR-100 | Reject previous-run statement and dispute cursors |
| SR-101 | Block retargeting on reset, restore and fresh platform boot |
| SR-102 | Keep lease expiry independent of virtual time |
| SR-103 | Upgrade without altering prior transfers or journals |
| SR-104 | Reject unprovable historical backfill |
| SR-105 | Retain guards, receipts, evidence and events during rollback |
| SR-106 | Resume compatible work after deployment and fence obsolete writers |
| SR-107 | Compare three fresh executions and identify first divergence |
| SR-108 | Distinguish a real process restart from replay and lease takeover |
| SR-109 | Verify evidence report schema and recompute the verdict |
| SR-110 | Fail swapped classifications with unchanged aggregate counts |
| SR-111 | Fail a proven contradiction even with another observation missing |
| SR-112 | Reject self-derived evidence as independent proof |
| SR-113 | Report missing mandatory evidence without a fabricated pass |
| SR-114 | Measure 100, 1,000 and 10,000 rows including high-collision references |
| SR-115 | Bound resource use and scan logs, traces and events for seeded secrets |
| SR-116 | Complete the transfer-only baseline without checkout dependencies |

Suggested suites are `StatementAdmissionTests`, `StatementMatcherProperties`, `StatementReconciliationPostgresTests`, `ReconciliationInterruptionTests` and `ScenarioEFinancialEvidenceTests`. Record comparison duration, database round trips, peak memory, lock waits, candidate counts and impact on unrelated transfers. Test under bounded pools. Publish measured results before setting performance claims.

## Traceability and follow-up

| Requirement or dependency | Evidence |
|---|---|
| FR-16 | SR-001–020, SR-033–039 |
| FR-17 | SR-021–064, SR-089–094, SR-107–113 |
| FR-18 | SR-065–088, SR-095–102 |
| T4, Scenario E, FC-021 | Examples A–F and K–L, all six identity-level findings, malformed import, replay and review |
| ADR 0014 LC-055 | SR-098–102 and SR-108 |
| ADR 0015 RF-094–096 and RF-099–100 | Examples B, G and H, SR-077–088 and SR-109–113 |
| Transition and replay | SR-103–116, including separate topology and process evidence |

Before enablement reconcile the [vision](../product-vision.md), [glossary](../glossary.md), [domain model](../financial-domain-model.md), [sandbox architecture](../architecture/application-sandbox.md), SRS, SDD, [correctness matrix](../testing/financial-correctness-matrix.md), [transition plan](../architecture/transition-plan.md), [test strategy](../testing/m3-test-strategy.md), [traceability](../requirements/m3-traceability.md) and financial evidence profiles. Preserve the distinction between controlled fixtures and independent execution discussed in the [competitive review](../research/competitive-architecture-review-2026-12.md).

## Decision requested

Adopt independent, versioned statement reconciliation with atomic import, explicit coverage, deterministic matching, immutable investigation history and protective admission controls. Keep financial corrections with the original owner. Leave dispute outcomes and adjustments to ADR 0017 and recorded replay compatibility to ADR 0018.

This proposal changes no runtime behavior, schema, endpoint or adoption status. Acceptance requires public review and a maintainer decision.
