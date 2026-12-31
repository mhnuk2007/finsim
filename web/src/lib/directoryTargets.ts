import type { QueryClient } from "@tanstack/react-query";
import type { Capability, Institution, Network, NetworkDirectory } from "@/api/types";

/**
 * Returns cached query data only when the query's current state is `success`.
 * Prevents acting on stale cached data after a failed refetch or while pending.
 */
export function getAuthoritativeQueryData<T>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
): T | undefined {
  const state = queryClient.getQueryState<T>(queryKey);
  if (!state || state.status !== "success") {
    return undefined;
  }
  return state.data;
}

export function isActiveParticipant(
  participant: Pick<Institution, "status"> | { status?: string },
): boolean {
  return participant.status === "ACTIVE";
}

export function hasCapability(
  participant: Pick<Institution, "capabilities"> | { capabilities?: readonly string[] },
  capability: Capability | string,
): boolean {
  return (
    Array.isArray(participant.capabilities) &&
    (participant.capabilities as readonly string[]).includes(capability)
  );
}

export interface EligiblePaymentParticipants {
  active: Institution[];
  debit: Institution[];
  credit: Institution[];
}

export function getEligiblePaymentParticipants(
  directory: Pick<NetworkDirectory, "participants"> | undefined,
): EligiblePaymentParticipants {
  const active = (directory?.participants ?? []).filter(isActiveParticipant);
  return {
    active,
    debit: active.filter((p) => hasCapability(p, "ACCOUNT_DEBIT")),
    credit: active.filter((p) => hasCapability(p, "ACCOUNT_CREDIT")),
  };
}

/** The participants of a directory with those members of its network that it lacks and `isWanted` takes. */
export function withAbsentMembers(
  participants: Institution[],
  network: Pick<Network, "memberIds"> | undefined,
  institutions: Institution[] | undefined,
  isWanted: (member: Institution) => boolean = () => true,
): Institution[] {
  if (!network || !institutions) return participants;
  const memberIds = new Set(network.memberIds);
  for (const { id } of participants) memberIds.delete(id);
  const absent = institutions.filter((i) => memberIds.has(i.id) && isWanted(i));
  if (absent.length === 0) return participants;
  // In the order of the institutions, so that no bank changes its place when one is suspended.
  const place = new Map(institutions.map(({ id }, index) => [id, index]));
  const placeOf = ({ id }: Institution) => place.get(id) ?? institutions.length;
  return [...participants, ...absent].sort((a, b) => placeOf(a) - placeOf(b));
}

/** The participants of a directory with the suspended members of its network, which it leaves out. */
export const withSuspendedMembers = (
  participants: Institution[],
  network: Pick<Network, "memberIds"> | undefined,
  institutions: Institution[] | undefined,
) => withAbsentMembers(participants, network, institutions, (member) => !isActiveParticipant(member));

/** What a payment form offers: active members first, then suspended ones, whose payments FinSim refuses. */
export function getPaymentOptions(
  members: Institution[],
): Pick<EligiblePaymentParticipants, "debit" | "credit"> {
  const ordered = [
    ...members.filter(isActiveParticipant),
    ...members.filter((member) => !isActiveParticipant(member)),
  ];
  return {
    debit: ordered.filter((p) => hasCapability(p, "ACCOUNT_DEBIT")),
    credit: ordered.filter((p) => hasCapability(p, "ACCOUNT_CREDIT")),
  };
}

export function resolveSelectedId(
  preferredId: string,
  options: readonly Pick<Institution, "id">[],
  excludeId?: string,
): string {
  if (preferredId && options.some((opt) => opt.id === preferredId)) {
    return preferredId;
  }
  if (excludeId) {
    const distinct = options.find((opt) => opt.id !== excludeId);
    if (distinct) return distinct.id;
  }
  return options[0]?.id ?? "";
}

export function canDispatchTransferTargets(
  directory: Pick<NetworkDirectory, "participants"> | undefined,
  fromInstitutionId: string,
  toInstitutionId: string,
): boolean {
  if (!directory || !fromInstitutionId || !toInstitutionId) {
    return false;
  }
  const { debit, credit } = getEligiblePaymentParticipants(directory);
  return (
    debit.some((p) => p.id === fromInstitutionId) &&
    credit.some((p) => p.id === toInstitutionId)
  );
}
