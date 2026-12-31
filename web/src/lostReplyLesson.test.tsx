// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { LOST_ACK, PRESET_FROM, PRESET_TO } from "@/features/workbench/presets";
import { signedChange } from "@/features/workbench/lostReplyLesson";
import { demoEngine, listDemoTransfers, resetDemoEngine } from "@/mocks/demoEngine";
import example from "../../site/src/lib/payment-example.json?raw";

const LINK = "/?tab=workbench&mode=demo&network=sandbox&lesson=lost-reply";

function open(link: string) {
  window.history.replaceState(null, "", link);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const preview = () => screen.findByRole("region", { name: /Preview: Lost Ack/ });
const lesson = () => screen.findByRole("region", { name: "Lesson: a lost reply" });
const row = async (account: RegExp) =>
  within(within(await lesson()).getByRole("row", { name: account }))
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

async function run(user: ReturnType<typeof userEvent.setup>) {
  const button = within(await preview()).getByRole("button", { name: "Run Preset" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  const panel = await lesson();
  // The buttons wait until the preset has taken its rule back.
  await waitFor(() =>
    expect(within(panel).getByRole("button", { name: "Restart in a fresh Demo" })).toBeEnabled(),
  );
  return panel;
}

beforeEach(() => {
  resetDemoEngine();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("the lesson about a lost reply (#314)", () => {
  it("only shows the rule and the payment until Run is chosen", async () => {
    open(LINK);
    expect(await preview()).toHaveTextContent("Sends USD 50.00 from bank-a:ACC-1 to bank-b:ACC-2");
    expect(listDemoTransfers()).toHaveLength(0);
    expect(await demoEngine.listFaults()).toHaveLength(0);
  });

  it("leads from the lost reply over Resolve to a replay with one credit", async () => {
    const user = open(LINK);
    const panel = await run(user);

    expect(await row(/Sender/)).toEqual(["1,000.00", "-50.00", "950.00"]);
    expect(await row(/Recipient/)).toEqual(["500.00", "+50.00", "550.00"]);
    expect(await within(panel).findByText("Debit: Confirmed by bank-a.")).toBeVisible();
    expect(within(panel).getByText("Credit: Not known: no usable answer from bank-b.")).toBeVisible();
    expect(within(panel).getByRole("status")).toHaveTextContent(
      "Sender debited. Recipient confirmation missing. FinSim must not guess, so the payment is UNKNOWN.",
    );

    await user.click(within(panel).getByRole("button", { name: "Resolve the lesson's payment" }));
    await waitFor(() =>
      expect(within(panel).getByRole("status")).toHaveTextContent("Actual: the same. The recipient was credited once."),
    );
    expect(await within(panel).findByText("Credit: Confirmed by bank-b.")).toBeVisible();

    await user.click(within(panel).getByRole("button", { name: "Send the same request again" }));
    await waitFor(() =>
      expect(within(panel).getByRole("status")).toHaveTextContent("answered the second request with the first payment"),
    );
    expect(await row(/Recipient/)).toEqual(["500.00", "+50.00", "550.00"]);
    expect(listDemoTransfers()).toHaveLength(1);
  });

  it("starts again in a fresh Demo", async () => {
    const user = open(LINK);
    const panel = await run(user);
    await user.click(within(panel).getByRole("button", { name: "Restart in a fresh Demo" }));
    await preview();
    expect(listDemoTransfers()).toHaveLength(0);
    await run(user);
    expect(await row(/Sender/)).toEqual(["1,000.00", "-50.00", "950.00"]);
  });

  it("says that a refused payment is not what the lesson describes", async () => {
    await demoEngine.createTransfer("sandbox", "emptied-0001", {
      from: PRESET_FROM,
      to: PRESET_TO,
      money: { amount: "980.00", currency: "USD" },
      reference: "EMPTIED",
    });
    const user = open(LINK);
    const panel = await run(user);
    expect(within(panel).getByRole("status")).toHaveTextContent("did not go as the lesson describes: the payment ended REJECTED (AM04)");
    expect(await row(/Sender/)).toEqual(["20.00", "0.00", "20.00"]);
    expect(within(panel).queryByRole("button", { name: /Resolve/ })).toBeNull();
  });

  it("claims nothing about the credit when the debit is what got no answer", async () => {
    const send = demoEngine.createTransfer.bind(demoEngine);
    vi.spyOn(demoEngine, "createTransfer").mockImplementation((...args) => {
      demoEngine.addFault({
        target: PRESET_FROM.institutionId,
        type: "TIMEOUT",
        stage: "DEBIT",
        behavior: "BEFORE_PROCESSING",
        times: 1,
      });
      return send(...args);
    });
    const user = open(LINK);
    const panel = await run(user);
    expect(await within(panel).findByText("Debit: Not known: no usable answer from bank-a.")).toBeVisible();
    const status = within(panel).getByRole("status");
    expect(status).toHaveTextContent("Check whether the sender was debited. FinSim must not guess, so the payment is UNKNOWN.");
    expect(status).toHaveTextContent("The credit was not sent.");
  });

  it("goes with Cancel, and the address no longer asks for it", async () => {
    const user = open(LINK);
    await preview();
    await waitFor(() => expect(screen.getByRole("button", { name: LOST_ACK.label })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: /Preview/ })).toBeNull();
    expect(screen.getByRole("button", { name: LOST_ACK.label })).toHaveFocus();
    expect(window.location.search).not.toContain("lesson");
    expect(listDemoTransfers()).toHaveLength(0);
  });

  it("is refused in Live mode, and opens in Demo Mode only when that is chosen", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("offline"))));
    const user = open(LINK.replace("mode=demo", "mode=live"));
    const notice = await screen.findByRole("status", { name: "Lesson not started" });
    expect(screen.queryByRole("region", { name: /Preview/ })).toBeNull();
    await user.click(within(notice).getByRole("button", { name: "Open it in Demo Mode" }));
    expect(await preview()).toBeVisible();
    vi.unstubAllGlobals();
  });

  it("asks not to change fault rules while it sends its payment", async () => {
    let answer = () => {};
    const send = demoEngine.createTransfer.bind(demoEngine);
    const sendLater = async (...args: Parameters<typeof send>) => {
      await new Promise<void>((done) => (answer = done));
      return send(...args);
    };
    // The client awaits the engine's answer, so a promise stands in for it.
    vi.spyOn(demoEngine, "createTransfer").mockImplementation(sendLater as unknown as typeof send);
    const user = open(LINK);
    const button = within(await preview()).getByRole("button", { name: "Run Preset" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(demoEngine.createTransfer).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: LOST_ACK.label })).toBeDisabled();
    const rules = await demoEngine.listFaults();
    fireEvent.click(screen.getByLabelText("+ Inject TIMEOUT for bank-a"));
    expect(await screen.findByText(/A preset is running/)).toBeVisible();
    expect(await demoEngine.listFaults()).toEqual(rules);
    await act(async () => answer());
    await lesson();
  });

  it("sends the payment and the rule that the website shows", () => {
    const site = JSON.parse(example);
    const { probability, ...rule } = LOST_ACK.rule!;
    expect(probability).toBe(1);
    expect(site.fault).toEqual(rule);
    for (const [leg, account] of [[site.debit, PRESET_FROM], [site.credit, PRESET_TO]] as const) {
      expect(leg.money).toEqual({ amount: LOST_ACK.amount, currency: "USD" });
      expect(leg.accountReference).toBe(account.accountReference);
    }
    expect(site.fault.target).toBe(PRESET_TO.institutionId);
  });

  it.each([
    ["1000.00", "950.00", "-50.00"],
    ["0.1", "0.3", "+0.20"],
    ["1", "1.00000001", "+0.00000001"],
    ["5.00", "5", "0.00"],
  ])("tells the change from %s to %s as %s", (before, after, change) => {
    expect(signedChange(before, after)).toBe(change);
  });
});
