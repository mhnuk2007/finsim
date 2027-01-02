import { describe, expect, it } from "vitest";
import canonicalLostCreditYaml from "../../../../docs/scenarios/lost-credit-timeout-and-recovery.yaml?raw";
import bundledLostCreditYaml from "./fixtures/lost-credit-timeout-and-recovery.yaml?raw";
import { parseScenario } from "./scenarioParser";
import { evaluateScenarioCapabilities } from "./types";

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

function makeValidJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify(
    {
      version: "finsim/scenario/v1",
      name: "json-smoke-test",
      network: "sandbox",
      seed: 99,
      participants: [
        {
          id: "bank-a",
          accounts: [{ reference: "ACC-1", initialBalance: "100.00000000", currency: "USD" }],
        },
        {
          id: "bank-b",
          accounts: [{ reference: "ACC-2", initialBalance: "0.00000000", currency: "USD" }],
        },
      ],
      steps: [
        {
          step: 1,
          action: "TRANSFER",
          from: "bank-a:ACC-1",
          to: "bank-b:ACC-2",
          amount: "0.12345678",
          currency: "USD",
          expectedState: "COMPLETED",
        },
      ],
      assertions: {
        balances: [
          { account: "bank-a:ACC-1", expectedBalance: "99.87654322" },
          { account: "bank-b:ACC-2", expectedBalance: "0.12345678" },
        ],
      },
      ...overrides,
    },
    null,
    2,
  );
}

describe("scenarioParser (finsim/scenario/v1)", () => {
  it("keeps the bundled fixture identical to docs/scenarios/lost-credit-timeout-and-recovery.yaml", () => {
    expect(normalizeNewlines(bundledLostCreditYaml)).toBe(
      normalizeNewlines(canonicalLostCreditYaml),
    );
  });

  it("parses and validates the canonical lost-credit-timeout-and-recovery YAML fixture", () => {
    const result = parseScenario(canonicalLostCreditYaml, {
      format: "auto",
      activeNetworkId: "sandbox",
    });

    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.format).toBe("yaml");
    expect(result.issues).toEqual([]);
    expect(result.scenario.name).toBe("lost-credit-timeout-and-recovery");
    expect(result.scenario.seed).toBe("424242");
    expect(result.scenario.participants).toHaveLength(2);
    expect(result.scenario.faultRules).toHaveLength(1);
    expect(result.scenario.faultRules[0].behavior).toBe("RESPONSE_LOST_AFTER_PROCESSING");
    expect(result.scenario.steps).toHaveLength(2);
    expect(result.scenario.steps[0].amount).toBe("50.00");
    expect(result.scenario.assertions.balances).toEqual([
      {
        account: {
          institutionId: "bank-a",
          accountReference: "ACC-1",
          qualified: "bank-a:ACC-1",
        },
        expectedBalance: "450.00",
      },
      {
        account: {
          institutionId: "bank-b",
          accountReference: "ACC-2",
          qualified: "bank-b:ACC-2",
        },
        expectedBalance: "150.00",
      },
    ]);
    expect(result.scenario.assertions.trace.mustIncludeEvents).toHaveLength(3);
  });

  it("preserves exact 8-decimal strings and 64-bit integer seeds in JSON", () => {
    const raw = makeValidJson().replace('"seed": 99', '"seed": 9007199254740993');
    const result = parseScenario(raw, { format: "json" });

    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.format).toBe("json");
    expect(result.scenario.seed).toBe("9007199254740993");
    expect(result.scenario.steps[0].amount).toBe("0.12345678");
    expect(result.scenario.participants[0].accounts[0].initialBalance).toBe("100.00000000");
  });

  it("rejects numeric/floating-point monetary values", () => {
    const yamlWithNumericAmount = bundledLostCreditYaml.replace(
      'amount: "50.00"',
      "amount: 50.00",
    );
    const result = parseScenario(yamlWithNumericAmount);
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "error",
          code: "MONETARY_NUMBER_REJECTED",
          path: "steps[0].amount",
        }),
      ]),
    );
  });

  it("rejects duplicate keys in both YAML and JSON", () => {
    const dupYaml = `${bundledLostCreditYaml}\nname: "duplicate-name"\n`;
    const yamlResult = parseScenario(dupYaml, { format: "yaml" });
    expect(yamlResult.valid).toBe(false);
    expect(yamlResult.issues[0].code).toBe("DUPLICATE_KEY");

    const dupJson = makeValidJson().replace(
      '"name": "json-smoke-test",',
      '"name": "json-smoke-test",\n  "name": "other-name",',
    );
    const jsonResult = parseScenario(dupJson, { format: "json" });
    expect(jsonResult.valid).toBe(false);
    expect(jsonResult.issues[0].code).toBe("DUPLICATE_KEY");
  });

  it("rejects empty input, invalid syntax, and unsupported versions", () => {
    expect(parseScenario("   ").issues[0].code).toBe("EMPTY_INPUT");
    expect(parseScenario("{bad json", { format: "json" }).issues[0].code).toBe("INVALID_SYNTAX");

    const badVersion = parseScenario(makeValidJson({ version: "finsim/scenario/v99" }));
    expect(badVersion.valid).toBe(false);
    expect(badVersion.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "UNSUPPORTED_VERSION",
          path: "version",
        }),
      ]),
    );
  });

  it("rejects unknown fields across root, steps, faultRules, and assertions", () => {
    const raw = makeValidJson({
      extraRoot: true,
      faultRules: [
        {
          id: "f1",
          target: "bank-b",
          type: "TIMEOUT",
          unexpectedFaultProp: "x",
        },
      ],
      assertions: {
        extraAssertion: 123,
      },
    });
    const result = parseScenario(raw);
    expect(result.valid).toBe(false);
    const paths = result.issues.filter((i) => i.code === "UNKNOWN_FIELD").map((i) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "extraRoot",
        "faultRules[0].unexpectedFaultProp",
        "assertions.extraAssertion",
      ]),
    );
  });

  it("rejects invalid fault rule combinations", () => {
    const raw = makeValidJson({
      faultRules: [
        {
          id: "delay-no-ms",
          target: "bank-a",
          type: "DELAY",
          behavior: "RESPONSE_LOST_AFTER_PROCESSING",
          probability: "1.5",
          times: 0,
        },
      ],
    });
    const result = parseScenario(raw);
    expect(result.valid).toBe(false);
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain("INVALID_VALUE");
    expect(codes).toContain("INVALID_FAULT_BEHAVIOR");
  });

  it("validates ADVANCE_TIME monotonicity, calendar instants, and field exclusivity", () => {
    const validClock = parseScenario(
      makeValidJson({
        startTime: "2026-01-01T00:00:00Z",
        steps: [
          { step: 1, action: "ADVANCE_TIME", advanceBy: "PT15M" },
          { step: 2, action: "ADVANCE_TIME", advanceTo: "2026-01-01T01:00:00Z" },
        ],
      }),
    );
    expect(validClock.valid).toBe(true);

    const backwards = parseScenario(
      makeValidJson({
        startTime: "2026-01-01T02:00:00Z",
        steps: [{ step: 1, action: "ADVANCE_TIME", advanceTo: "2026-01-01T01:00:00Z" }],
      }),
    );
    expect(backwards.valid).toBe(false);
    expect(backwards.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "INVALID_ADVANCE_TIME" }),
      ]),
    );

    const invalidDate = parseScenario(
      makeValidJson({
        startTime: "2026-02-30T00:00:00Z",
      }),
    );
    expect(invalidDate.valid).toBe(false);
    expect(invalidDate.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "INVALID_TIMESTAMP", path: "startTime" }),
      ]),
    );

    const mixedFields = parseScenario(
      makeValidJson({
        steps: [
          {
            step: 1,
            action: "ADVANCE_TIME",
            advanceBy: "PT5S",
            advanceTo: "2026-01-01T00:00:10Z",
            transactionId: "tx-should-not-be-here",
          },
        ],
      }),
    );
    expect(mixedFields.valid).toBe(false);
    expect(mixedFields.issues.filter((i) => i.code === "INVALID_ADVANCE_TIME").length).toBeGreaterThanOrEqual(2);
  });

  it("rejects RESOLVE without preceding TRANSFER/targetStep and undeclared participants", () => {
    const result = parseScenario(
      makeValidJson({
        steps: [
          { step: 1, action: "RESOLVE" },
          {
            step: 2,
            action: "TRANSFER",
            from: "unknown-bank:ACC-1",
            to: "bank-b:ACC-2",
            amount: "1.00",
            currency: "USD",
          },
        ],
        assertions: {
          balances: [{ account: "ghost-bank:ACC-9", expectedBalance: "0.00" }],
        },
      }),
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "INVALID_RESOLVE_TARGET" }),
        expect.objectContaining({ code: "UNDECLARED_PARTICIPANT", path: "steps[step=2].from" }),
        expect.objectContaining({
          code: "UNDECLARED_PARTICIPANT",
          path: "assertions.balances[0].account",
        }),
      ]),
    );
  });

  it("emits non-blocking warnings for network mismatch, undeclared account, and closed accounts", () => {
    const raw = makeValidJson({
      network: "fednow",
      participants: [
        {
          id: "bank-a",
          accounts: [
            { reference: "ACC-1", initialBalance: "100.00", currency: "USD", closed: true },
          ],
        },
        {
          id: "bank-b",
          accounts: [{ reference: "ACC-2", initialBalance: "0.00", currency: "USD" }],
        },
      ],
      faultRules: [{ id: "f-other", target: "bank-c", type: "TIMEOUT" }],
      steps: [
        {
          step: 1,
          action: "TRANSFER",
          from: "bank-a:ACC-999",
          to: "bank-b:ACC-2",
          amount: "5.00",
          currency: "USD",
        },
      ],
    });
    const result = parseScenario(raw, { activeNetworkId: "sandbox" });
    expect(result.valid).toBe(true);
    const warningCodes = result.issues
      .filter((i) => i.severity === "warning")
      .map((i) => i.code);
    expect(warningCodes).toEqual(
      expect.arrayContaining([
        "NETWORK_MISMATCH",
        "CLOSED_ACCOUNT",
        "UNDECLARED_PARTICIPANT",
        "UNDECLARED_ACCOUNT",
      ]),
    );
  });

  it("evaluates capability readiness accurately for Demo and Live modes", () => {
    const parsed = parseScenario(
      makeValidJson({
        startTime: "2026-01-01T00:00:00Z",
        steps: [{ step: 1, action: "ADVANCE_TIME", advanceBy: "PT1M" }],
      }),
    );
    expect(parsed.valid).toBe(true);
    if (!parsed.valid) return;

    const demoCaps = evaluateScenarioCapabilities("demo", parsed.scenario);
    expect(demoCaps.find((c) => c.id === "schema-validation")?.status).toBe("supported");
    expect(demoCaps.find((c) => c.id === "demo-execution")?.status).toBe("supported");
    expect(demoCaps.find((c) => c.id === "replay-comparison")?.status).toBe("supported");
    expect(demoCaps.find((c) => c.id === "virtual-clock-steps")?.status).toBe("planned");

    const liveCaps = evaluateScenarioCapabilities("live", parsed.scenario);
    expect(liveCaps.find((c) => c.id === "live-orchestration")?.status).toBe("unsupported");
  });

  it("rejects non-integral float, exponent, precision-loss, and non-decimal literals on integer fields", () => {
    for (const rawSeed of ["1.0", "1e0", "1e2", "1.00000000000000001", "0x10"]) {
      const yamlResult = parseScenario(
        bundledLostCreditYaml.replace("seed: 424242", `seed: ${rawSeed}`),
        { format: "yaml" },
      );
      expect(yamlResult.valid, `YAML seed=${rawSeed}`).toBe(false);
      expect(yamlResult.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ severity: "error", code: "INVALID_TYPE", path: "seed" }),
        ]),
      );
    }

    for (const rawSeed of ["1.0", "1e0", "1.00000000000000001"]) {
      const jsonResult = parseScenario(
        makeValidJson().replace('"seed": 99', `"seed": ${rawSeed}`),
        { format: "json" },
      );
      expect(jsonResult.valid, `JSON seed=${rawSeed}`).toBe(false);
      expect(jsonResult.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ severity: "error", code: "INVALID_TYPE", path: "seed" }),
        ]),
      );
    }

    const floatOtherFields = makeValidJson({
      faultRules: [
        {
          id: "f-float",
          target: "bank-a",
          type: "DELAY",
          delayMs: 100,
          times: 1,
          seed: 42,
        },
      ],
      steps: [
        {
          step: 1,
          action: "TRANSFER",
          from: "bank-a:ACC-1",
          to: "bank-b:ACC-2",
          amount: "1.00",
          currency: "USD",
        },
        {
          step: 2,
          action: "RESOLVE",
          targetStep: 1,
        },
      ],
    })
      .replace('"delayMs": 100', '"delayMs": 100.0')
      .replace('"times": 1', '"times": 1e0')
      .replace('"seed": 42', '"seed": 42.0')
      .replace('"step": 1', '"step": 1.0')
      .replace('"targetStep": 1', '"targetStep": 1e0');

    const fieldsResult = parseScenario(floatOtherFields, { format: "json" });
    expect(fieldsResult.valid).toBe(false);
    expect(fieldsResult.issues.map((i) => i.path)).toEqual(
      expect.arrayContaining([
        "faultRules[0].delayMs",
        "faultRules[0].times",
        "faultRules[0].seed",
        "steps[0].step",
        "steps[1].targetStep",
      ]),
    );
  });

  it("accepts signed 64-bit integer seed boundaries and rejects overflow values", () => {
    for (const seed of ["-9223372036854775808", "9223372036854775807"]) {
      const yamlRes = parseScenario(
        bundledLostCreditYaml.replace("seed: 424242", `seed: ${seed}`),
        { format: "yaml" },
      );
      expect(yamlRes.valid, `YAML boundary ${seed}`).toBe(true);
      if (yamlRes.valid) expect(yamlRes.scenario.seed).toBe(seed);

      const jsonRes = parseScenario(
        makeValidJson().replace('"seed": 99', `"seed": ${seed}`),
        { format: "json" },
      );
      expect(jsonRes.valid, `JSON boundary ${seed}`).toBe(true);
      if (jsonRes.valid) expect(jsonRes.scenario.seed).toBe(seed);
    }

    for (const overflow of ["-9223372036854775809", "9223372036854775808"]) {
      const res = parseScenario(
        bundledLostCreditYaml.replace("seed: 424242", `seed: ${overflow}`),
        { format: "yaml" },
      );
      expect(res.valid, `overflow ${overflow}`).toBe(false);
      expect(res.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "INVALID_TYPE", path: "seed" }),
        ]),
      );
    }
  });
});
