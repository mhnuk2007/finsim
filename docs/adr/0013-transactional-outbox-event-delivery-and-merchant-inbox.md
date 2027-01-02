# ADR 0013: Transactional outbox, event delivery and merchant inbox

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** @mhnuk2007 and eligible maintainers under [governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-04 at 17:20:43 UTC, seven full days after [PR #464](https://github.com/mhnuk2007/finsim/pull/464) opened on 2026-12-28 at 17:20:43 UTC.
- **Target:** M3C–M3E, subject to [roadmap consultation #450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

A buyer pays USD 50. The engine commits, the store loses its response and a consumer crashes after receiving confirmation. On restart the same event arrives twice. The store must discover the payment and decide once whether to ship. It must also recover if the event never arrives.

At [c19989e](https://github.com/mhnuk2007/finsim/tree/c19989e0f80db37c06e98d7987d7b00486335713), the [OpenAPI contract](../../contract/finsim-v1.openapi.yaml) has no merchant event endpoint. M3A uses a labelled store-side notification harness. This proposal introduces the design for real sandbox delivery in M3C. It changes no running endpoint, participant contract, existing financial state machine or locked rule.

Preserve [ADR 0001](0001-resolving-unknown-transfers.md) for uncertainty, [ADR 0004](0004-card-authorization-lifecycle.md) for holds and capture, [ADR 0005](0005-simulation-snapshot-reset-restore.md) for lifecycle and [ADR 0006](0006-ledger-read-api.md) for inspection. Reconcile this decision with the adopted versions of proposed [ADR 0010](https://github.com/mhnuk2007/finsim/pull/459) on identity, [ADR 0011](https://github.com/mhnuk2007/finsim/pull/460) on payment lifecycle and [ADR 0012](https://github.com/mhnuk2007/finsim/pull/461) on transactions and repair.

The engine determines financial effects. Commerce publishes merchant-visible facts. The independently deployed store owns its orders, receipts, decisions and shipping jobs. Each has its own commit boundary. No shared transaction can undo an already applied participant or shipping effect.

## Decision

### 1. Persist events in the commerce transaction

For every required transition, commit the resource version, applicable intent and attempt state, collection, evidence references, required logical events, stream positions, work completion and successor work together. This applies to admission and completion wherever they promise an event. Roll back the entire local transaction on any failed write or ownership guard.

```mermaid
flowchart TD
    E["Engine evidence"] --> T["Commerce completion"]
    subgraph C["One PostgreSQL transaction"]
        T --> P["Intent and collection"]
        T --> W["Work and successors"]
        T --> L["Event and stream position"]
    end
    L --> A["Scoped pull API"]
    A --> I["Store inbox and checkpoint"]
    I --> D["Order decision and shipping job"]
```

An engine commit can survive a failed commerce transaction. Inspect the original binding and repair the missing local transition under ADR 0012. Never re-charge to publish an event. A committed transition missing its mandatory atomic event is an integrity incident. Preserve evidence and investigate before reconstructing history.

### 2. Start with a pull inbox

Expose `GET /api/v1/commerce/events?after={cursor}&limit=25`. Read the committed PostgreSQL log through a scoped commerce query. Support an independent Spring Boot store and Python HTTP client without shared persistence or implementation classes. No callback registration, public inbound endpoint or external broker is needed. Reads cannot initiate financial operations or mark a business action complete.

```mermaid
sequenceDiagram
    participant M as Store poller
    participant A as Commerce API
    participant L as Event log
    participant S as Store database
    M->>A: Poll after checkpoint
    A->>L: Read authorized committed page
    L-->>A: Ordered facts
    A-->>M: Deliveries and next cursor
    M->>S: Commit receipts and checkpoint
    alt Commit failed
        M->>A: Repeat original cursor
    else Commit succeeded
        S-->>M: Pending work is discoverable
    end
```

### 3. Define at-least-once consumption precisely

A consumer that resumes polling from its durable checkpoint can observe retained events repeatedly while authorized, with eventual availability and a valid resume path. Delivery has no fixed deadline. A lost response leaves the checkpoint unchanged. A successful HTTP response proves neither receipt commit nor fulfilment.

Current-state recovery restores business progress but cannot prove consumption of every historical transition. Consumers requiring complete history must traverse retained history from a valid earlier boundary. Report an explicit gap when that history is unavailable. A permanently offline consumer has no delivery guarantee.

### 4. Separate event, delivery and business identities

| Identity | Lifetime and use |
| --- | --- |
| `eventId` | Immutable logical fact across every retry |
| `deliveryId` | New diagnostic identity for each server-issued delivery attempt |
| Stream position | Ordered resume boundary within one stream |
| Resource version | Freshness of one resource |
| Order reference | Scope of fulfilment uniqueness |
| Shipping reference | Stable external dispatch identity |
| Transaction ID | Financial evidence under the original operation |

A network duplicate of one response may repeat its delivery ID. Deduplicate receipts by consumer, stream and event ID. Preserve delivery observations separately for diagnostics. Neither a fetch nor a retry creates a new logical fact, collection, refund or posting.

### 5. Version the immutable envelope

An illustrative response follows. Final wire names and examples require OpenAPI review.

```json
{
  "items": [
    {
      "deliveryId": "del-002",
      "event": {
        "eventId": "evt-1001",
        "eventType": "payment_intent.paid",
        "schemaVersion": 1,
        "position": "1042",
        "occurredAt": "2026-12-28T10:15:30Z",
        "recordedAt": "2026-12-28T10:15:31Z",
        "scope": {
          "applicationId": "app-store-01",
          "merchantId": "merchant-01",
          "environmentId": "sandbox",
          "simulationRunId": "run-001",
          "generation": 7
        },
        "resource": {
          "type": "payment_intent",
          "id": "pi-1001",
          "version": 4
        },
        "data": {
          "orderReference": "ORDER-1001",
          "attemptId": "pa-1001",
          "collectionId": "col-1001",
          "transactionId": "tx-1001",
          "amount": "50.00000000",
          "currency": "USD",
          "status": "PAID"
        },
        "provenance": "SYNTHETIC"
      }
    }
  ],
  "nextCursor": "opaque-next-cursor",
  "hasMore": false
}
```

Use simulation time for business occurrence and operational time for recording. Use exact decimal money strings and decimal string positions. Bound numeric versions and generations to the clients' exact range or encode them as strings before freezing the contract. Optional additive fields must preserve meaning. Incompatible changes require a new schema version and supported reader migration. Corrections append linked facts. Never edit a historical success into a refund.

### 6. Control the event catalogue

Publish one logical event for each confirmed merchant-visible transition. Map the catalogue to the adopted lifecycle before activation. Proposed names follow.

| Family | Proposed suffixes and meaning |
| --- | --- |
| `payment_intent` | `created` for the initial objective, `processing` for admission, `authorized` for a hold, `collecting` for capture in progress |
| `payment_intent` | `uncertain` for unresolved effects, `review_required` for blocked automation, `rejected` after definitive failure and clearance |
| `payment_intent` | `cancelling` for admitted cancellation, `cancelled` after safe release, `paid` for confirmed full collection |
| `refund` | `created`, `uncertain`, `succeeded` and `rejected` under the future return decision |
| Other families | `dispute.opened`, `dispute.resolved`, `adjustment.completed` and `reconciliation.discrepancy_detected` subject to later decisions |

These labels do not create new financial states. A confirmed transition into uncertainty is publishable. A hold, retry or unresolved transfer cannot emit PAID. Polling, lease renewal and diagnostics produce no merchant business event.

### 7. Enforce logical uniqueness

Enforce unique event ID, unique stream position and unique (stream, resource type, resource ID, resource version, transition). Use one canonical event type per transition independent of schema version. A repeated completion observes the existing committed result. Verify the stored identity and immutable business evidence before treating any duplicate as harmless. Roll back a failed insert and re-read in a fresh transaction. Conflicting evidence blocks automatic completion.

### 8. Serialize stream positions at commit

Scope each stream to application, merchant, environment, simulation run and generation. Acquire aggregate, binding and work locks in ADR 0012 order. Lock stream rows last, in stable ID order. Allocate a deterministic range for all events in the transaction. Hold the locks through commit. Never call the engine or perform HTTP under these locks.

A standalone sequence could allocate 101 to a paused writer and allow 102 to commit first. A consumer advancing past 102 would miss 101.

```mermaid
sequenceDiagram
    participant A as Writer A
    participant R as Stream row
    participant B as Writer B
    participant C as Consumer
    A->>R: Lock and reserve 101
    B->>R: Wait for lock
    C->>R: Read committed boundary
    R-->>C: 100
    alt A commits
        A->>R: Commit 101
        B->>R: Allocate and commit 102
    else A rolls back
        A->>R: Release reservation
        B->>R: Allocate and commit 101
    end
```

A PostgreSQL update can acquire the row lock and return the end of the allocated range. Require one authorized row, a positive count and safe arithmetic. Create the scoped stream once under a unique constraint.

```sql
UPDATE commerce_event_stream
SET last_position = last_position + :eventCount
WHERE stream_id = :authorizedStreamId
RETURNING last_position;
```

Insert all positions from the returned end minus the count plus one through the returned end. Rollback restores the counter. Do not allocate positions in an independent transaction.

### 9. Compare versions only within a resource

Positions 101–104 may describe payment A v3, payment B v2, payment A v4 and payment B v3. Use positions for consumption and versions for freshness. Never compare A's version with B's. Re-read authoritative state on a gap or stale observation. A missing intermediate event cannot authorize a state transition.

Refunds and disputes have independent versions. In the v4/v5 examples, v5 denotes newer disqualifying evidence for the order. A linked refund may have its own v1 while the intent remains terminal PAID. Inspect related return and dispute evidence and preserve each resource's own version.

### 10. Bind opaque cursors to authorized streams

Default to 25 items, with a maximum of 100. Omit `after` to start at the earliest supported boundary. Return ascending positions strictly after the supplied position. Use a consistent committed read, fetching one extra row to compute `hasMore`. Advance only through the last returned event. Preserve a usable boundary for an empty page. A false `hasMore` does not end future polling.

Bind the cursor to format, stream, scope, generation, position, query semantics and any operational expiry. Use trusted server-side state or integrity protection through established libraries. Authenticate every request. An expired token never releases financial identities. Do not advance past a deliberately suppressed page. Simulate lost notifications by losing the response or delaying delivery without skipping the event.

| Condition | HTTP and proposed code |
| --- | --- |
| Invalid limit or malformed cursor | 400 `INVALID_REQUEST` or `INVALID_CURSOR` |
| Missing credentials | 401 `UNAUTHORIZED` |
| Forbidden operation | 403 `FORBIDDEN` |
| Invisible resource | 404 `NOT_FOUND` |
| Authorized caller with obsolete generation | 409 `STALE_GENERATION` |
| Expired cursor in authorized scope | 410 `CURSOR_EXPIRED` |

Resolve access before revealing stream details. Follow the adopted error envelope with correlation ID and safe recovery guidance.

### 11. Commit store receipts and checkpoint together

Fetch the page outside the store transaction. Within a short local transaction lock the consumer's checkpoint or compare its version. Check the expected starting cursor, stream, scope, generation and ordered page boundary. Insert each new receipt as durable PENDING work. Verify duplicate evidence without resetting completed work. Advance the checkpoint only after every item has a valid receipt or safe investigation record. Roll back all writes on failure.

Concurrent pollers sharing a consumer must discard stale responses and reload the checkpoint. Never compare opaque token strings for ordering. Different consumers can have independent checkpoints. Enforce order uniqueness across them.

### 12. Discover pending work independently

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING: Claim
    PROCESSING --> PROCESSED: Commit result
    PROCESSING --> IGNORED: Proven obsolete
    PROCESSING --> RETRY_PENDING: Temporary failure or expiry
    RETRY_PENDING --> PROCESSING: Reclaim
    PROCESSING --> REVIEW_REQUIRED: Unsafe to proceed
    REVIEW_REQUIRED --> PENDING: Authorized reinspection
    PROCESSED --> [*]
    IGNORED --> [*]
```

Scan pending receipts at startup and periodically even with no redelivery. Claim using an operational lease and increasing ownership epoch. Inspect payment and related evidence outside locks. In a short local transaction lock the order, validate the ticket, generation and known versions, and apply an eligible decision. Commit any decision, job and receipt disposition together. A failed final ownership guard rolls everything back. A stale event can still prompt inspection. Ignore it only when safe.

### 13. Serialize fulfilment by order

Enforce one decision per scoped order, independent of event IDs, consumers, attempts and request keys. Verify authorized ownership, order, currency, exact amount, intent, transaction evidence and confirmed full collection. Block pending, uncertain, rejected, cancelled or merely authorized payments. Investigate partial collections and known cancelled, refunded or disputed orders.

Adopt the SDD's Option A, last confirmed observation. The store decision binds at local commit. A local lock cannot freeze a second database. Serialize local disqualifying evidence and decisions on the same order guard. Account for already received adverse receipts, including pending ones, before deciding. If freshness is ambiguous, defer and inspect again.

```mermaid
sequenceDiagram
    participant W as Order worker
    participant F as FinSim
    participant S as Store
    W->>F: Inspect payment
    F-->>W: PAID v4
    Note over W: Pause after observation
    F->>F: Commit adverse change v5
    Note over F: Delay notification
    W->>S: Recheck local evidence and commit if eligible
    F-->>S: Deliver adverse change
    alt Dispatch still pending
        S->>S: Cancel where possible
    else Dispatch uncertain
        S->>S: Suspend and investigate
    else Already shipped
        S->>S: Record business exception
    end
```

If the adverse change is known before the decision, block shipment. A stricter cross-system fulfilment authorization protocol requires a separate decision.

### 14. Preserve a stable shipping identity

Write the shipping job with the decision. Dispatch outside database locks. After an acknowledgement loss, inspect the simulated receiver using the original reference or retry only under its proven idempotency guarantee. Suspend if neither is possible. Never manufacture a replacement reference to clear uncertainty. One local decision cannot guarantee exactly one external effect.

### 15. Recover through independent inspection

Periodically inspect unresolved orders even if no event arrives. Use the same order guard for polling and receipt workers. A missing event cannot authorize a replacement payment. Recheck relevant post-payment changes before dispatch.

```mermaid
flowchart TD
    A["Pending order or receipt"] --> B["Inspect current state"]
    B -->|Pending or uncertain| C["Preserve identity and schedule recheck"]
    B -->|Rejected| D["Record proven result"]
    B -->|Collected| E{"Eligible and undecided?"}
    E -->|Yes| F["Commit decision and job"]
    E -->|No| G["Keep decision or investigate"]
    C --> B
```

### 16. Resynchronize without skipping concurrent changes

Retain event history, original keys, bindings and evidence throughout the recoverable M3 run. Cursor expiry neither deletes events nor permits key reuse.

1. Reauthorize and validate the original stream and generation. Fence overlapping resynchronizations and ordinary checkpoint writers.
2. Obtain an authorized committed high-water mark H with a resume token. Persist the recovery identity, boundary and progress separately from the old checkpoint.
3. Traverse `GET /api/v1/commerce/payment-intents?after={cursor}` using stable membership and an immutable pagination key. Establish inventory membership at or after H. Include every relevant resource existing at H, with retained evidence for removed resources. Inspect linked returns and disputes.
4. Reconcile the inventory and outstanding local orders. Save page progress with durable work. Preserve existing decisions and record missing or conflicting references for investigation.
5. After durable coverage, conditionally install the resume boundary H and consume strictly after H. Deduplicate overlapping observations. If a boundary expires during recovery, safely renew the same boundary or restart the scan with a new one. Never jump to the latest tail.

```mermaid
sequenceDiagram
    participant M as Merchant
    participant F as FinSim
    participant S as Store
    F-->>M: Cursor expired
    M->>F: Establish recovery boundary
    F-->>M: H at 500
    M->>S: Persist recovery progress
    M->>F: Scan inventory
    F->>F: Commit 501 through 505
    M->>S: Commit coverage and resume boundary
    M->>F: Read after 500
    F-->>M: Events 501 through 505
```

The contract must specify how to obtain H and the inventory cursor before enabling expiry. Inventory recovery covers current business state only. Where a stream contains other resource families, provide equivalent inventories or replay retained events before claiming coverage.

### 17. Fence runs and generations

```mermaid
flowchart TD
    A["Incoming delivery"] --> B{"Authorized?"}
    B -->|No| C["Reject"]
    B -->|Yes| D{"Pinned generation?"}
    D -->|No| E["Quarantine"]
    D -->|Yes| F{"Existing receipt?"}
    F -->|Yes| G["Verify evidence"]
    F -->|No| H["Persist pending work"]
```

Never remap delayed work to the current run. Revalidate the original context at admission, processing and commit. Preserve receipts and suspend unsafe processing and dispatch during drain, pending restore or FAILED_RESTORE. Under ADR 0012 CM-041 a stale worker cannot publish after interrupted nested admission and loss of ownership. Reject obsolete cursors and quarantine earlier deliveries.

Use virtual time for financial deadlines. Leases, polling, backoff, credential freshness and cursor expiry use operational time. Neither virtual time advance nor pause changes ownership. Block unsupported active commerce reset and restore until coordinated isolation is proven under the planned ADR 0014.

### 18. Keep transports replaceable

PostgreSQL supplies both outbox and pull log. In-memory wakeups are optional. Future signed webhooks, change data capture or broker adapters must preserve logical identity, ordering semantics, versions, scope, financial references and recovery evidence. A broker offset cannot replace event identity. A webhook acknowledgement cannot establish business completion. Require separate design and acceptance tests before enabling another transport.

## Persistence and Spring boundaries

```mermaid
erDiagram
    EVENT_STREAM ||--o{ COMMERCE_EVENT : orders
    PAYMENT_INTENT ||--o{ PAYMENT_ATTEMPT : has
    PAYMENT_INTENT ||--o| COLLECTION : confirms
    PAYMENT_INTENT o|--o{ COMMERCE_EVENT : concerns
    INBOX_CHECKPOINT ||--o{ EVENT_RECEIPT : tracks
    STORE_ORDER o|--o{ EVENT_RECEIPT : matches
    STORE_ORDER ||--o| FULFILMENT_DECISION : permits
    FULFILMENT_DECISION ||--o| SHIPPING_JOB : schedules
```

No foreign key crosses databases. Store unmatched receipts for investigation. Use unique constraints on stream scope, consumer and stream checkpoint, consumer/stream/event receipt, scoped order decision and receiver-scoped shipping reference. Persist store payment commands and resynchronization progress independently. Index pending and expired claims.

Illustrative PostgreSQL schema and ordered read follow. Internal UUIDs may use opaque external representations.

```sql
CREATE TABLE commerce_event (
    event_id UUID PRIMARY KEY,
    stream_id UUID NOT NULL REFERENCES commerce_event_stream(stream_id),
    stream_position BIGINT NOT NULL CHECK (stream_position > 0),
    resource_type VARCHAR(64) NOT NULL,
    resource_id VARCHAR(128) NOT NULL,
    resource_version BIGINT NOT NULL,
    event_type VARCHAR(128) NOT NULL,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    payload JSONB NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL,
    UNIQUE (stream_id, stream_position),
    UNIQUE (stream_id, resource_type, resource_id, resource_version, event_type)
);

SELECT * FROM commerce_event
WHERE stream_id = :authorizedStreamId AND stream_position > :afterPosition
ORDER BY stream_position ASC
LIMIT :pageSizePlusOne;
```

Expose immutable DTOs and a query interface from `commerce`. Keep the controller in `commerce.web` and persistence, cursor handling and appending in `commerce.internal.event`. The sketches omit injected collaborators. Invoke separate Spring beans through proxies and roll back on all invalidating failures.

```java
public record CommerceEventView(
        String eventId, String eventType, int schemaVersion, String position,
        Instant occurredAt, Instant recordedAt, EventScope scope,
        EventResource resource, EventData data, String provenance) {}

public record EventDelivery(String deliveryId, CommerceEventView event) {}

public record EventPage(List<EventDelivery> items, String nextCursor, boolean hasMore) {
    public EventPage { items = List.copyOf(items); }
}

public interface CommerceEventService {
    EventPage findEvents(EventQuery query);
}
```

```java
@Service
class EventAppender {
    @Transactional(propagation = Propagation.MANDATORY)
    public void append(EventStreamId id, PendingEvent event) {
        var stream = streams.lockById(id);
        events.save(CommerceEvent.from(event, id, stream.allocateNext()));
    }
}

@Service
class CollectionCompletionService {
    @Transactional
    public void complete(WorkTicket ticket, CollectionEvidence evidence) {
        var intent = intents.lockById(ticket.intentId());
        guards.validate(ticket, intent, evidence);
        var collection = collections.confirm(intent, evidence);
        intent.markPaid(collection);
        work.completeOrThrow(ticket);
        appender.append(intent.streamId(), PendingEvent.paymentPaid(intent, collection));
    }
}
```

The sketch shows the new PAID transition. Append all other required facts in the same transaction. Assign domain versions before constructing events. Never publish from an independent REQUIRES_NEW transaction.

```java
@Service
class MerchantInboxService {
    @Transactional
    public void receive(ConsumerId consumer, ExpectedCheckpoint expected, EventPage page) {
        var checkpoint = checkpoints.lock(consumer);
        checkpoint.verifyExpected(expected);
        validator.validatePage(consumer, expected, page);
        for (var delivery : page.items()) {
            // Lock the scoped order (consistent order after checkpoint lock) or bump an atomic order version
            // so adverse receipt insertion serializes with fulfilment decisions on the same order.
            var order = orders.lockIfAdverse(consumer, delivery);
            receipts.insertPendingOrVerifyExisting(consumer, delivery, order);
        }
        checkpoint.advance(page.nextCursor());
    }
}

@Service
class MerchantOrderWorker {
    @Transactional(propagation = Propagation.NEVER)
    public void process(ReceiptTicket ticket) {
        var observation = commerceClient.inspect(ticket.paymentIntentId());
        orderCompletion.apply(ticket, observation);
    }
}

@Service
class OrderCompletionService {
    @Transactional
    public void apply(ReceiptTicket ticket, PaymentObservation observation) {
        // Lock the same order row (or verify the same atomic order version) used during receipt ingestion.
        var order = orders.lockById(ticket.orderId());
        guards.requireNoPendingAdverseReceipts(order);
        guards.verifyEligibility(ticket, order, observation);
        decisions.commitWithJobAndDisposition(ticket, order, observation);
    }
}
```

Serializing adverse-receipt ingestion and fulfilment decisions on the same order lock (or an equivalent atomic version check) ensures a locally committed `PENDING` refund or dispute receipt blocks fulfilment even while its processing worker is paused and the order projection still shows `PAID`.

## Failure handling, security and operations

Retry transient connectivity, retryable responses and rolled-back local serialization conflicts with bounded operational backoff and jitter. Recheck identity and ownership. Never repeat an external call as part of a database retry. Exhaustion retains evidence and opens review.

For unsupported schemas or malformed payloads with trustworthy identity and scope, durably quarantine the receipt and block affected effects. If identity or page boundaries cannot be trusted, stop checkpoint advancement. Reinspect after authorized correction. Never silently discard a poison event.

Use synthetic data only. Authorize each request and keep operator recovery separate. Treat payloads as untrusted. Exclude secrets, raw credentials, private engine keys, stack traces and participant diagnostics. Reject arbitrary external publication. Audit recovery actors, reasons and results.

Measure append failures, publication volume, stream contention, query latency, cursor errors, repair backlog and stale ownership on FinSim. Measure duplicates, pending age, checkpoint lag, quarantine, resynchronization, fulfilment conflicts and uncertain shipments at the store. Use bounded labels and restricted traces for identifiers. Server response counts cannot measure consumer completion.

## Worked examples

1. **Scenario B.** Start buyer/merchant at USD 100/20. Collect 50, lose the response and suppress notification. Inspect PAID v4 and schedule once. Deliver the same event twice with distinct delivery IDs, then v3. Expect 50/70, one applied debit, credit, collection, logical PAID event, decision and job. No regression.
2. **Crash at 1042.** Commit one pending receipt and checkpoint 1042. Restart with an empty next page. Discover the receipt without rewinding. Process once and redeliver. Receipt, decision and job counts each stay at one.
3. **Competing refund.** Pause worker A after observing `PAID v4`. First test a locally committed `PENDING` adverse receipt: commit the linked refund or dispute receipt and advance the checkpoint while keeping its processing worker paused, resume A, and verify zero fulfilment decisions and zero shipping jobs even though the order projection still says `PAID`. Then race receipt insertion against the decision transaction and force both commit orders: receipt wins blocks the decision; decision wins applies Option A's queued, uncertain or dispatched handling.
4. **Failed event insertion.** Engine capture commits. Event insertion aborts local completion. Reinspect the original capture under fresh ownership and commit one collection and event. No replacement payment.
5. **Scenario F.** Start at USD 100/20 and hold 50. Debit succeeds, credit is rejected and source reversal applies with its reply lost. At 100/20 retain UNKNOWN, REVERSE_DEBIT and the 50 reservation. Restart and retry both confirmation keys without replacement. Restore lookup and resolve twice. Prove one debit, zero credits, one reversal and zero net movement per account. Inspect and safely release the remainder before a new attempt. No successful capture, PAID event, collection, decision or job.
6. **Expired checkpoint 450.** At H=500 start an inventory scan, commit 501–505 and crash mid-scan. Resume durable progress, complete coverage and consume all five events after H. Overlap causes no duplicate business effect.

## Alternatives considered

| Option | Assessment |
| --- | --- |
| Synchronous merchant callback | Couples checkout availability to the store and leaves dual-write ambiguity |
| In-memory Spring events | Useful for wakeups but insufficient after a crash |
| Spring Modulith publication registry | Consider for internal listeners. External ordering, scoped cursors and independent checkpoints still need explicit design. Avoid two authoritative histories |
| Kafka | Useful for partitioned streaming but adds infrastructure and still needs atomic publication coordination |
| RabbitMQ | Supports queue delivery but requires additional historical traversal design |
| Webhooks first | Adds public endpoints, authentication and delivery operations before pull recovery is proven |
| Current-state polling alone | Supports recovery but loses transition discovery and delivery experiments |
| Distributed transactions | Independent HTTP participants and shipping effects cannot generally join |

## Consequences

Application developers can reproduce delivery failures locally without a paid service. Costs include storage, per-stream contention, polling latency, schema compatibility, independent recovery and temporary divergence. Measure contention before changing infrastructure. No global ordering, real financial integration, mandatory event sourcing, hosted isolation or institutional settlement is introduced. Settlement remains proposed for M6.

### Migration and rollback

1. Review the event catalogue, OpenAPI examples and additive Flyway migrations on fresh and upgraded databases. Keep capabilities disabled.
2. Prove atomic publication, rollback, concurrency and repair before enabling any transition promising events. Validate read-only access, pagination, authorization and resynchronization.
3. Enable independent store receipts, checkpoints and simulated shipping on isolated fixtures. Inject lost, duplicate, delayed and reordered observations, interrupted workers and expired cursors without changing committed history.
4. Require applicable M3 gates before general activation. For rollback stop affected admissions and dispatch, fence workers, retain history, checkpoints, receipts and jobs, restore compatible readers and reconcile before resuming. Never rewind one database, skip a backlog or downgrade to an incompatible reader. Fix forward where necessary.

## Verification

Use real PostgreSQL with Testcontainers, independent store transactions, HTTP clients, controlled participants and deterministic barriers. Inspect each system independently. These checks are proposed and unrun.

| ID | Acceptance check |
| --- | --- |
| EV-001 | Transition and event commit together |
| EV-002 | Insert failure rolls back state |
| EV-003 | Rollback publishes nothing |
| EV-004 | Repeated completion yields one fact |
| EV-005 | Repair uses original evidence |
| EV-006 | Conflicting identity blocks |
| EV-007 | Appender requires caller transaction |
| EV-008 | Internal retries emit no business event |
| EV-009 | Writers preserve commit order |
| EV-010 | Rollback releases position |
| EV-011 | Consumer cannot skip paused writer |
| EV-012 | Separate streams progress concurrently |
| EV-013 | Multi-event order is deterministic |
| EV-014 | Older version cannot regress state |
| EV-015 | Resource versions remain independent |
| EV-016 | Timestamp changes preserve order |
| EV-017 | First page respects scope |
| EV-018 | Resume is exclusive |
| EV-019 | Repeated cursor preserves event ID |
| EV-020 | New attempt has distinct delivery ID |
| EV-021 | Reject invalid limits |
| EV-022 | Reject malformed cursor |
| EV-023 | Recover expired cursor |
| EV-024 | Deny foreign stream |
| EV-025 | Empty page preserves checkpoint |
| EV-026 | Concurrent appends remain visible |
| EV-027 | Reject old generation |
| EV-028 | Large positions round-trip exactly |
| EV-029 | Receipt and checkpoint commit together |
| EV-030 | Receipt failure prevents advancement |
| EV-031 | Duplicates retain one receipt |
| EV-032 | Late poller cannot regress checkpoint |
| EV-033 | Restart without redelivery discovers work |
| EV-034 | Processed receipt stays processed |
| EV-035 | Expired owner cannot commit |
| EV-036 | Version gap triggers inspection |
| EV-037 | Unsupported schema opens review |
| EV-038 | Contradictory duplicate is quarantined |
| EV-039 | Eligible payment permits one decision |
| EV-040 | Hold cannot ship |
| EV-041 | UNKNOWN cannot ship |
| EV-042 | Different events cannot duplicate fulfilment |
| EV-043 | Inspection recovers missed notification |
| EV-044 | Decision and job commit together |
| EV-045 | Lost reply preserves shipping identity |
| EV-046 | Known refund or locally committed `PENDING` adverse receipt (refund/dispute) blocks shipment: pause worker A after `PAID v4`, commit the linked receipt and advance the checkpoint with its processor paused, resume A, and verify zero fulfilment decisions and zero shipping jobs even while the order projection still says `PAID` |
| EV-047 | Delayed refund follows Option A (force both commit orders between receipt insertion and decision: receipt wins blocks; decision wins applies queued, uncertain or dispatched handling) |
| EV-048 | Delayed dispute follows Option A (force both commit orders between receipt insertion and decision: receipt wins blocks; decision wins applies queued, uncertain or dispatched handling) |
| EV-049 | Unexpected partial collection enters review |
| EV-050 | Reversed checkout never fulfils |
| EV-051 | Expiry triggers inventory recovery |
| EV-052 | Scan survives restart |
| EV-053 | Concurrent events above H survive |
| EV-054 | Overlap has no additional effect |
| EV-055 | Old delivery is quarantined |
| EV-056 | Parallel fixtures have independent streams |
| EV-057 | Failed restore prevents unsafe processing |
| EV-058 | Virtual pause permits recovery |
| EV-059 | Virtual advance cannot steal lease |
| EV-060 | Historical replay cannot dispatch live effects |

| Traceability | Checks |
| --- | --- |
| FR-09–11, FC-011a, CM-041 | EV-001–008, EV-035, EV-039 |
| FR-12 | EV-009–038, EV-051–056 |
| FR-13, FC-011b/c/d | EV-029–050 including restart without redelivery and both Option A races |
| FC-024 | EV-041, EV-050 and independent financial assertions in Scenario F |
| FR-24, NFR-04 | EV-024, EV-027, EV-055–060 |
| NFR-05 | Verify ownership, operator separation, credential freshness and redaction alongside EV-024 and EV-027 |

## Related proposals

- [Glossary #445](https://github.com/mhnuk2007/finsim/pull/445)
- [Product vision #446](https://github.com/mhnuk2007/finsim/pull/446)
- [Financial domain model #447](https://github.com/mhnuk2007/finsim/pull/447)
- [Sandbox architecture #448](https://github.com/mhnuk2007/finsim/pull/448)
- [M3 SRS #451](https://github.com/mhnuk2007/finsim/pull/451)
- [M3 SDD section 8 #452](https://github.com/mhnuk2007/finsim/pull/452)
- [Financial correctness matrix #455](https://github.com/mhnuk2007/finsim/pull/455)
- [Transition plan #456](https://github.com/mhnuk2007/finsim/pull/456)
- [M3 test strategy #457](https://github.com/mhnuk2007/finsim/pull/457)
- [Requirements traceability #458](https://github.com/mhnuk2007/finsim/pull/458)

Planned ADRs 0014–0018 address lifecycle isolation, return capacity, statements, disputes and recorded replay respectively. Preserve original financial references and distinguish recorded deliveries from new execution.
