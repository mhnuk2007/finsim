import { AlertTriangle, Info, RefreshCw, ShieldAlert } from "lucide-react";
import type { AtmViewModel } from "../types";

interface UnknownGateProps {
  vm: AtmViewModel;
  onResolve: () => void;
}

export function UnknownGate({ vm, onResolve }: UnknownGateProps) {
  if (vm.needsManualReview) {
    return (
      <section
        role="alert"
        aria-label="Manual review required"
        className="space-y-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-950 dark:text-rose-100"
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700 dark:text-rose-300" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="font-semibold">
              Manual review required — Resolve disabled
              {vm.reasonCode ? ` (${vm.reasonCode})` : ""}
            </h3>
            <p className="leading-relaxed">
              {vm.manualReviewReason ??
                "Automatic resolution cannot safely continue without risking a duplicate adjustment or cash loss."}
            </p>
            <p className="font-mono text-[11px] opacity-90">
              state: {vm.state} · pendingAction: {vm.pendingAction} · needsManualReview: true
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (vm.state === "UNKNOWN" && vm.canResolve) {
    return (
      <section
        role="region"
        aria-label="Physical outcome unverified"
        className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950 dark:text-amber-100"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h3 className="font-semibold">
                {vm.pendingAction === "COMPENSATE_UNFULFILLED"
                  ? "Compensating credit unverified"
                  : "Physical outcome unverified"}
              </h3>
              <p className="leading-relaxed">
                {vm.pendingAction === "COMPENSATE_UNFULFILLED"
                  ? `The compensating credit timed out. Resolve queries ${vm.reconciliation.adjustmentTransactionId}?leg=CREDIT and retries with the exact same idempotency key if absent.`
                  : "The ATM may have dispensed cash, but confirmation has not been received. Automatic compensation is blocked until authoritative physical status is established."}
              </p>
              <p className="font-mono text-[11px] opacity-90">
                state: {vm.state} · pendingAction: {vm.pendingAction}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onResolve}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-800 focus:outline-none focus:ring-2 focus:ring-amber-500 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Resolve
          </button>
        </div>
      </section>
    );
  }

  if (vm.authoritativeNotFoundNote) {
    return (
      <section
        role="note"
        aria-label="Authoritative 404 explanation"
        className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-950 dark:text-sky-100"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden="true" />
        <p>
          <strong>Authoritative 404 LEG_NOT_FOUND:</strong> An authoritative{" "}
          <code>404</code> from the ATM means no dispense was ever recorded; this is different from
          a timeout. FinSim never re-sends a physical dispense and compensates the full debit.
        </p>
      </section>
    );
  }

  return null;
}
