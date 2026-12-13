// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./Toast";

function ToastHarness() {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast("Transfer completed", "success")}>
      Trigger Toast
    </button>
  );
}

describe("ToastProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("auto-dismisses after timeout and clears timers on manual dismiss or unmount", () => {
    const { unmount } = render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    act(() => {
      screen.getByRole("button", { name: "Trigger Toast" }).click();
    });
    expect(screen.getByText("Transfer completed")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      screen.getByTitle("Dismiss notification").click();
    });
    expect(screen.queryByText("Transfer completed")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      screen.getByRole("button", { name: "Trigger Toast" }).click();
    });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
