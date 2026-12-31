import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useFinSimApi } from "@/api/FinSimApiContext";
import type { SimulationStatus, TransferResponse } from "@/api/types";

/** An open view finds a reset or a restore of another client after this time at most. */
const RUN_CHECK_MS = 5_000;

/** The active run, or why nobody can say which one it is. */
export type SimulationRun =
  | { id: string; bootId?: string }
  | {
      id?: undefined;
      unconfirmed: string;
      /** Whether the server itself says that it takes no new work now. */
      isBlocked?: boolean;
      canReset?: boolean;
    };

function readRun(status: SimulationStatus | undefined, isError: boolean): SimulationRun {
  if (isError) return { unconfirmed: "The Live API does not say which run is active." };
  if (!status) return { unconfirmed: "Checking which run is active." };
  if (status.lifecycleStatus === "FAILED_RESTORE") {
    return {
      unconfirmed: "A restore failed. The simulation needs a reset.",
      isBlocked: true,
      canReset: !status.draining,
    };
  }
  if (status.lifecycleStatus !== "ACTIVE" || status.draining) {
    // A change that broke off can leave the status at RESTORE_PENDING. A reset ends that too.
    return {
      unconfirmed: "The simulation is changing. Wait until its run is active.",
      isBlocked: true,
      canReset: !status.draining,
    };
  }
  return { id: status.activeRunId, bootId: status.bootId };
}

/** Whether a payment belongs to a run that is known not to be the active one. */
export function isOfAnotherRun(run: SimulationRun | undefined, payment: TransferResponse | null) {
  return Boolean(run?.id && payment?.simulationRunId && payment.simulationRunId !== run.id);
}

/**
 * Follows the active run of a Live simulation, which any client can reset or restore. `onChange` gets the last
 * run read from this server and the new one, also when no answer came in between. Undefined in Demo Mode.
 */
export function useSimulationRun(
  payment: TransferResponse | null,
  onChange: (before: string, now: string) => void,
): SimulationRun | undefined {
  const { api, mode, apiBaseUrl } = useFinSimApi();
  const isLive = mode === "live";
  const { data, isError, refetch } = useQuery({
    queryKey: ["simulation-status", mode, apiBaseUrl],
    queryFn: () => api.getSimulationStatus(),
    enabled: isLive,
    refetchInterval: RUN_CHECK_MS,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    // Offline, a check has to fail; one that waits for the connection would leave the last answer standing.
    networkMode: "always",
  });
  const run = isLive ? readRun(data, isError) : undefined;

  const activeRunId = data?.activeRunId;
  const known = useRef<{ apiBaseUrl: string; runId: string } | null>(null);
  useLayoutEffect(() => {
    if (!isLive) known.current = null;
    if (!isLive || !activeRunId) return;
    const before = known.current;
    known.current = { apiBaseUrl, runId: activeRunId };
    if (before?.apiBaseUrl === apiBaseUrl && before.runId !== activeRunId) {
      onChange(before.runId, activeRunId);
    }
  }, [isLive, apiBaseUrl, activeRunId]);

  // A payment can be the first to show a new run.
  const isUnexpected = isOfAnotherRun(run, payment);
  useEffect(() => {
    if (isUnexpected) void refetch();
  }, [isUnexpected, payment?.transactionId]);

  return run;
}
