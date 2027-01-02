# Sample bank (Java)

A tiny in-memory bank that implements the `finsim/v1` **participant contract**. It exists to show institution authors what a correct participant looks like, and to give FinSim something real to call during development.

It depends on nothing from FinSim. Everything it needs is the HTTP contract in [`contract/finsim-v1.openapi.yaml`](../../contract/finsim-v1.openapi.yaml). All data is synthetic and lives in memory, so it resets on restart.

## Run it

```bash
./gradlew :sample-bank-java:bootRun                                       # bank-a on :9001
./gradlew :sample-bank-java:bootRun --args="--spring.profiles.active=bank-b"   # bank-b on :9002
```

Seeded accounts (see `src/main/resources/application*.yml`):

| Institution | Port | Accounts |
|---|---|---|
| `bank-a` | 9001 | `ACC-1` 1000.00, `ACC-2` 250.00, `ACC-CLOSED` (closed) |
| `bank-b` | 9002 | `ACC-1` 500.00, `ACC-2` 100.00, `ACC-CLOSED` (closed) |

## Try it

```bash
curl http://localhost:9001/finsim/v1/institution/health
curl http://localhost:9001/finsim/v1/institution/capabilities

# Debit 100.00 from ACC-1 (201 Created)
curl -i -X POST http://localhost:9001/finsim/v1/payments \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: demo-key-0001' \
  -d '{"transactionId":"tx-1","direction":"DEBIT","accountReference":"ACC-1","money":{"amount":"100.00","currency":"USD"},"reference":"DEMO-001","provenance":"SYNTHETIC"}'

# Send the exact same request again: 200 OK, same body, money moved only once
# Change the amount but keep the key: 409 IDEMPOTENCY_CONFLICT

curl "http://localhost:9001/finsim/v1/payments/tx-1?leg=DEBIT"   # status of the leg
curl http://localhost:9001/sample/accounts                        # demo helper: balances
curl http://localhost:9001/sample/ledger                          # demo helper: how full the ledger is
```

## What it demonstrates

| Contract rule | Behavior here |
|---|---|
| Idempotency | Same key and body: original result with `200`. Same key, different body: `409 IDEMPOTENCY_CONFLICT`. Missing key: `400`. |
| Request & bounds validation | Enforces non-blank `reference` (max 140 chars) and decimal `money.amount` (`^\d{1,14}(\.\d{1,8})?$`, what FinSim's `NUMERIC(22, 8)` holds), at most 64 characters in `accountReference` and 128 in `transactionId` and `reversalOf`, plus structured JSON `404 NOT_FOUND` and `405 INVALID_REQUEST` error responses ([#184](https://github.com/mhnuk2007/finsim/pull/184)). |
| Business rejection | `422` with a reason code, remembered so the leg can be queried as `REJECTED`. |
| Status query | `GET /finsim/v1/payments/{transactionId}?leg=...` returns the leg, or `404` if the bank never received it. FinSim uses this to resolve `UNKNOWN` transfers (ADR 0001). |
| Store ID | Every reply has the header `FinSim-Store-Id`. The ledger lives in memory, so each start makes a new ID, and FinSim does not take a `404` from it for a payment that was never received. |
| Reversal | A normal `CREDIT` with its own `transactionId` and `reversalOf` set. It must match a completed debit in account, currency and amount. A debit can be refunded only once, by a reversal or by the [compensation](#refunds) of an ATM withdrawal. |
| Bounded memory | At most `bank.max-ledger-entries` [places](#a-full-ledger). Nothing is forgotten to make room. |
| Participants report only what they know | Statuses are `COMPLETED` or `REJECTED`; the bank never reports `UNKNOWN`. |
| Synthetic only | Requests without `"provenance": "SYNTHETIC"` are rejected. |

Reason codes used: `AC01` unknown account, `AC04` closed account, `AM02` invalid amount, `AM03` unsupported currency, `AM04` insufficient funds, `DUPL` duplicate, `MS03` not specified: a refund that matches no completed debit, or a full ledger.

`GET /sample/accounts` and `GET /sample/ledger` are demo helpers and **not** part of the contract. Real institutions don't need them.

## A full ledger

Idempotency only works as long as the bank remembers every key. So it forgets none, and refuses new payments when `bank.max-ledger-entries` places are taken (`BANK_MAX_LEDGER_ENTRIES`, default `20000`, at least 2).

- Each stored key takes one place, a rejected payment too. A completed debit takes a second one, which its refund uses later.
- The first payment without room **closes** the ledger. From then on each unknown key gets `422 MS03`, also a smaller payment that would still fit. Otherwise a key that was refused for one payment could be taken for another.
- Known keys still get their first answer, or `409` with another payload. The refund of a completed debit still has its place.
- That refund is the one exception for a refused key. The bank takes it under any key that it has not stored, and the key then belongs to the refund: the payment that was refused under it gets `409 IDEMPOTENCY_CONFLICT` instead of `MS03`, and is still never applied. FinSim gives each operation its own key, so its requests do not meet this.
- Only a restart opens the bank again. It is a new ledger with a new store ID and the opening balances. Finish open payments first: after the restart FinSim leaves them `UNKNOWN` with `needsManualReview`.

| | Rejected payment, such as `AM04` | Refused for lack of room |
|---|---|---|
| Stored | The key and the answer, and the leg unless its ID was taken | Nothing |
| Same key again | Same answer, or `409` with another payload | `422 MS03` again, or `409` if a refund has used the key since |
| Status query | `REJECTED` with its code | `404 LEG_NOT_FOUND` |

Neither moves money later. FinSim treats both as a definitive rejection: when a full bank refuses a credit, the sender gets the debit back.

`GET /sample/ledger` shows `storedKeys`, `reservedForRefunds`, `limit`, `oldestEntryAt` and `closed`. Restart the bank between long sessions, before the first two add up to the limit.

**Measured.** Live heap after a full collection, with the executable JAR on GitHub runners (Java 21, 2 January 2027):

| 20,000 stored keys | Live heap | Per key |
|---|---:|---:|
| Payments and refunds like those FinSim sends | 30.7 MiB | 0.9 KiB |
| Refunded debits, every field at its maximum length | 50.4 MiB | 1.9 KiB |
| Rejected payments, every field at its maximum length | 55.0 MiB | 2.1 KiB |

An empty bank takes 13.7 MiB. All three ran with `-Xmx128m` too, and a payment took no longer in a full ledger than in an empty one. So the default fits in a heap of 128 MiB, and a higher limit costs about 2.1 MiB for each 1,000 places.

## Refunds

A completed debit `D` has room for one refund, in a closed ledger too:

- a **reversal** ([ADR 0001](../../docs/adr/0001-resolving-unknown-transfers.md#the-reversal)): `reversalOf` is `D`, and account, currency and amount are those of the debit, or
- the **compensation** of an ATM withdrawal ([ADR 0002](../../docs/adr/0002-atm-participant-and-partial-dispense.md#4-compensating-credit-reversalof--null-vs-ms03)): transaction ID `D-adj`, key `finsim:adjustment:D:reversal`, no `reversalOf`, same account and currency, and at most the amount of the debit.

The names of that refund are protected, so that nothing else uses them up:

- While `D` waits for its refund, a payment that has `D` in `reversalOf`, the key `D-rev` or the adjustment key, or that is a credit with the ID `D-rev` or `D-adj`, has to be that refund. If not, it gets a `422` and **nothing is stored**, so the real refund can still use its key and ID. A reversal cannot use the ID or the key of a compensation, also not for the whole amount.
- After the refund, each of these names gives `DUPL`. A closed ledger knows only its stored keys, so a new key gives `MS03` there.
- A reversal or an adjustment key whose debit this bank does not know gives `MS03`. An ID or a key that only ends in `-rev` or `-adj` proves nothing, so that payment is an ordinary one.
- A debit whose refund names are in use already is rejected with `DUPL` before money moves, since it could not be refunded.

## Tests

```bash
./gradlew :sample-bank-java:test
```

`BankServiceTest` covers the ledger and validation rules directly. `ContractHttpTest` calls the running bank over HTTP the way FinSim and the `finsim verify` conformance suite (closed [#25](https://github.com/mhnuk2007/finsim/issues/25)) do.

## Limits (on purpose)

In-memory state with a fixed number of places, one currency by default, no authentication, no persistence. It's a teaching sample, not a template for a production bank.
