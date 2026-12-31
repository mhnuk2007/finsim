// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/renderWithProviders";
import { NetworkView } from "./NetworkView";

const { api } = vi.hoisted(() => ({
  api: {
    listNetworks: vi.fn(),
    listInstitutions: vi.fn(),
    getNetworkDirectory: vi.fn(),
    registerInstitution: vi.fn(),
    addNetworkMember: vi.fn(),
    createNetwork: vi.fn(),
    updateInstitutionStatus: vi.fn(),
    removeNetworkMember: vi.fn(),
  },
}));

vi.mock("@/api/client", () => ({
  createFinSimApi: () => api,
  getStoredOperatorToken: () => null,
}));

const institution = (id: string, status = "ACTIVE") => ({
  id,
  name: `Name of ${id}`,
  type: "BANK",
  baseUrl: `http://${id}:9000`,
  capabilities: ["ACCOUNT_DEBIT"],
  status,
});

type Definition = { id: string; name: string; currencies: string[] };

const network = (id: string, name: string, currencies: string[], memberIds: string[] = []) => ({
  id,
  name,
  scheme: { id: "instant" },
  currencies,
  memberIds,
});

/** What the registry holds; the directory shows its active members only. */
let registry: {
  institutions: ReturnType<typeof institution>[];
  memberIds: string[];
  created: ReturnType<typeof network>[];
};

beforeEach(() => {
  vi.resetAllMocks();
  registry = {
    institutions: [institution("bank-a"), institution("bank-b")],
    memberIds: ["bank-a"],
    created: [],
  };
  api.listNetworks.mockImplementation(async () => [
    network("sandbox", "Sandbox", ["USD"], [...registry.memberIds]),
    ...registry.created,
  ]);
  api.listInstitutions.mockImplementation(async () => [...registry.institutions]);
  api.getNetworkDirectory.mockImplementation(async () => ({
    participants: registry.institutions.filter(
      (i) => registry.memberIds.includes(i.id) && i.status === "ACTIVE",
    ),
  }));
  api.registerInstitution.mockImplementation(async ({ id }: { id: string }) => {
    const created = institution(id);
    registry.institutions.push(created);
    return created;
  });
  api.addNetworkMember.mockImplementation(async (_networkId: string, id: string) => {
    registry.memberIds.push(id);
  });
  api.createNetwork.mockImplementation(async ({ id, name, currencies }: Definition) => {
    const created = network(id, name, currencies);
    registry.created.push(created);
    return created;
  });
  api.updateInstitutionStatus.mockImplementation(async (id: string, status: string) => {
    registry.institutions = registry.institutions.map((i) => (i.id === id ? { ...i, status } : i));
  });
  api.removeNetworkMember.mockImplementation(async (_networkId: string, id: string) => {
    registry.memberIds = registry.memberIds.filter((memberId) => memberId !== id);
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => cleanup());

const register = () => screen.getByRole("button", { name: "Register Institution" });
const join = () => screen.getByRole("button", { name: "Join sandbox" });
const picker = () => screen.getByLabelText<HTMLSelectElement>("Add registered participant:");
const offered = () => [...picker().options].map((option) => option.value);

async function open() {
  renderWithProviders(<NetworkView mode="live" networkId="sandbox" />);
  await waitFor(() => expect(join()).toBeEnabled());
  return userEvent.setup();
}

describe("NetworkView", () => {
  it("marks a capability that only the API has a use for", async () => {
    registry.institutions[0].capabilities = ["CASH_DISPENSE", "STATUS_QUERY"];
    await open();

    expect(screen.getByText("CASH_DISPENSE · API only")).toBeInTheDocument();
    expect(screen.getByText("STATUS_QUERY", { selector: "span" })).toBeInTheDocument();
  });

  it("confirms a registration whose join fails, and retries the join alone", async () => {
    const user = await open();
    api.addNetworkMember.mockRejectedValueOnce(new Error("Join unavailable"));

    await user.click(register());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "bank-c is registered. Joining sandbox failed: Join unavailable",
    );
    await waitFor(() => expect(picker()).toHaveValue("bank-c"));

    await waitFor(() => expect(join()).toBeEnabled());
    await user.click(join());
    await waitFor(() => expect(offered()).toEqual(["bank-b"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.registerInstitution).toHaveBeenCalledOnce();
    expect(api.addNetworkMember.mock.calls).toEqual([
      ["sandbox", "bank-c"],
      ["sandbox", "bank-c"],
    ]);
  });

  it.each([
    ["after a registration", register, "bank-c", ["bank-b"]],
    ["on its own", join, "bank-b", []],
  ])("counts a join %s as done when only its reply was lost", async (_when, button, id, left) => {
    const user = await open();
    api.addNetworkMember.mockImplementationOnce(async () => {
      registry.memberIds.push(id);
      throw new TypeError("Failed to fetch");
    });

    await user.click(button());
    expect(await screen.findByText(id, { selector: "span" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByLabelText("Add registered participant:") ? offered() : []).toEqual(left),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.addNetworkMember).toHaveBeenCalledOnce();
  });

  it.each([
    ["after a registration", register],
    ["on its own", join],
  ])("keeps a join %s that fails after a switch out of the other network", async (_when, button) => {
    let select!: (networkId: string) => void;
    function Switching() {
      const [networkId, setNetworkId] = useState("sandbox");
      select = setNetworkId;
      return <NetworkView mode="live" networkId={networkId} />;
    }
    const { queryClient } = renderWithProviders(<Switching />);
    const members = () => 
      queryClient.getQueryCache().findAll({ queryKey: ["directory"] }).find((q) => q.queryKey.includes("sandbox"));
    await waitFor(() => expect(join()).toBeEnabled());
    let fail!: (reason: Error) => void;
    api.addNetworkMember.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await userEvent.setup().click(button());
    await waitFor(() => expect(api.addNetworkMember).toHaveBeenCalledOnce());

    act(() => select("other"));
    await screen.findByRole("button", { name: "Join other" });
    expect(members()?.state.isInvalidated).toBe(false);
    await act(async () => fail(new Error("Join unavailable")));

    // The network where the join began is read again, and a toast says what failed.
    await waitFor(() => expect(members()?.state.isInvalidated).toBe(true));
    expect(screen.getByText(/Join unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(picker()).toHaveValue("bank-b");
  });

  it("offers no join while the members can't be read", async () => {
    const user = await open();
    const readNetworks = api.listNetworks.getMockImplementation()!;
    api.addNetworkMember.mockImplementationOnce(async () => {
      registry.memberIds.push("bank-c");
      throw new TypeError("Failed to fetch");
    });
    api.listNetworks.mockRejectedValue(new TypeError("Failed to fetch"));

    await user.click(register());
    expect(await screen.findByRole("alert")).toHaveTextContent("bank-c may have joined");
    const readAgain = await screen.findByRole("button", { name: "Read members again" });
    expect(screen.queryByRole("button", { name: "Join sandbox" })).not.toBeInTheDocument();

    api.listNetworks.mockImplementation(readNetworks);
    await user.click(readAgain);
    await waitFor(() => expect(join()).toBeEnabled());
    expect(offered()).toEqual(["bank-b"]);
    expect(api.addNetworkMember).toHaveBeenCalledOnce();
  });

  it("doesn't offer a join to a suspended member, which the directory leaves out", async () => {
    registry.institutions.push(institution("bank-s", "SUSPENDED"));
    registry.memberIds.push("bank-s");
    await open();

    expect(offered()).toEqual(["bank-b"]);
  });

  it("keeps the way to a token open when the join is refused after a registration", async () => {
    const user = await open();
    api.addNetworkMember.mockRejectedValueOnce(
      Object.assign(new Error("Unauthorized"), { status: 401, code: "HTTP_401" }),
    );

    await user.click(register());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /bank-c is registered\. Joining sandbox failed: Read-Only Mode \(401 HTTP_401\)/,
    );
  });
});

describe("changes of the networks and their members (#212)", () => {
  const suspend = () => screen.getByRole("button", { name: "Suspend bank-a" });
  const reactivate = () => screen.findByRole("button", { name: "Reactivate bank-a" });
  const remove = () => screen.getByRole("button", { name: "Remove bank-a from sandbox" });
  const row = () => screen.queryByText("bank-a", { selector: "span" });
  const onSelectNetwork = vi.fn();

  async function openForChanges() {
    const view = renderWithProviders(
      <NetworkView mode="live" networkId="sandbox" onSelectNetwork={onSelectNetwork} />,
    );
    await waitFor(() => expect(suspend()).toBeInTheDocument());
    return { user: userEvent.setup(), ...view };
  }

  async function create(user: ReturnType<typeof userEvent.setup>) {
    const type = async (label: string, text: string) => {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), text);
    };
    await type("Network ID", "custom-net");
    await type("Network Name", "Custom");
    await type("Currencies", "usd, EUR");
    await user.click(screen.getByRole("button", { name: "Create Network" }));
  }

  it("creates a network, lists it before it is selected, and empties the form", async () => {
    const { user, queryClient } = await openForChanges();
    const listed: unknown[] = [];
    onSelectNetwork.mockImplementation(() =>
      listed.push(...queryClient.getQueryData<Definition[]>(["networks", "live", ""])!.map((n) => n.id)),
    );

    await create(user);
    await waitFor(() => expect(onSelectNetwork.mock.calls).toEqual([["custom-net"]]));
    expect(api.createNetwork.mock.calls).toEqual([
      [{ id: "custom-net", name: "Custom", currencies: ["USD", "EUR"] }],
    ]);
    expect(listed).toEqual(["sandbox", "custom-net"]);
    expect(screen.getByLabelText("Network ID")).toHaveValue("");
    expect(screen.getByLabelText("Network Name")).toHaveValue("");
  });

  it("suspends a member, keeps it in the list, and activates it again", async () => {
    const { user } = await openForChanges();

    await user.click(suspend());
    expect(await reactivate()).toBeInTheDocument();
    expect(row()).toBeInTheDocument();
    expect(screen.getByText("SUSPENDED")).toBeInTheDocument();
    expect(offered()).toEqual(["bank-b"]);

    await user.click(await reactivate());
    await waitFor(() => expect(suspend()).toBeInTheDocument());
    expect(screen.queryByText("SUSPENDED")).not.toBeInTheDocument();
    expect(api.updateInstitutionStatus.mock.calls).toEqual([
      ["bank-a", "SUSPENDED"],
      ["bank-a", "ACTIVE"],
    ]);
  });

  it.each(["directory", "institutions"])(
    "keeps the focus on the button of a member while the %s are still to be read",
    async (late) => {
      const { user } = await openForChanges();
      const read = late === "directory" ? api.getNetworkDirectory : api.listInstitutions;
      const answer = read.getMockImplementation()!;
      let finish!: () => void;
      const held = new Promise<void>((resolve) => (finish = resolve));

      for (const [click, status] of [
        [suspend, "SUSPENDED"],
        [() => screen.getByRole("button", { name: "Reactivate bank-a" }), "ACTIVE"],
      ] as const) {
        read.mockImplementation(() => held.then(() => answer()));
        const button = click();
        await user.click(button);
        await screen.findByText(status === "ACTIVE" ? /is active again/ : /is suspended/);
        expect(button).toHaveFocus();

        await act(async () => finish());
        await waitFor(() => expect(row()?.parentElement).toHaveTextContent(status));
        expect(button).toHaveFocus();
      }
    },
  );

  it("removes a member after a confirmation and moves the focus to the directory", async () => {
    const { user } = await openForChanges();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await user.click(remove());
    expect(api.removeNetworkMember).not.toHaveBeenCalled();
    expect(row()).toBeInTheDocument();

    await user.click(remove());
    await waitFor(() => expect(row()).not.toBeInTheDocument());
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(api.removeNetworkMember.mock.calls).toEqual([["sandbox", "bank-a"]]);
    expect(screen.getByRole("heading", { name: /Network Directory/ })).toHaveFocus();
    expect(offered()).toEqual(["bank-a", "bank-b"]);
  });

  type User = ReturnType<typeof userEvent.setup>;
  const changes: [string, keyof typeof api, (user: User) => Promise<void>, () => boolean, string][] = [
    ["a new network", "createNetwork", create, () => registry.created.length > 0, "may have been created"],
    [
      "a new status",
      "updateInstitutionStatus",
      (user) => user.click(suspend()),
      () => registry.institutions[0].status === "SUSPENDED",
      "bank-a may be SUSPENDED",
    ],
    [
      "a removal",
      "removeNetworkMember",
      (user) => user.click(remove()),
      () => !registry.memberIds.includes("bank-a"),
      "may have been removed",
    ],
  ];

  it.each(changes)("says how %s was refused, and leaves all as it was", async (_what, name, change, isMade) => {
    const { user } = await openForChanges();
    api[name].mockRejectedValueOnce(
      Object.assign(new Error("Not this one"), { status: 409, code: "CONFLICT" }),
    );
    await change(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not this one");

    api[name].mockRejectedValueOnce(
      Object.assign(new Error("Unauthorized"), { status: 401, code: "HTTP_401" }),
    );
    await change(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Read-Only Mode"));
    expect(isMade()).toBe(false);
    expect(row()).toBeInTheDocument();
    expect(onSelectNetwork).not.toHaveBeenCalled();
  });

  it.each(changes)("counts %s as done when only its reply was lost", async (_what, name, change, isMade) => {
    const { user } = await openForChanges();
    const make = api[name].getMockImplementation()!;
    api[name].mockImplementationOnce(async (...args: unknown[]) => {
      await make(...args);
      throw new TypeError("Failed to fetch");
    });

    await change(user);
    await waitFor(() => expect(isMade()).toBe(true));
    if (name === "createNetwork") {
      await waitFor(() => expect(onSelectNetwork.mock.calls).toEqual([["custom-net"]]));
    } else {
      await screen.findByText(/bank-a is suspended|Removed bank-a/);
    }
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api[name]).toHaveBeenCalledOnce();
  });

  it.each(changes)("says that %s may be made when it can't be read either", async (_what, name, change, _isMade, doubt) => {
    const { user } = await openForChanges();
    for (const call of [api[name], api.listNetworks, api.listInstitutions]) {
      call.mockRejectedValue(new TypeError("Failed to fetch"));
    }

    await change(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(doubt);
  });

  it("doesn't take another network under the same ID for the new one", async () => {
    const { user } = await openForChanges();
    registry.created.push(network("custom-net", "Someone else's", ["USD"]));
    api.createNetwork.mockRejectedValueOnce(
      Object.assign(new Error("Already there"), { status: 409, code: "NETWORK_ALREADY_EXISTS" }),
    );

    await create(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("Already there");
    expect(onSelectNetwork).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Network ID")).toHaveValue("custom-net");
  });
});
