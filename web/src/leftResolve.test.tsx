// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "@/App";
import { demoEngine, getDemoSession, resetDemoEngine } from "@/mocks/demoEngine";
import { renderWithProviders } from "@/test/renderWithProviders";

vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  Handle: () => null,
  Background: () => null,
  Controls: () => null,
  useReactFlow: () => ({ fitView: vi.fn() }),
  ReactFlow: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const SLOW = { timeout: 5000 };
const button = (name: string) => screen.getAllByRole("button", { name })[0];

/** Opens an UNKNOWN transfer in one view, and leaves for the other one while its Resolve runs. */
async function leaveDuringResolve(from: string, to: string): Promise<string> {
  demoEngine.addFault({
    target: "bank-b", type: "TIMEOUT", stage: "CREDIT", behavior: "RESPONSE_LOST_AFTER_PROCESSING", times: 1,
  });
  const { transactionId } = demoEngine.createTransfer("sandbox", "left-resolve", {
    from: { institutionId: "bank-a", accountReference: "ACC-1" },
    to: { institutionId: "bank-b", accountReference: "ACC-2" },
    money: { amount: "100.00", currency: "USD" },
    reference: "LEFT",
  });
  window.history.replaceState(
    {}, "", `/?tab=${from}&mode=demo&network=sandbox&tx=${transactionId}&demoSession=${getDemoSession()}`,
  );
  renderWithProviders(<App />);
  const resolve = await screen.findByRole("button", { name: "Resolve Transfer" }, SLOW);
  await waitFor(() => expect(resolve).toBeEnabled());
  // Both clicks come before the answer.
  fireEvent.click(resolve);
  fireEvent.click(button(to));
  return transactionId;
}

beforeEach(() => {
  resetDemoEngine();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

it.each([
  ["workbench", "Traces"],
  ["traces", "Workbench"],
])("shows the result of a Resolve started in %s once %s is open", async (from, to) => {
  const id = await leaveDuringResolve(from, to);

  expect(await screen.findByRole("region", { name: "How UNKNOWN was resolved" }, SLOW)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Resolv/ })).not.toBeInTheDocument();
  expect(screen.getAllByText(`Transfer ${id} resolved (COMPLETED)`)).toHaveLength(1);
}, 15_000);
