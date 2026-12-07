import { beforeEach, describe, expect, it } from "vitest";
import { createFinSimApi } from "../api/client";
import {
  DemoApiError,
  demoEngine,
  getDemoBalances,
  resetDemoEngine,
} from "./demoEngine";

describe("demoEngine (ADR 0001 invariants & Presets)", () => {
  beforeEach(() => {
    resetDemoEngine();
  });

  it("conserves total balance on a normal transfer", () => {
    const before = Object.values(getDemoBalances()).reduce((a, b) => a + b, 0);

    const tx = demoEngine.createTransfer("sandbox", "key-1", {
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

    const tx = demoEngine.createTransfer("sandbox", "key-dup", {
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
});
