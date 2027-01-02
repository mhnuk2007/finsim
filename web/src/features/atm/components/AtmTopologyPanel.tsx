import { useMemo } from "react";
import { TopologyCanvas } from "@/features/workbench/TopologyCanvas";
import {
  toAtmTopologyFaults,
  toAtmTopologyParticipants,
  toAtmTransferResponse,
} from "../atmTraceAdapter";
import type { AtmViewModel } from "../types";

interface AtmTopologyPanelProps {
  vm: AtmViewModel;
  networkId: string;
}

export function AtmTopologyPanel({ vm, networkId }: AtmTopologyPanelProps) {
  const participants = useMemo(() => toAtmTopologyParticipants(vm), [vm]);
  const faults = useMemo(() => toAtmTopologyFaults(vm), [vm]);
  const transfer = useMemo(
    () => (vm.timeline.length > 0 ? toAtmTransferResponse(vm, networkId) : null),
    [vm, networkId],
  );

  return (
    <section
      aria-labelledby="atm-topology-heading"
      className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3
            id="atm-topology-heading"
            className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
          >
            ATM Network Topology
          </h3>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Reuses <code>TopologyCanvas</code>: institutions advertising{" "}
            <code>CASH_DISPENSE</code> render with ATM terminal styling and an <code>ATM</code>{" "}
            badge.
          </p>
        </div>
      </div>

      <TopologyCanvas
        participants={participants}
        faults={faults}
        activeTransfer={transfer}
      />
    </section>
  );
}
