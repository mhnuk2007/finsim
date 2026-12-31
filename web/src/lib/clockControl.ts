import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import type { VirtualClockState } from "@/api/types";

/**
 * Keeps a `SIMULATION_CONTROL_DISABLED` answer in the clock it is about, and says whether `error` was one.
 * Clock requests that are on their way are dropped, so only one made after the denial can lift it.
 */
export async function keepControlDenial(
  queryClient: QueryClient,
  clockKey: QueryKey,
  error: unknown,
): Promise<boolean> {
  if (!(error instanceof ApiClientError) || error.code !== "SIMULATION_CONTROL_DISABLED") return false;
  await queryClient.cancelQueries({ queryKey: clockKey });
  queryClient.setQueryData<VirtualClockState>(
    clockKey,
    (clock) => clock && { ...clock, controlEnabled: false },
  );
  void queryClient.invalidateQueries({ queryKey: clockKey });
  return true;
}
