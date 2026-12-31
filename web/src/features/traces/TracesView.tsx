import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Search, RefreshCw } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { getStoredOperatorToken } from "@/api/client";
import { useFinSimApi } from "@/api/FinSimApiContext";
import { formatMutationError, isOperatorGuardError } from "@/api/readOnlyGuard";
import type { ConnectionMode, TransferResponse } from "@/api/types";
import type { SimulationRun } from "@/api/useSimulationRun";
import {
  MutationAlert,
  mutationError,
  type MutationError,
} from "@/components/shared/MutationAlert";
import { StateBadge } from "@/components/shared/StateBadge";
import { useToast } from "@/components/shared/Toast";
import { TraceWaterfall } from "@/features/traces/TraceWaterfall";
import { PAGE_SIZE, useTransferHistory } from "@/features/traces/useTransferHistory";
import { type ResolveScope, resolveMutationKey, useResolving } from "@/features/traces/useResolving";
import { useTransferTrace } from "@/features/traces/useTransferTrace";
import { cn, formatMoney } from "@/lib/utils";
import { mutationNetworkMode } from "@/lib/mutationNetworkMode";
import { resolveOutcome } from "@/lib/resolveOutcome";

interface TracesViewProps {
  mode: ConnectionMode;
  networkId: string;
  selected: TransferResponse | null;
  onSelect: (tx: TransferResponse) => void;
  onUpdate: (tx: TransferResponse) => void;
  /** Takes the result of a Resolve that ended after this view was left. */
  onLeftResolve?: (tx: TransferResponse) => void;
  /** Takes the failure of one. */
  onLeftResolveError?: (transactionId: string, error: unknown) => void;
  scopeEpoch?: number;
  /** The active run of a Live simulation. */
  run?: SimulationRun;

  onOpenLiveAuth?: () => void;
}

const historyButtonClass =
  "inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800";

export function TracesView({
  mode: propMode,
  networkId,
  selected,
  onSelect,
  onUpdate,
  onLeftResolve,
  onLeftResolveError,
  scopeEpoch = 0,
  run,

  onOpenLiveAuth,
}: TracesViewProps) {
  const { api, mode, apiBaseUrl } = useFinSimApi(propMode);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [lookupId, setLookupId] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [resolveErrorState, setResolveErrorState] = useState<MutationError | null>(null);

  const { query: historyQuery, transfers: history, offset, setOffset, restart, shifted } = useTransferHistory(mode, networkId, scopeEpoch);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const selectionRequest = useRef(0);
  const detailRefreshVersion = useRef(0);
  const resolveScope = useRef<ResolveScope | null>(null);
  useLayoutEffect(() => {
    resolveScope.current = { mode, apiBaseUrl, networkId, scopeEpoch };
    return () => {
      resolveScope.current = null;
      selectionRequest.current += 1;
    };
  }, [mode, apiBaseUrl, networkId, scopeEpoch]);
  const selectedId = selected?.transactionId;
  const activeTransferId = useRef(selectedId);
  const [detailStale, setDetailStale] = useState(false);
  useLayoutEffect(() => {
    activeTransferId.current = selectedId;
    detailRefreshVersion.current += 1;
    setResolveErrorState(null);
    setDetailStale(false);
  }, [selectedId, mode, apiBaseUrl, networkId]);
  // A Resolve started in the Workbench can replace the transfer while a refresh of it runs.
  useLayoutEffect(() => {
    detailRefreshVersion.current += 1;
  }, [selected]);
  const selectTransfer = async (id: string) => {
    const request = ++selectionRequest.current;
    setLookupError(null);
    try {
      const transfer = await api.getTransfer(id);
      if (request === selectionRequest.current) onSelect(transfer);
    } catch (err) {
      if (request === selectionRequest.current) {
        setLookupError(err instanceof Error ? err.message : "Transfer not found");
      }
    }
  };

  const traceQuery = useTransferTrace(mode, selected);

  // Refresh the selected transfer (and its trace) along with the history list.
  // The result is applied only if the same transfer is still selected in the same scope,
  // and no newer refresh, successful resolve, or selection change has superseded it.
  const refreshSelection = async () => {
    const id = selected?.transactionId;
    const scope = resolveScope.current;
    if (!id || !scope) return;
    const request = selectionRequest.current;
    const version = ++detailRefreshVersion.current;
    const isCurrent = () =>
      request === selectionRequest.current &&
      version === detailRefreshVersion.current &&
      resolveScope.current === scope &&
      activeTransferId.current === id;
    try {
      const transfer = await api.getTransfer(id);
      if (!isCurrent()) return;
      setDetailStale(false);
      onUpdate(transfer);
      void traceQuery.refetch();
    } catch {
      if (isCurrent()) setDetailStale(true);
    }
  };

  const shownScope = { mode, apiBaseUrl, networkId, scopeEpoch };
  const resolving = useResolving(shownScope, selectedId);
  const resolveMutation = useMutation({
    mutationKey: resolveMutationKey(shownScope),
    networkMode: mutationNetworkMode(mode),
    onMutate: () => ({ onLeftResolve, onLeftResolveError }),
    mutationFn: ({ id }: { id: string; scope: ResolveScope }) => api.resolveTransfer(id),
    onSuccess: (tx, { id, scope }, context) => {
      if (resolveScope.current === scope && activeTransferId.current === id && tx.transactionId === id) {
        detailRefreshVersion.current += 1;
        setResolveErrorState(null);
        onUpdate(tx);
        showToast(...resolveOutcome(tx));
      } else {
        context?.onLeftResolve?.(tx);
      }
      queryClient.invalidateQueries({ queryKey: ["transfers"] });
      queryClient.invalidateQueries({ queryKey: ["trace", scope.mode, scope.apiBaseUrl, id] });
    },
    onError: (err, { id, scope }, context) => {
      if (resolveScope.current !== scope || activeTransferId.current !== id) {
        context?.onLeftResolveError?.(id, err);
        return;
      }
      const isAuthGuard = isOperatorGuardError(err);
      const msg = formatMutationError(
        err,
        "Resolve failed",
        Boolean(getStoredOperatorToken()),
      );
      setResolveErrorState(mutationError(msg, isAuthGuard));
      showToast(msg, isAuthGuard ? "warning" : "error", { announced: false });
    },
  });

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const id = lookupId.trim();
    if (id) void selectTransfer(id);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Transfers & Lookup
          </h2>
          <button
            ref={refreshButton}
            type="button"
            onClick={() => {
              void historyQuery.refetch();
              void refreshSelection();
            }}
            disabled={historyQuery.isFetching}
            aria-label="Refresh transfers"
            className={historyButtonClass}
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>

        <form onSubmit={handleLookup} className="flex gap-2">
          <input
            id="trace-lookup-id"
            name="transactionId"
            aria-label="Lookup transactionId"
            placeholder="Lookup transactionId..."
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="submit"
            aria-label="Search transfer"
            className="inline-flex items-center gap-1 rounded-lg bg-signal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-signal-700 dark:bg-signal-500 dark:text-slate-950 dark:hover:bg-signal-400"
          >
            <Search className="h-3.5 w-3.5" />
          </button>
        </form>

        {lookupError && (
          <p className="font-mono text-xs text-rose-700 dark:text-rose-500">{lookupError}</p>
        )}

        <div role="status">
          {shifted && (
            <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <p>
                The list changed while you were paging. A transfer can be repeated or missing between
                these pages.
              </p>
              <button
                type="button"
                onClick={() => {
                  restart();
                  refreshButton.current?.focus();
                }}
                className={historyButtonClass}
              >
                Start again from the newest
              </button>
            </div>
          )}
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {historyQuery.isLoading ? (
            <p role="status" className="py-6 text-center text-xs text-slate-600 dark:text-slate-400">
              Loading transfers…
            </p>
          ) : historyQuery.isError ? (
            <div className="flex items-center justify-between gap-2 py-3 text-xs text-slate-600 dark:text-slate-400">
              <p role="alert">Could not load transfers.</p>
              <button
                type="button"
                onClick={() => historyQuery.refetch()}
                disabled={historyQuery.isFetching}
                className={historyButtonClass}
              >
                Retry
              </button>
            </div>
          ) : history.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-600 dark:text-slate-400">
              {offset > 0
                ? "No transfers on this page."
                : "No transfers recorded yet. Execute one in Workbench or look up a transactionId above."}
            </p>
          ) : (
            history.map((tx) => (
              <button
                key={tx.transactionId}
                type="button"
                onClick={() => selectTransfer(tx.transactionId)}
                className={cn(
                  "flex w-full flex-col gap-1 py-2.5 px-2 text-left transition rounded-lg",
                  selected?.transactionId === tx.transactionId
                    ? "bg-signal-500/10"
                    : "hover:bg-slate-50 dark:hover:bg-slate-800/50",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold">
                    {tx.transactionId}
                  </span>
                  <StateBadge state={tx.state} />
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  <span>
                    {tx.from.institutionId} → {tx.to.institutionId}
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(tx.money.amount, tx.money.currency)}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            className={historyButtonClass}
          >
            Previous
          </button>
          <span>{historyQuery.data?.total ?? 0} transfers</span>
          <button
            type="button"
            disabled={!historyQuery.data || offset + PAGE_SIZE >= historyQuery.data.total}
            onClick={() => setOffset(offset + PAGE_SIZE)}
            className={historyButtonClass}
          >
            Next
          </button>
        </div>
      </div>

      <div className="space-y-3 lg:col-span-2">
        {resolveErrorState && (
          <MutationAlert
            key={resolveErrorState.id}
            message={resolveErrorState.message}
            isAuthGuard={resolveErrorState.isAuthGuard}
            mode={mode}
            onOpenLiveAuth={onOpenLiveAuth}
          />
        )}
        {selected ? (
          <>
            {detailStale && (
              <div
                role="status"
                className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 font-mono text-xs text-amber-800 dark:text-amber-300"
              >
                Could not refresh {selected.transactionId}. The details below may be out of date.
              </div>
            )}
            <TraceWaterfall
              mode={mode}
              transfer={selected}
              traceQuery={traceQuery}
              onResolve={(id) => {
                const scope = resolveScope.current;
                if (scope) resolveMutation.mutate({ id, scope });
              }}
              resolving={resolving}
              run={run}
            />
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
            Select a transfer to inspect its execution trace waterfall.
          </div>
        )}
      </div>
    </div>
  );
}
