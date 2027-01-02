import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, createFinSimApi } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
});

const SAMPLE_TRANSFER = {
  networkId: "sandbox",
  createdAt: "2027-01-01T00:00:00Z",
  updatedAt: "2027-01-01T00:00:00Z",
  transactionId: "tx-0123456789abcdef",
  state: "COMPLETED",
  currentStage: "COMPLETED",
  reasonCode: null,
  emittedBy: null,
  pendingAction: "NONE",
  needsManualReview: false,
  from: { institutionId: "bank-a", accountReference: "ACC-1" },
  to: { institutionId: "atm-01", accountReference: "TERMINAL" },
  money: { amount: "200.00", currency: "USD" },
  reference: "ATM-REF",
  stageHistory: [
    { stage: "COMPLETED", outcome: "COMPLETED", at: "2027-01-01T00:00:00Z", details: null },
  ],
  provenance: "SYNTHETIC",
};

const SAMPLE_WITHDRAWAL = {
  transactionId: "tx-0123456789abcdef",
  networkId: "sandbox",
  terminalId: "atm-01",
  state: "COMPLETED",
  pendingAction: "NONE",
  needsManualReview: false,
  requestedAmount: "200.00",
  dispensedAmount: "80.00",
  unfulfilledAmount: "120.00",
  currency: "USD",
  hardwareState: "PARTIALLY_DISPENSED",
  reasonCode: "ATM_HARDWARE_FAULT",
  adjustmentTransactionId: "tx-0123456789abcdef-adj",
  adjustmentIdempotencyKey: "finsim:adjustment:tx-0123456789abcdef:reversal",
  conflictingEventDetected: false,
  from: { institutionId: "bank-a", accountReference: "ACC-1" },
  provenance: "SYNTHETIC",
};

describe("ATM Live API client methods (Phase 3)", () => {
  it("posts ATM withdrawals with Idempotency-Key and FinSim-Simulation-Run headers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(SAMPLE_TRANSFER), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const api = createFinSimApi("live", "http://localhost:8080");
    const result = await api.createAtmWithdrawal(
      "sandbox",
      "idem-key-123456",
      {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        terminalId: "atm-01",
        money: { amount: "200.00", currency: "USD" },
        reference: "ATM-REF",
      },
      { expectedSimulationRunId: "run-42" },
    );

    expect(result.transactionId).toBe("tx-0123456789abcdef");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/networks/sandbox/atm/withdrawals",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Idempotency-Key": "idem-key-123456",
          "FinSim-Simulation-Run": "run-42",
        }),
      }),
    );
  });

  it("fetches ATM withdrawal status and posts idempotent confirmations verifying context", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(SAMPLE_WITHDRAWAL), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(SAMPLE_WITHDRAWAL), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const api = createFinSimApi("live", "http://localhost:8080");
    const status = await api.getAtmWithdrawal("tx-0123456789abcdef", {
      networkId: "sandbox",
      terminalId: "atm-01",
    });
    expect(status.dispensedAmount).toBe("80.00");

    const confirmed = await api.confirmAtmDispense(
      "tx-0123456789abcdef",
      {
        eventType: "DISPENSE_STATUS_CONFIRMED",
        terminalId: "atm-01",
        transactionId: "tx-0123456789abcdef",
        currency: "USD",
        requestedAmount: "200.00",
        dispensedAmount: "80.00",
        unfulfilledAmount: "120.00",
        status: "PARTIALLY_DISPENSED",
        reasonCode: "ATM_HARDWARE_FAULT",
        provenance: "SYNTHETIC",
      },
      { networkId: "sandbox", terminalId: "atm-01" },
    );
    expect(confirmed.adjustmentTransactionId).toBe("tx-0123456789abcdef-adj");
  });

  it("rejects mismatched transactionId, networkId, or terminalId responses", async () => {
    const wrongTx = { ...SAMPLE_WITHDRAWAL, transactionId: "tx-other-0002" };
    const wrongNet = { ...SAMPLE_WITHDRAWAL, networkId: "other-net" };
    const wrongTerm = { ...SAMPLE_WITHDRAWAL, terminalId: "atm-99" };

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(wrongTx), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(wrongNet), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(wrongTerm), { status: 200 })),
    );

    const api = createFinSimApi("live", "http://localhost:8080");
    await expect(
      api.getAtmWithdrawal("tx-0123456789abcdef", { networkId: "sandbox", terminalId: "atm-01" }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(
      api.getAtmWithdrawal("tx-0123456789abcdef", { networkId: "sandbox", terminalId: "atm-01" }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(
      api.getAtmWithdrawal("tx-0123456789abcdef", { networkId: "sandbox", terminalId: "atm-01" }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("rejects malformed ATM withdrawal responses and Demo Mode live calls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ nope: true }), { status: 200 })),
    );
    const liveApi = createFinSimApi("live", "http://localhost:8080");
    await expect(liveApi.getAtmWithdrawal("tx-1")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });

    const demoApi = createFinSimApi("demo");
    await expect(demoApi.getAtmWithdrawal("tx-1")).rejects.toBeInstanceOf(ApiClientError);
    await expect(demoApi.getAtmWithdrawal("tx-1")).rejects.toMatchObject({
      status: 501,
      code: "NOT_SUPPORTED_IN_DEMO",
    });
  });
});
