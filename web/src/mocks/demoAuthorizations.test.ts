import { beforeEach, describe, expect, it } from "vitest";
import type { AuthorizationResponse, AuthorizeRequest, FaultRuleDto } from "@/api/types";
import {
  demoEngine,
  getDemoAccounts,
  getDemoLedger,
  resetDemoEngine,
} from "./demoEngine";

const CARDHOLDER = { institutionId: "bank-a", accountReference: "ACC-1" };
const MERCHANT = { institutionId: "bank-b", accountReference: "ACC-2" };

let keys = 0;
const nextKey = () => `card-test-${(keys += 1)}`;

const authorize = (amount = "100.00", changes: Partial<AuthorizeRequest> = {}) =>
  demoEngine.authorize(nextKey(), {
    networkId: "sandbox",
    from: CARDHOLDER,
    to: MERCHANT,
    money: { amount, currency: "USD" },
    ttl: "PT2H",
    ...changes,
  });
const capture = (id: string, amount?: string, finalCapture = false) =>
  demoEngine.captureAuthorization(id, nextKey(), { amount, finalCapture });
const voidHold = (id: string) => demoEngine.voidAuthorization(id, nextKey());
const pay = (amount: string) =>
  demoEngine.createTransfer("sandbox", nextKey(), {
    from: CARDHOLDER,
    to: MERCHANT,
    money: { amount, currency: "USD" },
    reference: "CARD-TEST",
  });
const loseReply = (rule: Partial<FaultRuleDto> = {}) =>
  demoEngine.addFault({
    target: "bank-b",
    type: "TIMEOUT",
    stage: "CREDIT",
    behavior: "RESPONSE_LOST_AFTER_PROCESSING",
    times: 1,
    ...rule,
  });

const ledger = () => getDemoLedger("bank-a", "ACC-1");
const amounts = ({ state, capturedAmount, voidedAmount, remainingHold }: AuthorizationResponse) => [
  state,
  capturedAmount,
  voidedAmount,
  remainingHold,
];
const refusal = (change: () => unknown) => {
  try {
    change();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return "none";
};

describe("card authorizations in the Demo engine (ADR 0004)", () => {
  beforeEach(resetDemoEngine);

  it("holds money without moving it, and settles what is captured", () => {
    const { authorizationId: id, expiresAt } = authorize();
    expect(expiresAt).toBe("2026-01-01T02:00:00.000Z");
    expect(ledger()).toEqual({ ledger: "1000.00", held: "100.00", available: "900.00" });
    expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("1000.00");

    const first = capture(id, "40.00");
    expect(amounts(first)).toEqual(["PARTIALLY_CAPTURED", "40.00", "0.00", "60.00"]);
    expect(first.captureTransferState).toBe("COMPLETED");
    expect(demoEngine.getTransfer(first.captureTransferId!).reference).toBe(id);
    expect(ledger()).toEqual({ ledger: "960.00", held: "60.00", available: "900.00" });

    const last = capture(id, "10.00", true);
    expect(amounts(last)).toEqual(["CAPTURED", "50.00", "50.00", "0.00"]);
    expect(last.captureTransferIds).toEqual([first.captureTransferId, last.captureTransferId]);
    expect(ledger()).toEqual({ ledger: "950.00", held: "0.00", available: "950.00" });
    expect(getDemoAccounts()["bank-b:ACC-2"].balance).toBe("550.00");
  });

  it("captures all of the remaining hold without an amount", () => {
    const { authorizationId: id } = authorize("0.00000003");
    capture(id, "0.00000001");
    expect(amounts(capture(id))).toEqual(["CAPTURED", "0.00000003", "0.00", "0.00"]);
  });

  it("releases the rest on a void and keeps what was captured", () => {
    const { authorizationId: id } = authorize();
    capture(id, "40.00");
    expect(amounts(voidHold(id))).toEqual(["VOIDED", "40.00", "60.00", "0.00"]);
    expect(ledger()).toEqual({ ledger: "960.00", held: "0.00", available: "960.00" });
  });

  it("expires at its instant, not before, and only once", () => {
    const { authorizationId: id, expiresAt } = authorize();
    expect(demoEngine.getClock().pendingEvents).toBe(1);
    expect(demoEngine.advanceClock({ advanceBy: "PT1H59M59.999S" }).drainedEvents).toBe(0);
    expect(demoEngine.getAuthorization(id).state).toBe("AUTHORIZED");

    expect(demoEngine.advanceClock({ advanceTo: expiresAt }).drainedEvents).toBe(1);
    expect(amounts(demoEngine.getAuthorization(id))).toEqual(["EXPIRED", "0.00", "100.00", "0.00"]);
    expect(ledger()?.available).toBe("1000.00");
    expect(demoEngine.getClock().pendingEvents).toBe(0);
    expect(demoEngine.advanceClock({ advanceBy: "P1D" }).drainedEvents).toBe(0);
    expect(refusal(() => capture(id, "1.00"))).toBe("AUTHORIZATION_EXPIRED");
    expect(refusal(() => voidHold(id))).toBe("AUTHORIZATION_EXPIRED");
  });

  it("expires when a payment moves the clock past the instant", () => {
    const { authorizationId: id } = authorize("100.00", { ttl: "PT0.01S" });
    pay("1.00");
    expect(demoEngine.getAuthorization(id).state).toBe("EXPIRED");
  });

  it.each([
    ["captured", (id: string) => capture(id)],
    ["voided", voidHold],
  ])("refuses each change of a hold that was %s", (_state, close) => {
    const { authorizationId: id } = authorize();
    close(id);
    expect(refusal(() => capture(id, "1.00"))).toBe("AUTHORIZATION_ALREADY_TERMINAL");
    expect(refusal(() => voidHold(id))).toBe("AUTHORIZATION_ALREADY_TERMINAL");
  });

  it("blocks the hold while a capture is UNKNOWN, and settles it on Resolve", () => {
    const { authorizationId: id } = authorize();
    loseReply();
    const lost = capture(id, "40.00", true);
    expect([...amounts(lost), lost.captureTransferState]).toEqual([
      "AUTHORIZED", "0.00", "0.00", "100.00", "UNKNOWN",
    ]);
    // The bank has debited 40, and the ledger waits for the outcome.
    expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("960.00");
    expect(ledger()).toEqual({ ledger: "1000.00", held: "100.00", available: "900.00" });
    expect(refusal(() => capture(id, "1.00"))).toBe("RECONCILIATION_REQUIRED");
    expect(refusal(() => voidHold(id))).toBe("RECONCILIATION_REQUIRED");

    demoEngine.resolveTransfer(lost.captureTransferId!);
    expect(amounts(demoEngine.getAuthorization(id))).toEqual(["CAPTURED", "40.00", "60.00", "0.00"]);
    expect(ledger()).toEqual({ ledger: "960.00", held: "0.00", available: "960.00" });
  });

  it("waits with the expiry until an UNKNOWN capture is settled", () => {
    const { authorizationId: id, expiresAt } = authorize();
    loseReply();
    const lost = capture(id, "40.00");
    demoEngine.advanceClock({ advanceTo: expiresAt });
    expect(demoEngine.getAuthorization(id).state).toBe("AUTHORIZED");

    demoEngine.resolveTransfer(lost.captureTransferId!);
    expect(amounts(demoEngine.getAuthorization(id))).toEqual(["EXPIRED", "40.00", "60.00", "0.00"]);
  });

  it("keeps the hold when a capture is rejected, at once or on Resolve", () => {
    const toClosed = { to: { institutionId: "bank-b", accountReference: "ACC-CLOSED" } };
    const { authorizationId: id } = authorize("100.00", toClosed);
    expect(capture(id).captureTransferState).toBe("REJECTED");
    expect(amounts(demoEngine.getAuthorization(id))).toEqual(["AUTHORIZED", "0.00", "0.00", "100.00"]);

    loseReply();
    const lost = capture(id);
    expect(lost.captureTransferState).toBe("UNKNOWN");
    expect(demoEngine.resolveTransfer(lost.captureTransferId!).state).toBe("REJECTED");
    expect(ledger()).toEqual({ ledger: "1000.00", held: "100.00", available: "900.00" });
    expect(voidHold(id).state).toBe("VOIDED");
  });

  it("refuses to use held money, for another hold and for a payment", () => {
    authorize("900.00");
    expect(refusal(() => authorize("100.01"))).toBe("INSUFFICIENT_AVAILABLE_BALANCE");
    const refused = pay("100.01");
    expect(refused).toMatchObject({ state: "REJECTED", reasonCode: "AM04", emittedBy: "FINSIM" });
    expect(demoEngine.getTrace(refused.transactionId).events.map(({ kind }) => kind)).not.toContain(
      "OUTBOUND_CALL",
    );
    expect(pay("100.00").state).toBe("COMPLETED");
  });

  it("can capture a hold that takes all of the balance, reply lost or not", () => {
    const { authorizationId: id } = authorize("1000.00");
    loseReply({ target: "bank-a", stage: "DEBIT" });
    const lost = capture(id);
    expect(ledger()).toEqual({ ledger: "1000.00", held: "1000.00", available: "0.00" });
    demoEngine.resolveTransfer(lost.captureTransferId!);
    expect(demoEngine.getAuthorization(id).state).toBe("CAPTURED");
    expect(ledger()).toEqual({ ledger: "0.00", held: "0.00", available: "0.00" });
  });

  it.each([
    ["more than the remaining hold", () => capture(authorize().authorizationId, "100.01"), "OVER_CAPTURE_NOT_ALLOWED"],
    ["an unknown hold", () => capture("auth-99999"), "NOT_FOUND"],
    ["a capture of zero", () => capture(authorize().authorizationId, "0.00"), "INVALID_REQUEST"],
    ["a duration of zero", () => authorize("1.00", { ttl: "PT0S" }), "INVALID_REQUEST"],
    ["an expiry after the year 9999", () => authorize("1.00", { ttl: "P9999999D" }), "INVALID_REQUEST"],
    ["an account in another currency", () => authorize("1.00", { from: { institutionId: "bank-a", accountReference: "ACC-EUR" } }), "INSUFFICIENT_AVAILABLE_BALANCE"],
    ["the same account twice", () => authorize("1.00", { to: CARDHOLDER }), "INVALID_REQUEST"],
    ["a network that does not exist", () => authorize("1.00", { networkId: "nowhere" }), "NETWORK_NOT_FOUND"],
  ])("refuses %s", (_what, change, code) => {
    expect(refusal(change)).toBe(code);
    expect(ledger()?.ledger).toBe("1000.00");
  });

  it("refuses an issuer that cannot give money back", () => {
    demoEngine.registerInstitution({
      id: "bank-c",
      name: "Bank C",
      type: "BANK",
      baseUrl: "http://localhost:9003",
      capabilities: ["ACCOUNT_DEBIT"],
    });
    demoEngine.addNetworkMember("sandbox", "bank-c");
    const from = { institutionId: "bank-c", accountReference: "ACC-1" };
    expect(refusal(() => authorize("1.00", { from }))).toBe("CAPABILITY_NOT_SUPPORTED");
  });

  it("answers a repeated key with the first answer, and refuses it for another request", () => {
    const request = {
      networkId: "sandbox",
      from: CARDHOLDER,
      to: MERCHANT,
      money: { amount: "100.00", currency: "USD" },
    };
    const first = demoEngine.authorize("same-key-1", request);
    expect(first.expiresAt).toBe("2026-01-08T00:00:00.000Z");
    const { authorizationId: id } = first;
    loseReply();
    const lost = demoEngine.captureAuthorization(id, "same-key-1", { amount: "40.00" });
    demoEngine.resolveTransfer(lost.captureTransferId!);

    expect(demoEngine.captureAuthorization(id, "same-key-1", { amount: "40.00" })).toEqual(lost);
    expect(demoEngine.authorize("same-key-1", request)).toEqual(first);
    expect(refusal(() => demoEngine.captureAuthorization(id, "same-key-1", { amount: "41.00" }))).toBe(
      "IDEMPOTENCY_CONFLICT",
    );
    expect(refusal(() => demoEngine.voidAuthorization(id, "same-key-1"))).toBe("IDEMPOTENCY_CONFLICT");
    expect(ledger()).toEqual({ ledger: "960.00", held: "60.00", available: "900.00" });
  });
});
