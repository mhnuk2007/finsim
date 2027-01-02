import type { Context, ReadinessResult, Reason, ReasonCode, Requirement } from "./types.js";
import { capabilityKey, validateReadinessInput } from "./validation.js";

const sameContext = (a: Context, b: Context) =>
  a.mode === b.mode && a.endpointId === b.endpointId && a.networkId === b.networkId &&
  a.runId === b.runId && a.directoryRevision === b.directoryRevision;
const unsupported = new Set<ReasonCode>([
  "MODE_UNSUPPORTED", "PLATFORM_CAPABILITY_MISSING", "PARTICIPANT_NOT_ADVERTISED", "PARTICIPANT_CAPABILITY_MISSING",
]);
const forRequirement = (r: Requirement, code: ReasonCode): Reason =>
  ({ code, purpose: r.purpose, requirementId: r.id, scope: r.scope.kind === "platform" ? {kind: "platform"} : {kind: "participant", participantId: r.scope.participantId}, capability: r.capability });

/** Pure preflight only. No execution, authority, clock reads, network access or state mutation. */
export function evaluateReadiness(raw: unknown): ReadinessResult {
  const validated = validateReadinessInput(raw);
  if (!validated.valid) {
    return { status: "INVALID_INPUT", advisory: true, canExecute: false, verification: "NOT_ASSESSED", reasons: [], issues: validated.issues };
  }
  const { manifest, environment, observations } = validated.input;
  const global = (code: ReasonCode, status: "STALE_CONTEXT" | "UNSUPPORTED" | "TEMPORARILY_UNAVAILABLE"): ReadinessResult =>
    ({ status, advisory: true, canExecute: false, verification: "NOT_ASSESSED", reasons: [{ code, purpose: "execution", requirementId: null }] });

  if (manifest.networkId !== environment.context.networkId) return global("SCENARIO_NETWORK_MISMATCH", "STALE_CONTEXT");
  if (!sameContext(environment.context, observations.context)) return global("CONTEXT_CHANGED", "STALE_CONTEXT");
  if (!manifest.supportedModes.includes(environment.context.mode)) return global("MODE_UNSUPPORTED", "UNSUPPORTED");
  // Do not infer unsupported capabilities from stale/failed discovery.
  if (observations.discoveryStatus !== "SUCCESS") return global("DISCOVERY_NOT_CURRENT", "TEMPORARILY_UNAVAILABLE");

  const platform = new Set(environment.platformCapabilities);
  const participants = new Map(environment.participants.map(p => [p.id, { status: p.status, capabilities: new Set(p.capabilities) }]));
  const availability = new Map(observations.capabilities.map(o => [capabilityKey(o), o.availability]));
  const reasons: Reason[] = [];
  for (const requirement of manifest.requirements) {
    const { scope, capability } = requirement;
    let code: ReasonCode | undefined;
    if (scope.kind === "platform") {
      if (!platform.has(capability)) code = "PLATFORM_CAPABILITY_MISSING";
    } else {
      const participant = participants.get(scope.participantId);
      if (!participant) code = "PARTICIPANT_NOT_ADVERTISED";
      else if (!participant.capabilities.has(capability)) code = "PARTICIPANT_CAPABILITY_MISSING";
      else if (participant.status !== "ACTIVE") code = "PARTICIPANT_NOT_ACTIVE";
    }
    if (!code) {
      switch (availability.get(capabilityKey(requirement))) {
        case "AVAILABLE": break;
        case "UNAVAILABLE": code = "CAPABILITY_UNAVAILABLE"; break;
        case "UNKNOWN": code = "CAPABILITY_UNKNOWN"; break;
        case "FORBIDDEN": code = "PERMISSION_DENIED"; break;
        default: code = "OBSERVATION_MISSING";
      }
    }
    if (code) reasons.push(forRequirement(requirement, code));
  }
  const execution = reasons.filter(r => r.purpose === "execution");
  const verification = reasons.some(r => r.purpose === "verification") ? "INCOMPLETE" : "AVAILABLE";
  if (execution.length) {
    return { status: execution.some(r => unsupported.has(r.code)) ? "UNSUPPORTED" : "TEMPORARILY_UNAVAILABLE",
      advisory: true, canExecute: false, verification, reasons };
  }
  return verification === "INCOMPLETE"
    ? { status: "VERIFICATION_INCOMPLETE", advisory: true, canExecute: true, verification, reasons }
    : { status: "READY", advisory: true, canExecute: true, verification, reasons };
}
