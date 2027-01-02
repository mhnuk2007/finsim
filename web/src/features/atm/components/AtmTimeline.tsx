import { AlertTriangle, CheckCircle2, Clock, Info } from "lucide-react";
import type { AtmViewModel } from "../types";
import { cn } from "@/lib/utils";

interface AtmTimelineProps {
  vm: AtmViewModel;
}

export function AtmTimeline({ vm }: AtmTimelineProps) {
  return (
    <section
      aria-labelledby="atm-timeline-heading"
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id="atm-timeline-heading"
          className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
        >
          Withdrawal Timeline
        </h3>
        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
          {vm.timeline.length} stage{vm.timeline.length === 1 ? "" : "s"}
        </span>
      </div>

      {vm.timeline.length === 0 ? (
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Select <strong>Start Withdrawal</strong>, <strong>Play</strong>, or{" "}
          <strong>Step Forward</strong> to inspect each stage.
        </p>
      ) : (
        <ol className="space-y-2">
          {vm.timeline.map((event) => (
            <li
              key={event.id}
              className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
            >
              <span className="mt-0.5 shrink-0" aria-hidden="true">
                {event.status === "success" && (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                )}
                {event.status === "failure" && (
                  <AlertTriangle className="h-4 w-4 text-rose-700 dark:text-rose-400" />
                )}
                {event.status === "warning" && (
                  <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                )}
                {(event.status === "info" || event.status === "pending") && (
                  <Info className="h-4 w-4 text-sky-700 dark:text-sky-400" />
                )}
              </span>

              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                      {event.label}
                    </span>
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium",
                        event.localOnly
                          ? "border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300"
                          : "border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400",
                      )}
                    >
                      {event.localOnly ? "LOCAL UI" : "PERSISTED"}
                    </span>
                  </div>
                  {event.amount && (
                    <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                      {event.amount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">{event.detail}</p>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  <span>{event.participant}</span>
                  {event.timestamp ? (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {event.timestamp}
                    </span>
                  ) : (
                    <span>UI preview only</span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
