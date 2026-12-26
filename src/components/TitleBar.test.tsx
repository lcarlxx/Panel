import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TitleBar } from "./TitleBar";

describe("TitleBar", () => {
  it("hides fullscreen button in library and shows it when reading", () => {
    const { rerender } = render(<TitleBar lang="en" />);
    expect(screen.queryByRole("button", { name: "Fullscreen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Minimize" })).toBeTruthy();

    rerender(<TitleBar lang="en" showFullscreen />);
    const fsBtn = screen.getByRole("button", { name: "Fullscreen" });
    expect(fsBtn).toBeTruthy();

    // Fullscreen button should appear before the window controls group (separated by border-left)
    const minimizeBtn = screen.getByRole("button", { name: "Minimize" });
    expect(fsBtn.classList.contains("titlebar-fullscreen-btn")).toBe(true);
    expect(fsBtn.nextElementSibling).toBe(minimizeBtn.parentElement);

    const listener = vi.fn();
    window.addEventListener("panel:fullscreen-change", listener);
    try {
      fireEvent.click(fsBtn);
      expect(listener).toHaveBeenCalledTimes(1);
      expect((listener.mock.calls[0][0] as CustomEvent<boolean>).detail).toBe(true);
      // TitleBar hides itself while fullscreen is active
      expect(screen.queryByRole("banner")).toBeNull();
    } finally {
      window.removeEventListener("panel:fullscreen-change", listener);
    }
  });
});
