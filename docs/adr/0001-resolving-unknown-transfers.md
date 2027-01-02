# ADR 0001: Resolving `UNKNOWN` transfers (lost credit leg)

- **Status:** Accepted
- **Date:** 2026-11-08
- **Deciders:** @mhnuk2007

## Context

A transfer moves money in two legs: `DEBIT` at the source institution, then `CREDIT` at the destination. Each leg is an HTTP call to an independent institution, and any call can time out.

A timeout is ambiguous. The institution may or may not have applied the leg. FinSim therefore marks the transfer `UNKNOWN` (never `REJECTED`) and blocks retries (`409 RECONCILIATION_REQUIRED`) until `POST /api/v1/transfers/{id}/resolve` has asked the institutions what happened.

The risky case is a transfer where the debit was applied and the credit leg's outcome is unknown. Depending on what the destination reports, FinSim must either finish the transfer or undo the debit, without ever creating or destroying money. The first draft of `docs/contract-v1.md` left this undecided, and issue 12 (the resolve endpoint) depends on it.

Constraints from the locked rules:

- FinSim never mutates an institution's data directly. Any correction is a call through the contract.
- Every financial mutation is idempotent.
- `UNKNOWN` is resolved before any retry. This applies to retries by the caller; recovery steps taken by `resolve` itself are part of reconciliation.
- Participants report only what they know. `UNKNOWN` is never a participant status.

## Decision

`resolve` uses **forward recovery first, backward recovery only on a definitive rejection.** It never guesses.

For each `resolve` call, FinSim queries leg status with `GET /finsim/v1/payments/{transactionId}?leg=...`. Apply the [store ID rules](#replaced-stores) before acting on any `404 LEG_NOT_FOUND`. If those rules require manual review, skip the rejection and retry rows below.

| Debit leg at source | Credit leg at destination | Action | Result |
|---|---|---|---|
| not found (`404`) | not sent | Nothing was applied. | `REJECTED`, code `FINSIM_TIMEOUT`, emitted by `FINSIM` |
| `REJECTED` | not sent | Nothing was applied. | `REJECTED`, with the source's reason code, emitted by `SOURCE` |
| `COMPLETED` | `COMPLETED` | Both legs applied; the original response was lost. | `COMPLETED` |
| `COMPLETED` | not found (`404`) | The credit never arrived. Re-send the same `CREDIT` once with the **same** `Idempotency-Key`. | Re-evaluate from the response: `COMPLETED`, `REJECTED` (see next row), or still `UNKNOWN` |
| `COMPLETED` | `REJECTED` | Destination definitively refused. Reverse the debit (see below). | `REJECTED` with the destination's reason code, emitted by `DESTINATION`, after the reversal completes |
| `COMPLETED` | `ACCEPTED` (not yet `COMPLETED`) | Destination is still processing. | stays `UNKNOWN` |
| any missing leg that requires [manual review](#replaced-stores) | | The store that could tell may be gone. Nothing is sent. | stays `UNKNOWN` with its `pendingAction`, flagged `needsManualReview` |
| `COMPLETED` | not found, and the credit sent again gets `409 IDEMPOTENCY_CONFLICT` | The bank knows the key with another request. Nothing is reversed ([Conflicts](#idempotency-conflicts)). | stays `UNKNOWN` with `RETRY_CREDIT`, flagged `needsManualReview` |
| any leg query times out or errors | | Cannot decide. | stays `UNKNOWN`; `resolve` can be called again |

### The reversal

- A reversal is a **new `CREDIT` leg to the source institution** with its own transaction id `<transactionId>-rev`, its own idempotency key `<transactionId>-rev`, and `reversalOf: <transactionId>` in the request.
- The original debit is never edited or deleted. The reversal is a separate, traceable transaction. (When the ledger arrives in M2, this becomes an `Adjustment` of type `REVERSAL`.)
- Until the reversal reports `COMPLETED`, the transfer stays `UNKNOWN` with `pendingAction: REVERSE_DEBIT`. If the reversal call times out, `resolve` can be called again; the stable key makes re-sending safe.
- If the reversal is itself `REJECTED` by the source, the transfer stays `UNKNOWN` and is flagged `needsManualReview`. FinSim does not silently accept an inconsistent state. A manual-resolution path is out of scope for M1.

### Idempotency conflicts

`409 IDEMPOTENCY_CONFLICT` says that the participant has seen the key with another request. It does not say whether that request was applied, so it is no rejection ([#596](https://github.com/mhnuk2007/finsim/issues/596)).

- The payment stays `UNKNOWN` with the pending action of its leg and `needsManualReview`. A conflict never causes a reversal or a compensation. The trace keeps the answer with its code.
- The next `resolve` asks the participant again. If it reports the leg, that record decides, and the flag goes away. If the leg is still missing, it is sent again, and a timeout of that call leaves the flag set: the stage history keeps the conflict.
- This happens to payments from before FinSim wrote each amount in one way ([contract rule 3](../contract-v1.md#request-and-response-rules)): their first request can have `100` or `100.00000000`, and the one sent again has `100.00`. If the first one arrives after the lookup, the second one conflicts with it.
- An earlier version saved such a conflict as a rejection with `REVERSE_DEBIT`. If the source has no reversal yet, `resolve` goes back to the credit. A reversal that was already sent stays.

### Replaced stores

A bank that lost its store answers `404` for a leg that it had applied. Taken as "never received", that answer turned a debited transfer `REJECTED`, and sent a credit or a reversal a second time ([#563](https://github.com/mhnuk2007/finsim/issues/563)). A participant can therefore name its store in the response header `FinSim-Store-Id`. FinSim saves the ID of both banks before the debit and never changes it afterwards.

- A missing leg counts as never received only if the reply carries the saved ID. Another ID, none, or an invalid one leads to a manual review.
- Without a saved ID, a missing leg counts as never received only if the bank has never sent an ID and the run of the payment is still active. This covers banks without store IDs. An ended run can mean that the API came back on another host, together with a new bank, so a missing leg of its payments needs a manual review. So does a reply with an invalid ID, which is not the same as none. Once a bank has sent one, a later reply without it does not bring the old rule back, also after a restart of the API, and transfers from before its first ID need a manual review.
- A leg that is found counts in any store, since it is the bank's own record. The trace shows the ID of each reply.
- FinSim asks a bank for its ID only when it has heard nothing from it since the API started, and each time before `resolve` sends the compensation of an ATM withdrawal to a bank [without `STATUS_QUERY`](0002-atm-participant-and-partial-dispense.md#7-replaced-stores), outside any database transaction. A delayed response from an earlier call cannot overwrite a newer observation.

#### Retrying the same leg

Suppose the destination reports a missing credit and `resolve` retries it. Both attempts use the original credit key. If the bank accepts the first arrival, it applies one credit and recognizes the other attempt as a replay.

A matching ID proves that the store is the same, not that a delayed original request can no longer arrive ([discussion 397](https://github.com/mhnuk2007/finsim/discussions/397)). Stable keys and the bank's idempotency cover that case, as before. [ADR 0002](0002-atm-participant-and-partial-dispense.md#7-replaced-stores) applies the same rule to ATM withdrawals. [Store ID](../contract-v1.md#store-id) lists the other limits.

**Late first delivery.** If recovery [reverses or refunds a payment](../known-limitations.md#stale-payment-recovery) before the original operation reaches the participant, the participant may apply both. Each operation has its own key.

### Full stores

A bank that keeps every idempotency key needs memory for each payment, and a key that it drops can be paid twice. A bounded bank therefore refuses new legs when it is full ([#328](https://github.com/mhnuk2007/finsim/issues/328)). Of the sample banks, the Java one does.

- The refusal is `422 MS03`, a definitive rejection: the leg was not applied and never will be. The bank stores nothing for it, so a status query gives `404 LEG_NOT_FOUND`.
- After the first refusal the bank takes no unknown key until it starts again with a new store, except for the refunds below. Otherwise the key of a refused debit could be used for a smaller leg, and a retry of the debit would meet another history.
- Each completed debit keeps room for one refund: the reversal above, or the [compensation](0002-atm-participant-and-partial-dispense.md#4-compensating-credit-reversalof--null-vs-ms03) of an ATM withdrawal. Only a leg that matches the debit in account, currency and amount may use it. Any other leg under the names of that refund is refused and not stored.
- Such a refund is taken under a refused key too, since the bank did not store that key. The key then belongs to the refund, and the refused leg gets `409 IDEMPOTENCY_CONFLICT` instead of `MS03`. Neither answer applies it. FinSim gives each operation its own key, so this needs another client.
- `resolve` needs no new rule. The credit is missing, so it is sent again with its own key. Only the refusal of that call causes the reversal, and a first attempt that arrives afterwards finds the bank full.
- A restart gives room, but also a new store ID, so the open payments of the old store need a manual review.

### Properties that always hold

1. **Conservation:** across source and destination, total balance never changes except by completed transfers. After `resolve` reaches a terminal state, either both legs are applied (`COMPLETED`) or the net effect is zero (`REJECTED`).
2. **`resolve` is idempotent:** calling it repeatedly, or concurrently, never applies a leg twice.
3. **No terminal state without evidence:** `COMPLETED` and `REJECTED` after a timeout are reached only from a participant's reported status, never from FinSim's assumption.
4. **Trace evidence.** Each status query, re-send and reversal should appear in the trace. For simulated duplicate delivery, the first outbound call can still be missing ([#115](https://github.com/mhnuk2007/finsim/issues/115)).
5. **One owner:** only the request that owns a transfer moves its money. See below.

### Who may move the money of a transfer

A `resolve` can claim a stale `IN_PROGRESS` transfer whose first request still runs, and two `resolve` calls can work on one transfer at once. The `version` of the transfer decides: each save, claim and renewal raises it, and a request whose version is out of date has lost the transfer ([#585](https://github.com/mhnuk2007/finsim/issues/585)).

- **Postings:** the new state, its journal entries, the withdrawal row and the trace events are saved in one transaction. It writes the transfer first, which locks the row and checks the version. A request that lost the transfer posts nothing.
- **Calls:** directly before each `DEBIT`, `CREDIT`, reversal, compensation or dispense, and after any simulated delay, a short transaction checks the version, raises it and renews `updated_at`. A request that lost the transfer sends nothing.
- **A call under way:** the API process marks the transfer before that renewal and removes the mark when the call has returned. Until then `resolve` leaves the transfer alone, however short `finsim.transfer.stale-in-progress-after` is: it answers `409` for an `IN_PROGRESS` transfer and returns an `UNKNOWN` one unchanged. It looks for the mark after it has read the version, so a call that starts later makes its claim or its save fail.
- **No lock during a call:** no transaction is open while FinSim waits for a participant or for a simulated delay.

Two cases are left, in which a call can arrive after recovery has found it missing:

- **Several API processes on one database.** The mark exists only in the process that sends the call. Another process sees only the version and the age of the transfer. For an `IN_PROGRESS` transfer the threshold protects a call under way there, so it has to be longer than a call can take. An `UNKNOWN` transfer, whose call comes from another `resolve`, has no such threshold. The connection timeout (2 seconds) and the read timeout (4 seconds) of a call are no limit for the whole of it.
- **Late delivery.** A call that timed out, or whose process was stopped, can still be on the network.

The idempotency key covers a leg that `resolve` sent too, but not one that it found missing and then reversed or refunded. Only the participant could refuse such a call, for example by an expiry time in it ([#397](https://github.com/mhnuk2007/finsim/discussions/397)).

### Contract changes

- `PaymentLegRequest` gains an optional field `reversalOf` (transaction id being reversed). Institutions may use it for display or reconciliation; it does not change idempotency rules.
- `Transfer` gains `pendingAction` (`NONE`, `RETRY_CREDIT`, `REVERSE_DEBIT`) and `needsManualReview` (boolean), populated while the state is `UNKNOWN`.
- Participant replies gain the optional header `FinSim-Store-Id`. See [Store ID](../contract-v1.md#store-id).
- `FINSIM_TIMEOUT` is added as a FinSim-specific reason code (not an ISO 20022 code), documented as such.
- A request that lost its transfer to another one, such as a `resolve`, ends with `409 CONCURRENT_MODIFICATION`, not `IDEMPOTENCY_CONFLICT`: the payment may have been made. Idempotency is scoped to the simulation run, so the client retries the identical request only with the original key in the same run. If the active run has changed, for example after a reset or a restore, it verifies the original outcome before it submits another payment. A retry with the run ID in `FinSim-Simulation-Run` is refused in another run ([ADR 0005](0005-simulation-snapshot-reset-restore.md)).
- Participants **must** honor idempotency: the same key with the same body returns the original result. `finsim verify` checks this.

## Alternatives considered

| Option | Why not |
|---|---|
| Reverse the debit whenever the credit's outcome is unknown | Can undo money the destination actually applied, creating a duplicate loss. Reversal must wait for a definitive rejection. |
| Mark the transfer `REJECTED` on timeout and let humans reconcile | Violates the rule that a timeout never collapses into failure, and leaves the debit applied with no credit. |
| Keep retrying the credit forever in the background | Hides the failure, makes outcomes timing-dependent, and breaks deterministic replay. `resolve` stays an explicit, traced action. |
| Two-phase commit across institutions | Requires participants to implement prepare/commit, which raises the bar for joining a network and doesn't match how most real payment rails work. |
| Time-based automatic give-up | Needs the virtual clock (M2). Deferred; until then a transfer may remain `UNKNOWN` until someone calls `resolve`. |

## Consequences

- **Easier:** the behavior is deterministic and explainable from the trace. Every outcome follows from a participant's reported status.
- **Harder:** institutions must implement the status query and idempotency correctly. A transfer can remain `UNKNOWN` for a long time if an institution stays unreachable, and a failed reversal needs a manual path that is not built yet.
- **Migration:** update the OpenAPI spec and `docs/contract-v1.md` (done alongside this ADR); update issue 12 and the property-based test in issue 14.
- **Locked rules touched:** idempotency and `UNKNOWN`-before-retry. This ADR clarifies, but does not weaken, either rule.

## Verification

- Scenario tests for each row of the decision table, using fault rules to force timeouts at each leg.
- Property-based test: random sequences of timeouts, duplicate deliveries, and repeated `resolve` calls always satisfy conservation and idempotency.
- Test that a reversal is applied exactly once, even when its first attempt times out.
- `finsim verify` check: duplicate key returns the original result; unknown leg returns `404`; a participant that names its store does so with one valid ID on every reply.
