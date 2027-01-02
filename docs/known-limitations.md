# Running a reliable FinSim experiment

FinSim is pre-alpha. Use synthetic participants and a private sandbox for write tests. The [Milestone 2 tracker](https://github.com/mhnuk2007/finsim/issues/300) links the evidence, acceptance criteria and current status. These notes describe constraints at the time of the review. A proposed fix or performance experiment is not a shipped guarantee.

## Choose the right environment

| Environment | Where state lives | Fresh USD sender / recipient | After one $50 lost credit reply and successful resolution |
| --- | --- | --- | --- |
| [Demo Workbench](https://finsim.mhnuk2007.tech/cockpit/?tab=workbench&mode=demo&network=sandbox) | Browser tab | 1,000 / 500 | 950 / 550 |
| [Java sample banks](quickstart.md#local-recovery) | Independent processes | 1,000 / 100 | 950 / 150 |
| [Offline scenario](scenarios/lost-credit-timeout-and-recovery.yaml) | New in-memory fixture per run | 500 / 100 | 450 / 150 |

The sender is `bank-a:ACC-1` and the recipient is `bank-b:ACC-2`. These are participant balances. The platform ledger has its own opening balances. Check the recipient immediately before and after resolution. A lost credit reply means the credit was already applied. A sum across both accounts alone cannot distinguish successful settlement from a refund.

## Reconcile participant balances with the platform

At the start of a run, record the bank balance and the platform's settled balance separately for each account and currency. For one completed payment with no other activity, [reconcile the movements](https://github.com/mhnuk2007/finsim/issues/348) using this equation.

```text
bank_now - bank_open = platform_now - platform_open = signed settled amount
```

For a USD 100 transfer the sender must move by −100 and the recipient by +100. Replaying the same request and key adds zero. Use exact decimals. During an unresolved payment, inspect the leg evidence before comparing final balances.

Each pair below is **bank-a ACC-1 / bank-b ACC-2** in USD. The test runs two processes of the same sample for each row. Java uses its default and `bank-b` profiles.

| Balance source | Fresh | After $100 and replay | Immediately after platform reset | After another $100 and replay |
| --- | --- | --- | --- | --- |
| Platform ledger | 1,000 / 250 | 900 / 350 | 1,000 / 250 | 900 / 350 |
| Java | 1,000 / 100 | 900 / 200 | 900 / 200 | 800 / 300 |
| Python | 500 / 100 | 400 / 200 | 400 / 200 | 300 / 300 |
| Node.js | 1,000 / 250 | 900 / 350 | 900 / 350 | 800 / 450 |
| Go | 500 / 100 | 400 / 200 | 400 / 200 | 300 / 300 |

For example, Java bank-b and the platform both gained $100 even though their settled balances differ by $150. A platform reset creates a new run and seeds the ledger again. It leaves the running banks and their idempotency records intact. **Record a new opening pair before the next payment.** For Java bank-b the next credit gives `300 − 200 = 350 − 250 = 100`. Restarting an external bank would erase evidence of the carry-over.

### Reproduce the comparison

From the repository root, use Bash 4+, JDK 21, Docker for Testcontainers, Node.js 22, Python 3.11+ and Go 1.22+. Leave loopback ports 19001 and 19002 free.

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r samples/bank-python/requirements-runtime.txt
npm --prefix samples/bank-node ci
bash scripts/reconcile-sample-banks.sh
```

The [integration test](../finsim-api/src/test/java/io/github/mhnuk2007/finsim/SampleBankReconciliationTests.java) uses the platform transfer service, a disposable PostgreSQL database and real HTTP payment legs. It reads the ledger by run ID and audits both runs. Java exposes `/sample/accounts` as a demo helper. The other three samples expose it only in the loopback test fixtures. Balance reads are outside the four required participant operations.

To inspect a private Java Compose stack manually, read `/sample/accounts` on ports 9001 and 9002 and run the following query against its PostgreSQL database at each checkpoint. Keep the run ID with the readings. Direct sample payments and conformance checks can change the bank balances independently.

```sql
SELECT a.simulation_run_id, a.institution_id, a.account_reference, a.settled_balance
FROM accounts a
JOIN simulation_state s ON s.active_run_id = a.simulation_run_id
WHERE s.lifecycle_status = 'ACTIVE'
  AND a.currency = 'USD'
  AND (a.institution_id, a.account_reference) IN (('bank-a', 'ACC-1'), ('bank-b', 'ACC-2'))
ORDER BY a.institution_id;
```

After [#473](https://github.com/mhnuk2007/finsim/pull/473) (`V16`), `simulation_state.active_run_id` identifies the **target** run while `lifecycle_status` is `RESTORE_PENDING` or `FAILED_RESTORE`. Filter on `s.lifecycle_status = 'ACTIVE'`, verify the returned `simulation_run_id` matches the expected run, and treat an empty result as an inconclusive checkpoint rather than zero balances.

## What to check in the Cockpit

- **Recovery.** The [four $100 timeout cases](quickstart.md#recovery-cases) use the standard Demo form. The table above uses the $50 credit preset. After a confirmed debit, check the destination before sending any further payment.
- **Rejected replies.** The four cases start with valid accounts and sufficient funds. Demo Mode now preserves processed debit and credit refusals (leg, reason code, and emitter) when a `RESPONSE_LOST_AFTER_PROCESSING` timeout drops the reply (`#339`), while genuine `BEFORE_PROCESSING` timeouts still return `404 LEG_NOT_FOUND`.
- **Manual review.** If the source rejects a [reversal](contract-v1.md#pending-reversals), preserve the transfer ID and trace. Repeating Resolve against the recorded refusal keeps `needsManualReview` set and issues no further refund. The flag is also set when a leg or an ATM dispense is missing and the [store ID](contract-v1.md#store-id) of the bank or ATM does not prove that its store is the one from before the debit, or when it has never sent one and the run of the payment has ended. Such a payment of a bank without store IDs stays `UNKNOWN` after a plain restart too, since FinSim cannot tell the two apart.
- **Replay.** In Demo Mode, **Replay original request** becomes available after submission and reuses the captured request payload and idempotency key ([#302](https://github.com/mhnuk2007/finsim/issues/302) / [#509](https://github.com/mhnuk2007/finsim/pull/509)). Editing the form does not alter the captured request. Replay remains disabled in Live mode: the Cockpit sees an external reset only after it happened, and does not yet name the expected run in its requests. A new key starts a separate request.
- **Presets.** Send, Run Preset, Replay and Resolve report the payment outcome. A rejection shows its reason and which side rejected it ([#303](https://github.com/mhnuk2007/finsim/issues/303) / [#580](https://github.com/mhnuk2007/finsim/pull/580)). A preset adds one fault rule and removes only that rule. It does not run while another rule targets `bank-a` or `bank-b`. The API cannot limit a rule to one run, so on a shared writable server a payment that another session sends to `bank-b` at the same moment can still use the preset's rule up, and a rule added right after the last check can still act on the preset's transfer.
- **Evidence.** Demo account balances preserve their currency and up to eight fractional digits ([#307](https://github.com/mhnuk2007/finsim/issues/307) / [#510](https://github.com/mhnuk2007/finsim/pull/510)). Trace timestamps are displayed in UTC, with simulated (`S`), wall-clock (`W`) and virtual (`V`) timestamps identified separately, and immediate and repeated resolution preserve causal event order ([#308](https://github.com/mhnuk2007/finsim/issues/308) / [#511](https://github.com/mhnuk2007/finsim/pull/511), [#316](https://github.com/mhnuk2007/finsim/issues/316) / [#529](https://github.com/mhnuk2007/finsim/pull/529)). Compare exact account balances and ordered financial effects when validating recovery. Demo Mode now records both attempts on rejected legs and compensating reversals (`#340` / `#399`), and ATM `QUERY_DISPENSE` performs and traces both reads (`#357` / `#398`), while a duplicate delivery on ordinary Java payment/ATM calls can still omit its first call from the trace ([#115](https://github.com/mhnuk2007/finsim/issues/115)).
- **Fault seeds.** The Cockpit fault form accepts only integers in plain digits within the JavaScript safe range (±9007199254740991) and rejects other values before posting, so `9007199254740993` is never silently sent as `9007199254740992`. Demo narrows a seed to its low 32 bits (`seed >>> 0`), so seeds that differ only above bit 31 produce the same random sequence. Use non-negative integers from 0 through 2³² − 1 to avoid collisions from this conversion.
- **Sharing.** A transaction URL cannot restore another tab’s Demo state ([#317](https://github.com/mhnuk2007/finsim/issues/317)). The link names its Demo session, and the Cockpit says when that session is gone. Share a fixture, seed, expected state, account deltas and revision instead.
- **External resets.** If another operator resets or restores a Live simulation, the Cockpit closes the payment of the ended run and names both runs. It reads the active run every 5 seconds while its tab is visible, on focus and on reconnect, so an action within that time can still reach the new run. The server refuses a request for an earlier run only if `FinSim-Simulation-Run` names that run, which the Cockpit does not send yet. A payment of an earlier run opens by its link or ID as history, without Resolve. A server that does not send `simulationRunId` leaves its run unknown. Other clients should compare `simulationRunId` with the `activeRunId` of `GET /api/v1/simulations/status` before acting on an earlier payment, and send the run they expect in `FinSim-Simulation-Run`.

## Integration and recovery

The following risks come from code review. Test with disposable stub banks before relying on recovery after a malformed reply or process interruption.

- The platform and direct HTTP scenario adapter check the transaction ID, direction, status and synthetic provenance on payment submissions and lookups ([#342](https://github.com/mhnuk2007/finsim/pull/342), [#358](https://github.com/mhnuk2007/finsim/issues/358)). Only a 404 with code `LEG_NOT_FOUND` and a nonblank message establishes absence. An empty lookup, unrelated 404 or malformed refusal leaves the outcome `UNKNOWN`. Resolve again when the participant can supply conclusive evidence.
- ATM dispense status queries now enforce the same contractual `404 LEG_NOT_FOUND` and identity/amount validation ([#338](https://github.com/mhnuk2007/finsim/issues/338) / [#403](https://github.com/mhnuk2007/finsim/pull/403)), and out-of-order confirmations before `QUERY_DISPENSE` are ignored without settling or compensating ([#343](https://github.com/mhnuk2007/finsim/issues/343) / [#402](https://github.com/mhnuk2007/finsim/pull/402)).
- **Concurrent recovery.** An original request that recovery has overtaken moves no more money or cash. [Two cases](#stale-payment-recovery) are left in which a call arrives too late.
- Keep the engine, seed and ordering fixed. [Legacy Java snapshots](architecture/simulation-lifecycle.md#fault-generator-replay) assume double-only draws. Browser Demo Mode has its own generator. For [overlapping rules](contract-v1.md#overlapping-fault-rules), register them in the intended order and keep the order of outbound calls fixed.
- [Snapshot restore](architecture/simulation-lifecycle.md) requires the original JVM boot. Restore and reset create new platform runs. Neither rewinds participant balances, idempotency records or ATM cassettes. The server holds at most `finsim.simulation.max-snapshots` of them (default 100) and then refuses a capture until one is [retired](architecture/simulation-lifecycle.md#what-stays-in-memory). The sample banks keep every payment leg until they stop. The Java one refuses new payments once [its ledger is full](architecture/simulation-lifecycle.md#what-stays-in-memory), the others have no limit. Restart them between long sessions, after open payments are settled ([#328](https://github.com/mhnuk2007/finsim/issues/328)).
- After a [replacement-host restore](restore-drill.md), check the run ID and the original participant records before trying recovery. A fresh bank or ATM can report a previously applied leg or dispense as absent, which FinSim notices if it sends a [store ID](contract-v1.md#store-id) and made a new one with the restore. Transfers without a saved ID, as all from before `V22`, stay `UNKNOWN` then. Reusing an old key in a new run can create another payment.

### Stale payment recovery

`POST /api/v1/transfers/{transactionId}/resolve` can claim an `IN_PROGRESS` transfer that is older than `finsim.transfer.stale-in-progress-after` (default `PT30S`), and first looks for its `:settle` entry ([#306](https://github.com/mhnuk2007/finsim/issues/306)). That age cannot tell whether the original request has stopped. If it still runs, it has lost the transfer ([#585](https://github.com/mhnuk2007/finsim/issues/585), [ADR 0001](adr/0001-resolving-unknown-transfers.md#who-may-move-the-money-of-a-transfer)):

- **Transfer.** The original request sends no further leg and posts nothing. Its `:settle` entry can no longer follow the `:debit` and `:credit` of recovery.
- **ATM.** The original request does not send its dispense after recovery has taken the withdrawal over.
- **A call under way.** `/resolve` does not take a transfer over while a leg, a compensation or a dispense of it is under way in the same API process. It answers `409` for an `IN_PROGRESS` transfer and returns an `UNKNOWN` one unchanged.

Two cases are left. The participant reports the leg or the dispense as missing, recovery reverses or refunds, and the call arrives after that:

- **Several API processes on one database.** Another process cannot see the call under way. It sees only the age of an `IN_PROGRESS` transfer, so keep the threshold longer than a call can take. For an `UNKNOWN` transfer, send each `/resolve` to the same process, or run one.
- **Late delivery.** A call that timed out, or whose process was stopped, can still be on the network. Only the participant could refuse it ([#397](https://github.com/mhnuk2007/finsim/discussions/397)).

If one of them may apply, preserve the run ID, transaction ID, key and trace, and compare participant records, ATM evidence and ledger postings before taking further action.

A `409 CONCURRENT_MODIFICATION` response leaves the outcome uncertain ([#583](https://github.com/mhnuk2007/finsim/pull/583)). Retrieve the original transfer where possible. For a keyed request, only retry the unchanged payload with the original key in the same run. A reset or restore starts a new run where the same key can create another payment.

## Check posting identity across replay

Suppose two transfers, A and B, should each credit USD 100 to the same account. It opens at USD 500. All four exports below close at USD 700 and contain two distinct posting IDs. The totals alone cannot establish which transfers the bank credited.

| Before replay | After replay of A with its original key | Attribution before / after | Replay stability |
|---|---|---|---|
| P1 → A, P2 → B | P2 → B, P1 → A | PASS / PASS | PASS |
| P1 → A, P2 → A | P2 → A, P1 → A | FAIL / FAIL | PASS |
| P1 → A, P2 → unknown | P2 → unknown, P1 → A | INCOMPLETE / INCOMPLETE | INCOMPLETE |
| P1 → A, P2 → B | P1 → B, P2 → A | PASS / PASS | FAIL |

Assume complete exports of applied credits from the same account and run, with immutable posting IDs and transfer links. Compare each posting ID with its original transfer ID, ignoring row order. Count delivery attempts separately. An unchanged duplicate still fails attribution. Swapped links fail replay stability even when each snapshot looks correct. A proven violation takes precedence over missing evidence.

These are expected results for a [synthetic receiver fixture](https://github.com/mhnuk2007/finsim/discussions/498#discussioncomment-20945616) in a later phase of [#506](https://github.com/mhnuk2007/finsim/issues/506). FinSim execution remains `UNRUN` for this example. Debit effects and platform journals require [separate checks](testing/financial-correctness-matrix.md).

## Scale and shared deployments

Five published local measurement studies are available:

- [Simulation lifecycle benchmark](architecture/simulation-lifecycle.md) — snapshot capture, restore and reset.
- [Payment load benchmark](architecture/payment-load.md) ([#324](https://github.com/mhnuk2007/finsim/issues/324)) — transfers, recovery and authorization capture using local in-process participant doubles (excludes external HTTP processing). The study also records statement and commit budgets for stage saves and trace writes ([#326](https://github.com/mhnuk2007/finsim/issues/326)).
- [Capture pool study](architecture/capture-pool.md) ([#325](https://github.com/mhnuk2007/finsim/issues/325)) — database connection occupancy during authorization capture settlement (`V15`).
- [Fault-rule contention profile](architecture/fault-load.md) ([#327](https://github.com/mhnuk2007/finsim/issues/327) / [#505](https://github.com/mhnuk2007/finsim/pull/505), [#566](https://github.com/mhnuk2007/finsim/issues/566)) — active-rule queries, monitor contention and per-attempt retry cursor checks.
- [Large directories in the Cockpit](architecture/large-directories.md) ([#371](https://github.com/mhnuk2007/finsim/issues/371)) — the Workbench in a browser with 2 to 250 banks.

Use a private stack for load tests. Review [deployment controls](../SECURITY.md) before enabling shared writes. Hosted rate limits and cleanup are tracked in [#281](https://github.com/mhnuk2007/finsim/issues/281).
