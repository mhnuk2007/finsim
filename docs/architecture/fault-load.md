# Fault-rule query and retry profile

This [#327](https://github.com/mhnuk2007/finsim/issues/327) experiment measures one outbound fault decision. [#566](https://github.com/mhnuk2007/finsim/issues/566) measured it again for the query that [leaves used-up rules out](#used-up-rules-left-out-of-the-query), which production uses now. It uses [#324's local load setup](payment-load.md) with a disposable PostgreSQL 17 cluster, Spring, Hibernate, the migrated schema, four worker threads, an eight-connection pool and the same 512 MiB Java 21 heap. No participant HTTP requests, transfer orchestration or injected delays enter the timings.

## Reproduce

Follow the [PostgreSQL prerequisites](payment-load.md#reproduce) and run from the root as an unprivileged user.

```bash
./gradlew :finsim-api:test --tests '*FaultRetryTest' --tests '*FaultServiceTest'
bash scripts/payment-load.sh smoke faults      # 1 × 32 calls per cell
bash scripts/payment-load.sh baseline faults   # 3 × 128
bash scripts/payment-load.sh full faults       # 3 × 1,024
```

The second argument selects the opt-in fault profile. Omitting it runs the original payment suite. Each run replaces the selected profile under `finsim-api/build/fault-load/<profile>/`. Check for a fresh `summary.json` before using the results. It records the revision, runtime, workload and per-repetition metrics. `samples.jsonl` contains the individual calls grouped by worker. `plans.txt` contains PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` output for both full-row selects, with and without used-up rules, on each fixture.

## What varies

Four banks each hold 0, 10 or 1,000 rows. The empty control has one cell per topology and query path. Nonempty histories are all active, 90% depleted, fully depleted, or all active with no matching stage. The fixture mixes wildcard and DEBIT rules, calls `debit_source` with uppercase bank names, and uses CREDIT for the no-match control. Active rules have unlimited counts, probability 0.25 and seed 42 plus their one-based position. Depleted rows have zero remaining uses.

Four workers start together and split calls equally, either against one shared target or one bank per worker. Each path gets 32 untimed calls per cell. The first path rotates across repetitions. Each batch resets the evaluator streams. Before recording results, the fixture checks fetched row counts, the unordered collection of winner IDs and every final PRNG state across paths. The order of worker completion can vary.

| Path | Database | Java |
| --- | --- | --- |
| `DEFENSIVE` | Test-only repository query for every rule of the target, case-insensitive, ordered by registration position then ID. This was the production query before #566 | Filter active, sort again, map and evaluate |
| `QUERY_ONLY` | Same repository query | Same pipeline without the second sort |
| `ACTIVE_ONLY` | Production repository query: adds `remainingCount is null or remainingCount > 0` with the same target and order | Same pipeline as `DEFENSIVE` |

The first two paths isolate the cost of the sort, `DEFENSIVE` and `ACTIVE_ONLY` that of the query. All three go through a Spring Data repository proxy and use the same transaction template and real synchronized evaluator. Timed calls use the test harness to vary ordering without modifying production code.

- Rows count hydrated entities per call. Bytes are mean worker-thread allocations from the JDK thread management bean, excluding PostgreSQL and other threads.
- Total latency spans transaction acquisition through completion. Monitor entry measures elapsed time to enter the evaluator's intrinsic lock, including clock overhead and possible descheduling. Evaluation times the reentrant call while holding that lock. Empty candidate lists bypass evaluation and record zero for both. Neither measure is a CPU-time counter.
- Each p95 is the nearest rank within one repetition. Reproduce on the same host before drawing conclusions about small deltas. There are no latency thresholds in CI.

## Sorting and synchronization safeguards

Keep the reversed-input regression in [FaultServiceTest](../../finsim-api/src/test/java/io/github/mhnuk2007/finsim/faults/FaultServiceTest.java). A query-only implementation relies on ordered input and cannot repair the intentionally reversed tied rows in that test. Before removing the sort, move the order guarantee to a tested repository boundary. Insert tied rows in reverse ID order and check both ordered reads against PostgreSQL, including snapshot restore. Keep a service-level guard that detects an out-of-order source or explicitly retain normalization. Sorting a snapshot and selecting a winner must agree.

## Retry and restore

[FaultRetryTest](../../finsim-api/src/test/java/io/github/mhnuk2007/finsim/faults/FaultRetryTest.java) fixes A at probability 0.70, seed 42, two uses and stage DEBIT. B and C are guaranteed one-use wildcard rules. The test interleaves a second outbound CREDIT call between selection and the conditional write using a repository double. It can consume B without visiting A's stream. The test repeats both paths after restoring the rules and evaluator snapshot.

| Outbound call and attempt | Selected | A draw index | A cursor | Remaining A/B/C after write |
| --- | --- | ---: | ---: | --- |
| Uncontended DEBIT, 1 | B | 1 | 15386904305625 | 2/0/1 |
| Contended DEBIT, 1 | B, conditional write loses | 1 | 15386904305625 | 2/0/1 |
| Interleaved CREDIT, 1 | B, consumes last use before DEBIT writes | 1 | 15386904305625 | 2/0/1 |
| Contended DEBIT, 2 | A | 2 | 13493716152507 | 1/0/1 |

A misses at 0.727564 and wins at 0.683223 on retry. Guaranteed B and C create no PRNG streams. A draw belongs to an evaluation attempt. Losing the conditional decrement consumes that draw even when the same outbound call retries. The original caller returns A instead of B, and C remains untouched. Preserving a finite budget alone cannot establish identical retry outcomes.

The PostgreSQL preflight separately forces equal registration positions and checks ascending ID order. It compares the production service before restore with each candidate after restoring active rules and a nonzero cursor. It checks six decisions, all remaining counts and the full stream map after each step. A separate concurrent service probe sends 48 calls to a seven-use rule and 16 to an unrelated bank. It requires exactly seven matching triggers, no unrelated hits, nonnegative observed counts and a final count of zero.

## Baseline and recommendation

This is the record of #327, with the paths of its time. Its third path, `ACTIVE_SQL`, was a test-only query through a shared entity manager, without the second sort.

**Keep the defensive sort and the evaluator lock. Review SQL filtering separately.** No production code, random draw policy or [#99 transaction boundary](https://github.com/mhnuk2007/finsim/issues/99) changed.

The [fixture at 65740a2](https://github.com/innocentjasmine/finsim/commit/65740a20ad4a44142e47895943072d298d01d013) ran on a shared Linux x86-64 host with temporary memory-backed storage, Java 21.0.13.1, Spring Boot 4.2.1 and PostgreSQL 17.12. The [per-repetition CSV](fault-load-baseline.csv) contains the `results` array of `summary.json` in run order. All 54 cells completed three repetitions of 128 measured calls, for 20,736 calls plus 1,728 warmups. All correctness probes passed. The [18 query plans](fault-load-plans.txt) cover both predicates for every history.

The table reports the median of three per-run p95s in milliseconds, with mean allocated bytes per call in parentheses (also the median across runs). Each bank has 1,000 rows. Shared means all four workers use the same bank. Independent means four distinct banks.

| History | Targets | Defensive | Query only | Active SQL |
| --- | --- | ---: | ---: | ---: |
| Active | Shared | 36.43 (2,656,472) | 42.34 (2,640,144) | 39.36 (2,639,400) |
| Active | Independent | 42.83 (2,661,202) | 35.57 (2,644,874) | 31.82 (2,644,130) |
| 90% depleted | Shared | 47.58 (2,604,646) | 56.26 (2,602,782) | 7.78 (294,198) |
| 90% depleted | Independent | 40.93 (2,605,141) | 43.79 (2,603,277) | 8.92 (294,693) |
| All depleted | Shared | 54.78 (2,598,217) | 46.98 (2,598,089) | 9.08 (29,777) |
| All depleted | Independent | 31.87 (2,598,217) | 35.46 (2,598,089) | 3.79 (29,777) |
| No matching stage | Shared | 40.74 (2,746,753) | 42.99 (2,730,425) | 38.36 (2,729,681) |
| No matching stage | Independent | 33.49 (2,746,753) | 51.39 (2,730,425) | 88.10 (2,729,681) |

**Ordering.** Removing the Java sort saved 16,328 bytes per call with 1,000 active rules (about 0.6%) and only 128 bytes when all were depleted. The active p95 moved in opposite directions between target layouts. Shared defensive p95 varied from 35.99 to 86.88 ms across runs. These timings do not justify dropping the reversed-input protection.

**Filtering.** PostgreSQL used a sequential scan and in-memory quicksort in all 18 plans. With 4,000 rows across banks, filtering before hydration reduced rows returned per target from 1,000 to 100 or zero in the two depleted histories. The scan still visited the full table. At 10 fully depleted rules, independent p95 was 1.88 ms for query-only and 2.26 ms for active SQL. No-match histories still fetched every target row. The large-history result called for a follow-up with a Spring Data query and the defensive sort retained, which is the next section.

**Contention.** With 1,000 active rules on independent banks, median defensive monitor-entry and evaluation p95s were 1.58 µs and 39.60 µs. Scanning 1,000 stage mismatches raised them to 313 µs and 831 µs. Shared no-match values were 480 µs and 1,107 µs. Unrelated banks can wait on the same monitor, but transaction p95 was tens of milliseconds. Percentiles cannot be added or subtracted to attribute that latency. Repeat the full profile on a quiet host before considering narrower locking and its implications for snapshot consistency.

## Used-up rules left out of the query

**Adopted.** The query for an outbound call returns only unlimited rules and rules with uses left. The Java filter and sort behind it stay, and so do the lock and the snapshots, which use another query.

The full profile ran twice on one GitHub-hosted `ubuntu-24.04` runner (4 CPUs, Intel Xeon Platinum 8573C) with PostgreSQL 17.12 on memory-backed storage and Java 21.0.13.1, at [ce93d8f6](https://github.com/Nitjsefnie-OSC/finsim/commit/ce93d8f6f8f599ff6a02fa81359810030f47bf51). Each cell has six repetitions of 1,024 measured calls. All correctness probes passed. The [per-repetition CSV](fault-load-active-only.csv) has the results of both rounds. "Before" is `DEFENSIVE`, "now" is `ACTIVE_ONLY`: the median of the six p95s in milliseconds with the lowest and highest, and the median of the mean bytes allocated per call.

| Rules per bank | History | Targets | Rows before | p95 before | Bytes before | Rows now | p95 now | Bytes now |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | None | Shared | 0 | 0.43 (0.41 to 0.74) | 30,626 | 0 | 0.71 (0.51 to 0.91) | 31,802 |
| 0 | None | Independent | 0 | 0.70 (0.41 to 0.76) | 30,626 | 0 | 0.75 (0.44 to 0.82) | 31,802 |
| 10 | Active | Shared | 10 | 0.69 (0.68 to 1.08) | 57,566 | 10 | 0.95 (0.74 to 1.13) | 58,742 |
| 10 | Active | Independent | 10 | 0.75 (0.68 to 1.05) | 57,580 | 10 | 0.75 (0.71 to 1.15) | 58,756 |
| 10 | 90% used up | Shared | 10 | 0.69 (0.68 to 1.06) | 57,122 | 1 | 0.72 (0.56 to 0.90) | 36,642 |
| 10 | 90% used up | Independent | 10 | 0.73 (0.68 to 1.11) | 57,121 | 1 | 0.77 (0.56 to 0.98) | 36,641 |
| 10 | All used up | Shared | 10 | 0.88 (0.68 to 1.16) | 56,858 | 0 | 0.74 (0.46 to 0.76) | 31,802 |
| 10 | All used up | Independent | 10 | 0.67 (0.66 to 0.95) | 56,858 | 0 | 0.46 (0.45 to 0.66) | 31,802 |
| 10 | No matching stage | Shared | 10 | 0.69 (0.68 to 1.05) | 58,274 | 10 | 0.71 (0.71 to 1.02) | 59,450 |
| 10 | No matching stage | Independent | 10 | 0.84 (0.71 to 1.39) | 58,274 | 10 | 0.72 (0.71 to 1.45) | 59,450 |
| 1,000 | Active | Shared | 1,000 | 17.44 (16.78 to 17.80) | 2,655,138 | 1,000 | 17.22 (16.71 to 17.66) | 2,656,314 |
| 1,000 | Active | Independent | 1,000 | 16.74 (16.17 to 17.77) | 2,655,734 | 1,000 | 17.24 (16.61 to 17.91) | 2,656,910 |
| 1,000 | 90% used up | Shared | 1,000 | 16.49 (16.14 to 16.68) | 2,604,474 | 100 | 2.50 (2.46 to 2.53) | 297,810 |
| 1,000 | 90% used up | Independent | 1,000 | 16.43 (16.07 to 16.87) | 2,604,533 | 100 | 2.47 (2.45 to 2.85) | 297,869 |
| 1,000 | All used up | Shared | 1,000 | 16.57 (16.10 to 17.26) | 2,598,193 | 0 | 1.09 (0.97 to 1.32) | 31,802 |
| 1,000 | All used up | Independent | 1,000 | 16.49 (15.98 to 17.32) | 2,598,193 | 0 | 0.95 (0.94 to 1.19) | 31,802 |
| 1,000 | No matching stage | Shared | 1,000 | 17.21 (16.53 to 18.15) | 2,746,729 | 1,000 | 17.47 (16.99 to 17.86) | 2,747,905 |
| 1,000 | No matching stage | Independent | 1,000 | 17.49 (16.68 to 19.51) | 2,746,729 | 1,000 | 17.90 (17.59 to 20.02) | 2,747,905 |

- **Large histories with used-up rules.** With 1,000 rules a bank and 90% used up, a call loads 100 rows instead of 1,000 and allocates 89% less, and the p95 falls from about 16.5 ms to 2.5 ms. With all used up it loads none, and the p95 is about 1 ms.
- **Nothing used up.** Active and no-match histories load the same rows, and their p95 ranges overlap.
- **Small histories.** Up to 10 rules a bank, no p95 range lies above the one before. The medians are up to 0.3 ms apart in either direction, and so are those of the two paths that send the same query.
- **Cost.** Where both queries load the same rows, a call allocates 1,176 bytes more: 4% on an empty table, 2% with 10 active rules, 0.04% with 1,000.
- **What stays.** PostgreSQL still scans the whole table and sorts in memory in every plan. The gain is in the rows it no longer returns.
