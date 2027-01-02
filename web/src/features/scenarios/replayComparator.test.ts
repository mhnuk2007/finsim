import { describe, expect, it } from "vitest";
import bundledLostCreditYaml from "./fixtures/lost-credit-timeout-and-recovery.yaml?raw";
import {
  compareReplayRuns,
  formatCliVerifyCommand,
  runScenarioWithReplay,
} from "./replayComparator";
import { runScenarioIsolated } from "./scenarioExecutor";
import { parseScenario } from "./scenarioParser";
import {
  hashTracePayload,
  normalizeTraceEvents,
  normalizeTracePath,
} from "./traceNormalizer";

function mustParse(raw: string, format: "yaml" | "json" = "json") {
  const result = parseScenario(raw, { format });
  if (!result.valid) {
    throw new Error(`Expected valid scenario, got: ${JSON.stringify(result.issues)}`);
  }
  return result.scenario;
}

describe("traceNormalizer and replayComparator (Phase 3)", () => {
  it("normalizes full URLs with ephemeral ports while preserving path and query", () => {
    expect(normalizeTracePath("http://127.0.0.1:54321/finsim/v1/payments/tx-1?leg=CREDIT")).toBe(
      "/finsim/v1/payments/tx-1?leg=CREDIT",
    );
    expect(normalizeTracePath("https://bank.example:8443")).toBe("/");
    expect(normalizeTracePath("/finsim/v1/payments")).toBe("/finsim/v1/payments");
    expect(normalizeTracePath("   ")).toBeNull();
    expect(normalizeTracePath(null)).toBeNull();
  });

  it("canonicalizes payloads with sorted keys, volatile field stripping, and trailing-zero numbers", () => {
    const h1 = hashTracePayload({
      b: 120.0,
      a: "ok",
      timestamp: "2027-01-01T00:00:00Z",
      durationMs: 42,
      nested: { threadId: 7, createdAt: "x", amount: 5.5 },
    });
    const h2 = hashTracePayload(
      JSON.stringify({
        nested: { amount: 5.5000, updatedAt: "y" },
        a: "ok",
        b: 120,
        at: "2027-01-02T00:00:00Z",
      }),
    );
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(hashTracePayload(null)).toBeNull();
  });

  it("verifies independent double-run replay equivalence on lost-credit-timeout-and-recovery", () => {
    const scenario = mustParse(bundledLostCreditYaml, "yaml");
    const report = runScenarioWithReplay(scenario);

    expect(report.passed).toBe(true);
    expect(report.verification.equivalent).toBe(true);
    expect(report.verification.diffs).toEqual([]);
    expect(report.verification.eventRows.length).toBe(report.initialRun.trace.length);
    expect(report.verification.eventRows.every((r) => r.matched)).toBe(true);
    expect(report.verification.summary).toContain("PASSED");
  });

  it("ignores presentation-only DUPLICATE_DELIVERY attempt numbers during normalization", () => {
    const scenario = mustParse(bundledLostCreditYaml, "yaml");
    const run1 = runScenarioIsolated(scenario);
    const run2 = structuredClone(run1);
    run2.trace = run2.trace.map((evt, i) => ({
      ...evt,
      attempt: i === 5 ? 99 : undefined,
      requestPath:
        evt.requestPath && evt.httpMethod === "POST"
          ? `http://127.0.0.1:49999${evt.requestPath}`
          : evt.requestPath,
    }));

    const cmp = compareReplayRuns(run1, run2);
    expect(cmp.equivalent).toBe(true);
    expect(cmp.diffs).toEqual([]);
  });

  it("detects trace field divergence, length mismatch, and balance divergence (ignoring scale zeros)", () => {
    const scenario = mustParse(bundledLostCreditYaml, "yaml");
    const run1 = runScenarioIsolated(scenario);
    const run2 = structuredClone(run1);

    // Trailing decimal zero differences alone must NOT diverge.
    run2.balances[0].actualBalance = "450.00000000";
    expect(compareReplayRuns(run1, run2).equivalent).toBe(true);

    // Mutate event field, append extra event, and alter balance.
    run2.trace[0] = { ...run2.trace[0], stage: "mutated_stage" };
    run2.trace.push({ ...run2.trace[0], sequence: run2.trace.length + 1 });
    run2.balances[0].actualBalance = "449.99";

    const cmp = compareReplayRuns(run1, run2);
    expect(cmp.equivalent).toBe(false);
    expect(cmp.diffs.some((d) => d.includes("Normalized trace length mismatch"))).toBe(true);
    expect(cmp.diffs.some((d) => d.includes("Trace[0].stage diverged"))).toBe(true);
    expect(cmp.diffs.some((d) => d.includes("extra event in run2"))).toBe(true);
    expect(cmp.diffs.some((d) => d.includes("Final balance diverged for 'bank-a:ACC-1'"))).toBe(true);
  });

  it("preserves virtualAt and uppercase HTTP methods in NormalizedTraceEvent", () => {
    const normalized = normalizeTraceEvents([
      {
        sequence: 1,
        transactionId: "tx-1",
        kind: "OUTBOUND_CALL",
        stage: "credit_destination",
        target: "bank-b",
        httpMethod: "post" as "POST",
        requestPath: "http://localhost:9002/finsim/v1/payments",
        request: { amount: "5.00" },
        response: { status: "COMPLETED" },
        faultId: null,
        fromState: null,
        toState: null,
        virtualAt: "1970-01-01T00:00:00.100Z",
      },
    ]);
    expect(normalized[0]).toMatchObject({
      sequenceIndex: 0,
      transferId: "tx-1",
      requestMethod: "POST",
      requestPath: "/finsim/v1/payments",
      virtualAt: "1970-01-01T00:00:00.100Z",
    });
  });

  it("formats equivalent CLI replay verification commands safely", () => {
    expect(
      formatCliVerifyCommand("docs/scenarios/lost-credit-timeout-and-recovery.yaml"),
    ).toBe("finsim scenario run docs/scenarios/lost-credit-timeout-and-recovery.yaml --verify-replay");
    expect(formatCliVerifyCommand("my scenario.yaml")).toBe(
      'finsim scenario run "my scenario.yaml" --verify-replay',
    );
    expect(formatCliVerifyCommand("Custom input")).toBe(
      "finsim scenario run path/to/your-scenario.yaml --verify-replay",
    );
  });

  it("fails clearly when an event kind or payload cannot be normalized", () => {
    const scenario = mustParse(bundledLostCreditYaml, "yaml");
    const run1 = runScenarioIsolated(scenario);
    const run2 = structuredClone(run1);
    run1.trace[0] = { ...run1.trace[0], kind: "UNSUPPORTED_KIND" as typeof run1.trace[0]["kind"] };
    run2.trace[0] = { ...run2.trace[0], kind: "UNSUPPORTED_KIND" as typeof run2.trace[0]["kind"] };
    expect(() => compareReplayRuns(run1, run2)).toThrow(/unsupported event kind 'UNSUPPORTED_KIND'/);

    expect(() => normalizeTracePath("http://[::invalid/path")).toThrow(
      /malformed requestPath URL/,
    );
    expect(() => hashTracePayload("{not valid json}")).toThrow(/malformed JSON payload/);
    expect(() => hashTracePayload({ bad: Number.NaN })).toThrow(/non-finite number/);

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => hashTracePayload(circular)).toThrow(/circular object reference/);
    expect(() => hashTracePayload({ fn: () => 1 })).toThrow(/unsupported function value/);

    const badPathRun = runScenarioIsolated(scenario);
    badPathRun.trace[0] = { ...badPathRun.trace[0], requestPath: "http://[::invalid/path" };
    expect(() => normalizeTraceEvents(badPathRun.trace)).toThrow(
      /Trace\[0\] cannot be normalized: Cannot normalize malformed requestPath URL/,
    );
  });
});
