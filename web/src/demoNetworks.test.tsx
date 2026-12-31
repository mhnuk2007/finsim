// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDemoAccounts, resetDemoEngine } from "@/mocks/demoEngine";
import { renderWithProviders } from "@/test/renderWithProviders";
import { App } from "./App";

vi.mock("@/features/workbench/TopologyCanvas", () => ({
  TopologyCanvas: () => <div data-testid="topology-canvas" />,
}));

const wait = (ms = 1_000) => act(() => vi.advanceTimersByTimeAsync(ms));
const click = async (name: string) => {
  fireEvent.click(screen.getAllByRole("button", { name })[0]);
  await wait();
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const urlNetwork = () => new URLSearchParams(window.location.search).get("network");
const headerNetwork = () => screen.getByLabelText<HTMLSelectElement>("network:").value;

beforeEach(async () => {
  vi.useFakeTimers();
  resetDemoEngine();
  window.localStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  window.history.replaceState({}, "", "/?tab=network&mode=demo&network=sandbox");
  renderWithProviders(<App />);
  await wait();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetDemoEngine();
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
});

it("selects a new network in the header, and pays in it", async () => {
  type("Network ID", "custom-net");
  type("Network Name", "Custom");
  await click("Create Network");
  expect(headerNetwork()).toBe("custom-net");
  expect(urlNetwork()).toBe("custom-net");
  expect(screen.getByRole("heading", { name: /Network Directory/ })).toHaveTextContent("custom-net");

  await click("Join custom-net");
  await click("Join custom-net");
  await click("Workbench");
  await click("Send Transfer");
  expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("900.00");

  await click("Reset");
  expect(urlNetwork()).toBe("sandbox");
});

it("shows how a payment to a suspended bank is refused, and pays once it is active again", async () => {
  await click("Suspend bank-b");
  await click("Workbench");
  expect(screen.getByLabelText<HTMLSelectElement>("To Institution").selectedOptions[0]).toHaveTextContent(
    "bank-b (suspended)",
  );
  await click("Send Transfer");
  expect(screen.getByRole("alert")).toHaveTextContent("INSTITUTION_SUSPENDED");
  expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("1000.00");

  await click("Network");
  await click("Reactivate bank-b");
  await click("Workbench");
  await click("Send Transfer");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(getDemoAccounts()["bank-a:ACC-1"].balance).toBe("900.00");
});
