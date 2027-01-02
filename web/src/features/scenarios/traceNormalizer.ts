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

const SUPPORTED_TRACE_KINDS: ReadonlySet<string> = new Set([
  "STAGE",
  "STATE_CHANGE",
  "FAULT_INJECTED",
  "OUTBOUND_CALL",
  "TIME_ADVANCED",
]);

/** Strips scheme/host/ephemeral port from full URLs while preserving raw path and query. */
export function normalizeTracePath(rawPath: string | null): string | null {
  if (rawPath === null || rawPath.trim().length === 0) {
    return null;
  }
  const trimmed = rawPath.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error(`Cannot normalize malformed requestPath URL: '${trimmed}'`);
    }
    const path = url.pathname && url.pathname.length > 0 ? url.pathname : "/";
    return url.search ? `${path}${url.search}` : path;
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

function canonicalizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Cannot normalize non-finite number in trace payload: ${String(value)}`);
    }
    return normalizeNumberString(value);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "function" || typeof value === "symbol") {
    throw new Error(`Cannot normalize unsupported ${typeof value} value in trace payload`);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error("Cannot normalize circular array reference in trace payload");
    }
    seen.add(value);
    const out = value.map((item) => canonicalizeValue(item, seen));
    seen.delete(value);
    return out;
  }
  if (typeof value === "object") {
    if (seen.has(value)) {
      throw new Error("Cannot normalize circular object reference in trace payload");
    }
    seen.add(value);
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (VOLATILE_PAYLOAD_FIELDS.has(key)) {
        continue;
      }
      sorted[key] = canonicalizeValue(obj[key], seen);
    }
    seen.delete(value);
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
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Cannot normalize malformed JSON payload: ${reason}`);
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
  const canonical = canonicalizeValue(tree, new WeakSet<object>());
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
  return events.map((event, index) => {
    if (!SUPPORTED_TRACE_KINDS.has(event.kind)) {
      throw new Error(
        `Trace[${index}] cannot be normalized: unsupported event kind '${String(event.kind)}'`,
      );
    }
    try {
      return {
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
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Trace[${index}] cannot be normalized: ${message}`);
    }
  });
}
