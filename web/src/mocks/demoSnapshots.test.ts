import { beforeEach, describe, expect, it } from "vitest";
import type { CreateTransferRequest } from "@/api/types";
import { demoEngine, getDemoAccounts, getDemoLedger, resetDemoEngine } from "./demoEngine";

const PARTIES = {
  from: { institutionId: "bank-a", accountReference: "ACC-1" },
  to: { institutionId: "bank-b", accountReference: "ACC-2" },
};
const payment: CreateTransferRequest = {
  ...PARTIES,
  money: { amount: "10.00", currency: "USD" },
  reference: "SNAPSHOT",
};

let keys = 0;
const pay = () => demoEngine.createTransfer("sandbox", `snapshot-key-${(keys += 1)}`, payment);
/** Whether a fault met each of the next payments. */
const outcomes = (count: number) =>
  Array.from({ length: count }, () =>
    demoEngine.getTrace(pay().transactionId).events.some(({ kind }) => kind === "FAULT_INJECTED"),
  );
const save = () => demoEngine.captureSnapshot("saved").snapshotId;

beforeEach(resetDemoEngine);

describe("Demo snapshots (#210)", () => {
  it("repeat the random stream of a seeded rule from where it was, each time", () => {
    demoEngine.addFault({ target: "bank-a", type: "DELAY", delayMs: 5, stage: "DEBIT", probability: 0.5, seed: 42 });
    const before = outcomes(5);
    const snapshotId = save();
    const after = outcomes(12);
    expect(new Set(after).size).toBe(2);

    demoEngine.restoreSnapshot(snapshotId);
    expect(outcomes(12)).toEqual(after);
    demoEngine.restoreSnapshot(snapshotId);
    expect(outcomes(12)).toEqual(after);

    resetDemoEngine();
    demoEngine.addFault({ target: "bank-a", type: "DELAY", delayMs: 5, stage: "DEBIT", probability: 0.5, seed: 42 });
    expect(outcomes(17)).toEqual([...before, ...after]);
  });

  it("bring back the uses that a rule had left, and give no later rule its ID", () => {
    const rule = demoEngine.addFault({ target: "bank-a", type: "DELAY", delayMs: 5, stage: "DEBIT", times: 2 });
    pay();
    const snapshotId = save();
    outcomes(2);
    demoEngine.addFault({ target: "bank-b", type: "DELAY", delayMs: 5 });
    demoEngine.restoreSnapshot(snapshotId);

    expect(demoEngine.listFaults()).toMatchObject([{ faultId: rule.faultId, times: 1 }]);
    expect(demoEngine.addFault({ target: "bank-b", type: "DELAY", delayMs: 5 }).faultId).toBe("flt-0003");
  });

  it("bring back open card holds alone, which go on from there", () => {
    const hold = (key: string, amount: string) =>
      demoEngine.authorize(key, { networkId: "sandbox", ...PARTIES, money: { amount, currency: "USD" } });
    const { authorizationId } = hold("hold-key-1", "100.00");
    const voided = hold("hold-key-2", "50.00").authorizationId;
    demoEngine.voidAuthorization(voided, "void-key-1");
    const snapshotId = save();
    const ledger = getDemoLedger("bank-a", "ACC-1");
    demoEngine.voidAuthorization(authorizationId, "void-key-2");
    demoEngine.restoreSnapshot(snapshotId);

    expect(getDemoLedger("bank-a", "ACC-1")).toEqual(ledger);
    expect(() => demoEngine.getAuthorization(voided)).toThrow(/was not found/);
    demoEngine.captureAuthorization(authorizationId, "capture-key-1", { amount: "40.00", finalCapture: false });
    demoEngine.restoreSnapshot(snapshotId);
    expect(demoEngine.getAuthorization(authorizationId)).toMatchObject({
      state: "AUTHORIZED",
      remainingHold: "100.00",
    });
  });

  it("give a later card hold no ID that a restored one has, or had before the restore", () => {
    const hold = (key: string, amount: string) =>
      demoEngine.authorize(key, { networkId: "sandbox", ...PARTIES, money: { amount, currency: "USD" } })
        .authorizationId;
    const earlier = hold("hold-key-1", "100.00");
    const later = hold("hold-key-2", "100.00");
    demoEngine.voidAuthorization(earlier, "void-key-1");
    const snapshotId = save();
    const afterTheSave = hold("hold-key-3", "10.00");
    demoEngine.restoreSnapshot(snapshotId);
    const afterTheRestore = hold("hold-key-4", "25.00");

    expect(new Set([earlier, later, afterTheSave, afterTheRestore]).size).toBe(4);
    expect(demoEngine.getAuthorization(later)).toMatchObject({ state: "AUTHORIZED", remainingHold: "100.00" });
    expect(getDemoLedger("bank-a", "ACC-1")).toMatchObject({ held: "125.00", available: "875.00" });

    resetDemoEngine();
    demoEngine.restoreSnapshot(snapshotId);
    expect(hold("hold-key-5", "25.00")).not.toBe(later);
    expect(getDemoLedger("bank-a", "ACC-1")).toMatchObject({ held: "125.00", available: "875.00" });
  });

  it("keep institutions and networks as they are, and use no payment ID twice", () => {
    pay();
    const snapshotId = save();
    const { transactionId } = pay();
    demoEngine.registerInstitution({
      id: "bank-c",
      name: "Bank C",
      type: "BANK",
      baseUrl: "http://localhost:9003",
      capabilities: ["ACCOUNT_DEBIT"],
    });
    demoEngine.restoreSnapshot(snapshotId);

    expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("990.00");
    expect(demoEngine.listInstitutions().map(({ id }) => id)).toContain("bank-c");
    expect(() => demoEngine.getTransfer(transactionId)).toThrow();
    expect(pay().transactionId).not.toBe(transactionId);
    resetDemoEngine();
    demoEngine.restoreSnapshot(snapshotId);
    expect(pay().transactionId).toBe("tx-00002");
  });

  it("are refused while a payment is unsettled, without a name and by an unknown ID", () => {
    expect(() => demoEngine.captureSnapshot("  ")).toThrow(/1 to 128 characters/);
    expect(() => demoEngine.captureSnapshot("n".repeat(129))).toThrow(/1 to 128 characters/);
    expect(() => demoEngine.restoreSnapshot("snap-unknown")).toThrow(/not found/);

    demoEngine.addFault({ target: "bank-b", type: "TIMEOUT", stage: "CREDIT", times: 1 });
    const { state, transactionId } = pay();
    expect(state).toBe("UNKNOWN");
    expect(() => demoEngine.captureSnapshot("early")).toThrow(`Resolve ${transactionId} before`);
    demoEngine.resolveTransfer(transactionId);
    expect(demoEngine.captureSnapshot("settled").name).toBe("settled");
  });
});
