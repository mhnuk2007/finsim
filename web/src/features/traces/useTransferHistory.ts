import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useFinSimApi } from "@/api/FinSimApiContext";
import type { ConnectionMode } from "@/api/types";

export const PAGE_SIZE = 25;

/** The ends of a page when it was last read: the transfer just before it, and its own last one. */
interface PageEnds {
  before?: string;
  last?: string;
}

/**
 * The transfers of a network, page by page from the newest. The API pages by offset, so a transfer that is
 * added or removed above a page moves the rows of that page. Each page after the first is therefore read with
 * the transfer before it, which has to be the last one of the page before.
 */
export function useTransferHistory(mode: ConnectionMode, networkId: string, scopeEpoch: number) {
  const { api, apiBaseUrl } = useFinSimApi(mode);
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [visited, setVisited] = useState<Record<number, PageEnds>>({});
  useEffect(() => {
    setOffset(0);
    setVisited({});
  }, [mode, apiBaseUrl, networkId, scopeEpoch]);

  const overlap = offset > 0 ? 1 : 0;
  const query = useQuery({
    queryKey: ["transfers", mode, apiBaseUrl, networkId, offset],
    queryFn: () => api.listTransfers({ networkId, limit: PAGE_SIZE + overlap, offset: offset - overlap }),
  });
  const rows = query.data?.items;

  useEffect(() => {
    if (!rows) return;
    const ends = { before: overlap ? rows[0]?.transactionId : undefined, last: rows.at(-1)?.transactionId };
    // The first page starts a new walk.
    setVisited((pages) => (overlap ? { ...pages, [offset]: ends } : { 0: ends }));
  }, [rows, offset, overlap]);

  const restart = () => {
    void queryClient.invalidateQueries({
      queryKey: ["transfers", mode, apiBaseUrl, networkId],
      refetchType: "none",
    });
    setOffset(0);
  };

  return {
    query,
    offset,
    setOffset,
    restart,
    transfers: rows?.slice(overlap) ?? [],
    /** Whether two neighbouring pages of this walk no longer fit together. */
    shifted: Object.entries(visited).some(([at, { before }]) => {
      const previous = visited[Number(at) - PAGE_SIZE];
      return previous !== undefined && previous.last !== before;
    }),
  };
}
