import { AlertTriangle, Banknote, CheckCircle2, Clock } from "lucide-react";
import type { AtmViewModel } from "../types";
import { cn } from "@/lib/utils";

interface AtmDispenserProps {
  vm: AtmViewModel;
  reducedMotion: boolean;
}

export function AtmDispenser({ vm, reducedMotion }: AtmDispenserProps) {
  const dispensedText = vm.reconciliation.dispensedDisplay;
  return (
    <section
      aria-labelledby="atm-dispenser-heading"
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3
            id="atm-dispenser-heading"
            className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
          >
            Cash Dispenser ({vm.terminalId})
          </h3>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Animation follows the deterministic state machine and never alters outcomes.
          </p>
        </div>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold",
            vm.hardwareState === "DISPENSED"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
              : vm.hardwareState === "PARTIALLY_DISPENSED" ||
                  vm.hardwareState === "DIAGNOSTICS_PENDING"
                ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : vm.hardwareState === "NOT_DISPENSED" || vm.hardwareState === "UNKNOWN_STORE"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300"
                  : "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
          )}
        >
          {vm.hardwareState === "DISPENSED" && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
          {(vm.hardwareState === "PARTIALLY_DISPENSED" ||
            vm.hardwareState === "DIAGNOSTICS_PENDING" ||
            vm.hardwareState === "NOT_DISPENSED" ||
            vm.hardwareState === "UNKNOWN_STORE") && (
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          )}
          {vm.hardwareState === "DISPENSING" && <Clock className="h-3 w-3" aria-hidden="true" />}
          {vm.hardwareState}
        </span>
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
          <span>Physical slot output</span>
          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
            {dispensedText}
          </span>
        </div>

        <div
          data-reduced-motion={reducedMotion ? "true" : "false"}
          className="mt-3 flex min-h-[3.5rem] flex-wrap items-center gap-2 rounded-md border-2 border-dashed border-slate-300 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900"
        >
          {vm.dispensedNotes.length > 0 ? (
            vm.dispensedNotes.map((note) => (
              <span
                key={note.id}
                className={cn(
                  "inline-flex items-center gap-1 rounded border border-emerald-600/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-900 dark:text-emerald-200",
                  !reducedMotion && "transition-all duration-300 motion-reduce:transition-none",
                )}
              >
                <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                {note.denomination}
              </span>
            ))
          ) : vm.hardwareState === "DISPENSING" ? (
            <span
              className={cn(
                "text-xs font-medium text-sky-800 dark:text-sky-300",
                !reducedMotion && "animate-pulse motion-reduce:animate-none",
              )}
            >
              Preparing banknotes for physical dispense…
            </span>
          ) : vm.hardwareState === "DIAGNOSTICS_PENDING" || vm.hardwareState === "UNKNOWN_STORE" ? (
            <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
              Physical output unverified — never assume zero cash left the slot.
            </span>
          ) : vm.hardwareState === "NOT_DISPENSED" ? (
            <span className="text-xs font-medium text-rose-800 dark:text-rose-300">
              Verified zero notes dispensed.
            </span>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              No banknotes dispensed yet.
            </span>
          )}
        </div>

        {vm.jammed && (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Mechanical jam recorded
              {vm.reasonCode ? ` (${vm.reasonCode})` : ""}. Undispensed notes remain in the
              cassettes.
            </span>
          </p>
        )}
      </div>
    </section>
  );
}
