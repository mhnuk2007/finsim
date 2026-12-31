import { useEffect, useRef } from "react";
import type { TransferResponse } from "@/api/types";
import { StateBadge } from "@/components/shared/StateBadge";
import { describeLeg, explainUnknown, type TransferEvidence } from "@/features/traces/legEvidence";
import {
  EXPECTED_CHANGE,
  type LessonBalances,
  type LessonRun,
  RECIPIENT,
  SENDER,
  signedChange,
} from "@/features/workbench/lostReplyLesson";
import { formatMoney } from "@/lib/utils";

interface LostReplyLessonProps {
  run: LessonRun;
  /** The transfer the Workbench shows, which is the lesson's until another one is sent. */
  shown: TransferResponse | null;
  balances: LessonBalances;
  evidence: TransferEvidence;
  replayed: boolean;
  busy: boolean;
  onResolve: () => void;
  onReplay: () => void;
  onRestart: () => void;
  onClose: () => void;
}

const buttonClass =
  "rounded-lg border border-slate-300 px-3 py-1.5 font-semibold transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const primaryClass =
  "rounded-lg bg-signal-600 px-3 py-1.5 font-semibold text-white transition hover:bg-signal-700 disabled:opacity-50 dark:bg-signal-500 dark:text-slate-950 dark:hover:bg-signal-400";

/** The lesson after its payment: what the banks did, apart from what FinSim has been told. */
export function LostReplyLesson({
  run,
  shown,
  balances,
  evidence,
  replayed,
  busy,
  onResolve,
  onReplay,
  onRestart,
  onClose,
}: LostReplyLessonProps) {
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => sectionRef.current?.focus(), []);

  const transfer =
    shown?.transactionId === run.transfer.transactionId ? shown : run.transfer;
  const isShown = transfer === shown;
  const accounts = [
    { role: "Sender", account: SENDER },
    { role: "Recipient", account: RECIPIENT },
  ].map((row) => ({
    ...row,
    before: run.before[row.account],
    now: balances[row.account],
    change: signedChange(run.before[row.account], balances[row.account]),
  }));
  const isExpected = accounts.every(({ account, change }) => change === EXPECTED_CHANGE[account]);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label="Lesson: a lost reply"
      className="space-y-3 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-slate-900 dark:text-slate-100">Lesson: a lost reply</h3>
        <StateBadge state={transfer.state} />
      </div>

      <table className="w-full tabular-nums">
        <caption className="pb-1 text-left font-semibold">What the banks did, in USD</caption>
        <thead>
          <tr className="text-left text-slate-600 dark:text-slate-400">
            <th scope="col" className="font-medium">Account</th>
            <th scope="col" className="pl-2 text-right font-medium">Before</th>
            <th scope="col" className="pl-2 text-right font-medium">Change</th>
            <th scope="col" className="pl-2 text-right font-medium">Now</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map(({ role, account, before, change, now }) => (
            <tr key={account}>
              <th scope="row" className="py-0.5 pr-2 text-left font-normal">
                {role} <span className="block whitespace-nowrap font-mono sm:inline">{account}</span>
              </th>
              <td className="pl-2 text-right">{formatMoney(before, "").trim()}</td>
              <td className="pl-2 text-right font-semibold">{change}</td>
              <td className="pl-2 text-right">{formatMoney(now, "").trim()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {isShown && (
        <dl className="space-y-0.5">
          <dt className="font-semibold">What FinSim has confirmed</dt>
          <dd>Debit: {describeLeg(evidence.debit, run.transfer.from.institutionId)}.</dd>
          <dd>Credit: {describeLeg(evidence.credit, run.transfer.to.institutionId)}.</dd>
        </dl>
      )}

      <p role="status">{outcome(transfer, evidence, isExpected, replayed)}</p>
      {!isShown && (
        <p>
          The Workbench shows another payment now. The balances above include it. Restart the lesson
          to see it alone.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {isShown && transfer.state === "UNKNOWN" && (
          <button type="button" disabled={busy} onClick={onResolve} className={primaryClass}>
            Resolve the lesson's payment
          </button>
        )}
        {isShown && transfer.state === "COMPLETED" && !replayed && (
          <button type="button" disabled={busy} onClick={onReplay} className={primaryClass}>
            Send the same request again
          </button>
        )}
        <button type="button" disabled={busy} onClick={onRestart} className={buttonClass}>
          Restart in a fresh Demo
        </button>
        <button type="button" onClick={onClose} className={buttonClass}>
          Close lesson
        </button>
      </div>
    </section>
  );
}

function outcome(
  transfer: TransferResponse,
  evidence: TransferEvidence,
  isExpected: boolean,
  replayed: boolean,
): string {
  const expected = `Expected: ${EXPECTED_CHANGE[SENDER]} for the sender and ${EXPECTED_CHANGE[RECIPIENT]} for the recipient.`;
  if (transfer.state === "UNKNOWN") {
    const { summary, detail } = explainUnknown(transfer, evidence);
    return `${summary} FinSim must not guess, so the payment is UNKNOWN. ${detail}`;
  }
  if (transfer.state !== "COMPLETED") {
    const reason = transfer.reasonCode ? ` (${transfer.reasonCode})` : "";
    return `This run did not go as the lesson describes: the payment ended ${transfer.state}${reason}. ${expected} Restart in a fresh Demo to see the lesson.`;
  }
  if (!isExpected) return `${expected} The actual change differs. The table shows it.`;
  return replayed
    ? `${expected} Actual: the same. FinSim answered the second request with the first payment, so the recipient was credited once.`
    : `${expected} Actual: the same. The recipient was credited once.`;
}
