import { beforeEach, describe, expect, it } from "vitest";
import { createFinSimApi } from "../api/client";
import {
  DemoApiError,
  demoEngine,
  getDemoAccounts,
  getDemoBalances,
  resetDemoEngine,
} from "./demoEngine";

describe("demoEngine (ADR 0001 invariants & Presets)", () => {
  beforeEach(() => {
    resetDemoEngine();
  });

  it("conserves total balance on a normal transfer", () => {
    const before = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);

    const tx = demoEngine.createTransfer("sandbox", "key-happy-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "100.00", currency: "USD" },
      reference: "TEST-001",
    });

    expect(tx.state).toBe("COMPLETED");
    const after = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);
    expect(after).toBe(before);
    expect(getDemoBalances()["bank-a:ACC-1"]).toBe(900);
    expect(getDemoBalances()["bank-b:ACC-2"]).toBe(600);
  });

  it("moves to UNKNOWN on credit TIMEOUT, blocks retry with 409, and forward-recovers on resolve", () => {
    const before = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);

    demoEngine.addFault({ target: "bank-b", type: "TIMEOUT", times: 1, probability: 1.0 });

    const tx = demoEngine.createTransfer("sandbox", "key-timeout", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "50.00", currency: "USD" },
      reference: "TIMEOUT-001",
    });

    expect(tx.state).toBe("UNKNOWN");
    expect(tx.pendingAction).toBe("RETRY_CREDIT");

    // Retrying while UNKNOWN must fail with 409 RECONCILIATION_REQUIRED
    try {
      demoEngine.createTransfer("sandbox", "key-timeout", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-b", accountReference: "ACC-2" },
        money: { amount: "50.00", currency: "USD" },
        reference: "TIMEOUT-001",
      });
      expect.unreachable("should have thrown 409");
    } catch (e) {
      expect(e).toBeInstanceOf(DemoApiError);
      expect((e as DemoApiError).status).toBe(409);
      expect((e as DemoApiError).code).toBe("RECONCILIATION_REQUIRED");
    }

    // Resolve forward-recovers the credit leg
    const resolved = demoEngine.resolveTransfer(tx.transactionId);
    expect(resolved.state).toBe("COMPLETED");
    expect(resolved.pendingAction).toBe("NONE");

    const after = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);
    expect(after).toBe(before);

    const trace = demoEngine.getTrace(tx.transactionId);
    expect(trace.events.some((e) => e.kind === "FAULT_INJECTED")).toBe(true);
    expect(trace.events.some((e) => e.stage === "RESOLUTION")).toBe(true);
  });

  it("preset: duplicate delivery executes two outbound credit calls but only increases balance once", () => {
    const beforeAcc2 = getDemoBalances()["bank-b:ACC-2"];

    demoEngine.addFault({
      target: "bank-b",
      type: "DUPLICATE_DELIVERY",
      times: 1,
      probability: 1.0,
    });

    const tx = demoEngine.createTransfer("sandbox", "key-dup-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "25.00", currency: "USD" },
      reference: "DUP-DELIVERY",
    });

    expect(tx.state).toBe("COMPLETED");
    expect(getDemoBalances()["bank-b:ACC-2"]).toBe(beforeAcc2 + 25);

    const trace = demoEngine.getTrace(tx.transactionId);
    const creditCalls = trace.events.filter(
      (e) => e.kind === "OUTBOUND_CALL" && e.stage === "CREDIT_LEG",
    );
    expect(creditCalls.length).toBe(2);
    expect(creditCalls[1].response).toMatchObject({ idempotentReplay: true });
  });

  it("replay key: returns 200 OK on COMPLETED transfer with same idempotency key", () => {
    const tx1 = demoEngine.createTransfer("sandbox", "key-replay-ok", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "100.00", currency: "USD" },
      reference: "REPLAY-OK",
    });
    expect(tx1.state).toBe("COMPLETED");

    // Replay with identical key and body returns original transfer
    const tx2 = demoEngine.createTransfer("sandbox", "key-replay-ok", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "100.00", currency: "USD" },
      reference: "REPLAY-OK",
    });
    expect(tx2.transactionId).toBe(tx1.transactionId);
    expect(tx2.state).toBe("COMPLETED");
  });

  it("api client: checkHealth returns true in demo mode", async () => {
    const api = createFinSimApi("demo");
    const ok = await api.checkHealth();
    expect(ok).toBe(true);
  });

  it("stage-targeted CREDIT fault only intercepts credit leg and leaves debit leg untouched", () => {
    demoEngine.addFault({
      target: "bank-a",
      type: "TIMEOUT",
      stage: "CREDIT",
      times: 1,
      probability: 1.0,
    });

    // bank-a is SOURCE here (DEBIT leg), so stage=CREDIT must not intercept!
    const tx = demoEngine.createTransfer("sandbox", "key-stage-skip", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "40.00", currency: "USD" },
      reference: "STAGE-SKIP",
    });

    expect(tx.state).toBe("COMPLETED");
    // Rule remains unfired until bank-a is destination on CREDIT leg
    expect(demoEngine.listFaults()).toHaveLength(1);

    const txDest = demoEngine.createTransfer("sandbox", "key-stage-hit", {
      from: { institutionId: "bank-b", accountReference: "ACC-1" },
      to: { institutionId: "bank-a", accountReference: "ACC-2" },
      money: { amount: "40.00", currency: "USD" },
      reference: "STAGE-HIT",
    });

    expect(txDest.state).toBe("UNKNOWN");
    expect(txDest.currentStage).toBe("CREDIT_LEG");
    expect(demoEngine.listFaults()).toHaveLength(0);
  });

  it("RESPONSE_LOST_AFTER_PROCESSING on CREDIT applies balance before UNKNOWN and resolves without double-crediting", () => {
    const beforeTotal = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);
    const beforeAcc2 = getDemoBalances()["bank-b:ACC-2"];

    demoEngine.addFault({
      target: "bank-b",
      type: "TIMEOUT",
      stage: "CREDIT",
      behavior: "RESPONSE_LOST_AFTER_PROCESSING",
      times: 1,
      probability: 1.0,
    });

    const tx = demoEngine.createTransfer("sandbox", "key-lost-ack-credit", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "50.00", currency: "USD" },
      reference: "LOST-ACK-CREDIT",
    });

    expect(tx.state).toBe("UNKNOWN");
    expect(tx.pendingAction).toBe("RETRY_CREDIT");
    // Credit was already applied at participant before response was lost
    expect(getDemoBalances()["bank-b:ACC-2"]).toBe(beforeAcc2 + 50);

    const resolved = demoEngine.resolveTransfer(tx.transactionId);
    expect(resolved.state).toBe("COMPLETED");
    // Resolving must NOT double-credit bank-b:ACC-2
    expect(getDemoBalances()["bank-b:ACC-2"]).toBe(beforeAcc2 + 50);
    expect(Object.values(getDemoBalances()).reduce((a, b) => a + b, 0)).toBe(beforeTotal);

    const trace = demoEngine.getTrace(tx.transactionId);
    expect(trace.events.every((e) => Boolean(e.at) && Boolean(e.virtualAt))).toBe(true);
  });

  it("validates unsupported stages and non-TIMEOUT RESPONSE_LOST_AFTER_PROCESSING rules", () => {
    expect(() =>
      demoEngine.addFault({
        target: "bank-b",
        type: "DELAY",
        delayMs: 100,
        behavior: "RESPONSE_LOST_AFTER_PROCESSING",
      }),
    ).toThrow(DemoApiError);

    expect(() =>
      demoEngine.addFault({
        target: "bank-b",
        type: "TIMEOUT",
        stage: "STATUS_QUERY" as unknown as "CREDIT",
      }),
    ).toThrow(DemoApiError);
  });

  it("canonical CREDIT matches RESOLVE_CREDIT when times > 1 while concrete CREDIT_DESTINATION stays exact", () => {
    demoEngine.addFault({
      target: "bank-b",
      type: "TIMEOUT",
      stage: "CREDIT",
      times: 2,
      probability: 1.0,
    });

    const tx = demoEngine.createTransfer("sandbox", "key-alias-credit", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "20.00", currency: "USD" },
      reference: "ALIAS-CREDIT",
    });
    expect(tx.state).toBe("UNKNOWN");

    // Second invocation hits RESOLVE_CREDIT alias of canonical CREDIT, so it stays UNKNOWN
    const stillUnknown = demoEngine.resolveTransfer(tx.transactionId);
    expect(stillUnknown.state).toBe("UNKNOWN");
    expect(demoEngine.listFaults()).toHaveLength(0);

    // Concrete stage CREDIT_DESTINATION (times=2) only intercepts CREDIT_DESTINATION, not RESOLVE_CREDIT
    resetDemoEngine();
    demoEngine.addFault({
      target: "bank-b",
      type: "TIMEOUT",
      stage: "CREDIT_DESTINATION",
      times: 2,
      probability: 1.0,
    });
    const tx2 = demoEngine.createTransfer("sandbox", "key-exact-dest", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "20.00", currency: "USD" },
      reference: "EXACT-DEST",
    });
    expect(tx2.state).toBe("UNKNOWN");
    const recovered = demoEngine.resolveTransfer(tx2.transactionId);
    expect(recovered.state).toBe("COMPLETED");
    expect(demoEngine.listFaults()).toHaveLength(1);
  });

  it("canonical REVERSAL matches RESOLVE_REVERSAL during debit timeout resolution", () => {
    demoEngine.addFault({
      target: "bank-a",
      type: "TIMEOUT",
      stage: "DEBIT_SOURCE",
      times: 1,
      probability: 1.0,
    });
    demoEngine.addFault({
      target: "bank-a",
      type: "TIMEOUT",
      stage: "REVERSAL",
      times: 1,
      probability: 1.0,
    });

    const tx = demoEngine.createTransfer("sandbox", "key-alias-reversal", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "30.00", currency: "USD" },
      reference: "ALIAS-REVERSAL",
    });
    expect(tx.state).toBe("UNKNOWN");
    expect(tx.currentStage).toBe("DEBIT_LEG");

    // First resolve hits canonical REVERSAL -> RESOLVE_REVERSAL alias and remains UNKNOWN
    const stillUnknown = demoEngine.resolveTransfer(tx.transactionId);
    expect(stillUnknown.state).toBe("UNKNOWN");
    expect(demoEngine.listFaults()).toHaveLength(0);

    // Second resolve completes cleanly
    const rejected = demoEngine.resolveTransfer(tx.transactionId);
    expect(rejected.state).toBe("REJECTED");
  });

  it("advances virtual clock via advanceBy/advanceTo, enforces validation, and resets cleanly", () => {
    const initial = demoEngine.getClock();
    expect(initial.virtualNow).toBe("2026-01-01T00:00:00.000Z");
    expect(initial.baseline).toBe("2026-01-01T00:00:00.000Z");
    expect(initial.pendingEvents).toBe(0);
    expect(initial.controlEnabled).toBe(true);

    const adv1 = demoEngine.advanceClock({ advanceBy: "PT1H" });
    expect(adv1.previousVirtualTime).toBe("2026-01-01T00:00:00.000Z");
    expect(adv1.virtualNow).toBe("2026-01-01T01:00:00.000Z");

    const adv2 = demoEngine.advanceClock({ advanceTo: "2026-01-02T00:00:00Z" });
    expect(adv2.previousVirtualTime).toBe("2026-01-01T01:00:00.000Z");
    expect(adv2.virtualNow).toBe("2026-01-02T00:00:00.000Z");

    // Rejects both, neither, zero duration, and backward advanceTo
    expect(() => demoEngine.advanceClock({})).toThrowError(DemoApiError);
    expect(() =>
      demoEngine.advanceClock({ advanceBy: "PT1H", advanceTo: "2026-01-03T00:00:00Z" }),
    ).toThrowError(DemoApiError);
    expect(() => demoEngine.advanceClock({ advanceBy: "PT0S" })).toThrowError(DemoApiError);
    expect(() =>
      demoEngine.advanceClock({ advanceTo: "2026-01-01T00:30:00Z" }),
    ).toThrowError(DemoApiError);

    resetDemoEngine();
    expect(demoEngine.getClock().virtualNow).toBe("2026-01-01T00:00:00.000Z");
  });

  it("clears all faults atomically and idempotently via clearFaults()", () => {
    demoEngine.addFault({ target: "bank-a", type: "TIMEOUT", times: 1 });
    demoEngine.addFault({ target: "bank-b", type: "DELAY", delayMs: 50 });
    expect(demoEngine.listFaults()).toHaveLength(2);

    demoEngine.clearFaults();
    expect(demoEngine.listFaults()).toHaveLength(0);

    // Idempotent when already empty
    demoEngine.clearFaults();
    expect(demoEngine.listFaults()).toHaveLength(0);
  });

  it("enforces Idempotency-Key bounds (400 MISSING_IDEMPOTENCY_KEY) and numerical replay matching", () => {
    const req = {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "100", currency: "USD" },
      reference: "NUM-MATCH",
    };

    for (const badKey of ["", "   ", "short", "k".repeat(129)]) {
      expect(() => demoEngine.createTransfer("sandbox", badKey, req)).toThrowError(
        expect.objectContaining({ status: 400, code: "MISSING_IDEMPOTENCY_KEY" }),
      );
    }

    const first = demoEngine.createTransfer("sandbox", "key-num-match-01", req);
    const replay = demoEngine.createTransfer("sandbox", "key-num-match-01", {
      ...req,
      money: { amount: "100.00000000", currency: "USD" },
    });
    expect(replay.transactionId).toBe(first.transactionId);

    expect(() =>
      demoEngine.createTransfer("sandbox", "key-num-match-01", {
        ...req,
        money: { amount: "100.01", currency: "USD" },
      }),
    ).toThrowError(expect.objectContaining({ status: 409, code: "IDEMPOTENCY_CONFLICT" }));
  });

  it("enforces ^\\d+(\\.\\d{1,8})?$ validation, NUMERIC(22, 8) precision/bounds, currency format, and same-account rejection", () => {
    const invalidPayloads = [
      { amount: "Infinity", currency: "USD", desc: "Infinity" },
      { amount: "-Infinity", currency: "USD", desc: "-Infinity" },
      { amount: "NaN", currency: "USD", desc: "NaN" },
      { amount: "1e309", currency: "USD", desc: "scientific overflow" },
      { amount: "1e5", currency: "USD", desc: "scientific notation" },
      { amount: "-10.00", currency: "USD", desc: "negative" },
      { amount: "0", currency: "USD", desc: "zero" },
      { amount: "0.00000000", currency: "USD", desc: "zero 8 decimals" },
      { amount: "10.123456789", currency: "USD", desc: "scale > 8" },
      { amount: " 10.00", currency: "USD", desc: "leading space" },
      { amount: ".50", currency: "USD", desc: "missing leading digit" },
      { amount: "100000000000000", currency: "USD", desc: "exceeds 14 integer digits" },
      { amount: "10.00", currency: "usd", desc: "lowercase currency" },
      { amount: "10.00", currency: "US", desc: "2-letter currency" },
    ];

    invalidPayloads.forEach((p, idx) => {
      expect(
        () =>
          demoEngine.createTransfer("sandbox", `key-invalid-${String(idx).padStart(3, "0")}`, {
            from: { institutionId: "bank-a", accountReference: "ACC-1" },
            to: { institutionId: "bank-b", accountReference: "ACC-2" },
            money: { amount: p.amount, currency: p.currency },
            reference: `BAD-${p.desc}`,
          }),
        p.desc,
      ).toThrowError(expect.objectContaining({ status: 400, code: "INVALID_REQUEST" }));
    });

    // Balances must remain uncorrupted
    expect(getDemoBalances()["bank-a:ACC-1"]).toBe(1000);
    expect(getDemoBalances()["bank-b:ACC-2"]).toBe(500);

    // Same-account transfer is rejected with 400 INVALID_REQUEST
    expect(() =>
      demoEngine.createTransfer("sandbox", "key-same-account-01", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-a", accountReference: "ACC-1" },
        money: { amount: "10.00", currency: "USD" },
        reference: "SAME-ACC",
      }),
    ).toThrowError(expect.objectContaining({ status: 400, code: "INVALID_REQUEST" }));

    // Identifier length > 64 and blank / > 140 reference are rejected
    expect(() =>
      demoEngine.createTransfer("sandbox", "key-long-id-0001", {
        from: { institutionId: "bank-a", accountReference: "A".repeat(65) },
        to: { institutionId: "bank-b", accountReference: "ACC-2" },
        money: { amount: "10.00", currency: "USD" },
        reference: "LONG-ID",
      }),
    ).toThrowError(expect.objectContaining({ status: 400, code: "INVALID_REQUEST" }));

    expect(() =>
      demoEngine.createTransfer("sandbox", "key-long-ref-001", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-b", accountReference: "ACC-2" },
        money: { amount: "10.00", currency: "USD" },
        reference: "R".repeat(141),
      }),
    ).toThrowError(expect.objectContaining({ status: 400, code: "INVALID_REQUEST" }));

    // 8-decimal precision is preserved without rounding sub-cent amounts to 0.00
    const microTx = demoEngine.createTransfer("sandbox", "key-micro-000001", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "0.00000001", currency: "USD" },
      reference: "MICRO-SATOSHI",
    });
    expect(microTx.state).toBe("COMPLETED");
    expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("999.99999999");
    expect(getDemoAccounts()["bank-b:ACC-2"].balance).toBe("500.00000001");
  });

  it("rejects unknown (AC01), closed (AC04), and unsupported currency (AM03) accounts on both legs and reverses destination rejections", () => {
    const initialTotal = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);

    // 1. Source unknown account -> AC01
    const srcUnknown = demoEngine.createTransfer("sandbox", "key-src-ac01-001", {
      from: { institutionId: "bank-a", accountReference: "DOES-NOT-EXIST" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "25.00", currency: "USD" },
      reference: "SRC-AC01",
    });
    expect(srcUnknown.state).toBe("REJECTED");
    expect(srcUnknown.reasonCode).toBe("AC01");
    expect(srcUnknown.emittedBy).toBe("SOURCE");

    // 2. Destination unknown account -> debits source then reverses -> AC01 DESTINATION
    const dstUnknown = demoEngine.createTransfer("sandbox", "key-dst-ac01-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "DOES-NOT-EXIST" },
      money: { amount: "25.00", currency: "USD" },
      reference: "DST-AC01",
    });
    expect(dstUnknown.state).toBe("REJECTED");
    expect(dstUnknown.reasonCode).toBe("AC01");
    expect(dstUnknown.emittedBy).toBe("DESTINATION");
    expect(getDemoBalances()["bank-a:ACC-1"]).toBe(1000);

    // 3. Source closed account -> AC04
    const srcClosed = demoEngine.createTransfer("sandbox", "key-src-ac04-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-CLOSED" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "10.00", currency: "USD" },
      reference: "SRC-AC04",
    });
    expect(srcClosed.state).toBe("REJECTED");
    expect(srcClosed.reasonCode).toBe("AC04");
    expect(srcClosed.emittedBy).toBe("SOURCE");

    // 4. Destination closed account -> reverses debit -> AC04 DESTINATION
    const dstClosed = demoEngine.createTransfer("sandbox", "key-dst-ac04-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-CLOSED" },
      money: { amount: "10.00", currency: "USD" },
      reference: "DST-AC04",
    });
    expect(dstClosed.state).toBe("REJECTED");
    expect(dstClosed.reasonCode).toBe("AC04");
    expect(dstClosed.emittedBy).toBe("DESTINATION");
    expect(getDemoBalances()["bank-a:ACC-1"]).toBe(1000);

    // 5. Unsupported currency on account -> AM03 (source & destination)
    const srcAm03 = demoEngine.createTransfer("sandbox", "key-src-am03-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-EUR" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "10.00", currency: "USD" },
      reference: "SRC-AM03",
    });
    expect(srcAm03.state).toBe("REJECTED");
    expect(srcAm03.reasonCode).toBe("AM03");
    expect(srcAm03.emittedBy).toBe("SOURCE");

    const dstAm03 = demoEngine.createTransfer("sandbox", "key-dst-am03-001", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-EUR" },
      money: { amount: "10.00", currency: "USD" },
      reference: "DST-AM03",
    });
    expect(dstAm03.state).toBe("REJECTED");
    expect(dstAm03.reasonCode).toBe("AM03");
    expect(dstAm03.emittedBy).toBe("DESTINATION");

    // 6. Destination timeout followed by resolveTransfer hitting AC04 reverses debit cleanly
    demoEngine.addFault({ target: "bank-b", type: "TIMEOUT", stage: "CREDIT", times: 1 });
    const timedOutClosed = demoEngine.createTransfer("sandbox", "key-dst-timeout-ac04", {
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-CLOSED" },
      money: { amount: "50.00", currency: "USD" },
      reference: "TIMEOUT-THEN-AC04",
    });
    expect(timedOutClosed.state).toBe("UNKNOWN");
    expect(getDemoBalances()["bank-a:ACC-1"]).toBe(950);

    const resolvedClosed = demoEngine.resolveTransfer(timedOutClosed.transactionId);
    expect(resolvedClosed.state).toBe("REJECTED");
    expect(resolvedClosed.reasonCode).toBe("AC04");
    expect(resolvedClosed.emittedBy).toBe("DESTINATION");
    expect(resolvedClosed.pendingAction).toBe("NONE");
    expect(getDemoBalances()["bank-a:ACC-1"]).toBe(1000);

    expect(Object.values(getDemoBalances()).reduce((a, b) => a + b, 0)).toBe(initialTotal);
  });

  it("validates network existence, membership, capabilities, network currency, and institution registration idempotency", () => {
    // Unknown network -> 404 NETWORK_NOT_FOUND
    expect(() =>
      demoEngine.createTransfer("unknown-net", "key-bad-net-0001", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-b", accountReference: "ACC-2" },
        money: { amount: "10.00", currency: "USD" },
        reference: "NO-NET",
      }),
    ).toThrowError(expect.objectContaining({ status: 404, code: "NETWORK_NOT_FOUND" }));

    // Network currency mismatch -> 422 ROUTING_ERROR
    expect(() =>
      demoEngine.createTransfer("sandbox", "key-bad-curr-001", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-b", accountReference: "ACC-2" },
        money: { amount: "10.00", currency: "EUR" },
        reference: "BAD-NET-CURR",
      }),
    ).toThrowError(expect.objectContaining({ status: 422, code: "ROUTING_ERROR" }));

    // Register institution with trailing slash & unsorted capabilities -> idempotent replay matches
    const created = demoEngine.registerInstitution({
      id: "bank-c",
      name: "Bank C",
      type: "BANK",
      baseUrl: "http://localhost:9003/",
      capabilities: ["STATUS_QUERY", "ACCOUNT_DEBIT"],
    });
    const replayed = demoEngine.registerInstitution({
      id: "bank-c",
      name: "  Bank C  ",
      type: "BANK",
      baseUrl: "http://localhost:9003",
      capabilities: ["ACCOUNT_DEBIT", "STATUS_QUERY"],
    });
    expect(replayed).toEqual(created);

    // Conflict when type or capabilities differ -> 409 INSTITUTION_ALREADY_EXISTS
    expect(() =>
      demoEngine.registerInstitution({
        id: "bank-c",
        name: "Bank C",
        type: "MERCHANT",
        baseUrl: "http://localhost:9003",
        capabilities: ["ACCOUNT_DEBIT", "STATUS_QUERY"],
      }),
    ).toThrowError(expect.objectContaining({ status: 409, code: "INSTITUTION_ALREADY_EXISTS" }));

    expect(() =>
      demoEngine.registerInstitution({
        id: "bank-c",
        name: "Bank C",
        type: "BANK",
        baseUrl: "http://localhost:9003",
        capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT"],
      }),
    ).toThrowError(expect.objectContaining({ status: 409, code: "INSTITUTION_ALREADY_EXISTS" }));

    // Registered but not yet a member of sandbox -> 422 NOT_A_MEMBER
    expect(() =>
      demoEngine.createTransfer("sandbox", "key-non-member-1", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-c", accountReference: "ACC-1" },
        money: { amount: "10.00", currency: "USD" },
        reference: "NOT-MEMBER",
      }),
    ).toThrowError(expect.objectContaining({ status: 422, code: "NOT_A_MEMBER" }));

    // Join sandbox, but lacks ACCOUNT_CREDIT capability -> 422 CAPABILITY_NOT_SUPPORTED
    demoEngine.addNetworkMember("sandbox", "bank-c");
    expect(() =>
      demoEngine.createTransfer("sandbox", "key-no-cap-00001", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-c", accountReference: "ACC-1" },
        money: { amount: "10.00", currency: "USD" },
        reference: "NO-CREDIT-CAP",
      }),
    ).toThrowError(expect.objectContaining({ status: 422, code: "CAPABILITY_NOT_SUPPORTED" }));
  });

  it("evaluates probabilistic faults deterministically when rule.seed is specified and cleans PRNG state on delete/clear/reset", () => {
    const runSeededSequence = (seed: number): string[] => {
      resetDemoEngine();
      demoEngine.addFault({
        target: "bank-b",
        type: "TIMEOUT",
        probability: 0.5,
        seed,
      });

      const states: string[] = [];
      for (let i = 0; i < 12; i++) {
        const tx = demoEngine.createTransfer("sandbox", `key-seed-${seed}-${String(i).padStart(3, "0")}`, {
          from: { institutionId: "bank-a", accountReference: "ACC-1" },
          to: { institutionId: "bank-b", accountReference: "ACC-2" },
          money: { amount: "1.00", currency: "USD" },
          reference: `SEED-${i}`,
        });
        states.push(tx.state);
      }
      return states;
    };

    const run1 = runSeededSequence(42);
    const run2 = runSeededSequence(42);
    expect(run1).toEqual(run2);
    // Non-trivial 50% trigger mix across 12 trials
    expect(run1.some((s) => s === "UNKNOWN")).toBe(true);
    expect(run1.some((s) => s === "COMPLETED")).toBe(true);

    // Seed 0 must also be deterministic (not skipped as falsy)
    expect(runSeededSequence(0)).toEqual(runSeededSequence(0));

    // Deleting / clearing resets rules cleanly without leaking stale faults
    demoEngine.clearFaults();
    expect(demoEngine.listFaults()).toHaveLength(0);

    const added = demoEngine.addFault({ target: "bank-a", type: "DELAY", delayMs: 10, seed: 7 });
    demoEngine.deleteFault(added.faultId!);
    expect(demoEngine.listFaults()).toHaveLength(0);
    expect(() =>
      demoEngine.addFault({ target: "bank-a", type: "TIMEOUT", probability: 1.5 }),
    ).toThrowError(expect.objectContaining({ status: 400, code: "INVALID_REQUEST" }));
  });
});
