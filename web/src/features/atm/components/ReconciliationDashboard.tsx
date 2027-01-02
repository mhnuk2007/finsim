import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import type { AtmViewModel } from "../types";
import { cn } from "@/lib/utils";

interface ReconciliationDashboardProps {
  vm: AtmViewModel;
}

export function ReconciliationDashboard({ vm }: ReconciliationDashboardProps) {
  const rec = vm.reconciliation;
  return (
    <section
      aria-labelledby="atm-reconciliation-heading"
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3
            id="atm-reconciliation-heading"
            className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
          >
            Three-Way Reconciliation
          </h3>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            {vm.sourceInstitution} ({vm.sourceAccount}) ↔ FinSim Orchestrator ↔ {vm.terminalId}
          </p>
        </div>

        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
            rec.conservationValid === true
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
              : rec.conservationValid === false
                ? "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300"
                : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
          )}
        >
          {rec.conservationValid === true ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Valid
            </>
          ) : rec.conservationValid === false ? (
            <>
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Invalid
            </>
          ) : (
            <>
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Pending
            </>
          )}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Event</th>
              <th className="py-1.5 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono dark:divide-slate-800">
            <tr>
              <td className="py-1.5 pr-3 font-sans text-slate-700 dark:text-slate-300">
                Initial customer debit
              </td>
              <td className="py-1.5 text-right text-slate-900 dark:text-slate-100">
                {rec.initialDebitDisplay}
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 font-sans text-slate-700 dark:text-slate-300">
                Physically dispensed cash
              </td>
              <td className="py-1.5 text-right text-slate-900 dark:text-slate-100">
                {rec.dispensedDisplay}
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 font-sans text-slate-700 dark:text-slate-300">
                Unfulfilled amount
              </td>
              <td className="py-1.5 text-right text-slate-900 dark:text-slate-100">
                {rec.unfulfilledDisplay}
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 font-sans text-slate-700 dark:text-slate-300">
                Compensating credit (<code>reversalOf = null</code>)
              </td>
              <td className="py-1.5 text-right text-slate-900 dark:text-slate-100">
                {rec.compensatingCreditDisplay}
              </td>
            </tr>
            <tr className="bg-slate-50 font-semibold dark:bg-slate-950">
              <td className="py-2 pr-3 font-sans text-slate-900 dark:text-slate-100">
                Final customer impact
              </td>
              <td className="py-2 text-right text-slate-900 dark:text-slate-100">
                {rec.finalCustomerImpactDisplay}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <dl className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-950 sm:grid-cols-2">
        <div>
          <dt className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Conservation check
          </dt>
          <dd className="mt-0.5 text-slate-900 dark:text-slate-100">{rec.conservationEquation}</dd>
        </div>
        <div>
          <dt className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Adjustment transaction ID
          </dt>
          <dd className="mt-0.5 break-all text-slate-900 dark:text-slate-100">
            {rec.adjustmentTransactionId}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Compensation idempotency key (attempts: {vm.compensationAttemptCount})
          </dt>
          <dd className="mt-0.5 break-all text-slate-900 dark:text-slate-100">
            {rec.adjustmentIdempotencyKey}
          </dd>
        </div>
      </dl>
    </section>
  );
}
