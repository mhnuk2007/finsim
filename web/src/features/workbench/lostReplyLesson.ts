import type { TransferResponse } from "@/api/types";
import { LOST_ACK, PRESET_FROM, PRESET_TO } from "@/features/workbench/presets";

const accountKey = (at: typeof PRESET_FROM) => `${at.institutionId}:${at.accountReference}`;

export const SENDER = accountKey(PRESET_FROM);
export const RECIPIENT = accountKey(PRESET_TO);

/** The balances of both accounts right before the lesson's payment, by account. */
export type LessonBalances = Record<string, string>;

export interface LessonRun {
  before: LessonBalances;
  transfer: TransferResponse;
}

const SCALE = 8;

function scaled(amount: string): bigint {
  const [, sign, whole, fraction = ""] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount) ?? [];
  if (whole === undefined || fraction.length > SCALE) throw new Error(`Not an amount: ${amount}`);
  const value = BigInt(whole + fraction.padEnd(SCALE, "0"));
  return sign ? -value : value;
}

/** What an account gained or lost, with its sign: `+50.00`, `-50.00` or `0.00`. */
export function signedChange(before: string, after: string): string {
  const change = scaled(after) - scaled(before);
  const digits = (change < 0n ? -change : change).toString().padStart(SCALE + 1, "0");
  const fraction = digits.slice(-SCALE).replace(/0{1,6}$/, "");
  return `${change > 0n ? "+" : change < 0n ? "-" : ""}${digits.slice(0, -SCALE)}.${fraction}`;
}

/** The change of each account once the payment has arrived exactly once. */
export const EXPECTED_CHANGE: LessonBalances = {
  [SENDER]: `-${LOST_ACK.amount}`,
  [RECIPIENT]: `+${LOST_ACK.amount}`,
};
