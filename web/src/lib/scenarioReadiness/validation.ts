import {
  REQUIREMENTS_VERSION, ENVIRONMENT_VERSION, OBSERVATIONS_VERSION, SCENARIO_VERSION,
  type ReadinessInput, type Scope, type CapabilityRef, type ValidationIssue,
} from "./types.js";

type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => typeof v === "object" && v !== null &&
  !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256 && v.trim() === v;
const list = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= 1000 && Array.from({ length: v.length }, (_, i) => Object.hasOwn(v, i)).every(Boolean);
const modes = ["demo", "live", "cli", "ci"] as const;
const oneOf = (v: unknown, values: readonly string[]) => typeof v === "string" && values.includes(v);
export const capabilityKey = (v: CapabilityRef): string =>
  JSON.stringify(v.scope.kind === "platform" ? ["platform", v.capability] : ["participant", v.scope.participantId, v.capability]);

export type ValidationResult = { valid: true; input: ReadinessInput } | { valid: false; issues: ValidationIssue[] };

/** Validate JSON-compatible input; unknown fields are ignored, new versions fail closed. */
export function validateReadinessInput(raw: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const issue = (path: string, code: ValidationIssue["code"] = "INVALID_SHAPE") => issues.push({ code, path });
  const check = (ok: unknown, path: string) => { if (!ok) issue(path); };
  const version = (v: unknown, expected: string, path: string) => { if (v !== expected) issue(path, "VERSION_UNSUPPORTED"); };
  function scope(v: unknown, path: string): v is Scope {
    if (!object(v) || (v.kind !== "platform" && v.kind !== "participant")) { issue(path); return false; }
    if (v.kind === "platform" && Object.hasOwn(v, "participantId")) { issue(path + ".participantId"); return false; }
    if (v.kind === "participant" && !text(v.participantId)) { issue(path + ".participantId"); return false; }
    return true;
  }
  function context(v: unknown, path: string) {
    if (!object(v)) { issue(path); return; }
    check(oneOf(v.mode, modes), path + ".mode");
    for (const key of ["endpointId", "networkId", "runId", "directoryRevision"]) check(text(v[key]), path + "." + key);
  }
  function uniqueText(v: unknown, path: string, allowed?: readonly string[]) {
    if (!list(v)) { issue(path); return; }
    const seen = new Set<string>();
    v.forEach((x, i) => {
      if (!text(x) || (allowed && !allowed.includes(x))) issue(path + "[" + i + "]");
      else if (seen.has(x)) issue(path + "[" + i + "]", "DUPLICATE_CAPABILITY");
      else seen.add(x);
    });
  }
  if (!object(raw)) return { valid: false, issues: [{ code: "INVALID_SHAPE", path: "$" }] };
  const { manifest: m, environment: e, observations: o } = raw;
  if (!object(m)) issue("manifest");
  else {
    version(m.version, REQUIREMENTS_VERSION, "manifest.version");
    version(m.scenarioVersion, SCENARIO_VERSION, "manifest.scenarioVersion");
    check(text(m.scenarioId), "manifest.scenarioId"); check(text(m.networkId), "manifest.networkId");
    uniqueText(m.supportedModes, "manifest.supportedModes", modes);
    if (Array.isArray(m.supportedModes) && m.supportedModes.length === 0) issue("manifest.supportedModes");
    if (!list(m.requirements)) issue("manifest.requirements");
    else {
      const ids = new Set<string>();
      let execution = false;
      m.requirements.forEach((r, i) => {
        const path = "manifest.requirements[" + i + "]";
        if (!object(r)) { issue(path); return; }
        if (!text(r.id)) issue(path + ".id");
        else if (ids.has(r.id)) issue(path + ".id", "DUPLICATE_ID");
        else ids.add(r.id);
        check(oneOf(r.purpose, ["execution", "verification"]), path + ".purpose");
        if (r.purpose === "execution") execution = true;
        scope(r.scope, path + ".scope"); check(text(r.capability), path + ".capability");
      });
      if (!execution) issue("manifest.requirements", "NO_EXECUTION_REQUIREMENT");
    }
  }
  if (!object(e)) issue("environment");
  else {
    version(e.version, ENVIRONMENT_VERSION, "environment.version");
    context(e.context, "environment.context");
    uniqueText(e.platformCapabilities, "environment.platformCapabilities");
    if (!list(e.participants)) issue("environment.participants");
    else {
      const ids = new Set<string>();
      e.participants.forEach((p, i) => {
        const path = "environment.participants[" + i + "]";
        if (!object(p)) { issue(path); return; }
        if (!text(p.id)) issue(path + ".id");
        else if (ids.has(p.id)) issue(path + ".id", "DUPLICATE_ID");
        else ids.add(p.id);
        check(oneOf(p.status, ["ACTIVE", "SUSPENDED"]), path + ".status");
        uniqueText(p.capabilities, path + ".capabilities");
      });
    }
  }
  if (!object(o)) issue("observations");
  else {
    version(o.version, OBSERVATIONS_VERSION, "observations.version");
    context(o.context, "observations.context");
    check(oneOf(o.discoveryStatus, ["SUCCESS", "LOADING", "ERROR", "STALE"]), "observations.discoveryStatus");
    if (!list(o.capabilities)) issue("observations.capabilities");
    else {
      const keys = new Set<string>();
      o.capabilities.forEach((c, i) => {
        const path = "observations.capabilities[" + i + "]";
        if (!object(c)) { issue(path); return; }
        const candidateScope = c.scope;
        const validScope = scope(candidateScope, path + ".scope");
        check(text(c.capability), path + ".capability");
        check(oneOf(c.availability, ["AVAILABLE", "UNAVAILABLE", "UNKNOWN", "FORBIDDEN"]), path + ".availability");
        if (validScope && text(c.capability)) {
          const key = capabilityKey({ scope: candidateScope, capability: c.capability });
          if (keys.has(key)) issue(path, "DUPLICATE_CAPABILITY");
          else keys.add(key);
        }
      });
    }
  }
  // A single boundary assertion after all required fields and nested values were validated.
  return issues.length ? { valid: false, issues } : { valid: true, input: raw as unknown as ReadinessInput };
}
