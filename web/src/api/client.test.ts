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

  it("calls GET /api/v1/clock and POST /api/v1/clock/advance in live mode and handles 403 prod guard", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            virtualNow: "2026-01-01T00:00:00Z",
            baseline: "2026-01-01T00:00:00Z",
            pendingEvents: 2,
            controlEnabled: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            previousVirtualTime: "2026-01-01T00:00:00Z",
            virtualNow: "2026-01-01T01:00:00Z",
            drainedEvents: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: "SIMULATION_CONTROL_DISABLED",
            message: "Simulation control is disabled in this environment",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      );

    vi.stubGlobal("fetch", fetchMock);
    const api = createFinSimApi("live", "https://finsim.example.com");

    const clock = await api.getClock();
    expect(clock.pendingEvents).toBe(2);
    expect(clock.controlEnabled).toBe(true);

    const advanced = await api.advanceClock({ advanceBy: "PT1H" });
    expect(advanced.virtualNow).toBe("2026-01-01T01:00:00Z");
    expect(advanced.drainedEvents).toBe(1);

    await expect(api.advanceClock({ advanceBy: "PT15M" })).rejects.toMatchObject({
      status: 403,
      code: "SIMULATION_CONTROL_DISABLED",
    });
  });

  it("supports virtual clock inspection and advancement in demo mode", async () => {
    const api = createFinSimApi("demo");
    const initial = await api.getClock();
    expect(initial.baseline).toBe("2026-01-01T00:00:00.000Z");
    expect(initial.controlEnabled).toBe(true);

    const jumped = await api.advanceClock({ advanceBy: "PT15M" });
    expect(jumped.virtualNow).toBe("2026-01-01T00:15:00.000Z");
    const after = await api.getClock();
    expect(after.virtualNow).toBe("2026-01-01T00:15:00.000Z");
  });

  it("dispatches atomic DELETE /api/v1/faults via clearFaults() in live mode", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const api = createFinSimApi("live", "https://finsim.example.com");
    await expect(api.clearFaults()).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://finsim.example.com/api/v1/faults",
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});
