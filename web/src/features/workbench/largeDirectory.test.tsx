// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConnectionMode, FaultRuleDto, Institution } from "@/api/types";
import { renderWithProviders } from "@/test/renderWithProviders";
import { findBanks } from "./BankSearch";
import { WorkbenchView } from "./WorkbenchView";

const { api, drawn } = vi.hoisted(() => ({
  api: {
    getNetworkDirectory: vi.fn(),
    listNetworks: vi.fn(),
    listInstitutions: vi.fn(),
    listFaults: vi.fn(),
    addFault: vi.fn(),
  },
  drawn: { boxes: 0 },
}));

vi.mock("@/api/client", () => ({
  createFinSimApi: () => api,
  getStoredOperatorToken: () => null,
}));

// Each box has this icon once, so its renders are the renders of the boxes.
vi.mock("lucide-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lucide-react")>()),
  Building2: () => {
    drawn.boxes += 1;
    return null;
  },
}));

const bank = (number: number): Institution => {
  const id = `bank-${String(number).padStart(3, "0")}`;
  return {
    id,
    name: `Synthetic Bank ${number}`,
    type: "BANK",
    baseUrl: `http://${id}:9001`,
    capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
    status: "ACTIVE",
    provenance: "SYNTHETIC",
  };
};

let faults: FaultRuleDto[];

const quickFaults = () => screen.queryAllByLabelText(/TIMEOUT for bank-\d+$/);

async function renderBanks(count: number, mode: ConnectionMode = "live") {
  const banks = Array.from({ length: count }, (_, index) => bank(index + 1));
  api.getNetworkDirectory.mockResolvedValue({
    networkId: "sandbox",
    name: "Sandbox",
    currencies: ["USD"],
    participants: banks,
  });
  const view = renderWithProviders(
    <WorkbenchView
      mode={mode}
      networkId="sandbox"
      activeTransfer={null}
      onTransferCreated={vi.fn()}
    />,
  );
  await waitFor(() => expect(quickFaults()).toHaveLength(count));
  await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
  drawn.boxes = 0;
  return { banks, ...view };
}

beforeEach(() => {
  faults = [];
  Element.prototype.scrollIntoView = vi.fn();
  api.listNetworks.mockResolvedValue([]);
  api.listInstitutions.mockResolvedValue([]);
  api.listFaults.mockImplementation(async () => [...faults]);
  api.addFault.mockImplementation(async (rule: FaultRuleDto) => {
    faults.push({ ...rule, faultId: `fault-${faults.length}` });
    return faults[faults.length - 1];
  });
});

afterEach(() => cleanup());

it.each(["live", "demo"] as const)("draws no bank again while the form is edited (%s)", async (mode) => {
  const user = userEvent.setup();
  await renderBanks(25, mode);

  await user.type(screen.getByLabelText("Reference"), "abc");
  await user.selectOptions(screen.getByLabelText("To Institution"), "bank-025");

  expect(screen.getByLabelText("Reference")).toHaveValue("DEMO-001abc");
  expect(drawn.boxes).toBe(0);
});

it("draws only the bank whose fault rules changed", async () => {
  // The style sheet that lets the pointer reach the button is not loaded here.
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await renderBanks(25);

  await user.click(screen.getByLabelText("+ Inject TIMEOUT for bank-013"));
  await screen.findByLabelText("Clear TIMEOUT for bank-013");

  expect(drawn.boxes).toBe(1);
});

it("draws no bank again when the directory is read again without a change", async () => {
  const { banks, queryClient } = await renderBanks(25);

  api.getNetworkDirectory.mockResolvedValue({
    networkId: "sandbox",
    name: "Sandbox",
    currencies: ["USD"],
    participants: banks.map((entry) => ({ ...entry })),
  });
  await queryClient.invalidateQueries({ queryKey: ["directory"] });

  expect(drawn.boxes).toBe(0);
});

it("has no search while all banks are in view", async () => {
  await renderBanks(10);
  expect(screen.queryByRole("search")).not.toBeInTheDocument();
});

it("finds a bank by ID or name with the keyboard", async () => {
  const user = userEvent.setup();
  await renderBanks(30);
  const search = screen.getByRole("searchbox", { name: "Find a bank" });
  const status = screen.getByRole("search").querySelector('[role="status"]');
  expect(status).toBeEmptyDOMElement();

  await user.type(search, "nowhere{Enter}");
  expect(status).toHaveTextContent("No bank matches.");
  expect(search).toHaveFocus();

  await user.clear(search);
  await user.type(search, "BANK-01");
  expect(status).toHaveTextContent("10 banks match, the first 5 are listed.");

  await user.clear(search);
  await user.type(search, "synthetic bank 27{Enter}");
  expect(status).toHaveTextContent("1 bank matches.");
  expect(screen.getByLabelText("bank-027, Synthetic Bank 27")).toHaveFocus();
  expect(drawn.boxes).toBe(0);
});

it("puts an exact ID before the banks that only contain it", () => {
  const banks = ["bank-10", "bank-1", "bank-11"].map((id) => ({ ...bank(1), id }));
  expect(findBanks(banks, " Bank-1 ").map(({ id }) => id)).toEqual(["bank-1", "bank-10", "bank-11"]);
});
