# Running a reliable FinSim experiment

FinSim is pre-alpha. Use synthetic participants and a private sandbox for write tests. The [Milestone 2 tracker](https://github.com/mhnuk2007/finsim/issues/300) links the evidence, acceptance criteria and current status. These notes describe constraints at the time of the review. A proposed fix or performance experiment is not a shipped guarantee.

## Choose the right environment

| Environment | Where state lives | Fresh USD sender / recipient | After one $50 lost credit reply and successful resolution |
| --- | --- | --- | --- |
| [Demo Workbench](https://finsim.mhnuk2007.tech/cockpit/?tab=workbench&mode=demo&network=sandbox) | Browser tab | 1,000 / 500 | 950 / 550 |
| [Java sample banks](quickstart.md#local-recovery) | Independent processes | 1,000 / 100 | 950 / 150 |
| [Offline scenario](scenarios/lost-credit-timeout-and-recovery.yaml) | New in-memory fixture per run | 500 / 100 | 450 / 150 |

The sender is `bank-a:ACC-1` and the recipient is `bank-b:ACC-2`. These are participant balances. The platform ledger has its own opening balances. Check the recipient immediately before and after resolution. A lost credit reply means the credit was already applied. A sum across both accounts alone cannot distinguish successful settlement from a refund.

## What to check in the Cockpit

- **Recovery.** Both Demo and Java follow the [ADR 0001 policy](adr/0001-resolving-unknown-transfers.md): on a lost **debit** reply, resolution checks the debit status and continues forward to credit when the debit was already applied. Use the lost **credit** reply for the quickstart walkthrough.
- **Replay.** Use a recorded payload and original key. Replay Key can submit a new transfer before Send or use edited fields ([#302](https://github.com/mhnuk2007/finsim/issues/302)). A new key starts a separate request.
- **Presets.** In a fresh Demo tab, read the transfer state and reason. A success notification can accompany a rejection ([#303](https://github.com/mhnuk2007/finsim/issues/303)). Avoid presets on shared writable servers because they can clear unrelated rules ([#304](https://github.com/mhnuk2007/finsim/issues/304)).
- **Evidence.** Two-decimal labels can hide a fractional change ([#307](https://github.com/mhnuk2007/finsim/issues/307)). Check exact decimal strings. Wait for the trace to load and compare event order before durations. The clocks can show different zones and immediate resolution can produce an earlier timestamp ([#308](https://github.com/mhnuk2007/finsim/issues/308), [#316](https://github.com/mhnuk2007/finsim/issues/316)). A duplicate delivery can omit its first call from the Java trace ([#115](https://github.com/mhnuk2007/finsim/issues/115)).
- **Sharing.** A transaction URL cannot restore another tab’s Demo state ([#317](https://github.com/mhnuk2007/finsim/issues/317)). Share a fixture, seed, expected state, account deltas and revision instead.

## Integration and recovery

The following risks come from code review. Test with disposable stub banks before relying on recovery after a malformed reply or process interruption.

- Return complete leg responses with matching `transactionId`, `direction`, `status` and `provenance`. An empty success response can be mistaken for absence during resolution ([#305](https://github.com/mhnuk2007/finsim/issues/305)).
- An interrupted attempt may remain `IN_PROGRESS` even after a participant applied a leg. The resolve endpoint accepts `UNKNOWN`. Preserve the original run, key, transaction ID, trace and bank records for investigation. Avoid resubmitting under a new key ([#306](https://github.com/mhnuk2007/finsim/issues/306)).
- Keep the engine, seed and ordering fixed. Snapshot restoration can diverge after mixed integer and double draws ([#321](https://github.com/mhnuk2007/finsim/issues/321)). Avoid overlapping rules when order matters ([#322](https://github.com/mhnuk2007/finsim/issues/322)).
- [Snapshot restore](architecture/simulation-lifecycle.md) requires the original JVM boot. Restore and reset create new platform runs. Neither rewinds participant balances, idempotency records or ATM cassettes. Monitor retained state during long sessions ([#328](https://github.com/mhnuk2007/finsim/issues/328)).

## Scale and shared deployments

The published [lifecycle benchmark](architecture/simulation-lifecycle.md) measures snapshot capture, restore and reset. Transfer throughput, authorization connection occupancy, trace costs and rule contention need separate [local measurements](https://github.com/mhnuk2007/finsim/issues/324). Use a private stack for load tests. Review [deployment controls](../SECURITY.md) before enabling shared writes. Hosted rate limits and cleanup are tracked in [#281](https://github.com/mhnuk2007/finsim/issues/281).
