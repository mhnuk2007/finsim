import { afterEach, describe, expect, it, vi } from "vitest";
import { formatTimeAdvancedLabel } from "../features/traces/TraceWaterfall";
import { ApiClientError, createFinSimApi } from "./client";

describe("createFinSimApi error handling", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("throws ApiClientError with plain-text fallback when server returns non-JSON 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("Invalid CORS request", {
          status: 403,
          statusText: "Forbidden",
          headers: { "Content-Type": "text/plain" },
        }),
      ),
    );

    const api = createFinSimApi("live", "https://finsim.example.com");

    await expect(
      api.createTransfer("sandbox", "key-1", {
        from: { institutionId: "bank-a", accountReference: "ACC-1" },
        to: { institutionId: "bank-b", accountReference: "ACC-2" },
        money: { amount: "10.00", currency: "USD" },
        reference: "TEST",
      }),
    ).rejects.toMatchObject({
      name: "Error",
      status: 403,
      code: "HTTP_403",
      message: "Invalid CORS request",
    });
  });

  it("preserves structured backend ErrorResponse code and message for JSON errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: "RECONCILIATION_REQUIRED",
            message: "Transfer outcome is UNKNOWN",
          }),
          {
            status: 409,
            statusText: "Conflict",
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
    );

    const api = createFinSimApi("live", "https://finsim.example.com");

    try {
      await api.getTransfer("tx-123");
      expect.unreachable("Expected ApiClientError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      expect((err as ApiClientError).status).toBe(409);
      expect((err as ApiClientError).code).toBe("RECONCILIATION_REQUIRED");
      expect((err as ApiClientError).message).toBe("Transfer outcome is UNKNOWN");
    }
  });

  it("serializes fault stage and behavior on POST /api/v1/faults and decodes virtualAt/TIME_ADVANCED traces", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            faultId: "flt-9",
            target: "bank-b",
            type: "TIMEOUT",
            stage: "CREDIT",
            behavior: "RESPONSE_LOST_AFTER_PROCESSING",
            probability: 1.0,
            times: 1,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            transactionId: "tx-vc-1",
            events: [
              {
                at: "2026-12-03T10:00:00Z",
                virtualAt: "2026-01-01T00:00:00Z",
                kind: "STAGE",
                stage: "created",
              },
              {
                at: "2026-12-03T10:00:01Z",
                virtualAt: "2026-01-08T00:00:00Z",
                kind: "TIME_ADVANCED",
                stage: "advance_time",
                target: "virtual-clock",
                request: {
                  previousVirtualTime: "2026-01-01T00:00:00Z",
                  virtualNow: "2026-01-08T00:00:00Z",
                  advanceBy: "P7D",
                  firedScheduledEvents: 2,
                },
                response: {
                  virtualNow: "2026-01-08T00:00:00Z",
                  firedEvents: 2,
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    vi.stubGlobal("fetch", fetchMock);
    const api = createFinSimApi("live", "https://finsim.example.com");

    const rule = await api.addFault({
      target: "bank-b",
      type: "TIMEOUT",
      stage: "CREDIT",
      behavior: "RESPONSE_LOST_AFTER_PROCESSING",
      times: 1,
      probability: 1.0,
    });
    expect(rule.stage).toBe("CREDIT");
    expect(rule.behavior).toBe("RESPONSE_LOST_AFTER_PROCESSING");

    const trace = await api.getTrace("tx-vc-1");
    expect(trace.events).toHaveLength(2);
    expect(trace.events[1].kind).toBe("TIME_ADVANCED");
    expect(trace.events[1].virtualAt).toBe("2026-01-08T00:00:00Z");
    expect(formatTimeAdvancedLabel(trace.events[1])).toBe(
      "virtual-clock +P7D → 2026-01-08T00:00:00Z (2 fired)",
    );
  });
});
