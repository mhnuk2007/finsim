import { useIsMutating } from "@tanstack/react-query";
import type { ConnectionMode } from "@/api/types";

/** Where a Resolve runs. `scopeEpoch` counts the changes that keep the others, such as a reset. */
export interface ResolveScope {
  mode: ConnectionMode;
  apiBaseUrl: string;
  networkId: string;
  scopeEpoch: number;
}

/** The key of the mutations that resolve a transfer, in the Workbench and in Traces. Their variables have its `id`. */
export function resolveMutationKey({ mode, apiBaseUrl, networkId, scopeEpoch }: ResolveScope) {
  return ["resolve-transfer", mode, apiBaseUrl, networkId, scopeEpoch];
}

/** Whether a Resolve of this transfer runs in this scope, whichever view started it. */
export function useResolving(scope: ResolveScope, transactionId: string | undefined): boolean {
  return (
    useIsMutating({
      mutationKey: resolveMutationKey(scope),
      predicate: ({ state }) => (state.variables as { id: string } | undefined)?.id === transactionId,
    }) > 0
  );
}
