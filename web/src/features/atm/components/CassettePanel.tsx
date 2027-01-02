import { AlertTriangle, Layers } from "lucide-react";
import type { AtmViewModel } from "../types";

interface CassettePanelProps {
  vm: AtmViewModel;
}

export function CassettePanel({ vm }: CassettePanelProps) {
  return (
    <section
      aria-labelledby="atm-cassette-heading"
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <h3
            id="atm-cassette-heading"
            className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
          >
            Cassette Inventory
          </h3>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
          Remaining: {vm.totalCassetteValue}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Denomination</th>
              <th className="py-1.5 pr-3 text-right font-medium">Initial</th>
              <th className="py-1.5 pr-3 text-right font-medium">Dispensed</th>
              <th className="py-1.5 pr-3 text-right font-medium">Remaining</th>
              <th className="py-1.5 text-right font-medium">Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {vm.cassettes.map((row) => (
              <tr key={row.denomination}>
                <td className="py-1.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                  {row.denomination}
                </td>
                <td className="py-1.5 pr-3 text-right text-slate-600 dark:text-slate-400">
                  {row.initialCount}
                </td>
                <td className="py-1.5 pr-3 text-right font-semibold text-emerald-800 dark:text-emerald-300">
                  {row.dispensedCount}
                </td>
                <td className="py-1.5 pr-3 text-right text-slate-900 dark:text-slate-100">
                  {row.remainingCount}
                </td>
                <td className="py-1.5 text-right text-slate-700 dark:text-slate-300">
                  {row.remainingValue}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {vm.ignoredDuplicateCount > 0 && (
        <p
          role="status"
          className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] font-medium text-sky-900 dark:text-sky-200"
        >
          Ignored duplicate confirmation ({vm.ignoredDuplicateCount}): cassette inventory was
          decremented only once.
        </p>
      )}

      {vm.depleted && (
        <p className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-900 dark:text-rose-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Cassette stock depleted (ATM_CASSETTE_DEPLETED).
        </p>
      )}

      <p className="text-[11px] text-slate-600 dark:text-slate-400">
        Physical inventory is owned solely by the ATM terminal and stays independent of the issuing
        bank&apos;s ledger.
      </p>
    </section>
  );
}
