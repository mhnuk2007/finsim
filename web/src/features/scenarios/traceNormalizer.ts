import type { ScenarioTraceEvent } from "./scenarioExecutor";
import { sha256Hex } from "./sha256";

/**
 * Volatile runtime fields excluded from canonical payload hashes, matching Java
 * `TraceNormalizer.VOLATILE_PAYLOAD_FIELDS`.
 */
const VOLATILE_PAYLOAD_FIELDS = new Set([
  "at",
  "timestamp",
  "createdAt",
  "updatedAt",
  "durationMs",
  "threadId",
]);

/**
 * Deterministic canonical view of a trace event, matching Java `NormalizedTraceEvent`.
 * Excludes physical timestamps, latency durations, ephemeral ports, thread IDs, and
 * presentation-only duplicate-delivery attempt numbers.
 */
export interface NormalizedTraceEvent {
  sequenceIndex: number;
  transferId: string;
  kind: ScenarioTraceEvent["kind"];
  stage: string;
  target: string | null;
  requestMethod: string | null;
  requestPath: string | null;
  requestPayloadHash: string | null;
  responsePayloadHash: string | null;
  faultId: string | null;
  fromState: string | null;
  toState: string | null;
  virtualAt: string | null;
}

/** Strips scheme/host/ephemeral port from full URLs while preserving raw path and query. */
export function normalizeTracePath(rawPath: string | null): string | null {
  if (rawPath === null || rawPath.trim().length === 0) {
    return null;
  }
  const trimmed = rawPath.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const url = new URL(trimmed);
      const path = url.pathname && url.pathname.length > 0 ? url.pathname : "/";
      return url.search ? `${path}${url.search}` : path;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function normalizeNumberString(value: number): string {
  // Match Java `BigDecimal.stripTrailingZeros()` with negative scale normalized to 0.
  const raw = Number.isInteger(value) ? value.toFixed(0) : String(value);
  if (!raw.includes(".") && !/[eE]/.test(raw)) {
    return raw === "-0" ? "0" : raw;
  }
  const asDecimal = /[eE]/.test(raw) ? expandScientificNotation(raw) : raw;
  if (!asDecimal.includes(".")) {
    return asDecimal === "-0" ? "0" : asDecimal;
  }
  const trimmed = asDecimal.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed === "-0" ? "0" : trimmed;
}

function expandScientificNotation(raw: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(raw);
  if (!match) return raw;
  const [, sign, intPart, fracPart = "", expStr] = match;
  const exp = Number(expStr);
  const digits = intPart + fracPart;
  const dotPos = intPart.length + exp;
  if (dotPos <= 0) {
    return `${sign}0.${"0".repeat(-dotPos)}${digits}`;
  }
  if (dotPos >= digits.length) {
    return `${sign}${digits}${"0".repeat(dotPos - digits.length)}`;
  }
  return `${sign}${digits.slice(0, dotPos)}.${digits.slice(dotPos)}`;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? normalizeNumberString(value) : String(value);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (VOLATILE_PAYLOAD_FIELDS.has(key)) {
        continue;
      }
      sorted[key] = canonicalizeValue(obj[key]);
    }
    return sorted;
  }
  return value;
}

function parseIfJsonContainer(payload: unknown): unknown {
  if (typeof payload !== "string") {
    return payload;
  }
  const trimmed = payload.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return payload;
    }
  }
  return payload;
}

/** Canonicalizes a payload and computes its SHA-256 hex digest, matching Java `TraceNormalizer.hashPayload`. */
export function hashTracePayload(payload: unknown): string | null {
  if (payload === null || payload === undefined) {
    return null;
  }
  const tree = parseIfJsonContainer(payload);
  const canonical = canonicalizeValue(tree);
  if (canonical === null || canonical === undefined) {
    return null;
  }
  return sha256Hex(JSON.stringify(canonical));
}

/** Normalizes a list of raw scenario trace events for deterministic replay comparison. */
export function normalizeTraceEvents(
  events: readonly ScenarioTraceEvent[] | null | undefined,
): NormalizedTraceEvent[] {
  if (!events || events.length === 0) {
    return [];
  }
  return events.map((event, index) => ({
    sequenceIndex: index,
    transferId: event.transactionId,
    kind: event.kind,
    stage: event.stage,
    target: event.target,
    requestMethod: event.httpMethod ? event.httpMethod.toUpperCase() : null,
    requestPath: normalizeTracePath(event.requestPath),
    requestPayloadHash: hashTracePayload(event.request),
    responsePayloadHash: hashTracePayload(event.response),
    faultId: event.faultId,
    fromState: event.fromState,
    toState: event.toState,
    virtualAt: event.virtualAt ?? null,
  }));
}
