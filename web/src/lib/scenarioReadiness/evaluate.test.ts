import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/readiness-cases.json";
import { evaluateReadiness, validateReadinessInput, type ReadinessInput } from "./index.js";

describe("portable readiness fixtures", () => {
  it.each(fixtures)("$id", ({ input, expected }) => {
    const result = evaluateReadiness(input);
    expect(result).toMatchObject({ status: expected.status, canExecute: expected.canExecute, verification: expected.verification, advisory: true });
    expect(result.reasons).toEqual(expected.reasons);
    if ("validationCode" in expected) {
      expect(result.status).toBe("INVALID_INPUT");
      if (result.status === "INVALID_INPUT") {
        expect(result.issues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              code: expected.validationCode,
              ...("validationPath" in expected ? { path: expected.validationPath } : {}),
            }),
          ]),
        );
      }
    }
  });
});
function readyInput(): ReadinessInput {
  const parsed = validateReadinessInput(structuredClone(fixtures[0]?.input));
  if (!parsed.valid) throw new Error("ready fixture is invalid");
  return parsed.input;
}
function freeze(v: unknown): void {
  if (v && typeof v === "object") {
    Object.freeze(v);
    for (const x of Object.values(v)) freeze(x);
  }
}
describe("invariants and invalid inputs", () => {
  it("is deterministic and accepts recursively frozen input without mutating it", () => {
    const input = readyInput();
    const before = JSON.stringify(input);
    freeze(input);
    expect(evaluateReadiness(input)).toEqual(evaluateReadiness(input));
    expect(JSON.stringify(input)).toBe(before);
    expect(evaluateReadiness(input).status).toBe("READY");
  });
  it.each(["mode", "endpointId", "networkId", "runId", "directoryRevision"] as const)("rejects a changed %s", (key) => {
    const input = structuredClone(readyInput());
    const changed = key === "mode" ? "demo" : "different";
    const result = evaluateReadiness({ ...input, observations: { ...input.observations, context: { ...input.observations.context, [key]: changed } } });
    expect(result).toMatchObject({ status: "STALE_CONTEXT", canExecute: false, verification: "NOT_ASSESSED" });
  });
  it.each([null, [], {}, 123, "not a descriptor"])("rejects invalid input %j", raw => {
    expect(evaluateReadiness(raw)).toMatchObject({ status: "INVALID_INPUT", canExecute: false });
  });
  it("reports malformed nested fields instead of throwing", () => {
    const input = readyInput();
    const raw = { ...input, environment: { ...input.environment, participants: [null, { id: "a", capabilities: false }] } };
    expect(evaluateReadiness(raw)).toMatchObject({ status: "INVALID_INPUT", canExecute: false });
  });
  it("does not conflate permission denial for verification with execution denial", () => {
    const input = readyInput();
    const observations = { ...input.observations, capabilities: input.observations.capabilities.map(o => o.capability === "ACCOUNT_INQUIRY" ? { ...o, availability: "FORBIDDEN" } : o) };
    expect(evaluateReadiness({ ...input, observations })).toMatchObject({ status: "VERIFICATION_INCOMPLETE", canExecute: true, verification: "INCOMPLETE" });
  });
  it("rejects sparse arrays at the JSON boundary", () => {
    const input = readyInput();
    expect(evaluateReadiness({ ...input, manifest: { ...input.manifest, requirements: Array(2) } })).toMatchObject({ status: "INVALID_INPUT", canExecute: false });
  });
  it("does not infer support from a dynamic observation alone", () => {
    const input = readyInput();
    const environment = { ...input.environment, platformCapabilities: [] };
    expect(evaluateReadiness({ ...input, environment })).toMatchObject({ status: "UNSUPPORTED", canExecute: false });
  });
  it("never reports a financial assertion as passed", () => {
    const result = evaluateReadiness(readyInput());
    expect(result).not.toHaveProperty("financialVerdict");
    expect(result).toMatchObject({ advisory: true, verification: "AVAILABLE" });
  });
});
