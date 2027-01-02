import { isMap, isScalar, isSeq, parseDocument, type Node } from "yaml";
import type { FaultBehavior, FaultType } from "@/api/types";
import {
  SUPPORTED_SCENARIO_VERSION,
  type DetectedScenarioFormat,
  type ScenarioAccountEndpoint,
  type ScenarioAccountSpec,
  type ScenarioAssertionsSpec,
  type ScenarioBalanceAssertion,
  type ScenarioFaultRuleSpec,
  type ScenarioInputFormat,
  type ScenarioParticipantSpec,
  type ScenarioStepAction,
  type ScenarioStepSpec,
  type ScenarioTraceExpectation,
  type ScenarioValidationIssue,
  type ScenarioValidationResult,
} from "./types";

const DECIMAL_STRING_RE = /^\d+(\.\d{1,8})?$/;
const GENERAL_DECIMAL_RE = /^-?\d+(\.\d+)?$/;
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;
const ISO_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;
const ISO_DURATION_RE =
  /^([+-])?P(?:(\d+)D)?(?:T(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d{1,9}))?S)?)?$/i;

const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;
const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;
const NANOS_PER_SECOND = 1_000_000_000n;
const NANOS_PER_MINUTE = 60n * NANOS_PER_SECOND;
const NANOS_PER_HOUR = 60n * NANOS_PER_MINUTE;
const NANOS_PER_DAY = 24n * NANOS_PER_HOUR;

const ROOT_FIELDS = new Set([
  "version",
  "name",
  "description",
  "network",
  "seed",
  "startTime",
  "participants",
  "faultRules",
  "steps",
  "assertions",
]);
const PARTICIPANT_FIELDS = new Set(["id", "accounts"]);
const ACCOUNT_FIELDS = new Set(["reference", "initialBalance", "currency", "closed"]);
const FAULT_FIELDS = new Set([
  "id",
  "target",
  "stage",
  "type",
  "behavior",
  "delayMs",
  "probability",
  "times",
  "seed",
]);
const STEP_FIELDS = new Set([
  "step",
  "action",
  "transactionId",
  "idempotencyKey",
  "targetStep",
  "from",
  "to",
  "amount",
  "currency",
  "reference",
  "expectedState",
  "expectedPendingAction",
  "expectedReasonCode",
  "advanceBy",
  "advanceTo",
]);
const ASSERTIONS_FIELDS = new Set(["balances", "trace"]);
const BALANCE_ASSERTION_FIELDS = new Set(["account", "expectedBalance"]);
const TRACE_ASSERTIONS_FIELDS = new Set(["mustIncludeEvents"]);
const TRACE_EVENT_FIELDS = new Set([
  "kind",
  "stage",
  "target",
  "faultId",
  "fromState",
  "toState",
]);

const FAULT_TYPES = new Set<FaultType>(["DELAY", "TIMEOUT", "DUPLICATE_DELIVERY"]);
const FAULT_BEHAVIORS = new Set<FaultBehavior>([
  "BEFORE_PROCESSING",
  "RESPONSE_LOST_AFTER_PROCESSING",
]);
const STEP_ACTIONS = new Set<ScenarioStepAction>(["TRANSFER", "RESOLVE", "ADVANCE_TIME"]);

export interface ParseScenarioOptions {
  format?: ScenarioInputFormat;
  /** Optional active Cockpit network ID used to surface non-blocking mismatch warnings. */
  activeNetworkId?: string;
}

export function detectScenarioFormat(
  raw: string,
  requested: ScenarioInputFormat = "auto",
): DetectedScenarioFormat {
  if (requested === "json" || requested === "yaml") {
    return requested;
  }
  const trimmed = raw.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "yaml";
}

function addError(
  issues: ScenarioValidationIssue[],
  code: ScenarioValidationIssue["code"],
  path: string,
  message: string,
) {
  issues.push({ severity: "error", code, path, message });
}

function addWarning(
  issues: ScenarioValidationIssue[],
  code: ScenarioValidationIssue["code"],
  path: string,
  message: string,
) {
  issues.push({ severity: "warning", code, path, message });
}

function isNullishNode(node: Node | undefined | null): boolean {
  if (!node) return true;
  if (isScalar(node)) return node.value === null || node.value === undefined;
  return false;
}

function mapEntries(node: Node): { key: string; value: Node }[] {
  if (!isMap(node)) return [];
  const entries: { key: string; value: Node }[] = [];
  for (const pair of node.items) {
    const keyNode = pair.key;
    const key =
      keyNode && isScalar(keyNode) && keyNode.value !== null && keyNode.value !== undefined
        ? String(keyNode.value)
        : String(keyNode ?? "");
    if (pair.value) {
      entries.push({ key, value: pair.value as Node });
    }
  }
  return entries;
}

function getField(node: Node, field: string): Node | undefined {
  if (!isMap(node)) return undefined;
  for (const pair of node.items) {
    const keyNode = pair.key;
    if (keyNode && isScalar(keyNode) && String(keyNode.value) === field) {
      return pair.value as Node | undefined;
    }
  }
  return undefined;
}

function hasNonNullField(node: Node, field: string): boolean {
  return !isNullishNode(getField(node, field));
}

function rejectUnknownFields(
  node: Node,
  allowed: ReadonlySet<string>,
  ctx: string,
  issues: ScenarioValidationIssue[],
) {
  for (const { key } of mapEntries(node)) {
    if (!allowed.has(key)) {
      addError(
        issues,
        "UNKNOWN_FIELD",
        ctx === "scenario" ? key : `${ctx}.${key}`,
        `Unknown field '${key}' in ${ctx}.`,
      );
    }
  }
}

function fieldPath(ctx: string, field: string): string {
  return ctx === "scenario" ? field : `${ctx}.${field}`;
}

function requireText(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): string | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) {
    addError(issues, "MISSING_FIELD", path, `Missing required field '${ctx}.${field}'.`);
    return null;
  }
  if (!isScalar(child) || typeof child.value !== "string" || child.value.trim().length === 0) {
    addError(
      issues,
      "INVALID_TYPE",
      path,
      `Field '${ctx}.${field}' must be a non-blank string.`,
    );
    return null;
  }
  return child.value;
}

function optionalText(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): string | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) {
    return null;
  }
  if (!isScalar(child) || typeof child.value !== "string") {
    addError(issues, "INVALID_TYPE", path, `Field '${ctx}.${field}' must be a string.`);
    return null;
  }
  return child.value.trim().length === 0 ? null : child.value;
}

function parseExactInteger(node: Node | undefined): bigint | null {
  if (!node || !isScalar(node)) return null;
  // With `intAsBigInt: true`, yaml v2 parses integral scalars as `bigint` and floats/exponents as `number`.
  // Also require plain base-10 integer source text so non-decimal literals (e.g. `0x10`) are rejected.
  if (typeof node.value !== "bigint") {
    return null;
  }
  if (typeof node.source === "string" && !/^-?\d+$/.test(node.source.trim())) {
    return null;
  }
  return node.value;
}

function requireInt64AsString(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): string | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) {
    addError(issues, "MISSING_FIELD", path, `Missing required field '${ctx}.${field}'.`);
    return null;
  }
  const intVal = parseExactInteger(child);
  if (intVal === null || intVal < INT64_MIN || intVal > INT64_MAX) {
    addError(issues, "INVALID_TYPE", path, `Field '${ctx}.${field}' must be an integer.`);
    return null;
  }
  return intVal.toString();
}

function optionalInt64AsString(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): string | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) return null;
  const intVal = parseExactInteger(child);
  if (intVal === null || intVal < INT64_MIN || intVal > INT64_MAX) {
    addError(issues, "INVALID_TYPE", path, `Field '${ctx}.${field}' must be an integer.`);
    return null;
  }
  return intVal.toString();
}

function requireInt32(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): number | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) {
    addError(issues, "MISSING_FIELD", path, `Missing required field '${ctx}.${field}'.`);
    return null;
  }
  const intVal = parseExactInteger(child);
  if (intVal === null || intVal < INT32_MIN || intVal > INT32_MAX) {
    addError(
      issues,
      "INVALID_TYPE",
      path,
      `Field '${ctx}.${field}' must be a 32-bit integer.`,
    );
    return null;
  }
  return Number(intVal);
}

function optionalInt32(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): number | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) return null;
  const intVal = parseExactInteger(child);
  if (intVal === null || intVal < INT32_MIN || intVal > INT32_MAX) {
    addError(
      issues,
      "INVALID_TYPE",
      path,
      `Field '${ctx}.${field}' must be a 32-bit integer.`,
    );
    return null;
  }
  return Number(intVal);
}

function optionalBoolean(
  node: Node,
  field: string,
  ctx: string,
  defaultValue: boolean,
  issues: ScenarioValidationIssue[],
): boolean {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) return defaultValue;
  if (!isScalar(child) || typeof child.value !== "boolean") {
    addError(issues, "INVALID_TYPE", path, `Field '${ctx}.${field}' must be a boolean.`);
    return defaultValue;
  }
  return child.value;
}

function requireDecimalString(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): string | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) {
    addError(issues, "MISSING_FIELD", path, `Missing required field '${ctx}.${field}'.`);
    return null;
  }
  if (isScalar(child) && (typeof child.value === "number" || typeof child.value === "bigint")) {
    addError(
      issues,
      "MONETARY_NUMBER_REJECTED",
      path,
      `Field '${ctx}.${field}' must be a quoted decimal string, not a floating-point or JSON number.`,
    );
    return null;
  }
  if (!isScalar(child) || typeof child.value !== "string") {
    addError(issues, "INVALID_TYPE", path, `Field '${ctx}.${field}' must be a decimal string.`);
    return null;
  }
  const raw = child.value;
  if (!DECIMAL_STRING_RE.test(raw)) {
    addError(
      issues,
      "INVALID_DECIMAL_FORMAT",
      path,
      `Field '${ctx}.${field}' must match decimal format '^\\d+(\\.\\d{1,8})?$' (got '${raw}').`,
    );
    return null;
  }
  return raw;
}

function parseDecimalToScaled(raw: string): { value: bigint; scale: number } | null {
  if (!GENERAL_DECIMAL_RE.test(raw)) return null;
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart, fracPart = ""] = unsigned.split(".");
  const digits = BigInt(intPart + fracPart);
  return { value: negative ? -digits : digits, scale: fracPart.length };
}

function compareDecimalStrings(a: string, b: string): number | null {
  const parsedA = parseDecimalToScaled(a);
  const parsedB = parseDecimalToScaled(b);
  if (!parsedA || !parsedB) return null;
  const targetScale = Math.max(parsedA.scale, parsedB.scale);
  const scaledA = parsedA.value * 10n ** BigInt(targetScale - parsedA.scale);
  const scaledB = parsedB.value * 10n ** BigInt(targetScale - parsedB.scale);
  if (scaledA < scaledB) return -1;
  if (scaledA > scaledB) return 1;
  return 0;
}

function optionalDecimalString(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): string | null {
  const path = fieldPath(ctx, field);
  const child = getField(node, field);
  if (isNullishNode(child)) return null;
  if (isScalar(child)) {
    if (typeof child.value === "string") {
      if (!GENERAL_DECIMAL_RE.test(child.value.trim())) {
        addError(
          issues,
          "INVALID_DECIMAL_FORMAT",
          path,
          `Field '${ctx}.${field}' must be a decimal value (got '${child.value}').`,
        );
        return null;
      }
      return child.value.trim();
    }
    if (typeof child.value === "number" || typeof child.value === "bigint") {
      const asText = child.source?.trim() || String(child.value);
      if (!GENERAL_DECIMAL_RE.test(asText)) {
        addError(
          issues,
          "INVALID_DECIMAL_FORMAT",
          path,
          `Field '${ctx}.${field}' must be a decimal value (got '${asText}').`,
        );
        return null;
      }
      return asText;
    }
  }
  addError(issues, "INVALID_TYPE", path, `Field '${ctx}.${field}' must be a decimal value.`);
  return null;
}

function parseAccountEndpoint(
  raw: string | null,
  path: string,
  issues: ScenarioValidationIssue[],
): ScenarioAccountEndpoint | null {
  if (raw === null) return null;
  const colon = raw.indexOf(":");
  if (colon <= 0 || colon >= raw.length - 1) {
    addError(
      issues,
      "INVALID_ENDPOINT",
      path,
      `Field '${path}' must follow '<institutionId>:<accountReference>' format (got '${raw}').`,
    );
    return null;
  }
  const inst = raw.slice(0, colon).trim();
  const acc = raw.slice(colon + 1).trim();
  if (!inst || !acc) {
    addError(
      issues,
      "INVALID_ENDPOINT",
      path,
      `Field '${path}' must have non-empty institution and account reference.`,
    );
    return null;
  }
  return { institutionId: inst, accountReference: acc, qualified: `${inst}:${acc}` };
}

export function parseIsoDurationNanos(raw: string): bigint | null {
  const match = ISO_DURATION_RE.exec(raw.trim());
  if (!match) return null;
  const [, sign, daysStr, hoursStr, minutesStr, secondsStr, fracStr] = match;
  if (!daysStr && !hoursStr && !minutesStr && !secondsStr) {
    return null;
  }
  const days = daysStr ? BigInt(daysStr) : 0n;
  const hours = hoursStr ? BigInt(hoursStr) : 0n;
  const minutes = minutesStr ? BigInt(minutesStr) : 0n;
  const seconds = secondsStr ? BigInt(secondsStr) : 0n;
  const nanos = fracStr ? BigInt(fracStr.padEnd(9, "0")) : 0n;
  const total =
    days * NANOS_PER_DAY +
    hours * NANOS_PER_HOUR +
    minutes * NANOS_PER_MINUTE +
    seconds * NANOS_PER_SECOND +
    nanos;
  return sign === "-" ? -total : total;
}

export function parseIsoInstantNanos(raw: string): bigint | null {
  const match = ISO_INSTANT_RE.exec(raw.trim());
  if (!match) return null;
  const [, yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr, fracStr] = match;
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const second = Number(secondStr);
  if (hour > 23 || minute > 59 || second > 59 || month < 1 || month > 12 || day < 1) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const nanos = fracStr ? BigInt(fracStr.padEnd(9, "0")) : 0n;
  return BigInt(utcMs) * 1_000_000n + nanos;
}

/** Formats exact epoch nanoseconds as canonical ISO-8601 UTC text matching Java `Instant.toString()` (0, 3, 6, or 9 fractional digits). */
export function formatIsoInstantNanos(epochNanos: bigint): string {
  let seconds = epochNanos / NANOS_PER_SECOND;
  let nanos = epochNanos % NANOS_PER_SECOND;
  if (nanos < 0n) {
    seconds -= 1n;
    nanos += NANOS_PER_SECOND;
  }
  const base = new Date(Number(seconds * 1000n)).toISOString().replace(".000Z", "");
  if (nanos === 0n) {
    return `${base}Z`;
  }
  const rawFrac = nanos.toString().padStart(9, "0");
  let frac: string;
  if (nanos % 1_000_000n === 0n) {
    frac = rawFrac.slice(0, 3);
  } else if (nanos % 1_000n === 0n) {
    frac = rawFrac.slice(0, 6);
  } else {
    frac = rawFrac;
  }
  return `${base}.${frac}Z`;
}

/** Formats exact duration nanoseconds as canonical ISO-8601 text matching Java `Duration.toString()`. */
export function formatIsoDurationNanos(durationNanos: bigint): string {
  if (durationNanos === 0n) {
    return "PT0S";
  }
  let seconds = durationNanos / NANOS_PER_SECOND;
  let nanos = durationNanos % NANOS_PER_SECOND;
  if (nanos < 0n) {
    seconds -= 1n;
    nanos += NANOS_PER_SECOND;
  }
  const hours = seconds / 3600n;
  const minutes = (seconds % 3600n) / 60n;
  const secs = seconds % 60n;
  let out = "PT";
  if (hours !== 0n) out += `${hours}H`;
  if (minutes !== 0n) out += `${minutes}M`;
  if (secs === 0n && nanos === 0n && out.length > 2) {
    return out;
  }
  if (secs < 0n && nanos > 0n) {
    out += secs === -1n ? "-0" : `${secs + 1n}`;
  } else {
    out += `${secs}`;
  }
  if (nanos > 0n) {
    const frac = (secs < 0n ? NANOS_PER_SECOND - nanos : nanos)
      .toString()
      .padStart(9, "0")
      .replace(/0+$/, "");
    out += `.${frac}`;
  }
  return `${out}S`;
}

function optionalDuration(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): { raw: string; nanos: bigint } | null {
  const raw = optionalText(node, field, ctx, issues);
  if (raw === null) return null;
  const nanos = parseIsoDurationNanos(raw);
  if (nanos === null) {
    addError(
      issues,
      "INVALID_DURATION",
      fieldPath(ctx, field),
      `Field '${ctx}.${field}' must be a valid ISO-8601 duration (e.g. PT5S, P1D), got '${raw}'.`,
    );
    return null;
  }
  return { raw: raw.trim(), nanos };
}

function optionalInstant(
  node: Node,
  field: string,
  ctx: string,
  issues: ScenarioValidationIssue[],
): { raw: string; nanos: bigint } | null {
  const raw = optionalText(node, field, ctx, issues);
  if (raw === null) return null;
  const nanos = parseIsoInstantNanos(raw);
  if (nanos === null) {
    addError(
      issues,
      "INVALID_TIMESTAMP",
      fieldPath(ctx, field),
      `Field '${ctx}.${field}' must be a valid ISO-8601 UTC instant (e.g. 2026-01-01T00:00:00Z), got '${raw}'.`,
    );
    return null;
  }
  return { raw: raw.trim(), nanos };
}

function parseParticipants(
  node: Node | undefined,
  issues: ScenarioValidationIssue[],
): ScenarioParticipantSpec[] {
  if (!node || !isSeq(node) || node.items.length === 0) {
    addError(issues, "MISSING_FIELD", "participants", "'participants' must be a non-empty array.");
    return [];
  }
  const participants: ScenarioParticipantSpec[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < node.items.length; i++) {
    const item = node.items[i] as Node;
    const ctx = `participants[${i}]`;
    if (!isMap(item)) {
      addError(issues, "INVALID_TYPE", ctx, `${ctx} must be an object.`);
      continue;
    }
    rejectUnknownFields(item, PARTICIPANT_FIELDS, ctx, issues);
    const id = requireText(item, "id", ctx, issues);
    if (id !== null) {
      if (seenIds.has(id)) {
        addError(issues, "DUPLICATE_ID", `${ctx}.id`, `Duplicate participant id '${id}'.`);
      } else {
        seenIds.add(id);
      }
    }
    const accounts = parseAccounts(getField(item, "accounts"), `${ctx}.accounts`, issues);
    if (id !== null) {
      participants.push({ id, accounts });
    }
  }
  return participants;
}

function parseAccounts(
  node: Node | undefined,
  ctx: string,
  issues: ScenarioValidationIssue[],
): ScenarioAccountSpec[] {
  if (!node || !isSeq(node) || node.items.length === 0) {
    addError(issues, "MISSING_FIELD", ctx, `${ctx} must be a non-empty array.`);
    return [];
  }
  const accounts: ScenarioAccountSpec[] = [];
  const seenRefs = new Set<string>();
  for (let i = 0; i < node.items.length; i++) {
    const item = node.items[i] as Node;
    const itemCtx = `${ctx}[${i}]`;
    if (!isMap(item)) {
      addError(issues, "INVALID_TYPE", itemCtx, `${itemCtx} must be an object.`);
      continue;
    }
    rejectUnknownFields(item, ACCOUNT_FIELDS, itemCtx, issues);
    const reference = requireText(item, "reference", itemCtx, issues);
    if (reference !== null) {
      if (seenRefs.has(reference)) {
        addError(
          issues,
          "DUPLICATE_ID",
          `${itemCtx}.reference`,
          `Duplicate account reference '${reference}' in ${ctx}.`,
        );
      } else {
        seenRefs.add(reference);
      }
    }
    const initialBalance = requireDecimalString(item, "initialBalance", itemCtx, issues);
    const currency = requireText(item, "currency", itemCtx, issues);
    if (currency !== null && !CURRENCY_CODE_RE.test(currency)) {
      addError(
        issues,
        "INVALID_VALUE",
        `${itemCtx}.currency`,
        `Account '${reference ?? itemCtx}' currency must be a 3-letter uppercase ISO code.`,
      );
    }
    const closed = optionalBoolean(item, "closed", itemCtx, false, issues);
    if (closed) {
      addWarning(
        issues,
        "CLOSED_ACCOUNT",
        `${itemCtx}.closed`,
        `Account '${reference ?? itemCtx}' is marked closed. Isolated execution support arrives in Phase 2.`,
      );
    }
    if (reference !== null && initialBalance !== null && currency !== null) {
      accounts.push({ reference, initialBalance, currency, closed });
    }
  }
  return accounts;
}

function parseFaultRules(
  node: Node | undefined,
  issues: ScenarioValidationIssue[],
): ScenarioFaultRuleSpec[] {
  if (isNullishNode(node)) return [];
  if (!node || !isSeq(node)) {
    addError(issues, "INVALID_TYPE", "faultRules", "'faultRules' must be an array.");
    return [];
  }
  const rules: ScenarioFaultRuleSpec[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < node.items.length; i++) {
    const item = node.items[i] as Node;
    const ctx = `faultRules[${i}]`;
    if (!isMap(item)) {
      addError(issues, "INVALID_TYPE", ctx, `${ctx} must be an object.`);
      continue;
    }
    rejectUnknownFields(item, FAULT_FIELDS, ctx, issues);
    const id = requireText(item, "id", ctx, issues);
    if (id !== null) {
      if (seenIds.has(id)) {
        addError(issues, "DUPLICATE_ID", `${ctx}.id`, `Duplicate faultRule id '${id}'.`);
      } else {
        seenIds.add(id);
      }
    }
    const target = requireText(item, "target", ctx, issues);
    const stage = optionalText(item, "stage", ctx, issues);
    const typeRaw = requireText(item, "type", ctx, issues);
    let type: FaultType | null = null;
    if (typeRaw !== null) {
      const normalized = typeRaw.trim().toUpperCase() as FaultType;
      if (FAULT_TYPES.has(normalized)) {
        type = normalized;
      } else {
        addError(
          issues,
          "INVALID_FAULT_TYPE",
          `${ctx}.type`,
          `Invalid value '${typeRaw}' for ${ctx}.type (expected DELAY, TIMEOUT, or DUPLICATE_DELIVERY).`,
        );
      }
    }
    const behaviorRaw = optionalText(item, "behavior", ctx, issues);
    let behavior: FaultBehavior = "BEFORE_PROCESSING";
    if (behaviorRaw !== null) {
      const normalized = behaviorRaw.trim().toUpperCase() as FaultBehavior;
      if (FAULT_BEHAVIORS.has(normalized)) {
        behavior = normalized;
      } else {
        addError(
          issues,
          "INVALID_FAULT_BEHAVIOR",
          `${ctx}.behavior`,
          `Invalid value '${behaviorRaw}' for ${ctx}.behavior (expected BEFORE_PROCESSING or RESPONSE_LOST_AFTER_PROCESSING).`,
        );
      }
    }
    const delayMs = optionalInt32(item, "delayMs", ctx, issues);
    const probability = optionalDecimalString(item, "probability", ctx, issues) ?? "1";
    const geZero = compareDecimalStrings(probability, "0");
    const leOne = compareDecimalStrings(probability, "1");
    if (geZero === null || geZero < 0 || leOne === null || leOne > 0) {
      addError(
        issues,
        "INVALID_VALUE",
        `${ctx}.probability`,
        `Fault rule '${id ?? ctx}' probability must be between 0 and 1.`,
      );
    }
    const times = optionalInt32(item, "times", ctx, issues);
    if (times !== null && times <= 0) {
      addError(
        issues,
        "INVALID_VALUE",
        `${ctx}.times`,
        `Fault rule '${id ?? ctx}' times must be greater than 0.`,
      );
    }
    const seed = optionalInt64AsString(item, "seed", ctx, issues);
    if (type === "DELAY" && (delayMs === null || delayMs < 0)) {
      addError(
        issues,
        "INVALID_VALUE",
        `${ctx}.delayMs`,
        `Fault rule '${id ?? ctx}' with type DELAY requires non-negative delayMs.`,
      );
    }
    if (behavior === "RESPONSE_LOST_AFTER_PROCESSING" && type !== null && type !== "TIMEOUT") {
      addError(
        issues,
        "INVALID_FAULT_BEHAVIOR",
        `${ctx}.behavior`,
        `Fault rule '${id ?? ctx}' behavior RESPONSE_LOST_AFTER_PROCESSING is only valid for TIMEOUT.`,
      );
    }
    if (id !== null && target !== null && type !== null) {
      rules.push({
        id,
        target,
        stage,
        type,
        behavior,
        delayMs,
        probability,
        times,
        seed,
      });
    }
  }
  return rules;
}

function parseSteps(
  node: Node | undefined,
  issues: ScenarioValidationIssue[],
): { steps: ScenarioStepSpec[]; advanceNanos: Map<number, bigint | null> } {
  const advanceNanos = new Map<number, bigint | null>();
  if (!node || !isSeq(node) || node.items.length === 0) {
    addError(issues, "MISSING_FIELD", "steps", "'steps' must be a non-empty array.");
    return { steps: [], advanceNanos };
  }
  const steps: ScenarioStepSpec[] = [];
  const seenSteps = new Set<number>();
  for (let i = 0; i < node.items.length; i++) {
    const item = node.items[i] as Node;
    const ctx = `steps[${i}]`;
    if (!isMap(item)) {
      addError(issues, "INVALID_TYPE", ctx, `${ctx} must be an object.`);
      continue;
    }
    rejectUnknownFields(item, STEP_FIELDS, ctx, issues);
    const stepNum = requireInt32(item, "step", ctx, issues);
    if (stepNum !== null) {
      if (stepNum < 1) {
        addError(
          issues,
          "INVALID_VALUE",
          `${ctx}.step`,
          `Step number must be >= 1 (got ${stepNum}).`,
        );
      }
      if (seenSteps.has(stepNum)) {
        addError(
          issues,
          "DUPLICATE_STEP",
          `${ctx}.step`,
          `Duplicate step index ${stepNum}.`,
        );
      } else {
        seenSteps.add(stepNum);
      }
    }
    const actionRaw = requireText(item, "action", ctx, issues);
    let action: ScenarioStepAction | null = null;
    if (actionRaw !== null) {
      const normalized = actionRaw.trim().toUpperCase() as ScenarioStepAction;
      if (STEP_ACTIONS.has(normalized)) {
        action = normalized;
      } else {
        addError(
          issues,
          "INVALID_ACTION",
          `${ctx}.action`,
          `Invalid value '${actionRaw}' for ${ctx}.action (expected TRANSFER, RESOLVE, or ADVANCE_TIME).`,
        );
      }
    }
    const transactionId = optionalText(item, "transactionId", ctx, issues);
    const idempotencyKey = optionalText(item, "idempotencyKey", ctx, issues);
    if (idempotencyKey !== null && (idempotencyKey.length < 8 || idempotencyKey.length > 128)) {
      addError(
        issues,
        "INVALID_IDEMPOTENCY_KEY",
        `${ctx}.idempotencyKey`,
        `Step ${stepNum ?? i + 1} idempotencyKey must be between 8 and 128 characters.`,
      );
    }
    const targetStep = optionalInt32(item, "targetStep", ctx, issues);
    if (targetStep !== null && targetStep < 1) {
      addError(
        issues,
        "INVALID_VALUE",
        `${ctx}.targetStep`,
        `Step ${stepNum ?? i + 1} targetStep must be >= 1.`,
      );
    }

    let from: ScenarioAccountEndpoint | null = null;
    let to: ScenarioAccountEndpoint | null = null;
    let amount: string | null = null;
    let currency: string | null = null;
    const reference = optionalText(item, "reference", ctx, issues);
    const advanceByParsed = optionalDuration(item, "advanceBy", ctx, issues);
    const advanceToParsed = optionalInstant(item, "advanceTo", ctx, issues);

    const stepLabel = stepNum ?? i + 1;
    if (action === "TRANSFER") {
      from = parseAccountEndpoint(requireText(item, "from", ctx, issues), `${ctx}.from`, issues);
      to = parseAccountEndpoint(requireText(item, "to", ctx, issues), `${ctx}.to`, issues);
      amount = requireDecimalString(item, "amount", ctx, issues);
      if (amount !== null) {
        const cmpZero = compareDecimalStrings(amount, "0");
        if (cmpZero !== null && cmpZero <= 0) {
          addError(
            issues,
            "INVALID_VALUE",
            `${ctx}.amount`,
            `Step ${stepLabel} TRANSFER requires strictly positive 'amount'.`,
          );
        }
      }
      currency = requireText(item, "currency", ctx, issues);
      if (currency !== null && !CURRENCY_CODE_RE.test(currency)) {
        addError(
          issues,
          "INVALID_VALUE",
          `${ctx}.currency`,
          `Step ${stepLabel} TRANSFER requires 3-letter uppercase 'currency'.`,
        );
      }
      if (advanceByParsed || advanceToParsed) {
        addError(
          issues,
          "INVALID_ADVANCE_TIME",
          ctx,
          `Step ${stepLabel} TRANSFER must not specify 'advanceBy' or 'advanceTo'.`,
        );
      }
    } else if (action === "ADVANCE_TIME") {
      const hasBy = hasNonNullField(item, "advanceBy");
      const hasTo = hasNonNullField(item, "advanceTo");
      if (hasBy === hasTo) {
        addError(
          issues,
          "INVALID_ADVANCE_TIME",
          ctx,
          `Step ${stepLabel} ADVANCE_TIME requires exactly one of 'advanceBy' or 'advanceTo'.`,
        );
      }
      if (advanceByParsed && advanceByParsed.nanos <= 0n) {
        addError(
          issues,
          "INVALID_ADVANCE_TIME",
          `${ctx}.advanceBy`,
          `Step ${stepLabel} ADVANCE_TIME 'advanceBy' must be strictly positive.`,
        );
      }
      if (
        hasNonNullField(item, "from") ||
        hasNonNullField(item, "to") ||
        hasNonNullField(item, "amount") ||
        hasNonNullField(item, "currency") ||
        transactionId !== null ||
        idempotencyKey !== null ||
        targetStep !== null
      ) {
        addError(
          issues,
          "INVALID_ADVANCE_TIME",
          ctx,
          `Step ${stepLabel} ADVANCE_TIME must not specify transfer or resolve fields.`,
        );
      }
      if (stepNum !== null) {
        advanceNanos.set(
          stepNum,
          advanceByParsed ? advanceByParsed.nanos : advanceToParsed ? advanceToParsed.nanos : null,
        );
      }
    } else if (action === "RESOLVE" && (advanceByParsed || advanceToParsed)) {
      addError(
        issues,
        "INVALID_ADVANCE_TIME",
        ctx,
        `Step ${stepLabel} RESOLVE must not specify 'advanceBy' or 'advanceTo'.`,
      );
    }

    const expectedState = optionalText(item, "expectedState", ctx, issues);
    const expectedPendingAction = optionalText(item, "expectedPendingAction", ctx, issues);
    const expectedReasonCode = optionalText(item, "expectedReasonCode", ctx, issues);

    if (stepNum !== null && action !== null) {
      steps.push({
        step: stepNum,
        action,
        transactionId,
        idempotencyKey,
        targetStep,
        from,
        to,
        amount,
        currency,
        reference,
        expectedState,
        expectedPendingAction,
        expectedReasonCode,
        advanceBy: advanceByParsed?.raw ?? null,
        advanceTo: advanceToParsed?.raw ?? null,
      });
    }
  }
  return { steps, advanceNanos };
}

function parseAssertions(
  node: Node | undefined,
  issues: ScenarioValidationIssue[],
): ScenarioAssertionsSpec {
  const empty: ScenarioAssertionsSpec = { balances: [], trace: { mustIncludeEvents: [] } };
  if (isNullishNode(node)) return empty;
  if (!node || !isMap(node)) {
    addError(issues, "INVALID_TYPE", "assertions", "'assertions' must be an object.");
    return empty;
  }
  rejectUnknownFields(node, ASSERTIONS_FIELDS, "assertions", issues);

  const balances: ScenarioBalanceAssertion[] = [];
  const balancesNode = getField(node, "balances");
  if (!isNullishNode(balancesNode)) {
    if (!balancesNode || !isSeq(balancesNode)) {
      addError(
        issues,
        "INVALID_TYPE",
        "assertions.balances",
        "'assertions.balances' must be an array.",
      );
    } else {
      for (let i = 0; i < balancesNode.items.length; i++) {
        const item = balancesNode.items[i] as Node;
        const ctx = `assertions.balances[${i}]`;
        if (!isMap(item)) {
          addError(issues, "INVALID_TYPE", ctx, `${ctx} must be an object.`);
          continue;
        }
        rejectUnknownFields(item, BALANCE_ASSERTION_FIELDS, ctx, issues);
        const account = parseAccountEndpoint(
          requireText(item, "account", ctx, issues),
          `${ctx}.account`,
          issues,
        );
        const expectedBalance = requireDecimalString(item, "expectedBalance", ctx, issues);
        if (account !== null && expectedBalance !== null) {
          balances.push({ account, expectedBalance });
        }
      }
    }
  }

  const mustIncludeEvents: ScenarioTraceExpectation[] = [];
  const traceNode = getField(node, "trace");
  if (!isNullishNode(traceNode)) {
    if (!traceNode || !isMap(traceNode)) {
      addError(issues, "INVALID_TYPE", "assertions.trace", "'assertions.trace' must be an object.");
    } else {
      rejectUnknownFields(traceNode, TRACE_ASSERTIONS_FIELDS, "assertions.trace", issues);
      const eventsNode = getField(traceNode, "mustIncludeEvents");
      if (!isNullishNode(eventsNode)) {
        if (!eventsNode || !isSeq(eventsNode)) {
          addError(
            issues,
            "INVALID_TYPE",
            "assertions.trace.mustIncludeEvents",
            "'assertions.trace.mustIncludeEvents' must be an array.",
          );
        } else {
          for (let i = 0; i < eventsNode.items.length; i++) {
            const item = eventsNode.items[i] as Node;
            const ctx = `assertions.trace.mustIncludeEvents[${i}]`;
            if (!isMap(item)) {
              addError(issues, "INVALID_TYPE", ctx, `${ctx} must be an object.`);
              continue;
            }
            rejectUnknownFields(item, TRACE_EVENT_FIELDS, ctx, issues);
            const kind = requireText(item, "kind", ctx, issues);
            const stage = optionalText(item, "stage", ctx, issues);
            const target = optionalText(item, "target", ctx, issues);
            const faultId = optionalText(item, "faultId", ctx, issues);
            const fromState = optionalText(item, "fromState", ctx, issues);
            const toState = optionalText(item, "toState", ctx, issues);
            if (kind !== null) {
              mustIncludeEvents.push({ kind, stage, target, faultId, fromState, toState });
            }
          }
        }
      }
    }
  }

  return { balances, trace: { mustIncludeEvents } };
}

function validateReferences(
  startTimeNanos: bigint | null,
  participants: ScenarioParticipantSpec[],
  faultRules: ScenarioFaultRuleSpec[],
  steps: ScenarioStepSpec[],
  advanceNanos: Map<number, bigint | null>,
  assertions: ScenarioAssertionsSpec,
  issues: ScenarioValidationIssue[],
) {
  const accountsByParticipant = new Map<string, Set<string>>();
  for (const p of participants) {
    accountsByParticipant.set(
      p.id,
      new Set(p.accounts.map((account) => account.reference)),
    );
  }

  for (let i = 0; i < faultRules.length; i++) {
    const rule = faultRules[i];
    if (!accountsByParticipant.has(rule.target)) {
      addWarning(
        issues,
        "UNDECLARED_PARTICIPANT",
        `faultRules[${i}].target`,
        `Fault rule '${rule.id}' targets '${rule.target}', which is not listed in 'participants'.`,
      );
    }
  }

  let cursor = startTimeNanos ?? 0n;
  const ordered = [...steps].sort((a, b) => a.step - b.step);
  for (const step of ordered) {
    if (step.action === "RESOLVE" && step.transactionId === null && step.targetStep === null) {
      const hasPrecedingTransfer = ordered.some(
        (candidate) => candidate.step < step.step && candidate.action === "TRANSFER",
      );
      if (!hasPrecedingTransfer) {
        addError(
          issues,
          "INVALID_RESOLVE_TARGET",
          `steps[step=${step.step}]`,
          `Step ${step.step} RESOLVE without 'transactionId' requires a preceding TRANSFER or 'targetStep'.`,
        );
      }
    }

    if (step.action === "TRANSFER") {
      if (step.from) {
        const accounts = accountsByParticipant.get(step.from.institutionId);
        if (!accounts) {
          addError(
            issues,
            "UNDECLARED_PARTICIPANT",
            `steps[step=${step.step}].from`,
            `Step ${step.step} references undeclared 'from' participant '${step.from.institutionId}'.`,
          );
        } else if (!accounts.has(step.from.accountReference)) {
          addWarning(
            issues,
            "UNDECLARED_ACCOUNT",
            `steps[step=${step.step}].from`,
            `Step ${step.step} references account '${step.from.qualified}' which is not listed under participant '${step.from.institutionId}'.`,
          );
        }
      }
      if (step.to) {
        const accounts = accountsByParticipant.get(step.to.institutionId);
        if (!accounts) {
          addError(
            issues,
            "UNDECLARED_PARTICIPANT",
            `steps[step=${step.step}].to`,
            `Step ${step.step} references undeclared 'to' participant '${step.to.institutionId}'.`,
          );
        } else if (!accounts.has(step.to.accountReference)) {
          addWarning(
            issues,
            "UNDECLARED_ACCOUNT",
            `steps[step=${step.step}].to`,
            `Step ${step.step} references account '${step.to.qualified}' which is not listed under participant '${step.to.institutionId}'.`,
          );
        }
      }
    }

    if (step.action === "ADVANCE_TIME") {
      const value = advanceNanos.get(step.step) ?? null;
      if (value !== null) {
        if (step.advanceBy !== null && value > 0n) {
          cursor += value;
        } else if (step.advanceTo !== null) {
          if (value < cursor) {
            addError(
              issues,
              "INVALID_ADVANCE_TIME",
              `steps[step=${step.step}].advanceTo`,
              `Step ${step.step} ADVANCE_TIME target '${step.advanceTo}' precedes current virtual time.`,
            );
          } else {
            cursor = value;
          }
        }
      }
    }
  }

  for (let i = 0; i < assertions.balances.length; i++) {
    const bal = assertions.balances[i];
    const accounts = accountsByParticipant.get(bal.account.institutionId);
    if (!accounts) {
      addError(
        issues,
        "UNDECLARED_PARTICIPANT",
        `assertions.balances[${i}].account`,
        `Balance assertion references undeclared participant '${bal.account.institutionId}'.`,
      );
    } else if (!accounts.has(bal.account.accountReference)) {
      addWarning(
        issues,
        "UNDECLARED_ACCOUNT",
        `assertions.balances[${i}].account`,
        `Balance assertion references account '${bal.account.qualified}' which is not listed under participant '${bal.account.institutionId}'.`,
      );
    }
  }
}

export function parseScenario(
  rawContent: string,
  options: ParseScenarioOptions = {},
): ScenarioValidationResult {
  const format = detectScenarioFormat(rawContent, options.format);
  const issues: ScenarioValidationIssue[] = [];

  if (!rawContent || rawContent.trim().length === 0) {
    addError(issues, "EMPTY_INPUT", "scenario", `Scenario ${format.toUpperCase()} content is empty.`);
    return { valid: false, format, scenario: null, issues };
  }

  // Enforce strict JSON syntax before parsing via YAML AST for duplicate-key detection and raw scalar types.
  if (format === "json") {
    try {
      JSON.parse(rawContent);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      addError(issues, "INVALID_SYNTAX", "scenario", `Invalid JSON scenario syntax: ${detail}`);
      return { valid: false, format, scenario: null, issues };
    }
  }

  const doc = parseDocument(rawContent, {
    strict: true,
    uniqueKeys: true,
    intAsBigInt: true,
    schema: format === "json" ? "json" : "core",
  });

  if (doc.errors.length > 0) {
    for (const err of doc.errors) {
      const code =
        err.code === "DUPLICATE_KEY" ? "DUPLICATE_KEY" : "INVALID_SYNTAX";
      addError(
        issues,
        code,
        "scenario",
        `Invalid ${format.toUpperCase()} scenario syntax: ${err.message.split("\n")[0]}`,
      );
    }
    return { valid: false, format, scenario: null, issues };
  }

  const root = doc.contents;
  if (!root || !isMap(root)) {
    addError(issues, "INVALID_ROOT", "scenario", "Scenario root must be an object.");
    return { valid: false, format, scenario: null, issues };
  }

  rejectUnknownFields(root, ROOT_FIELDS, "scenario", issues);

  const version = requireText(root, "version", "scenario", issues);
  if (version !== null && version !== SUPPORTED_SCENARIO_VERSION) {
    addError(
      issues,
      "UNSUPPORTED_VERSION",
      "version",
      `Unsupported scenario version '${version}' (expected '${SUPPORTED_SCENARIO_VERSION}').`,
    );
  }
  const name = requireText(root, "name", "scenario", issues);
  const description = optionalText(root, "description", "scenario", issues);
  const network = requireText(root, "network", "scenario", issues);
  if (network !== null && options.activeNetworkId && network !== options.activeNetworkId) {
    addWarning(
      issues,
      "NETWORK_MISMATCH",
      "network",
      `Scenario targets network '${network}', while the active Cockpit network is '${options.activeNetworkId}'.`,
    );
  }
  const seed = requireInt64AsString(root, "seed", "scenario", issues);
  const startTimeParsed = optionalInstant(root, "startTime", "scenario", issues);

  const participants = parseParticipants(getField(root, "participants"), issues);
  const faultRules = parseFaultRules(getField(root, "faultRules"), issues);
  const { steps, advanceNanos } = parseSteps(getField(root, "steps"), issues);
  const assertions = parseAssertions(getField(root, "assertions"), issues);

  validateReferences(
    startTimeParsed?.nanos ?? null,
    participants,
    faultRules,
    steps,
    advanceNanos,
    assertions,
    issues,
  );

  const hasErrors = issues.some((issue) => issue.severity === "error");
  if (hasErrors || version === null || name === null || network === null || seed === null) {
    return { valid: false, format, scenario: null, issues };
  }

  return {
    valid: true,
    format,
    scenario: {
      version,
      name,
      description,
      network,
      seed,
      startTime: startTimeParsed?.raw ?? null,
      participants,
      faultRules,
      steps: [...steps].sort((a, b) => a.step - b.step),
      assertions,
    },
    issues,
  };
}
