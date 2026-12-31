import { describe, expect, it } from "vitest";
import type { Capability, Institution, InstitutionStatus } from "@/api/types";
import { getPaymentOptions, withAbsentMembers, withSuspendedMembers } from "./directoryTargets";

const bank = (
  id: string,
  status: InstitutionStatus = "ACTIVE",
  capabilities: Capability[] = ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT"],
) => ({ id, status, capabilities }) as Institution;
const ids = (institutions: Institution[]) => institutions.map(({ id }) => id);

const institutions = [bank("bank-a", "SUSPENDED"), bank("bank-b"), bank("bank-c", "SUSPENDED"), bank("bank-d")];
const directory = [bank("bank-b")];
const network = { memberIds: ["bank-d", "bank-b", "bank-a"] };

describe("members that the directory lacks", () => {
  it("adds the suspended members of the network in the order of the institutions", () => {
    expect(ids(withSuspendedMembers(directory, network, institutions))).toEqual(["bank-a", "bank-b"]);
  });

  it("adds every member when asked for all", () => {
    expect(ids(withAbsentMembers(directory, network, institutions))).toEqual(["bank-a", "bank-b", "bank-d"]);
  });

  it("is the directory alone while the networks or the institutions are not read", () => {
    expect(withSuspendedMembers(directory, undefined, institutions)).toBe(directory);
    expect(withSuspendedMembers(directory, network, undefined)).toBe(directory);
  });
});

it("offers suspended members after the active ones, each for the leg it can take", () => {
  const { debit, credit } = getPaymentOptions([
    bank("bank-a", "SUSPENDED"),
    bank("bank-b"),
    bank("bank-c", "ACTIVE", ["ACCOUNT_CREDIT"]),
    bank("atm-1", "ACTIVE", ["CASH_DISPENSE"]),
  ]);
  expect(ids(debit)).toEqual(["bank-b", "bank-a"]);
  expect(ids(credit)).toEqual(["bank-b", "bank-c", "bank-a"]);
});
